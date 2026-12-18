'use strict';
class BluetoothPermissionError extends Error {
  constructor(message, code, detail = '') { super(message); this.fatal = true; this.permission = true; this.code = code; this.detail = detail; }
}
const pending = new WeakMap();
const privacyDenials = new WeakMap();
function failureDetail(error, stage) {
  const detail = String(error && (error.errMsg || error.message) || '微信没有返回详细原因').slice(0, 400);
  console.warn('蓝牙授权诊断：' + JSON.stringify({ 阶段: stage, 错误码: error && (error.errno || error.errCode), 原因: detail }));
  return detail;
}
function checkSystemBluetooth(api) {
  if (api.getAppAuthorizeSetting && api.getAppAuthorizeSetting().bluetoothAuthorized === 'denied')
    throw new BluetoothPermissionError('微信的蓝牙权限已关闭，请在系统设置中开启', 'systemDenied');
  if (api.getSystemSetting && api.getSystemSetting().bluetoothEnabled === false)
    throw new BluetoothPermissionError('手机蓝牙未开启，开启后可继续连接', 'bluetoothDisabled');
}
async function getBluetoothPermission(api, call) {
  const settings = await call(api, 'getSetting'); const state = settings.authSetting && settings.authSetting['scope.bluetooth'];
  if (state === false) throw new BluetoothPermissionError('小程序蓝牙权限已关闭，可前往设置开启', 'miniDenied');
  if (state === true) { checkSystemBluetooth(api); privacyDenials.delete(api); }
  return state === true;
}
async function requestBluetooth(api, call) {
  try {
    if (api.getPrivacySetting && api.requirePrivacyAuthorize) {
      const privacy = await call(api, 'getPrivacySetting');
      if (privacy.needAuthorization) {
        try { await call(api, 'requirePrivacyAuthorize'); }
        catch (error) { throw new BluetoothPermissionError('请同意隐私保护指引后再连接蓝牙', 'privacyDenied', failureDetail(error, '隐私授权')); }
      }
    }
    const settings = await call(api, 'getSetting'); const state = settings.authSetting && settings.authSetting['scope.bluetooth'];
    if (state === false) throw new BluetoothPermissionError('小程序蓝牙权限已关闭，可前往设置开启', 'miniDenied');
    if (state !== true) {
      try { await call(api, 'authorize', { scope: 'scope.bluetooth' }); }
      catch (error) {
        const detail = failureDetail(error, '小程序蓝牙授权');
        if (/privacy|隐私/i.test(detail)) throw new BluetoothPermissionError('蓝牙调用被隐私保护指引拦截，请在小程序后台配置蓝牙用途', 'privacyDeclarationMissing', detail);
        throw new BluetoothPermissionError('蓝牙授权未完成，可前往设置开启', 'miniDenied', detail);
      }
    }
    checkSystemBluetooth(api);
  } catch (error) {
    if (error instanceof BluetoothPermissionError) throw error;
    throw new BluetoothPermissionError('暂时无法检查蓝牙权限，请稍后重试', 'permissionCheckFailed', failureDetail(error, '授权检查'));
  }
}
function ensureBluetooth(api, call, options = {}) {
  if (pending.has(api)) return pending.get(api);
  if (options.retry) privacyDenials.delete(api);
  else if (privacyDenials.has(api)) return Promise.reject(privacyDenials.get(api));
  // 页面初始化和 BLE 连接共用同一次授权，避免并发弹窗。
  const request = requestBluetooth(api, call).catch(error => {
    if (error.code === 'privacyDenied') privacyDenials.set(api, error);
    throw error;
  }).finally(() => pending.delete(api));
  pending.set(api, request); return request;
}
module.exports = { ensureBluetooth, getBluetoothPermission, BluetoothPermissionError };
