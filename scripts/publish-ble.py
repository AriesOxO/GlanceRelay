"""验证 Windows 离线版能否为两个独立进程共用同一套运行时。"""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def shared_files(desktop, candidate):
    extras = []
    for source in sorted(candidate.rglob('*')):
        if not source.is_file():
            continue
        name = source.relative_to(candidate)
        target = desktop / name
        if target.exists():
            if source.read_bytes() != target.read_bytes():
                print('运行时同名文件内容不同，保留独立 BLE 目录：', name)
                return []
        else:
            extras.append(name)
    if not all((desktop / name).is_file() and (candidate / name).is_file()
               for name in ('coreclr.dll', 'hostfxr.dll', 'hostpolicy.dll')):
        return []
    expected = {'GlanceRelay.Ble.exe', 'GlanceRelay.Ble.dll', 'GlanceRelay.Ble.deps.json',
                'GlanceRelay.Ble.runtimeconfig.json', 'Microsoft.Windows.SDK.NET.dll', 'WinRT.Runtime.dll'}
    if {name.as_posix() for name in extras} != expected:
        print('BLE 专属文件清单发生变化，保留独立目录。')
        return []
    return extras


def verify_runtime(directory):
    try:
        result = subprocess.run([directory / 'GlanceRelay.Ble.exe', '--verify-runtime'],
                                cwd=directory, capture_output=True, timeout=20, check=True)
        return result.stdout.strip() == b'OK'
    except (OSError, subprocess.SubprocessError) as error:
        print('共享运行时启动检查未通过：', error)
        return False


def publish(dotnet):
    root = Path(__file__).resolve().parents[1]
    desktop = root / 'artifacts/desktop'
    with tempfile.TemporaryDirectory(dir=desktop.parent) as work:
        candidate = Path(work)
        subprocess.run([dotnet, 'publish', 'bluetooth/GlanceRelay.Ble.csproj', '-c', 'Release',
                        '-r', 'win-x64', '--self-contained', 'true', '-o', candidate,
                        '-p:DebugType=None', '-p:SatelliteResourceLanguages=zh-Hans',
                        '-p:CompactDesktop=true', '-v', 'quiet'], cwd=root, check=True)
        extras = shared_files(desktop, candidate)
        if not extras:
            return
        # 添加主程序独有文件，按实际合并后的目录验证，绝不覆盖同名文件。
        for source in desktop.iterdir():
            if source.is_file() and not (candidate / source.name).exists():
                shutil.copyfile(source, candidate / source.name)
        if not verify_runtime(candidate):
            return
        for name in extras:
            target = desktop / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(candidate / name, target)
        print('BLE 子进程启动验证通过，独立文件数：', len(extras))


if __name__ == '__main__':
    publish(sys.argv[1])
