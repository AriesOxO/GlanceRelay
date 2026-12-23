'use strict';
// 运行当前共享页面；网络和 Android 桥接使用明确的验收夹具，不代表原生系统验收。
process.env.PLAYWRIGHT_BROWSERS_PATH = require('node:path').resolve('.tools/browsers');
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const phase = process.argv.includes('--after') ? 'after' : 'before';
const output = path.join(root, 'artifacts/experience-audit', phase);
fs.mkdirSync(output, { recursive: true });
const results = [];
const pairing = { protocol: 1, serverId: 'experience-fixture', name: '体验检查电脑', host: '192.0.2.10', port: 47631,
  token: Buffer.alloc(32, 7).toString('base64'), certificate: '0'.repeat(64), bluetoothAddress: '12:34:56:78:9A:BC', mode: 'auto', version: require('../package.json').version };
const fixtureDll = ['tests/bin/Release/net8.0-windows/win-x64/SelfTests.dll', 'tests/bin/Release/net8.0-windows/SelfTests.dll'].find(file => fs.existsSync(path.join(root, file)));
if (!fixtureDll) throw new Error('请先构建 tests/SelfTests.csproj');
const qr = Buffer.from(execFileSync(path.join(root, '.tools/dotnet/dotnet.exe'), [path.join(root, fixtureDll), '--experience-qr'], { input: JSON.stringify(pairing), encoding: 'utf8', windowsHide: true }).trim(), 'base64');
function sample(os, sequence) {
  return { type: 'snapshot', protocol: 1, serverId: pairing.serverId, name: pairing.name, sequence, timestamp: Date.now(), uptime: 3720,
    platform: { os, arch: os === 'macos' ? 'arm64' : 'x64' }, cpu: { name: os === 'macos' ? 'Apple M4' : 'AMD Ryzen 7 9700X', usage: 0, temperature: null, clock: 3200, power: 32 },
    gpu: null, memory: { usage: 40, used: 12.8, total: 32 }, network: { download: 102400, upload: 0 },
    disks: Array.from({ length: 10 }, (_, i) => ({ name: '磁盘 ' + (i + 1), used: 20 + i, total: 100 })),
    processes: Array.from({ length: 5 }, (_, i) => ({ name: '用于检查长名称的真实界面格式-' + i + '.exe', cpu: 0, memory: 128 })), notices: [], fans: [] };
}
async function serve(surface) {
  const os = surface === 'macos' ? 'macos' : 'windows';
  const config = Object.assign({}, pairing, { os });
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/api/local-config') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ pairing: config, pairingText: JSON.stringify(config) })); }
    if (pathname === '/api/browser/pair') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(config)); }
    if (pathname === '/api/browser/update') return res.end('{}');
    if (pathname === '/api/stream') {
      res.setHeader('Content-Type', 'application/x-ndjson'); let sequence = 0;
      const push = () => res.write(JSON.stringify(sample(os, ++sequence)) + '\n'); push();
      const timer = setInterval(push, 1000); req.on('close', () => clearInterval(timer)); return;
    }
    if (pathname === '/api/qr') {
      res.setHeader('Content-Type', 'image/png'); return res.end(qr);
    }
    const filename = path.basename(pathname) || 'index.html'; const file = path.join(root, 'web', filename);
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
    let body = fs.readFileSync(file);
    if (filename === 'index.html' && surface === 'android') body = body.toString().replace('<head>', `<head><script>
      window.auditConfig = null; window.auditCalls = {};
      const record = name => window.auditCalls[name] = (window.auditCalls[name] || 0) + 1;
      window.Android = { getConfiguration: () => JSON.stringify(window.auditConfig), getBrightness: () => .5,
        clientInfo: () => JSON.stringify({platform:'Android',native:true,appVersion:'${pairing.version}'}), connectionName: () => '',
        scanQr: () => record('scan'), discover: () => record('discover'), discoverBluetooth: () => record('bluetooth'), requestWifiName: () => record('wifiName'),
        reconnect: () => record('reconnect'), disconnect: () => { record('disconnect'); Pulse.onState({state:'offline',message:'已断开连接'}); },
        saveConfiguration: value => { record('save'); window.auditConfig=JSON.parse(value); Pulse.onConfiguration(auditConfig); },
        fullscreen: () => record('fullscreen'), openPermissions: () => record('permissions'), brightness: () => {},
        openRepository: () => {}, queryRelease: () => setTimeout(() => window.onRelease && onRelease('{}'),0), offerUpdate: () => {} };
    </script>`);
    res.setHeader('Content-Type', ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[path.extname(filename)] || 'application/octet-stream');
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: 'http://127.0.0.1:' + server.address().port + '/index.html' };
}
async function capture(page, surface, step) {
  const file = surface + '-' + step + '.png'; await page.screenshot({ path: path.join(output, file), fullPage: true });
  const state = await page.evaluate(() => {
    const visible = element => !!element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
    const buttons = [...document.querySelectorAll('button')].filter(visible).map(element => {
      const box = element.getBoundingClientRect(); return { id: element.id, label: element.textContent.trim(), width: Math.round(box.width), height: Math.round(box.height), disabled: element.disabled };
    });
    const panel = document.querySelector('.settings-panel'); const content = document.querySelector('.settings-body');
    return { buttons, settingsVisible: visible(panel), horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      contentOverflow: visible(panel) && content.scrollWidth > content.clientWidth + 1, connectionText: document.getElementById('settings-message').textContent,
      keyboardFocus: document.activeElement.id || document.activeElement.className };
  });
  results.push({ surface, step, screenshot: file, ...state });
  console.log('已捕获：' + surface + ' / ' + step);
}
async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const surface of ['windows', 'macos', 'android']) {
      const fixture = await serve(surface);
      const page = await browser.newPage({ viewport: surface === 'android' ? { width: 844, height: 390 } : { width: 1280, height: 800 } });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto(fixture.url); await page.waitForFunction(() => !!window.Pulse);
        if (surface === 'android') {
          await capture(page, surface, '01-first-use'); await page.locator('#welcome-pair').click();
          await capture(page, surface, '02-first-connection');
          await page.evaluate(config => { window.auditConfig = config; Pulse.onConfiguration(config); Pulse.onState({ state: 'connected', transport: 'wifi', message: 'Wi-Fi 已连接 · 加密传输' }); }, pairing);
          await page.evaluate(value => Pulse.onSample(value), sample('windows', 1)); await page.locator('#close-settings').click();
        } else await page.waitForFunction(() => document.getElementById('freshness').textContent.includes('实时'));
        await capture(page, surface, '03-dashboard'); await page.locator('#pair-button').click();
        await capture(page, surface, '04-connection');
        if (surface === 'android') {
          await page.evaluate(() => Pulse.onState({ state: 'error', message: '蓝牙认证失败，请重新配对', transport: 'bluetooth' }));
          await capture(page, surface, '05-error-recovery');
          await page.evaluate(() => Pulse.onState({ state: 'connected', message: 'Wi-Fi 已连接', transport: 'wifi' }));
        }
        for (const tab of ['cards', 'appearance', 'protection', 'about']) {
          await page.locator('[data-tab=' + tab + ']').click(); await capture(page, surface, '06-' + tab);
        }
        await page.locator('[data-tab=appearance]').click();
        await page.evaluate(() => { const theme = document.getElementById('theme-input'); theme.value = 'light'; theme.dispatchEvent(new Event('change')); });
        await capture(page, surface, '07-light-theme');
        await page.locator('[data-tab=connection]').click();
        await page.setViewportSize({ width: 568, height: 320 }); await capture(page, surface, '08-small-settings');
        if (phase === 'after') {
          if (results.filter(result => result.surface === surface).some(result => result.horizontalOverflow || result.contentOverflow)) throw new Error(surface + ' 设置存在横向溢出');
          if (surface === 'macos' && !/微信小程序.*发现这台 Mac.*扫码/.test(await page.locator('#pairing-instructions').textContent())) throw new Error('Mac 配对页缺少微信发现与扫码说明');
          if (surface !== 'android' && (await page.locator('#disconnect-button').isVisible() || await page.locator('#reconnect-button').isVisible())) throw new Error('电脑配对页出现手机连接控制按钮');
        }
        if (errors.length) throw new Error(surface + ' 页面异常：' + errors.join('；'));
      } finally { await page.close(); await new Promise(resolve => fixture.server.close(resolve)); }
    }
  } finally { await browser.close(); }
  fs.writeFileSync(path.join(output, 'observations.json'), JSON.stringify({ phase, scope: '当前共享页面与测试数据；Windows/macOS 网络和 Android 桥接为夹具', results }, null, 2));
  console.log('体验检查完成：' + results.length + ' 个界面状态。');
}
main().catch(error => { console.error('体验检查失败：' + error.message); process.exitCode = 1; });
