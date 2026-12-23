'use strict';
// 微信页面与协议使用候选包原代码。只模拟微信宿主接口，用 Node TCP 连接当前已安装的电脑服务。
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { setTimeout: wait } = require('node:timers/promises');

async function installed() {
  const url = 'http://127.0.0.1:47630/api/';
  const { version } = await (await fetch(url + 'health')).json();
  const { pairing } = await (await fetch(url + 'local-config')).json();
  return verifyPage(pairing, version, { live: process.argv.includes('--live'), concurrent: process.argv.includes('--concurrent') });
}
async function verifyPage(pairing, version, { live = false, concurrent = false, shared = false } = {}) {
  const file = path.resolve('artifacts/miniprogram-candidate/miniprogram/pages/dashboard/index.js');
  const storage = new Map([['glancerelay-pairing-v2', pairing], ['glancerelay-settings', { mode: 'wifi' }]]);
  const writes = [];
  const wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    getRandomValues: options => options.success({ randomValues: new Uint8Array(crypto.randomBytes(options.length)).buffer }),
    getSetting: options => options.success({ authSetting: { 'scope.bluetooth': true } }),
    createSelectorQuery: () => ({ in() { return this; }, selectAll() { return this; }, fields() { return this; }, exec() {} }),
    createTCPSocket() {
      const socket = new net.Socket();
      return {
        onMessage(fn) { socket.on('data', data => fn({ message: Uint8Array.from(data).buffer })); },
        onError(fn) { socket.on('error', fn); },
        onClose(fn) { socket.on('close', fn); },
        connect(options) { socket.connect(options.port, options.address); },
        write(bytes) {
          const data = Buffer.from(bytes);
          const message = JSON.parse(data.toString());
          if (message.type === 'game') writes.push(message.enabled);
          socket.write(data);
        },
        close() { socket.destroy(); }
      };
    }
  };
  let page;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { wx, Page: value => { page = value; }, console,
    require: name => require(path.resolve(path.dirname(file), name)), setInterval, clearInterval, Date });
  page.setData = (patch, callback) => { Object.assign(page.data, patch); if (callback) callback(); };
  const state = () => page.latest?.details?.game?.state;
  async function until(label, condition, limit = 12000) {
    const deadline = Date.now() + limit;
    while (Date.now() < deadline) {
      if (condition()) { console.log('通过：' + label + '，采集状态 ' + state()); return; }
      await wait(120);
    }
    throw new Error(label + '超时，当前状态 ' + (state() || page.data.state));
  }
  page.onLoad();
  try {
    page.onShow();
    await until('小程序连接 ' + version, () => !!page.latest);
    const initial = state();
    page.toggleGame();
    if (!page.connection.active.client.gameProtocol) {
      throw new Error('当前电脑端没有声明游戏订阅能力，小程序无法发起采集。页面状态 ' + state());
    }
    if (!shared && initial !== 'disabled') throw new Error('已有其他设备订阅，无法验证从空闲启动，请使用隔离测试');
    const active = () => ['waiting', 'live', 'paused'].includes(state());
    await until(shared ? '小程序加入已有采集' : '仅由小程序游戏页启动前台采集', () => writes[0] === true && active());
    if (live) {
      await until('前台应用返回真实帧率', () => state() === 'live' && Number.isFinite(page.latest.details.game.fps), 30000);
      console.log('前台采样帧率 ' + page.data.game.fps + ' FPS');
    }
    // 保持第一个订阅者在线，第二个独立页面切换不应中断第一个订阅者。
    if (concurrent) await verifyPage(pairing, version, { shared: true });
    const released = () => shared ? active() : state() === 'disabled';
    let sequence = page.latest.sequence;
    page.openSettings();
    await until('小程序打开设置停止请求', () => writes[1] === false && page.latest.sequence > sequence && released());
    sequence = page.latest.sequence;
    page.closeSettings();
    await until('关闭设置恢复请求', () => writes[2] === true && page.latest.sequence > sequence && active());
    sequence = page.latest.sequence;
    page.toggleGame();
    await until(shared ? '退出游戏页不影响其他订阅者' : '小程序切回系统页释放采集',
      () => writes[3] === false && page.latest.sequence > sequence && released());
  } finally { page.onHide(); page.onUnload(); }
}
module.exports = { verifyPage };
if (require.main === module) installed().catch(error => { console.error('安装版游戏订阅验证失败：' + error.message); process.exitCode = 1; });
