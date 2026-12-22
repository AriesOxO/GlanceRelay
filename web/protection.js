(function (root, factory) {
  const api = factory(); if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PulseProtection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function state(settings, now, lastInput) {
    if (!settings.enabled) return { dim: false, rest: false, x: 0, y: 0 };
    const elapsed = Math.max(0, now - lastInput), minute = Math.floor(now / 60000);
    return { dim: elapsed >= settings.dimMinutes * 60000, rest: elapsed >= settings.restMinutes * 60000, x: minute % 9 - 4, y: Math.floor(minute / 9) % 9 - 4 };
  }
  let settings, lastInput, onWake, preview = false, initialized = false;
  function load() {
    let value = {}; try { value = JSON.parse(localStorage.getItem('pulse-protection') || '{}') || {}; } catch (_) {}
    let legacy = true; try { legacy = localStorage.getItem('pulse-burn-in') !== 'false'; } catch (_) {}
    return { enabled: typeof value.enabled === 'boolean' ? value.enabled : legacy, dimMinutes: [1, 5, 10, 15].includes(value.dimMinutes) ? value.dimMinutes : 5, restMinutes: [5, 10, 15, 30].includes(value.restMinutes) ? value.restMinutes : 15 };
  }
  function init(refreshDashboard) {
    if (initialized) return; initialized = true; settings = load(); lastInput = Date.now();
    onWake = refreshDashboard;
    const byId = id => document.getElementById(id);
    byId('protection-input').checked = settings.enabled; byId('dim-time-input').value = settings.dimMinutes; byId('rest-time-input').value = settings.restMinutes;
    const save = () => { settings = { enabled: byId('protection-input').checked, dimMinutes: Number(byId('dim-time-input').value), restMinutes: Number(byId('rest-time-input').value) }; try { localStorage.setItem('pulse-protection', JSON.stringify(settings)); } catch (_) {} lastInput = Date.now(); preview = false; tick(); };
    ['protection-input', 'dim-time-input', 'rest-time-input'].forEach(id => byId(id).addEventListener('change', save));
    byId('preview-protection').addEventListener('click', () => { preview = true; tick(); });
    const restore = event => { if (event) { event.preventDefault(); event.stopPropagation(); } preview = false; lastInput = Date.now(); tick(); };
    byId('screen-rest').addEventListener('pointerdown', restore);
    byId('screen-rest').addEventListener('touchstart', restore, { passive: false });
    byId('screen-rest').addEventListener('click', restore);
    const activity = event => { if (event.target.closest && event.target.closest('#preview-protection,#screen-rest')) return; lastInput = Date.now(); preview = false; tick(); };
    document.addEventListener('pointerdown', activity, { passive: true }); document.addEventListener('touchstart', activity, { passive: true }); document.addEventListener('keydown', activity);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resume(); });
    setInterval(tick, 1000); tick();
  }
  function tick() {
    if (!initialized) return; const result = state(settings, Date.now(), lastInput);
    const resting = preview || result.rest, shell = document.querySelector('.shell');
    shell.style.transform = 'translate(' + result.x + 'px,' + result.y + 'px)'; document.body.classList.toggle('oled-protection', settings.enabled); document.body.classList.toggle('screen-dimmed', result.dim || resting);
    const overlay = document.getElementById('screen-rest');
    const waking = !resting && !overlay.classList.contains('hidden');
    overlay.classList.toggle('hidden', !resting); overlay.setAttribute('aria-hidden', String(!resting));
    if (waking && onWake) onWake();
    if (resting) { const clock = document.getElementById('rest-clock'), date = new Date(); clock.textContent = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0'); clock.style.transform = 'translate(' + result.x * 6 + 'px,' + result.y * 6 + 'px)'; }
    if (typeof window.Android !== 'undefined' && window.Android.temporaryBrightness) { const normal = Number(document.getElementById('brightness-input').value || .45); window.Android.temporaryBrightness(resting ? .05 : result.dim ? Math.min(.15, normal) : normal); }
  }
  function dismiss() { if (!preview && !document.getElementById('screen-rest').classList.contains('hidden')) { lastInput = Date.now(); tick(); return true; } if (preview) { preview = false; lastInput = Date.now(); tick(); return true; } return false; }
  function resume() { if (!initialized) return; lastInput = Date.now(); preview = false; tick(); }
  return { state, init, tick, dismiss, resume, getSettings: () => settings };
});
