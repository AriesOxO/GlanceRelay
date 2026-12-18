#!/bin/bash
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$task_root"
if [ "$(uname -s)" != Darwin ]; then
    printf '%s\n' '请在 macOS 上构建 Mac 服务端。' >&2
    exit 1
fi
xcrun --find swiftc >/dev/null
if [ -x .tools/dotnet/dotnet ] && .tools/dotnet/dotnet --version >/dev/null 2>&1; then
    exit 0
fi
mkdir -p .tools/macos .tools/dotnet
curl --fail --location --retry 2 --connect-timeout 15 --max-time 120 --silent --show-error \
    https://builds.dotnet.microsoft.com/dotnet/release-metadata/8.0/releases.json \
    -o .tools/macos/dotnet-releases.json
python3 - <<'PY'
import hashlib
import json
from pathlib import Path
import platform
import subprocess

root = Path.cwd()
version = json.loads((root / 'global.json').read_text())['sdk']['version']
rid = 'osx-arm64' if platform.machine() == 'arm64' else 'osx-x64'
metadata = json.loads((root / '.tools/macos/dotnet-releases.json').read_text())
files = [file for release in metadata['releases'] for sdk in release.get('sdks', [])
         if sdk['version'] == version for file in sdk['files']
         if file['rid'] == rid and file['name'].endswith('.tar.gz')]
if len(files) != 1:
    raise SystemExit('固定版本的 .NET SDK 未找到')
file = files[0]
archive = root / '.tools/macos/dotnet-sdk.tar.gz'

def matches():
    if not archive.exists():
        return False
    digest = hashlib.sha512()
    with archive.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest().lower() == file['hash'].lower()

if not matches():
    subprocess.run(['curl', '--fail', '--location', '--retry', '2', '--connect-timeout', '15',
                    '--max-time', '1800', '--silent', '--show-error', file['url'], '-o', str(archive)], check=True)
if not matches():
    raise SystemExit('.NET SDK SHA-512 校验失败')
subprocess.run(['tar', '-xzf', str(archive), '-C', str(root / '.tools/dotnet')], check=True)
print('.NET SDK 完整性校验通过')
PY
.tools/dotnet/dotnet --version
