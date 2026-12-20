'use strict';
// 执行生产 BLE 传输代码；微信接口和时钟使用可控夹具，不代替无线实机。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const B = require('../miniprogram/lib/bytes');
const F = require('../miniprogram/lib/fragments');
const P = require('../miniprogram/lib/protocol');
const root = path.resolve(__dirname, '..');
const pairing = { miniProgram: { bleService: '4f903ce3-e2d0-4e3e-9b4b-f79be9027732',
  bleWrite: '4f903ce3-e2d0-4e3e-9b4b-f79be9027733', bleNotify: '4f903ce3-e2d0-4e3e-9b4b-f79be9027734' } };
const flush = async () => { for (let index = 0; index < 100; index++) await Promise.resolve(); };
function fixture(options = {}) {
  const timers = new Map(), handlers = new Map(); let next = 0;
  const clock = { now: 0, pendingCount: () => timers.size, setTimeout(fn, delay) { const id = ++next; timers.set(id, { fn, due: clock.now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); }, async advance(delay) { clock.now += delay;
      for (;;) { const item = Array.from(timers).filter(([, timer]) => timer.due <= clock.now).sort((a, b) => a[1].due - b[1].due)[0];
        if (!item) break; timers.delete(item[0]); item[1].fn(); await flush(); } await flush(); } };
  const stats = { writes: [], pending: [], peak: 0, active: 0, closed: 0, created: 0, closeCallbacks: [], subscribedAt: -1, mtuRequests: 0 };
  const done = options => options.success({});
  const api = {
    getSetting(options) { options.success({ authSetting: { 'scope.bluetooth': true } }); },
    openBluetoothAdapter: done, stopBluetoothDevicesDiscovery: done,
    startBluetoothDevicesDiscovery(value) { stats.discoveryOptions = value; value.success({}); if (!options.noDevice) clock.setTimeout(() => {
      const handler = handlers.get('found'); if (handler) handler({ devices: options.devices || [{ deviceId: 'fixture-device', advertisServiceUUIDs: [pairing.miniProgram.bleService] }] }); }, options.discoveryDelay || 1); },
    createBLEConnection(value) { stats.created++; if (options.holdCreate) stats.finishCreate = () => value.success({}); else done(value); },
    setBLEMTU(value) { stats.mtuRequests++; if (options.mtuFailure) value.fail({ errCode: 10007 }); else value.success({ mtu: 185 }); },
    getBLEDeviceServices(value) { value.success({ services: [{ uuid: pairing.miniProgram.bleService }] }); },
    getBLEDeviceCharacteristics(value) { value.success({ characteristics: [
      { uuid: pairing.miniProgram.bleWrite, properties: { write: true } }, { uuid: pairing.miniProgram.bleNotify, properties: options.indicateOnly ? { indicate: true } : { notify: true } }] }); },
    notifyBLECharacteristicValueChange(value) { stats.subscribedAt = clock.now; stats.subscriptionType = value.type;
      if (options.indicateOnly && value.type !== 'indication') return value.fail({ errCode: 10007, errMsg: '必须显式订阅指示' }); value.success({}); },
    writeBLECharacteristicValue(value) {
      stats.writes.push(new Uint8Array(value.value));
      if (options.requireGrace && clock.now - stats.subscribedAt < 150) return value.fail({ errCode: 10008 });
      stats.active++; stats.peak = Math.max(stats.peak, stats.active);
      const finish = () => { stats.active--; value.success({}); };
      if (stats.hold) stats.pending.push(finish); else finish();
    }, closeBLEConnection(value) { stats.closed++; if (options.holdClose) stats.closeCallbacks.push(() => value.success({})); else value.success({}); }
  };
  for (const [on, off, name] of [['onBluetoothDeviceFound', 'offBluetoothDeviceFound', 'found'],
    ['onBLECharacteristicValueChange', 'offBLECharacteristicValueChange', 'notify'], ['onBLEConnectionStateChange', 'offBLEConnectionStateChange', 'state']]) {
    api[on] = handler => handlers.set(name, handler); api[off] = () => handlers.delete(name);
  }
  if (options.oldClient) delete api.setBLEMTU;
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/lib/transports.js'), 'utf8'), {
    module, exports: module.exports, require: name => require(path.join(root, 'miniprogram/lib', name)),
    Uint8Array, ArrayBuffer, Error, Promise, console, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout
  });
  const failures = [], received = [];
  const createTransport = () => module.exports.ble(api, pairing, bytes => received.push(new Uint8Array(bytes)), error => failures.push(error));
  const transport = createTransport();
  return { api, clock, stats, handlers, transport, failures, received, createTransport, transports: module.exports };
}
async function ready(value) { await flush(); await value.clock.advance(1); await value.clock.advance(200); }
let passed = 0;
async function check(name, action) { await action(); passed++; console.log('通过：' + name); }
async function main() {
  await check('仅协商成功的蓝牙会话定时发送认证保活，进入后台清理定时器', async () => {
    for (const capability of [0, 1]) {
      const value = fixture(); value.transport.close(); await flush(); const created = [], writes = [];
      value.api.getRandomValues = options => options.success({ randomValues: B.buffer(new Uint8Array(32).fill(3)) });
      const transports = { ble(api, config, receive, fail) { const transport = { write(bytes) { writes.push(JSON.parse(B.text(bytes))); return Promise.resolve(); }, close() {}, receive, fail }; created.push(transport); return transport; } };
      const module = { exports: {} };
      vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/lib/connection.js'), 'utf8'), { module, exports: module.exports,
        require: name => name === './transports' ? Object.assign({ call: require('../miniprogram/lib/transports').call }, transports) : require(path.join(root, 'miniprogram/lib', name)),
        Uint8Array, Error, Promise, Date, setTimeout: value.clock.setTimeout, clearTimeout: value.clock.clearTimeout });
      const key = new Uint8Array(32).fill(4), nonce = new Uint8Array(32).fill(5);
      const config = Object.assign({}, pairing, { serverId: 'keepalive-fixture', token: B.base64(key) });
      const connection = new module.exports.Connection(value.api, () => {}, () => {});
      try {
        connection.configure(config, 'bluetooth'); connection.show();
        created[0].receive(B.buffer(B.utf8(JSON.stringify({ type: 'challenge', protocol: 1, transportProtocol: 2, serverId: config.serverId, nonce: B.base64(nonce), keepAliveProtocol: capability }) + '\n'))); await flush();
        const clientNonce = B.unbase64(writes[0].nonce);
        created[0].receive(B.buffer(B.utf8(JSON.stringify({ type: 'welcome', protocol: 1, transportProtocol: 2, serverId: config.serverId,
          proof: B.base64(P.proof(key, 'PD2-server', clientNonce, nonce)) }) + '\n'))); await flush();
        await value.clock.advance(8000); assert.equal(writes.filter(message => message.type === 'ping').length, capability);
        connection.hide(); const count = writes.length; await value.clock.advance(16000); assert.equal(writes.length, count); assert.equal(value.clock.pendingCount(), 0);
      } finally { connection.stop(); }
    }
  });
  await check('仅支持指示的电脑可完成订阅与首次握手', async () => {
    const value = fixture({ indicateOnly: true }); try { await ready(value); assert.equal(value.failures.length, 0); assert.equal(value.stats.subscriptionType, 'indication'); assert(value.stats.writes.length > 0); }
    finally { value.transport.close(); }
  });
  await check('服务发现完成前发生断开也立即清理，不继续订阅和握手', async () => {
    const value = fixture({ holdCreate: true }); try {
      await flush(); await value.clock.advance(1);
      value.handlers.get('state')({ deviceId: 'fixture-device', connected: false }); await flush();
      assert.equal(value.failures.length, 1); value.stats.finishCreate(); await flush();
      assert.equal(value.stats.subscribedAt, -1); assert.equal(value.stats.writes.length, 0); assert.equal(value.handlers.size, 0);
    } finally { value.transport.close(); await flush(); }
    assert.equal(value.clock.pendingCount(), 0);
  });
  await check('发现探测的旧关闭与迟到创建不影响正式连接', async () => {
    for (const late of [false, true]) {
      const options = { holdClose: true, holdCreate: late }, value = fixture(options); value.transport.close(); await flush();
      const module = { exports: {} }, updates = [];
      vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/lib/discovery.js'), 'utf8'), {
        module, exports: module.exports, require: name => name === './transports' ? value.transports : require(path.join(root, 'miniprogram/lib', name)),
        console, setTimeout: value.clock.setTimeout, clearTimeout: value.clock.clearTimeout
      });
      const discovery = new module.exports.Discovery(value.api, state => updates.push(state));
      try {
        await discovery.start('bluetooth'); await value.clock.advance(1); await flush();
        const finish = value.stats.finishCreate; discovery.stop(); await flush();
        if (!late) assert.equal(updates.at(-1).devices.length, 1);
        options.holdCreate = false; value.transport = value.createTransport(); await flush(); await value.clock.advance(1);
        assert.equal(value.stats.created, 1);
        while (value.stats.closeCallbacks.length) value.stats.closeCallbacks.shift()(); await flush(); await value.clock.advance(200);
        assert.equal(value.stats.created, 2); assert(value.stats.writes.length > 0);
        const closed = value.stats.closed; if (finish) { finish(); await flush(); } assert.equal(value.stats.closed, closed);
      } finally { discovery.stop(); value.transport.close(); while (value.stats.closeCallbacks.length) value.stats.closeCallbacks.shift()(); await flush(); }
      assert.equal(value.handlers.size, 0); assert.equal(value.clock.pendingCount(), 0);
    }
  });
  await check('认证保活持续响应不重连，连续两次无响应则释放失效会话', async () => {
    for (const respond of [true, false]) {
      const value = fixture(); value.transport.close(); await flush(); const created = [], states = [];
      value.api.getRandomValues = options => options.success({ randomValues: B.buffer(new Uint8Array(32).fill(3)) });
      const transports = { ble(api, config, receive, fail) { const transport = { write(bytes) {
        const message = JSON.parse(B.text(bytes));
        if (message.type === 'ping' && respond) receive(B.buffer(B.utf8(JSON.stringify({ type: 'pong', counter: message.counter,
          proof: B.base64(P.proof(connection.active.client.sessionKey, 'PD2-pong', B.utf8(String(message.counter)), new Uint8Array(0))) }) + '\n')));
        return Promise.resolve(); }, close() { this.closed = true; }, receive, fail }; created.push(transport); return transport; } };
      const module = { exports: {} };
      vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/lib/connection.js'), 'utf8'), { module, exports: module.exports,
        require: name => name === './transports' ? Object.assign({ call: value.transports.call }, transports) : require(path.join(root, 'miniprogram/lib', name)),
        Uint8Array, Error, Promise, Date, setTimeout: value.clock.setTimeout, clearTimeout: value.clock.clearTimeout });
      const key = new Uint8Array(32).fill(4), nonce = new Uint8Array(32).fill(5);
      const config = Object.assign({}, pairing, { serverId: 'keepalive-fixture', token: B.base64(key) });
      const connection = new module.exports.Connection(value.api, (state, message) => states.push({ state, message }), () => {});
      try {
        connection.configure(config, 'bluetooth'); connection.show();
        created[0].receive(B.buffer(B.utf8(JSON.stringify({ type: 'challenge', protocol: 1, transportProtocol: 2, serverId: config.serverId, nonce: B.base64(nonce), keepAliveProtocol: 1 }) + '\n'))); await flush();
        created[0].receive(B.buffer(B.utf8(JSON.stringify({ type: 'welcome', protocol: 1, transportProtocol: 2, serverId: config.serverId,
          proof: B.base64(P.proof(key, 'PD2-server', new Uint8Array(32).fill(3), nonce)) }) + '\n'))); await flush();
        for (let index = 0; index < (respond ? 5 : 3); index++) await value.clock.advance(8000);
        if (respond) { assert.equal(connection.active.client.lastPong, 4); assert.equal(created.length, 1); }
        else { assert(states.some(value => /双向通信已中断/.test(value.message))); assert.equal(created[0].closed, true); assert.equal(connection.paused, false); }
      } finally { connection.stop(); }
      assert.equal(value.clock.pendingCount(), 0);
    }
  });
  await check('同一设备重连等待上一轮系统关闭完成，避免旧关闭请求打断新连接', async () => {
    const value = fixture({ holdClose: true }); try {
      await ready(value); value.transport.close(); await flush(); value.transport = value.createTransport(); await flush(); await value.clock.advance(1);
      assert.equal(value.stats.created, 1); assert.equal(value.stats.closeCallbacks.length, 1);
      value.stats.closeCallbacks.shift()(); await flush(); assert.equal(value.stats.created, 2); await value.clock.advance(200);
      assert.equal(value.failures.length, 0);
    } finally { value.transport.close(); while (value.stats.closeCallbacks.length) value.stats.closeCallbacks.shift()(); await flush(); }
    assert.equal(value.clock.pendingCount(), 0);
  });
  await check('已取消连接的迟到创建回调不会释放同一设备的新连接', async () => {
    const options = { holdCreate: true }, value = fixture(options);
    try {
      await flush(); await value.clock.advance(1); const oldCallback = value.stats.finishCreate;
      value.transport.close(); await flush(); options.holdCreate = false; value.transport = value.createTransport(); await ready(value);
      const closed = value.stats.closed; oldCallback(); await flush(); assert.equal(value.stats.closed, closed);
      assert(value.stats.writes.length > 0); assert.equal(value.failures.length, 0);
    } finally { value.transport.close(); await flush(); }
    assert.equal(value.clock.pendingCount(), 0);
  });
  await check('写入阻塞时队列有上限，超限后结束连接并释放全部等待', async () => {
    const value = fixture(); try {
      await ready(value); value.stats.hold = true;
      const writes = Array.from({ length: 33 }, () => value.transport.write(B.utf8('有界队列')).catch(error => error.message));
      await flush(); await Promise.all(writes); assert.equal(value.failures.length, 1); assert.match(value.failures[0].message, /队列/);
      assert.equal(value.handlers.size, 0); assert.equal(value.clock.pendingCount(), 0);
    } finally { value.transport.close(); await flush(); }
  });
  await check('连接识别仅 ServiceData 的目标电脑并跳过其他服务及不可连接设备', async () => {
    const value = fixture({ devices: [
      { deviceId: 'other', advertisServiceUUIDs: ['a1234567-1234-1234-1234-123456789abc'] },
      { deviceId: 'beacon', connectable: false, advertisServiceUUIDs: [pairing.miniProgram.bleService] },
      { deviceId: 'fixture-device', serviceData: { [pairing.miniProgram.bleService.toUpperCase()]: new ArrayBuffer(0) } }] });
    try { await ready(value); assert.equal(value.failures.length, 0); assert(value.stats.writes.length > 0); assert.equal(value.stats.discoveryOptions.services, undefined); }
    finally { value.transport.close(); }
  });
  await check('连接扫描接纳八秒后才到达的广播', async () => {
    const value = fixture({ discoveryDelay: 10000 }); try { await flush(); await value.clock.advance(9999); assert.equal(value.failures.length, 0);
      await value.clock.advance(1); await value.clock.advance(200); assert.equal(value.failures.length, 0); assert(value.stats.writes.length > 0);
    } finally { value.transport.close(); }
  });
  await check('十五秒未发现目标电脑时结束扫描并清理监听', async () => {
    const value = fixture({ noDevice: true }); await flush(); await value.clock.advance(14999); assert.equal(value.failures.length, 0);
    await value.clock.advance(1); assert.equal(value.failures.length, 1); assert.match(value.failures[0].message, /未发现电脑/);
    assert.equal(value.handlers.size, 0); assert.equal(value.clock.pendingCount(), 0);
  });
  await check('持续收到分片的大消息超过五秒仍能完整重组', () => {
    let now = 0; const input = B.utf8('低 MTU 下持续传输的真实格式消息'.repeat(16)); const frames = F.fragment(input, 10);
    const assembler = new F.Reassembler(() => now); let result;
    for (const frame of frames) { now += 200; result = assembler.accept(frame); }
    assert(now - 200 > 5000); assert.deepEqual(result, input);
  });
  await check('订阅成功后保留安卓蓝牙栈准备时间', async () => {
    const value = fixture({ requireGrace: true }); try { await ready(value); assert.equal(value.failures.length, 0); assert(value.stats.writes.length > 0); }
    finally { value.transport.close(); }
  });
  await check('并发业务写入按完整消息顺序执行，无并行 GATT 写入', async () => {
    const value = fixture(); try { await ready(value); value.stats.writes = []; value.stats.hold = true;
      const first = value.transport.write(B.utf8('A'.repeat(80))), second = value.transport.write(B.utf8('B'.repeat(80)));
      await flush(); for (let index = 0; index < 30; index++) { const finish = value.stats.pending.shift(); if (finish) finish(); await flush(); }
      await Promise.all([first, second]); assert.equal(value.stats.peak, 1);
      const ids = value.stats.writes.map(frame => (frame[0] << 8) | frame[1]); assert.equal(new Set(ids).size, 2);
      const boundary = ids.findIndex(id => id !== ids[0]); assert(boundary > 0 && ids.slice(boundary).every(id => id === ids[boundary]));
    } finally { value.transport.close(); }
  });
  await check('MTU 协商失败保留最小分片兼容连接', async () => {
    const value = fixture({ mtuFailure: true }); try { await ready(value); assert.equal(value.stats.mtuRequests, 1); assert.equal(value.failures.length, 0); assert(value.stats.writes.every(bytes => bytes.length <= 20)); }
    finally { value.transport.close(); }
  });
  await check('微信写入没有回调时结束等待并释放连接', async () => {
    const value = fixture(); try { await ready(value); value.stats.hold = true;
      const write = value.transport.write(B.utf8('SDK 无回调')).catch(() => {}); await flush(); await value.clock.advance(6001); await write;
      assert.equal(value.failures.length, 1); assert.equal(value.stats.closed, 1); assert.equal(value.handlers.size, 0);
    } finally { value.transport.close(); }
  });
  await check('分片缺失按可恢复传输错误上报，不锁死配对状态', async () => {
    const value = fixture(); try { await ready(value);
      const frames = F.fragment(B.utf8('分片丢失'.repeat(20)), 77); value.handlers.get('notify')({ deviceId: 'fixture-device', serviceId: pairing.miniProgram.bleService,
        characteristicId: pairing.miniProgram.bleNotify, value: B.buffer(frames[1]) });
      assert.equal(value.failures.length, 1); assert.notEqual(value.failures[0].fatal, true); assert.equal(value.stats.closed, 1);
    } finally { value.transport.close(); }
  });
  await check('取消发现不会继续建立旧连接或留下事件监听', async () => {
    const value = fixture(); await flush(); value.transport.close(); await value.clock.advance(9000);
    assert.equal(value.stats.writes.length, 0); assert.equal(value.failures.length, 0); assert.equal(value.handlers.size, 0);
  });
  await check('取消后迟到的创建连接回调仍会释放蓝牙连接', async () => {
    const value = fixture({ holdCreate: true }); await flush(); await value.clock.advance(1); assert.equal(typeof value.stats.finishCreate, 'function');
    value.transport.close(); const closed = value.stats.closed; value.stats.finishCreate(); await flush();
    assert(value.stats.closed > closed); assert.equal(value.failures.length, 0); assert.equal(value.stats.writes.length, 0); assert.equal(value.handlers.size, 0);
  });
  await check('旧微信没有 MTU 接口时仍可使用二十字节帧', async () => {
    const value = fixture({ oldClient: true }); try { await ready(value); assert.equal(value.failures.length, 0); assert(value.stats.writes.every(bytes => bytes.length <= 20)); }
    finally { value.transport.close(); }
  });
  await check('分片空闲和总时长仍受限，失败后可重新组包', () => {
    let now = 0; const frames = F.fragment(B.utf8('超时边界'.repeat(100)), 88), assembler = new F.Reassembler(() => now);
    assembler.accept(frames[0]); now = 5001; assert.throws(() => assembler.accept(frames[1])); assert.equal(assembler.id, null);
    now = 0; for (let index = 0; index < 31; index++) { assembler.accept(frames[index]); now += 1000; }
    assert.throws(() => assembler.accept(frames[31])); assert.equal(assembler.id, null);
    now = 0; let output; for (const frame of frames) output = assembler.accept(frame); assert.deepEqual(output, B.utf8('超时边界'.repeat(100)));
  });
  await check('同一微信接口反复重连二十五次不积累监听和定时器', async () => {
    const value = fixture();
    for (let index = 0; index < 25; index++) { await ready(value); value.transport.close(); await flush();
      assert.equal(value.handlers.size, 0); assert.equal(value.clock.pendingCount(), 0); assert.equal(value.failures.length, 0);
      if (index < 24) value.transport = value.createTransport();
    }
  });
  await check('传输丢包会自动重连，认证失败仍暂停连接', async () => {
    for (const fatal of [false, true]) {
      const value = fixture(); value.transport.close(); await flush(); const created = [], states = [];
      const transports = { ble(api, config, receive, fail) { const transport = { write() {}, close() {}, fail }; created.push(transport); return transport; } };
      const module = { exports: {} };
      vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/lib/connection.js'), 'utf8'), {
        module, exports: module.exports, require: name => name === './transports' ? transports : require(path.join(root, 'miniprogram/lib', name)),
        Uint8Array, Error, Promise, Date, setTimeout: value.clock.setTimeout, clearTimeout: value.clock.clearTimeout
      });
      const connection = new module.exports.Connection({}, state => states.push(state), () => {});
      try { connection.configure(pairing, 'bluetooth'); connection.show(); const error = new Error(fatal ? '认证失败' : '分片缺失'); error.fatal = fatal;
        created[0].fail(error); assert.equal(connection.paused, fatal); await value.clock.advance(15000); assert.equal(created.length, fatal ? 1 : 2);
        assert(states.includes(fatal ? 'error' : 'reconnecting'));
      } finally { connection.stop(); }
    }
  });
  fs.writeFileSync('artifacts/miniprogram-ble-verification.json', JSON.stringify({ passed,
    scope: '生产 BLE 传输与分片代码；微信接口、时间与丢包使用夹具，不包含真实无线稳定性测量' }, null, 2));
  console.log('小程序 BLE 稳定性回归完成：' + passed + ' 项。');
}
main().catch(error => { console.error('小程序 BLE 稳定性检查失败：' + error.message); process.exitCode = 1; });
