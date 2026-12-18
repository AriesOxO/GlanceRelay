'use strict';
const C = require('./core');
const defaults = { theme: 'dark', mode: 'auto', keepScreenOn: true, protection: true,
  visible: { cpu: true, gpu: true, memory: true, network: true, disks: true, processes: true } };
function settings(value) {
  const input = value && typeof value === 'object' ? value : {};
  const result = { theme: ['dark', 'oled', 'light'].includes(input.theme) ? input.theme : 'dark',
    mode: ['auto', 'wifi', 'bluetooth'].includes(input.mode) ? input.mode : 'auto',
    keepScreenOn: input.keepScreenOn !== false, protection: input.protection !== false, visible: {} };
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
module.exports = { defaults, settings, view, segments };
