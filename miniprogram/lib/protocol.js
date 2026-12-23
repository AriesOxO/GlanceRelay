'use strict';
const B = require('./bytes');
const { hmac, sha256, gcm } = require('./crypto');
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
class ProtocolError extends Error { constructor(message) { super(message); this.fatal = true; } }
function parsePairing(input) {
  try {
    if (typeof input !== 'string' || input.length > 8192) throw new Error();
    let raw = input.trim();
    if (raw.startsWith('pulsedesk://pair?data=')) {
      let encoded = raw.slice(22).replace(/-/g, '+').replace(/_/g, '/');
      encoded += '='.repeat((4 - encoded.length % 4) % 4); raw = B.text(B.unbase64(encoded));
    }
    const value = JSON.parse(raw);
    if (value.mode === 'usb') throw new ProtocolError('微信小程序不支持 USB 直连，请使用 Android 版屏脉扫描此二维码');
    if (value.protocol !== 1 || typeof value.serverId !== 'string' || !value.serverId || value.serverId.length > 128 || B.unbase64(value.token).length !== 32) throw new Error();
    if (!value.miniProgram || value.miniProgram.transportProtocol !== 2) throw new ProtocolError(value.os === 'macos'
      ? '请更新 Mac 版屏脉后重新扫描配对二维码'
      : '请更新电脑端后重新扫描配对二维码');
    const mini = value.miniProgram;
    const parts = String(value.host).split('.');
    if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)
      || !Number.isInteger(mini.port) || mini.port < 1024 || mini.port > 65535) throw new Error();
    if (![mini.bleService, mini.bleWrite, mini.bleNotify].every(id => typeof id === 'string' && UUID.test(id))) throw new Error();
    return { protocol: 1, serverId: value.serverId, name: String(value.name || '我的电脑').slice(0, 128),
      host: parts.map(Number).join('.'), token: value.token, miniProgram: {
        port: mini.port, transportProtocol: 2, bleService: mini.bleService.toLowerCase(),
        bleWrite: mini.bleWrite.toLowerCase(), bleNotify: mini.bleNotify.toLowerCase() } };
  } catch (error) { if (error instanceof ProtocolError) throw error; throw new ProtocolError('配对信息无效，请扫描电脑端的完整二维码'); }
}
function proof(key, label, first, second) { return hmac(sha256, key, B.concat(B.utf8(label), first, second)); }
class SecureClient {
  constructor(pairing, randomBytes, send, onSample, onReady) {
    this.pairing = pairing; this.randomBytes = randomBytes; this.send = send; this.onSample = onSample; this.onReady = onReady;
    this.stage = 'challenge'; this.closed = false; this.pending = new Uint8Array(0); this.queue = Promise.resolve(); this.lastSequence = -1;
    this.keepAliveProtocol = 0; this.pingCounter = 0; this.lastPong = -1;
  }
  feed(bytes) {
    if (this.closed) return Promise.resolve();
    const joined = B.concat(this.pending, new Uint8Array(bytes)); let start = 0;
    for (let i = 0; i < joined.length; i++) {
      if (i - start > 65536) throw new ProtocolError('电脑消息超过长度限制');
      if (joined[i] === 10) {
        const line = joined.slice(start, i); start = i + 1;
        this.queue = this.queue.then(() => { if (!this.closed) return this.accept(JSON.parse(B.text(line))); });
      }
    }
    this.pending = joined.slice(start);
    return this.queue;
  }
  async accept(message) {
    try {
      if (this.stage === 'challenge') {
        if (message.type !== 'challenge' || message.protocol !== 1 || message.transportProtocol !== 2 || message.serverId !== this.pairing.serverId) throw new Error();
        this.serverNonce = B.unbase64(message.nonce); if (this.serverNonce.length !== 32) throw new Error();
        this.gameProtocol = message.gameProtocol === 1; this.gameCounter = 0;
        this.keepAliveProtocol = message.keepAliveProtocol === 1 ? 1 : 0;
        this.key = B.unbase64(this.pairing.token); this.clientNonce = await this.randomBytes(32);
        if (this.closed) return;
        if (!(this.clientNonce instanceof Uint8Array) || this.clientNonce.length !== 32) throw new Error();
        this.stage = 'welcome';
        await this.send(B.utf8(JSON.stringify({ type: 'auth', transportProtocol: 2, nonce: B.base64(this.clientNonce),
          proof: B.base64(proof(this.key, 'PD2-client', this.serverNonce, this.clientNonce)) }) + '\n'));
      } else if (this.stage === 'welcome') {
        if (message.type !== 'welcome' || message.protocol !== 1 || message.transportProtocol !== 2 || message.serverId !== this.pairing.serverId
          || !B.equal(B.unbase64(message.proof), proof(this.key, 'PD2-server', this.clientNonce, this.serverNonce))) throw new Error();
        this.sessionKey = proof(this.key, 'PD2-session', this.serverNonce, this.clientNonce); this.key.fill(0); this.stage = 'stream';
        if (this.onReady) this.onReady();
      } else {
        if (message.type === 'pong' && this.keepAliveProtocol === 1) {
          if (!Number.isSafeInteger(message.counter) || message.counter < 0 || message.counter <= this.lastPong || message.counter >= this.pingCounter
            || !B.equal(B.unbase64(message.proof), proof(this.sessionKey, 'PD2-pong', B.utf8(String(message.counter)), new Uint8Array(0)))) throw new Error();
          this.lastPong = message.counter;
          console.info('蓝牙保活诊断：已确认第 ' + (message.counter + 1) + ' 次双向保活'); return;
        }
        if (message.type !== 'encrypted') throw new Error();
        const nonce = B.unbase64(message.nonce); if (nonce.length !== 12) throw new Error();
        const prefix = B.hex(nonce.slice(0, 4)); const counter = B.hex(nonce.slice(4));
        if (this.prefix && (this.prefix !== prefix || counter <= this.counter)) throw new Error();
        const value = JSON.parse(B.text(gcm(this.sessionKey, nonce, B.utf8('PD1')).decrypt(B.unbase64(message.ciphertext))));
        if (value.type !== 'snapshot' || value.protocol !== 1 || value.serverId !== this.pairing.serverId
          || !Number.isSafeInteger(value.sequence) || value.sequence < 0 || !Number.isSafeInteger(value.timestamp) || value.timestamp <= 0) throw new Error();
        this.prefix = prefix; this.counter = counter;
        if (value.sequence <= this.lastSequence || value.timestamp <= (this.lastTimestamp || 0)) return;
        this.lastSequence = value.sequence; this.lastTimestamp = value.timestamp; this.onSample(value);
      }
    } catch (_) { throw new ProtocolError('电脑身份校验或数据认证失败，请重新配对'); }
  }
  game(enabled) {
    if (this.closed || this.stage !== 'stream' || !this.gameProtocol) return null;
    const counter = this.gameCounter++;
    return B.utf8(JSON.stringify({ type: 'game', enabled, counter,
      proof: B.base64(proof(this.sessionKey, 'PD2-game', B.utf8(String(counter)), Uint8Array.of(enabled ? 1 : 0))) }) + '\n');
  }
  ping() {
    if (this.closed || this.stage !== 'stream' || this.keepAliveProtocol !== 1) return null;
    if (!Number.isSafeInteger(this.pingCounter + 1)) throw new ProtocolError('保活计数已耗尽，请重新连接');
    const counter = this.pingCounter++;
    return B.utf8(JSON.stringify({ type: 'ping', counter,
      proof: B.base64(proof(this.sessionKey, 'PD2-ping', B.utf8(String(counter)), new Uint8Array(0))) }) + '\n');
  }
  close() { this.closed = true; if (this.key) this.key.fill(0); if (this.sessionKey) this.sessionKey.fill(0); this.pending = new Uint8Array(0); }
}
module.exports = { ProtocolError, parsePairing, proof, SecureClient };
