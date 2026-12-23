"""Exercise a built Mac server with real telemetry and an isolated pairing identity."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import platform
import signal
import socket
import ssl
import subprocess
import tempfile
import time

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--app', type=Path, help='验证已安装的应用路径')
parser.add_argument('--arch', choices=['arm64', 'x64'], default='arm64' if platform.machine() == 'arm64' else 'x64')
parser.add_argument('--mini-only', action='store_true', help='只验证安装包内小程序服务的启动、配对参数和发现')
args = parser.parse_args()
app = args.app or root / 'artifacts' / ('macos-' + args.arch) / 'GlanceRelay.app'
executable = app / 'Contents/Resources/server/GlanceRelay.Server'
metrics = app / 'Contents/MacOS/GlanceRelay.Metrics'
if not executable.exists():
    raise SystemExit('请先运行 ./scripts/Build-Mac.sh')
for port, kind in [(47630, socket.SOCK_STREAM), (47631, socket.SOCK_STREAM), (47632, socket.SOCK_DGRAM), (47633, socket.SOCK_STREAM)]:
    with socket.socket(socket.AF_INET, kind) as probe:
        try:
            probe.bind(('0.0.0.0', port))
        except OSError:
            raise SystemExit('请先退出占用屏脉端口的服务端，再运行隔离测试')

passed = 0
process = None
log = None
identity = None
children = []


def check(name, condition):
    global passed
    if not condition:
        raise AssertionError(name)
    passed += 1
    print('通过：' + name, flush=True)


def request(path, token=None, remote=False, method='GET', cookie=None, host=None, extra_headers=None):
    if remote:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        connection = http.client.HTTPSConnection('127.0.0.1', 47631, context=context, timeout=8)
        connection.connect()
        if identity:
            fingerprint = hashlib.sha256(connection.sock.getpeercert(binary_form=True)).hexdigest()
            if fingerprint != identity['pairing']['certificate']:
                connection.close()
                raise AssertionError('Android 配对证书固定失败')
    else:
        connection = http.client.HTTPConnection('127.0.0.1', 47630, timeout=8)
    headers = {}
    if extra_headers:
        headers.update(extra_headers)
    if token is not None:
        headers['Authorization'] = 'Bearer ' + token
    if cookie:
        headers['Cookie'] = cookie
    if host:
        headers['Host'] = host
    connection.request(method, path, headers=headers)
    response = connection.getresponse()
    status, values = response.status, dict(response.getheaders())
    body = response.read()
    connection.close()
    return status, body, values


def start(environment):
    global process
    process = subprocess.Popen([str(executable)], env=environment, stdout=log, stderr=log)
    for _ in range(100):
        if process.poll() is not None:
            raise AssertionError('Mac 服务端启动失败；检查测试目录中的日志')
        try:
            if request('/api/health')[0] == 200 and request('/api/health', remote=True)[0] == 200:
                return
        except (OSError, http.client.HTTPException):
            pass
        time.sleep(0.1)
    raise AssertionError('Mac 服务端启动超时')


def stop():
    global process
    if process and process.poll() is None:
        process.send_signal(signal.SIGTERM)
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            raise AssertionError('Mac 服务端未及时退出')


def sample(token):
    for _ in range(60):
        status, body, _ = request('/api/snapshot', token, remote=True)
        if status == 200:
            value = json.loads(body)
            if value['cpu']['usage'] is not None:
                return value
        time.sleep(0.1)
    raise AssertionError('真实 CPU 采集超时')


def helper_pids():
    listing = subprocess.check_output(['ps', '-axo', 'pid=,ppid=,comm='], text=True)
    return [int(row.split(None, 2)[0]) for row in listing.splitlines()
            if len(row.split(None, 2)) == 3 and row.split(None, 2)[1] == str(process.pid)
            and 'GlanceRelay.Metrics' in row.split(None, 2)[2]]


report_dir = Path(tempfile.mkdtemp(prefix='macos-verification-', dir=root / 'artifacts'))
try:
    log = (report_dir / 'server.log').open('w')
    environment = dict(os.environ, GLANCERELAY_STATE_DIR=str(report_dir / 'state'), GLANCERELAY_METRICS=str(metrics))
    if args.mini_only:
        # CI 无需蓝牙授权，验证无线组件不可用时局域网仍正常启动。
        environment['GLANCERELAY_BLUETOOTH'] = '/usr/bin/false'
    start(environment)
    _, body, _ = request('/api/health')
    health = json.loads(body)
    check('macOS 服务发现与协议版本', health['os'] == 'macos' and health['protocol'] == 1 and isinstance(health['bluetoothAvailable'], bool)
          and health['version'] == json.loads((root / 'package.json').read_text())['version'])
    _, body, _ = request('/api/local-config')
    identity = json.loads(body)
    pairing = identity['pairing']
    token = pairing['token']
    mini = pairing['miniProgram']
    check('微信配对提供 TCP 和 BLE 参数', mini['port'] == health['miniProgramPort'] == 47633
          and mini['transportProtocol'] == 2 and all(len(mini[name]) == 36 for name in ('bleService', 'bleWrite', 'bleNotify')))
    with socket.create_connection(('127.0.0.1', mini['port']), timeout=5) as tcp:
        challenge = json.loads(tcp.makefile('rb').readline(4096))
        check('微信服务就绪并声明配对与游戏订阅', challenge['serverId'] == pairing['serverId']
              and challenge['pairingRequestProtocol'] == challenge['gameProtocol'] == 1)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
        udp.settimeout(5)
        udp.sendto(b'PULSEDESK_DISCOVER_V1', ('127.0.0.1', 47632))
        discovery = json.loads(udp.recv(8192))
        check('微信可通过 UDP 发现 Mac', discovery['os'] == 'macos' and discovery['miniProgramPort'] == 47633)
        check('UDP 发现身份一致且不泄露密钥', discovery['serverId'] == pairing['serverId'] and 'token' not in discovery)
    if args.mini_only:
        print('安装包内微信服务验证完成，未启用蓝牙硬件。')
        raise SystemExit(0)
    computer_name = subprocess.check_output(['/usr/sbin/scutil', '--get', 'ComputerName'], text=True).strip()
    update_headers = {'X-GlanceRelay': 'check'}
    check('更新入口拒绝未认证请求', request('/api/browser/update', method='POST', extra_headers=update_headers)[0] == 401)
    check('更新入口不向手机开放', request('/api/browser/update', token, remote=True, method='POST', extra_headers=update_headers)[0] == 404)
    check('更新入口要求明确检查标记', request('/api/browser/update', token, method='POST')[0] == 404)
    check('本机更新请求交给菜单栏', request('/api/browser/update', token, method='POST', extra_headers=update_headers)[0] == 200
          and (report_dir / 'state/update-request').read_text() == 'check')
    check('Android 配对格式与 SHA-256 指纹', identity['pairingText'].startswith('pulsedesk://pair?data=') and len(pairing['certificate']) == 64
          and pairing['version'] == health['version'])
    check('未认证请求拒绝访问', request('/api/snapshot', remote=True)[0] == 401)
    check('错误密钥拒绝访问', request('/api/snapshot', 'invalid', remote=True)[0] == 401)
    check('本机配置不向局域网开放', request('/api/local-config', remote=True)[0] == 404)
    check('配对二维码不向局域网开放', request('/api/qr', remote=True)[0] == 404)
    check('网页不向局域网开放', request('/', remote=True)[0] == 404 and request('/app.js', remote=True)[0] == 404)
    check('浏览器会话不向局域网开放', request('/api/browser/pair', token, remote=True, method='POST')[0] == 404)
    check('本机面板限制 Host', request('/api/local-config', host='attacker.invalid')[0] == 404)
    status, body, _ = request('/api/qr')
    check('真实配对二维码 PNG', status == 200 and body.startswith(b'\x89PNG\r\n\x1a\n'))
    status, body, headers = request('/api/browser/pair', token, method='POST')
    cookie = headers.get('Set-Cookie', '').split(';', 1)[0]
    check('本机浏览器使用 HttpOnly 会话', status == 200 and 'httponly' in headers.get('Set-Cookie', '').lower())
    check('本机浏览器会话可读取数据', request('/api/history', cookie=cookie)[0] == 200)
    check('浏览器会话不能替代远程认证', request('/api/history', remote=True, cookie=cookie)[0] == 401)
    first = sample(token)
    check('系统电脑名称在服务发现、配对和快照中一致', health['name'] == pairing['name'] == first['name'] == computer_name)
    check('实际架构与 Apple/Intel 处理器信息', first['platform']['architecture'] == args.arch and first['platform']['cpuVendor'] in ['apple', 'intel'])
    check('真实 CPU 百分比', 0 <= first['cpu']['usage'] <= 100)
    check('真实内存容量', first['memory']['total'] > 0 and 0 <= first['memory']['used'] <= first['memory']['total'])
    check('真实磁盘容量', first['disks'] and all(0 <= disk['used'] <= disk['total'] for disk in first['disks']))
    check('真实进程与网络统计', first['processes'] and first['network']['download'] >= 0 and first['network']['upload'] >= 0)
    for kind in ['cpu', 'gpu']:
        metric = first.get(kind)
        if metric:
            check(kind + ' 传感器数值有效或明确为 null', all(metric[key] is None or 0 <= metric[key] < maximum
                  for key, maximum in [('temperature', 125), ('power', 1000), ('clock', 10000), ('usage', 101)]))
    check('风扇读数只包含真实转速', all(0 <= fan['rpm'] < 30000 for fan in first['fans']))
    if first['platform']['cpuVendor'] == 'apple':
        check('Apple Silicon 真实 CPU 温度频率功耗', all(first['cpu'][key] is not None and first['cpu'][key] > 0 for key in ['temperature', 'power', 'clock']))
        check('Apple Silicon 真实 GPU 温度负载频率功耗', all(first['gpu'][key] is not None for key in ['temperature', 'usage', 'clock', 'power']))
        check('共享 GPU 内存不冒充独立显存', first['gpu']['total'] is None and first['details']['memorySharedWithGpu'])
        check('功耗记录实际采集来源', first['details']['cpuPowerSource'] in ['SMC', 'IOReport PMP', 'IOReport Energy Model'])
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    stream = http.client.HTTPSConnection('127.0.0.1', 47631, context=context, timeout=8)
    stream.connect()
    check('Android HTTPS 证书固定一致', hashlib.sha256(stream.sock.getpeercert(binary_form=True)).hexdigest() == pairing['certificate'])
    stream.request('GET', '/api/stream', headers={'Authorization': 'Bearer ' + token})
    response = stream.getresponse()
    lines = [json.loads(response.readline()) for _ in range(3)]
    check('NDJSON 实时流序列递增', response.status == 200 and all(lines[i]['sequence'] < lines[i+1]['sequence'] for i in range(2)))
    response.close()
    stream.close()
    _, body, _ = request('/api/history', token, remote=True)
    history = json.loads(body)
    check('历史快照与电脑身份一致', 1 <= len(history) <= 300 and all(item['serverId'] == pairing['serverId'] for item in history))
    duplicate = subprocess.run([str(executable)], env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=8)
    check('重复服务启动被拒绝', duplicate.returncode != 0 and process.poll() is None)
    children = helper_pids()
    check('原生采集器已启动', len(children) == 1)
    before = sample(token)['sequence']
    os.kill(children[0], signal.SIGKILL)
    recovered = False
    for _ in range(80):
        time.sleep(0.1)
        if sample(token)['sequence'] > before:
            recovered = True
            break
    check('原生采集异常后自动恢复', recovered)
    children = helper_pids()
    stop()
    check('SIGTERM 服务正常退出', process.returncode == 0)
    listing = subprocess.check_output(['ps', '-axo', 'pid='], text=True).split()
    check('退出后清理原生采集进程', all(str(pid) not in listing for pid in children))
    check('配置与证书仅用户可读写', all((report_dir / 'state' / name).stat().st_mode & 0o777 == 0o600 for name in ['config.json', 'server.pfx']))
    saved_path = report_dir / 'state/config.json'
    saved = json.loads(saved_path.read_text())
    saved['name'] = socket.gethostname()
    saved_path.write_text(json.dumps(saved))
    start(environment)
    _, body, _ = request('/api/local-config')
    restored = json.loads(body)['pairing']
    check('旧默认主机名迁移为系统电脑名称', restored['name'] == computer_name and json.loads(saved_path.read_text())['name'] == computer_name)
    check('重启保留配对身份与证书', all(restored[key] == pairing[key] for key in ['serverId', 'token', 'certificate']))
    check('重启后保留手机认证', sample(token)['serverId'] == pairing['serverId'])
    stop()
    saved = json.loads(saved_path.read_text())
    saved['name'] = '自定义 Mac 工作站'
    saved_path.write_text(json.dumps(saved))
    start(environment)
    _, body, _ = request('/api/local-config')
    check('保留用户自定义电脑名称', json.loads(body)['pairing']['name'] == saved['name'])
    stop()
    (report_dir / 'report.json').write_text(json.dumps({'architecture': args.arch, 'passed': passed}, indent=2) + '\n')
    print('Mac 服务端验证完成：' + str(passed) + ' 项；报告：' + str(report_dir.relative_to(root)))
finally:
    stop()
    if log:
        log.close()
