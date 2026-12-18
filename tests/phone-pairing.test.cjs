'use strict';
// 使用真实 Android 网络和电脑端确认页面；不把调试桥调用描述成物理触摸。
process.env.PLAYWRIGHT_BROWSERS_PATH=require('node:path').resolve('.tools/browsers');
const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const serial=process.env.ANDROID_SERIAL||execFileSync('adb',['get-serialno'],{encoding:'utf8'}).trim();
const port=Number(process.env.PHONE_PORT||39333),base='http://127.0.0.1:47630';
const bluetooth=process.argv.includes('--bluetooth');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const adb=args=>execFileSync('adb',['-s',serial,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
let socket,browser,passed=0,next=0;const pending=new Map();
const skipped=[];
async function evaluate(expression){const id=++next;return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('手机调试接口超时'));},10000);pending.set(id,value=>{clearTimeout(timeout);if(value.result.exceptionDetails)reject(new Error('手机调试表达式失败'));else resolve(value.result.result.value);});socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));});}
async function until(action){for(let attempt=0;attempt<50;attempt++){const value=await action();if(value)return value;await delay(300);}throw new Error('实际连接申请等待超时');}
function check(name,value){if(!value)throw new Error(name);passed++;console.log('通过：'+name);}
async function main(){
  const pid=adb(['shell','pidof','cn.pulsedesk.monitor']).trim();if(!pid)throw new Error('手机应用尚未运行');adb(['forward','tcp:'+port,'localabstract:webview_devtools_remote_'+pid]);
  const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json(),target=pages.find(value=>value.url==='file:///android_asset/index.html');if(!target)throw new Error('未发现手机调试页面');
  socket=new WebSocket(target.webSocketDebuggerUrl);socket.addEventListener('message',event=>{const value=JSON.parse(event.data),resolve=pending.get(value.id);if(resolve){pending.delete(value.id);resolve(value);}});await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  const local=await(await fetch(base+'/api/local-config')).json(),headers={Authorization:'Bearer '+local.pairing.token};
  const old=JSON.parse(await evaluate('Android.getConfiguration()'));
  await evaluate('window.__pairingAudit=null;window.__pairingOriginal=Pulse.onPairingRequest;Pulse.onPairingRequest=value=>{window.__pairingAudit=value;window.__pairingOriginal(value)}');
  browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1280,height:800}});await page.goto(base+'/#connect');await page.waitForFunction(()=>!!window.Pulse&&!!window.PulsePairingUI);
  if(bluetooth&&!local.pairing.bluetoothAddress)throw new Error('电脑当前没有可用蓝牙地址');
  const device={host:local.pairing.host,address:local.pairing.bluetoothAddress,port:local.pairing.port,serverId:local.pairing.serverId,name:'实际电脑',transport:bluetooth?'bluetooth':'wifi',pairingRequestProtocol:1};
  async function start(){await evaluate('window.__pairingAudit=null;Android.requestPairing('+JSON.stringify(JSON.stringify(device))+')');
    await until(async()=>{const value=await evaluate('window.__pairingAudit&&window.__pairingAudit.state');if(value==='error')throw new Error(await evaluate('window.__pairingAudit.message'));return value==='pending';});
    const code=await evaluate('window.__pairingAudit.code');const requests=await(await fetch(base+'/api/browser/pairing-requests',{headers})).json();const request=requests.find(value=>value.code===code);if(!request)throw new Error('电脑与手机的申请码不一致');
    await page.waitForFunction(value=>Array.from(document.querySelectorAll('.pairing-request-card code')).some(node=>node.textContent.replace(/[^A-F0-9]/g,'')===value),code);
    await page.evaluate(value=>{const card=Array.from(document.querySelectorAll('.pairing-request-card')).find(node=>node.querySelector('code').textContent.replace(/[^A-F0-9]/g,'')===value.code);card.dataset.auditId=value.id;},request);
    return request;
  }
  let latest;
  try{
    const approved=await start();check('实际 Android 发起申请，手机与电脑核对码一致',true);
    await page.locator('[data-audit-id="'+approved.id+'"]').getByRole('button',{name:'同意连接',exact:true}).click();
    await until(async()=>await evaluate('window.__pairingAudit&&window.__pairingAudit.state')==='approved');
    const saved=JSON.parse(await evaluate('Android.getConfiguration()'));latest=saved;check('电脑界面同意后 Android 解密并保存真实配对信息',saved.serverId===local.pairing.serverId&&saved.token===local.pairing.token&&saved.certificate===local.pairing.certificate);
    const locked=/showing=true/.test(adb(['shell','dumpsys','window','policy']));
    if(locked){skipped.push('手机密码锁屏，未验证批准后的前台自动连接与触摸');console.log('未验证：'+skipped[0]);await evaluate('Android.reconnect()');}
    await until(async()=>await evaluate('document.getElementById("status-dot").classList.contains("connected")&&!!Pulse.getSnapshot()&&Pulse.getSnapshot().serverId==='+JSON.stringify(local.pairing.serverId)));
    check(locked?'批准后由 ADB 调试桥重连，可显示该电脑的真实数据':'电脑同意后手机自动连接并显示该电脑的真实数据',true);
    if(!bluetooth){const rejected=await start();await page.locator('[data-audit-id="'+rejected.id+'"]').getByRole('button',{name:'拒绝',exact:true}).click();
    await until(async()=>await evaluate('window.__pairingAudit&&window.__pairingAudit.state')==='error');
    check('电脑拒绝后真实 Android 显示拒绝结果',String(await evaluate('window.__pairingAudit.message')).includes('拒绝'));
    const cancelled=await start();await evaluate('Android.cancelPairing()');
    await until(async()=>{const response=await(await fetch(base+'/api/pairing/requests/'+cancelled.id)).json();return response.state==='cancelled';});check('真实手机取消后电脑端清除待确认申请',true);
    const after=JSON.parse(await evaluate('Android.getConfiguration()'));check('拒绝与取消不会覆盖已保存的配对',after.token===saved.token&&after.serverId===saved.serverId);}
    fs.writeFileSync('artifacts/phone-pairing'+(bluetooth?'-bluetooth':'')+'-verification.json',JSON.stringify({passed,skipped,transport:bluetooth?'蓝牙 RFCOMM':'Wi-Fi HTTPS',scope:'真实 Android 通信、P-256 加密、电脑浏览器实际点击批准/拒绝与手机取消；手机操作由 ADB 调试桥触发，锁屏下不代表前台触摸验收'},null,2));
    console.log('手机与电脑连接申请验证完成：'+passed+' 项。');
  }finally{await evaluate('Android.cancelPairing();Pulse.onPairingRequest=window.__pairingOriginal');const restored=latest?Object.assign({},latest,{mode:old&&old.mode||latest.mode}):old;if(restored)await evaluate('Android.saveConfiguration('+JSON.stringify(JSON.stringify(restored))+')');}
}
main().catch(error=>{console.error('真实手机连接申请验证失败：'+error.message);process.exitCode=1;}).finally(async()=>{if(socket)socket.close();if(browser)await browser.close();});
