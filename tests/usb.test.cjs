'use strict';
// 真实 C# 服务与浏览器；ADB 响应使用明确夹具，不替代物理数据线。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { spawn } = require('node:child_process');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve('.tools/browsers');
const { chromium } = require('playwright');
const { parsePairing } = require('../miniprogram/lib/protocol');
const dll = ['tests/bin/Release/net8.0-windows/win-x64/SelfTests.dll', 'tests/bin/Release/net8.0-windows/SelfTests.dll']
  .map(file => path.resolve(file)).filter(file => fs.existsSync(file)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
let passed = 0;
async function check(name, action) { await action(); passed++; console.log('通过：' + name); }
async function main() {
  if (!dll) throw new Error('请先构建 C# 自测');
  const child = spawn(path.resolve('.tools/dotnet/dotnet.exe'), [dll, '--usb-fixture'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let browser, info, waiter, buffer = '';
  const ready = new Promise((resolve, reject) => {
    child.once('error', reject); child.once('exit', code => { if (!info) reject(new Error('USB 验证服务提前退出：' + code)); });
    child.stdout.on('data', bytes => {
      buffer += bytes; let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        try { const value = JSON.parse(line); if (value.fixture) { info = value; resolve(value); } else if (value.control && waiter) { waiter(); waiter = null; } } catch (_) {}
      }
    });
  });
  const timed = (promise, message) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), 15000);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
  const control = value => timed(new Promise(resolve => { waiter = resolve; child.stdin.write(JSON.stringify(value) + '\n'); }), 'USB 接口控制超时');
  try {
    await timed(ready, 'USB 验证服务启动超时');
    const base = 'http://127.0.0.1:' + info.localPort;
    const auth = { Authorization: 'Bearer ' + info.token };
    await check('USB 直连建立前不提供二维码，启动后声明独立协议', async () => {
      assert.equal((await fetch(base + '/api/local-config?transport=usb')).status, 409);
      const enabled = await fetch(base + '/api/usb/enable', { method: 'POST', headers: Object.assign({}, auth, { 'X-GlanceRelay': 'usb' }) });
      assert.equal(enabled.status, 200);
      const usb = await (await fetch(base + '/api/local-config?transport=usb')).json();
      const ordinary = await (await fetch(base + '/api/local-config')).json();
      assert.equal(usb.pairing.mode, 'usb'); assert.equal(usb.pairing.usbProtocol, 1);
      assert.notEqual(ordinary.pairing.mode, 'usb'); assert.equal(usb.usb.connected, true);
      const decoded = JSON.parse(Buffer.from(usb.pairingText.slice(22), 'base64url')); assert.equal(decoded.mode, 'usb');
      assert.equal(decoded.serverId, usb.pairing.serverId);
      assert.throws(() => parsePairing(usb.pairingText), /小程序不支持 USB 直连/);
    });
    await check('USB 二维码生成 PNG，拔线后状态变为未连接', async () => {
      const response = await fetch(base + '/api/qr?transport=usb'); assert.equal(response.status, 200);
      const png = Buffer.from(await response.arrayBuffer()); assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      await control({ usbConnected: false });
      for (let attempt = 0; attempt < 30; attempt++) {
        if (!(await (await fetch(base + '/api/local-config')).json()).usb.connected) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal((await fetch(base + '/api/qr?transport=usb')).status, 409);
      assert.equal((await fetch(base + '/api/local-config?transport=usb')).status, 409);
      assert.equal((await (await fetch(base + '/api/local-config')).json()).usb.connected, false);
      await control({ usbConnected: true });
      assert.equal((await fetch(base + '/api/usb/enable', { method: 'POST', headers: Object.assign({}, auth, { 'X-GlanceRelay': 'usb' }) })).status, 200);
    });
    await check('USB 直连需要本机认证和额外请求标记', async () => {
      assert.equal((await fetch(base + '/api/usb/enable', { method: 'POST' })).status, 401);
      assert.equal((await fetch(base + '/api/usb/enable', { method: 'POST', headers: auth })).status, 404);
      // ADB 命令由夹具执行，检查不操作宿主机 USB。
    });
    await check('远程客户端即使已配对也不能读取 USB 二维码或配置', async () => {
      for (const endpoint of ['/api/local-config?transport=usb', '/api/qr?transport=usb']) {
        const status = await new Promise((resolve, reject) => {
          const request = https.get('https://127.0.0.1:' + info.lanPort + endpoint, { headers: auth, rejectUnauthorized: false }, response => { response.resume(); resolve(response.statusCode); });
          request.on('error', reject);
        });
        assert.equal(status, 404);
      }
    });
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    await page.goto(base + '/#connect'); await page.waitForFunction(() => window.Pulse && window.PulsePairingUI);
    await check('电脑端 USB 按钮准备二维码，复制内容与 USB 模式一致', async () => {
      await page.getByRole('button', { name: 'USB 数据线直连', exact: true }).click();
      await page.waitForFunction(() => document.getElementById('usb-pairing').getAttribute('aria-pressed') === 'true');
      assert.match(await page.locator('#qr-image').getAttribute('src'), /transport=usb/);
      await page.locator('#copy-pairing').click();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      const parsed = JSON.parse(Buffer.from(copied.slice(22), 'base64url')); assert.equal(parsed.mode, 'usb'); assert.equal(parsed.usbProtocol, 1);
      await page.screenshot({ path: 'artifacts/usb-desktop-candidate.png' });
    });
    await check('返回普通配对后恢复二维码和复制内容', async () => {
      await page.getByRole('button', { name: '普通配对二维码', exact: true }).click();
      await page.waitForFunction(() => document.getElementById('usb-pairing').getAttribute('aria-pressed') === 'false');
      assert.equal(await page.locator('#qr-image').getAttribute('src'), '/api/qr');
      await page.locator('#copy-pairing').click();
      assert.notEqual(parsePairing(await page.evaluate(() => navigator.clipboard.readText())).mode, 'usb');
    });
    await check('没有 USB 手机时提示连接数据线并保留普通二维码', async () => {
      await control({ usbConnected: false }); await page.getByRole('button', { name: 'USB 数据线直连', exact: true }).click();
      await page.waitForFunction(() => document.getElementById('settings-message').textContent.includes('数据线'));
      assert.equal(await page.locator('#qr-image').getAttribute('src'), '/api/qr');
      assert.equal(await page.locator('#usb-pairing').isEnabled(), true);
    });
    fs.writeFileSync('artifacts/usb-verification.json', JSON.stringify({ passed, scope: '真实 C# 配对服务、真实浏览器与客户端解析；ADB 命令响应为夹具', physicalUsbVerified: false }, null, 2));
    console.log('USB 配对与接口验证完成：' + passed + ' 项。');
  } finally {
    if (browser) await browser.close(); child.stdin.end();
    await new Promise(resolve => { if (child.exitCode !== null) return resolve(); const timer = setTimeout(() => { child.kill(); resolve(); }, 5000); child.once('exit', () => { clearTimeout(timer); resolve(); }); });
  }
}
main().catch(error => { console.error('USB 验证失败：' + error.message); process.exitCode = 1; });
