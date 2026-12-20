'use strict';
const assert = require('node:assert/strict');
const { KeepScreen } = require('../miniprogram/lib/dashboard');
function fixture() {
  const calls = [], errors = [], timers = new Map(); let next = 0;
  const clock = { setTimeout(fn, delay) { const id = ++next; timers.set(id, { fn, delay }); return id; }, clearTimeout(id) { timers.delete(id); },
    advance() { for (const [id, timer] of Array.from(timers)) { timers.delete(id); timer.fn(); } } };
  const api = { setKeepScreenOn(options) { calls.push(options); } };
  return { calls, errors, timers, clock, api, screen: new KeepScreen(api, (message, detail) => errors.push({ message, detail }), clock) };
}
let passed = 0;
function check(name, action) { action(); passed++; console.log('通过：' + name); }
check('成功或进行中的同一设置不重复请求，回到前台恢复', () => {
  const value = fixture(); value.screen.show(true); value.screen.show(true); assert.equal(value.calls.length, 1);
  value.calls[0].success(); value.screen.show(true); assert.equal(value.calls.length, 1);
  value.screen.hide(true); value.screen.show(true); assert.equal(value.calls.length, 3); assert.equal(value.calls[1].keepScreenOn, false);
});
check('首次临时失败只重试一次，成功后不弹出失败提示', () => {
  const value = fixture(); value.screen.show(true); value.calls[0].fail({ errMsg: 'setKeepScreenOn:fail page is not ready' });
  assert.equal(value.errors.length, 0); assert.equal(value.timers.size, 1); value.clock.advance(); value.calls[1].success();
  assert.equal(value.errors.length, 0); assert.equal(value.screen.applied, true);
});
check('连续失败保留真实原因，提示一次并允许主动再次尝试', () => {
  const value = fixture(); value.screen.show(true); value.calls[0].fail({ errMsg: 'setKeepScreenOn:fail', errCode: 7 }); value.clock.advance();
  value.calls[1].fail({ errMsg: 'setKeepScreenOn:fail', errCode: 7 }); assert.equal(value.errors.length, 1);
  assert.equal(value.errors[0].detail.errCode, 7); assert.equal(value.errors[0].detail.errMsg, 'setKeepScreenOn:fail');
  assert.equal(value.timers.size, 0); value.screen.show(true); assert.equal(value.calls.length, 3);
});
check('关闭常亮后旧失败和成功回调不会改变新状态', () => {
  const value = fixture(); value.screen.show(true); const old = value.calls[0]; value.screen.show(false); value.calls[1].success();
  old.fail({}); old.success(); assert.equal(value.errors.length, 0); assert.equal(value.timers.size, 0); assert.equal(value.screen.applied, false);
});
check('后台取消重试和迟到回调，未准备页面不调用关闭接口', () => {
  const value = fixture(); value.screen.show(true); value.calls[0].fail({}); value.screen.hide(false); value.clock.advance();
  value.calls[0].success(); assert.equal(value.calls.length, 1); assert.equal(value.errors.length, 0); assert.equal(value.screen.applied, null);
});
check('不支持接口时明确区分版本问题且不重试', () => {
  const value = fixture(); value.api.setKeepScreenOn = undefined; value.screen.show(true); assert.match(value.errors[0].message, /升级微信/);
  const unsupported = fixture(); unsupported.screen.show(true); unsupported.calls[0].fail({ errMsg: 'setKeepScreenOn:fail not supported' });
  assert.equal(unsupported.errors.length, 1); assert.equal(unsupported.timers.size, 0);
});
check('未设置常亮时关闭返回 has not set screen 视为已关闭，不误报或重试', () => {
  const value = fixture(); value.screen.show(false); value.calls[0].fail({ errMsg: 'setKeepScreenOn:fail:has not set screen' });
  assert.equal(value.screen.applied, false); assert.equal(value.errors.length, 0); assert.equal(value.timers.size, 0);
  value.screen.show(false); assert.equal(value.calls.length, 1); value.screen.show(true); value.calls[1].success();
  assert.equal(value.screen.applied, true);
});
console.log('小程序屏幕常亮回归完成：' + passed + ' 项。');
