'use strict';
process.env.PLAYWRIGHT_BROWSERS_PATH = require('node:path').resolve('.tools/browsers');
const { webkit } = require('playwright');
const fs = require('node:fs');
(async () => {
  const browser = await webkit.launch();
  try {
    for (const [name, width, height, safe] of [
      ['左刘海',844,390,[0,0,21,44]],
      ['右刘海',844,390,[0,44,21,0]],
      ['竖屏水滴',390,844,[28,0,20,0]],
      ['竖屏刘海',390,844,[47,0,34,0]],
      ['无缺口小屏',568,320,[0,0,0,0]]
    ]) {
      const page = await browser.newPage({viewport:{width,height}});
      const css = fs.readFileSync('web/style.css','utf8').replace(/env\(safe-area-inset-(top|right|bottom|left)(?:,0px)?\)/g, (_, side) => safe[['top','right','bottom','left'].indexOf(side)] + 'px');
      await page.route('**/style.css', r => r.fulfill({contentType:'text/css',body:css}));
      await page.goto('http://127.0.0.1:47630');
      await page.waitForFunction(() => document.getElementById('freshness').textContent.includes('实时'));
      for (const selector of ['header','#dashboard','.settings-panel']) {
        if (selector === '.settings-panel') await page.click('#settings-button');
        const fits = await page.locator(selector).evaluate((e, inset) => {
          const r=e.getBoundingClientRect();
          return r.left >= inset[3] && r.top >= inset[0] && r.right <= innerWidth-inset[1]+1 && r.bottom <= innerHeight-inset[2]+1;
        },safe);
        if (!fits) throw new Error(name+'安全区不满足 '+selector);
      }
      console.log('通过模拟安全区：'+name);
      await page.close();
    }
  } finally {await browser.close();}
})().catch(e => {console.error(e.message);process.exitCode=1;});
