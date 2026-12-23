'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const B = require('../miniprogram/lib/bytes');
const P = require('../miniprogram/lib/protocol');
const F = require('../miniprogram/lib/fragments');
const D = require('../miniprogram/lib/dashboard');
const { Connection } = require('../miniprogram/lib/connection');
const { ensureBluetooth } = require('../miniprogram/lib/bluetooth-permission');
const { call } = require('../miniprogram/lib/transports');
const key = Uint8Array.from({ length: 32 }, (_, i) => i);
const pairing = { protocol: 1, serverId: 'mini-test-server', name: '验收电脑', host: '127.0.0.1', token: B.base64(key),
  miniProgram: { transportProtocol: 2, port: 47633, bleService: '4f903ce3-e2d0-4e3e-9b4b-f79be9027732',
    bleWrite: '4f903ce3-e2d0-4e3e-9b4b-f79be9027733', bleNotify: '4f903ce3-e2d0-4e3e-9b4b-f79be9027734' } };
let passed = 0;
async function check(name, action) { await action(); passed++; console.log('通过：' + name); }
function encrypted(sessionKey, sample, counter = 0, prefix = [1, 2, 3, 4]) {
  const nonce = Buffer.alloc(12); nonce.set(prefix); nonce.writeBigUInt64BE(BigInt(counter), 4);
  const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, nonce); cipher.setAAD(Buffer.from('PD1'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(sample), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return { type: 'encrypted', nonce: nonce.toString('base64'), ciphertext: ciphertext.toString('base64') };
}
const sample = (sequence = 1) => ({ protocol: 1, type: 'snapshot', serverId: pairing.serverId, sequence, timestamp: 1000 * sequence,
  cpu: { name: '真实零值', usage: 0, temperature: null }, gpu: null, memory: { usage: 40 }, network: { download: 0, upload: 1024 } });
async function secure(keepAliveProtocol = 0) {
  let sent; const values = []; const serverNonce = new Uint8Array(32).fill(1); const clientNonce = new Uint8Array(32).fill(2);
  const client = new P.SecureClient(pairing, async () => clientNonce, bytes => { sent = JSON.parse(B.text(bytes)); }, value => values.push(value));
  await client.accept({ type: 'challenge', protocol: 1, transportProtocol: 2, serverId: pairing.serverId, nonce: B.base64(serverNonce), keepAliveProtocol });
  const mac = crypto.createHmac('sha256', key).update('PD2-client').update(serverNonce).update(clientNonce).digest('base64'); assert.equal(sent.proof, mac);
  await client.accept({ type: 'welcome', protocol: 1, transportProtocol: 2, serverId: pairing.serverId,
    proof: crypto.createHmac('sha256', key).update('PD2-server').update(clientNonce).update(serverNonce).digest('base64') });
  const sessionKey = crypto.createHmac('sha256', key).update('PD2-session').update(serverNonce).update(clientNonce).digest();
  return { client, values, sessionKey };
}
function apiMock() {
  const sockets = []; const storage = new Map(); const events = {};
  return { sockets, storage, events, authSetting: {}, authorizationRequests: 0, screenCalls: [],
    setKeepScreenOn(options) { this.screenCalls.push(options); }, showToast() {}, showModal(options) { options.success({ confirm: true }); },
    getSetting(options) { options.success({ authSetting: this.authSetting }); },
    authorize(options) { this.authorizationRequests++; this.authSetting[options.scope] = true; options.success({}); },
    getStorageSync(name) { return storage.get(name); }, setStorageSync(name, value) { storage.set(name, value); }, removeStorageSync(name) { storage.delete(name); },
    getRandomValues(options) { options.success({ randomValues: B.buffer(new Uint8Array(32).fill(2)) }); },
    createTCPSocket() {
      const socket = { onMessage(fn) { this.message = fn; }, onError(fn) { this.error = fn; }, onClose(fn) { this.closedEvent = fn; },
        connect(options) { this.options = options; }, write(value) { this.written = value; }, close() { this.closed = true; } }; sockets.push(socket); return socket;
    },
    createSelectorQuery() { return { in() { return this; }, selectAll() { return this; }, fields() { return this; }, exec(fn) { fn([[]]); } }; },
    onNeedPrivacyAuthorization(fn) { events.privacy = fn; }, offNeedPrivacyAuthorization() { delete events.privacy; }
  };
}
function createPage(api) {
  let definition; const file = path.resolve('miniprogram/pages/dashboard/index.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { require: name => require(path.resolve(path.dirname(file), name)), wx: api, Page(value) { definition = value; }, console, setInterval, clearInterval, Date });
  return Object.assign({}, definition, { data: structuredClone(definition.data), setData(patch, callback) {
    for (const [key, value] of Object.entries(patch)) { const parts = key.split('.'); let object = this.data; for (const part of parts.slice(0, -1)) object = object[part]; object[parts.at(-1)] = value; }
    if (callback) callback();
  } });
}
async function fixture(live, action) {
  const dotnet = path.resolve('.tools/dotnet/dotnet.exe');
  const dll = ['tests/bin/Release/net8.0-windows/win-x64/SelfTests.dll', 'tests/bin/Release/net8.0-windows/SelfTests.dll'].map(value => path.resolve(value))
    .filter(value => fs.existsSync(value)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  if (!fs.existsSync(dotnet) || !dll) throw new Error('请先构建 tests/SelfTests.csproj');
  const child = spawn(dotnet, [dll, live ? '--mini-live-fixture' : '--mini-fixture'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let diagnostics = ''; child.stderr.on('data', bytes => { diagnostics += bytes; });
  try {
    const info = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('测试服务启动超时')), 20000); let input = '';
      child.once('error', reject); child.once('exit', code => { clearTimeout(timeout); reject(new Error('测试服务提前退出：' + code)); });
      child.stdout.on('data', bytes => { input += bytes; const lines = input.split('\n'); input = lines.pop();
        for (const line of lines) { try { const value = JSON.parse(line); if (value.fixture) { clearTimeout(timeout); resolve(value); } } catch (_) {} } });
    });
    await action(info);
  } finally {
    child.stdin.end('\n'); await new Promise(resolve => {
      if (child.exitCode !== null) return resolve(); const timeout = setTimeout(() => { child.kill(); resolve(); }, 10000);
      child.once('exit', () => { clearTimeout(timeout); resolve(); });
    });
    if (child.exitCode && diagnostics) throw new Error('测试服务退出异常');
  }
}
async function receiveReal(info, wrong = false, subscribe = false) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(info.port, '127.0.0.1'); const config = Object.assign({}, pairing, { miniProgram: Object.assign({}, pairing.miniProgram, { port: info.port }) });
    if (wrong) config.token = B.base64(new Uint8Array(32).fill(99));
    const timeout = setTimeout(() => { socket.destroy(); reject(new Error('TCP 端到端等待超时')); }, info.live ? 45000 : 15000);
    const client = new P.SecureClient(config, async () => new Uint8Array(crypto.randomBytes(32)), bytes => socket.write(bytes), value => {
      if (info.live && (!Number.isFinite(value.cpu.usage) || !Number.isFinite(value.memory.used))) return;
      if (subscribe && value.details.game.state === 'disabled' && !client.gameCounter) {
        socket.write(client.game(true)); return;
      }
      if (subscribe && client.gameCounter === 1) {
        assert.equal(value.details.game.state, 'live');
        socket.write(client.game(false)); return;
      }
      clearTimeout(timeout); socket.destroy(); resolve(value);
    });
    socket.on('data', bytes => { try { client.feed(bytes).catch(reject); } catch (error) { reject(error); } });
    socket.on('error', reject); socket.on('close', () => { clearTimeout(timeout); client.close(); if (wrong) resolve(null); });
  });
}
async function main() {
  await check('常亮等待页面准备完成，回到前台恢复并遵守用户开关', async () => {
    const api = apiMock(), page = createPage(api);
    try {
      page.onLoad(); page.onShow(); await page.bluetoothRequest; assert.equal(api.screenCalls.length, 0);
      page.onReady(); assert.equal(api.screenCalls.length, 1); assert.equal(api.screenCalls[0].keepScreenOn, true);
      page.onHide(); assert.equal(api.screenCalls.at(-1).keepScreenOn, false);
      page.onShow(); assert.equal(api.screenCalls.at(-1).keepScreenOn, true);
      page.preference({ currentTarget: { dataset: { key: 'keepScreenOn' } }, detail: { value: false } });
      assert.equal(api.screenCalls.at(-1).keepScreenOn, false); page.onHide(); page.onShow(); assert.equal(api.screenCalls.at(-1).keepScreenOn, false);
    } finally { page.onHide(); page.onUnload(); }
  });
  await check('页面准备前切入后台不调用常亮，迟到准备和失败回调不会干扰后台', async () => {
    const api = apiMock(), page = createPage(api); let toasts = 0; api.showToast = () => toasts++;
    try {
      page.onLoad(); page.onShow(); await page.bluetoothRequest; page.onHide(); assert.equal(api.screenCalls.length, 0);
      page.onReady(); assert.equal(api.screenCalls.length, 0); page.onShow(); assert.equal(api.screenCalls.at(-1).keepScreenOn, true);
      const pending = api.screenCalls.at(-1); page.onHide(); pending.fail(); assert.equal(toasts, 0);
      page.onUnload(); const count = api.screenCalls.length; page.applyScreen(); assert.equal(api.screenCalls.length, count);
    } finally { if (!page.unloaded) { page.onHide(); page.onUnload(); } }
  });
  await check('首次进入自动申请蓝牙，回到前台不重复申请', async () => {
    const api = apiMock(); const page = createPage(api);
    try {
      page.onLoad(); assert.equal(api.authorizationRequests, 0); page.onShow(); await page.bluetoothRequest;
      assert.equal(api.authorizationRequests, 1); assert.equal(page.data.bluetoothPermissionState, 'granted'); assert.equal(page.data.bluetoothPermissionAction, '');
      page.onHide(); page.onShow(); await page.refreshBluetoothPermission(); assert.equal(api.authorizationRequests, 1);
    } finally { page.onHide(); page.onUnload(); }
  });
  await check('首次进入等待隐私同意后才申请蓝牙', async () => {
    const api = apiMock(); let privacyRequired = true;
    api.getPrivacySetting = options => options.success({ needAuthorization: privacyRequired });
    api.requirePrivacyAuthorize = options => api.events.privacy(result => {
      if (result.event === 'agree') { privacyRequired = false; options.success({}); }
      else if (result.event === 'disagree') options.fail({ errMsg: '用户暂不同意' });
    });
    const page = createPage(api);
    try {
      page.onLoad(); page.onShow(); await new Promise(resolve => setImmediate(resolve));
      assert.equal(page.data.showPrivacy, true); assert.equal(api.authorizationRequests, 0);
      page.agreePrivacy(); await page.bluetoothRequest; assert.equal(api.authorizationRequests, 1); assert.equal(page.data.showPrivacy, false);
    } finally { page.onHide(); page.onUnload(); }
  });
  await check('隐私拒绝后自动连接不再弹窗，主动继续授权才重试', async () => {
    const api = apiMock(); let privacyRequests = 0; let allow = false;
    api.getPrivacySetting = options => options.success({ needAuthorization: !allow });
    api.requirePrivacyAuthorize = options => { privacyRequests++; if (allow) options.success({}); else options.fail({ errMsg: '用户暂不同意' }); };
    await assert.rejects(ensureBluetooth(api, call), error => error.code === 'privacyDenied');
    await assert.rejects(ensureBluetooth(api, call), error => error.code === 'privacyDenied'); assert.equal(privacyRequests, 1);
    allow = true; await ensureBluetooth(api, call, { retry: true }); assert.equal(api.authorizationRequests, 1);
  });
  await check('页面与 BLE 并发申请共用一个授权请求', async () => {
    const api = apiMock(); let pendingAuthorize;
    api.authorize = options => { api.authorizationRequests++; pendingAuthorize = options; };
    const first = ensureBluetooth(api, call); const second = ensureBluetooth(api, call);
    assert.equal(first, second); await new Promise(resolve => setImmediate(resolve)); assert.equal(api.authorizationRequests, 1);
    api.authSetting['scope.bluetooth'] = true; pendingAuthorize.success({}); await Promise.all([first, second]);
    await ensureBluetooth(api, call); assert.equal(api.authorizationRequests, 1);
  });
  await check('已拒绝自动授权只保留一个恢复入口，点击后直接打开设置', async () => {
    const api = apiMock(); api.authSetting['scope.bluetooth'] = false; let opened = 0;
    api.openSetting = options => { opened++; api.authSetting['scope.bluetooth'] = true; options.success({ authSetting: api.authSetting }); };
    const page = createPage(api);
    try {
      page.onLoad(); page.onShow(); await page.bluetoothRequest;
      assert.equal(api.authorizationRequests, 0); assert.equal(page.data.bluetoothPermissionState, 'miniDenied'); assert.equal(page.data.bluetoothPermissionAction, '去开启');
      page.resolveBluetoothPermission(); assert.equal(opened, 1); await page.refreshBluetoothPermission(); assert.equal(page.data.bluetoothPermissionState, 'granted');
      page.onHide(); page.onShow(); await page.refreshBluetoothPermission(); assert.equal(api.authorizationRequests, 0);
    } finally { page.onHide(); page.onUnload(); }
  });
  await check('声明缺失保留友好提示，返回前台不重复授权或显示恢复按钮', async () => {
    const api = apiMock(); api.authorize = options => { api.authorizationRequests++; options.fail({ errMsg: 'authorize:fail api scope is not declared in the privacy agreement' }); };
    const page = createPage(api);
    try {
      page.onLoad(); page.onShow(); await page.bluetoothRequest; assert.equal(page.data.bluetoothPermissionState, 'privacyDeclarationMissing'); assert.equal(page.data.bluetoothPermissionAction, '');
      page.onHide(); page.onShow(); await page.refreshBluetoothPermission(); assert.equal(api.authorizationRequests, 1); assert.equal(page.data.bluetoothPermissionState, 'privacyDeclarationMissing');
    } finally { page.onHide(); page.onUnload(); }
  });
  await check('蓝牙首次授权先处理隐私，再请求小程序蓝牙权限', async () => {
    const steps = []; const api = { getPrivacySetting(options) { options.success({ needAuthorization: true }); },
      requirePrivacyAuthorize(options) { steps.push('privacy'); options.success({}); }, getSetting(options) { options.success({ authSetting: {} }); },
      authorize(options) { steps.push(options.scope); options.success({}); }, getSystemSetting() { return { bluetoothEnabled: true }; } };
    await ensureBluetooth(api, call); assert.deepEqual(steps, ['privacy', 'scope.bluetooth']);
  });
  await check('已拒绝的小程序蓝牙权限提示设置入口且不重复弹窗', async () => {
    let asked = false; const api = { getSetting(options) { options.success({ authSetting: { 'scope.bluetooth': false } }); }, authorize() { asked = true; } };
    await assert.rejects(ensureBluetooth(api, call), error => error.code === 'miniDenied' && error.fatal); assert.equal(asked, false);
  });
  await check('隐私拒绝不会继续申请蓝牙权限', async () => {
    let checked = false; const api = { getPrivacySetting(options) { options.success({ needAuthorization: true }); }, requirePrivacyAuthorize(options) { options.fail({}); }, getSetting() { checked = true; } };
    await assert.rejects(ensureBluetooth(api, call), error => error.code === 'privacyDenied'); assert.equal(checked, false);
  });
  await check('未声明蓝牙用途的真实平台错误有明确后台配置提示', async () => {
    const detail = 'authorize:fail api scope is not declared in the privacy agreement';
    const api = { getSetting(options) { options.success({ authSetting: {} }); }, authorize(options) { options.fail({ errMsg: detail, errno: 112 }); } };
    await assert.rejects(ensureBluetooth(api, call), error => error.code === 'privacyDeclarationMissing' && error.detail === detail && error.fatal);
  });
  await check('区分系统蓝牙拒绝与手机蓝牙关闭', async () => {
    const allowed = { getSetting(options) { options.success({ authSetting: { 'scope.bluetooth': true } }); } };
    await assert.rejects(ensureBluetooth(Object.assign({}, allowed, { getAppAuthorizeSetting() { return { bluetoothAuthorized: 'denied' }; } }), call), error => error.code === 'systemDenied');
    await assert.rejects(ensureBluetooth(Object.assign({}, allowed, { getSystemSetting() { return { bluetoothEnabled: false }; } }), call), error => error.code === 'bluetoothDisabled');
  });
  await check('授权失败停止蓝牙连接重试并保留可恢复错误状态', async () => {
    const api = apiMock(); api.getSetting = options => options.success({ authSetting: { 'scope.bluetooth': false } });
    const states = []; const connection = new Connection(api, state => states.push(state), () => {});
    try { connection.configure(pairing, 'bluetooth'); connection.show(); await new Promise(resolve => setImmediate(resolve));
      assert.equal(connection.paused, true); assert.equal(states.at(-1), 'error'); assert.equal(Boolean(connection.retry), false); }
    finally { connection.stop(); }
  });
  await check('加密包在无 Node 与 Web Crypto 的小程序环境可运行', () => {
    const module = { exports: {} }; vm.runInNewContext(fs.readFileSync(path.resolve('miniprogram/lib/crypto.js'), 'utf8'), {
      module, exports: module.exports, Uint8Array, Uint32Array, Int32Array, ArrayBuffer, DataView });
    const data = Uint8Array.from([1, 2, 3]); const nonce = new Uint8Array(12); const aad = B.utf8('PD1');
    assert.equal(module.exports.p256.getPublicKey(key,false).length,65);
    const cipher = module.exports.gcm(key, nonce, aad).encrypt(data);
    assert.deepEqual(module.exports.gcm(key, nonce, aad).decrypt(cipher), data);
    assert.equal(B.hex(module.exports.hmac(module.exports.sha256, key, data)), crypto.createHmac('sha256', key).update(data).digest('hex'));
  });
  await check('中文、表情与二进制编码和标准实现一致', () => { const input = '电脑性能 🖥️'; assert.equal(B.text(B.utf8(input)), input); assert.equal(B.base64(B.utf8(input)), Buffer.from(input).toString('base64')); assert.throws(() => B.unbase64('@@@=')); });
  await check('扫码配对兼容原二维码并校验小程序协议', () => { const encoded = 'pulsedesk://pair?data=' + Buffer.from(JSON.stringify(pairing)).toString('base64url'); assert.deepEqual(P.parsePairing(encoded), pairing); const old = Object.assign({}, pairing); delete old.miniProgram; assert.throws(() => P.parsePairing(JSON.stringify(old)), /更新电脑端/); assert.throws(() => P.parsePairing(JSON.stringify(Object.assign({}, pairing, { token: 'bad' })))); });
  await check('USB 直连二维码明确提示使用原生客户端，不误存为小程序配对', () => {
    const usb = Object.assign({}, pairing, { mode: 'usb', usbProtocol: 1 });
    assert.throws(() => P.parsePairing(JSON.stringify(usb)), /微信小程序不支持 USB 直连/);
    assert.equal(D.settings({ mode: 'usb' }).mode, 'auto');
  });
  await check('双向 HMAC 与标准 AES-GCM 互通并保留零值', async () => { const result = await secure(); await result.client.accept(encrypted(result.sessionKey, sample())); assert.equal(result.values[0].cpu.usage, 0); assert.equal(result.values[0].cpu.temperature, null); });
  await check('双向保活使用会话密钥和独立标签，不触碰数据流计数', async () => {
    const value = await secure(1); const ping = JSON.parse(B.text(value.client.ping()));
    assert.equal(ping.type, 'ping'); assert.equal(ping.counter, 0);
    assert.equal(ping.proof, crypto.createHmac('sha256', value.sessionKey).update('PD2-ping').update('0').digest('base64'));
    await value.client.accept({ type: 'pong', counter: 0, proof: crypto.createHmac('sha256', value.sessionKey).update('PD2-pong').update('0').digest('base64') });
    assert.equal(value.values.length, 0); await value.client.accept(encrypted(value.sessionKey, sample())); assert.equal(value.values.length, 1);
  });
  await check('拒绝篡改、重放和未发送过的保活响应，旧服务端不发送保活', async () => {
    assert.equal((await secure()).client.ping(), null);
    for (const kind of ['tamper', 'replay', 'unsent']) {
      const value = await secure(1); value.client.ping();
      const pong = { type: 'pong', counter: kind === 'unsent' ? 1 : 0, proof: B.base64(P.proof(value.sessionKey, 'PD2-pong', B.utf8(kind === 'unsent' ? '1' : '0'), new Uint8Array(0))) };
      if (kind === 'tamper') pong.proof = B.base64(new Uint8Array(32));
      if (kind === 'replay') await value.client.accept(pong);
      await assert.rejects(value.client.accept(pong), error => error.fatal === true);
    }
  });
  await check('电脑身份不匹配时不发送认证证明', async () => { let sent = false; const client = new P.SecureClient(pairing, async () => key, () => { sent = true; }, () => {}); await assert.rejects(client.accept({ type: 'challenge', protocol: 1, transportProtocol: 2, serverId: '其他电脑', nonce: B.base64(key) })); assert.equal(sent, false); });
  await check('篡改密文、重放计数和更换随机前缀均被拒绝', async () => {
    for (const kind of ['tamper', 'replay', 'prefix']) { const result = await secure(); const first = encrypted(result.sessionKey, sample()); await result.client.accept(first);
      const next = kind === 'replay' ? first : encrypted(result.sessionKey, sample(2), 1, kind === 'prefix' ? [4, 3, 2, 1] : [1, 2, 3, 4]);
      if (kind === 'tamper') { const bytes = Buffer.from(next.ciphertext, 'base64'); bytes[0] ^= 1; next.ciphertext = bytes.toString('base64'); }
      await assert.rejects(result.client.accept(next)); assert.equal(result.values.length, 1); }
  });
  await check('重复和乱序快照不污染已认证数据', async () => { const result = await secure(); await result.client.accept(encrypted(result.sessionKey, sample(2), 0)); await result.client.accept(encrypted(result.sessionKey, sample(1), 1)); assert.equal(result.values.length, 1); });
  await check('TCP 分包、粘包和中文边界可正确解析', async () => { const result = await secure(); const input = B.utf8(JSON.stringify(encrypted(result.sessionKey, sample(), 0)) + '\n' + JSON.stringify(encrypted(result.sessionKey, sample(2), 1)) + '\n'); for (let i = 0; i < input.length; i += 17) await result.client.feed(input.slice(i, i + 17)); assert.equal(result.values.length, 2); assert.throws(() => result.client.feed(new Uint8Array(65538).fill(65))); });
  await check('BLE 分片重组覆盖最小 MTU 和超时、乱序', () => { const input = B.utf8('真实指标'.repeat(100)); const frames = F.fragment(input, 42); const assembler = new F.Reassembler(); let output; for (const frame of frames) output = assembler.accept(frame); assert.deepEqual(output, input); assert.throws(() => new F.Reassembler().accept(frames[1])); let now = 0; const expired = new F.Reassembler(() => now); expired.accept(frames[0]); now = 5001; assert.throws(() => expired.accept(frames[1])); });
  await check('无数据、零值、过期和全隐藏设置有明确结果', () => { const normal = D.view(sample()); assert.equal(normal.cards[0].usage, '0'); assert.equal(normal.cards[0].temperature, '—'); assert.equal(D.view(sample(), true).cards[0].usage, '—'); const value = D.settings({ visible: Object.fromEntries(Object.keys(D.defaults.visible).map(type => [type, false])) }); assert.equal(value.visible.cpu, true); });
  await check('曲线在缺失值和采样断流处断开', () => { const history = { items: [sample(1), sample(2), Object.assign(sample(3), { cpu: { usage: null } }), sample(7), sample(8)] }; assert.equal(D.segments(history, 'cpu.usage', 100, 50).length, 2); });
  await check('后台释放连接，手动断开后回前台保持断开', () => { const api = apiMock(); const states = []; const connection = new Connection(api, state => states.push(state), () => {}); connection.configure(pairing, 'wifi'); connection.show(); assert.equal(api.sockets.length, 1); connection.hide(); assert.equal(api.sockets[0].closed, true); connection.show(); assert.equal(api.sockets.length, 2); connection.disconnect(); connection.hide(); connection.show(); assert.equal(api.sockets.length, 2); connection.stop(); });
  await check('自动模式回退蓝牙并在 Wi-Fi 恢复后关闭旧连接', async () => {
    const transports = require('../miniprogram/lib/transports'); const original = transports.ble; let bluetooth; const values = [];
    const serverNonce = new Uint8Array(32).fill(1);
    const commands = [];
    const challenge = { gameProtocol: 1, type: 'challenge', protocol: 1, transportProtocol: 2, serverId: pairing.serverId, nonce: B.base64(serverNonce) };
    function response(bytes, receive) { const auth = JSON.parse(B.text(new Uint8Array(bytes))); const clientNonce = B.unbase64(auth.nonce);
      const welcome = { type: 'welcome', protocol: 1, transportProtocol: 2, serverId: pairing.serverId, proof: B.base64(P.proof(key, 'PD2-server', clientNonce, serverNonce)) };
      receive(B.utf8(JSON.stringify(welcome) + '\n' + JSON.stringify(encrypted(P.proof(key, 'PD2-session', serverNonce, clientNonce), sample(3))) + '\n')); }
    transports.ble = (api, config, receive) => {
      bluetooth = { closed: false, write(bytes) {
          const message = JSON.parse(B.text(bytes));
          if (message.type === 'game') commands.push(message.enabled);
          else response(bytes, receive);
        }, close() { this.closed = true; } };
      queueMicrotask(() => receive(B.utf8(JSON.stringify(challenge) + '\n'))); return bluetooth;
    };
    const api = apiMock(); const connection = new Connection(api, () => {}, (value, kind) => values.push(kind));
    try {
      connection.setGame(true); connection.configure(pairing); connection.show(); api.sockets[0].error(); clearTimeout(connection.retry); connection.resume();
      api.sockets[1].error(); clearTimeout(connection.retry); connection.resume();
      await new Promise(resolve => setImmediate(resolve)); assert.equal(values[0], 'bluetooth');
      connection.setGame(false); connection.setGame(true);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(commands, [true, false, true]);
      connection.start('wifi', true); const socket = api.sockets[2];
      socket.message({ message: B.buffer(B.utf8(JSON.stringify(challenge) + '\n')) }); await new Promise(resolve => setImmediate(resolve));
      response(socket.written, bytes => socket.message({ message: B.buffer(bytes) })); await new Promise(resolve => setImmediate(resolve));
      const resumed = JSON.parse(B.text(new Uint8Array(socket.written)));
      assert.equal(resumed.type, 'game'); assert.equal(resumed.enabled, true);
      assert.equal(values[1], 'wifi'); assert.equal(bluetooth.closed, true); assert.equal(connection.active.kind, 'wifi');
    } finally { connection.stop(); transports.ble = original; }
  });
  await check('默认整日常亮、独立计时、休息和唤醒随游戏页同步', () => {
    const api = apiMock(), page = createPage(api);
    api.storage.set('glancerelay-settings', { protection: true });
    page.onLoad(); page.onShow();
    try {
      page.savePairing(JSON.stringify(pairing));
      page.toggleGame();
      page.lastTouch -= 86400000; page.tick();
      assert.ok(!page.data.rest && !page.data.dim && page.data.settings.keepScreenOn && page.connection.gameRequested);
      for (const [key, value] of [['protection', false], ['dimMinutes', '1'], ['restMinutes', '10']])
        page.preference({ currentTarget: { dataset: { key } }, detail: { value } });
      assert.equal(api.storage.get('glancerelay-settings').restMinutes, 10);
      page.lastTouch -= 60000; page.tick();
      assert.ok(page.data.dim && !page.data.rest && page.data.shift === '0px,0px');
      page.lastTouch -= 540000; page.tick();
      assert.ok(page.data.rest && !page.connection.gameRequested);
      page.wake();
      assert.ok(!page.data.rest && !page.data.dim && page.connection.gameRequested);
      page.onHide(); assert.equal(page.connection.gameRequested, false);
    } finally { page.onUnload(); }
  });
  await check('小程序独立记住游戏视图并在下次进入时自动订阅', () => {
    const api = apiMock(), first = createPage(api);
    first.onLoad(); first.onShow();
    try { first.savePairing(JSON.stringify(pairing)); first.toggleGame(); }
    finally { first.onHide(); first.onUnload(); }
    const next = createPage(api);
    next.onLoad(); next.onShow();
    try {
      assert.ok(next.data.gameMode && next.connection.gameRequested);
      next.toggleGame();
      assert.equal(api.storage.get('glancerelay-view'), 'system');
      assert.equal(next.connection.gameRequested, false);
    } finally { next.onHide(); next.onUnload(); }
  });
  await check('页面操作保留设置、清除配对输入并处理隐私授权', () => {
    const api = apiMock(); const page = createPage(api);
    page.onLoad(); page.onShow(); page.savePairing(JSON.stringify(pairing)); assert.equal(page.data.hasPairing, true); assert.equal(page.data.pairingInput, '');
    page.preference({ currentTarget: { dataset: { key: 'theme' } }, detail: { value: 'light' } }); assert.equal(api.storage.get('glancerelay-settings').theme, 'light');
    let decision; api.events.privacy(value => { decision = value.event; }); page.agreePrivacy(); assert.equal(decision, 'agree');
    page.disconnect(); assert.equal(page.data.cards[0].usage, '—'); page.forget(); assert.equal(page.data.hasPairing, false); assert.equal(api.storage.has('glancerelay-pairing-v2'), false); page.onHide(); page.onUnload();
  });
  if (!process.argv.includes('--unit-only')) {
    await fixture(false, async info => {
      await check('真实 C# TCP 服务与小程序加密客户端端到端互通', async () => { const value = await receiveReal(info); assert.equal(value.cpu.name, '验收 CPU'); assert.equal(value.cpu.usage, 0); assert.equal(value.cpu.temperature, null); });
      await check('真实 TCP 连接按需订阅并停止帧率采集', async () => {
        assert.equal((await receiveReal(info, false, true)).details.game.state, 'disabled');
      });
      await check('候选包只靠小程序切换即可启停采集，不启动电脑网页', async () => {
        const { verifyPage } = require('./mini-game-installed.test.cjs');
        await verifyPage({ ...pairing, miniProgram: { ...pairing.miniProgram, port: info.port } }, '隔离服务', { concurrent: true });
      });
      await check('真实服务拒绝错误配对密钥且不发送快照', async () => { assert.equal(await receiveReal(info, true), null); });
    });
    if (!process.argv.includes('--skip-live')) await fixture(true, async info => { await check('经加密 TCP 读取本机真实采集指标', async () => { const value = await receiveReal(info); assert.equal(value.serverId, pairing.serverId); assert.ok(value.cpu.name.length > 0); assert.ok(Number.isFinite(value.cpu.usage)); assert.ok(Number.isFinite(value.memory.used)); fs.mkdirSync('artifacts', { recursive: true }); fs.writeFileSync('artifacts/miniprogram-live-verification.json', JSON.stringify({ capturedAt: new Date().toISOString(), transport: 'TCP 回环连接', cpuName: value.cpu.name, cpuUsage: value.cpu.usage, cpuTemperature: value.cpu.temperature, memoryUsed: value.memory.used, simulatedPhoneAPI: true }, null, 2)); }); });
  }
  console.log('小程序验证完成：' + passed + ' 项。');
}
main().catch(error => { console.error('小程序验证失败：' + error.message); process.exitCode = 1; });
