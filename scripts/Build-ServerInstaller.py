"""仅构建本地 Windows 离线服务端安装包，复用现有安装器规范。"""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile
import installers
from archive import write_windows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--staging', required=True)
    arguments = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    staging = Path(arguments.staging).resolve()
    if staging.parent != (root / 'artifacts').resolve():
        raise ValueError('安装器暂存目录不在工作区 artifacts 内')
    version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
    installers.prefix = 'GlanceRelay-' + version + '-local-server'
    stem = installers.prefix + '-windows-x64'
    archive_path = root / 'artifacts' / (stem + '.zip')
    desktop = root / 'artifacts' / 'desktop'
    ble = desktop if (desktop / 'GlanceRelay.Ble.exe').is_file() else desktop / 'ble'
    for file in ['PulseDesk.exe', 'PulseDesk.dll', 'coreclr.dll']:
        if not (desktop / file).is_file():
            raise ValueError('缺少最新离线服务端文件：' + file)
    driver = root / '.tools' / 'PawnIO_setup.exe'
    driver_metadata = root / 'installer' / 'PawnIO.json'
    expected_driver = json.loads(driver_metadata.read_text(encoding='utf-8-sig'))['sha256']
    if hashlib.sha256(driver.read_bytes()).hexdigest() != expected_driver:
        raise ValueError('PawnIO 官方安装器校验失败')
    guide = '本地构建的 Windows 离线服务端，安装后从开始菜单打开屏脉，保留现有配对配置。USB 直连需手机授权 USB 调试，在电脑端启动直连，再用 Android 版屏脉扫码。微信小程序正在开发中。完整说明见 docs/development/使用说明.md。\n'
    write_windows(archive_path, root, desktop, version, guide, portable=False)
    with zipfile.ZipFile(archive_path) as archive:
        if archive.testzip() is not None:
            raise ValueError('离线服务端归档校验失败')
    installers.build_helper()
    packages = installers.build(False, staging)
    metadata = json.loads((staging / 'Uninstall.json').read_text(encoding='utf-8'))
    manifest = {
        'version': version, 'productCode': metadata['productCode'],
        'package': str(packages[0]), 'packageSha256': hashlib.sha256(packages[0].read_bytes()).hexdigest(),
        'desktopSha256': hashlib.sha256((desktop / 'PulseDesk.dll').read_bytes()).hexdigest(),
        'bleSha256': hashlib.sha256((ble / 'GlanceRelay.Ble.dll').read_bytes()).hexdigest(),
    }
    (root / 'artifacts' / 'local-server-install.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    hashes = []
    for file in [archive_path, *packages]:
        hashes.append(hashlib.sha256(file.read_bytes()).hexdigest() + '  ' + file.name)
        print('本地服务端安装包已校验：', file.name, file.stat().st_size, '字节', flush=True)
    (root / 'artifacts' / 'local-server-SHA256SUMS.txt').write_text('\n'.join(hashes) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
