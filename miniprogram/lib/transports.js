'use strict';
const B = require('./bytes');
const { fragment, Reassembler } = require('./fragments');
const { ensureBluetooth, BluetoothPermissionError } = require('./bluetooth-permission');
const { normalizeUuid, serviceUuids, scanDuration } = require('./ble-advertisement');
const closingDevices = new WeakMap();
const deviceOwners = new WeakMap();
async function claimDevice(api, deviceId, owner) {
  let owners = deviceOwners.get(api); if (!owners) { owners = new Map(); deviceOwners.set(api, owners); }
  for (;;) {
    if (owner.isClosed()) throw new Error('连接已取消');
    const previous = owners.get(deviceId); if (previous && previous !== owner) previous.close();
    const closing = closingDevices.get(api), wait = closing && closing.get(deviceId);
    if (wait) { await wait; continue; }
    owners.set(deviceId, owner); owner.claimed = true; return;
  }
}
function releaseDevice(api, deviceId, owner, lateCreate = false) {
  const owners = deviceOwners.get(api), active = owners && owners.get(deviceId);
  if (active && active !== owner) return;
  const closing = closingDevices.get(api), existing = closing && closing.get(deviceId);
  if (existing) return lateCreate ? existing.then(() => releaseDevice(api, deviceId, owner)) : existing;
  const wait = closeDevice(api, deviceId);
  wait.then(() => { if (owners && owners.get(deviceId) === owner) owners.delete(deviceId); });
  return wait;
}
function closeDevice(api, deviceId) {
  let devices = closingDevices.get(api); if (!devices) { devices = new Map(); closingDevices.set(api, devices); }
  const closing = new Promise(resolve => {
    const timer = setTimeout(resolve, 2000);
    call(api, 'closeBLEConnection', { deviceId }).catch(() => {}).then(() => { clearTimeout(timer); resolve(); });
  });
  devices.set(deviceId, closing);
  closing.then(() => { if (devices.get(deviceId) === closing) devices.delete(deviceId); });
  return closing;
}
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
  let foundHandler; let notifyHandler; let stateHandler; let scanTimer; let cancelScan;
  let phase = '检查授权'; const pending = new Set();
  const owner = { close, isClosed: () => closed };
  const startedAt = Date.now(); let receivedFrames = 0, writtenFrames = 0;
  const alive = () => { if (closed) throw new Error('连接已取消'); };
  function operation(name, options = {}, timeout = 6000) {
    alive();
    return new Promise((resolve, reject) => {
      let finished = false;
      const complete = (error, value) => { if (finished) return; finished = true; clearTimeout(timer); pending.delete(cancel); error ? reject(error) : resolve(value); };
      const cancel = () => complete(new Error('连接已取消'));
      const timer = setTimeout(() => complete(new Error('蓝牙操作等待超时，正在重新连接')), timeout);
      pending.add(cancel);
      call(api, name, options).then(value => {
        // 取消过程中，系统可能稍后才完成建立连接，仍需释放这次连接。
        if (closed && name === 'createBLEConnection') releaseDevice(api, options.deviceId, owner, true);
        if (closed && name === 'startBluetoothDevicesDiscovery') call(api, 'stopBluetoothDevicesDiscovery').catch(() => {});
        complete(null, value);
      }, error => complete(error));
    });
  }
  function pause(milliseconds) {
    return new Promise((resolve, reject) => {
      const cancel = () => { clearTimeout(timer); pending.delete(cancel); reject(new Error('连接已取消')); };
      const timer = setTimeout(() => { pending.delete(cancel); resolve(); }, milliseconds); pending.add(cancel);
    });
  }
  function close() {
    if (closed) return; closed = true; clearTimeout(scanTimer);
    if (cancelScan) { cancelScan(); cancelScan = null; }
    for (const cancel of Array.from(pending)) cancel();
    if (foundHandler) api.offBluetoothDeviceFound(foundHandler);
    if (notifyHandler) api.offBLECharacteristicValueChange(notifyHandler);
    if (stateHandler) api.offBLEConnectionStateChange(stateHandler);
    call(api, 'stopBluetoothDevicesDiscovery').catch(() => {});
    if (deviceId && owner.claimed) releaseDevice(api, deviceId, owner);
  }
  function report(error) {
    if (closed) return;
    console.warn('蓝牙连接诊断：' + JSON.stringify({ 阶段: phase, 错误码: error && error.errCode,
      原因: error instanceof Error ? error.message : error && error.errMsg || '微信蓝牙接口失败',
      持续毫秒: Date.now() - startedAt, 接收帧: receivedFrames, 写入帧: writtenFrames }));
    close();
    if (!(error instanceof Error)) {
      if (error && (error.errCode === 10001 || error.state === 3)) error = new BluetoothPermissionError('微信无法访问蓝牙，请检查手机蓝牙开关与微信的系统权限', 'systemDenied');
      else error = new Error('蓝牙连接失败，请检查电脑 BLE 服务与手机授权');
    }
    fail(error);
  }
  const ready = (async () => {
    await ensureBluetooth(api, call); alive();
    phase = '初始化蓝牙'; await operation('openBluetoothAdapter', { mode: 'central' }); alive();
    phase = '发现电脑';
    deviceId = await new Promise((resolve, reject) => {
      cancelScan = () => reject(new Error('连接已取消'));
      foundHandler = event => {
        const found = (event.devices || []).find(device => device.deviceId && device.connectable !== false && serviceUuids(device).includes(normalizeUuid(config.bleService)));
        if (found && !closed) { clearTimeout(scanTimer); api.offBluetoothDeviceFound(foundHandler); foundHandler = null; cancelScan = null; resolve(found.deviceId); }
      };
      api.onBluetoothDeviceFound(foundHandler);
      scanTimer = setTimeout(() => reject(new Error('未发现电脑，请确认电脑 BLE 服务可用')), scanDuration);
      // 服务 UUID 也可能只出现在 ServiceData，交给同一识别逻辑核对，避免系统过滤漏掉广播。
      operation('startBluetoothDevicesDiscovery', { allowDuplicatesKey: true, powerLevel: 'high' }).catch(reject);
    }); alive();
    await operation('stopBluetoothDevicesDiscovery'); alive();
    await claimDevice(api, deviceId, owner); alive();
    stateHandler = event => { if (event.deviceId === deviceId && !event.connected) { phase = '连接状态'; report(new Error('蓝牙连接已断开')); } };
    api.onBLEConnectionStateChange(stateHandler);
    phase = '连接电脑'; await operation('createBLEConnection', { deviceId, timeout: 6000 });
    if (closed) { releaseDevice(api, deviceId, owner); return; }
    // 安卓协商后，电脑可使用更大的通知帧；不支持时继续使用最小 MTU。
    if (typeof api.setBLEMTU === 'function') { phase = '协商通知长度'; try { const result = await operation('setBLEMTU', { deviceId, mtu: 185 }, 2000);
      console.info('蓝牙连接诊断：' + JSON.stringify({ 阶段: phase, MTU: result.mtu || '已申请' }));
    } catch (_) { alive(); } }
    phase = '读取电脑服务'; const services = await operation('getBLEDeviceServices', { deviceId }); alive();
    const service = services.services.find(value => value.uuid.toLowerCase() === config.bleService);
    if (!service) throw new Error('电脑 BLE 服务不匹配');
    const result = await operation('getBLEDeviceCharacteristics', { deviceId, serviceId: service.uuid }); alive();
    const write = result.characteristics.find(value => value.uuid.toLowerCase() === config.bleWrite && value.properties.write);
    const notify = result.characteristics.find(value => value.uuid.toLowerCase() === config.bleNotify && (value.properties.notify || value.properties.indicate));
    if (!write || !notify) throw new Error('电脑 BLE 服务不完整，请更新电脑端');
    notifyHandler = event => {
      if (closed || event.deviceId !== deviceId || event.serviceId.toLowerCase() !== config.bleService || event.characteristicId.toLowerCase() !== config.bleNotify) return;
      receivedFrames++;
      try { const bytes = reassembler.accept(event.value); if (bytes) receive(B.buffer(bytes)); } catch (error) { phase = '分片重组'; report(error); }
    };
    api.onBLECharacteristicValueChange(notifyHandler);
    const subscriptionType = notify.properties.indicate ? 'indication' : 'notification';
    phase = '订阅通知'; await operation('notifyBLECharacteristicValueChange', { deviceId, serviceId: service.uuid, characteristicId: notify.uuid, state: true, type: subscriptionType }); alive();
    console.info('蓝牙连接诊断：' + JSON.stringify({ 阶段: phase, 模式: subscriptionType === 'indication' ? '指示' : '通知' }));
    // 微信文档说明部分安卓机型订阅后立即写入会返回 10008。
    await pause(200); alive();
    return { deviceId, serviceId: service.uuid, characteristicId: write.uuid };
  })();
  async function transmit(bytes, options) {
    alive(); phase = '消息写入';
    for (const frame of fragment(bytes, id++ & 65535)) {
      alive(); await operation('writeBLECharacteristicValue', Object.assign({}, options, { value: B.buffer(frame), writeType: 'write' }));
      writtenFrames++;
    }
  }
  // hello、认证和连接申请共用消息队列，防止分片交叉或并行 GATT 写入。
  let queuedWrites = 0;
  let writes = ready.then(options => { if (options && !closed) return transmit(B.utf8('{"type":"hello"}\n'), options); });
  writes.catch(report);
  function write(bytes) {
    if (queuedWrites >= 32) {
      const error = new Error('蓝牙写入队列繁忙，请重新连接'); report(error);
      const rejected = Promise.reject(error); rejected.catch(() => {}); return rejected;
    }
    queuedWrites++;
    writes = writes.then(async () => { const options = await ready; alive(); return transmit(bytes, options); }).finally(() => { queuedWrites--; });
    writes.catch(report); return writes;
  }
  return { write, close };
}
module.exports = { call, tcp, ble, claimDevice, releaseDevice };
