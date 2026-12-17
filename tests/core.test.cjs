'use strict';
const { History, format, rate, stale } = require('../web/core.js');
let passed = 0;
function test(name, action) { try { action(); passed++; console.log('通过：' + name); } catch (error) { console.error('失败：' + name + '；' + error.message); process.exitCode = 1; } }
function equal(actual, expected) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('结果与预期不一致'); }
const sample = (sequence, timestamp, serverId = '电脑甲', usage = 30) => ({ type: 'snapshot', protocol: 1, sequence, timestamp, serverId, cpu: { usage }, gpu: null });
test('缺失传感器与真实零值分别显示', () => { equal(format(null), '—'); equal(format(0), '0'); equal(format(NaN), '—'); equal(format(Infinity), '—'); });
test('吞吐单位在兆字节边界切换', () => { equal(rate(1024), { value: '1.0', unit: 'KB/s' }); equal(rate(1048576), { value: '1.0', unit: 'MB/s' }); equal(rate(-10), { value: '0.0', unit: 'KB/s' }); });
test('没有数据时显示过期状态', () => { equal(stale(null, 100), true); });
test('过期判断使用接收时间且有明确边界', () => { equal(stale(100, 6600), false); equal(stale(100, 6601), true); });
test('重复推送不会扩大历史', () => { const h = new History(); h.append(sample(1, 1000)); equal(h.append(sample(1, 1000)), false); equal(h.items.length, 1); });
test('乱序时间戳不会污染曲线', () => { const h = new History(); h.append(sample(2, 2000)); equal(h.append(sample(1, 1000)), false); equal(h.items[0].sequence, 2); });
test('电脑重启后重新建立历史', () => { const h = new History(); h.append(sample(9, 1000)); h.append(sample(1, 2000)); equal(h.items.length, 1); equal(h.items[0].sequence, 1); });
test('切换电脑不会混入其他电脑数据', () => { const h = new History(); h.append(sample(1, 1000)); h.append(sample(1, 2000, '电脑乙')); equal(h.items.length, 1); equal(h.serverId, '电脑乙'); });
test('历史严格限制容量', () => { const h = new History(3); for (let i = 1; i <= 5; i++) h.append(sample(i, i * 1000)); equal(h.items.map(s => s.sequence), [3, 4, 5]); });
test('一分钟窗口按真实时间筛选', () => { const h = new History(); h.append(sample(1, 1000, '电脑甲', 1)); h.append(sample(2, 61000, '电脑甲', 2)); equal(h.values('cpu.usage'), [2]); });
test('缺失显卡指标保留为空而非伪造为零', () => { const h = new History(); h.append(sample(1, 1000)); equal(h.values('gpu.usage'), [null]); });
test('拒绝错误协议与非有限数值', () => { const h = new History(); equal(h.append({ ...sample(1, 1000), protocol: 2 }), false); equal(h.append(sample(Infinity, 1000)), false); equal(h.append(sample(1, NaN)), false); equal(h.items.length, 0); });
console.log('完成 ' + passed + ' 项数据与显示回归验证。');
