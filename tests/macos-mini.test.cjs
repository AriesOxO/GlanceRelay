'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { randomBytes } = require('node:crypto');
const net = require('node:net');
const { SecureClient, parsePairing } = require('../miniprogram/lib/protocol');
const { PairingCandidate } = require('../miniprogram/lib/pairing-request');
const createGame = require('../miniprogram/lib/game');
const core = require('../miniprogram/lib/core');
const dotnet = process.platform === 'win32' ? '.tools/dotnet/dotnet.exe' : '.tools/dotnet/dotnet';
const child = spawn(dotnet, ['tests/bin/Release/net8.0/MacMiniTests.dll'], { windowsHide: true });
child.stderr.resume();
function connect(port) {
  const socket = net.connect(port, '127.0.0.1');
  socket.setTimeout(6000, () => socket.destroy(new Error('回环连接超时')));
  return socket;
}
async function pair(port, identity) {
  const candidate = new PairingCandidate(randomBytes(32), randomBytes(32));
  const socket = connect(port);
  try {
    for await (const line of createInterface({ input: socket })) {
      const value = JSON.parse(line);
      if (value.type === 'challenge') {
        assert.equal(value.pairingRequestProtocol, 1);
        socket.write(JSON.stringify(candidate.request) + '\n');
      } else if (value.type === 'pairPending') {
        candidate.pending(value.request);
        child.stdin.write('approve ' + candidate.id + '\n');
      } else if (value.type === 'pairResult') {
        const pairing = candidate.approved(value.request);
        assert.ok(pairing.token === identity.token && pairing.serverId === identity.serverId);
        return pairing;
      }
    }
    throw new Error('配对结果缺失');
  } finally { socket.destroy(); candidate.close(); }
}
async function stream(port, pairing, ble) {
  const socket = connect(port);
  let phase = 0;
  const game = createGame(core);
  const client = new SecureClient(pairing, randomBytes, data => socket.write(data), sample => {
    assert.equal(sample.platform.os, 'macos');
    game.ingest(sample);
    const view = game.view();
    assert.equal(view.missingCpu, false);
    if (phase === 0) {
      assert.equal(view.live, false);
      assert.equal(client.keepAliveProtocol, Number(ble));
      if (ble) socket.write(client.ping());
      socket.write(client.game(true));
      phase++;
    } else if (phase === 1 && view.live) {
      assert.equal(view.low, '2');
      assert.equal(view.fps, '60');
      assert.equal(view.vram, '统一内存');
      assert.equal(view.busiest, '10');
      socket.write(client.game(false));
      phase++;
    } else if (phase === 2 && !view.live) {
      if (ble) assert.equal(client.lastPong, 0);
      phase++;
    }
  });
  try {
    for await (const bytes of socket) {
      await client.feed(bytes);
      if (phase === 3) return;
      if (client.lastSequence > 80) break;
    }
    throw new Error('游戏订阅未完成');
  } finally { socket.destroy(); client.close(); }
}
async function main() {
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      if (!line.startsWith('{"tcp":')) continue;
      const config = JSON.parse(line);
      const qr = 'pulsedesk://pair?data=' + Buffer.from(JSON.stringify(config.pairing)).toString('base64url');
      const identity = parsePairing(qr);
      if (process.platform === 'darwin') assert.equal(config.pairing.os, 'macos');
      assert.equal(identity.miniProgram.port, 47633);
      for (const type of ['tcp', 'ble']) {
        const paired = await pair(config[type], identity);
        await stream(config[type], paired, type === 'ble');
        console.log('通过：Mac ' + (type === 'tcp' ? 'TCP' : 'BLE 回环桥') + ' 配对、加密、模拟 Metal 数据与订阅切换');
      }
      return;
    }
    throw new Error('Mac 测试服务未启动');
  } finally { child.stdin.end('stop\n'); }
}
main().catch(error => { console.error('Mac 小程序验证失败：' + error.message); process.exitCode = 1; });
