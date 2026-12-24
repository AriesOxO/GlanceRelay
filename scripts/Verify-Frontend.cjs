'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const suites = [
  ['Android 连接设置交互', 'android-ui.test.cjs'],
  ['小程序 BLE 写入与恢复', 'miniprogram-ble.test.cjs'],
  ['小程序蓝牙发现与筛选', 'miniprogram-discovery.test.cjs'],
  ['小程序屏幕常亮生命周期', 'miniprogram-screen.test.cjs'],
  ['小程序横屏安全区', 'miniprogram-layout.test.cjs'],
  ['小程序横屏界面', 'miniprogram-ui.cjs'],
  ['各端控件与手机布局', 'controls-layout.test.cjs'],
];

fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
const failed = [];
for (const [name, file] of suites) {
  const group = process.env.GITHUB_ACTIONS === 'true';
  console.log((group ? '::group::' : '\n') + name + ' · ' + file);
  const result = spawnSync(process.execPath, [path.join('tests', file)], { cwd: root, stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) failed.push(name);
  if (group) console.log('::endgroup::');
}
if (failed.length) {
  console.error('前端验证失败的项目有 ' + failed.join('、'));
  process.exitCode = 1;
}
