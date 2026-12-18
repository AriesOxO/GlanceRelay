(function (root) {
  'use strict';
  const types = ['cpu', 'gpu', 'memory', 'network', 'disks', 'processes'];
  const names = { cpu: '处理器', gpu: '显卡', memory: '内存', network: '网络', disks: '磁盘', processes: '进程' };
  const C = root.PulseCore;
  let preferences, latest, history, initialized = false;
  const byId = id => document.getElementById(id);
  const make = (tag, text, className) => { const node = document.createElement(tag); if (text != null) node.textContent = text; if (className) node.className = className; return node; };
  function normalize(value) {
    const source = value && Array.isArray(value.cards) ? value.cards : [];
    const seen = new Set();
    const cards = source.filter(card => card && types.includes(card.type) && !seen.has(card.type) && seen.add(card.type)).map(card => ({ type: card.type, visible: card.visible !== false, font: C.finite(card.font) ? Math.max(.75, Math.min(1.6, card.font)) : 1 }));
    types.forEach(type => { if (!seen.has(type)) cards.push({ type, visible: true, font: 1 }); });
    if (!cards.some(card => card.visible)) cards[0].visible = true;
    return { version: 1, automatic: value && typeof value.automatic === 'boolean' ? value.automatic : source.length === 0, cards };
  }
  function load() { try { return normalize(JSON.parse(localStorage.getItem('pulse-cards'))); } catch (_) { return normalize(null); } }
  function save(manual = true) { if (manual) preferences.automatic = false; try { localStorage.setItem('pulse-cards', JSON.stringify(preferences)); } catch (_) {} apply(); }
  function notify(message) { if (root.Pulse && root.Pulse.notify) root.Pulse.notify(message); }
  function apply() {
    preferences.cards.forEach((card, index) => { const element = document.querySelector('[data-card="' + card.type + '"]'); element.classList.toggle('card-hidden', !card.visible); element.classList.toggle('font-large', card.font > 1.2); element.style.order = index; element.style.setProperty('--card-font', card.font); });
    const count = preferences.cards.filter(card => card.visible).length;
    byId('dashboard').style.setProperty('--card-count', count === 4 ? 2 : Math.min(count, 3));
    byId('dashboard').classList.toggle('single-row', count <= 3);
    const dashboard = byId('dashboard');
    dashboard.dataset.count = count;
    const visible = preferences.cards.filter(card => card.visible).map(card => card.type);
    preferences.cards.forEach(item => {
      const element = document.querySelector('[data-card="' + item.type + '"]');
      element.classList.toggle('wide', count === 5 && visible.indexOf(item.type) >= 3);
      dashboard.appendChild(element);
    });
    byId('card-preset').value = visible.length === 6 ? 'all' : visible.length === 3 && ['cpu', 'gpu', 'memory'].every(type => visible.includes(type)) ? 'performance' : visible.length === 3 && ['network', 'disks', 'processes'].every(type => visible.includes(type)) ? 'storage' : 'custom';
    if (root.Pulse && root.Pulse.refreshChoices) root.Pulse.refreshChoices();
    if (root.Pulse && root.Pulse.redraw) root.Pulse.redraw();
  }
  function init() {
    if (initialized) return; initialized = true; preferences = load();
    types.forEach(type => {
      const card = document.querySelector('[data-card="' + type + '"]');
      const inner = make('div', null, 'card-inner'), front = make('div', null, 'card-front'), back = make('div', null, 'card-back');
      while (card.firstChild) front.appendChild(card.firstChild);
      const heading = make('div', null, 'card-heading'); heading.appendChild(make('h2', names[type] + '详情'));
      const close = make('button', '返回', 'card-return'); close.type = 'button'; close.addEventListener('click', event => { event.stopPropagation(); expand(card, false); card.focus(); }); heading.appendChild(close);
      const details = make('dl', null, 'card-details'); details.id = type + '-details'; back.append(heading, details);
      inner.append(front, back); card.appendChild(inner); card.setAttribute('role', 'button'); card.setAttribute('aria-label', names[type] + '，点击查看详情'); card.setAttribute('aria-expanded', 'false'); card.tabIndex = 0;
      back.setAttribute('aria-hidden', 'true');
      close.tabIndex = -1;
      card.title = '点击查看' + names[type] + '详情';
      let touch = null, moved = false;
      card.addEventListener('touchstart', event => { const point = event.touches[0]; touch = point ? { x: point.clientX, y: point.clientY } : null; moved = false; }, { passive: true });
      card.addEventListener('touchmove', event => { const point = event.touches[0]; if (point && touch && Math.hypot(point.clientX - touch.x, point.clientY - touch.y) > 8) moved = true; }, { passive: true });
      const flip = event => { if ((moved && event.type === 'click') || event.target.closest('button,input,select,a')) return; expand(card, !card.classList.contains('flipped')); };
      card.addEventListener('click', flip); card.addEventListener('keydown', event => { if (event.target === card && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); flip(event); } });
    });
    byId('reset-cards').addEventListener('click', () => { preferences = normalize(null); save(false); renderSettings(); notify('已恢复默认卡片布局'); });
    byId('card-preset').addEventListener('change', () => { const preset = byId('card-preset').value; if (preset === 'custom') return; preferences.cards.forEach(card => { card.visible = preset === 'all' || (preset === 'performance' ? ['cpu', 'gpu', 'memory'].includes(card.type) : ['network', 'disks', 'processes'].includes(card.type)); }); save(); renderSettings(); });
    renderSettings(); apply(); render(null, null);
  }
  function renderSettings() {
    const container = byId('card-settings-list'); container.textContent = '';
    preferences.cards.forEach((card, index) => {
      const row = make('div', null, 'card-setting-row'); row.dataset.type = card.type;
      const position = make('span', '位置 ' + (index + 1), 'subtle');
      const select = make('select'); select.setAttribute('aria-label', '位置 ' + (index + 1) + ' 的卡片');
      types.forEach(type => { const option = make('option', names[type]); option.value = type; select.appendChild(option); }); select.value = card.type;
      select.addEventListener('change', () => { const target = preferences.cards.findIndex(item => item.type === select.value); const current = preferences.cards[index]; preferences.cards[index] = preferences.cards[target]; preferences.cards[target] = current; save(); renderSettings(); });
      const visible = make('label', null, 'card-visible-label'); const check = make('input'); check.type = 'checkbox'; check.checked = card.visible; check.setAttribute('aria-label', '显示' + names[card.type]);
      check.addEventListener('change', () => { if (!check.checked && preferences.cards.filter(item => item.visible).length === 1) { check.checked = true; notify('至少保留一张卡片'); return; } card.visible = check.checked; save(); }); visible.append(check, make('span', '显示'));
      const font = make('input'); font.type = 'range'; font.min = '.75'; font.max = '1.6'; font.step = '.05'; font.value = card.font; font.className = 'card-font-input'; font.setAttribute('aria-label', names[card.type] + '字体大小'); const label = make('span', Math.round(card.font * 100) + '%', 'card-font-value');
      font.addEventListener('input', () => { card.font = Number(font.value); label.textContent = Math.round(card.font * 100) + '%'; save(); });
      row.append(position, select, visible, font, label); container.appendChild(row);
    });
    if (root.Pulse && root.Pulse.refreshChoices) root.Pulse.refreshChoices();
  }
  function detail(type, rows) {
    const element = byId(type + '-details'); element.textContent = '';
    rows.forEach(row => { const term = make('dt', row[0]), value = make('dd', row[1]); element.append(term, value); });
  }
  function render(sample, sourceHistory) {
    latest = sample; history = sourceHistory;
    if (!initialized) return;
    if (sample && sample.platform && Array.isArray(sample.platform.capabilities) && preferences.automatic) {
      const gpuCard = preferences.cards.find(card => card.type === 'gpu'), available = !!sample.gpu || sample.platform.capabilities.includes('gpu');
      if (gpuCard.visible !== available) { gpuCard.visible = available; apply(); renderSettings(); }
    }
    const metric = value => C.format(value), unit = (value, suffix, digits = 0) => C.finite(value) ? C.format(value, digits) + suffix : '不可用';
    const cpu = sample && sample.cpu, gpu = sample && sample.gpu, memory = sample && sample.memory;
    const vendor = C.cpuVendor(cpu && cpu.name), vendorName = { amd: 'AMD', intel: '英特尔', apple: 'Apple', unknown: '待识别' }[vendor];
    const extras = sample && sample.details || {};
    const platform = sample && sample.platform && (sample.platform.os || sample.platform.OS) || '待识别';
    const cpuValues = history ? history.values('cpu.usage').filter(C.finite) : [];
    detail('cpu', [['型号', cpu ? cpu.name : '等待连接'], ['厂商 / 服务端', vendorName + ' / ' + platform], ['使用率', unit(cpu && cpu.usage, '%')], ['温度', unit(cpu && cpu.temperature, ' °C')], ['频率', unit(cpu && cpu.clock, ' MHz')], ['功耗', unit(cpu && cpu.power, ' W', 1)], ['近一分钟峰值', cpuValues.length ? metric(Math.max(...cpuValues)) + '%' : '等待采集'], ['逻辑处理器', extras.logicalProcessors || '服务端未提供']]);
    detail('gpu', [['型号', gpu ? gpu.name : '没有可用 GPU 数据'], ['使用率', unit(gpu && gpu.usage, '%')], ['温度', unit(gpu && gpu.temperature, ' °C')], ['核心频率', unit(gpu && gpu.clock, ' MHz')], ['功耗', unit(gpu && gpu.power, ' W', 1)], ['显存已用 / 总量', gpu ? unit(gpu.used, ' MB') + ' / ' + unit(gpu.total, ' MB') : '不可用'], ['热点温度', unit(extras.gpuHotspot, ' °C')], ['显存频率', unit(extras.gpuMemoryClock, ' MHz')]]);
    detail('memory', [['使用率', unit(memory && memory.usage, '%')], ['已使用', unit(memory && memory.used, ' GB', 2)], ['总容量', unit(memory && memory.total, ' GB', 2)], ['可用容量', memory ? unit(memory.total - memory.used, ' GB', 2) : '不可用'], ['数据来源', '服务端物理内存采集']]);
    const net = sample && sample.network;
    detail('network', [['下载', net ? C.rate(net.download).value + ' ' + C.rate(net.download).unit : '等待采集'], ['上传', net ? C.rate(net.upload).value + ' ' + C.rate(net.upload).unit : '等待采集'], ['采集范围', '服务端活动网卡'], ['单位', '每秒传输字节，自动换算 KB / MB']]);
    const disks = sample && sample.disks || []; detail('disks', disks.length ? disks.map(disk => [disk.name, '可用 ' + C.format(disk.total - disk.used, 1) + ' / 总计 ' + C.format(disk.total, 1) + ' GB']) : [['磁盘', '等待可用磁盘数据']]);
    const processes = sample && sample.processes || []; detail('processes', processes.length ? processes.map(process => [process.name, 'CPU ' + C.format(process.cpu, 1) + '% · ' + C.format(process.memory) + ' MB']) : [['进程', '等待可读取的进程数据']]);
  }
  function expand(card, open) {
    card.classList.toggle('flipped', open);
    card.setAttribute('aria-expanded', String(open));
    card.querySelector('.card-front').setAttribute('aria-hidden', String(open));
    card.querySelector('.card-back').setAttribute('aria-hidden', String(!open));
    card.querySelector('.card-return').tabIndex = open ? 0 : -1;
    card.title = open ? '点击返回概览' : '点击查看' + names[card.dataset.card] + '详情';
    card.setAttribute('aria-label', names[card.dataset.card] + (open ? '详情，点击返回' : '，点击查看详情'));
  }
  function back() { const flipped = document.querySelector('.card.flipped:not(.card-hidden)'); if (!flipped) return false; expand(flipped, false); return true; }
  root.PulseFeatures = { init, render, back, getPreferences: () => preferences, normalize };
})(window);
