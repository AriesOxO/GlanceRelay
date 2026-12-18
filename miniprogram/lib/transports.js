'use strict';
const B = require('./bytes');
const { fragment, Reassembler } = require('./fragments');
const { ensureBluetooth, BluetoothPermissionError } = require('./bluetooth-permission');
function call(api, name, options = {}) {
  return new Promise((resolve, reject) => { if (typeof api[name] !== 'function') return reject(new Error('请升级微信后重试'));
    api[name](Object.assign({}, options, { success: resolve, fail: reject })); });
}
function tcp(api, pairing, receive, fail) {
  const socket = api.createTCPSocket(); let closed = false;
  const report = () => { if (!closed) { closed = true; socket.close(); fail(new Error('Wi-Fi 连接中断，请检查同一局域网和电脑防火墙')); } };
  socket.onMessage(event => { if (!closed) receive(event.message); }); socket.onError(report); socket.onClose(report);
  try { socket.connect({ address: pairing.host, port: pairing.miniProgram.port, timeout: 4 }); }
  catch (error) { closed = true; socket.close(); throw error; }
  return { write(bytes) { if (closed) throw new Error('连接已关闭'); socket.write(B.buffer(bytes)); },
    close() { if (!closed) { closed = true; socket.close(); } } };
}
function ble(api, pairing, receive, fail) {
  const config = pairing.miniProgram; const reassembler = new Reassembler(); let closed = false; let deviceId; let id = 0;
  let foundHandler; let notifyHandler; let stateHandler; let scanTimer;
  const alive = () => { if (closed) throw new Error('连接已取消'); };
  function close() {
    if (closed) return; closed = true; clearTimeout(scanTimer);
    if (foundHandler) api.offBluetoothDeviceFound(foundHandler);
    if (notifyHandler) api.offBLECharacteristicValueChange(notifyHandler);
    if (stateHandler) api.offBLEConnectionStateChange(stateHandler);
    call(api, 'stopBluetoothDevicesDiscovery').catch(() => {});
    if (deviceId) call(api, 'closeBLEConnection', { deviceId }).catch(() => {});
  }
  function report(error) {
    if (closed) return;
    close();
    if (!(error instanceof Error)) {
      if (error.errCode === 10001 || error.state === 3) error = new BluetoothPermissionError('微信无法访问蓝牙，请检查手机蓝牙开关与微信的系统权限', 'systemDenied');
      else error = new Error('蓝牙连接失败，请检查电脑 BLE 服务与手机授权');
    }
    fail(error);
  }
  const ready = (async () => {
    await ensureBluetooth(api, call); alive();
    await call(api, 'openBluetoothAdapter', { mode: 'central' }); alive();
    deviceId = await new Promise((resolve, reject) => {
      foundHandler = event => {
        const found = event.devices.find(device => (device.advertisServiceUUIDs || []).some(uuid => uuid.toLowerCase() === config.bleService));
        if (found && !closed) { clearTimeout(scanTimer); api.offBluetoothDeviceFound(foundHandler); foundHandler = null; resolve(found.deviceId); }
      };
      api.onBluetoothDeviceFound(foundHandler);
      scanTimer = setTimeout(() => reject(new Error('未发现电脑，请确认电脑 BLE 服务可用')), 8000);
      call(api, 'startBluetoothDevicesDiscovery', { services: [config.bleService], allowDuplicatesKey: false }).catch(reject);
    }); alive();
    await call(api, 'stopBluetoothDevicesDiscovery'); alive();
    await call(api, 'createBLEConnection', { deviceId, timeout: 6000 });
    if (closed) { call(api, 'closeBLEConnection', { deviceId }).catch(() => {}); return; }
    const services = await call(api, 'getBLEDeviceServices', { deviceId }); alive();
    const service = services.services.find(value => value.uuid.toLowerCase() === config.bleService);
    if (!service) throw new Error('电脑 BLE 服务不匹配');
    const result = await call(api, 'getBLEDeviceCharacteristics', { deviceId, serviceId: service.uuid }); alive();
    const write = result.characteristics.find(value => value.uuid.toLowerCase() === config.bleWrite && value.properties.write);
    const notify = result.characteristics.find(value => value.uuid.toLowerCase() === config.bleNotify && (value.properties.notify || value.properties.indicate));
    if (!write || !notify) throw new Error('电脑 BLE 服务不完整，请更新电脑端');
    stateHandler = event => { if (event.deviceId === deviceId && !event.connected) report(new Error('蓝牙连接已断开')); };
    notifyHandler = event => {
      if (closed || event.deviceId !== deviceId || event.serviceId.toLowerCase() !== config.bleService || event.characteristicId.toLowerCase() !== config.bleNotify) return;
      try { const bytes = reassembler.accept(event.value); if (bytes) receive(B.buffer(bytes)); } catch (error) { report(error); }
    };
    api.onBLEConnectionStateChange(stateHandler); api.onBLECharacteristicValueChange(notifyHandler);
    await call(api, 'notifyBLECharacteristicValueChange', { deviceId, serviceId: service.uuid, characteristicId: notify.uuid, state: true }); alive();
    return { deviceId, serviceId: service.uuid, characteristicId: write.uuid };
  })();
  ready.then(async value => { if (value && !closed) await write(B.utf8('{"type":"hello"}\n')); }).catch(report);
  async function write(bytes) {
    const options = await ready; alive();
    for (const frame of fragment(bytes, id++ & 65535)) {
      alive(); await call(api, 'writeBLECharacteristicValue', Object.assign({}, options, { value: B.buffer(frame), writeType: 'write' }));
    }
  }
  return { write, close };
}
module.exports = { call, tcp, ble };
