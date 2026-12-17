'use strict';
(async () => {
  let pages;
  for (let attempt = 0; attempt < 20; attempt++) {
    try { pages = await (await fetch('http://127.0.0.1:' + Number(process.env.PHONE_PORT || 9222) + '/json')).json(); if (pages.some(value => value.url === 'file:///android_asset/index.html')) break; } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!pages) throw new Error('手机调试页面尚未就绪');
  const page = pages.find(value => value.url === 'file:///android_asset/index.html');
  if (!page) throw new Error('未找到手机仪表盘调试页面');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const expression = process.argv[2] || `JSON.stringify({标题:document.title,尺寸:[innerWidth,innerHeight],连接:document.getElementById('connection-label').textContent,提示:document.getElementById('message').textContent,新鲜度:document.getElementById('freshness').textContent,CPU:document.getElementById('cpu-usage').textContent,GPU:document.getElementById('gpu-usage').textContent,内存:document.getElementById('memory-usage').textContent,欢迎页:!document.getElementById('welcome').classList.contains('hidden'),页面溢出:document.documentElement.scrollWidth>innerWidth||document.documentElement.scrollHeight>innerHeight,卡片:[...document.querySelectorAll('.card')].map(e=>({名称:e.dataset.card,高度:e.getBoundingClientRect().height,溢出:e.scrollHeight>e.clientHeight+1}))})`;
  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('手机页面检查超时')), 10000);
    socket.addEventListener('message', event => { const value = JSON.parse(event.data); if (value.id === 1) { clearTimeout(timeout); resolve(value); } });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  });
  socket.close();
  if (result.error || result.result.exceptionDetails) throw new Error('手机页面表达式执行失败');
  console.log(result.result.result.value);
})().catch(error => { console.error('手机检查失败：' + error.message); process.exitCode = 1; });
