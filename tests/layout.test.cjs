'use strict';
process.env.PLAYWRIGHT_BROWSERS_PATH = require('node:path').resolve('.tools/browsers');
const { webkit } = require('playwright');
(async () => {
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 568, height: 320 } });
    await page.goto('http://127.0.0.1:47630'); await page.waitForFunction(() => document.getElementById('freshness').textContent.includes('实时'));
    await page.locator('#settings-button').click(); await page.locator('[data-tab=cards]').click();
    await page.locator('.card-setting-row[data-type=cpu] .card-font-input').fill('1.6'); await page.locator('.card-setting-row[data-type=cpu] .card-font-input').dispatchEvent('input'); await page.locator('#close-settings').click();
    for (const x of [-4, 4]) {
      const fits = await page.evaluate(offset => {
        document.querySelector('.shell').style.transform = 'translate(' + offset + 'px,4px)';
        return document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight;
      }, x);
      if (!fits) throw new Error('护屏极限位移后页面溢出');
    }
    const valid = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && getComputedStyle(document.querySelector('[data-card=cpu] .card-front')).overflowY === 'auto');
    if (!valid) throw new Error('小屏最大字号布局不可读');
    console.log('通过：568×320 小屏最大字号保持可读，卡片内可滚动。');
    await page.screenshot({path:'artifacts/small-screen.png'});
  } finally { await browser.close(); }
})().catch(error => { console.error('小屏检查失败：'+error.message);process.exitCode=1; });
