'use strict';
process.env.PLAYWRIGHT_BROWSERS_PATH = require('node:path').resolve('.tools/browsers');
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const modules = {};
modules['asset:icon'] = fs.readFileSync(path.join(root, 'miniprogram/assets/icon.png')).toString('base64');
for (const file of fs.readdirSync(path.join(root, 'miniprogram/lib')).filter(file => file.endsWith('.js'))) modules['lib/' + file] = fs.readFileSync(path.join(root, 'miniprogram/lib', file), 'utf8');
const template = fs.readFileSync(path.join(root, 'miniprogram/pages/dashboard/index.wxml'), 'utf8');
const pageSource = fs.readFileSync(path.join(root, 'miniprogram/pages/dashboard/index.js'), 'utf8');
const style = (fs.readFileSync(path.join(root, 'miniprogram/app.wxss'), 'utf8') + fs.readFileSync(path.join(root, 'miniprogram/pages/dashboard/index.wxss'), 'utf8'))
  .replace(/\bpage(?=\s*\{)/g, 'body').replace(/(?<![-\w])view(?=[\s{>:,])/g, 'div').replace(/(?<![-\w])text(?=[\s{>:,])/g, 'span');
function runtime(modules, template, pageSource) {
  const cache = {};
  function requireModule(name) {
    name = name.endsWith('.js') ? name : name + '.js'; if (cache[name]) return cache[name].exports;
    const module = { exports: {} }; cache[name] = module;
    new Function('module', 'exports', 'require', modules[name])(module, module.exports, relative => {
      const parts = name.split('/'); parts.pop(); for (const part of relative.split('/')) { if (part === '..') parts.pop(); else if (part !== '.') parts.push(part); }
      return requireModule(parts.join('/'));
    }); return module.exports;
  }
  const B = requireModule('lib/bytes'); const P = requireModule('lib/protocol'); const G = requireModule('lib/crypto');
  const key = Uint8Array.from({ length: 32 }, (_, i) => i); const serverNonce = new Uint8Array(32).fill(1);
  const pairing = { protocol: 1, serverId: 'mini-test-server', name: '界面验收电脑', host: '127.0.0.1', token: B.base64(key),
    miniProgram: { port: 47633, transportProtocol: 2, bleService: '4f903ce3-e2d0-4e3e-9b4b-f79be9027732',
      bleWrite: '4f903ce3-e2d0-4e3e-9b4b-f79be9027733', bleNotify: '4f903ce3-e2d0-4e3e-9b4b-f79be9027734' } };
  const saved = new Map(); const sockets = []; let definition; let page;
  const api = {
    authSetting: {}, authorizationRequests: 0, settingsOpened: 0, scanRequests: 0,
    getSetting(options) { options.success({ authSetting: this.authSetting }); },
    authorize(options) { this.authorizationRequests++; this.authSetting[options.scope] = true; options.success({}); },
    openSetting(options) { this.settingsOpened++; this.authSetting['scope.bluetooth'] = true; options.success({ authSetting: this.authSetting }); },
    getStorageSync: name => saved.get(name), setStorageSync: (name, value) => saved.set(name, value), removeStorageSync: name => saved.delete(name),
    setKeepScreenOn() {}, getWindowInfo: () => Object.assign({ pixelRatio: devicePixelRatio, windowWidth: innerWidth, windowHeight: innerHeight,
      screenWidth: innerWidth, screenHeight: innerHeight, screenTop: 0 }, api.windowInfo),
    getMenuButtonBoundingClientRect: () => ({ left: innerWidth - 102, right: innerWidth - 12, top: 8, bottom: 40, width: 90, height: 32 }),
    showToast: options => { window.lastToast = options.title; },
    showModal: options => options.success({ confirm: true }), scanCode: options => { api.scanRequests++; options.success({ result: JSON.stringify(pairing) }); },
    createUDPSocket() {
      let handler,closed=false;
      return {onMessage(fn){handler=fn;},onError(){},bind(){},send(){setTimeout(()=>{if(!closed)handler({message:B.buffer(B.utf8(JSON.stringify({protocol:1,os:'windows',serverId:pairing.serverId,name:pairing.name,miniProgramPort:47633,pairingRequestProtocol:1}))),remoteInfo:{address:'127.0.0.1'}});},0);},close(){closed=true;}};
    },
    getRandomValues: options => options.success({ randomValues: crypto.getRandomValues(new Uint8Array(options.length)).buffer }),
    onNeedPrivacyAuthorization() {}, offNeedPrivacyAuthorization() {}, openPrivacyContract() {},
    createSelectorQuery() { return { in() { return this; }, selectAll(selector) { this.selector = selector; return this; }, fields() { return this; }, exec(callback) {
      callback([Array.from(document.querySelectorAll(this.selector), node => ({ node, width: node.clientWidth, height: node.clientHeight }))]);
    } }; },
    createTCPSocket() {
      let timer; let closed = false; let sequence = 0; let counter = 0;
      const socket = { onMessage: fn => { socket.message = fn; }, onError: fn => { socket.error = fn; }, onClose: fn => { socket.closedEvent = fn; },
        connect() { setTimeout(() => emit({ type: 'challenge', protocol: 1, transportProtocol: 2, serverId: pairing.serverId, nonce: B.base64(serverNonce), pairingRequestProtocol: 1, gameProtocol: 1 }), 0); },
        write(bytes) {
          const auth = JSON.parse(B.text(new Uint8Array(bytes)));
          if (auth.type === 'game') { api.game = auth.enabled; return; }
          const clientNonce = B.unbase64(auth.nonce);
          if(auth.type==='pairRequest'){
            const privateKey=new Uint8Array(32).fill(9),serverPublic=B.concat(Uint8Array.from('3059301306072a8648ce3d020106082a8648ce3d030107034200'.match(/../g),v=>parseInt(v,16)),G.p256.getPublicKey(privateKey,false));
            const clientPublic=B.unbase64(auth.publicKey),label=B.utf8('GR-PAIR-1'),code=B.hex(G.sha256(B.concat(label,clientPublic,clientNonce,serverPublic))).slice(0,12).toUpperCase();
            const pending={id:'a'.repeat(40),code,state:'pending',serverPublicKey:B.base64(serverPublic)};emit({type:'pairPending',request:pending});
            api.approvePairing=()=>{const shared=G.p256.getSharedSecret(privateKey,clientPublic.slice(26),false).slice(1,33),key=G.sha256(B.concat(label,clientNonce,shared,clientPublic,serverPublic)),nonce=new Uint8Array(12).fill(7);
              emit({type:'pairResult',request:Object.assign({},pending,{state:'approved',envelope:{serverPublicKey:pending.serverPublicKey,nonce:B.base64(nonce),ciphertext:B.base64(G.gcm(key,nonce,B.utf8('GR-PAIR-1:'+pending.id+':'+code)).encrypt(B.utf8(JSON.stringify(pairing))))}})});};return;
          }
          if (!B.equal(B.unbase64(auth.proof), P.proof(key, 'PD2-client', serverNonce, clientNonce))) return socket.error();
          const sessionKey = P.proof(key, 'PD2-session', serverNonce, clientNonce);
          emit({ type: 'welcome', protocol: 1, transportProtocol: 2, serverId: pairing.serverId, proof: B.base64(P.proof(key, 'PD2-server', clientNonce, serverNonce)) });
          function push() {
            const value = { type: 'snapshot', protocol: 1, serverId: pairing.serverId, sequence: ++sequence, timestamp: Date.now(),
              details: { cpuNeedsAdmin: true, game: api.game ? { state: 'live', name: '前台窗口', fps: 63, lowFps: 45,
                elapsedSeconds: 5, frameMs: 16, averageFps: 61, peaks: [15, 19, 26, 12] } : { state: 'disabled' } },
              cpu: { name: '验收 CPU · 零值与缺失传感器', usage: 0, temperature: null, clock: 3200, power: null }, gpu: null,
              memory: { name: '系统内存', usage: 40, used: 8, total: 20 }, network: { download: 1024, upload: 0 },
              disks: Array.from({ length: 12 }, (_, i) => ({ name: String.fromCharCode(67 + i) + ':', used: 40 + i, total: 100 })),
              processes: Array.from({ length: 5 }, (_, i) => ({ name: '用于核对超长进程名称的界面验收程序-' + i + '.exe', cpu: 0, memory: 32 })), notices: [] };
            if (api.mac && api.game) {
              value.platform = { os: 'macos' };
              value.details = { logicalProcessors: 10, memorySharedWithGpu: true,
                game: { ...value.details.game, source: 'metal', skippedFrames: 3 } };
            }
            const nonce = Uint8Array.from([1, 2, 3, 4, 0, 0, 0, 0, 0, 0, counter >>> 8, counter++ & 255]);
            emit({ type: 'encrypted', nonce: B.base64(nonce), ciphertext: B.base64(G.gcm(sessionKey, nonce, B.utf8('PD1')).encrypt(B.utf8(JSON.stringify(value)))) });
          }
          push(); timer = setInterval(push, 1000);
        }, close() { closed = true; clearInterval(timer); } };
      function emit(value) { if (!closed) socket.message({ message: B.buffer(B.utf8(JSON.stringify(value) + '\n')) }); }
      sockets.push(socket); return socket;
    }
  };
  function evaluate(source, scope) { return new Function('scope', 'with(scope){ return (' + source + ') }')(scope); }
  function interpolate(value, scope) { const exact = /^\{\{([^{}]*)\}\}$/.exec(value); if (exact) return evaluate(exact[1], scope);
    return value.replace(/\{\{([\s\S]*?)\}\}/g, (_, source) => String(evaluate(source, scope))); }
  const source = document.createElement('template');
  source.innerHTML = template.replace(/<(radio|switch|textarea)(\s[^>]*?)?\s*\/>/g, '<$1$2></$1>');
  function children(parent, scope) {
    const output = document.createDocumentFragment(); let previousIf = false;
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) { output.append(document.createTextNode(interpolate(node.textContent, scope))); continue; }
      if (node.nodeType !== 1) continue;
      if (node.hasAttribute('wx:else') && previousIf) continue;
      if (node.hasAttribute('wx:for')) {
        const items = interpolate(node.getAttribute('wx:for'), scope) || [];
        items.forEach((item, index) => { const clone = node.cloneNode(true); clone.removeAttribute('wx:for'); output.append(one(clone, Object.assign({}, scope, { item, index }))); }); continue;
      }
      if (node.hasAttribute('wx:if')) { previousIf = Boolean(interpolate(node.getAttribute('wx:if'), scope)); if (!previousIf) continue; }
      output.append(one(node, scope));
    } return output;
  }
  function one(node, scope) {
    if (node.hasAttribute('wx:if') && !interpolate(node.getAttribute('wx:if'), scope)) return document.createDocumentFragment();
    if (node.tagName === 'BLOCK') return children(node, scope);
    const tag = { VIEW: 'div', TEXT: 'span', IMAGE: 'img', 'SCROLL-VIEW': 'div', 'RADIO-GROUP': 'div', RADIO: 'input', SWITCH: 'input' }[node.tagName] || node.tagName.toLowerCase();
    const element = document.createElement(tag); if (node.tagName === 'RADIO') element.type = 'radio'; if (node.tagName === 'SWITCH') element.type = 'checkbox';
    for (const attribute of node.attributes) {
      if (attribute.name.startsWith('wx:') || attribute.name.startsWith('bind') || attribute.name === 'scroll-y') continue;
      const value = ['IMAGE', 'IMG'].includes(node.tagName) && attribute.name === 'src' ? 'data:image/png;base64,' + modules['asset:icon'] : interpolate(attribute.value, scope); if (['checked', 'disabled'].includes(attribute.name)) { element[attribute.name] = Boolean(value); continue; }
      if (attribute.name === 'value') element.value = value; else element.setAttribute(attribute.name, value);
    }
    element.append(children(node, scope));
    for (const name of ['bindtap', 'bindinput', 'bindchange', 'bindagreeprivacyauthorization']) {
      const handler = node.getAttribute(name); if (!handler) continue;
      element.addEventListener(name === 'bindinput' ? 'input' : name === 'bindchange' ? 'change' : 'click', event => {
        const target = event.target; page[handler]({ currentTarget: { dataset: Object.assign({}, element.dataset) },
          detail: { value: target.type === 'checkbox' ? target.checked : target.value } });
      });
    }
    return element;
  }
  function render() { document.querySelector('#app').replaceChildren(children(source.content, page.data)); requestAnimationFrame(() => page.drawCharts()); }
  new Function('require', 'Page', 'wx', pageSource)(name => requireModule('lib/' + name.split('/').pop()), value => { definition = value; }, api);
  page = Object.assign({}, definition, { data: JSON.parse(JSON.stringify(definition.data)), setData(patch, callback) {
    for (const [name, value] of Object.entries(patch)) { const parts = name.split('.'); let target = this.data; for (const part of parts.slice(0, -1)) target = target[part]; target[parts[parts.length - 1]] = value; }
    render(); if (callback) callback();
  } }); window.previewPage = page; window.previewAPI = api; page.onLoad(); page.onShow(); page.onReady();
  window.addEventListener('resize', () => page.onResize({ size: { windowWidth: innerWidth, windowHeight: innerHeight } }));
}
function createPreviewHtml() {
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>屏脉小程序横屏模拟预览</title><style>body{margin:0}#app{background:#0b111b}button,input,textarea{font:inherit}button{border:0}.settings-content,.card-scroll{overflow:auto}input[type=radio]{width:16px;height:16px}input[type=checkbox]{width:24px;height:24px}</style><style>' + style + '</style><body><div id="app"></div><script>(' + runtime.toString() + ')(' + [modules, template, pageSource].map(value => JSON.stringify(value)).join(',') + ')</script></body></html>';
}
async function dismissFirstGuide(page) {
  await page.getByRole('button', { name: '稍后再说', exact: true }).click();
  await page.locator('.settings-overlay').waitFor({ state: 'hidden' });
}
async function main() {
  const output = path.join(root, 'artifacts/miniprogram-preview.html');
  const html = createPreviewHtml();
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, html);
  const browser = await chromium.launch({ headless: true }); let passed = 0;
  function check(value, name) { if (!value) throw new Error(name); passed++; console.log('通过：' + name); }
  try {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/app.json'), 'utf8'));
    const pageConfig = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/pages/dashboard/index.json'), 'utf8'));
    check(config.window.pageOrientation === 'landscape' && pageConfig.pageOrientation === 'landscape' && pageConfig.disableScroll, '数据页固定横屏并关闭整页滚动');
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } }); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('file:///' + output.replace(/\\/g, '/'));
    await page.waitForFunction(() => window.previewPage.data.bluetoothPermissionState === 'granted');
    check(await page.evaluate(() => window.previewAPI.authorizationRequests === 1), '首次进入自动申请蓝牙权限');
    await dismissFirstGuide(page);
    check(await page.getByText('让手机成为电脑仪表盘', { exact: true }).isVisible(), '未配对显示操作入口');
    check(await page.locator('.brand-icon').evaluate(node => node.complete && node.naturalWidth === 144), '项目图标正常加载');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    check(await page.locator('.connection-pane .primary').textContent() === '发现附近电脑' &&
      await page.locator('.connection-pane .connection-toggle,.connection-pane .forget-button').count() === 0,
      '未配对时突出发现电脑并隐藏断开和忘记操作');
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await page.getByRole('button', { name: '发现附近电脑', exact: true }).click();
    await page.waitForFunction(() => window.previewPage.data.discoveredDevices.length === 1);
    check(await page.locator('.discovered-device').isVisible(), '无需扫码即可发现电脑');
    await page.locator('.discovered-device').click(); await page.waitForFunction(() => window.previewPage.data.pairingRequestState === 'pending');
    check(await page.locator('.request-code').isVisible() && await page.evaluate(() => !window.previewPage.data.hasPairing), '等待电脑确认时不提前保存配对');
    await page.evaluate(() => window.previewAPI.approvePairing());
    await page.waitForFunction(() => window.previewPage.data.state === 'connected');
    check(await page.evaluate(() => window.previewAPI.scanRequests === 0 && window.previewPage.data.hasPairing), '电脑同意后自动配对并连接，无需扫描');
    await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'发现其他电脑',exact:true}).click();await page.waitForFunction(()=>window.previewPage.data.discoveredDevices.length===1);
    await page.locator('.discovered-device').click();await page.waitForFunction(()=>window.previewPage.data.state==='connected');
    check(await page.evaluate(()=>!window.previewPage.data.showPairingRequest&&!window.previewPage.data.showSettings),'已配对电脑发现后直接重连，无需重复申请');
    check(await page.locator('.cpu .metric-value').textContent() === '0%', '认证后页面显示真实零值');
    check(await page.locator('.cpu .card-header .muted').textContent() === '— °C', '缺失温度显示破折号');
    check(await page.locator('.cpu .game-link').isVisible(), 'CPU 缺失读数时显示权限入口');
    await page.getByRole('button', { name: '游戏', exact: true }).click();
    await page.waitForFunction(() => previewAPI.game && previewPage.data.game.live, null, { timeout: 5000 });
    check(await page.locator('.game-fps').textContent() === '63 FPS', '游戏页自动订阅前台帧率');
    for (const [width, height] of [[844, 390], [568, 280]]) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(150);
      check(await page.locator('.game-chart').evaluate(node => node.width > 0 && node.clientHeight > 30 &&
        document.querySelector('.game-network').getBoundingClientRect().bottom <= innerHeight), '游戏曲线和硬件读数在横屏内展示 ' + width);
      await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-game-' + width + '.png') });
    }
    await page.evaluate(() => { previewAPI.mac = true; });
    await page.waitForFunction(() => previewPage.data.game.low === '3', null, { timeout: 5000 });
    const mac = await page.locator('.game-panel').textContent();
    check(mac.includes('跳过帧') && mac.includes('逻辑核 10') && mac.includes('统一内存') &&
      !mac.includes('管理员权限'), 'Mac 显示 Metal 跳过帧、逻辑核及统一内存，隐藏 Windows 权限提示');
    await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-mac-game.png') });
    await page.evaluate(() => { previewAPI.mac = false; });
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.waitForFunction(() => !previewAPI.game);
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await page.waitForFunction(() => previewAPI.game);
    await page.getByRole('button', { name: '系统', exact: true }).click();
    await page.waitForFunction(() => !previewAPI.game);
    for (const [width, height] of [[844, 390], [880, 360], [720, 320], [568, 280]]) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(100);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), width + ' × ' + height + ' 无横向溢出');
      if (width > height) check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 && document.querySelectorAll('.card').length === 6), '横屏六张卡片在一屏内完整展示');
      check(await page.locator('.disk-list').evaluate(node => node.scrollHeight > node.clientHeight && node.getBoundingClientRect().bottom <= innerHeight), '十二个磁盘在卡片内滚动');
      check(await page.locator('.card').evaluateAll(nodes => nodes.every(card => {
        const box = card.getBoundingClientRect();
        return Array.from(card.querySelectorAll('.card-header,.card-footer,.trend,.network-reading')).every(node => {
          const inner = node.getBoundingClientRect(); return inner.top >= box.top - 1 && inner.bottom <= box.bottom + 1;
        });
      })), '卡片中的标题、曲线和读数保持在卡片边界内');
      await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-' + width + 'x' + height + '.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 844, height: 390 });
    for (const [name, safeArea] of [
      ['竖屏坐标的灵动岛', { left: 0, right: 390, top: 62, bottom: 810 }],
      ['左侧灵动岛', { left: 62, right: 844, top: 0, bottom: 369 }],
      ['右侧灵动岛', { left: 0, right: 782, top: 0, bottom: 369 }]
    ]) {
      await page.evaluate(safeArea => { window.previewAPI.windowInfo = { safeArea }; window.previewPage.onResize({ size: { windowWidth: innerWidth, windowHeight: innerHeight } }); }, safeArea);
      const bounds = await page.evaluate(() => document.querySelector('.monitor').getBoundingClientRect().toJSON());
      const left = safeArea.right <= 390 ? 62 : safeArea.left;
      const right = safeArea.right <= 390 ? 62 : 844 - safeArea.right;
      check(Math.abs(bounds.width - 820) <= 1, name + '：保持完整卡片网格宽度');
      check(Math.abs(bounds.x + bounds.width / 2 - 422) <= 3, name + '：仪表盘保持水平居中');
      // 网格保持位置，只有遮挡边缘的卡片内部增加缩进；包括屏幕保护平移与取整的 3px 余量。
      check(await page.evaluate(safe => {
        const nodes = Array.from(document.querySelectorAll('.card'));
        return nodes.length === 6 && nodes.every(node => {
          const box = node.getBoundingClientRect(); const style = getComputedStyle(node);
          return box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) >= safe.left + 5 &&
            box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) <= 844 - safe.right - 5;
        });
      }, { left, right }), name + '：卡片内部内容自动避让遮挡区');
      // 模拟时钟每秒重建 DOM，同步选择和测量当前卡片，避免读取已脱离页面的旧节点。
      const cardMeasure = await page.evaluate(() => {
        const node = document.querySelector('.cpu');
        return { width: node.getBoundingClientRect().width, connected: node.isConnected };
      });
      check(Math.abs(cardMeasure.width - (bounds.width - 16) / 3) <= 1,
        name + '：卡片继续按原有三列网格分配宽度 ' + JSON.stringify(cardMeasure));
      check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 && Array.from(document.querySelectorAll('.card')).every(node => {
        const box = node.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight;
      })), name + '：六张卡片保持一屏展示');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      const panel = await page.evaluate(() => document.querySelector('.settings-panel').getBoundingClientRect().toJSON());
      check(panel.x >= left + 12 && panel.x + panel.width <= 844 - right - 12, name + '：设置弹层避让安全区');
      check(await page.getByRole('button', { name: '完成', exact: true }).evaluate(node => node.getBoundingClientRect().right <= innerWidth - 106), name + '：完成按钮避让微信胶囊');
      await page.getByRole('button', { name: '完成', exact: true }).click();
      for (const overlay of ['showPairingRequest', 'showPrivacy']) {
        await page.evaluate(key => window.previewPage.setData({ [key]: true }), overlay);
        const dialog = await page.evaluate(() => document.querySelector('.privacy-panel').getBoundingClientRect().toJSON());
        check(dialog.x >= left + 12 && dialog.x + dialog.width <= 844 - right - 12 && dialog.y >= 0 && dialog.y + dialog.height <= 390,
          name + '：' + (overlay === 'showPrivacy' ? '隐私' : '配对申请') + '弹层避让安全区');
        await page.evaluate(key => window.previewPage.setData({ [key]: false }), overlay);
      }
      await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-safe-area-' + (safeArea.right <= 390 ? 'portrait' : left ? 'left' : 'right') + '.png'), fullPage: true });
    }
    await page.evaluate(() => { delete window.previewAPI.windowInfo; window.previewPage.onResize(); });
    await page.locator('.cpu').click(); check(await page.locator('.cpu .details').isVisible(), '卡片翻转查看详情');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    check(await page.locator('.settings-panel').isVisible(), '设置入口可操作');
    check(await page.locator('.permission-action').count() === 0, '已授权不显示多余授权按钮');
    check(await page.locator('.pairing-input').count() === 0, '配对信息输入默认收起');
    await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-settings-connection.png'), fullPage: true });
    for (const [width, height] of [[844, 390], [880, 360], [720, 320], [568, 280]]) {
      await page.setViewportSize({ width, height });
      for (const tab of ['连接电脑', '显示偏好', '关于与隐私']) {
        await page.getByRole('button', { name: tab, exact: true }).click();
        if (tab === '连接电脑') {
          check(await page.locator('.settings-content').evaluate(node => {
            const choices = Array.from(node.querySelectorAll('.connection-mode label'));
            return choices.length === 3 && choices.every(item => item.offsetTop === choices[0].offsetTop) &&
              !node.querySelector('.discovery-feedback') && node.scrollHeight <= node.clientHeight + 1;
          }), width + ' × ' + height + ' 已配对连接页首屏完整，无残留发现提示');
          if (width === 568) await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-settings-connection-small.png') });
        }
        check(await page.locator('.settings-panel').evaluate(node => {
          const box = node.getBoundingClientRect(); const content = node.querySelector('.settings-content');
          return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth && content.scrollWidth <= content.clientWidth + 1;
        }), width + ' × ' + height + ' ' + tab + ' 横屏设置无溢出');
      }
      await page.getByRole('button', { name: '显示偏好', exact: true }).click();
      await page.locator('.settings-content').evaluate(node => { node.scrollTop = node.scrollHeight; });
      check(await page.locator('.card-toggles .setting-row').count() === 6 && await page.getByText('至少保留一张卡片，修改即时生效。', { exact: true }).isVisible(), '显示设置可滚动到全部指标选项');
      await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-settings-' + width + 'x' + height + '.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await page.getByRole('button', { name: '连接电脑', exact: true }).click();
    await page.evaluate(async () => { window.previewAPI.authSetting['scope.bluetooth'] = false; await window.previewPage.refreshBluetoothPermission(); });
    check(await page.locator('.permission-action').count() === 1, '拒绝授权仅显示一个恢复入口');
    await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-settings-connection-permission.png') });
    await page.getByRole('button', { name: '去开启', exact: true }).click();
    await page.waitForFunction(() => window.previewPage.data.bluetoothPermissionState === 'granted');
    check(await page.evaluate(() => window.previewAPI.settingsOpened === 1 && window.previewAPI.authorizationRequests === 1), '统一恢复入口打开权限设置且不重复申请');
    await page.getByRole('button', { name: '粘贴配对信息', exact: true }).click();
    check(await page.locator('.pairing-input').isVisible() && await page.getByRole('button', { name: '保存并连接', exact: true }).isDisabled(), '展开配对输入并阻止空内容保存');
    await page.getByRole('button', { name: '收起配对信息', exact: true }).click();
    await page.getByRole('button', { name: '显示偏好', exact: true }).click();
    await page.locator('.idle-options').first().locator('input').nth(2).click();
    await page.locator('.idle-options').last().locator('input').nth(3).click();
    check(await page.evaluate(() => previewPage.data.settings.dimMinutes === 5 &&
      previewPage.data.settings.restMinutes === 15), '显示偏好可分别选择变暗和休息时间');
    await page.getByText('预览屏幕休息', { exact: true }).click();
    await page.waitForTimeout(1100);
    check(await page.locator('.rest').isVisible(), '预览休息保持到用户唤醒');
    await page.locator('.rest').click();
    check(await page.locator('.rest').count() === 0, '轻触恢复设置页');
    await page.locator('input[value=light]').check(); check(await page.locator('.screen.light').count() === 1, '浅色主题即时生效');
    check(await page.locator('.settings-title').evaluate(node => getComputedStyle(node).color === 'rgb(24, 44, 64)'), '浅色设置文字保持清晰对比度');
    await page.screenshot({ path: path.join(root, 'artifacts/miniprogram-settings-light.png'), fullPage: true });
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('button', { name: '连接电脑', exact: true }).click(); await page.getByRole('button', { name: '断开', exact: true }).click();
    check(await page.evaluate(() => window.previewPage.data.cards[0].usage === '—'), '手动断开清空过期数值');
    await page.getByRole('button', { name: '重新连接', exact: true }).last().click(); await page.waitForFunction(() => window.previewPage.data.state === 'connected' && window.previewPage.data.cards[0].usage === '0');
    check(await page.evaluate(() => window.previewPage.data.cards[0].usage === '0'), '重新连接恢复数据');
    await page.getByRole('button', { name: '忘记电脑', exact: true }).click(); check(await page.evaluate(() => !window.previewPage.data.hasPairing), '忘记电脑清除配对');
    check(errors.length === 0, '页面脚本无运行异常' + (errors.length ? '：' + errors.join('；') : ''));
    fs.writeFileSync(path.join(root, 'artifacts/miniprogram-ui-verification.json'), JSON.stringify({ passed, scope: '实际 WXML/WXSS 与页面逻辑的浏览器模拟；设备接口与指标使用验收夹具，不代表微信真机验收' }, null, 2));
    console.log('小程序界面模拟验证完成：' + passed + ' 项。');
  } finally { await browser.close(); }
}
module.exports = { createPreviewHtml, dismissFirstGuide };
if (require.main === module) main().catch(error => { console.error('小程序界面模拟验证失败：' + error.message); process.exitCode = 1; });
