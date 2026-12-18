'use strict';
const B = require('./bytes');
const T = require('./transports');
const { p256, sha256, gcm } = require('./crypto');
const { parsePairing, ProtocolError } = require('./protocol');
const prefix = Uint8Array.from('3059301306072a8648ce3d020106082a8648ce3d030107034200'.match(/../g), value => parseInt(value, 16));
const label = B.utf8('GR-PAIR-1');
class PairingCandidate {
  constructor(privateKey, nonce, name) {
    this.privateKey = privateKey; this.nonce = nonce; this.publicKey = B.concat(prefix, p256.getPublicKey(privateKey, false));
    this.request = { type: 'pairRequest', name: String(name || '屏脉微信小程序').slice(0, 64), publicKey: B.base64(this.publicKey), nonce: B.base64(nonce) };
  }
  pending(value) {
    const serverKey = B.unbase64(value.serverPublicKey);
    if (!/^[a-f0-9]{40}$/.test(value.id) || serverKey.length !== 91 || !B.equal(serverKey.slice(0, prefix.length), prefix)) throw new ProtocolError('电脑申请响应无效');
    const code = B.hex(sha256(B.concat(label, this.publicKey, this.nonce, serverKey))).slice(0, 12).toUpperCase();
    if (value.code !== code) throw new ProtocolError('连接申请码校验失败，请重新申请');
    this.id = value.id; this.code = code; this.serverKey = serverKey; return code;
  }
  approved(value) {
    if (value.state !== 'approved' || value.id !== this.id || value.code !== this.code || !value.envelope) throw new ProtocolError('连接申请未获批准');
    const serverKey = B.unbase64(value.envelope.serverPublicKey);
    if (!B.equal(serverKey, this.serverKey)) throw new ProtocolError('电脑申请身份已变化，请重新申请');
    const secret = p256.getSharedSecret(this.privateKey, serverKey.slice(prefix.length), false).slice(1, 33);
    const key = sha256(B.concat(label, this.nonce, secret, this.publicKey, serverKey));
    try {
      const nonce = B.unbase64(value.envelope.nonce); if (nonce.length !== 12) throw new Error();
      return parsePairing(B.text(gcm(key, nonce, B.utf8('GR-PAIR-1:' + this.id + ':' + this.code)).decrypt(B.unbase64(value.envelope.ciphertext))));
    } catch (error) { if (error instanceof ProtocolError) throw error; throw new ProtocolError('配对信息认证失败，请重新申请'); }
    finally { key.fill(0); secret.fill(0); }
  }
  close() { this.privateKey.fill(0); }
}
class PairingRequest {
  constructor(api, onState, onApproved) { this.api = api; this.onState = onState; this.onApproved = onApproved; this.generation = 0; }
  stop() { this.generation++; clearTimeout(this.timeout); if (this.transport) this.transport.close(); if (this.candidate) this.candidate.close(); this.transport = null; this.candidate = null; }
  async start(device) {
    this.stop(); const generation = this.generation;
    const fail = error => { if (generation !== this.generation) return; this.stop(); this.onState({ state: 'error', message: error.message || '连接申请未完成，请重试', code: '' }); };
    this.onState({ state: 'requesting', message: '正在向电脑发出连接申请…', code: '' });
    try {
      const random = async () => new Uint8Array((await T.call(this.api, 'getRandomValues', { length: 32 })).randomValues);
      const privateKey = await random(), nonce = await random(); if (generation !== this.generation) { privateKey.fill(0); return; }
      this.candidate = new PairingCandidate(privateKey, nonce);
      let buffer = new Uint8Array(0), stage = 'challenge';
      const receive = bytes => {
        if (generation !== this.generation) return;
        try {
          buffer = B.concat(buffer, new Uint8Array(bytes)); if (buffer.length > 65536) throw new Error('电脑消息过长');
          let index;
          while ((index = buffer.indexOf(10)) >= 0) {
            const value = JSON.parse(B.text(buffer.slice(0, index))); buffer = buffer.slice(index + 1);
            if (stage === 'challenge') {
              if (value.type !== 'challenge' || value.pairingRequestProtocol !== 1 || device.serverId && device.serverId !== value.serverId) throw new ProtocolError('电脑端尚不支持连接申请，请更新电脑端或扫码');
              stage = 'pending'; this.transport.write(B.utf8(JSON.stringify(this.candidate.request) + '\n'));
            } else if (value.type === 'pairPending' && stage === 'pending') {
              stage = 'result'; this.onState({ state: 'pending', message: '请在电脑端核对申请码并同意连接', code: this.candidate.pending(value.request) });
            } else if (value.type === 'pairResult' && stage === 'result') {
              if (value.request.state !== 'approved') throw new ProtocolError(value.request.state === 'rejected' ? '电脑已拒绝连接申请，可重新申请' : '申请已过期，请重新申请');
              const pairing = this.candidate.approved(value.request);
              if (device.serverId && pairing.serverId !== device.serverId) throw new ProtocolError('电脑身份与发现结果不一致');
              if (device.host) pairing.host = device.host;
              this.stop(); this.onState({ state: 'approved', message: '电脑已同意，正在建立加密连接', code: '' }); this.onApproved(pairing); return;
            } else throw new ProtocolError('电脑申请消息无效');
          }
        } catch (error) { fail(error); }
      };
      if (device.transport === 'bluetooth') {
        this.transport = T.ble(this.api, { miniProgram: { bleService: device.bleService, bleWrite: '4f903ce3-e2d0-4e3e-9b4b-f79be9027733', bleNotify: '4f903ce3-e2d0-4e3e-9b4b-f79be9027734' } }, receive, fail);
      } else this.transport = T.tcp(this.api, { host: device.host, miniProgram: { port: device.miniProgramPort || 47633 } }, receive, fail);
      this.timeout = setTimeout(() => fail(new Error('电脑未在 90 秒内确认，请重新申请')), 90000);
    } catch (error) { fail(error); }
  }
}
module.exports = { PairingCandidate, PairingRequest };
