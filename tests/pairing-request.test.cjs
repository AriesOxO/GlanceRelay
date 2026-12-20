'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const readline = require('node:readline');
const { PairingCandidate } = require('../miniprogram/lib/pairing-request');
const B = require('../miniprogram/lib/bytes');
const root = path.resolve(__dirname, '..');
const dll = ['tests/bin/Release/net8.0-windows/win-x64/SelfTests.dll', 'tests/bin/Release/net8.0-windows/SelfTests.dll']
  .filter(file => fs.existsSync(file)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let passed = 0;
function check(name, value) { assert.ok(value, name); passed++; console.log('通过：' + name); }
function request(url, method = 'GET', body, headers = {}) {
  return new Promise((resolve, reject) => {
    const text = body ? JSON.stringify(body) : undefined;
    const req = (url.startsWith('https:') ? https : http).request(url, { method, rejectUnauthorized: false, headers: Object.assign({}, headers, text ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } : {}) }, response => {
      let data = ''; response.on('data', chunk => { data += chunk; }); response.on('end', () => { let value; try { value = JSON.parse(data); } catch (_) {} resolve({ status: response.statusCode, value, text: data }); });
    }); req.on('error', reject); req.end(text);
  });
}
function candidate() { return new PairingCandidate(new Uint8Array(crypto.randomBytes(32)), new Uint8Array(crypto.randomBytes(32)), '连接验收手机'); }
async function main() {
  if (!dll) throw new Error('请先构建 SelfTests');
  const child = spawn(path.resolve('.tools/dotnet/dotnet.exe'), [path.resolve(dll), '--pairing-fixture'], { windowsHide: true, stdio: ['pipe','pipe','pipe'] });
  let readyResolve, readyReject; const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; }); const controls = [];
  readline.createInterface({ input: child.stdout }).on('line', line => { try { const value = JSON.parse(line); if (value.fixture) readyResolve(value); if (value.control && controls.length) controls.shift()(); } catch (_) {} });
  child.once('error', readyReject); child.once('exit', () => readyReject(new Error('测试服务提前退出')));
  const control = value => new Promise(resolve => { controls.push(resolve); child.stdin.write(JSON.stringify(value) + '\n'); });
  const sockets = [];
  try {
    const info = await Promise.race([ready, delay(20000).then(() => { throw new Error('测试服务启动超时'); })]);
    const base = 'http://127.0.0.1:' + info.localPort, remote = 'https://127.0.0.1:' + info.lanPort;
    const headers = { Authorization: 'Bearer ' + info.token, 'X-GlanceRelay': 'pairing' };
    check('批准接口拒绝未认证请求', (await request(base + '/api/browser/pairing-requests')).status === 401);
    check('局域网通道不能读取或批准本机申请', (await request(remote + '/api/browser/pairing-requests', 'GET', null, headers)).status === 404);
    check('公开申请拒绝无效公钥', (await request(remote + '/api/pairing/requests', 'POST', { name: '测试', publicKey: 'AA==', nonce: B.base64(new Uint8Array(32)) })).status === 400);
    const client = candidate(), socket = net.connect(info.miniPort, '127.0.0.1'); sockets.push(socket); const messages = [], waiting = [];
    const next = () => messages.length ? Promise.resolve(messages.shift()) : new Promise(resolve => waiting.push(resolve));
    readline.createInterface({ input: socket }).on('line', line => { const value = JSON.parse(line); if (waiting.length) waiting.shift()(value); else messages.push(value); });
    const challenge = await next(); check('小程序 TCP 挑战声明连接申请能力', challenge.pairingRequestProtocol === 1 && challenge.transportProtocol === 2);
    socket.write(JSON.stringify(client.request) + '\n'); const pending = (await next()).request; client.pending(pending);
    const publicBefore = await request(base + '/api/pairing/requests/' + pending.id);
    check('未经电脑同意仅返回公钥与状态，不发放令牌', publicBefore.value.state === 'pending' && publicBefore.value.envelope === null && !publicBefore.text.includes(info.token));
    check('重复提交同一申请保持幂等', (await request(remote + '/api/pairing/requests', 'POST', client.request)).value.id === pending.id);
    check('批准操作必须带额外请求标记', (await request(base + '/api/browser/pairing-requests/' + pending.id, 'POST', { decision: 'approve' }, { Authorization: headers.Authorization })).status === 404);
    check('本机确认可批准申请', (await request(base + '/api/browser/pairing-requests/' + pending.id, 'POST', { decision: 'approve' }, headers)).status === 200);
    const approved = (await next()).request; const value = client.approved(approved);
    check('真实 C# 服务与小程序 P-256 / AES-GCM 配对互通', value.token === info.token && value.serverId === 'pairing-fixture');
    const corrupt = structuredClone(approved), bytes = Buffer.from(corrupt.envelope.ciphertext, 'base64'); bytes[0] ^= 1; corrupt.envelope.ciphertext = bytes.toString('base64');
    assert.throws(() => client.approved(corrupt)); check('篡改的配对密文被拒绝', true);
    const changed = structuredClone(approved); changed.envelope.serverPublicKey = B.base64(candidate().publicKey); assert.throws(() => client.approved(changed)); check('批准时替换服务端公钥被拒绝', true);
    socket.end(); client.close();
    const rejectedClient = candidate(), rejected = (await request(remote + '/api/pairing/requests', 'POST', rejectedClient.request)).value;
    await request(base + '/api/browser/pairing-requests/' + rejected.id, 'POST', { decision: 'reject' }, headers);
    const refused = (await request(remote + '/api/pairing/requests/' + rejected.id)).value;
    check('拒绝申请不发放配对密文', refused.state === 'rejected' && refused.envelope === null); rejectedClient.close();
    const cancelledClient = candidate(), cancelled = (await request(remote + '/api/pairing/requests', 'POST', cancelledClient.request)).value;
    await request(remote + '/api/pairing/requests/' + cancelled.id + '/cancel', 'POST');
    check('手机取消后申请不能再获批准', (await request(base + '/api/browser/pairing-requests/' + cancelled.id, 'POST', { decision: 'approve' }, headers)).status === 409); cancelledClient.close();
    await control({ advance: 61 });
    const expiredClient = candidate(), expired = (await request(remote + '/api/pairing/requests', 'POST', expiredClient.request)).value; await control({ advance: 91 });
    check('到期申请不发放配对密文', (await request(remote + '/api/pairing/requests/' + expired.id)).value.state === 'expired'); expiredClient.close();
    const javaRoot = process.env.JAVA_HOME; if (!javaRoot) throw new Error('缺少 JAVA_HOME');
    const classes = path.resolve('.tools/pairing-java'); fs.mkdirSync(classes, { recursive: true });
    execFileSync(path.join(javaRoot, 'bin/javac.exe'), ['--release','8','-Xlint:-options','-encoding','UTF-8','-d',classes,'android/src/cn/pulsedesk/monitor/PairingCrypto.java','tests/PairingCryptoProbe.java'], { windowsHide: true });
    const probe = spawn(path.join(javaRoot, 'bin/java.exe'), ['-cp',classes,'cn.pulsedesk.monitor.PairingCryptoProbe'], { windowsHide: true, stdio:['pipe','pipe','pipe'] });
    const probeLines = [], probeWaiters = []; readline.createInterface({ input: probe.stdout }).on('line', line => { if (probeWaiters.length) probeWaiters.shift()(line); else probeLines.push(line); });
    const read = () => probeLines.length ? Promise.resolve(probeLines.shift()) : new Promise(resolve => probeWaiters.push(resolve));
    try {
      const publicKey = await read(), nonce = await read(); const javaPending = (await request(remote + '/api/pairing/requests', 'POST', { name:'Java 验收手机', publicKey, nonce })).value;
      await request(base + '/api/browser/pairing-requests/' + javaPending.id, 'POST', { decision:'approve' }, headers);
      const javaResult = (await request(remote + '/api/pairing/requests/' + javaPending.id)).value;
      probe.stdin.end([javaPending.id, javaPending.code, javaPending.serverPublicKey, javaResult.envelope.serverPublicKey, javaResult.envelope.nonce, javaResult.envelope.ciphertext].join('\n') + '\n');
      const decoded = JSON.parse(Buffer.from(await read(),'base64').toString('utf8')); check('Android 生产密钥交换实现与真实 C# 服务互通', decoded.token === info.token && decoded.serverId === 'pairing-fixture');
    } finally { probe.kill(); }
    for(let index=0;index<2;index++){const extra=candidate();await request(remote+'/api/pairing/requests','POST',extra.request);extra.close();}
    const limited=candidate(); check('同一来源的过多申请受到限流', (await request(remote+'/api/pairing/requests','POST',limited.request)).status===429);limited.close();
    fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/pairing-request-verification.json',JSON.stringify({passed,scope:'真实 C# HTTP/TCP 服务、小程序加密实现与 Android 生产密码模块；不包含无线硬件'},null,2));
    console.log('连接申请验证完成：'+passed+' 项。');
  } finally {
    sockets.forEach(socket=>socket.destroy());child.stdin.end('\n');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),delay(8000).then(()=>child.kill())]);
  }
}
main().catch(error=>{console.error('连接申请验证失败：'+error.message);process.exitCode=1;});
