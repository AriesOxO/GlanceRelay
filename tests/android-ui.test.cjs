'use strict';
// Exercises the shared Android UI with a bridge substitute, without simulating hardware.
process.env.PLAYWRIGHT_BROWSERS_PATH = require('node:path').resolve('.tools/browsers');
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
let browser, passed = 0;
function check(name, result) { if (!result) throw new Error(name); passed++; console.log('通过：' + name); }
(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.GLANCERELAY_CHROMIUM ? { executablePath: process.env.GLANCERELAY_CHROMIUM } : {}) });
  const page = await browser.newPage({ viewport: { width: 1000, height: 540 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://android.test/**', route => {
    const filename = path.basename(new URL(route.request().url()).pathname) || 'index.html';
    const file = path.join(root, 'web', filename);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(file);
    if (filename === 'index.html') body = body.toString().replace('<head>', `<head><script>
      window.saved = []; window.scanRequests = 0; window.discoveryRequests = 0;
      window.Android = {
        getConfiguration: () => 'null', getBrightness: () => .45,
        clientInfo: () => JSON.stringify({ platform: 'Android', native: true, appVersion: '${require('../package.json').version}' }),
        connectionName: () => '', scanQr: () => window.scanRequests++,
        discoverBluetooth: () => window.discoveryRequests++,
        saveConfiguration: value => window.saved.push(JSON.parse(value))
      };
    </script>`);
    return route.fulfill({ contentType: ({ html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' })[path.extname(filename).slice(1)] || 'application/octet-stream', body });
  });
  await page.goto('http://android.test/index.html');
  await page.waitForFunction(() => !!window.Pulse);
  await page.locator('#welcome-pair').click();
  await page.locator('#scan-button').click();
  check('扫码按钮调用原生相机', await page.evaluate(() => scanRequests === 1));
  await page.locator('#bluetooth-discover-button').click();
  check('附近蓝牙扫描启动并禁用重复点击', await page.evaluate(() => discoveryRequests === 1 && document.getElementById('bluetooth-discover-button').disabled));
  await page.evaluate(() => Pulse.onBluetoothDiscovery({ scanning: false, message: '扫描完成', devices: [{ name: '测试 Mac', address: '12:34:56:78:9A:BC', server: true }, { name: '测试耳机', address: '98:76:54:32:10:AB', server: false }] }));
  check('附近列表隐藏非屏脉蓝牙设备', await page.locator('#bluetooth-devices button').count() === 1 && !(await page.locator('#bluetooth-devices').textContent()).includes('测试耳机'));
  check('扫描完成后可再次扫描', !(await page.locator('#bluetooth-discover-button').isDisabled()));
  await page.locator('#bluetooth-devices button').click();
  check('未配对时提示二维码认证并保留蓝牙选择', await page.evaluate(() => saved.length === 0 && document.getElementById('toast').textContent.includes('二维码') && document.getElementById('bluetooth-input').value === '12:34:56:78:9A:BC'));
  await page.evaluate(() => Pulse.onConfiguration({ serverId: 'test-server', name: '旧编号', host: '192.0.2.1', port: 47631, mode: 'auto' }));
  await page.locator('#bluetooth-devices button').click();
  check('已配对电脑点击后保存手动蓝牙模式', await page.evaluate(() => saved.length === 1 && saved[0].mode === 'bluetooth' && saved[0].bluetoothAddress === '12:34:56:78:9A:BC' && saved[0].serverId === 'test-server'));
  await page.evaluate(() => Pulse.onState({ state: 'connected', transport: 'bluetooth', message: '蓝牙已连接 · 加密传输' }));
  check('连接成功有明确反馈', (await page.locator('#settings-message').textContent()).includes('已连接'));
  await page.evaluate(() => Pulse.onState({ state: 'error', transport: 'bluetooth', message: '蓝牙认证失败，请重新配对' }));
  check('连接失败显示原因', (await page.locator('#settings-message').textContent()).includes('蓝牙认证失败'));
  await page.locator('[data-tab=about]').click();
  await page.evaluate(() => Pulse.onSample({ type: 'snapshot', protocol: 1, serverId: 'test-server', sequence: 1, timestamp: 1000, name: '测试 Mac 电脑', cpu: { usage: 20 }, platform: { os: 'macos' } }));
  check('打开的关于页与连接页更新电脑名称', await page.evaluate(() => document.getElementById('device-info').textContent.includes('测试 Mac 电脑') && document.getElementById('mobile-status').textContent.includes('测试 Mac 电脑')));
  check('关于页显示实际统一应用版本', (await page.locator('#edition').textContent()).includes(require('../package.json').version));
  await page.locator('[data-tab=connection]').click();
  await page.evaluate(() => Pulse.onBluetoothDiscovery({ scanning: false, message: '附近设备权限未允许', devices: [] }));
  check('扫描失败显示原因并可重试', (await page.locator('#bluetooth-devices').textContent()).includes('权限未允许') && !(await page.locator('#bluetooth-discover-button').isDisabled()));
  check('Android 页面无运行异常', errors.length === 0);
  console.log('Android UI 交互验证完成：' + passed + ' 项。');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { if (browser) await browser.close(); });
