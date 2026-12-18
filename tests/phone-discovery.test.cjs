'use strict';
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const port=Number(process.env.PHONE_PORT||39333);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let socket,next=0;const pending=new Map();
async function evaluate(expression){const id=++next;return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('手机发现接口超时')),10000);pending.set(id,value=>{clearTimeout(timeout);if(value.result.exceptionDetails)reject(new Error('手机发现接口异常'));else resolve(value.result.result.value);});socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));});}
async function main(){
  const pid=execFileSync('adb',['shell','pidof','cn.pulsedesk.monitor'],{encoding:'utf8'}).trim();execFileSync('adb',['forward','tcp:'+port,'localabstract:webview_devtools_remote_'+pid]);
  const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json(),target=pages.find(value=>value.url==='file:///android_asset/index.html');if(!target)throw new Error('未发现手机页面');
  socket=new WebSocket(target.webSocketDebuggerUrl);socket.addEventListener('message',event=>{const value=JSON.parse(event.data);if(pending.has(value.id)){pending.get(value.id)(value);pending.delete(value.id);}});await new Promise(resolve=>socket.addEventListener('open',resolve,{once:true}));
  const local=await(await fetch('http://127.0.0.1:47630/api/local-config')).json();const results=[];
  await evaluate('window.__wifiOriginal=Pulse.onDiscovery;window.__bluetoothOriginal=Pulse.onBluetoothDiscovery;window.__wifiAudit=null;window.__bluetoothAudit=null;Pulse.onDiscovery=value=>{window.__wifiAudit=value;window.__wifiOriginal(value)};Pulse.onBluetoothDiscovery=value=>{window.__bluetoothAudit=value;window.__bluetoothOriginal(value)};Android.discover();Android.discoverBluetooth()');
  try{
    for(let attempt=0;attempt<50;attempt++){if(await evaluate('window.__wifiAudit!==null&&window.__bluetoothAudit!==null&&!window.__bluetoothAudit.scanning'))break;await delay(300);}
    const wifi=JSON.parse(await evaluate('JSON.stringify(window.__wifiAudit)')),bluetooth=JSON.parse(await evaluate('JSON.stringify(window.__bluetoothAudit)'));
    const foundWifi=Array.isArray(wifi)&&wifi.some(device=>device.serverId===local.pairing.serverId&&device.pairingRequestProtocol===1);
    if(!foundWifi)throw new Error('实际局域网发现未找到当前电脑');results.push('实际 Android 局域网发现能找到当前电脑并识别连接申请能力');console.log('通过：'+results[0]);
    const foundBluetooth=bluetooth&&(bluetooth.devices||[]).some(device=>device.address===local.pairing.bluetoothAddress&&device.server===true);
    if(!foundBluetooth)throw new Error('实际蓝牙发现未找到当前电脑：'+(bluetooth&&bluetooth.message||'没有结果'));results.push('实际 Android 蓝牙列表保留已保存的可连接电脑');
    console.log('通过：'+results[1]);fs.writeFileSync('artifacts/phone-discovery-verification.json',JSON.stringify({passed:results.length,results,scope:'真实 Android UDP 发现与蓝牙已保存电脑列表；由 ADB 调试桥发起，主动蓝牙扫描受锁屏/定位条件限制'},null,2));
  }finally{await evaluate('Pulse.onDiscovery=window.__wifiOriginal;Pulse.onBluetoothDiscovery=window.__bluetoothOriginal;delete window.__wifiAudit;delete window.__bluetoothAudit;');}
}
main().catch(error=>{console.error('真实手机发现检查失败：'+error.message);process.exitCode=1;}).finally(()=>{if(socket)socket.close();});
