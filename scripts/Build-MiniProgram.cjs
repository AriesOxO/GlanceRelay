'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const root = path.resolve(__dirname, '..');
async function main() {
  await build({ absWorkingDir: root, entryPoints: { crypto: 'miniprogram-src/crypto.js', core: 'web/core.js', game: 'web/game.js', protection: 'web/protection.js' },
    bundle: true, platform: 'browser', format: 'cjs', target: 'es2020', outdir: 'miniprogram/lib',
    minify: true, legalComments: 'inline' });
  const { version } = require('../package.json');
  fs.writeFileSync(path.join(root, 'miniprogram/lib/version.js'), "module.exports = '" + version + "';\n");
  const licenses = path.join(root, 'miniprogram/licenses'); fs.mkdirSync(licenses, { recursive: true });
  for (const library of ['ciphers', 'hashes', 'curves']) fs.copyFileSync(path.join(root, 'node_modules/@noble', library, 'LICENSE'), path.join(licenses, 'noble-' + library + '-MIT.txt'));
  fs.copyFileSync(path.join(root, 'LICENSE.md'), path.join(licenses, 'GlanceRelay-MIT.md'));
  const output = path.join(root, 'artifacts/miniprogram-candidate'); fs.mkdirSync(output, { recursive: true });
  const miniOutput = path.join(output, 'miniprogram');
  if (path.relative(root, miniOutput) !== path.join('artifacts', 'miniprogram-candidate', 'miniprogram')) throw new Error('候选目录超出构建范围');
  // 完整替换生成的代码，避免已移除模块留在旧调试包中；项目账号配置保留在外层。
  fs.rmSync(miniOutput, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'miniprogram'), miniOutput, { recursive: true });
  const defaults = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
  const existingPath = path.join(output, 'project.config.json');
  const existing = fs.existsSync(existingPath) ? JSON.parse(fs.readFileSync(existingPath, 'utf8')) : {};
  const config = Object.assign({}, defaults, existing, { miniprogramRoot: defaults.miniprogramRoot, compileType: defaults.compileType });
  if (existing.description === '屏脉 GlanceRelay 微信小程序候选版') config.description = defaults.description;
  fs.writeFileSync(path.join(output, 'project.config.json'), JSON.stringify(config, null, 2) + '\n');
  fs.cpSync(path.join(root, 'docs'), path.join(output, 'docs'), { recursive: true });
  for (const folder of ['miniprogram-src', 'scripts', 'web']) fs.mkdirSync(path.join(output, folder), { recursive: true });
  for (const file of ['miniprogram-src/crypto.js', 'web/core.js', 'web/game.js', 'web/protection.js', 'web/icon.svg', 'scripts/Build-MiniProgram.cjs', 'scripts/Export-MiniProgramIcon.cjs', 'package.json', 'package-lock.json', 'LICENSE.md', 'THIRD_PARTY_NOTICES.md'])
    fs.copyFileSync(path.join(root, file), path.join(output, file));
  fs.cpSync(path.join(root, 'branding'), path.join(output, 'branding'), { recursive: true });
  fs.writeFileSync(path.join(output, '使用说明.md'), '# 屏脉 · 小程序版\n\n在微信开发者工具导入本目录；构建保留已有 AppID，仍使用 touristappid 的项目需配置自己的账号。\n\n数据页固定横屏，磁盘和进程可在卡片内滚动。USB 数据线直连由 Android 原生客户端通过 ADB USB 隧道提供，不采用网络共享。微信未开放此直连接口，小程序扫描 USB 直连二维码时会提示使用 Android 版屏脉，详见 [USB 数据线直连](docs/design/USB数据线通道.md)。\n\n详细配对与提审步骤见 [小程序版说明](docs/development/微信小程序候选版.md)，验证边界见 [测试报告](docs/testing/微信小程序验证.md)。蓝牙稳定性标记待解决；[隐私缓存预取错误](docs/testing/微信隐私缓存预取错误.md)已定位到微信内部，原生报错未消除。\n');
  console.log('小程序版目录已生成：' + output + '；已有 AppID 与开发者工具配置已保留。');
}
main().catch(() => { console.error('小程序构建失败，请检查依赖与项目文件。'); process.exitCode = 1; });
