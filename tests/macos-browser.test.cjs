'use strict';
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const app = process.env.GLANCERELAY_TEST_APP || path.join(root, 'artifacts', 'macos-' + arch, 'GlanceRelay.app');
const executable = path.join(app, 'Contents', 'Resources', 'server', 'GlanceRelay.Server');
const metrics = path.join(app, 'Contents', 'MacOS', 'GlanceRelay.Metrics');
let server, browser, passed = 0;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(name, condition) { if (!condition) throw new Error(name); passed++; console.log('通过：' + name); }
(async () => {
  if (!fs.existsSync(executable)) throw new Error('请先运行 ./scripts/Build-Mac.sh');
  try { await fetch('http://127.0.0.1:47630/api/health'); throw new Error('请先退出正在运行的服务端'); }
  catch (error) { if (error.message === '请先退出正在运行的服务端') throw error; }
  const directory = fs.mkdtempSync(path.join(root, 'artifacts', 'macos-browser-'));
  const log = fs.openSync(path.join(directory, 'server.log'), 'w');
  server = spawn(executable, [], { env: { ...process.env, GLANCERELAY_STATE_DIR: path.join(directory, 'state'), GLANCERELAY_METRICS: metrics }, stdio: ['ignore', log, log] });
  fs.closeSync(log);
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error('Mac 服务端启动失败');
    try { ready = (await fetch('http://127.0.0.1:47630/api/health')).ok; } catch (_) {}
    if (ready) break;
    await delay(100);
  }
  if (!ready) throw new Error('Mac 服务端启动超时');
  browser = await chromium.launch({ headless: true, ...(process.env.GLANCERELAY_CHROMIUM ? { executablePath: process.env.GLANCERELAY_CHROMIUM } : {}) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:47630/');
  await page.waitForFunction(() => document.getElementById('cpu-usage').textContent !== '—', { timeout: 20000 });
  check('Mac 仪表盘显示真实 CPU 数据', (await page.locator('#cpu-usage').textContent()) !== '—');
  check('Mac 仪表盘显示系统电脑名称', (await page.locator('#computer-name').textContent()) === execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8' }).trim());
  const state = await page.evaluate(async () => {
    const response = await fetch('/api/local-config');
    const config = await response.json();
    await fetch('/api/browser/pair', { method: 'POST', headers: { Authorization: 'Bearer ' + config.pairing.token } });
    return (await fetch('/api/snapshot')).json();
  });
  check('CPU 温度按真实采集值显示', state.cpu.temperature === null
    ? (await page.locator('#cpu-temperature').textContent()).includes('—')
    : !(await page.locator('#cpu-temperature').textContent()).includes('—'));
  check('Mac 配对二维码加载成功', await page.locator('#qr-image').evaluate(image => image.naturalWidth > 0));
  check('页面无横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.locator('#guide-close').click();
  await page.locator('[data-card=cpu]').click({ position: { x: 30, y: 35 } });
  await page.waitForTimeout(350);
  check('Mac CPU 卡片可翻转', await page.locator('[data-card=cpu]').evaluate(card => card.classList.contains('flipped')));
  check('处理器厂商与 Mac 平台正确显示', /macos/.test(await page.locator('#cpu-details').textContent()));
  await page.locator('[data-card=cpu] .card-return').click();
  await page.locator('#settings-button').click();
  await page.locator('[data-tab=about]').click();
  const edition = await page.locator('#edition').textContent();
  check('关于页显示 macOS 服务端与正确版本', edition.includes('macOS 服务端') && edition.includes('v' + JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version));
  check('Mac 关于页提供检查更新入口', await page.locator('#check-release').isVisible());
  const requests = page.waitForResponse(response => response.url().endsWith('/api/browser/update'));
  await page.locator('#check-release').click();
  check('Mac 网页更新请求由本机服务接收', (await requests).status() === 200);
  await page.waitForFunction(() => document.getElementById('release-state').textContent.includes('Mac 菜单栏的更新提示'));
  check('Mac 更新请求传递到菜单栏', fs.existsSync(path.join(directory, 'state/update-request')));
  await page.locator('[data-tab=appearance]').click();
  await page.locator('#theme-input').selectOption('light');
  check('Mac 面板可切换主题', await page.evaluate(() => document.documentElement.classList.contains('light')));
  await page.locator('#close-settings').click();
  await page.locator('#pair-button').click();
  check('Mac 本机配对入口可打开', await page.locator('#desktop-pairing').isVisible());
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForFunction(() => document.getElementById('cpu-usage').textContent !== '—', { timeout: 20000 });
  check('刷新后主题与平台信息保留', await page.evaluate(() => document.documentElement.classList.contains('light') && document.getElementById('edition').textContent.includes('macOS')));
  check('浏览器存储不含配对密钥', await page.evaluate(() => !String(localStorage.getItem('pulse-browser-config')).includes('token')));
  check('Mac 页面无运行异常', errors.length === 0);
  await page.screenshot({ path: path.join(directory, 'dashboard.png'), fullPage: false });
  fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify({ architecture: arch, passed }, null, 2) + '\n');
  console.log('Mac 浏览器验证完成：' + passed + ' 项；报告：' + path.relative(root, directory));
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  if (server && server.exitCode === null) {
    const done = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGTERM');
    const timeout = setTimeout(() => { if (server.exitCode === null) server.kill('SIGKILL'); }, 10000);
    await done; clearTimeout(timeout);
  }
});
