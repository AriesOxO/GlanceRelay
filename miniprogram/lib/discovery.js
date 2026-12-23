'use strict';
const B = require('./bytes');
const { ensureBluetooth } = require('./bluetooth-permission');
const { call, claimDevice, releaseDevice } = require('./transports');
const { normalizeUuid, serviceUuids, discoverService, hasProductCharacteristics, scanDuration } = require('./ble-advertisement');
class Discovery {
  constructor(api, update) { this.api = api; this.update = update; this.generation = 0; }
  stop() {
    this.generation++; clearTimeout(this.timer);
    if (this.cancelProbe) { this.cancelProbe(); this.cancelProbe = null; }
    if (this.socket) this.socket.close(); this.socket = null;
    if (this.handler) { this.api.offBluetoothDeviceFound(this.handler); this.handler = null; call(this.api, 'stopBluetoothDevicesDiscovery').catch(() => {}); }
  }
  async verifyDevice(device, generation) {
    let closed = false; const pending = new Set();
    const owner = { close: () => cleanup(), isClosed: () => closed || generation !== this.generation };
    const cleanup = () => {
      if (closed) return; closed = true; for (const cancel of Array.from(pending)) cancel();
      if (owner.claimed) releaseDevice(this.api, device.deviceId, owner);
    };
    this.cancelProbe = cleanup;
    const operation = (name, options) => new Promise((resolve, reject) => {
      let finished = false;
      const complete = (error, value) => { if (finished) return; finished = true; clearTimeout(timer); pending.delete(cancel); error ? reject(error) : resolve(value); };
      const cancel = () => complete(new Error('发现已取消'));
      const timer = setTimeout(() => complete(new Error('服务核对超时')), 2500); pending.add(cancel);
      call(this.api, name, options).then(value => {
        if (finished && name === 'createBLEConnection') releaseDevice(this.api, device.deviceId, owner, true);
        complete(null, value);
      }, error => complete(error));
    });
    try {
      await claimDevice(this.api, device.deviceId, owner);
      if (closed || generation !== this.generation) return '';
      await operation('createBLEConnection', { deviceId: device.deviceId, timeout: 2500 });
      if (closed || generation !== this.generation) return '';
      const result = await operation('getBLEDeviceServices', { deviceId: device.deviceId });
      if (closed || generation !== this.generation) return '';
      const advertised = serviceUuids(device);
      for (const service of (result.services || []).filter(value => advertised.includes(normalizeUuid(value.uuid))).slice(0, 4)) {
        const result = await operation('getBLEDeviceCharacteristics', { deviceId: device.deviceId, serviceId: service.uuid });
        if (closed || generation !== this.generation) return '';
        if (hasProductCharacteristics(result.characteristics || [])) return normalizeUuid(service.uuid);
      }
    } catch (_) { }
    finally { cleanup(); if (this.cancelProbe === cleanup) this.cancelProbe = null; }
    return '';
  }
  async start(transport = 'wifi', savedService) {
    this.stop(); const generation = this.generation, devices = new Map();
    const changed = (scanning, message) => { if (generation === this.generation) this.update({ scanning, message, devices: Array.from(devices.values()) }); };
    changed(true, transport === 'bluetooth' ? '正在发现附近蓝牙设备…' : '正在发现同一局域网的电脑…');
    try {
      if (transport === 'bluetooth') {
        await ensureBluetooth(this.api, call); if (generation !== this.generation) return;
        await call(this.api, 'openBluetoothAdapter', { mode: 'central' }); if (generation !== this.generation) return;
        const queue = [], checked = new Set(); let probing = false;
        const addDevice = (device, service) => {
          if (generation !== this.generation) return;
          devices.set(device.deviceId, { id: device.deviceId, name: device.localName || device.name || '屏脉电脑', bleService: service, transport: 'bluetooth' });
          changed(true, '已发现屏脉电脑，点击后可申请连接');
        };
        const probe = async () => {
          if (probing) return; probing = true;
          try {
            while (queue.length && generation === this.generation) {
              const device = queue.shift(); const service = await this.verifyDevice(device, generation);
              if (service) addDevice(device, service);
            }
          } finally { probing = false; }
        };
        this.handler = event => {
          if (generation !== this.generation) return;
          for (const device of event.devices || []) {
            const previous = devices.get(device.deviceId);
            const service = discoverService(device, savedService) || discoverService(device, previous && previous.bleService);
            if (service) { addDevice(device, service); continue; }
            // 未保存的 UUID 不能单独识别产品，须核对写入和通知特征后才能进入列表。
            if (!device.deviceId || device.connectable === false || !serviceUuids(device).length || checked.has(device.deviceId) || checked.size >= 16) continue;
            checked.add(device.deviceId); queue.push(device);
          }
          changed(true, devices.size ? '已发现屏脉电脑，点击后可申请连接' : '正在发现附近的屏脉电脑…');
          probe();
        };
        this.api.onBluetoothDeviceFound(this.handler);
        await call(this.api, 'startBluetoothDevicesDiscovery', { allowDuplicatesKey: true, powerLevel: 'high' });
        if (generation !== this.generation) {
          if (!this.handler) call(this.api, 'stopBluetoothDevicesDiscovery').catch(() => {});
          return;
        }
      } else {
        if (!this.api.createUDPSocket) throw new Error('当前微信版本不支持发现电脑，请升级微信或扫码');
        const socket = this.api.createUDPSocket(); this.socket = socket;
        socket.onMessage(event => {
          if (generation !== this.generation) return;
          try {
            if (event.message.byteLength > 8192) return;
            const value = JSON.parse(B.text(new Uint8Array(event.message))); const host = event.remoteInfo.address;
            if (value.protocol !== 1 || typeof value.serverId !== 'string' || value.serverId.length > 128 || !/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host)) return;
            if (!['windows', 'macos'].includes(value.os) || value.pairingRequestProtocol !== 1 || value.miniProgramPort !== 47633) return;
            devices.set(value.serverId, { id: value.serverId, serverId: value.serverId, name: String(value.name || '我的电脑').slice(0, 64), host, miniProgramPort: value.miniProgramPort, transport: 'wifi' });
            changed(true, '已发现电脑，点击后可申请连接');
          } catch (_) { }
        });
        socket.onError(() => { this.stop(); this.update({ scanning: false, message: '发现失败，请检查局域网连接或扫码', devices: [] }); });
        socket.bind(); socket.send({ address: '255.255.255.255', port: 47632, message: 'PULSEDESK_DISCOVER_V1', setBroadcast: true });
      }
      if (generation !== this.generation) return;
      this.timer = setTimeout(() => {
        changed(false, devices.size ? '选择电脑并申请连接，等待电脑端确认' : transport === 'bluetooth'
          ? '未发现屏脉电脑，请确认电脑端已更新、BLE 服务正在运行且电脑在附近；也可扫码'
          : '未发现电脑，请确认电脑端已更新并与手机处于同一局域网；也可扫码');
        this.stop();
      }, transport === 'bluetooth' ? scanDuration : 4000);
    } catch (error) { if (generation === this.generation) { this.stop(); this.update({ scanning: false, message: error.message || '发现电脑失败，请重试', devices: [] }); } }
  }
}
module.exports = { Discovery };
