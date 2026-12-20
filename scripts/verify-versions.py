"""在构建各平台前检查统一产品版本。"""
import json
import os
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET


root = Path(__file__).resolve().parents[1]
config = json.loads((root / 'package.json').read_text(encoding='utf-8'))
version = config['version']
if not re.fullmatch(r'\d+\.\d+\.\d+', version):
    raise SystemExit('产品版本必须使用三段数字')
if sorted(config['releasePlatforms']) != ['android', 'macos', 'windows']:
    raise SystemExit('统一构建必须包含 Windows、Android 与 macOS')
lock = json.loads((root / 'package-lock.json').read_text(encoding='utf-8'))
versions = {'package-lock.json': lock['version'], 'package-lock.json root': lock['packages']['']['version']}
for project in ['desktop/PulseDesk.csproj', 'macos/GlanceRelay.Server.csproj', 'bluetooth/GlanceRelay.Ble.csproj']:
    versions[project] = ET.parse(root / project).findtext('PropertyGroup/Version')
manifest = ET.parse(root / 'android/AndroidManifest.xml').getroot()
android_namespace = '{http://schemas.android.com/apk/res/android}'
versions['android/AndroidManifest.xml'] = manifest.attrib[android_namespace + 'versionName']
if int(manifest.attrib[android_namespace + 'versionCode']) <= 0:
    raise SystemExit('Android versionCode 必须为正整数，每次正式发版递增')
patterns = {
    'web/app.js': r"const bundledVersion = '([^']+)';",
    'web/sw.js': r"const version = 'pulsedesk-ui-([^']+)';",
    'web/index.html': r'id="edition">版本 ([^<]+)<',
    'desktop/Configuration.cs': r'ToString\(3\) \?\? "([^"]+)"',
}
for file, pattern in patterns.items():
    match = re.search(pattern, (root / file).read_text(encoding='utf-8'))
    versions[file] = match[1] if match else None
for file, actual in versions.items():
    if actual != version:
        raise SystemExit(f'版本不一致：{file} 为 {actual}，产品版本为 {version}')
tag = os.environ.get('RELEASE_TAG', '')
if tag and tag != 'v' + version:
    raise SystemExit('版本与标签不符')
if tag and not (root / '.github' / (tag + '.md')).is_file():
    raise SystemExit('缺少正式发布说明')
if os.environ.get('GITHUB_OUTPUT'):
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
        print('source_sha=' + sha, file=output)
        print('release_tag=' + tag, file=output)
print(f'所有平台与界面版本一致：{version}；通信协议保持 1')
