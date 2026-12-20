'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { layout } = require('../miniprogram/lib/layout');
let passed = 0;
function check(name, action) { action(); passed++; console.log('通过：' + name); }
function values(result) {
  return Object.fromEntries(result.screenStyle.split(';').filter(Boolean).map(item => {
    const [key, value] = item.split(':'); return [key, Number.parseFloat(value)];
  }));
}
const windowInfo = { windowWidth: 844, windowHeight: 390, screenWidth: 844, screenHeight: 390, screenTop: 0 };
const menu = { left: 742, right: 832, top: 8, bottom: 40 };
check('竖屏安全区在横屏两侧避让灵动岛，不按 32px 截断', () => {
  for (const dimensions of [{ screenWidth: 390, screenHeight: 844 }, { screenWidth: 844, screenHeight: 390 }]) {
    const result = layout(Object.assign({}, windowInfo, dimensions, { safeArea: { left: 0, right: 390, top: 62, bottom: 810 } }), menu);
    assert.equal(values(result)['--safe-left'], 62); assert.equal(values(result)['--safe-right'], 62);
    assert.equal(values(result)['--safe-top'], 0); assert.equal(result.headerStyle, 'padding-right:94px');
    assert.equal(result.settingsHeaderStyle, 'padding-right:32px');
  }
});
check('已旋转的安全区识别实际遮挡侧，另一侧不增加内容缩进', () => {
  for (const side of ['left', 'right']) {
    const result = layout(Object.assign({}, windowInfo, { safeArea: { left: side === 'left' ? 62 : 0, right: side === 'right' ? 782 : 844, top: 0, bottom: 369 } }), menu);
    assert.equal(values(result)['--safe-' + side], 62);
    assert.equal(values(result)['--safe-' + (side === 'left' ? 'right' : 'left')], 0);
    assert.equal(values(result)['--safe-bottom'], 21);
  }
});
check('屏幕尺寸仍为竖屏时正确处理已旋转的右侧安全区', () => {
  const result = layout(Object.assign({}, windowInfo, { screenWidth: 390, screenHeight: 844,
    safeArea: { left: 0, right: 782, top: 0, bottom: 369 } }), menu);
  assert.equal(values(result)['--safe-right'], 62);
});
check('窗口已有系统顶部偏移时不重复添加状态栏空间', () => {
  const result = layout({ windowWidth: 390, windowHeight: 785, screenWidth: 390, screenHeight: 844, screenTop: 59,
    safeArea: { left: 0, right: 390, top: 59, bottom: 810 } }, { left: 280, right: 380, top: 65, bottom: 97 });
  assert.equal(values(result)['--safe-top'], 0); assert.equal(values(result)['--safe-bottom'], 34);
  assert.equal(values(result)['--menu-top'], 6);
});
check('缺少安全区时保留 CSS 环境值，零尺寸胶囊不造成遮挡补偿', () => {
  const result = layout(windowInfo, { left: 0, right: 0, top: 0, bottom: 0 });
  assert.equal(values(result)['--safe-left'], undefined); assert.equal(result.headerStyle, '');
  assert.equal(values(result)['--window-height'], 390);
});
check('异常安全区和过期胶囊不会写入 NaN 或负边距', () => {
  for (const safeArea of [{ left: 0, right: NaN, top: 0, bottom: 390 }, { left: -1, right: 390, top: 0, bottom: 844 }]) {
    const result = layout(Object.assign({}, windowInfo, { safeArea }), { left: 900, right: 990, top: 8, bottom: 40 });
    assert.equal(values(result)['--safe-left'], undefined); assert.equal(result.headerStyle, '');
    assert.equal(result.screenStyle.includes('NaN'), false);
  }
});
check('窗口 resize 尺寸覆盖迟到的窗口信息', () => {
  const result = layout({ windowWidth: 390, windowHeight: 844, screenWidth: 390, screenHeight: 844,
    safeArea: { left: 0, right: 390, top: 62, bottom: 810 } }, menu, { windowWidth: 844, windowHeight: 390 });
  assert.equal(values(result)['--window-height'], 390); assert.equal(values(result)['--safe-left'], 62);
});
let definition;
const file = path.resolve('miniprogram/pages/dashboard/index.js');
const api = { getWindowInfo() { return Object.assign({}, windowInfo, { safeArea: { left: 62, right: 844, top: 0, bottom: 369 } }); } };
vm.runInNewContext(fs.readFileSync(file, 'utf8'), { wx: api, require: name => require(path.resolve(path.dirname(file), name)), Page(value) { definition = value; } });
const page = Object.assign({}, definition, { data: {}, charts: 0, setData(patch, callback) { Object.assign(this.data, patch); if (callback) callback(); }, drawCharts() { this.charts++; }, applyScreen() {} });
check('胶囊 API 缺失不阻止页面安全区更新', () => {
  page.updateLayout(); assert.equal(values(page.data)['--safe-left'], 62);
});
check('胶囊 API 抛错仍应用页面安全区', () => {
  api.getMenuButtonBoundingClientRect = () => { throw new Error('未准备'); };
  page.updateLayout(); assert.equal(values(page.data)['--safe-left'], 62);
});
check('窗口 API 抛错时 resize 仍刷新实际页面高度', () => {
  const original = api.getWindowInfo; api.getWindowInfo = () => { throw new Error('未准备'); };
  page.onResize({ size: { windowWidth: 720, windowHeight: 320 } });
  assert.equal(values(page.data)['--window-height'], 320); api.getWindowInfo = original;
});
check('页面准备后重新获取布局，清除首屏缺失或过期信息', () => {
  page.onReady(); assert.equal(page.pageReady, true); assert.equal(values(page.data)['--safe-left'], 62);
});
console.log('小程序安全区验证完成：' + passed + ' 项。');
