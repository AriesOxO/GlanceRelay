(function (root, createGame) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) { module.exports = createGame; return; }
  const byId = id => document.getElementById('game-' + id);
  function text(id, value) {
    const element = byId(id);
    if (element.textContent !== value) element.textContent = value;
  }
  const game = createGame(root.PulseCore, back);
  function render() {
    const data = game.view();
    for (const [id, value] of Object.entries(data)) {
      if (id === 'live' || id === 'missingCpu' || id === 'peak') continue;
      if (id.endsWith('-bar')) byId(id).style.width = value;
      else text(id, value);
    }
    byId('cpu-label').classList.toggle('hidden', data.missingCpu);
    byId('cpu-help').classList.toggle('hidden', !data.missingCpu);
    byId('trend').classList.toggle('hidden', !data.live);
    byId('empty').classList.toggle('hidden', data.live);
    if (data.live) draw(data.peak);
  }
  function draw(peak) {
    const canvas = byId('chart');
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(2, root.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const style = getComputedStyle(document.documentElement);
    const color = name => style.getPropertyValue('--' + name).trim();
    const position = game.draw(ctx, width, height, color);
    const button = byId('peak');
    button.classList.toggle('hidden', !peak);
    if (!peak) return;
    button.style.left = 'clamp(max(38px,4em),' + position + '%,calc(100% - max(38px,4em)))';
    text('peak', peak);
  }
  function showPeak() {
    const info = game.peakInfo();
    if (!info) return;
    text('dialog-title', info.title);
    text('dialog-copy', info.content);
    if (!byId('dialog').open) byId('dialog').showModal();
  }
  function back() {
    const dialog = byId('dialog');
    if (!dialog.open) return false;
    dialog.close();
    return true;
  }
  function init() {
    byId('cpu-help').addEventListener('click', () => {
      text('dialog-title', 'CPU 温度和功率');
      text('dialog-copy', game.cpuHelp);
      if (!byId('dialog').open) byId('dialog').showModal();
    });
    byId('peak').addEventListener('click', showPeak);
    byId('dialog-close').addEventListener('click', back);
  }
  root.PulseGame = { init, ingest: game.ingest, render, back };
})(typeof window === 'undefined' ? null : window, function createGame(core, back) {
  'use strict';
  const { finite, format, rate } = core;
  const duration = 30000;
  const frames = [];
  let latest = null, peak = null;

  let fields;
  function text(id, value) { fields[id] = value; }
  const unit = (value, suffix, digits = 0) => finite(value) ? format(value, digits) + suffix : '—';
  const valid = value => finite(value) && value >= 0;
  const pad = value => String(Math.floor(value)).padStart(2, '0');
  const elapsed = seconds => valid(seconds) ? [seconds / 3600, seconds / 60 % 60, seconds % 60].map(pad).join(':') : '—';
  const time = stamp => new Date(stamp).toTimeString().slice(0, 8);
  const gameOf = sample => sample && sample.details && sample.details.game;
  const isMac = sample => (sample.platform && sample.platform.os === 'macos') ||
    (gameOf(sample) && gameOf(sample).source === 'metal');
  function windowEnd(sample) {
    const end = gameOf(sample).endTimestamp;
    return finite(end) ? end : sample.timestamp;
  }

  // 保留原始采样，峰值回看使用最接近的硬件读数。
  function ingest(sample) {
    const previous = gameOf(latest), game = gameOf(sample);
    if (!game || !previous || sample.serverId !== latest.serverId || game.session !== previous.session || game.source !== previous.source ||
        game.name !== previous.name || sample.sequence < latest.sequence || sample.timestamp < latest.timestamp ||
        (game.state !== 'live' && game.state !== 'paused') || (game.state === 'live' && previous.state === 'paused')) {
      if (frames.length || peak) {
        frames.length = 0;
        peak = null;
        if (back) back();
      }
    }
    latest = sample;
    if (!game || game.state !== 'live') return;
    const end = windowEnd(sample);
    // 帧窗口早于硬件采样结束，左边界多保留两次读数。
    while (frames.length && end - frames[0].timestamp > duration + 1000) frames.shift();
    if (!frames.length || windowEnd(frames[frames.length - 1]) < end) frames.push(sample);
    if (frames.length > 34) frames.shift();
  }

  function busiest(details) {
    let max = null;
    if (Array.isArray(details.cpuCoreLoads)) {
      for (const core of details.cpuCoreLoads) {
        if (core && valid(core.value) && core.value <= 100 && !/total|average|总计|平均/i.test(core.name) &&
            (max === null || core.value > max)) max = core.value;
      }
    }
    return unit(max, '%');
  }
  function capacity(metric, scale) {
    if (!metric || !valid(metric.used) || !finite(metric.total) || metric.total <= 0) return '—';
    const total = format(metric.total / scale, 1).replace(/\.0$/, '');
    const amount = format(metric.used / scale, 1) + ' / ' + total + ' GB';
    return scale === 1 ? amount : amount + ' · ' + unit(metric.used / metric.total * 100, '%');
  }
  function hardware(sample) {
    for (const key of ['gpu', 'cpu', 'memory']) {
      const metric = sample[key] || {};
      text(key + '-usage', format(metric.usage));
      fields[key + '-bar'] = (valid(metric.usage) ? Math.min(100, metric.usage) : 0) + '%';
      if (key === 'memory') continue;
      text(key + '-temperature', unit(metric.temperature, ' °C'));
      text(key + '-power', unit(metric.power, ' W'));
      text(key + '-clock', unit(metric.clock, ' MHz'));
    }
    const details = sample.details || {}, memory = sample.memory || {};
    const mac = isMac(sample), shared = details.memorySharedWithGpu === true;
    const missingCpu = !mac && sample.cpu && (!finite(sample.cpu.temperature) || !finite(sample.cpu.power));
    fields.missingCpu = !!missingCpu;
    text('cpu-help', details.cpuNeedsAdmin ? '需要管理员权限' : '读数缺失？');
    const missingGpu = mac && !['usage', 'clock', 'power', 'temperature', 'used'].some(key => sample.gpu && finite(sample.gpu[key]));
    text('gpu-label', missingGpu ? '未提供读数' : 'GPU');
    text('hotspot-label', mac ? '内存' : '热点');
    text('hotspot', mac ? gpuMemory(sample.gpu) : unit(details.gpuHotspot, ' °C'));
    text('busiest-label', mac ? '逻辑核' : '最忙核心');
    text('busiest', mac ? format(details.logicalProcessors) : busiest(details));
    text('memory-used', capacity(memory, 1));
    text('memory-free', valid(memory.total) && valid(memory.used) && memory.total >= memory.used ? unit(memory.total - memory.used, ' GB', 1) : '—');
    text('vram-label', shared ? '内存类型' : '显存');
    text('vram', shared ? '统一内存' : capacity(sample.gpu, 1024));
  }
  function gpuMemory(gpu) {
    return gpu && valid(gpu.used) ? unit(gpu.used / 1024, ' GB', 1) : '—';
  }
  function throughput(value) {
    if (!valid(value)) return '—';
    const speed = rate(value);
    return speed.value + ' ' + speed.unit;
  }
  function network(sample) {
    const net = sample.network || {}, probe = sample.details && sample.details.gameNetwork;
    if (probe) {
      const loss = valid(probe.lossPercent) ? '丢包 ' + unit(probe.lossPercent, '%', 1) : '';
      if (probe.state === 'error') return ('网络探测失败　' + loss).trim();
      if (probe.state === 'measuring' && !loss) return '正在探测网络…';
      return ('探测延迟 ' + unit(probe.rttMs, ' ms') + '　抖动 ' + unit(probe.jitterMs, ' ms', 1) + '　' + loss).trim();
    }
    return valid(net.download) || valid(net.upload) ? '整机 ↓ ' + throughput(net.download) + '　↑ ' + throughput(net.upload) : '等待网络数据';
  }

  function emptyState(game) {
    if (!latest) return ['等待连接电脑', '连接后即可查看游戏和硬件数据。'];
    if (game && isMac(latest)) {
      switch (game.state) {
        case 'disabled': return ['正在启动帧率采集', '请保持游戏页可见，等待前台应用更新画面。'];
        case 'waiting': return ['等待 Metal 画面', '切回使用 Metal 的应用，持续渲染后即可查看帧率。'];
        case 'paused': return ['帧率采集已暂停', '切回应用后自动继续。'];
        case 'error': return ['帧率采集失败', '请检查 Mac 上的 Metal 帧率工具。'];
        case 'unsupported': return ['暂不支持帧率采集', '系统缺少 Metal 帧率工具。'];
      }
    }
    switch (game && game.state) {
      case 'upgrade': return ['电脑端需要更新', '请更新电脑端屏脉以启用自动帧率采集。'];
      case 'disabled': return ['正在启动帧率采集', '请保持游戏页可见，等待前台应用更新画面。'];
      case 'waiting': return ['等待前台画面更新', '请在电脑上切到应用并滚动或播放画面。静止窗口或不提供帧事件的应用可能没有读数。'];
      case 'paused': {
        const last = frames[frames.length - 1];
        return ['帧率采集已暂停', (last ? '上次采样于 ' + time(windowEnd(last)) + '。' : '') + '切回游戏窗口即可继续。'];
      }
      case 'error': return ['帧率采集失败', '请检查 Windows 事件跟踪权限，或以管理员身份运行采集端。'];
      default: return ['当前电脑未提供帧数据', '仍可查看下方硬件指标。'];
    }
  }
  function view() {
    fields = {};
    const game = gameOf(latest), live = !!game && game.state === 'live';
    const data = live ? game : {};
    text('name', game && game.name || '游戏帧率');
    text('elapsed', elapsed(game && game.elapsedSeconds));
    text('fps', format(data.fps));
    const metal = latest && isMac(latest);
    text('low-label', metal ? '跳过帧' : '1% Low');
    text('low', metal ? format(data.skippedFrames) : live && !finite(data.lowFps) ? '采样中' : format(data.lowFps));
    text('frame-label', metal ? '平均帧间隔' : '帧时间');
    text('window', metal ? '30 秒 · 分段峰值' : '最近 30 秒');
    text('average', format(data.averageFps));
    text('frame', format(data.frameMs, 1));
    text('network', network(latest || {}));
    hardware(latest || {});
    fields.live = live;
    peak = null;
    if (live) {
      eachBucket(windowEnd(latest) - duration, (stamp, value) => {
        if (finite(value) && value > 0 && (!peak || value > peak.value)) peak = { value, stamp };
      });
    } else {
      const [title, hint] = emptyState(game);
      text('state', title);
      text('hint', hint);
    }
    fields.peak = peak ? unit(peak.value, ' ms', 1) : '';
    return fields;
  }

  function eachBucket(start, visit) {
    for (const sample of frames) {
      const buckets = gameOf(sample).peaks;
      const end = windowEnd(sample);
      if (!Array.isArray(buckets) || end < start) continue;
      for (let i = 0; i < buckets.length; i++) {
        const stamp = end - (buckets.length - 1 - i) * 100;
        if (stamp >= start) visit(stamp, buckets[i]);
      }
    }
  }

  function draw(ctx, width, height, color) {
    const accent = color('accent');
    const start = windowEnd(latest) - duration;
    const max = Math.max(25, peak ? peak.value * 1.2 : 0);
    const x = stamp => 2 + (width - 4) * ((stamp - start) / duration);
    const y = ms => height - 2 - (height - 4) * ms / max;
    const reference = y(1000 / 60);
    ctx.strokeStyle = color('border');
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(0, reference);
    ctx.lineTo(width, reference);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color('muted');
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('16.7 ms', width - 2, reference - 3);
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = accent;
    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, accent + '65');
    shade.addColorStop(1, accent + '05');
    const gap = gameOf(latest).source === 'metal' ? 2500 : 250;
    let first, last;
    function finish() {
      if (last === undefined) return;
      if (last === first) {
        ctx.fillStyle = accent;
        ctx.fill();
      } else {
        ctx.stroke();
        ctx.lineTo(x(last), height);
        ctx.lineTo(x(first), height);
        ctx.closePath();
        ctx.fillStyle = shade;
        ctx.fill();
      }
      last = undefined;
    }
    eachBucket(start, (stamp, value) => {
      if (!finite(value) || value <= 0) return finish();
      if (stamp - last > gap) finish();
      if (last === undefined) {
        first = stamp;
        ctx.beginPath();
        ctx.arc(x(stamp), y(value), 1.4, 0, Math.PI * 2);
      } else {
        ctx.lineTo(x(stamp), y(value));
      }
      last = stamp;
    });
    finish();
    if (!peak) return null;
    ctx.fillStyle = color('warning');
    ctx.beginPath();
    ctx.arc(x(peak.stamp), y(peak.value), 2.6, 0, Math.PI * 2);
    ctx.fill();
    return x(peak.stamp) / width * 100;
  }
  function peakInfo() {
    if (!peak) return;
    const { value, stamp } = peak;
    const sample = frames.reduce((nearest, item) =>
      Math.abs(item.timestamp - stamp) < Math.abs(nearest.timestamp - stamp) ? item : nearest);
    const gpu = sample.gpu || {};
    const title = time(stamp) + ' 附近 · 峰值 ' + unit(value, ' ms', 1);
    const readings = isMac(sample) ?
      '\n处理器占用　' + unit(sample.cpu && sample.cpu.usage, '%') + '\n显卡内存用量　' + gpuMemory(gpu) :
      '\n最忙核心　' + busiest(sample.details) + '\n显存用量　' + capacity(gpu, 1024);
    const content = Math.abs(sample.timestamp - stamp) > 1500 ? '此时段没有相近的硬件采样。' :
      '显卡占用　' + unit(gpu.usage, '%') + '　' + unit(gpu.temperature, ' °C') +
      readings +
      '\n\n硬件读数取自峰值附近的采样，仅供排查参考。';
    return { title, content };
  }
  return { ingest, view, draw, peakInfo, cpuHelp: '在 Windows 托盘中退出屏脉，然后在开始菜单右键「屏脉 GlanceRelay」，选择「以管理员身份运行」并允许授权。\n\n如仍缺少读数，请检查 PawnIO 驱动是否运行。部分处理器不提供全部传感器数据。' };
});
