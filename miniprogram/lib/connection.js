'use strict';
const { SecureClient, ProtocolError } = require('./protocol');
const T = require('./transports');
class Connection {
  constructor(api, onState, onSample) {
    this.api = api; this.onState = onState; this.onSample = onSample; this.foreground = false; this.paused = false;
    this.generation = 0; this.failures = 0; this.tcpCreated = []; this.mode = 'auto'; this.lastWifiAttempt = 0;
  }
  setGame(enabled) {
    this.gameRequested = enabled;
    this.syncGame();
  }
  syncGame() {
    const attempt = this.active;
    const enabled = !!this.gameRequested;
    if (!attempt || attempt.failed || !!attempt.game === enabled) return;
    const bytes = attempt.client.game(enabled);
    if (!bytes) return;
    attempt.game = enabled;
    Promise.resolve().then(() => attempt.transport.write(bytes)).catch(attempt.fail);
  }
  configure(pairing, mode = 'auto') { this.stop(); this.pairing = pairing; this.mode = mode; this.paused = false; this.failures = 0; this.resume(); }
  show() { this.foreground = true; this.resume(); }
  hide() { this.foreground = false; this.stop(); this.onState('paused', '已暂停，回到前台后恢复连接'); }
  disconnect() { this.paused = true; this.stop(); this.onState('offline', '已断开连接'); }
  reconnect() { this.paused = false; this.failures = 0; this.stop(); this.resume(); }
  forget() { this.disconnect(); this.pairing = null; }
  stop() {
    this.generation++; clearTimeout(this.retry); clearTimeout(this.probeTimer);
    for (const attempt of [this.active, this.probe]) if (attempt) { clearTimeout(attempt.timeout); clearTimeout(attempt.keepAliveTimer); attempt.client.close(); attempt.transport.close(); }
    this.active = null; this.probe = null; this.retry = null; this.probeTimer = null;
  }
  resume() {
    if (!this.foreground || this.paused || !this.pairing || this.active) return;
    const kind = this.mode === 'bluetooth' || (this.mode === 'auto' && this.failures % 3 === 2) ? 'bluetooth' : 'wifi';
    this.onState(this.failures ? 'reconnecting' : 'connecting', kind === 'wifi' ? '正在连接局域网电脑…' : '正在寻找附近的电脑…');
    this.start(kind, false);
  }
  start(kind, probing) {
    const generation = this.generation; let attempt;
    const failed = error => {
      if (generation !== this.generation || !attempt || attempt.failed) return;
      attempt.failed = true; clearTimeout(attempt.timeout); clearTimeout(attempt.keepAliveTimer); attempt.client.close(); attempt.transport.close();
      if (probing && this.probe === attempt) { this.probe = null; this.scheduleProbe(); return; }
      if (this.active !== attempt) return; this.active = null;
      if (error.fatal) { this.paused = true; this.onState('error', error.message); return; }
      this.failures++; this.onState('reconnecting', error.message || '连接失败，稍后自动重试');
      this.retry = setTimeout(() => this.resume(), Math.min(60000, Math.max(15000, 2000 * Math.pow(2, Math.min(this.failures, 5)))));
    };
    try {
      if (kind === 'wifi') {
        if (typeof this.api.createTCPSocket !== 'function') throw new ProtocolError('当前微信版本不支持 TCP，请升级微信');
        const now = Date.now(); this.tcpCreated = this.tcpCreated.filter(time => now - time < 300000);
        if (this.tcpCreated.length >= 19) throw new Error('连接尝试较频繁，稍后重试');
        this.tcpCreated.push(now); this.lastWifiAttempt = now;
      }
      const client = new SecureClient(this.pairing, async length => new Uint8Array((await T.call(this.api, 'getRandomValues', { length })).randomValues),
        bytes => attempt.transport.write(bytes), sample => {
          if (generation !== this.generation || attempt.failed) return;
          if (probing && this.probe === attempt) {
            const previous = this.active; this.active = attempt; this.probe = null; probing = false; this.syncGame();
            if (previous) { clearTimeout(previous.timeout); clearTimeout(previous.keepAliveTimer); previous.client.close(); previous.transport.close(); }
          }
          clearTimeout(attempt.timeout); attempt.timeout = setTimeout(() => failed(new Error('数据流已中断，正在重新连接')), kind === 'bluetooth' ? 30000 : 12000); this.failures = 0;
          this.onState('connected', kind === 'wifi' ? 'Wi-Fi · 已加密连接' : '蓝牙 · 已加密连接'); this.onSample(sample, kind);
          if (kind === 'bluetooth') this.scheduleProbe();
        }, () => {
          if (!probing) this.syncGame();
          if (kind !== 'bluetooth' || client.keepAliveProtocol !== 1) return;
          const keepAlive = async () => {
            if (generation !== this.generation || !attempt || attempt.failed || !this.foreground) return;
            try {
              // 连续两次保活未获认证响应，主动结束失效会话；快照超时另行监测采集端。
              if (client.pingCounter - client.lastPong - 1 >= 2) throw new Error('蓝牙双向通信已中断，正在重新连接');
              const bytes = client.ping(); if (bytes) await attempt.transport.write(bytes);
            }
            catch (error) { failed(error); return; }
            if (generation === this.generation && !attempt.failed) attempt.keepAliveTimer = setTimeout(keepAlive, 8000);
          };
          attempt.keepAliveTimer = setTimeout(keepAlive, 8000);
        });
      attempt = { client, kind, fail: failed, failed: false, transport: null };
      if (probing) this.probe = attempt; else this.active = attempt;
      attempt.transport = T[kind === 'wifi' ? 'tcp' : 'ble'](this.api, this.pairing, bytes => {
        try { client.feed(bytes).catch(error => failed(error.fatal ? error : new ProtocolError('电脑消息无效，请重新连接'))); } catch (error) { failed(error); }
      }, failed);
      attempt.timeout = setTimeout(() => failed(new Error('连接或数据等待超时，请检查电脑端是否正在运行')), kind === 'bluetooth' ? 45000 : 12000);
    } catch (error) {
      if (attempt && attempt.transport) failed(error);
      else if (probing) { this.probe = null; this.scheduleProbe(); }
      else { this.active = null; this.failures++; this.onState(error.fatal ? 'error' : 'reconnecting', error.message);
        if (error.fatal) this.paused = true; else this.retry = setTimeout(() => this.resume(), 15000); }
    }
  }
  scheduleProbe() {
    if (this.mode !== 'auto' || !this.foreground || this.paused || this.probe || this.probeTimer) return;
    this.probeTimer = setTimeout(() => { this.probeTimer = null;
      if (this.active && this.active.kind === 'bluetooth') this.start('wifi', true); }, 30000);
  }
}
module.exports = { Connection };
