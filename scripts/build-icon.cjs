'use strict';
// 使用现有浏览器工具栅格化矢量图，小尺寸简化波峰和端点。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.tools/browsers');
const { chromium } = require('playwright');
(async () => {
  const svg = fs.readFileSync(path.join(root, 'web/icon.svg'), 'utf8');
  const mac = process.argv.includes('--mac');
  const sizes = mac ? [16,32,64,128,256,512,1024] : [16,20,24,32,40,48,64,96,128,256];
  const table = Buffer.alloc(6 + sizes.length * 16);
  table.writeUInt16LE(1, 2);
  table.writeUInt16LE(sizes.length, 4);
  const frames = [];
  let offset = table.length;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const size of sizes) {
      const mark = size > 24 ? svg : svg.replace('5.4','7').replace('43 29L47 34','43 34').replace('r="4.2"','r="3.5"');
      await page.setViewportSize({width:size,height:size});
      await page.setContent('<style>body{margin:0}svg{display:block;width:100%}</style>'+mark);
      const png = await page.screenshot({omitBackground:true});
      const pos = 6 + frames.length * 16;
      table[pos] = table[pos+1] = size % 256;
      table.writeUInt16LE(1,pos+4);
      table.writeUInt16LE(32,pos+6);
      table.writeUInt32LE(png.length,pos+8);
      table.writeUInt32LE(offset,pos+12);
      frames.push(png);
      offset += png.length;
    }
    if (mac) {
      const directory = path.join(root, '.tools/macos/GlanceRelay.iconset');
      fs.mkdirSync(directory, { recursive: true });
      for (const size of [16,32,128,256,512]) {
        fs.writeFileSync(path.join(directory, 'icon_' + size + 'x' + size + '.png'), frames[sizes.indexOf(size)]);
        fs.writeFileSync(path.join(directory, 'icon_' + size + 'x' + size + '@2x.png'), frames[sizes.indexOf(size * 2)]);
      }
      execFileSync('/usr/bin/iconutil', ['-c', 'icns', directory, '-o', path.join(root, 'macos/GlanceRelay.icns')]);
      return;
    }
    fs.writeFileSync(path.join(root,'desktop/GlanceRelay.ico'),Buffer.concat([table,...frames]));
    fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
    await page.setViewportSize({width:520,height:200});
    const icons = frames.map(png => '<img src="data:image/png;base64,'+png.toString('base64')+'">');
    await page.setContent('<style>body{margin:0;display:flex}div{width:260px;height:200px;display:flex;align-items:center;justify-content:space-evenly}</style>'+['#121821','#f3f6fa'].map(bg=>'<div style="background:'+bg+'">'+[0,3,5,7].map(i=>icons[i]).join('')+'</div>').join(''));
    await page.screenshot({path:path.join(root,'artifacts/icon-preview.png')});
  } finally { await browser.close(); }
})().catch(error=>{ console.error(error.message); process.exitCode=1; });
