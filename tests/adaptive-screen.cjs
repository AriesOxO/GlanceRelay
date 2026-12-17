'use strict';
process.env.PLAYWRIGHT_BROWSERS_PATH = require('node:path').resolve('.tools/browsers');
const {chromium} = require('playwright');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:820,height:400}});
    await page.goto(require('node:url').pathToFileURL(path.resolve('web/index.html')).href);
    await page.waitForFunction(() => window.Pulse && window.applyEdges);
    await page.evaluate(() => {
      document.body.classList.add('mobile');
      document.getElementById('welcome').classList.add('hidden');
    });
    const cases = [
      ['无缺口',[0,0,0,0,[]]],
      ['偏心挖孔',[40,0,0,0,[[0,90,40,125]]]],
      ['双侧多孔',[40,0,44,0,[[0,80,40,120],[0,310,35,338],[776,175,820,218]]]],
      ['顶部水滴',[0,26,0,0,[[382,0,438,26]]]],
      ['底部缺口',[0,0,0,30,[[350,370,470,400]]]],
      ['宽刘海',[34,0,0,0,[[0,62,34,334]]]],
      ['仅安全边距',[36,0,28,0,[]]],
      ['圆角与曲面',[0,0,0,0,[],14,16,14,16]]
    ];
    for (const [name,data] of cases) {
      const ok=await page.evaluate(async values=>{
        window.applyEdges(values);
        await new Promise(requestAnimationFrame);
        const targets = [...document.querySelectorAll('header button,.card-front>.card-heading,.card-front>.metric-line,.card-front>.chart,.card-front>.detail-row,.network-grid,.process-list,.disk-list')];
        return targets.every(el=>{
          const r=el.getBoundingClientRect();
          return r.width>0 && r.left>=0 && r.right<=innerWidth+1 && values[4].every(([x,y,a,b])=>r.left>=a||r.right<=x||r.top>=b||r.bottom<=y);
        }) && document.querySelector('header').getBoundingClientRect().top>=Math.max(values[1],values[6]||0) &&
        document.querySelector('footer').getBoundingClientRect().bottom<=innerHeight-Math.max(values[3],values[8]||0)+1;
      },data);
      if(!ok) throw new Error(name+'发生遮挡');
      console.log('通过：'+name);
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e.message);process.exitCode=1});
