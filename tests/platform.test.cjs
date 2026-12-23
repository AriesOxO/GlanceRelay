'use strict';
const C = require('../web/core.js');
global.window = { PulseCore: C };
require('../web/features.js');
const protection = require('../web/protection.js');
let passed = 0;
function check(name, test) { if (!test()) throw new Error(name); passed++; console.log('通过：' + name); }
check('英特尔处理器识别', () => C.cpuVendor('12th Gen Intel(R) Core(TM) i7-12700') === 'intel');
check('AMD 锐龙处理器识别', () => C.cpuVendor('AMD Ryzen 9 9950X') === 'amd');
check('AMD EPYC 处理器识别', () => C.cpuVendor('AMD EPYC 9654') === 'amd');
check('Apple Silicon 处理器识别', () => C.cpuVendor('Apple M1') === 'apple');
check('未知处理器保留未知状态', () => C.cpuVendor('其他处理器') === 'unknown');
check('Android 浏览器识别', () => C.clientPlatform('Mozilla Android Chrome', 'Linux', 5) === 'android');
check('Mac 本机浏览器识别', () => C.clientPlatform('Mozilla Macintosh Intel Mac OS X', 'MacIntel', 0) === 'macos');
check('无效卡片与重复位置被规范化', () => { const value = window.PulseFeatures.normalize({ cards: [{ type: 'cpu', font: 99 }, { type: 'cpu' }, { type: '恶意卡片' }] }); return value.cards.length === 6 && value.cards[0].font === 1.6; });
check('至少保留一个可见卡片', () => window.PulseFeatures.normalize({ cards: ['cpu', 'gpu', 'memory', 'network', 'disks', 'processes'].map(type => ({ type, visible: false })) }).cards.some(card => card.visible));
const settings = { enabled: true, dimMinutes: 5, restMinutes: 15 };
check('空闲时间到达才变暗', () => !protection.state(settings, 299999, 0).dim && protection.state(settings, 300000, 0).dim);
check('空闲时间到达才屏幕休息', () => !protection.state(settings, 899999, 0).rest && protection.state(settings, 900000, 0).rest);
check('触摸恢复会重置保护时间', () => !protection.state(settings, 900000, 899999).rest);
check('关闭像素移动不影响自定义计时', () => { const value = protection.state({ ...settings, enabled: false }, 10000000, 0); return value.dim && value.rest && value.x === 0 && value.y === 0; });
function storedProtection(value) {
  global.localStorage = { getItem: key => key === 'pulse-protection' ? JSON.stringify(value) : null };
  try { return protection.load(); } finally { delete global.localStorage; }
}
check('默认与旧版默认设置连续空闲一天不变暗也不休息', () => [null, settings].every(value => {
  const result = protection.state(storedProtection(value), 86400000, 0);
  return !result.dim && !result.rest && result.x !== 0;
}));
check('旧版关闭护屏后升级不会意外变暗', () => !protection.state(storedProtection({ enabled: false, dimMinutes: 1, restMinutes: 10 }), 86400000, 0).dim);
check('新版主动选择原默认时长仍生效', () => protection.state(storedProtection({ ...settings, version: 2 }), 900000, 0).rest);
check('可只变暗不休息', () => { const result = protection.state(storedProtection({ ...settings, restMinutes: 0 }), 86400000, 0); return result.dim && !result.rest; });
check('可只休息不提前变暗', () => { const result = protection.state(storedProtection({ ...settings, dimMinutes: 0 }), 86400000, 0); return !result.dim && result.rest; });
check('移动范围始终处于预留边距内', () => { for (let i = 0; i < 100; i++) { const value = protection.state(settings, i * 60000, 0); if (Math.abs(value.x) > 4 || Math.abs(value.y) > 4) return false; } return true; });
console.log('兼容识别与屏幕保护验证完成：' + passed + ' 项。');
