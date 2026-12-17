'use strict';
process.env.PLAYWRIGHT_BROWSERS_PATH = require('node:path').resolve('.tools/browsers');
const { chromium } = require('playwright');
const fs = require('node:fs');
let passed = 0;
function assert(value, name) { if (!value) throw new Error(name); passed++; console.log('通过：' + name); }
(async () => {
  const base = process.env.PULSEDESK_BASE || 'http://127.0.0.1:47630';
  const setup = await (await fetch(base + '/api/local-config')).json();
  const results = [];
  for (const [name, engine, viewport, agent] of [
    ['桌面 Chromium', chromium, { width: 1280, height: 720 }, null],
  ]) {
    const browser = await engine.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport, ignoreHTTPSErrors: true, userAgent: agent || undefined });
      const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
      assert(setup.pairingText.startsWith('pulsedesk://pair?data=') && !setup.browserPairingText, '仅提供安卓配对信息');
      await page.goto(base + '/#connect');
      await page.waitForFunction(() => document.querySelector('#qr-image').naturalWidth > 0);
      assert(await page.locator('#desktop-pairing').isVisible(), '托盘配对入口直接显示二维码');
      await page.keyboard.press('Escape');
      await page.goto(base + '/#about');
      await page.reload();
      await page.locator('#tab-about').waitFor({timeout:5000});
      assert(!await page.locator('#check-release').isVisible(), '关于入口保留设备信息，更新由托盘管理');
      await page.keyboard.press('Escape');
      const remote = 'https://127.0.0.1:47631';
      for (const path of ['/', '/app.js', '/api/browser/session']) {
        const response = await context.request.get(remote + path);
        assert(response.status() === 404, '局域网不提供网页 ' + path);
      }
      const health = await context.request.get(remote + '/api/health');
      assert(health.ok(), '安卓发现接口可用');
      await page.waitForFunction(() => document.getElementById('freshness').textContent.includes('实时') && document.getElementById('cpu-usage').textContent !== '—', { timeout: 20000 });
      assert(await page.locator('#cpu-usage').textContent() !== '—', name + '读取真实 CPU 数据');
      if (!process.env.PULSEDESK_BASE) assert(await page.locator('#cpu-temperature').textContent() !== '— °C', name + '读取真实温度');
      const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, elements: [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map(e => ({ tag: e.tagName, id: e.id, class: e.className, right: e.getBoundingClientRect().right })) }));
      if (overflow.scroll > overflow.width + 1) console.log('布局诊断：' + JSON.stringify(overflow));
      assert(overflow.scroll <= overflow.width + 1, name + '无横向溢出');
      await page.locator('#pair-button').click();
      const local = name.startsWith('桌面');
      assert(await page.locator('#desktop-pairing').isVisible() === local && !await page.locator('#bluetooth-input').isVisible(), name + '配对页仅展示平台可用操作');
      await page.keyboard.press('Escape');
      assert(await page.locator('#settings').isHidden(), name + '键盘关闭设置');
      await page.locator('[data-card=cpu]').click({ position: { x: 30, y: 35 } });
      await page.waitForTimeout(350); assert(await page.locator('[data-card=cpu]').evaluate(e => e.classList.contains('flipped')), name + '卡片翻转');
      assert((await page.locator('#cpu-details').textContent()).includes('英特尔'), name + '详情自动识别处理器');
      await page.locator('[data-card=cpu] .card-return').click();
      await page.locator('#settings-button').click(); assert(await page.locator('#tab-appearance').isVisible(), name + '设置按钮打开主题页');
      await page.locator('#theme-input').selectOption('light'); assert(await page.evaluate(() => document.documentElement.classList.contains('light')), name + '浅色主题');
      await page.locator('#theme-input').selectOption('oled'); assert(await page.evaluate(() => document.documentElement.classList.contains('oled')), name + '纯黑主题');
      await page.locator('[data-tab=cards]').click(); assert(await page.locator('#card-settings-list .card-setting-row').count() === 6, name + '全部卡片设置可见');
      await page.locator('.card-setting-row[data-type=gpu] input[type=checkbox]').uncheck(); assert(!await page.locator('[data-card=gpu]').isVisible(), name + '隐藏指定卡片');
      const filled = () => page.evaluate(() => {
        const board = document.querySelector('#dashboard').getBoundingClientRect();
        const cards = [...document.querySelectorAll('.card:not(.card-hidden)')];
        return Math.abs(cards[cards.length - 1].getBoundingClientRect().right - board.right) < 2;
      });
      assert(await filled(), name + '五卡布局末行填满');
      const memory = page.locator('.card-setting-row[data-type=memory] input[type=checkbox]');
      await memory.uncheck();
      assert(await filled(), name + '四卡布局末行填满');
      await memory.check();
      await page.locator('.card-setting-row[data-type=gpu] input[type=checkbox]').check();
      await page.locator('.card-setting-row[data-type=cpu] .card-font-input').fill('1.3'); await page.locator('.card-setting-row[data-type=cpu] .card-font-input').dispatchEvent('input');
      assert(await page.locator('[data-card=cpu]').evaluate(e => e.style.getPropertyValue('--card-font') === '1.3'), name + '独立字体大小');
      await page.locator('.card-setting-row[data-type=cpu] select').selectOption('gpu'); assert(await page.locator('[data-card=gpu]').evaluate(e => e.style.order === '0'), name + '位置切换');
      await page.locator('#reset-cards').click(); await page.locator('[data-tab=protection]').click();
      await page.locator('#preview-protection').click(); assert(await page.locator('#screen-rest').isVisible(), name + '屏保预览');
      await page.locator('#screen-rest').click(); assert(!await page.locator('#screen-rest').isVisible(), name + '轻触恢复屏保');
      await page.locator('#close-settings').click(); await page.reload();
      await page.waitForFunction(() => document.getElementById('freshness').textContent.includes('实时'), { timeout: 20000 });
      assert(await page.evaluate(() => document.documentElement.classList.contains('oled')), name + '主题重载保留');
      assert(!page.url().includes('#pair='), name + '配对密钥从地址栏清除');
      assert(await page.evaluate(() => !String(localStorage.getItem('pulse-browser-config')).includes('token')), name + '本地偏好不保存配对密钥');
      assert(errors.length === 0, name + '无页面运行异常');
      await page.screenshot({ path: 'artifacts/' + name + '.png', fullPage: false });
      results.push({ name, passed: true }); await context.close();
    } finally { await browser.close(); }
  }
  fs.writeFileSync('artifacts/browser-verification' + (process.env.PULSEDESK_BASE ? '-portable' : '') + '.json', JSON.stringify({ passed, results }, null, 2)); console.log('浏览器验收完成：' + passed + ' 项。');
})().catch(error => { console.error('浏览器验收失败：' + error.message.replace(/#pair=[^\s"'<>]+/g, '#pair=已隐藏')); process.exitCode = 1; });
