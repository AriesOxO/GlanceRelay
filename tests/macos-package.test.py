"""Validate distributable Mac packages and, optionally, the real installed app."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import subprocess
import tempfile
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--installed', action='store_true')
args = parser.parse_args()
version = json.loads((root / 'package.json').read_text())['version']
checksums = dict(line.split('  ', 1)[::-1] for line in
                 (root / 'artifacts' / ('GlanceRelay-' + version + '-macos-SHA256SUMS.txt')).read_text().splitlines())
passed = 0

def check(name, condition):
    global passed
    if not condition:
        raise AssertionError(name)
    passed += 1
    print('通过：' + name, flush=True)


def command(*arguments):
    return subprocess.check_output(arguments, text=True, stderr=subprocess.STDOUT)

for architecture, native in [('arm64', 'arm64'), ('x64', 'x86_64')]:
    package = root / 'artifacts' / ('GlanceRelay-' + version + '-macos-' + architecture + '.pkg')
    check(architecture + ' 安装包 SHA-256', hashlib.sha256(package.read_bytes()).hexdigest() == checksums[package.name])
    with tempfile.TemporaryDirectory(prefix='macos-package-', dir=root / 'artifacts') as directory:
        expanded = Path(directory) / 'expanded'
        command('/usr/sbin/pkgutil', '--expand-full', str(package), str(expanded))
        distribution = ET.parse(expanded / 'Distribution').getroot()
        check(architecture + ' 安装器架构与最低系统版本', distribution.find('options').get('hostArchitectures') == native
              and distribution.find('allowed-os-versions/os-version').get('min') == '13.0')
        check(architecture + ' 仅系统应用程序安装域', distribution.find('domains').get('enable_localSystem') == 'true'
              and distribution.find('domains').get('enable_currentUserHome') == 'false')
        info = ET.parse(expanded / 'server.pkg/PackageInfo').getroot()
        check(architecture + ' 包标识与安装路径', info.get('identifier') == 'cn.pulsedesk.glancerelay.server'
              and info.get('version') == version and info.get('install-location') == '/Applications')
        bundle = info.find('bundle')
        check(architecture + ' 应用路径固定', bundle is not None and bundle.get('path').removeprefix('./') == 'GlanceRelay.app'
              and info.get('relocatable') == 'false' and not list(info.find('relocate')))
        app = expanded / 'server.pkg/Payload/GlanceRelay.app'
        properties = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
        check(architecture + ' 应用版本与菜单栏入口', properties['CFBundleShortVersionString'] == version and properties['LSUIElement'])
        icon = app / 'Contents/Resources' / properties.get('CFBundleIconFile', '')
        check(architecture + ' 应用图标存在且完整', icon.is_file() and icon.read_bytes()[:4] == b'icns'
              and icon.read_bytes() == (root / 'macos/GlanceRelay.icns').read_bytes())
        check(architecture + ' 蓝牙权限说明', bool(properties.get('NSBluetoothAlwaysUsageDescription')))
        for executable in ['MacOS/GlanceRelay', 'MacOS/GlanceRelay.Metrics', 'MacOS/GlanceRelay.Bluetooth', 'Resources/server/GlanceRelay.Server']:
            check(architecture + ' ' + Path(executable).name + ' 原生架构', command('/usr/bin/lipo', '-archs', str(app / 'Contents' / executable)).strip() == native)
        command('/usr/bin/codesign', '--verify', '--deep', '--strict', str(app))
        check(architecture + ' 包内应用签名有效', True)
        check(architecture + ' 运行时与第三方许可完整', all((app / 'Contents' / path).is_file() for path in [
            'Resources/macmon-MIT.txt', 'Resources/QRCoder-MIT.txt', 'Resources/LICENSE.md',
            'Resources/server/LICENSE.txt', 'Resources/server/THIRD-PARTY-NOTICES.txt', 'Resources/server/libcoreclr.dylib']))
        if args.installed and architecture == ('arm64' if command('/usr/bin/uname', '-m').strip() == 'arm64' else 'x64'):
            installed = Path('/Applications/GlanceRelay.app')
            receipt = plistlib.loads(subprocess.check_output(['/usr/sbin/pkgutil', '--pkg-info-plist', 'cn.pulsedesk.glancerelay.server']))
            check('真实安装收据与版本', receipt['pkg-version'] == version and receipt['volume'] == '/' and receipt['install-location'].strip('/') == 'Applications')
            command('/usr/bin/codesign', '--verify', '--deep', '--strict', str(installed))
            check('已安装应用与安装包内容一致', all(hashlib.sha256(path.read_bytes()).digest() == hashlib.sha256((installed / path.relative_to(app)).read_bytes()).digest()
                  for path in app.rglob('*') if path.is_file()))
print('Mac 安装包验证完成：' + str(passed) + ' 项。')
