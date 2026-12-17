'use strict';
(async () => {
  const setup = await (await fetch('http://127.0.0.1:47630/api/local-config')).json();
  const pages = await (await fetch('http://127.0.0.1:' + Number(process.env.PHONE_PORT || 9222) + '/json')).json();
  const page = pages.find(value => value.url === 'file:///android_asset/index.html');
  if (!page) throw new Error('未找到手机仪表盘页面');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('设备配对超时')), 10000);
    socket.addEventListener('message', event => { const value = JSON.parse(event.data); if (value.id === 1) { clearTimeout(timeout); if (value.error || value.result.exceptionDetails) reject(new Error('设备配对失败')); else resolve(); } });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'Android.saveConfiguration(' + JSON.stringify(setup.pairingText) + ')', returnByValue: true } }));
  });
  socket.close();
  console.log('电脑配对信息已通过本机 ADB 调试通道写入手机系统密钥库。');
})().catch(error => { console.error('设备配对失败：' + error.message); process.exitCode = 1; });
