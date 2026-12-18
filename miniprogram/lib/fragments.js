'use strict';
const { concat } = require('./bytes');
const { ProtocolError } = require('./protocol');
function fragment(bytes, id, size = 20) {
  const capacity = size - 6; const count = Math.ceil(bytes.length / capacity);
  if (capacity < 1 || count < 1 || count > 4096 || bytes.length > 65536) throw new ProtocolError('蓝牙消息超过长度限制');
  const frames = [];
  for (let index = 0; index < count; index++) {
    const header = Uint8Array.from([id >>> 8, id & 255, index >>> 8, index & 255, count >>> 8, count & 255]);
    frames.push(concat(header, bytes.slice(index * capacity, (index + 1) * capacity)));
  }
  return frames;
}
class Reassembler {
  constructor(now = Date.now) { this.now = now; this.reset(); }
  reset() { this.parts = []; this.length = 0; this.id = null; this.count = 0; this.started = 0; }
  accept(frame) {
    const bytes = new Uint8Array(frame);
    if (bytes.length < 7) throw new ProtocolError('蓝牙分片无效');
    const id = (bytes[0] << 8) | bytes[1]; const index = (bytes[2] << 8) | bytes[3]; const count = (bytes[4] << 8) | bytes[5];
    if (!count || count > 4096 || index >= count || (this.id !== null && this.now() - this.started > 5000)) throw new ProtocolError('蓝牙消息不完整，请重新连接');
    if (this.id === null) { if (index !== 0) throw new ProtocolError('蓝牙分片乱序'); this.id = id; this.count = count; this.started = this.now(); }
    if (id !== this.id || count !== this.count || index !== this.parts.length) throw new ProtocolError('蓝牙分片乱序');
    this.length += bytes.length - 6; if (this.length > 65536) throw new ProtocolError('蓝牙消息超过长度限制');
    this.parts.push(bytes.slice(6));
    if (this.parts.length !== count) return null;
    const message = concat(...this.parts); this.reset(); return message;
  }
}
module.exports = { fragment, Reassembler };
