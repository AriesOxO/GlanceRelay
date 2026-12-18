(function (root) {
  'use strict';
  const byId = id => document.getElementById(id);
  let context, selected, timer, signature = '';
  const text = (id, value) => { byId(id).textContent = value; };
  const visible = (id, show) => byId(id).classList.toggle('hidden', !show);
  function updateState(value, configuration) {
    if (!context) return;
    const active = ['connected', 'connecting', 'reconnecting'].includes(value.state);
    visible('reconnect-button', context.native && !!configuration && !active); visible('disconnect-button', context.native && !!configuration && active);
    byId('reconnect-button').disabled = !configuration; byId('disconnect-button').disabled = !configuration;
    const failed = value.state === 'error'; visible('connection-feedback', failed);
    visible('settings-message', !context.native || !failed);
    byId('connection-feedback').classList.toggle('error', failed); text('connection-feedback', failed ? value.message || '连接失败，请重试或重新配对' : '');
    if (failed) visible('toast', false);
    if (context.native) {
      text('scan-button', configuration ? '扫码更换电脑' : '扫码快速连接');
      const destination = configuration ? byId('connection-details').querySelector('.discovery-actions') : byId('scan-button').parentElement;
      for (const id of ['discover-button', 'bluetooth-discover-button']) destination.appendChild(byId(id));
      if (!configuration) { destination.insertBefore(byId('discover-button'), destination.firstChild); destination.insertBefore(byId('bluetooth-discover-button'), byId('scan-button')); }
      byId('discover-button').classList.toggle('solid-button', !configuration); byId('discover-button').classList.toggle('outline-button', !!configuration);
    }
  }
  function request(device) {
    if (!context || !context.native || typeof root.Android.requestPairing !== 'function') return false;
    selected = device; visible('pair-request-retry', false); text('pair-request-code', ''); text('pair-request-message', '正在向 ' + (device.name || '电脑') + ' 发出连接申请…');
    text('pair-request-title', '申请连接电脑'); text('pair-request-cancel', '取消申请');
    if (!byId('pair-request-dialog').open) byId('pair-request-dialog').showModal();
    root.Android.requestPairing(JSON.stringify(device)); return true;
  }
  function onRequest(value) {
    if (value.state === 'approved') {
      byId('pair-request-dialog').close(); if (root.Pulse) root.Pulse.back(); return;
    }
    const failed = ['error', 'rejected', 'expired'].includes(value.state);
    text('pair-request-title', failed ? '连接申请未完成' : '等待电脑确认'); text('pair-request-message', value.message);
    text('pair-request-code', value.code ? value.code.match(/.{1,4}/g).join(' · ') : '');
    visible('pair-request-retry', failed); text('pair-request-cancel', failed ? '关闭' : '取消申请');
  }
  async function pending() {
    if (!context || context.native || !context.getLocalToken()) return;
    try {
      const response = await fetch('/api/browser/pairing-requests', { headers: { Authorization: 'Bearer ' + context.getLocalToken() } });
      if (!response.ok) return; const requests = await response.json();
      const next = JSON.stringify(requests.map(value => [value.id, value.code])); if (next === signature) return; signature = next;
      const parent = byId('pairing-requests'); parent.textContent = ''; visible('pairing-requests', requests.length > 0);
      if (requests.length) { context.selectTab('connection'); context.openSettings(); }
      for (const value of requests) {
        const card = document.createElement('section'); card.className = 'pairing-request-card';
        const title = document.createElement('h3'); title.textContent = value.name + ' 申请连接';
        const help = document.createElement('p'); help.textContent = '请核对手机上的申请码。仅同意你认识的设备，申请将在 90 秒内过期。';
        const code = document.createElement('code'); code.textContent = value.code.match(/.{1,4}/g).join(' · ');
        const actions = document.createElement('div'); actions.className = 'pairing-request-actions';
        for (const [decision, label] of [['reject', '拒绝'], ['approve', '同意连接']]) {
          const button = document.createElement('button'); button.className = decision === 'approve' ? 'solid-button' : 'outline-button'; button.textContent = label;
          button.addEventListener('click', async () => {
            actions.querySelectorAll('button').forEach(item => { item.disabled = true; });
            try {
              const reply = await fetch('/api/browser/pairing-requests/' + value.id, { method: 'POST', headers: { Authorization: 'Bearer ' + context.getLocalToken(), 'X-GlanceRelay': 'pairing', 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }) });
              if (!reply.ok) throw new Error(); signature = ''; await pending();
            } catch (_) { help.textContent = '申请已过期或处理失败，请让手机重新申请。'; actions.querySelectorAll('button').forEach(item => { item.disabled = false; }); }
          }); actions.append(button);
        }
        card.append(title, help, code, actions); parent.append(card);
      }
    } catch (_) { }
  }
  function enlargeQr() { byId('large-qr-image').src = byId('qr-image').src; if (!byId('qr-dialog').open) byId('qr-dialog').showModal(); }
  function back() {
    if (byId('qr-dialog').open) { byId('qr-dialog').close(); return true; }
    if (byId('pair-request-dialog').open) { if (context.native && root.Android.cancelPairing) root.Android.cancelPairing(); byId('pair-request-dialog').close(); return true; }
    return false;
  }
  function init(options) {
    context = options;
    byId('pair-request-cancel').onclick = back; byId('pair-request-retry').onclick = () => { if (selected) request(selected); };
    byId('pair-request-dialog').addEventListener('cancel', () => { if (context.native && root.Android.cancelPairing) root.Android.cancelPairing(); });
    byId('view-qr').onclick = enlargeQr; byId('enlarge-qr').onclick = enlargeQr; byId('close-qr').onclick = () => byId('qr-dialog').close();
    if (context.native) byId('welcome-pair').addEventListener('click', () => byId('discover-button').click());
    if (!context.native) {
      visible('connection-details', false);
      const mac = context.getConfiguration() && context.getConfiguration().os === 'macos';
      text('pairing-instructions', mac ? '在 Android 版屏脉发现这台 Mac 并申请连接，或扫码快速配对。微信小程序暂不支持 Mac。' : 'Android 客户端或微信小程序发现电脑后可申请连接，也可扫码快速配对。');
      clearInterval(timer); timer = setInterval(pending, 1500); pending();
    }
    updateState({ state: options.getState() }, context.getConfiguration());
  }
  root.PulsePairingUI = { init, updateState, request, onRequest, pending, back };
})(window);
