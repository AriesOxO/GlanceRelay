(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PulseCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  function format(value, digits = 0) { return finite(value) ? value.toFixed(digits) : '—'; }
  function rate(bytes) {
    if (!finite(bytes)) return { value: '—', unit: 'KB/s' };
    const safe = Math.max(0, bytes);
    return safe >= 1048576 ? { value: (safe / 1048576).toFixed(1), unit: 'MB/s' } : { value: (safe / 1024).toFixed(safe >= 102400 ? 0 : 1), unit: 'KB/s' };
  }
  function stale(receivedAt, now, limit = 6500) { return receivedAt === null || now - receivedAt > limit; }
  function cpuVendor(name) {
    const text = String(name || '');
    if (/AMD|Ryzen|EPYC|Athlon/i.test(text)) return 'amd';
    if (/Intel|Xeon|Celeron|Pentium|Core\(TM\)/i.test(text)) return 'intel';
    if (/Apple|\bM[1-9]\s?(Pro|Max|Ultra)?\b/i.test(text)) return 'apple';
    return 'unknown';
  }
  function clientPlatform(agent, platform, touches = 0) {
    if (/iPhone|iPad|iPod/i.test(agent) || /Mac/i.test(platform) && touches > 1) return 'ios';
    if (/Android/i.test(agent)) return 'android';
    if (/Windows|Win/i.test(agent + platform)) return 'windows';
    if (/Mac/i.test(agent + platform)) return 'macos';
    return 'web';
  }
  class History {
    constructor(limit = 300) { this.limit = limit; this.items = []; this.serverId = null; }
    append(sample) {
      if (!sample || sample.protocol !== 1 || sample.type !== 'snapshot' || !finite(sample.sequence) || !finite(sample.timestamp) || typeof sample.serverId !== 'string') return false;
      if (this.serverId !== sample.serverId) { this.items = []; this.serverId = sample.serverId; }
      const last = this.items[this.items.length - 1];
      if (last && (sample.timestamp <= last.timestamp || sample.sequence === last.sequence)) return false;
      if (last && sample.sequence < last.sequence) this.items = [];
      this.items.push(sample);
      if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
      return true;
    }
    values(path, seconds = 60) {
      const last = this.items[this.items.length - 1];
      if (!last) return [];
      return this.items.filter(item => last.timestamp - item.timestamp < seconds * 1000).map(item => {
        const value = path.split('.').reduce((object, key) => object == null ? null : object[key], item);
        return finite(value) ? value : null;
      });
    }
  }
  return { finite, format, rate, stale, History, cpuVendor, clientPlatform };
});
