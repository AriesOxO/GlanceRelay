'use strict';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function utf8(text) {
  const escaped = encodeURIComponent(text); const bytes = [];
  for (let i = 0; i < escaped.length; i++) {
    if (escaped[i] === '%') { bytes.push(parseInt(escaped.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(escaped.charCodeAt(i));
  }
  return Uint8Array.from(bytes);
}
function text(bytes) { return decodeURIComponent(Array.from(bytes, byte => '%' + byte.toString(16).padStart(2, '0')).join('')); }
function concat(...parts) {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0; for (const part of parts) { result.set(part, offset); offset += part.length; } return result;
}
function base64(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const number = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    result += alphabet[(number >>> 18) & 63] + alphabet[(number >>> 12) & 63]
      + (i + 1 < bytes.length ? alphabet[(number >>> 6) & 63] : '=') + (i + 2 < bytes.length ? alphabet[number & 63] : '=');
  }
  return result;
}
function unbase64(value) {
  if (typeof value !== 'string' || value.length > 90000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('编码无效');
  const result = [];
  for (let i = 0; i < value.length; i += 4) {
    const number = (alphabet.indexOf(value[i]) << 18) | (alphabet.indexOf(value[i + 1]) << 12)
      | (Math.max(0, alphabet.indexOf(value[i + 2])) << 6) | Math.max(0, alphabet.indexOf(value[i + 3]));
    result.push((number >>> 16) & 255);
    if (value[i + 2] !== '=') result.push((number >>> 8) & 255);
    if (value[i + 3] !== '=') result.push(number & 255);
  }
  const bytes = Uint8Array.from(result);
  if (base64(bytes) !== value) throw new Error('编码无效');
  return bytes;
}
function equal(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0; for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i]; return difference === 0;
}
function hex(bytes) { return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(''); }
function buffer(bytes) { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }
module.exports = { utf8, text, concat, base64, unbase64, equal, hex, buffer };
