'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve('.tools/browsers');
const { chromium } = require('playwright');
const { createPreviewHtml } = require('./miniprogram-ui.cjs');
const root = path.resolve(__dirname, '..');
const sizes = [[667,375],[800,360],[844,390],[852,393],[873,393],[874,402],[915,412],[932,430],[956,440],[960,432],[720,320],[568,280]];
const topics = { desktop: ['protection','cards','appearance'], android: ['protection','cards','appearance'], mini: ['display','connection'] };
let passed = 0;
const results = [];
function check(value, name) { assert.ok(value, name); passed++; }
function webSource(native) {
  let html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8').replace(/\s*<link[^>]+>/g, '').replace(/\s*<script src="[^"]+" defer><\/script>/g, '');
  const icon = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(root, 'web/icon.svg')).toString('base64');
  html = html.replaceAll('src="icon.svg"', 'src="' + icon + '"').replace('</head>', '<style>' + fs.readFileSync(path.join(root, 'web/style.css'), 'utf8') + '</style></head>');
  const fixture = native ? `window.Android={getConfiguration:()=>"null",getBrightness:()=>.45,clientInfo:()=>JSON.stringify({platform:"Android",native:true,appVersion:"${require('../package.json').version}"}),connectionName:()=>"",discover:()=>{},discoverBluetooth:()=>{},queryRelease:()=>{},scanQr:()=>{},brightness:()=>{},temporaryBrightness:()=>{},openRepository:()=>{}};` : `window.fetch=async()=>new Response('',{status:404});`;
  const scripts = ['core.js','features.js','protection.js','pairing.js','game.js','app.js'].map(name => fs.readFileSync(path.join(root, 'web', name), 'utf8')).join('\n;\n');
  return html.replace('</body>', '<script>' + fixture + '\n' + scripts.replaceAll('</script', '<\\/script') + '\nqueueMicrotask(()=>Pulse.openSettings());</script></body>');
}
async function selectTopic(page, topic) { await page.locator('[data-tab=' + topic + ']').click(); }
async function inspect(page, platform, topic) {
  return page.evaluate(({platform,topic}) => {
    const mini = platform === 'mini';
    const sidebar = document.querySelector(mini ? '.settings-nav' : '.settings-tabs');
    const panel = document.querySelector('.settings-panel').getBoundingClientRect();
    const content = document.querySelector(mini ? '.settings-content' : '.settings-body');
    const select = mini ? null : document.getElementById(({protection:'dim-time-input',cards:'card-preset',appearance:'theme-input'})[topic]);
    const control = mini ? document.querySelector('.segmented label') : select.trigger || select;
    const cardSelect = !mini && topic === 'cards' ? document.querySelector('.card-setting-row select') : null;
    const firstCard = cardSelect && (cardSelect.trigger || cardSelect);
    const label = sidebar.querySelector('.nav-label');
    const active = sidebar.querySelector('.selected,.active');
    const button = document.querySelector(mini ? '.settings-heading button' : '#close-settings');
    const clipped = [];
    for (const node of document.querySelectorAll('.nav-label,.choice-label')) {
      const box = node.getBoundingClientRect(); if (!box.width || !box.height) continue;
      const range = document.createRange(); range.selectNodeContents(node); const text = range.getBoundingClientRect();
      if (text.left < box.left - 1 || text.right > box.right + 1 || text.top < box.top - 1 || text.bottom > box.bottom + 1) clipped.push(node.textContent);
    }
    return { sidebar: sidebar.getBoundingClientRect().width, control: control.getBoundingClientRect().width,
      arrowGap: control.classList.contains('choice') ? parseFloat(getComputedStyle(control,'::after').marginLeft) : null,
      cardSelect: firstCard && firstCard.getBoundingClientRect().width, target: button.getBoundingClientRect().height,
      label: label && label.getBoundingClientRect().width, active: active.getBoundingClientRect().width, panel: panel.toJSON(), dpr: devicePixelRatio,
      overflow: document.documentElement.scrollWidth > innerWidth + 1 || content.scrollWidth > content.clientWidth + 1, clipped };
  }, {platform,topic});
}
async function main() {
  const browser = await chromium.launch({headless:true});
  const sources = { desktop: webSource(false), android: webSource(true), mini: createPreviewHtml() };
  fs.mkdirSync(path.join(root, 'artifacts'), {recursive:true});
  try {
    async function scenario(platform, width, height, dpr = 1, font = 1, side = null) {
      const page = await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr}); const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setContent(sources[platform]);
      if (platform === 'mini') await page.getByRole('button', {name:'设置',exact:true}).click();
      await page.locator(platform === 'mini' ? '.settings-panel' : '.settings-tabs').waitFor();
      if (side) {
        await page.evaluate(({platform,side,width,height,dpr}) => {
          const left = side === 'left' ? 62 : 0, right = side === 'right' ? 62 : 0;
          if (platform === 'mini') { previewAPI.windowInfo = {safeArea:{left,right:width-right,top:0,bottom:height-21}}; previewPage.onResize({size:{windowWidth:width,windowHeight:height}}); }
          else applyEdges([left*dpr,0,right*dpr,21*dpr,[],0,0,0,0]);
        }, {platform,side,width,height,dpr});
        await page.waitForFunction(({platform,side}) => parseFloat(getComputedStyle(platform === 'mini' ? document.querySelector('.screen') : document.documentElement).getPropertyValue((platform === 'mini' ? '--safe-' : '--edge-') + side)) >= 62, {platform,side});
      }
      for (const topic of topics[platform]) {
        await selectTopic(page, topic);
        if (font !== 1) await page.evaluate(factor => {
          const nodes = Array.from(document.querySelectorAll('.settings-panel *')).map(node => ({node,font:parseFloat(getComputedStyle(node).fontSize)}));
          for (const item of nodes) item.node.style.fontSize = item.font * factor + 'px';
        }, font);
        const state = await inspect(page, platform, topic); const label = platform + ' ' + width + 'x' + height + ' ' + topic + ' 字号 ' + font + ' DPR ' + dpr;
        if (font === 1) {
          check(state.control > 0 && state.control <= 180, label + ' 短选项按内容收窄，当前宽度 ' + state.control);
          check(state.sidebar <= (platform === 'mini' ? 120 : 110), label + ' 侧栏按导航收窄，当前宽度 ' + state.sidebar);
          if (state.cardSelect) check(state.cardSelect <= 120, label + ' 卡片选择列保留合理宽度');
        }
        check(state.target >= 44, label + ' 保留点击高度');
        if (state.arrowGap !== null) check(state.arrowGap >= 12, label + ' 下拉箭头与文字保留独立间距');
        check(!state.overflow, label + ' 设置内容不横向溢出');
        check(!state.clipped.length, label + ' 控件文字不截断：' + state.clipped.join('、'));
        check(state.dpr === dpr, label + ' 密度模拟生效');
        if (side) check(state.panel.left >= (side === 'left' ? 62 : 0) && state.panel.right <= width - (side === 'right' ? 62 : 0) && state.panel.bottom <= height - 20, label + ' 弹层避让系统安全区');
        results.push({platform,width,height,dpr,font,side,topic,...state});
        if (width === 844 && font === 1 && dpr === 1 && !side) await page.screenshot({path:path.join(root, 'artifacts/controls-' + platform + '-' + topic + '.png')});
        if (font !== 1) {
          await page.setContent(sources[platform]);
          if (platform === 'mini') await page.getByRole('button', {name:'设置',exact:true}).click();
          await page.locator(platform === 'mini' ? '.settings-panel' : '.settings-tabs').waitFor();
        }
      }
      check(!errors.length, platform + ' 页面脚本无异常：' + errors.join('；'));
      await page.close();
    }
    await scenario('desktop',1280,720);
    for (const platform of ['android','mini']) {
      for (const [width,height] of sizes) await scenario(platform,width,height);
      for (const dpr of [2,3,4]) await scenario(platform,874,402,dpr);
      for (const side of ['left','right']) await scenario(platform,667,375,3,1,side);
      for (const font of [1.25,1.5,2]) await scenario(platform,800,360,2,font);
      await scenario(platform,568,280,2,2);
    }
    fs.writeFileSync(path.join(root, 'artifacts/controls-layout-verification.json'), JSON.stringify({passed,scenarios:results.length,scope:'实际项目 HTML/WXML、CSS/WXSS 与 JavaScript；设备桥接和字体缩放为浏览器模拟，不代表真机验收',results},null,2));
    console.log('各端控件布局检查通过：' + passed + ' 项，' + results.length + ' 个场景。');
  } finally { await browser.close(); }
}
main().catch(error => { console.error('各端控件布局检查失败：' + error.message); process.exitCode = 1; });
