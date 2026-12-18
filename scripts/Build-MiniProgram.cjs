'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const root = path.resolve(__dirname, '..');
async function main() {
  await build({ absWorkingDir: root, entryPoints: { crypto: 'miniprogram-src/crypto.js', core: 'web/core.js' },
    bundle: true, platform: 'browser', format: 'cjs', target: 'es2020', outdir: 'miniprogram/lib',
    minify: true, legalComments: 'inline' });
  const licenses = path.join(root, 'miniprogram/licenses'); fs.mkdirSync(licenses, { recursive: true });
  for (const library of ['ciphers', 'hashes', 'curves']) fs.copyFileSync(path.join(root, 'node_modules/@noble', library, 'LICENSE'), path.join(licenses, 'noble-' + library + '-MIT.txt'));
  fs.copyFileSync(path.join(root, 'LICENSE.md'), path.join(licenses, 'GlanceRelay-GPL-3.0.md'));
  const output = path.join(root, 'artifacts/miniprogram-candidate'); fs.mkdirSync(output, { recursive: true });
  fs.cpSync(path.join(root, 'miniprogram'), path.join(output, 'miniprogram'), { recursive: true });
  const defaults = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
  const existingPath = path.join(output, 'project.config.json');
  const existing = fs.existsSync(existingPath) ? JSON.parse(fs.readFileSync(existingPath, 'utf8')) : {};
  const config = Object.assign({}, defaults, existing, { miniprogramRoot: defaults.miniprogramRoot, compileType: defaults.compileType });
  fs.writeFileSync(path.join(output, 'project.config.json'), JSON.stringify(config, null, 2) + '\n');
  fs.cpSync(path.join(root, 'docs'), path.join(output, 'docs'), { recursive: true });
  for (const folder of ['miniprogram-src', 'scripts', 'web']) fs.mkdirSync(path.join(output, folder), { recursive: true });
  for (const file of ['miniprogram-src/crypto.js', 'web/core.js', 'web/icon.svg', 'scripts/Build-MiniProgram.cjs', 'scripts/Export-MiniProgramIcon.cjs', 'package.json', 'package-lock.json', 'LICENSE.md', 'THIRD_PARTY_NOTICES.md'])
    fs.copyFileSync(path.join(root, file), path.join(output, file));
  fs.cpSync(path.join(root, 'branding'), path.join(output, 'branding'), { recursive: true });
  fs.writeFileSync(path.join(output, '使用说明.md'), '# 屏脉微信小程序候选版\n\n在微信开发者工具导入本目录；构建会保留已有 AppID，仍使用 touristappid 的项目需配置自己的账号。\n\n数据页已固定横屏，磁盘和进程可在卡片内滚动。详细配对、后台蓝牙声明和提审步骤见 [候选版说明](docs/development/微信小程序候选版.md)，实际验证边界见 [测试报告](docs/testing/微信小程序验证.md)。当前未正式发布，电脑端广播已修复；需完成小程序后台“访问你的蓝牙”声明和用户授权后验收完整蓝牙链路。\n');
  console.log('小程序候选目录已生成：' + output + '；已有 AppID 与开发者工具配置已保留。');
}
main().catch(() => { console.error('小程序构建失败，请检查依赖与项目文件。'); process.exitCode = 1; });
