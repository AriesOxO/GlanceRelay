(function () {
  'use strict';
  const pointerMode = () => document.documentElement.classList.add('pointer-input');
  document.addEventListener('pointerdown', pointerMode, true);
  document.addEventListener('touchstart', pointerMode, { capture: true, passive: true });
  document.addEventListener('keydown', () => document.documentElement.classList.remove('pointer-input'), true);
  const C = window.PulseCore;
  const byId = id => document.getElementById(id);
  const history = new C.History(300);
  const game = window.PulseGame;
  let gameMode = false, frameRequested = false;
  const native = typeof window.Android !== 'undefined';
  let localConfigToken = '', configuration = null, localPairingText = '', latest = null, receivedAt = null, toastTimer, usbPairingActive = false;
  let currentState = 'offline', activeTransport = '', browserGeneration = 0, abort = null;
  let showSettings = false, wakeLock = null;
  const text = (id, value) => { byId(id).textContent = value; };
  const setMessage = (message, error = false) => { text('settings-message', message); byId('settings-message').classList.toggle('error', error); };
  const pref = (name, fallback) => { try { return localStorage.getItem('pulse-' + name) || fallback; } catch (_) { return fallback; } };
  const savePref = (name, value) => { try { localStorage.setItem('pulse-' + name, value); } catch (_) {} };
  function notify(message, error = false) { text('toast', message); byId('toast').classList.remove('hidden'); if (showSettings && !byId('tab-connection').classList.contains('hidden')) setMessage(message, error); clearTimeout(toastTimer); toastTimer = setTimeout(() => byId('toast').classList.add('hidden'), 3500); }
  async function requestWakeLock() { if (native || !navigator.wakeLock || document.visibilityState !== 'visible' || wakeLock) return; try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } catch (_) {} }

  function refreshLinkName() {
    if (!native || !byId('wifi-name-access')) return;
    const online = currentState === 'connected';
    const bluetooth = activeTransport === 'bluetooth';
    const wifi = activeTransport === 'wifi';
    let name = '';
    if (online && (wifi || bluetooth)) {
      try { name = Android.connectionName(activeTransport) || ''; } catch (_) {}
    }
    const access = byId('wifi-name-access');
    access.classList.toggle('hidden', !online || !wifi || !!name);
    const label = byId('connection-label');
    if (online) {
      const channel = bluetooth ? '蓝牙' : activeTransport === 'usb' ? 'USB 数据线' : 'Wi-Fi';
      const display = name || (bluetooth && configuration && configuration.name ? configuration.name : '已连接');
      label.textContent = channel + ' · ' + display;
      text('mobile-status', (configuration && configuration.name || '电脑') + ' · ' + channel + ' 已连接' +
        (name ? ' · ' + name : bluetooth ? ' · 蓝牙名称不可用' : ''));
    }
    byId('connection-button').setAttribute('aria-label', label.textContent + '，查看连接详情');
  }
  function updateMobileStatus() {
    if (!native) return;
    const status = byId('mobile-status');
    status.textContent = (configuration && configuration.name || '尚未配对') + ' · ' + byId('connection-label').textContent;
    refreshLinkName();
    status.classList.toggle('live', currentState === 'connected');
    byId('reconnect-button').disabled = !configuration || currentState === 'connecting';
    byId('disconnect-button').disabled = !configuration || currentState === 'offline';
  }
  function onState(value) {
    const previousState = currentState;
    currentState = value.state; activeTransport = value.transport || '';
    byId('status-dot').className = value.state;
    text('connection-label', localPairingText && value.state === 'connected' ? '本机 · 已连接' : value.state === 'connected' ? activeTransport === 'bluetooth' ? '蓝牙 · 已连接' : activeTransport === 'usb' ? 'USB 数据线 · 已连接' : 'Wi-Fi · 已连接' : ({ connecting: '正在连接', reconnecting: '自动重连', offline: '未连接', error: '连接失败' }[value.state] || '等待连接'));
    updateMobileStatus();
    text('message', value.message || '等待电脑数据');
    byId('message-bar').classList.toggle('warning', value.state !== 'connected');
    if (value.state === 'error') setMessage(value.message, true);
    if (native && showSettings && !byId('tab-connection').classList.contains('hidden')) setMessage(value.message || byId('connection-label').textContent, value.state === 'error');
    if (native && !gameMode && value.state === 'connected' && previousState !== 'connected') notify(value.message || '电脑连接成功');
    if (value.state !== 'connected') receivedAt = null;
    updateFreshness();
    if (window.PulsePairingUI) window.PulsePairingUI.updateState(value, configuration);
  }
  function onConfiguration(value) {
    configuration = value;
    updateMobileStatus();
    if (!native && value) { try { const publicValue = { protocol: value.protocol, name: value.name, serverId: value.serverId, version: value.version, host: value.host, port: value.port, mode: 'wifi', os: value.os }; localStorage.setItem('pulse-browser-config', JSON.stringify(publicValue)); } catch (_) {} }
    if (history.serverId && (!value || value.serverId !== history.serverId)) {
      history.items.length = 0;
      history.serverId = null;
      receivedAt = null;
      updateFreshness();
      charts();
    }
    byId('welcome').classList.toggle('hidden', !!value);
    if (value) {
      text('discovered-list',''); text('bluetooth-devices','');
      text('computer-name', value.name || '我的电脑');
      byId('host-input').value = value.host || '';
      byId('bluetooth-input').value = value.bluetoothAddress || '';
      byId('mode-input').value = value.mode || 'auto';
      byId('usb-mode-help').classList.toggle('hidden', !native || value.mode !== 'usb');
      if (native) byId('host-input').parentElement.classList.toggle('hidden', value.mode === 'usb');
      byId('pairing-input').value = '';
      refreshChoices();
      setMessage('配对信息已保存，正在连接电脑。');
    } else {
      text('computer-name','等待连接电脑'); byId('host-input').value='';byId('bluetooth-input').value='';byId('pairing-input').value='';
    }
    if (window.PulsePairingUI) window.PulsePairingUI.updateState({ state: currentState }, configuration);
  }
  function onSample(value) {
    if (configuration && configuration.serverId && value && value.serverId !== configuration.serverId) return;
    if (!history.append(value)) return;
    latest = value; receivedAt = performance.now();
    if (configuration && configuration.serverId === value.serverId && value.name && configuration.name !== value.name) {
      configuration.name = value.name;
      updateMobileStatus();
    }
    if (showSettings && !byId('tab-about').classList.contains('hidden')) renderAbout();
    text('computer-name', value.name || '我的电脑');
    if (game) {
      game.ingest(value);
    }
    updateFreshness();
    paintDashboard();
  }
  function paintDashboard() {
    if (document.hidden || !byId('screen-rest').classList.contains('hidden')) return;
    if (!gameMode) {
      render(latest);
      if (window.PulseFeatures) window.PulseFeatures.render(latest, history);
    }
    charts();
  }
  function syncFrameRequest() {
    const next = gameMode && !document.hidden && !showSettings && byId('screen-rest').classList.contains('hidden');
    if (frameRequested === next) return;
    frameRequested = next;
    if (native) {
      if (window.Android.setGameView) window.Android.setGameView(next);
    } else if (configuration && abort && currentState !== 'offline') {
      connectBrowser();
    }
  }
  function selectView(enabled) {
    savePref('view', enabled ? 'game' : 'system');
    if (gameMode === enabled) return;
    if (!enabled) game.back();
    gameMode = enabled;
    syncFrameRequest();
    document.body.classList.toggle('game-mode', enabled);
    byId('view-game').setAttribute('aria-pressed', String(enabled));
    byId('view-system').setAttribute('aria-pressed', String(!enabled));
    if (enabled && !showSettings) byId('toast').classList.add('hidden');
    paintDashboard();
  }
  function updateFreshness() {
    const old = C.stale(receivedAt, performance.now());
    byId('dashboard').classList.toggle('stale', old);
    if (receivedAt === null) text('freshness', '等待数据');
    else {
      const age = Math.max(0, Math.floor((performance.now() - receivedAt) / 1000));
      text('freshness', old ? '数据已过期 · ' + age + ' 秒前' : age < 2 ? '实时 · 刚刚更新' : age + ' 秒前更新');
    }
    if (old && latest) {
      latest = null;
      if (game) { game.ingest(null); }
      paintDashboard();
    }
    if (!old && latest && currentState === 'connected') byId('message-bar').classList.remove('warning');
  }
  function render(sample) {
    const cpu = sample && sample.cpu, gpu = sample && sample.gpu, memory = sample && sample.memory;
    ['cpu', 'gpu'].forEach(key => {
      const metric = key === 'cpu' ? cpu : gpu;
      text(key + '-usage', C.format(metric && metric.usage));
      text(key + '-temperature', C.format(metric && metric.temperature) + ' °C');
      text(key + '-clock', C.finite(metric && metric.clock) ? (metric.clock / 1000).toFixed(2) + ' GHz' : '—');
      text(key + '-power', C.format(metric && metric.power) + ' W');
      byId(key + '-temperature').classList.toggle('hot', C.finite(metric && metric.temperature) && metric.temperature >= 85);
      if (sample) text(key + '-name', metric ? metric.name : '当前硬件没有可用显卡传感器');
    });
    text('memory-usage', C.format(memory && memory.usage)); text('memory-used', C.format(memory && memory.used, 1)); text('memory-total', C.format(memory && memory.total, 1));
    text('gpu-memory', gpu && C.finite(gpu.used) && C.finite(gpu.total) ? '显存 ' + C.format(gpu.used / 1024, 1) + ' / ' + C.format(gpu.total / 1024, 1) + ' GB' : '核心使用率');
    text('memory-free', memory ? C.format(memory.total - memory.used, 1) + ' GB' : '— GB');
    text('memory-health', memory ? memory.usage >= 90 ? '内存偏紧' : '余量充足' : '等待采集');
    const network = sample && sample.network;
    ['download', 'upload'].forEach(key => { const rate = C.rate(network && network[key]); text(key, rate.value); text(key + '-unit', rate.unit); });
    renderDisks(sample && sample.disks); renderProcesses(sample && sample.processes);
    if (sample) {
      const minutes = Math.floor(sample.uptime / 60), hours = Math.floor(minutes / 60);
      text('uptime', '运行 ' + (hours > 0 ? hours + ' 小时 ' : '') + minutes % 60 + ' 分钟');
      text('notice', sample.notices && sample.notices.length ? sample.notices[0] : native || location.protocol === 'https:' ? '数据来自电脑本地采集 · 已加密传输' : '数据来自电脑本地采集 · 本机连接');
      byId('notice').title = (sample.notices || []).join('\n');
    }
  }
  function renderDisks(disks) {
    const parent = byId('disk-list'); parent.textContent = '';
    if (!disks || !disks.length) { empty(parent, disks ? '没有可用磁盘' : '等待连接恢复'); text('disk-count', '等待采集'); return; }
    text('disk-count', disks.length + ' 个磁盘');
    disks.forEach(disk => {
      const row = document.createElement('div'); row.className = 'disk-row';
      const label = document.createElement('div'); label.className = 'disk-label';
      const name = document.createElement('span'); name.textContent = disk.name;
      const capacity = document.createElement('span'); capacity.textContent = C.format(disk.used, 0) + ' / ' + C.format(disk.total, 0) + ' GB';
      label.append(name, capacity); const bar = document.createElement('div'); bar.className = 'disk-bar';
      const fill = document.createElement('div'); const percentage = disk.total > 0 ? Math.max(0, Math.min(100, disk.used / disk.total * 100)) : 0;
      fill.className = 'disk-fill' + (percentage > 85 ? ' warning' : ''); fill.style.width = percentage + '%'; bar.append(fill); row.append(label, bar); parent.append(row);
    });
  }
  function renderProcesses(processes) {
    const parent = byId('process-list'); parent.textContent = '';
    if (!processes || !processes.length) { empty(parent, processes ? '没有可读取的进程' : '等待连接恢复'); return; }
    processes.forEach(process => { const row = document.createElement('div'); row.className = 'process-row'; [process.name, C.format(process.cpu, 1) + '%', C.format(process.memory, 0) + ' MB'].forEach(value => { const span = document.createElement('span'); span.textContent = value; row.append(span); }); parent.append(row); });
  }
  function empty(parent, message) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = message; parent.append(p); }

  function charts() {
    if (document.hidden || !byId('screen-rest').classList.contains('hidden')) return;
    if (gameMode) return game.render();
    const style = getComputedStyle(document.documentElement);
    draw('cpu-chart', 'cpu.usage', style.getPropertyValue('--accent').trim(), 100);
    draw('gpu-chart', 'gpu.usage', style.getPropertyValue('--gpu').trim(), 100);
    draw('memory-chart', 'memory.usage', style.getPropertyValue('--memory').trim(), 100);
    draw('network-chart', 'network.download', style.getPropertyValue('--accent').trim(), null);
  }
  function draw(id, path, color, maximum) {
    const canvas = byId(id); const bounds = { width: canvas.clientWidth, height: canvas.clientHeight };
    if (bounds.width < 1 || bounds.height < 1) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(bounds.width * ratio); canvas.height = Math.round(bounds.height * ratio);
    const context = canvas.getContext('2d'); context.scale(ratio, ratio);
    const width = bounds.width, height = bounds.height;
    context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--border'); context.lineWidth = .5;
    for (let i = 1; i <= 3; i++) { context.beginPath(); context.moveTo(0, height * i / 4); context.lineTo(width, height * i / 4); context.stroke(); }
    const last = history.items[history.items.length - 1]; if (!last) return;
    const items = history.items.filter(item => last.timestamp - item.timestamp < 60000);
    const points = items.map(item => ({ timestamp: item.timestamp, value: path.split('.').reduce((object, key) => object == null ? null : object[key], item) }));
    const max = maximum || Math.max(65536, ...points.filter(p => C.finite(p.value)).map(p => p.value * 1.2));
    context.strokeStyle = color; context.lineWidth = 1.5; context.lineJoin = 'round';
    const shade = context.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, color + '42');
    shade.addColorStop(1, color + '04');
    context.fillStyle = shade;
    let previous = null;
    points.forEach(point => {
      if (!C.finite(point.value)) { previous = null; return; }
      const x = (width - 3) * (1 - (last.timestamp - point.timestamp) / 60000), y = height - 7 - Math.max(0, Math.min(1, point.value / max)) * (height - 10);
      if (previous && point.timestamp - previous.timestamp <= 2500) { context.beginPath();
        context.moveTo(previous.x, height); context.lineTo(previous.x, previous.y);
        context.lineTo(x, y); context.lineTo(x, height); context.fill();
        context.beginPath(); context.moveTo(previous.x, previous.y); context.lineTo(x, y); context.stroke(); }
      previous = { x, y, timestamp: point.timestamp };
    });
    if (previous) { context.fillStyle = color; context.beginPath(); context.arc(previous.x, previous.y, 2, 0, Math.PI * 2); context.fill(); }
  }
  let opener, activeSelect;
  function prepareControls() {
    document.querySelectorAll('#settings .field').forEach(field => field.classList.toggle('select-field', !!field.querySelector('select')));
    document.querySelectorAll('.settings-tabs button').forEach(button => {
      if (button.querySelector('.nav-label')) return;
      const label = document.createElement('span'); label.className = 'nav-label'; label.textContent = button.textContent;
      button.textContent = ''; button.appendChild(label);
    });
  }
  function refreshChoices() {
    prepareControls();
    if (!native) return;
    document.querySelectorAll('#settings select').forEach(select => {
      if (!select.trigger) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'choice';
        button.setAttribute('aria-controls', 'picker');
        button.setAttribute('aria-expanded', 'false');
        const swatch = document.createElement('span'); swatch.className = 'choice-swatch hidden'; swatch.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span'); label.className = 'choice-label';
        button.appendChild(swatch); button.appendChild(label);
        select.triggerSwatch = swatch; select.triggerLabel = label;
        select.titleText = select.getAttribute('aria-label') || select.parentElement.firstChild.textContent.trim();
        select.parentElement.insertBefore(button, select);
        select.classList.add('hidden');
        select.trigger = button;
        button.addEventListener('click', () => activeSelect === select ? closePicker() : openPicker(select));
      }
      const option = select.options[select.selectedIndex];
      const valueText = option ? option.textContent : '请选择';
      select.triggerLabel.textContent = valueText;
      select.triggerSwatch.classList.toggle('hidden', !['dark','light','oled','mint','blue','amber'].includes(select.value));
      select.trigger.dataset.value = select.value;
      select.trigger.disabled = select.disabled;
      select.trigger.setAttribute('aria-label', select.titleText + '，' + valueText);
    });
  }
  function closePicker(restore = true) {
    if (!activeSelect) return;
    const trigger = activeSelect.trigger;
    activeSelect = null;
    byId('picker').classList.add('hidden');
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) trigger.focus({ preventScroll: true });
  }
  function positionPicker() {
    if (!activeSelect) return;
    const anchor = activeSelect.trigger.getBoundingClientRect();
    const panel = document.querySelector('.settings-panel').getBoundingClientRect();
    const menu = byId('picker');
    const below = panel.bottom - anchor.bottom - 10;
    const above = anchor.top - panel.top - 10;
    // 触发控件按当前选项收窄，展开列表按最长选项保留空间，并约束在面板内部。
    const available = Math.max(0, panel.width - 20);
    menu.style.maxWidth = available + 'px'; menu.style.width = 'max-content';
    const width = Math.min(available, Math.max(anchor.width, Math.min(160, available), menu.offsetWidth));
    menu.style.width = width + 'px';
    const height = Math.min(196, byId('picker-options').scrollHeight + 2);
    const up = below < height && above > below;
    menu.style.left = Math.max(panel.left + 10, Math.min(anchor.left, panel.right - width - 10)) + 'px';
    menu.style.maxHeight = Math.min(height, Math.max(0, up ? above : below)) + 'px';
    menu.style.top = (up ? anchor.top - menu.offsetHeight - 4 : anchor.bottom + 4) + 'px';
  }
  function openPicker(select) {
    activeSelect = select;
    select.trigger.setAttribute('aria-expanded', 'true');
    byId('picker').setAttribute('aria-label', select.titleText);
    const list = byId('picker-options');
    list.textContent = '';
    Array.from(select.options).forEach(option => {
      const row = document.createElement('button');
      row.textContent = option.textContent;
      row.dataset.value = option.value;
      row.disabled = option.disabled;
      row.setAttribute('aria-pressed', String(option.selected));
      row.addEventListener('click', () => {
        closePicker();
        if (select.value !== option.value) {
          select.value = option.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          refreshChoices();
        }
      });
      list.appendChild(row);
    });
    byId('picker').classList.remove('hidden');
    positionPicker();
    const current = list.querySelector('[aria-pressed=true]');
    current.focus({ preventScroll: true });
    byId('picker').scrollTop = current.offsetTop - (byId('picker').clientHeight - current.offsetHeight) / 2;
  }
  function openSettings() {
    refreshChoices();
    if (!showSettings) opener = document.activeElement;
    showSettings = true; syncFrameRequest(); byId('settings').classList.remove('hidden');
    document.querySelector('.settings-tabs .active').focus();
    renderAbout();
  }
  function back() { if (byId('guide').open) { byId('guide').close(); return true; } if (window.PulsePairingUI && window.PulsePairingUI.back()) return true; if (byId('update-dialog').open) { byId('update-dialog').close(); return true; } if (window.PulseProtection && window.PulseProtection.dismiss()) return true; if (activeSelect) { closePicker(); return true; } if (showSettings) { showSettings = false; syncFrameRequest(); byId('settings').classList.add('hidden');
    if (opener) opener.focus();
    return true; }
    if (gameMode) return game.back();
    return window.PulseFeatures ? window.PulseFeatures.back() : false; }
  function selectTab(name) { document.querySelectorAll('.tab-content').forEach(element => element.classList.toggle('hidden', element.id !== 'tab-' + name)); document.querySelectorAll('[data-tab]').forEach(button => {
      button.classList.toggle('active', button.dataset.tab === name);
      button.setAttribute('aria-pressed', String(button.dataset.tab === name));
    });
    document.querySelector('.settings-body').scrollTop = 0;
    if (name === 'about') renderAbout();
  }
  function renderAbout() {
    const info = byId('device-info'); info.textContent = '';
    let client = { platform: C.clientPlatform(navigator.userAgent, navigator.platform, navigator.maxTouchPoints || 0) }; if (native && window.Android.clientInfo) { try { client = JSON.parse(window.Android.clientInfo()); } catch (_) {} }
    const platform = latest && latest.platform || {};
    const rows = [['客户端', (client.platform || '浏览器') + (client.version ? ' ' + client.version : '') + (client.native ? ' · 原生应用' : ' · 浏览器')], ['服务端 / 处理器', (platform.os || '待识别') + ' / ' + C.cpuVendor(latest && latest.cpu && latest.cpu.name)], ['连接方式', activeTransport === 'usb' ? 'USB 数据线' : activeTransport === 'bluetooth' ? '蓝牙' : activeTransport === 'wifi' ? '局域网 Wi-Fi' : '尚未连接'], ['电脑名称', configuration && configuration.name || '尚未配对'], ['局域网地址', configuration && configuration.host || '—'], ['蓝牙地址', configuration && configuration.bluetoothAddress || '不可用'], ['硬件状态', latest ? latest.notices && latest.notices.length ? latest.notices.join('；') : '指标正常' : '等待采集']];
    rows.forEach(row => { const term = document.createElement('dt'); term.textContent = row[0]; const description = document.createElement('dd'); description.textContent = row[1]; info.append(term, description); });
    const fans = byId('fan-list'); fans.textContent = '';
    if (latest && latest.fans && latest.fans.length) latest.fans.forEach(fan => { const p = document.createElement('p'); p.className = 'settings-message'; p.textContent = fan.name + '：' + C.format(fan.rpm) + ' 转/分钟'; fans.append(p); });
  }
  function onDiscovery(devices) {
    byId('discover-button').disabled = false;
    const parent = byId('discovered-list'); parent.textContent = '';
    if (showSettings && !byId('tab-connection').classList.contains('hidden')) document.querySelector('.settings-body').scrollTop = 0;
    if (!devices.length) { empty(parent, '未发现电脑。检查电脑端是否运行、两端是否在同一局域网。还没安装？点上方「使用引导」。'); return; }
    devices.forEach(device => { const button = document.createElement('button'); button.textContent = device.name + ' · ' + device.host + (device.bluetoothAvailable ? ' · 蓝牙可用' : '') + ' · 连接'; button.addEventListener('click', () => {
      if(native && configuration && configuration.serverId===device.serverId && currentState!=='error') { byId('host-input').value=device.host;byId('mode-input').value='wifi';saveConnection();back();return; }
      if (native && window.PulsePairingUI && window.PulsePairingUI.request(Object.assign({}, device, { transport: 'wifi' }))) return;
      byId('host-input').value = device.host; byId('connection-details').open = true; byId('host-input').scrollIntoView({block:'center'}); notify('已选择电脑地址；请更新手机端后使用连接申请，或扫码配对。');
    }); parent.append(button); });
  }
  function onBluetoothDiscovery(result) {
    byId('bluetooth-discover-button').disabled = !!result.scanning;
    const parent = byId('bluetooth-devices'); parent.textContent = '';
    const message = document.createElement('p'); message.className = 'settings-message'; message.textContent = result.message; parent.append(message);
    (result.devices || []).filter(device => device.server === true).forEach(device => {
      const button = document.createElement('button');
      button.textContent = (device.name || '未命名蓝牙设备') + ' · ' + device.address + (device.configured ? ' · 已保存电脑' : device.paired ? ' · 已配对' : '') + (device.nearby ? ' · 附近发现' : '');
      button.addEventListener('click', () => {
        if (native && !device.configured && window.PulsePairingUI && window.PulsePairingUI.request(Object.assign({}, device, { transport: 'bluetooth' }))) return;
        byId('connection-details').open = true;
        byId('bluetooth-input').value = device.address;
        byId('mode-input').value = 'bluetooth';
        byId('mode-input').dispatchEvent(new Event('change'));
        if (!configuration) return notify('已选择蓝牙设备；首次连接还需扫描该电脑的屏脉二维码。', true);
        saveConnection();
      });
      parent.append(button);
    });
  }
  function decodePairing(input) {
    if (input.startsWith('https://') && input.includes('#pair=')) { const value = input.slice(input.indexOf('#pair=') + 6).replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value), character => character.charCodeAt(0)))); }
    if (input.startsWith('pulsedesk://pair?data=')) { const value = input.slice(22).replace(/-/g, '+').replace(/_/g, '/'); const bytes = Uint8Array.from(atob(value), character => character.charCodeAt(0)); return JSON.parse(new TextDecoder().decode(bytes)); }
    return JSON.parse(input);
  }
  function saveConnection() {
    try {
      const input = byId('pairing-input').value.trim();
      let config = input ? decodePairing(input) : configuration ? JSON.parse(JSON.stringify(configuration)) : null;
      if (!config || (!native && !input)) { notify('请先扫码，或粘贴电脑端复制的配对信息。', true); return; }
      if (!input && byId('host-input').value.trim()) config.host = byId('host-input').value.trim();
      if (!input && byId('bluetooth-input').value.trim()) config.bluetoothAddress = byId('bluetooth-input').value.trim();
      config.mode = byId('mode-input').value;
      if (native) window.Android.saveConfiguration(JSON.stringify(config));
      else { pairBrowser(config); }
      setMessage('正在保存并连接，请留意顶部连接状态。');
    } catch (_) { notify('配对信息格式无效，请复制完整内容或重新扫码。', true); }
  }
  async function pairBrowser(config, silent = false) {
    try { const response = await fetch('/api/browser/pair', { method: 'POST', credentials: 'same-origin', headers: { Authorization: 'Bearer ' + config.token } }); if (!response.ok) throw new Error(); const publicConfig = await response.json(); onConfiguration(publicConfig); window.history.replaceState(null, '', location.pathname); connectBrowser(); if (!silent) notify('浏览器配对成功'); }
    catch (_) { notify('本机连接失败，请重新打开电脑面板', true); }
  }
  async function connectBrowser() {
    if (abort) abort.abort(); const generation = ++browserGeneration; let attempts = 0;
    if (!configuration) return;
    while (generation === browserGeneration) {
      abort = new AbortController(); onState({ state: 'connecting', transport: 'wifi', message: attempts ? '正在自动重连电脑' : '正在连接本机采集端' });
      try {
        const response = await fetch(frameRequested ? '/api/stream?game=1' : '/api/stream', { credentials: 'same-origin', headers: configuration.token ? { Authorization: 'Bearer ' + configuration.token } : {}, signal: abort.signal });
        if (response.status === 401) { onState({ state: 'error', message: '配对密钥无效，请重新配对' }); return; }
        if (!response.ok) throw new Error('采集端暂不可用');
        onState({ state: 'connected', transport: 'wifi', message: '电脑已连接 · 数据传输中' }); attempts = 0;
        if (!response.body || !response.body.getReader) { abort.abort(); while (generation === browserGeneration) { const polled = await fetch(frameRequested ? '/api/snapshot?game=1' : '/api/snapshot', { credentials: 'same-origin', headers: configuration.token ? { Authorization: 'Bearer ' + configuration.token } : {} }); if (polled.status === 401) { onState({state:'error',message:'配对会话已过期，请重新配对'}); return; } if (!polled.ok) throw new Error(); const value = await polled.json(); if (value.serverId !== configuration.serverId) throw new Error('电脑身份不匹配'); onSample(value); await new Promise(resolve => setTimeout(resolve, 1000)); } return; }
        const reader = response.body.getReader(), decoder = new TextDecoder(); let pending = '';
        while (generation === browserGeneration) {
          let timeout; const part = await Promise.race([reader.read(), new Promise((_, reject) => { timeout = setTimeout(() => { if (generation === browserGeneration && abort) abort.abort(); reject(new Error('采集端推送超时')); }, 8000); })]); clearTimeout(timeout); if (part.done) throw new Error('采集端连接已断开');
          pending += decoder.decode(part.value, { stream: true });
          let index; while ((index = pending.indexOf('\n')) >= 0) { const line = pending.slice(0, index); pending = pending.slice(index + 1); if (line.trim()) { const sample = JSON.parse(line); if (sample.serverId !== configuration.serverId) throw new Error('电脑身份不匹配'); onSample(sample); } }
          if (pending.length > 65536) throw new Error('数据长度异常');
        }
      } catch (_) { if (generation !== browserGeneration) return; onState({ state: 'reconnecting', transport: 'wifi', message: '采集端连接中断，正在自动恢复' }); }
      await new Promise(resolve => setTimeout(resolve, Math.min(5000, ++attempts * 1000)));
    }
  }
  function selectedBrightness() {
    const input = byId('brightness-input');
    return input.value === input.min ? 0 : Number(input.value);
  }
  function appearance() {
    document.documentElement.classList.remove('light', 'oled', 'accent-blue', 'accent-amber');
    const theme = byId('theme-input').value, accent = byId('accent-input').value;
    if (theme !== 'dark') document.documentElement.classList.add(theme);
    if (accent !== 'mint') document.documentElement.classList.add('accent-' + accent);
    savePref('theme', theme); savePref('accent', accent); charts();
  }
  let cutout = null;
  function placeCutout() {
    if (!cutout) return;
    const { safe, cuts, margins } = cutout;
    const root = document.documentElement;
    const limits = [innerWidth, innerHeight, innerWidth, innerHeight];
    const gaps = margins.slice();
    const sides = [];
    const known = [false, false, false, false];
    for (const [x,y,r,b] of cuts) {
      if (r <= x || b <= y || x >= innerWidth || y >= innerHeight || r <= 0 || b <= 0) continue;
      const depths = [r,b,innerWidth-x,innerHeight-y];
      const distances = [x,y,innerWidth-r,innerHeight-b];
      const candidates = [0,1,2,3].filter(i => distances[i] <= 1 || (safe[i] && distances[i] < safe[i]));
      const edge = (candidates.length ? candidates : [0,1,2,3]).sort((i,j) => depths[i]-depths[j])[0];
      known[edge] = true;
      if ((edge === 0 || edge === 2) && depths[edge] < limits[edge] / 4) {
        sides.push({edge,y,b,depth:Math.max(depths[edge],safe[edge])});
      } else gaps[edge] = Math.max(gaps[edge],safe[edge],depths[edge]);
    }
    ['left','top','right','bottom'].forEach((name,i) => {
      if (!known[i]) gaps[i] = Math.max(gaps[i], safe[i]);
      root.style.setProperty('--edge-' + name, Math.max(safe[i], gaps[i]) + 'px');
      root.style.setProperty('--base-' + name, gaps[i] + 'px');
    });
    document.body.classList.add('adaptive-screen');
    // 余量包含护屏在两次定位间可能发生的最大相对位移。
    function avoid(el, box) {
      const rect = el.getBoundingClientRect();
      let left = 0, right = 0;
      for (const hole of sides) {
        if (rect.bottom <= hole.y - 10 || rect.top >= hole.b + 10) continue;
        if (hole.edge === 0) left = Math.max(left, hole.depth + 11 - box.left);
        else right = Math.max(right, hole.depth + 11 - (innerWidth - box.right));
      }
      el.style.setProperty('--avoid-left', Math.ceil(left) + 'px');
      el.style.setProperty('--avoid-right', Math.ceil(right) + 'px');
    }
    const targets = gameMode ? '.game-summary,.game-trend,.game-device,.game-network' : '.dashboard>.card';
    document.querySelectorAll('.workspace>header,.workspace>.message-bar,.workspace>footer,' + targets).forEach(el => {
      const box = el.getBoundingClientRect();
      avoid(el,box);
      if (el.classList.contains('primary')) {
        el.querySelectorAll('.card-front > *').forEach(child => avoid(child,box));
      }
    });
    positionPicker();
    charts();
  }
  window.applyEdges = values => {
    const px = value => Math.ceil((Number(value) || 0) / window.devicePixelRatio);
    cutout = {
      safe: values.slice(0,4).map(px),
      margins: [5,6,7,8].map(i => px(values[i])),
      cuts: (values[4] || []).map(rect => rect.map((v,i) => i < 2 ? Math.floor(v/window.devicePixelRatio) : px(v)))
    };
    requestAnimationFrame(placeCutout);
  };
  if (native) {
    window.addEventListener('resize', placeCutout);
    document.addEventListener('change', () => requestAnimationFrame(placeCutout));
    document.addEventListener('input', () => requestAnimationFrame(placeCutout));
    document.addEventListener('click', () => requestAnimationFrame(placeCutout));
    document.addEventListener('scroll', e => {
      if (e.target.classList && e.target.classList.contains('card-front')) requestAnimationFrame(placeCutout);
    },true);
  }
  function showGuide(mac = false, download = false) {
    const dialog = byId('guide');
    const desktop = !!localPairingText;
    text('guide-link', '复制下载链接');
    const place = configuration && configuration.os === 'macos' ? 'Mac 菜单栏' : 'Windows 系统托盘';
    const action = (id, label, run) => {
      text(id, label);
      byId(id).onclick = run;
    };
    const connect = () => {
      dialog.close();
      selectTab('connection');
      openSettings();
      if (native && !configuration) byId('discover-button').click();
    };
    byId('guide-os').classList.toggle('hidden', desktop);
    byId('guide-link').classList.toggle('hidden', desktop && !download);
    byId('guide-url').classList.add('hidden');
    if (desktop) {
      text('guide-title', download ? '在手机上打开屏脉' : '把手机变成电脑仪表盘');
      text('guide-copy', download ? '将下载链接发到 Android 手机上，在 Assets 中选择 android-universal.apk，安装后打开。' :
        '这台电脑已准备好。让手机和电脑接入同一局域网，打开 Android 客户端或微信小程序候选版。');
      text('guide-sub', '用手机连接这台电脑');
      text('guide-detail', '用屏脉扫描电脑配对码，或在手机上查找电脑并发送申请，在电脑上核对后允许。以后可从' + place + '再次打开配对窗口。');
      action('guide-next', '连接手机', connect);
      text('guide-close', showSettings ? '返回设置' : '先看本机监控');
      action('guide-more', download ? '返回' : '手机还没装？', () => showGuide(false, !download));
    } else {
      text('guide-title', '在电脑上下载屏脉');
      text('guide-copy', '复制链接，在电脑上打开。请选择电脑使用的系统。');
      byId('guide-win').setAttribute('aria-pressed', String(!mac));
      byId('guide-mac').setAttribute('aria-pressed', String(mac));
      byId('guide-win').onclick = () => showGuide(false);
      byId('guide-mac').onclick = () => showGuide(true);
      text('guide-sub', '打开下载页中的 Assets');
      text('guide-detail', mac ? '在「关于本机」查看芯片。Apple 芯片选 arm64.pkg，Intel 选 x64.pkg。安装后从「应用程序」打开屏脉，确认菜单栏出现图标。' :
        '选择 windows-x64.exe，安装后从开始菜单打开屏脉。确认系统托盘出现图标，允许屏脉访问可信局域网。');
      action('guide-next', native ? configuration ? '连接设置' : '已打开，查找电脑' : '重新加载', native ? connect : () => location.reload());
      action('guide-more', native ? '扫码连接' : '返回', () => { dialog.close(); if (native) Android.scanQr(); });
    }
    if (!dialog.open) dialog.showModal();
  }

  async function boot() {
    const guide = byId('guide');
    byId('guide-close').onclick = () => guide.close();
    byId('settings-guide').onclick = byId('welcome-guide').onclick = () => showGuide();
    byId('guide-link').onclick = async () => {
      const field = byId('guide-url');
      field.value = 'https://github.com/AriesOxO/GlanceRelay/releases/latest';
      try {
        await navigator.clipboard.writeText(field.value);
        resumeDiscovery = native && !configuration && guide.open;
        text('guide-link', '已复制下载链接');
      } catch (_) {
        field.classList.remove('hidden');
        field.select();
        text('guide-link', '请手动复制下方链接');
      }
    };
    let resumeDiscovery = false;
    guide.onclose = () => {
      resumeDiscovery = false;
      text('guide-link', '复制下载链接');
    };
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && resumeDiscovery && guide.open && !configuration) {
        resumeDiscovery = false;
        byId('guide-next').click();
      }
    });

    prepareControls();
    if (native) {
      document.body.classList.add('mobile');
      const actions = byId('scan-button').parentElement;
      const access = document.createElement('button');
      access.id = 'wifi-name-access';
      access.className = 'outline-button hidden';
      access.textContent = '显示 Wi-Fi 名称 · 需要精确位置权限并开启定位';
      access.onclick = () => Android.requestWifiName();
      byId('connection-details').append(access);
      setInterval(() => { if (!document.hidden) refreshLinkName(); }, 5000);
      document.addEventListener('visibilitychange', refreshLinkName);
      actions.after(byId('discovered-list'));
      byId('mobile-status').classList.remove('hidden');
      text('welcome-pair', '发现附近电脑');
      byId('quick-scan').classList.remove('hidden');
      byId('bluetooth-discover-button').classList.remove('hidden');
      byId('quick-scan').onclick = () => Android.scanQr();
      byId('brightness-input').addEventListener('input', () => {
        const value = selectedBrightness();
        text('brightness-value', value ? Math.round(value * 100) + '%' : '跟随系统');
        window.Android.brightness(value);
      });
      byId('connection-button').setAttribute('aria-label', '查看连接状态与重连');
      const labels = ['连接电脑','卡片布局','外观主题','屏幕保护','关于屏脉'];
      document.querySelectorAll('.settings-tabs button').forEach((el,i) => { el.querySelector('.nav-label').textContent = labels[i]; });
    }
    const firstDesktopVisit = !native && !pref('browser-config', '');
    const showAbout = location.hash === '#about';
    const showPairing = location.hash === '#connect';
    window.Pulse = { refreshChoices, onState, onConfiguration, onSample, onDiscovery, onBluetoothDiscovery, onPairingRequest: value => window.PulsePairingUI && window.PulsePairingUI.onRequest(value), onPermissionMessage: value => notify(value.message, true), openSettings, back, notify, redraw: () => cutout ? placeCutout() : charts(), getSnapshot: () => latest };
    try { localStorage.removeItem('pulse-compact'); } catch (_) {}
    const theme = pref('theme', 'dark'), accent = pref('accent', 'mint');
    byId('theme-input').value = ['dark','light','oled'].includes(theme) ? theme : 'dark';
    byId('accent-input').value = ['mint','blue','amber'].includes(accent) ? accent : 'mint';
    appearance();
    ['pair-button', 'welcome-pair', 'connection-button'].forEach(id => byId(id).addEventListener('click', () => { selectTab('connection'); openSettings(); }));
    byId('settings-button').addEventListener('click', () => { selectTab('appearance'); openSettings(); });
    document.addEventListener('click', event => {
      if (activeSelect && !byId('picker').contains(event.target) && !activeSelect.trigger.contains(event.target)) {
        if (event.target.closest('.choice')) return closePicker(false);
        event.stopPropagation();
        event.preventDefault();
        closePicker();
      }
    }, true);
    document.querySelector('.settings-body').addEventListener('scroll', () => closePicker(false));
    window.addEventListener('resize', positionPicker);
    byId('close-settings').addEventListener('click', back);
    byId('settings').addEventListener('click', event => { if (event.target === byId('settings')) back(); });
    document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => selectTab(button.dataset.tab)));
    byId('save-connection').addEventListener('click', saveConnection);
    byId('scan-button').addEventListener('click', () => { if (native) window.Android.scanQr(); else { byId('pairing-input').focus(); notify('请使用安卓应用扫码'); } });
    byId('reconnect-button').addEventListener('click', () => { if (!configuration) return notify('请先配对电脑'); native ? window.Android.reconnect() : connectBrowser(); notify('正在重新连接'); });
    byId('disconnect-button').addEventListener('click', () => { if (native) window.Android.disconnect(); else { browserGeneration++; if (abort) abort.abort(); onState({ state: 'offline', message: '已断开连接' }); } });
    if (native) byId('welcome-pair').addEventListener('click', () => byId('discover-button').click());
    byId('discover-button').addEventListener('click', () => { if (native) { byId('discover-button').disabled = true; text('discovered-list', '正在查找同一局域网中的电脑…'); window.Android.discover(); } else setMessage('请在手机应用中发现局域网电脑。'); });
    byId('bluetooth-discover-button').addEventListener('click', () => { if (native && window.Android.discoverBluetooth) { byId('bluetooth-discover-button').disabled = true; text('bluetooth-devices', '正在扫描附近蓝牙设备…'); window.Android.discoverBluetooth(); } });
    byId('copy-pairing').addEventListener('click', async () => { const pairing = localPairingText; try { await navigator.clipboard.writeText(pairing); notify('配对信息已复制，请只发送到自己的手机。'); } catch (_) { byId('connection-details').classList.remove('hidden'); byId('connection-details').open = true; byId('pairing-input').parentElement.classList.remove('hidden'); byId('pairing-input').value = pairing; byId('pairing-input').select(); setMessage('请复制已选中的完整配对信息。'); } });
    byId('mode-input').addEventListener('change', () => {
      const usb = native && byId('mode-input').value === 'usb';
      byId('usb-mode-help').classList.toggle('hidden', !usb); if (native) byId('host-input').parentElement.classList.toggle('hidden', usb);
    });
    byId('usb-pairing').addEventListener('click', async () => {
      if (native || !localConfigToken) return;
      const button = byId('usb-pairing'); button.disabled = true;
      try {
        const selectingUsb = !usbPairingActive;
        if (selectingUsb) {
          const enabled = await fetch('/api/usb/enable', { method: 'POST', headers: { Authorization: 'Bearer ' + localConfigToken, 'X-GlanceRelay': 'usb' } });
          if (!enabled.ok) { const error = await enabled.json(); throw new Error(error.error || 'USB 直连失败'); }
        }
        const response = await fetch('/api/local-config' + (selectingUsb ? '?transport=usb' : ''));
        const value = await response.json(); if (!response.ok) throw new Error(value.error || 'USB 配对信息读取失败');
        localPairingText = value.pairingText; usbPairingActive = selectingUsb;
        byId('qr-image').src = '/api/qr' + (selectingUsb ? '?transport=usb' : '');
        button.textContent = selectingUsb ? '普通配对二维码' : 'USB 数据线直连'; button.setAttribute('aria-pressed', String(selectingUsb));
        text('pairing-instructions', selectingUsb ? 'USB 数据线隧道已连接。用 Android 版屏脉扫描此二维码，数据直接通过 USB 传输；微信小程序不支持此通道。' : '手机发现电脑后可申请连接，电脑确认后即可使用。也可以扫码快速配对。');
        setMessage(selectingUsb ? 'USB 二维码已准备好，请用 Android 版屏脉扫码。' : '已恢复普通配对二维码。');
      } catch (error) { setMessage(error.message || 'USB 直连准备失败，请重试', true); }
      finally { button.disabled = false; }
    });
    byId('qr-image').addEventListener('error', () => notify('二维码加载失败，可复制配对信息', true));
    byId('theme-input').addEventListener('change', appearance);
    byId('accent-input').addEventListener('change', appearance);
    byId('fullscreen-button').addEventListener('click', () => { if (native && window.Android.fullscreen) { window.Android.fullscreen(); notify('已进入全屏'); } else if (document.fullscreenElement) document.exitFullscreen(); else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => notify('请使用浏览器的添加到主屏幕功能')); else notify('当前浏览器不支持全屏'); });
    byId('permissions-button').addEventListener('click', () => { if (native && window.Android.openPermissions) window.Android.openPermissions(); });
    if (window.PulseFeatures) window.PulseFeatures.init();
    if (window.PulseProtection) window.PulseProtection.init(paintDashboard);
    if (game) {
      game.init();
      byId('view-system').addEventListener('click', () => selectView(false));
      byId('view-game').addEventListener('click', () => selectView(true));
      byId('game-back').addEventListener('click', () => {
        selectView(false);
        byId('view-system').focus();
      });
      selectView(pref('view', 'system') === 'game');
    } else if (byId('view-game')) {
      byId('view-game').disabled = true;
    }
    if (native) {
      byId('permissions-button').classList.remove('hidden');
      try { onConfiguration(JSON.parse(window.Android.getConfiguration())); byId('brightness-input').value = window.Android.getBrightness();
        text('brightness-value', selectedBrightness() ? Math.round(selectedBrightness() * 100) + '%' : '跟随系统'); } catch (_) { onState({ state: 'error', message: '本地配对信息读取失败，请重新扫码' }); }
    } else {
      try {
        const response = await fetch('/api/local-config');
        if (!response.ok) throw new Error();
        const value = await response.json();
        localConfigToken = value.pairing.token;
        localPairingText = value.pairingText;
        byId('desktop-pairing').classList.remove('hidden');
        byId('qr-image').src = '/api/qr';
        await pairBrowser(value.pairing, true);
      } catch (_) { let stored = null; try { stored = JSON.parse(localStorage.getItem('pulse-browser-config')); } catch (_) {} if (stored) { onConfiguration(stored); connectBrowser(); } else onState({ state: 'offline', message: '请先启动电脑端采集服务' }); }
      byId('brightness-input').parentElement.classList.add('hidden');
      document.querySelector('#tab-appearance p').textContent = '浏览器亮度由系统控制。可在护屏中设置空闲变暗和屏幕休息。';
      byId('scan-button').classList.add('hidden');
      byId('bluetooth-input').parentElement.classList.add('hidden');
      byId('host-input').closest('.form-row').classList.add('hidden');
      if (localPairingText) {
        text('pair-button-label', '配对手机');
        document.querySelector('[data-tab=connection]').textContent = '配对手机';
        byId('pairing-input').parentElement.classList.add('hidden');
        byId('save-connection').classList.add('hidden');
        byId('reconnect-button').parentElement.appendChild(byId('disconnect-button'));
        byId('save-connection').parentElement.classList.add('hidden');
        setMessage('二维码包含配对密钥，请仅供自己的设备扫描。');
      } else {
        byId('save-connection').classList.add('hidden');
        byId('pairing-input').parentElement.classList.add('hidden');
        setMessage('请从电脑服务端菜单重新打开本机面板。', true);
      }
      byId('brightness-input').title = '浏览器由系统控制屏幕亮度，空闲变暗仅调整页面亮度';
      byId('discover-button').classList.add('hidden'); byId('mode-input').value = 'wifi'; byId('mode-input').disabled = true;
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
      requestWakeLock(); document.addEventListener('visibilitychange', requestWakeLock); document.addEventListener('pointerdown', requestWakeLock, { passive: true });
    }
    paintDashboard();
    if (game) new MutationObserver(syncFrameRequest).observe(byId('screen-rest'), { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', () => {
      syncFrameRequest();
      if (!document.hidden) {
        updateFreshness();
        paintDashboard();
      }
    });
    if (window.PulsePairingUI) window.PulsePairingUI.init({ native, getConfiguration: () => configuration, getLocalToken: () => localConfigToken, getState: () => currentState, selectTab, openSettings });
    if (firstDesktopVisit && localPairingText && configuration && !showAbout && !showPairing && !showSettings) showGuide();
    if (showAbout) { selectTab('about'); openSettings(); }
    if (showPairing && !native) { selectTab('connection'); openSettings(); }
    setupReleaseChecks();
    function updateClock() {
      const now = new Date(); text('clock', String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')); updateFreshness();
    }
    updateClock();
    setInterval(updateClock, 1000);
    window.addEventListener('resize', () => { if (!cutout) charts(); });
    document.addEventListener('keydown', event => { if (guide.open || byId('update-dialog').open) return; if (event.key === 'Escape') back();
      if (!showSettings || event.key !== 'Tab') return;
      const controls = Array.from(byId(activeSelect ? 'picker' : 'settings').querySelectorAll('button, input, select, textarea'))
        .filter(el => !el.disabled && el.offsetWidth);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } });
  }
  function releaseNotes(body) {
    const fallback = '暂未获取到更新说明。';
    if (typeof body !== 'string') return fallback;
    const notes = body.slice(0, 8192).replace(/\r\n?/g, '\n')
      .replace(/^# [^\n]*\n+/, '').replace(/^#{1,6} +/gm, '').replace(/^[-*+] +/gm, '• ')
      .replace(/!?\[([^\]\n]+)\]\([^)\n]*\)/g, '$1').replace(/\*\*|`/g, '').trim();
    return notes ? notes + (body.length > 8192 ? '\n…（内容已截取）' : '') : fallback;
  }
  function setupReleaseChecks() {
    const bundledVersion = '1.5.3';
    let version = !native && configuration && configuration.version || bundledVersion;
    if (native && window.Android.clientInfo) {
      try { version = JSON.parse(window.Android.clientInfo()).appVersion || bundledVersion; } catch (_) {}
    }
    const auto = byId('auto-release'), button = byId('check-release'), install = byId('install-release');
    const show = message => text('release-state', message);
    const mac = !native && configuration && configuration.os === 'macos';
    text('edition', (native ? 'Android 客户端' : mac ? 'macOS 服务端' : 'Windows 服务端') + ' · v' + version);
    byId('release-page').onclick = () => native ? Android.openRepository() :
      window.open('https://github.com/AriesOxO/GlanceRelay', '_blank', 'noopener');
    if (!native) {
      auto.closest('label').classList.add('hidden');
      show(mac ? '自动更新检查可在 Mac 菜单栏中设置' : '自动更新检查可在托盘的服务选项中设置');
      button.onclick = async () => {
        button.disabled = true;
        try {
          const response = await fetch('/api/browser/update', {
            method: 'POST', headers: { 'X-GlanceRelay': 'check', Authorization: 'Bearer ' + localConfigToken }
          });
          if (!response.ok) throw new Error();
          show(mac ? '请查看 Mac 菜单栏的更新提示' : '请查看 Windows 托盘的更新提示');
        } catch (_) { show(mac ? '请从 Mac 菜单栏检查更新' : '请从 Windows 托盘检查更新'); }
        finally { button.disabled = false; }
      };
      return;
    }
    const dialog = byId('update-dialog');
    let candidate = '', notes = '', pending = false, state = '';
    function offer() {
      if (!candidate || install.disabled) return;
      if (document.hidden) { pending = true; return; }
      pending = false;
      if (activeSelect) closePicker(false);
      const ready = state === 'ready';
      text('update-title', (ready ? '下载完成 · ' : '发现新版本 ') + candidate);
      text('update-copy', ready ? '安装包已就绪，现在打开系统安装器吗？' :
        '当前版本 ' + version + '。下载完成后将打开系统安装器，由你确认安装。');
      text('update-notes', notes);
      byId('update-notes').scrollTop = 0;
      text('update-now', ready ? '立即安装' : state === 'retry' ? '重新下载' : '现在下载安装');
      if (!dialog.open) dialog.showModal();
    }
    byId('update-later').onclick = () => dialog.close();
    byId('update-now').onclick = () => {
      dialog.close();
      pending = false;
      install.disabled = true;
      show(state === 'ready' ? '正在打开安装器…' : '准备下载…');
      Android.offerUpdate(candidate, true);
    };
    install.onclick = offer;
    window.updateStatus = (next, message) => {
      if (!candidate) return;
      const previous = state;
      state = next;
      show(message);
      button.classList.add('hidden');
      install.classList.remove('hidden');
      install.disabled = next === 'busy';
      text('install-release', ({ready:'立即安装',retry:'重新下载',busy:'下载中'})[next] || '下载安装');
      if (next === 'busy') pending = false;
      if (pending) offer();
      if (previous === 'busy' && next !== 'busy') notify(message + '，可在「关于」页继续');
    };
    document.addEventListener('visibilitychange', () => { if (pending && !document.hidden) offer(); });
    auto.checked = pref('auto-update', 'true') === 'true';
    const key = 'checked-' + version;
    const cached = pref(key + '-message', '');
    show(cached || '尚未检查');
    const restore = cached.startsWith('发现新版本');
    async function check(manual, silent = false) {
      if (button.disabled || (!manual && (!auto.checked || document.hidden || Date.now() - Number(pref(key,'0')) < 86400000))) return;
      button.disabled = true;
      show('正在检查…');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        let release;
          release = await new Promise((resolve, reject) => {
            controller.signal.onabort = reject;
            window.onRelease = raw => { try { resolve(JSON.parse(raw)); } catch (_) { reject(); } };
            Android.queryRelease();
          });
        candidate = '';
        pending = false;
        let message = '暂无正式版本';
        if (release && !release.draft && !release.prerelease) {
          if (!/^v\d+\.\d+\.\d+$/.test(release.tag_name)) throw new Error();
          const tag = release.tag_name.slice(1);
          const next = tag.split('.').map(Number), installed = version.split('.').map(Number);
          const part = next.findIndex((v,i) => v !== installed[i]);
          message = '已是最新版本';
          if (part >= 0 && next[part] > installed[part]) {
            const name = 'GlanceRelay-' + tag + (native ? '-android-universal.apk' : '-windows-x64.zip');
            message = release.assets.some(asset => asset.name === name) ? '发现新版本 ' + tag : '新版暂无对应安装包';
            if (message.startsWith('发现')) {
              candidate = tag;
              notes = releaseNotes(release.body);
            }
          }
        }
        install.classList.toggle('hidden', !candidate);
        install.onclick = offer;
        show(message);
        button.classList.toggle('hidden', !!candidate);
        if (candidate) {
          pending = !silent && (manual || auto.checked);
          Android.offerUpdate(candidate, false);
        }
        savePref(key, String(Date.now()));
        savePref(key + '-message', message);
      } catch (_) {
        candidate = '';
        install.classList.add('hidden');
        button.classList.remove('hidden');
        show('检查失败，请稍后重试');
      }
      finally { clearTimeout(timer); window.onRelease = null; button.disabled = false; }
    }
    button.onclick = () => check(true);
    auto.onchange = () => { savePref('auto-update', String(auto.checked)); check(false); };
    setInterval(() => check(false), 3600000);
    check(restore, restore && (!auto.checked || Date.now() - Number(pref(key,'0')) < 86400000));
  }
  boot().catch(() => { text('message', '页面初始化失败，请重新打开应用'); });
})();
