'use strict';
const C = require('./core');
const protection = require('./protection');
const defaults = { theme: 'dark', mode: 'auto', keepScreenOn: true, protection: true, dimMinutes: 0, restMinutes: 0,
  visible: { cpu: true, gpu: true, memory: true, network: true, disks: true, processes: true } };
function settings(value) {
  const input = value && typeof value === 'object' ? value : {};
  const screen = protection.normalize({ version: 2, enabled: input.protection,
    dimMinutes: input.dimMinutes, restMinutes: input.restMinutes });
  const result = { theme: ['dark', 'oled', 'light'].includes(input.theme) ? input.theme : 'dark',
    mode: ['auto', 'wifi', 'bluetooth'].includes(input.mode) ? input.mode : 'auto',
    keepScreenOn: input.keepScreenOn !== false, protection: screen.enabled, dimMinutes: screen.dimMinutes, restMinutes: screen.restMinutes, visible: {} };
  for (const type of Object.keys(defaults.visible)) result.visible[type] = !input.visible || input.visible[type] !== false;
  if (!Object.values(result.visible).some(Boolean)) result.visible.cpu = true;
  result.visibleCount = Object.values(result.visible).filter(Boolean).length;
  return result;
}
function cards(snapshot) {
  return ['cpu', 'gpu', 'memory'].map(type => {
    const value = snapshot && snapshot[type];
    return { type, title: { cpu: '处理器', gpu: '显卡', memory: '内存' }[type], name: value && value.name || '等待电脑数据',
      usage: C.format(value && value.usage), temperature: C.format(value && value.temperature), clock: C.format(value && value.clock),
      power: C.format(value && value.power, 1), used: C.format(value && value.used, 1), total: C.format(value && value.total, 1) };
  });
}
function view(snapshot, old = false) {
  const value = old ? null : snapshot;
  return { cards: cards(value), download: C.rate(value && value.network && value.network.download), upload: C.rate(value && value.network && value.network.upload),
    disks: value && Array.isArray(value.disks) ? value.disks.map(disk => ({ name: String(disk.name), used: C.format(disk.used, 1), total: C.format(disk.total, 1),
      ratio: C.finite(disk.used) && C.finite(disk.total) && disk.total > 0 ? Math.min(100, Math.max(0, disk.used / disk.total * 100)) : 0 })) : [],
    processes: value && Array.isArray(value.processes) ? value.processes.slice(0, 5).map(process => ({ name: String(process.name), cpu: C.format(process.cpu, 1), memory: C.format(process.memory, 0) })) : [],
    notices: value && Array.isArray(value.notices) ? value.notices.join(' · ') : '', stale: old };
}
function segments(history, path, width, height, max = 100) {
  const last = history.items[history.items.length - 1]; if (!last) return [];
  const groups = []; let group = []; let previous;
  for (const item of history.items.filter(sample => last.timestamp - sample.timestamp < 60000)) {
    const value = path.split('.').reduce((object, key) => object == null ? null : object[key], item);
    if (!C.finite(value)) { if (group.length) groups.push(group); group = []; previous = null; continue; }
    if (previous && item.timestamp - previous.timestamp > 2500) { if (group.length) groups.push(group); group = []; }
    group.push({ x: width * (1 - (last.timestamp - item.timestamp) / 60000), y: height * (1 - Math.min(1, Math.max(0, value / max))) }); previous = item;
  }
  if (group.length) groups.push(group); return groups;
}
// 常亮仅在页面准备好且位于前台时生效，旧回调不影响新的页面状态。
class KeepScreen {
  constructor(api, report, clock = { setTimeout: (callback, delay) => setTimeout(callback, delay), clearTimeout: id => clearTimeout(id) }) {
    this.api = api; this.report = report; this.clock = clock; this.generation = 0; this.applied = null;
  }
  cancel() { this.generation++; this.clock.clearTimeout(this.timer); this.requested = null; this.applied = null; }
  show(enabled) {
    if (this.applied === enabled || this.requested === enabled) return;
    this.cancel(); const generation = this.generation; this.requested = enabled;
    if (typeof this.api.setKeepScreenOn !== 'function') {
      this.requested = null; this.report('当前微信版本不支持屏幕常亮，请升级微信', { errMsg: 'setKeepScreenOn 接口缺失' }); return;
    }
    const request = attempt => {
      if (generation !== this.generation) return;
      const failed = error => {
        if (generation !== this.generation) return;
        const errMsg = error && (error.errMsg || error.message) || '微信未返回失败原因';
        if (!enabled && /has not set screen/i.test(errMsg)) {
          this.applied = false; this.requested = null;
          console.info('屏幕常亮诊断：' + JSON.stringify({ 状态: false, 结果: '已关闭' })); return;
        }
        console.warn('屏幕常亮诊断：' + JSON.stringify({ 状态: enabled, 尝试: attempt + 1, 原因: errMsg, 错误码: error && error.errCode }));
        if (attempt === 0 && !/not support|not supported|不支持/i.test(errMsg)) {
          this.timer = this.clock.setTimeout(() => request(1), 300); return;
        }
        this.requested = null; this.report('暂时无法设置屏幕常亮，请稍后重试', { errMsg, errCode: error && error.errCode });
      };
      try {
        this.api.setKeepScreenOn({ keepScreenOn: enabled, success: () => {
          if (generation !== this.generation) return;
          this.applied = enabled; this.requested = null;
          console.info('屏幕常亮诊断：' + JSON.stringify({ 状态: enabled, 结果: '成功' }));
        }, fail: failed });
      } catch (error) { failed(error); }
    };
    request(0);
  }
  hide(ready) {
    this.cancel();
    if (ready && typeof this.api.setKeepScreenOn === 'function') {
      try { this.api.setKeepScreenOn({ keepScreenOn: false, fail() {} }); } catch (_) { }
    }
  }
}
module.exports = { defaults, settings, view, segments, KeepScreen };
