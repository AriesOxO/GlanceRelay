'use strict';
const { execFileSync } = require('node:child_process');
const serial = process.env.ANDROID_SERIAL || execFileSync('adb', ['get-serialno'], { encoding: 'utf8' }).trim();
(async () => {
  const pid = execFileSync('adb', ['-s', serial, 'shell', 'pidof', 'cn.pulsedesk.monitor'], { encoding: 'utf8' }).trim();
  execFileSync('adb', ['-s', serial, 'forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid]);
  const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
  const page = pages.find(value => value.url === 'file:///android_asset/index.html');
  const socket = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pending = new Map();
  socket.addEventListener('message', event => { const value = JSON.parse(event.data), resolve = pending.get(value.id); if (resolve) { pending.delete(value.id); resolve(value.result.result.value); } });
  await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
  const evaluate = expression => new Promise(resolve => { const request = ++id; pending.set(request, resolve); socket.send(JSON.stringify({ id: request, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })); });
  const original = JSON.parse(await evaluate('Android.getConfiguration()'));
  try {
    const setup = await (await fetch('http://127.0.0.1:47730/api/local-config')).json();
    await evaluate('Android.saveConfiguration(' + JSON.stringify(JSON.stringify(setup.pairing)) + ')');
    let matched = false;
    for (let attempt = 0; attempt < 40; attempt++) { await new Promise(resolve => setTimeout(resolve, 250)); matched = await evaluate('!!Pulse.getSnapshot() && Pulse.getSnapshot().serverId===' + JSON.stringify(setup.pairing.serverId)); if (matched) break; }
    if (!matched) throw new Error('跨平台服务端数据未到达手机');
    console.log('通过：Android 原生客户端连接跨平台服务端并识别不同电脑身份。');
    const value = JSON.parse(await evaluate('JSON.stringify({协议:Pulse.getSnapshot().protocol,使用率:Pulse.getSnapshot().cpu.usage,内存:Pulse.getSnapshot().memory.usage,系统:Pulse.getSnapshot().platform.os})'));
    if (typeof value.使用率 !== 'number' || typeof value.内存 !== 'number') throw new Error('跨平台数据结构不兼容');
    console.log('通过：跨平台真实性能数据与客户端数据结构兼容。');
  } finally { await evaluate('Android.saveConfiguration(' + JSON.stringify(JSON.stringify(original)) + ')'); socket.close(); }
})().catch(error => { console.error('跨平台手机验证失败：' + error.message); process.exitCode = 1; });
