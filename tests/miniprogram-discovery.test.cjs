'use strict';
// 运行真实发现逻辑；无线接口与时间使用夹具，不代替微信真机验收。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const B = require('../miniprogram/lib/bytes');
const service = 'a1234567-1234-1234-1234-123456789abc';
const unrelated = 'b1234567-1234-1234-1234-123456789abc';
const serviceData = () => new ArrayBuffer(0);
const flush = async () => { for (let index = 0; index < 40; index++) await Promise.resolve(); };
function fixture() {
  const timers = new Map(), updates = [], stats = { stopped: 0, created: [], closed: [] }; let next = 0, now = 0, handler;
  const clock = {
    setTimeout(fn, delay) { const id = ++next; timers.set(id, { fn, due: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    advance(delay) { now += delay; for (const [id, timer] of timers) if (timer.due <= now) { timers.delete(id); timer.fn(); } }
  };
  const api = {
    getSetting(options) { options.success({ authSetting: { 'scope.bluetooth': true } }); },
    openBluetoothAdapter(options) { options.success({}); },
    startBluetoothDevicesDiscovery(options) { stats.options = options; options.success({}); },
    stopBluetoothDevicesDiscovery(options) { stats.stopped++; options.success({}); },
    onBluetoothDeviceFound(fn) { handler = fn; }, offBluetoothDeviceFound(fn) { if (handler === fn) handler = null; },
    createBLEConnection(options) { stats.created.push(options.deviceId); options.success({}); },
    getBLEDeviceServices(options) { options.success({ services: [{ uuid: unrelated }, { uuid: service.toUpperCase() }] }); },
    getBLEDeviceCharacteristics(options) {
      const characteristics = ['pc', 'new'].includes(options.deviceId) && options.serviceId.toLowerCase() === service ? [
        { uuid: '4F903CE3-E2D0-4E3E-9B4B-F79BE9027733', properties: { write: true } },
        { uuid: '4f903ce3-e2d0-4e3e-9b4b-f79be9027734', properties: { notify: true } }] : [];
      options.success({ characteristics });
    },
    closeBLEConnection(options) { stats.closed.push(options.deviceId); options.success({}); },
    createUDPSocket() { return { onMessage(fn) { stats.udpMessage = fn; }, onError() {}, bind() {}, send() {}, close() { stats.udpClosed = true; } }; }
  };
  const module = { exports: {} };
  const source = process.argv.includes('--baseline') ? execFileSync('git', ['show', 'HEAD:miniprogram/lib/discovery.js'], { cwd: root, encoding: 'utf8' })
    : fs.readFileSync(path.join(root, 'miniprogram/lib/discovery.js'), 'utf8');
  vm.runInNewContext(source, { module, exports: module.exports, require: name => require(path.join(root, 'miniprogram/lib', name)),
    console, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const discovery = new module.exports.Discovery(api, value => updates.push(value));
  return { discovery, clock, stats, updates, emit: devices => handler && handler({ devices }), handler: () => handler,
    latest: () => updates.at(-1), pending: () => timers.size };
}
let passed = 0;
async function check(name, action) { await action(); passed++; console.log('通过：' + name); }
async function main() {
  await check('任意 128 位 UUID 和伪装设备名称不会进入电脑列表', async () => {
    const value = fixture(); try { await value.discovery.start('bluetooth');
      value.emit([{ deviceId: 'earbuds', name: '屏脉电脑', advertisServiceUUIDs: [unrelated] }]);
      await flush();
      assert.equal(value.latest().devices.length, 0);
    } finally { value.discovery.stop(); }
  });
  await check('仅 ServiceData 广播可识别，核对特征后选取正确 UUID 而非首个无关服务', async () => {
    const value = fixture(); try { await value.discovery.start('bluetooth');
      value.emit([{ deviceId: 'pc', localName: '广播电脑', name: '缓存名称', advertisServiceUUIDs: [unrelated], serviceData: { [service.toUpperCase()]: serviceData() } }]);
      await flush();
      assert.equal(value.latest().devices.length, 1); assert.equal(value.latest().devices[0].bleService, service); assert.equal(value.latest().devices[0].name, '广播电脑');
      assert.equal(value.stats.created[0], 'pc'); assert.equal(value.stats.closed[0], 'pc');
    } finally { value.discovery.stop(); }
  });
  await check('不匹配特征、短 UUID、空设备编号及不可连接广播均被过滤', async () => {
    const value = fixture(); try { await value.discovery.start('bluetooth');
      value.emit([{ deviceId: 'bad', serviceData: { [service]: serviceData() } },
        { deviceId: 'short', serviceData: { FEE7: serviceData() } }, { serviceData: { [service]: serviceData() } },
        { deviceId: 'beacon', connectable: false, serviceData: { [service]: serviceData() } }]);
      await flush();
      assert.equal(value.latest().devices.length, 0);
      assert.deepEqual(value.stats.created, ['bad']); assert.deepEqual(value.stats.closed, ['bad']);
    } finally { value.discovery.stop(); }
  });
  await check('已配对电脑无需探测，UUID 大小写与多服务均正确匹配', async () => {
    const value = fixture(); try { await value.discovery.start('bluetooth', service.toUpperCase());
      value.emit([{ deviceId: 'saved', advertisServiceUUIDs: [unrelated, service.toUpperCase()] },
        { deviceId: 'saved-data', serviceData: { [service]: new ArrayBuffer(0) } }, { deviceId: 'other', advertisServiceUUIDs: [unrelated] }]);
      assert.equal(value.latest().devices.length, 2); assert(value.latest().devices.every(device => device.bleService === service));
    } finally { value.discovery.stop(); }
  });
  await check('广播晚于四秒仍可发现，重复上报更新同一电脑并在十五秒结束扫描', async () => {
    const value = fixture(); try { await value.discovery.start('bluetooth'); value.clock.advance(5000); assert.equal(value.latest().scanning, true);
      value.emit([{ deviceId: 'pc', serviceData: { [service]: serviceData() } }]); await flush();
      value.emit([{ deviceId: 'pc', localName: '更新名称', serviceData: { [service]: serviceData() } }]); await flush();
      assert.equal(value.latest().devices.length, 1); assert.equal(value.latest().devices[0].name, '更新名称');
      assert.equal(value.stats.options.allowDuplicatesKey, true); assert.equal(value.stats.options.powerLevel, 'high');
      value.clock.advance(9999); assert.equal(value.latest().scanning, true); value.clock.advance(1); assert.equal(value.latest().scanning, false);
      assert.equal(value.stats.stopped, 1); assert.equal(value.handler(), null); assert.equal(value.pending(), 0);
    } finally { value.discovery.stop(); }
  });
  await check('蓝牙空结果提示附近电脑与 BLE 服务，不误导检查局域网', async () => {
    const value = fixture(); await value.discovery.start('bluetooth'); value.clock.advance(15000);
    assert.equal(value.latest().scanning, false); assert.match(value.latest().message, /BLE/); assert.doesNotMatch(value.latest().message, /局域网/);
  });
  await check('无标记电脑通过特征核对，无关设备探测失败后继续下一台且不发送业务数据', async () => {
    const value = fixture(); try { await value.discovery.start('bluetooth');
      value.emit([{ deviceId: 'earbuds', advertisServiceUUIDs: [unrelated] }, { deviceId: 'pc', advertisServiceUUIDs: [service] }]); await flush();
      assert.equal(value.latest().devices.length, 1); assert.equal(value.latest().devices[0].id, 'pc');
      assert.deepEqual(value.stats.created, ['earbuds', 'pc']); assert.deepEqual(value.stats.closed, ['earbuds', 'pc']);
    } finally { value.discovery.stop(); }
  });
  await check('未完成的服务探测超时后继续下一台，迟到连接回调会释放连接', async () => {
    const value = fixture(); let late;
    value.discovery.api.createBLEConnection = options => { value.stats.created.push(options.deviceId);
      if (options.deviceId === 'slow') late = () => options.success({}); else options.success({}); };
    try { await value.discovery.start('bluetooth'); value.emit([{ deviceId: 'slow', advertisServiceUUIDs: [unrelated] }, { deviceId: 'pc', advertisServiceUUIDs: [service] }]);
      await flush(); value.clock.advance(2500); await flush(); assert.equal(value.latest().devices.length, 1);
      late(); await flush(); assert(value.stats.closed.includes('slow'));
    } finally { value.discovery.stop(); } assert.equal(value.pending(), 0);
  });
  await check('取消探测时清理连接和计时器，迟到回调不会加入电脑', async () => {
    const value = fixture(); let late;
    value.discovery.api.createBLEConnection = options => { late = () => options.success({}); };
    await value.discovery.start('bluetooth'); value.emit([{ deviceId: 'pc', advertisServiceUUIDs: [service] }]); await flush(); value.discovery.stop();
    assert.deepEqual(value.stats.closed, ['pc']);
    const count = value.updates.length; late(); await flush(); assert.equal(value.updates.length, count);
    // 系统可能先完成关闭才完成旧创建；迟到创建需要再次释放，但不能加入发现列表。
    assert.deepEqual(value.stats.closed, ['pc', 'pc']); assert.equal(value.pending(), 0);
  });
  await check('取消及重新扫描后旧事件不会污染新列表或留下定时器', async () => {
    const value = fixture(); try { await value.discovery.start('bluetooth'); const old = value.handler(); value.discovery.stop(); const count = value.updates.length;
      old({ devices: [{ deviceId: 'old', serviceData: { [service]: serviceData() } }] }); assert.equal(value.updates.length, count);
      await value.discovery.start('bluetooth'); old({ devices: [{ deviceId: 'old', serviceData: { [service]: serviceData() } }] });
      value.emit([{ deviceId: 'new', serviceData: { [service]: serviceData() } }]); await flush(); assert.equal(value.latest().devices.length, 1); assert.equal(value.latest().devices[0].id, 'new');
    } finally { value.discovery.stop(); } assert.equal(value.pending(), 0);
  });
  await check('取消尚未完成的系统扫描启动后不注册计时器或接纳迟到事件', async () => {
    const value = fixture(); let complete; value.stats.options = null;
    // 保留真实异步启动流程，在系统回调之前取消。
    value.discovery.api.startBluetoothDevicesDiscovery = options => { complete = () => options.success({}); };
    const starting = value.discovery.start('bluetooth'); await flush(); const old = value.handler(); value.discovery.stop(); complete(); await starting;
    const count = value.updates.length; old({ devices: [{ deviceId: 'late', serviceData: { [service]: serviceData() } }] });
    assert.equal(value.updates.length, count); assert.equal(value.pending(), 0); assert.equal(value.handler(), null);
  });
  await check('发现 Windows 和 Mac，忽略不支持小程序的旧服务端', async () => {
    const value = fixture();
    await value.discovery.start('wifi');
    try {
      for (const [serverId, os, miniProgramPort] of [['old', 'macos', 0], ['mac', 'macos', 47633], ['pc', 'windows', 47633]]) {
        const message = Buffer.from(JSON.stringify({ protocol: 1, os, serverId, miniProgramPort, pairingRequestProtocol: 1 }));
        value.stats.udpMessage({ message, remoteInfo: { address: '127.0.0.1' } });
      }
      assert.deepEqual(Array.from(value.latest().devices, item => item.id).sort(), ['mac', 'pc']);
    } finally { value.discovery.stop(); }
  });
  await check('局域网发现仍在四秒结束并关闭 UDP 套接字', async () => {
    const value = fixture(); await value.discovery.start('wifi'); value.clock.advance(3999); assert.equal(value.latest().scanning, true);
    value.clock.advance(1); assert.equal(value.latest().scanning, false); assert.equal(value.stats.udpClosed, true);
  });
  fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'artifacts/miniprogram-discovery-verification.json'), JSON.stringify({ passed,
    scope: '生产发现逻辑；微信接口、广播与时间使用夹具，不包含真实无线发现验收' }, null, 2));
  console.log('小程序发现回归完成：' + passed + ' 项。');
}
main().catch(error => { console.error('小程序发现检查失败：' + error.message); process.exitCode = 1; });
