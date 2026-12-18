'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.tools/browsers');
const { chromium } = require('playwright');
async function exportIcon() {
  const svg = fs.readFileSync(path.join(root, 'web/icon.svg'), 'utf8');
  const directory = path.join(root, 'branding'); fs.mkdirSync(directory, { recursive: true });
  const assets = path.join(root, 'miniprogram/assets'); fs.mkdirSync(assets, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const size of [144, 1024]) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent('<style>body{margin:0;background:#0b111b}svg{display:block;width:100%;height:100vh}</style>' + svg);
      const png = await page.screenshot();
      fs.writeFileSync(path.join(directory, size === 144 ? 'miniprogram-avatar.png' : 'miniprogram-avatar-1024.png'), png);
      if (size === 144) fs.writeFileSync(path.join(assets, 'icon.png'), png);
    }
  } finally { await browser.close(); }
  console.log('已从 web/icon.svg 导出小程序头像 PNG：144 × 144、1024 × 1024。');
}
module.exports = exportIcon;
if (require.main === module) exportIcon().catch(() => { console.error('图标导出失败，请检查 Chromium 与 SVG 源文件。'); process.exitCode = 1; });
