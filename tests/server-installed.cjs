'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const https = require('node:https');
const crypto = require('node:crypto');
const { SecureClient, parsePairing } = require('../miniprogram/lib/protocol');
let passed = 0;
async function check(name, action) { const result = await action(); passed++; console.log('通过：' + name); return result; }
function secureRequest(pairing, path, authenticated = true) {
  return new Promise((resolve, reject) => {
    const request = https.request({ hostname: pairing.host, port: pairing.port, path, method: 'GET', rejectUnauthorized: false,
      agent: false, headers: authenticated ? { Authorization: 'Bearer ' + pairing.token } : {} }, response => {
      const raw = response.socket.getPeerCertificate().raw;
      if (!raw || crypto.createHash('sha256').update(raw).digest('hex') !== pairing.certificate) {
        response.destroy(); reject(new Error('已安装服务端证书与配对信息不一致')); return;
      }
      const chunks = []; response.on('data', bytes => chunks.push(bytes)); response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks) }));
    });
    request.setTimeout(10000, () => request.destroy(new Error('HTTPS 请求超时'))); request.on('error', reject); request.end();
  });
}
function receive(pairing, wrongKey = false) {
  return new Promise((resolve, reject) => {
    const values = []; const configuration = parsePairing(JSON.stringify(pairing));
    if (wrongKey) configuration.token = Buffer.alloc(32, 99).toString('base64');
    const socket = net.connect(configuration.miniProgram.port, configuration.host);
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('已安装 TCP 服务未持续输出有效数据')); }, 45000);
    const client = new SecureClient(configuration, async length => new Uint8Array(crypto.randomBytes(length)), bytes => socket.write(bytes), snapshot => {
      if (wrongKey) { clearTimeout(timer); socket.destroy(); reject(new Error('错误密钥获得了监控数据')); return; }
      if (!Number.isFinite(snapshot.cpu.usage) || !Number.isFinite(snapshot.memory.used)) return;
      values.push(snapshot);
      if (values.length === 2) { clearTimeout(timer); socket.destroy(); resolve(values); }
    });
    socket.on('data', bytes => { try { client.feed(bytes).catch(error => { clearTimeout(timer); socket.destroy(); reject(error); }); }
      catch (error) { clearTimeout(timer); socket.destroy(); reject(error); } });
    socket.on('error', error => { clearTimeout(timer); reject(error); });
    socket.on('close', () => { clearTimeout(timer); client.close(); if (wrongKey) resolve([]); else if (values.length < 2) reject(new Error('TCP 数据流提前结束')); });
  });
}
async function main() {
  const expected = JSON.parse(fs.readFileSync('artifacts/local-server-install.json', 'utf8'));
  const installed = JSON.parse(fs.readFileSync('artifacts/local-server-install-result.json', 'utf8').replace(/^\uFEFF/, ''));
  await check('系统安装版本、程序文件和原配对配置验证完成', () => { assert.equal(installed.status, 'installed'); assert.equal(installed.installedVersion, expected.version);
    assert.equal(installed.pairingPreserved, true); assert.equal(installed.startMenuVerified, true); assert.equal(installed.startupPreserved, true); });
  const health = await check('当前运行的服务端为本地构建最新版本', async () => {
    const response = await fetch('http://127.0.0.1:47630/api/health'); assert.equal(response.status, 200);
    const value = await response.json(); assert.equal(value.version, expected.version); return value;
  });
  const local = await (await fetch('http://127.0.0.1:47630/api/local-config')).json(); const pairing = local.pairing;
  await check('电脑端二维码接口可用并包含新增小程序协议', async () => {
    assert.equal(pairing.miniProgram.transportProtocol, 2); assert.equal(pairing.miniProgram.port, 47633);
    const response = await fetch('http://127.0.0.1:47630/api/qr'); assert.equal(response.status, 200);
    const bytes = new Uint8Array(await response.arrayBuffer()); assert.deepEqual(Array.from(bytes.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  });
  const values = await check('已安装服务端通过加密 TCP 持续输出真实指标', async () => {
    const snapshots = await receive(pairing); assert.ok(snapshots[1].sequence > snapshots[0].sequence);
    assert.ok(snapshots[1].timestamp > snapshots[0].timestamp); assert.equal(snapshots[1].serverId, pairing.serverId); return snapshots;
  });
  await check('已安装 TCP 服务拒绝错误配对密钥', async () => { assert.deepEqual(await receive(pairing, true), []); });
  await check('既有 HTTPS 客户端接口和证书固定继续可用', async () => {
    const response = await secureRequest(pairing, '/api/snapshot'); assert.equal(response.status, 200);
    const snapshot = JSON.parse(response.body); assert.equal(snapshot.protocol, 1); assert.equal(snapshot.serverId, pairing.serverId);
  });
  await check('未认证请求和远程本机配对接口仍被拒绝', async () => {
    assert.equal((await secureRequest(pairing, '/api/snapshot', false)).status, 401);
    assert.equal((await secureRequest(pairing, '/api/local-config')).status, 404);
  });
  const latest = values[1];
  fs.writeFileSync('artifacts/local-server-verification.json', JSON.stringify({ passed, verifiedAt: new Date().toISOString(),
    version: health.version, installDirectory: installed.installDirectory, pairingPreserved: true, tcpPort: pairing.miniProgram.port,
    cpuName: latest.cpu.name, cpuUsage: latest.cpu.usage, cpuTemperature: latest.cpu.temperature, gpuTemperature: latest.gpu && latest.gpu.temperature,
    memoryUsed: latest.memory.used, legacyBluetoothAvailable: health.bluetoothAvailable, transportScope: '同机连接真实局域网地址；未代替手机微信真机验收' }, null, 2));
  console.log('已安装最新服务端验证完成：' + passed + ' 项。');
}
main().catch(error => { console.error('已安装服务端验证失败：' + error.message); process.exitCode = 1; });
