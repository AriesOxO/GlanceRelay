'use strict';
const B = require('./bytes');
const { ensureBluetooth } = require('./bluetooth-permission');
const { call } = require('./transports');
class Discovery {
  constructor(api, update) { this.api = api; this.update = update; this.generation = 0; }
  stop() {
    this.generation++; clearTimeout(this.timer);
    if (this.socket) this.socket.close(); this.socket = null;
    if (this.handler) { this.api.offBluetoothDeviceFound(this.handler); this.handler = null; call(this.api, 'stopBluetoothDevicesDiscovery').catch(() => {}); }
  }
  async start(transport = 'wifi') {
    this.stop(); const generation = this.generation, devices = new Map();
    const changed = (scanning, message) => { if (generation === this.generation) this.update({ scanning, message, devices: Array.from(devices.values()) }); };
    changed(true, transport === 'bluetooth' ? '正在发现附近蓝牙设备…' : '正在发现同一局域网的电脑…');
    try {
      if (transport === 'bluetooth') {
        await ensureBluetooth(this.api, call); if (generation !== this.generation) return;
        await call(this.api, 'openBluetoothAdapter', { mode: 'central' }); if (generation !== this.generation) return;
        this.handler = event => {
          for (const device of event.devices || []) {
            const service = (device.advertisServiceUUIDs || []).find(value => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value));
            if (!service || !device.deviceId) continue;
            devices.set(device.deviceId, { id: device.deviceId, name: device.name || device.localName || '附近蓝牙设备', bleService: service.toLowerCase(), transport: 'bluetooth' });
          }
          changed(true, '选择你的电脑，连接时会核对屏脉蓝牙服务');
        };
        this.api.onBluetoothDeviceFound(this.handler);
        await call(this.api, 'startBluetoothDevicesDiscovery', { allowDuplicatesKey: false });
      } else {
        if (!this.api.createUDPSocket) throw new Error('当前微信版本不支持发现电脑，请升级微信或扫码');
        const socket = this.api.createUDPSocket(); this.socket = socket;
        socket.onMessage(event => {
          if (generation !== this.generation) return;
          try {
            if (event.message.byteLength > 8192) return;
            const value = JSON.parse(B.text(new Uint8Array(event.message))); const host = event.remoteInfo.address;
            if (value.protocol !== 1 || typeof value.serverId !== 'string' || value.serverId.length > 128 || !/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host)) return;
            if (value.os !== 'windows' || value.pairingRequestProtocol !== 1 || value.miniProgramPort !== 47633) return;
            devices.set(value.serverId, { id: value.serverId, serverId: value.serverId, name: String(value.name || '我的电脑').slice(0, 64), host, miniProgramPort: value.miniProgramPort, transport: 'wifi' });
            changed(true, '已发现电脑，点击后可申请连接');
          } catch (_) { }
        });
        socket.onError(() => { this.stop(); this.update({ scanning: false, message: '发现失败，请检查局域网连接或扫码', devices: [] }); });
        socket.bind(); socket.send({ address: '255.255.255.255', port: 47632, message: 'PULSEDESK_DISCOVER_V1', setBroadcast: true });
      }
      if (generation !== this.generation) return;
      this.timer = setTimeout(() => { changed(false, devices.size ? '选择电脑并申请连接，等待电脑端确认' : '未发现电脑，请确认电脑端已更新并与手机处于同一局域网；也可扫码'); this.stop(); }, 4000);
    } catch (error) { if (generation === this.generation) { this.stop(); this.update({ scanning: false, message: error.message || '发现电脑失败，请重试', devices: [] }); } }
  }
}
module.exports = { Discovery };
