'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(file, 'utf8');
const candidate = 'artifacts/miniprogram-candidate';
const version = require('../package.json').version;
for (const file of ['package.json', 'package-lock.json']) {
  assert.equal(JSON.parse(read(candidate + '/' + file)).version, version);
}
for (const file of ['lib/core.js', 'lib/game.js', 'lib/protection.js', 'lib/connection.js',
  'lib/protocol.js', 'lib/dashboard.js', 'pages/dashboard/index.js', 'pages/dashboard/index.wxml', 'pages/dashboard/index.wxss']) {
  assert.equal(read(candidate + '/miniprogram/' + file), read('miniprogram/' + file), file);
}
const mini = name => require('../' + candidate + '/miniprogram/lib/' + name);
assert.equal(mini('version'), version);
const dashboard = mini('dashboard');
const protection = require('../web/protection');
const html = read('web/index.html');
const wxml = read('miniprogram/pages/dashboard/index.wxml');
const defaults = dashboard.settings();
assert.ok(defaults.keepScreenOn && defaults.protection);
for (const kind of ['dim', 'rest']) {
  const key = kind + 'Minutes';
  const select = html.split('id="' + kind + '-time-input">')[1].split('</select>')[0];
  const options = Array.from(select.matchAll(/value="(\d+)"/g), match => Number(match[1]));
  assert.deepEqual(mini('protection')[kind + 'Options'], options);
  assert.ok(wxml.includes('data-key="' + key + '"'));
  assert.equal(defaults[key], 0);
  for (const value of options) {
    const screen = dashboard.settings({ [key]: value, protection: false });
    assert.equal(screen[key], value);
    for (const elapsed of [0, value * 60000 - 1, value * 60000, 86400000]) {
      const config = { ...screen, enabled: screen.protection };
      const actual = mini('protection').state(config, elapsed, 0);
      assert.deepEqual(actual, protection.state(config, elapsed, 0));
      assert.equal(actual[kind], value > 0 && elapsed >= value * 60000);
    }
  }
}
console.log('通过：候选版本 ' + version + '、默认常亮、独立护屏计时和全部时长选项');

// 运行实际网页适配器，并限定只能写入现有页面上的元素。
const elements = new Map();
for (const [, id] of html.matchAll(/id="game-([^"]+)"/g)) {
  elements.set('game-' + id, { style: {}, classList: { toggle() {} }, clientWidth: 0 });
}
const window = { PulseCore: require('../web/core') };
const document = { getElementById: id => elements.get(id) };
vm.runInNewContext(read('web/game.js'), { window, document });
const game = mini('game')(mini('core'));
for (const os of ['windows', 'macos']) {
  for (const state of ['disabled', 'waiting', 'live', 'paused', 'error']) {
    const sample = { serverId: os, platform: { os }, sequence: 1, timestamp: 31000,
      cpu: { usage: 0 }, details: { cpuNeedsAdmin: true, game: { state, name: '前台画面',
        source: os === 'macos' ? 'metal' : 'dxgi', fps: 72, averageFps: 65, lowFps: 39,
        frameMs: 14, skippedFrames: 2, peaks: [12, 36, 13] } } };
    window.PulseGame.ingest(sample);
    window.PulseGame.render();
    game.ingest(sample);
    const fields = game.view();
    for (const key of ['fps', 'average', 'low', 'frame', 'network', 'cpu-help', 'cpu-usage', 'name']) {
      assert.equal(fields[key], elements.get('game-' + key).textContent, key);
    }
    assert.equal(fields.missingCpu, os === 'windows');
    assert.equal(fields.fps, state === 'live' ? '72' : '—');
    if (state === 'live') {
      assert.equal(fields.low, os === 'windows' ? '39' : '2');
      assert.match(game.peakInfo().title, /36\.0 ms/);
    } else assert.equal(game.peakInfo(), undefined);
  }
}
assert.match(read('android/src/cn/pulsedesk/monitor/ConnectionManager.java'), /stream\?game=1/);
assert.match(read('web/app.js'), /stream\?game=1/);
for (const action of ['toggleGame', 'cpuHelp', 'showPeak', 'previewRest']) assert.ok(wxml.includes('bindtap="' + action + '"'));
console.log('通过：网页与候选包的游戏状态、帧率、峰值、CPU 权限及平台差异');
