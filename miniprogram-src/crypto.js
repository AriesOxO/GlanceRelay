'use strict';
const bytes = require('../miniprogram/lib/bytes');
// 小程序服务上下文没有浏览器编码器，使用既有 UTF-8 实现满足加密组件需要。
if (typeof globalThis.TextEncoder === 'undefined') globalThis.TextEncoder = class { encode(value) { return bytes.utf8(String(value)); } };
if (typeof globalThis.TextDecoder === 'undefined') globalThis.TextDecoder = class { decode(value) { return bytes.text(new Uint8Array(value)); } };
const { gcm } = require('@noble/ciphers/aes');
const { hmac } = require('@noble/hashes/hmac');
const { sha256 } = require('@noble/hashes/sha256');
const { p256 } = require('@noble/curves/nist');
module.exports = { gcm, hmac, sha256, p256 };
