#!/bin/bash
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$task_root"
./scripts/Prepare-Mac.sh
export DOTNET_CLI_TELEMETRY_OPTOUT=1
export DOTNET_NOLOGO=1
task_arch="${1:-all}"
case "$task_arch" in
    all) task_architectures="arm64 x64" ;;
    arm64|x64) task_architectures="$task_arch" ;;
    *) printf '%s\n' '用法：Build-Mac.sh [all|arm64|x64]' >&2; exit 1 ;;
esac
task_version="$(python3 -c 'import json; print(json.load(open("package.json"))["version"])')"
mkdir -p artifacts .tools/macos
python3 - <<'PY'
import plistlib
from pathlib import Path
Path('.tools/macos/bluetooth-info.plist').write_bytes(plistlib.dumps({
    'CFBundleIdentifier': 'cn.pulsedesk.glancerelay.bluetooth',
    'CFBundleName': '屏脉蓝牙服务',
    'NSBluetoothAlwaysUsageDescription': '连接 Android 手机和微信小程序，提供加密性能监控数据。',
}))
PY
for task_cpu in $task_architectures; do
    task_target=arm64
    if [ "$task_cpu" = x64 ]; then task_target=x86_64; fi
    task_app="artifacts/macos-$task_cpu/GlanceRelay.app"
    mkdir -p "$task_app/Contents/MacOS" "$task_app/Contents/Resources/server"
    cp macos/GlanceRelay.icns "$task_app/Contents/Resources/GlanceRelay.icns"
    xcrun swiftc -O -target "$task_target-apple-macos13.0" -framework AppKit \
        macos/native/Main.swift -o "$task_app/Contents/MacOS/GlanceRelay"
    xcrun swiftc -O -target "$task_target-apple-macos13.0" -parse-as-library -framework IOBluetooth -framework Network -framework CoreBluetooth \
        -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker .tools/macos/bluetooth-info.plist \
        macos/native/Bluetooth.swift macos/native/MiniBluetooth.swift -o "$task_app/Contents/MacOS/GlanceRelay.Bluetooth"
    for task_source in SensorsBridge HardwareSensors; do
        xcrun clang -O2 -Wall -Wextra -target "$task_target-apple-macos13.0" \
            -c "macos/native/$task_source.c" -o ".tools/macos/$task_source-$task_cpu.o"
    done
    xcrun swiftc -O -target "$task_target-apple-macos13.0" -framework Metal -framework IOKit -lIOReport \
        -import-objc-header macos/native/SensorsBridge.h macos/native/Telemetry.swift \
        ".tools/macos/SensorsBridge-$task_cpu.o" ".tools/macos/HardwareSensors-$task_cpu.o" \
        -o "$task_app/Contents/MacOS/GlanceRelay.Metrics"
    .tools/dotnet/dotnet publish macos/GlanceRelay.Server.csproj -c Release -r "osx-$task_cpu" \
        --self-contained true -p:DebugType=None -o "$task_app/Contents/Resources/server" -v minimal
    python3 - "$task_app" "$task_version" <<'PY'
from pathlib import Path
import plistlib
import shutil
import sys

app, version = Path(sys.argv[1]), sys.argv[2]
info = {
    'CFBundleName': 'GlanceRelay', 'CFBundleDisplayName': '屏脉 GlanceRelay',
    'CFBundleIdentifier': 'cn.pulsedesk.glancerelay', 'CFBundleExecutable': 'GlanceRelay',
    'CFBundlePackageType': 'APPL', 'CFBundleShortVersionString': version, 'CFBundleVersion': version,
    'CFBundleIconFile': 'GlanceRelay.icns',
    'LSMinimumSystemVersion': '13.0', 'LSUIElement': True, 'NSHighResolutionCapable': True,
    'NSLocalNetworkUsageDescription': '向 Android 手机和微信小程序提供电脑性能数据和局域网发现。',
    'NSBluetoothAlwaysUsageDescription': '扫描并连接 Android 手机和微信小程序，提供加密性能监控数据。',
}
(app / 'Contents/Info.plist').write_bytes(plistlib.dumps(info))
for source in ['LICENSE.md', 'THIRD_PARTY_NOTICES.md']:
    shutil.copyfile(source, app / 'Contents/Resources' / source)
shutil.copyfile('licenses/QRCoder-MIT.txt', app / 'Contents/Resources/QRCoder-MIT.txt')
shutil.copyfile('licenses/macmon-MIT.txt', app / 'Contents/Resources/macmon-MIT.txt')
shutil.copytree('web/licenses', app / 'Contents/Resources/server/web/licenses', dirs_exist_ok=True)
PY
    cp .tools/dotnet/LICENSE.txt "$task_app/Contents/Resources/server/LICENSE.txt"
    cp .tools/dotnet/ThirdPartyNotices.txt "$task_app/Contents/Resources/server/THIRD-PARTY-NOTICES.txt"
    # Ad-hoc signing supports local builds without an Apple developer certificate.
    while IFS= read -r -d '' task_library; do
        codesign --force --sign - "$task_library"
    done < <(find "$task_app/Contents/Resources/server" -name '*.dylib' -print0)
    codesign --force --sign - --entitlements macos/Entitlements.plist "$task_app/Contents/Resources/server/GlanceRelay.Server"
    codesign --force --sign - "$task_app/Contents/MacOS/GlanceRelay.Metrics"
    codesign --force --sign - "$task_app/Contents/MacOS/GlanceRelay.Bluetooth"
    codesign --force --sign - "$task_app"
    codesign --verify --deep --strict "$task_app"
    task_package_dir=".tools/macos/package-$task_cpu"
    mkdir -p "$task_package_dir/resources"
    pkgbuild --analyze --root "artifacts/macos-$task_cpu" "$task_package_dir/components.plist"
    python3 scripts/mac-package.py "$task_package_dir" "$task_version" "$task_target"
    pkgbuild --root "artifacts/macos-$task_cpu" --component-plist "$task_package_dir/components.plist" \
        --identifier cn.pulsedesk.glancerelay.server --version "$task_version" --install-location /Applications \
        "$task_package_dir/server.pkg"
    task_pkg="artifacts/GlanceRelay-$task_version-macos-$task_cpu.pkg"
    productbuild --distribution "$task_package_dir/Distribution.xml" --package-path "$task_package_dir" \
        --resources "$task_package_dir/resources" "$task_pkg"
    printf 'Mac 安装包已生成：%s\n' "$task_pkg"
done
python3 - "$task_version" $task_architectures <<'PY'
import hashlib
from pathlib import Path
import sys

version = sys.argv[1]
lines = []
for arch in sys.argv[2:]:
    path = Path('artifacts') / ('GlanceRelay-' + version + '-macos-' + arch + '.pkg')
    lines.append(hashlib.sha256(path.read_bytes()).hexdigest() + '  ' + path.name)
(Path('artifacts') / ('GlanceRelay-' + version + '-macos-SHA256SUMS.txt')).write_text('\n'.join(lines) + '\n')
PY
