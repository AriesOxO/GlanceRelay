'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const serial = process.env.ANDROID_SERIAL || execFileSync('adb', ['get-serialno'], { encoding: 'utf8' }).trim();
const port = Number(process.env.PHONE_PORT || 9222);
const report = 'artifacts/phone-verification-' + port + '.json';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const adb = args => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
let offsetX, offsetY;
let socket, next = 0; const pending = new Map(), results = [];
async function evaluate(expression) {
  const id = ++next;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error('手机页面检查超时')); }, 10000);
    pending.set(id, { resolve: value => { clearTimeout(timeout); if (value.result.exceptionDetails) reject(new Error('手机页面表达式异常：' + (value.result.exceptionDetails.exception && value.result.exceptionDetails.exception.description || value.result.exceptionDetails.text))); else resolve(value.result.result.value); } });
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  });
}
async function check(name, expression) { const result = await evaluate(expression); if (!result) throw new Error(name); results.push({ name, passed: true }); console.log('通过：' + name); }
async function tap(selector) {
  await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw new Error();e.scrollIntoView({block:'nearest',inline:'nearest'});return true})()`);
  await delay(150);
  const point = JSON.parse(await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return JSON.stringify({x:(r.left+r.width/2)*devicePixelRatio,y:(r.top+r.height/2)*devicePixelRatio,w:innerWidth,h:innerHeight,inside:r.top>=0&&r.bottom<=innerHeight+1})})()`));
  if (!point.inside) throw new Error('按钮不在可见区域：' + selector);
  adb(['shell', 'input', 'tap', String(Math.round(point.x + offsetX)), String(Math.round(point.y + offsetY))]); await delay(300);
}
async function choose(selector, value) {
  await tap(selector);
  await check('选项列表容纳选项并位于面板内：' + value, `(()=>{const a=document.querySelector('.choice[aria-expanded=true]').getBoundingClientRect(),m=document.getElementById('picker').getBoundingClientRect(),p=document.querySelector('.settings-panel').getBoundingClientRect();return m.width>=a.width-1&&m.left>=p.left&&m.right<=p.right+1&&m.top>=0&&m.bottom<=innerHeight&&m.height<=197&&Math.min(Math.abs(a.bottom-m.top),Math.abs(a.top-m.bottom))<=5})()`);
  await tap('#picker-options [data-value="' + value + '"]');
}
async function setValue(selector, value, event = 'change') { await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)}));return true})()`); await delay(150); }
async function slide(selector, percent) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`); await delay(150); const rect = JSON.parse(await evaluate(`JSON.stringify(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON())`)); const ratio = await evaluate('devicePixelRatio'); const y = Math.round((rect.y + rect.height / 2) * ratio + offsetY); adb(['shell','input','swipe',String(Math.round((rect.x + 8) * ratio + offsetX)),String(y),String(Math.round((rect.x + rect.width * percent) * ratio + offsetX)),String(y),'400']); await delay(200); }
(async () => {
  if (/showing=true/.test(adb(['shell','dumpsys','window','policy']))) throw new Error('手机处于密码锁屏，无法验收前台触摸和相机；请在解锁后的测试设备运行');
  let pid = '';
  for (let attempt = 0; attempt < 20; attempt++) { try { pid = adb(['shell', 'pidof', 'cn.pulsedesk.monitor']).trim(); } catch (_) {} if (pid) break; await delay(200); }
  if (!pid) throw new Error('手机应用未运行');

  adb(['forward', 'tcp:' + port, 'localabstract:webview_devtools_remote_' + pid]);
  let page;
  for (let attempt = 0; attempt < 20; attempt++) { try { const pages = await (await fetch('http://127.0.0.1:' + port + '/json')).json(); page = pages.find(value => value.url === 'file:///android_asset/index.html'); } catch (_) {} if (page) break; await delay(200); }
  if (!page) throw new Error('手机页面未准备就绪');
  if (!page) throw new Error('没有手机调试页面');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  socket.addEventListener('message', event => { const value = JSON.parse(event.data); const item = pending.get(value.id); if (item) { pending.delete(value.id); item.resolve(value); } });
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  for (let attempt = 0; attempt < 40; attempt++) { const ready = await evaluate("!!window.Pulse&&!!document.getElementById('cpu-temperature')&&document.getElementById('cpu-temperature').textContent!=='— °C'"); if (ready) break; await delay(250); }
  const offsets = adb(['logcat','-d','--pid',pid,'-s','PulseDesk:D']).match(/视口偏移=\d+,\d+/g);
  if (!offsets) throw new Error('未读取到调试版视口坐标');
  [offsetX, offsetY] = offsets.pop().split('=')[1].split(',').map(Number);
  await check('应用在解锁后的前台可见', "document.visibilityState==='visible'&&innerWidth>innerHeight");
  await evaluate('Pulse.back()'); await delay(300);
  await check('真实 CPU 温度正在显示', "document.getElementById('cpu-temperature').textContent!=='— °C'");
  await tap('#settings-button');
  await check('横屏分类和正文并排，主要触控目标至少 44 逻辑像素', "document.querySelector('.settings-tabs').getBoundingClientRect().right<=document.querySelector('.settings-body').getBoundingClientRect().left+1&&Array.from(document.querySelectorAll('.settings-tabs button,#settings-button,#close-settings,#tab-appearance .choice')).every(el=>el.offsetHeight>=44&&el.offsetWidth>=44)");
  await check('实际点击设置按钮后弹层位于屏幕内', "(()=>{const e=document.getElementById('settings'),r=e.getBoundingClientRect();return !e.classList.contains('hidden')&&r.top>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1})()");
  for (const name of ['connection', 'cards', 'appearance', 'protection', 'about']) { await tap('[data-tab=' + name + ']'); await check('设置页正常显示：' + name, "!document.getElementById('tab-" + name + "').classList.contains('hidden')"); }
  await tap('[data-tab=appearance]'); await choose('#tab-appearance .field:nth-child(1) .choice', 'light'); await check('浅色主题生效', "document.documentElement.classList.contains('light')"); await choose('#tab-appearance .field:nth-child(1) .choice', 'oled'); await check('纯黑主题生效', "document.documentElement.classList.contains('oled')"); await choose('#tab-appearance .field:nth-child(2) .choice', 'amber'); await check('强调色生效', "document.documentElement.classList.contains('accent-amber')");
  await tap('#tab-appearance .field:nth-child(1) .choice');
  adb(['shell','input','keyevent','KEYCODE_BACK']); await delay(500);
  await check('返回键仅关闭选择面板', "document.getElementById('picker').classList.contains('hidden')&&!document.getElementById('settings').classList.contains('hidden')");
  const previousCompact = await evaluate("document.body.classList.contains('compact')");
  await tap('#compact-input'); await check('紧凑布局按钮生效', "document.body.classList.contains('compact')!==" + previousCompact); await tap('#compact-input');
  await slide('#brightness-input', .65); await check('实际亮度滑块生效', "Number(Android.getBrightness())>.5"); await setValue('#brightness-input', '.45', 'input');
  await tap('[data-tab=cards]'); await tap('.card-setting-row[data-type=gpu] input[type=checkbox]'); await check('隐藏卡片生效', "document.querySelector('[data-card=gpu]').classList.contains('card-hidden')"); await tap('.card-setting-row[data-type=gpu] input[type=checkbox]');
  await slide('.card-setting-row[data-type=cpu] .card-font-input', .7); await check('实际拖动独立字号滑块生效', "Number(document.querySelector('[data-card=cpu]').style.getPropertyValue('--card-font'))>1");
  await setValue('.card-setting-row[data-type=cpu] .card-font-input', '1.3', 'input'); await check('独立字体大小生效', "document.querySelector('[data-card=cpu]').style.getPropertyValue('--card-font')==='1.3'"); await choose('.card-setting-row[data-type=cpu] .choice', 'gpu'); await check('切换卡片位置生效', "document.querySelector('[data-card=gpu]').style.order==='0'"); await tap('#reset-cards');
  await tap('[data-tab=protection]');
  const initialProtection = await evaluate("document.querySelector('#protection-input').checked");
  for (const expected of [!initialProtection, initialProtection]) {
    await tap('#protection-input');
    await check((expected ? '开启' : '关闭') + ' OLED 保护生效', "document.body.classList.contains('oled-protection')===" + expected + "&&document.querySelector('#burn-in-input').checked===" + expected);
  }
  await tap('#preview-protection'); await check('屏保正常覆盖全屏', "!document.getElementById('screen-rest').classList.contains('hidden')"); await tap('#screen-rest'); await check('实际轻触退出屏保', "document.getElementById('screen-rest').classList.contains('hidden')"); await tap('#close-settings');
  for (const type of ['cpu', 'gpu', 'memory', 'network', 'disks', 'processes']) { await tap('[data-card=' + type + '] .card-heading'); await check('实际点击翻转卡片：' + type, "document.querySelector('[data-card=" + type + "]').classList.contains('flipped')"); await tap('[data-card=' + type + '] .card-return'); }
  await tap('#fullscreen-button'); await check('全屏按钮有可见反馈', "!document.getElementById('toast').classList.contains('hidden')");
  await tap('#pair-button'); await check('配对按钮显示连接页', "!document.getElementById('tab-connection').classList.contains('hidden')");
  await tap('#connection-details > summary'); await check('辅助连接方式可由实际点击展开', "document.getElementById('connection-details').open");
  await tap('#discover-button'); await delay(4000); await check('自动发现有结果或明确空状态', "document.getElementById('discovered-list').textContent.length>0");
  await tap('#permissions-button'); const permissionActivity = adb(['shell','dumpsys','activity','activities']); if (!permissionActivity.includes('com.android.settings') && !permissionActivity.includes('com.miui.securitycenter')) throw new Error('应用权限按钮未打开系统设置'); results.push({name:'应用权限按钮打开本应用设置',passed:true}); console.log('通过：应用权限按钮打开本应用设置'); adb(['shell','input','keyevent','KEYCODE_BACK']); await delay(700);
  await tap('#disconnect-button'); await check('断开按钮状态准确', "document.getElementById('connection-label').textContent==='未连接'"); await tap('#reconnect-button'); await delay(2500); await check('重新连接后恢复数据', "document.getElementById('status-dot').classList.contains('connected')"); await tap('#save-connection'); await delay(2500); await check('保存连接按钮恢复成功', "document.getElementById('status-dot').classList.contains('connected')");
  await tap('#scan-button'); await delay(1200); if (adb(['shell','dumpsys','window']).match(/mCurrentFocus=.*permissioncontroller/i)) {
    adb(['shell','uiautomator','dump','/data/local/tmp/gr-permission.xml']);
    const xml = adb(['shell','cat','/data/local/tmp/gr-permission.xml']);
    const hit = xml.match(/permission_allow_foreground_only_button[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (hit && xml.includes('屏脉')) {
      adb(['shell','input','tap',String(Math.round((+hit[1]+ +hit[3])/2)),String(Math.round((+hit[2]+ +hit[4])/2))]);
      await delay(1600);
    }
  }
  const activity = adb(['shell', 'dumpsys', 'activity', 'activities']); const cameraLogs = adb(['logcat', '-d', '--pid', pid, '-s', 'PulseDesk:I']); if (!activity.includes('ScanActivity') || !cameraLogs.includes('扫码相机预览已启动')) throw new Error('扫描按钮未启动真实相机预览'); results.push({ name: '扫码按钮启动真实相机预览', passed: true }); console.log('通过：扫码按钮启动真实相机预览'); adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK']); await delay(800);
  await tap('[data-tab=appearance]'); await choose('#tab-appearance .field:nth-child(1) .choice', 'dark'); await choose('#tab-appearance .field:nth-child(2) .choice', 'mint'); await tap('#close-settings');
  await check('最终页面无溢出且数据新鲜', "document.documentElement.scrollWidth<=innerWidth+1&&document.getElementById('freshness').textContent.includes('实时')");
  fs.writeFileSync(report, JSON.stringify({ passed: results.length, results }, null, 2)); socket.close(); console.log('手机实际点击验收完成：' + results.length + ' 项。');
})().catch(error => { if (socket) socket.close(); fs.writeFileSync(report, JSON.stringify({ results, error: error.message }, null, 2)); console.error('手机验收失败：' + error.message); process.exitCode = 1; });
