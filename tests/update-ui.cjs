const path = require('node:path');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve('.tools/browsers');
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const currentVersion = require('../package.json').version.split('.').map(Number);
const nextVersion = [currentVersion[0], currentVersion[1], currentVersion[2] + 1].join('.');
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ hasTouch:true, viewport:{width:840,height:390} });
    page.setDefaultTimeout(4500);
    page.on('pageerror', e => console.error(e.message));
    await page.addInitScript(nextVersion => {
      window.offers = [];
      window.Android = new Proxy({
        getConfiguration: () => 'null',
        getBrightness: () => '.5',
        clientInfo: () => '{}',
        pairedDevices: () => '[]',
        offerUpdate: (v,confirmed) => {
          if (confirmed) offers.push(v);
          window.updateStatus(confirmed ? 'retry' : 'new', confirmed ? '下载未完成，请重试' : '发现新版本 ' + v);
        },
        queryRelease: () => window.onRelease(JSON.stringify({tag_name:'v'+nextVersion,draft:false,prerelease:false,
          assets:[{name:'GlanceRelay-'+nextVersion+'-android-universal.apk'}]}))
      }, {get:(obj,key)=>obj[key] || (()=>'')});
    }, nextVersion);
    await page.goto(require('node:url').pathToFileURL(path.resolve('web/index.html')).href+'#about');
    await page.locator('#update-later').tap();
    assert.equal(await page.evaluate(()=>offers.length),0);
    await page.locator('#install-release').tap();
    await page.locator('#update-now').tap();
    assert.equal(await page.locator('#install-release').innerText(),'重新下载');
    await page.evaluate(()=>updateStatus('ready','下载完成，请安装'));
    assert.equal(await page.locator('#install-release').innerText(),'立即安装');
    await page.locator('#install-release').tap();
    await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(()=>offers),[nextVersion]);
    await page.screenshot({path:'artifacts/about-review.png'});
    await page.locator('[data-tab="cards"]').tap();
    for (const selector of ['[data-tab="cards"]','#close-settings','#connection-button']) {
      const item = page.locator(selector);
      if (!await item.count()) continue;
      const styles = await item.evaluate(e=>{
        e.focus();
        const css=getComputedStyle(e);
        return [css.outlineStyle,css.boxShadow];
      });
      assert.equal(styles[0],'none',selector);
      assert(!styles[1].includes('0px 0px 0px 1px'),selector);
    }
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('pointer-input')),false);
    console.log('通过：自动与手动提示、再次安装入口、触摸焦点和键盘导航');
  } finally { await browser.close(); }
})();
