'use strict';
const C = require('../../lib/core');
const D = require('../../lib/dashboard');
const { parsePairing } = require('../../lib/protocol');
const { Connection } = require('../../lib/connection');
const { ensureBluetooth, getBluetoothPermission } = require('../../lib/bluetooth-permission');
const { call } = require('../../lib/transports');
const { Discovery } = require('../../lib/discovery');
const { PairingRequest } = require('../../lib/pairing-request');
const pairingKey = 'glancerelay-pairing-v2'; const settingsKey = 'glancerelay-settings';
Page({
  data: Object.assign({ state: 'offline', message: '请先配对电脑', name: '我的电脑', host: '', hasPairing: false, showSettings: false,
    settings: D.settings(), settingsTab: 'connection', showPairingInput: false, pairingInput: '', flipped: {}, showPrivacy: false, rest: false, dim: false, shift: '0px,0px',
    scanning: false, discoveredDevices: [], discoveryMessage: '发现电脑后可申请连接，二维码是快捷方式。', showPairingRequest: false, pairingRequestState: '', pairingRequestMessage: '', pairingRequestCode: '',
    clock: '', updated: '尚未收到数据', screenStyle: '', headerStyle: '', bluetoothPermissionState: 'checking',
    bluetoothPermissionTitle: '正在检查蓝牙权限', bluetoothPermissionMessage: '首次进入将自动申请，用于连接附近的电脑。', bluetoothPermissionAction: '', cardOptions: [
      { type: 'cpu', title: '处理器' }, { type: 'gpu', title: '显卡' }, { type: 'memory', title: '内存' },
      { type: 'network', title: '网络' }, { type: 'disks', title: '磁盘' }, { type: 'processes', title: '活跃进程' }] }, D.view(null)),
  onLoad() {
    this.history = new C.History(); this.receivedAt = null; this.lastTouch = Date.now(); this.resolvers = []; this.unloaded = false; this.pageReady = false;
    this.keepScreen = new D.KeepScreen(wx, message => { if (this.foreground && !this.unloaded) this.toast(message); });
    let preferences; let pairing;
    try { preferences = wx.getStorageSync(settingsKey); const saved = wx.getStorageSync(pairingKey); if (saved) pairing = parsePairing(JSON.stringify(saved)); }
    catch (_) { this.setData({ message: '保存的配对信息不可用，请重新配对', state: 'error' }); }
    this.setData({ settings: D.settings(preferences) });
    this.connection = new Connection(wx, (state, message) => this.setData({ state, message }), (sample, kind) => this.acceptSample(sample, kind));
    this.discovery = new Discovery(wx, result => { if (!this.unloaded) this.setData({ scanning: result.scanning, discoveryMessage: result.message, discoveredDevices: result.devices }); });
    this.pairingRequest = new PairingRequest(wx, result => {
      if (!this.unloaded) this.setData({ pairingRequestState: result.state, pairingRequestMessage: result.message, pairingRequestCode: result.code || '', showPairingRequest: result.state !== 'approved' });
    }, pairing => {
      if (!this.foreground || this.unloaded) return;
      const settings = D.settings(Object.assign({}, this.data.settings, { mode: this.selectedDevice.transport || 'auto' }));
      wx.setStorageSync(settingsKey, settings); this.setData({ settings }); this.savePairing(JSON.stringify(pairing));
    });
    if (pairing) { this.pairing = pairing; this.setData({ name: pairing.name, host: pairing.host, hasPairing: true }); this.connection.configure(pairing, this.data.settings.mode); }
    this.privacyHandler = resolve => {
      if (!this.foreground || this.unloaded) return resolve({ event: 'disagree' });
      this.resolvers.push(resolve); this.setData({ showPrivacy: true }); resolve({ event: 'exposureAuthorization' });
    };
    if (wx.onNeedPrivacyAuthorization) wx.onNeedPrivacyAuthorization(this.privacyHandler);
  },
  onShow() {
    this.foreground = true; this.updateLayout(); this.wake();
    if (!this.bluetoothAttempted) this.requestBluetoothAuthorization(); else this.refreshBluetoothPermission();
    this.connection.show(); this.applyScreen();
    clearInterval(this.ticker); this.tick(); this.ticker = setInterval(() => this.tick(), 1000);
  },
  onReady() { this.pageReady = true; this.setData({}, () => { this.applyScreen(); this.drawCharts(); }); },
  onHide() {
    this.foreground = false; clearInterval(this.ticker); this.connection.hide(); this.rejectPrivacy();
    this.discovery.stop(); this.pairingRequest.stop(); this.setData({ scanning: false, showPairingRequest: false });
    this.keepScreen.hide(this.pageReady);
  },
  onUnload() { this.unloaded = true; this.foreground = false; this.keepScreen.hide(this.pageReady); clearInterval(this.ticker); this.connection.stop(); this.discovery.stop(); this.pairingRequest.stop(); this.rejectPrivacy(); if (wx.offNeedPrivacyAuthorization) wx.offNeedPrivacyAuthorization(this.privacyHandler); },
  onResize() { this.updateLayout(); this.drawCharts(); },
  updateLayout() {
    if (!wx.getWindowInfo || !wx.getMenuButtonBoundingClientRect) return;
    try {
      const info = wx.getWindowInfo(); const menu = wx.getMenuButtonBoundingClientRect();
      const top = Math.max(6, Math.min(32, menu.top - (info.screenTop || 0)));
      const right = Math.max(0, Math.min(160, info.windowWidth - menu.left + 4));
      this.setData({ screenStyle: 'padding-top:' + top + 'px', headerStyle: 'padding-right:' + right + 'px' }, () => this.drawCharts());
    } catch (_) { }
  },
  tick() {
    const now = Date.now(); const date = new Date(now); const old = C.stale(this.receivedAt, now);
    const idle = now - this.lastTouch; const protect = this.data.settings.protection && !this.data.showSettings && !this.data.showPrivacy;
    const shift = Math.floor(now / 60000) % 5 - 2;
    this.setData({ clock: date.getHours().toString().padStart(2, '0') + ':' + date.getMinutes().toString().padStart(2, '0'),
      updated: this.receivedAt === null ? '尚未收到数据' : (old ? '数据已过期 · ' : '更新于 ') + this.time(this.receivedAt),
      rest: protect && idle >= 900000, dim: protect && idle >= 300000, shift: protect ? shift + 'px,' + (-shift) + 'px' : '0px,0px' });
    if (old !== this.data.stale) this.setData(D.view(this.latest, old), () => this.drawCharts());
  },
  acceptSample(sample) {
    if (!this.history.append(sample)) return;
    this.latest = sample; this.receivedAt = Date.now(); this.setData(Object.assign(D.view(sample), {
      updated: '更新于 ' + this.time(this.receivedAt) }), () => this.drawCharts());
  },
  time(at) { const date = new Date(at); return [date.getHours(), date.getMinutes(), date.getSeconds()].map(value => String(value).padStart(2, '0')).join(':'); },
  showNotices() { if (this.data.notices) wx.showModal({ title: '采集提示', content: this.data.notices, showCancel: false }); },
  wake() { this.lastTouch = Date.now(); this.setData({ rest: false, dim: false }); },
  openSettings() { this.wake(); this.setData({ showSettings: true }); },
  closeSettings() { this.wake(); this.setData({ showSettings: false, pairingInput: '', showPairingInput: false }, () => this.drawCharts()); },
  selectSettingsTab(event) { this.wake(); this.setData({ settingsTab: event.currentTarget.dataset.tab }); },
  openPairingInput() { this.wake(); this.setData({ showSettings: true, settingsTab: 'connection', showPairingInput: true }); },
  togglePairingInput() { this.wake(); this.setData({ showPairingInput: !this.data.showPairingInput, pairingInput: '' }); },
  toggleConnection() { if (['connected', 'connecting', 'reconnecting'].includes(this.data.state)) this.disconnect(); else this.reconnect(); },
  discoverWifi() { this.wake(); this.setData({ showSettings: true, settingsTab: 'connection' }); this.discovery.start('wifi'); },
  discoverBluetooth() { this.wake(); this.setData({ showSettings: true, settingsTab: 'connection' }); this.discovery.start('bluetooth', this.pairing && this.pairing.miniProgram.bleService); },
  requestDiscovered(event) {
    this.wake(); this.selectedDevice=this.data.discoveredDevices.find(device=>device.id===event.currentTarget.dataset.id);if(!this.selectedDevice)return;
    if(this.pairing&&this.data.state!=='error'&&(this.selectedDevice.serverId===this.pairing.serverId||this.selectedDevice.bleService===this.pairing.miniProgram.bleService)) {
      try { const pairing=Object.assign({},this.pairing,{host:this.selectedDevice.host||this.pairing.host}),settings=D.settings(Object.assign({},this.data.settings,{mode:this.selectedDevice.transport}));
        wx.setStorageSync(pairingKey,pairing);wx.setStorageSync(settingsKey,settings);this.pairing=pairing;this.discovery.stop();
        this.setData({settings,host:pairing.host,scanning:false,discoveredDevices:[],showSettings:false,discoveryMessage:'已选择保存的电脑，正在重新连接'});this.connection.configure(pairing,settings.mode);
      }catch(_){this.toast('连接设置保存失败，请重试');}return;
    }
    this.startPairingRequest();
  },
  startPairingRequest() { if (this.selectedDevice) { this.discovery.stop(); this.setData({ scanning: false, showPairingRequest: true }); this.pairingRequest.start(this.selectedDevice); } },
  cancelPairingRequest() { this.pairingRequest.stop(); this.setData({ showPairingRequest: false }); },
  flipCard(event) { this.wake(); const type = event.currentTarget.dataset.type; this.setData({ ['flipped.' + type]: !this.data.flipped[type] }, () => this.drawCharts()); },
  scan() {
    this.wake(); wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: result => this.savePairing(result.result),
      fail: error => { if (!String(error.errMsg).includes('cancel')) this.toast('扫码失败，请检查相机权限或粘贴配对信息'); } });
  },
  inputPairing(event) { this.setData({ pairingInput: event.detail.value }); },
  saveInput() { this.savePairing(this.data.pairingInput); },
  savePairing(input) {
    try {
      const pairing = parsePairing(input); wx.setStorageSync(pairingKey, pairing); this.pairing = pairing;
      this.latest = null; this.receivedAt = null; this.history = new C.History();
      this.setData(Object.assign({ name: pairing.name, host: pairing.host, hasPairing: true, pairingInput: '', showPairingInput: false, showSettings: false, discoveredDevices: [], discoveryMessage: '发现其他电脑后可申请连接' }, D.view(null)));
      this.connection.configure(pairing, this.data.settings.mode); this.toast('配对信息已保存');
    } catch (error) { this.toast(error.fatal ? error.message : '保存失败，请重试'); }
  },
  reconnect() { this.wake(); if (!this.pairing) return this.openSettings(); this.connection.reconnect(); },
  disconnect() { this.wake(); this.connection.disconnect(); this.receivedAt = null; this.setData(D.view(null, true)); },
  forget() {
    wx.showModal({ title: '忘记这台电脑？', content: '下次连接时需要重新扫描配对二维码。', confirmText: '忘记电脑',
      success: result => { if (!result.confirm) return;
        try { wx.removeStorageSync(pairingKey); this.connection.forget(); this.pairing = null; this.latest = null; this.receivedAt = null; this.history = new C.History();
          this.setData(Object.assign({ name: '我的电脑', host: '', hasPairing: false, message: '请先配对电脑' }, D.view(null))); }
        catch (_) { this.toast('删除配对信息失败，请重试'); }
      } });
  },
  preference(event) {
    this.wake(); const key = event.currentTarget.dataset.key; const input = Object.assign({}, this.data.settings);
    if (key === 'visible') input.visible = Object.assign({}, input.visible, { [event.currentTarget.dataset.type]: event.detail.value });
    else input[key] = event.detail.value;
    const next = D.settings(input);
    try { wx.setStorageSync(settingsKey, next); this.setData({ settings: next }, () => { this.drawCharts(); if (key === 'keepScreenOn') this.applyScreen(); });
      if (key === 'mode' && this.pairing) this.connection.configure(this.pairing, next.mode); }
    catch (_) { this.toast('设置保存失败，请重试'); }
  },
  applyScreen() { if (this.pageReady && this.foreground && !this.unloaded) this.keepScreen.show(this.data.settings.keepScreenOn); },
  setBluetoothPermission(error) {
    if (this.unloaded) return;
    const states = {
      miniDenied: ['蓝牙权限未开启', '允许后可连接附近的电脑，Wi-Fi 连接仍可使用。', '去开启'],
      systemDenied: ['微信无法访问蓝牙', '请在手机系统设置中允许微信访问蓝牙或附近设备。', '去开启'],
      bluetoothDisabled: ['手机蓝牙已关闭', '在手机控制中心开启蓝牙后，点击重试。', '重试'],
      privacyDenied: ['尚未同意隐私指引', '同意后可继续申请蓝牙权限，Wi-Fi 连接仍可使用。', '继续授权'],
      privacyDeclarationMissing: ['蓝牙暂不可用', '当前小程序尚未完成蓝牙用途声明，可先使用 Wi-Fi 连接。', ''],
      permissionCheckFailed: ['暂时无法检查蓝牙', '请稍后重试，Wi-Fi 连接仍可使用。', '重试'],
      unknown: ['蓝牙尚未授权', '允许后可连接附近的电脑。', '继续授权']
    };
    const code = error ? error.code || 'permissionCheckFailed' : 'granted';
    const status = error ? states[code] || states.permissionCheckFailed : ['蓝牙权限已开启', '已允许连接附近的电脑。', ''];
    this.setData({ bluetoothPermissionState: code, bluetoothPermissionTitle: status[0], bluetoothPermissionMessage: status[1], bluetoothPermissionAction: status[2] });
  },
  requestBluetoothAuthorization(retry = false) {
    if (this.bluetoothRequest) return this.bluetoothRequest;
    this.bluetoothAttempted = true;
    this.setData({ bluetoothPermissionState: 'checking', bluetoothPermissionTitle: '正在检查蓝牙权限', bluetoothPermissionAction: '' });
    this.bluetoothRequest = ensureBluetooth(wx, call, { retry }).then(() => this.setBluetoothPermission(), error => this.setBluetoothPermission(error))
      .finally(() => { this.bluetoothRequest = null; });
    return this.bluetoothRequest;
  },
  async refreshBluetoothPermission(resume = false) {
    if (this.bluetoothRequest) return this.bluetoothRequest;
    try {
      const granted = await getBluetoothPermission(wx, call);
      if (this.unloaded) return;
      if (granted) {
        this.setBluetoothPermission();
        if (resume && this.foreground && this.pairing && this.data.settings.mode !== 'wifi') this.connection.reconnect();
      } else if (['granted', 'checking'].includes(this.data.bluetoothPermissionState)) this.setBluetoothPermission({ code: 'unknown' });
    } catch (error) { this.setBluetoothPermission(error); }
  },
  resolveBluetoothPermission() {
    this.wake();
    const state = this.data.bluetoothPermissionState;
    // 权限设置必须在点击回调中直接打开，不能放在异步检查之后。
    if (state === 'miniDenied') return wx.openSetting({ success: () => this.refreshBluetoothPermission(true), fail: () => this.toast('暂时无法打开权限设置') });
    if (state === 'systemDenied') {
      if (!wx.openAppAuthorizeSetting) return this.toast('请在手机系统设置中允许微信访问蓝牙或附近设备');
      return wx.openAppAuthorizeSetting({ success: () => this.refreshBluetoothPermission(true), fail: () => this.toast('请在手机系统设置中检查微信权限') });
    }
    return this.requestBluetoothAuthorization(true).then(() => {
      if (this.foreground && this.pairing && this.data.bluetoothPermissionState === 'granted' && this.data.settings.mode !== 'wifi') this.connection.reconnect();
    });
  },
  toast(title) { wx.showToast({ title, icon: 'none', duration: 3000 }); },
  agreePrivacy() { const pending = this.resolvers.splice(0); pending.forEach(resolve => resolve({ buttonId: 'privacy-agree', event: 'agree' })); this.setData({ showPrivacy: false }); },
  rejectPrivacy() { if (!this.resolvers) return; this.resolvers.splice(0).forEach(resolve => resolve({ event: 'disagree' })); this.setData({ showPrivacy: false }); },
  openPrivacy() { wx.openPrivacyContract({ fail: () => this.toast('暂时无法打开隐私指引，请稍后重试') }); },
  drawCharts() {
    if (!this.foreground || this.data.showSettings || !this.history) return;
    const types = ['cpu', 'gpu', 'memory'].filter(type => this.data.settings.visible[type] && !this.data.flipped[type]);
    wx.createSelectorQuery().in(this).selectAll('.trend').fields({ node: true, size: true }).exec(result => {
      if (!this.foreground || !result || !result[0]) return;
      result[0].forEach((item, index) => {
        if (!item.node || !item.width || !item.height || !types[index]) return;
        const canvas = item.node; const ratio = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 1;
        canvas.width = item.width * ratio; canvas.height = item.height * ratio;
        const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio); ctx.clearRect(0, 0, item.width, item.height);
        ctx.strokeStyle = this.data.settings.theme === 'light' ? '#d5dfeb' : '#233043'; ctx.lineWidth = 1;
        for (const y of [item.height * .25, item.height * .75]) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(item.width, y); ctx.stroke(); }
        ctx.globalAlpha = this.data.stale ? .25 : 1; ctx.strokeStyle = { cpu: '#55d6ad', gpu: '#79adff', memory: '#bb98ee' }[types[index]]; ctx.lineWidth = 2;
        for (const group of D.segments(this.history, types[index] + '.usage', item.width, item.height)) {
          ctx.beginPath(); group.forEach((point, i) => i ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke();
        }
      });
    });
  }
});
