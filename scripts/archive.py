"""Windows 发行包和本地安装包共用的文件清单。"""
import re
import zipfile


def write_tree(archive, folder, prefix):
    if not folder.is_dir():
        raise ValueError('缺少打包目录：' + str(folder))
    for file in sorted(folder.rglob('*')):
        if not file.is_file():
            continue
        name = file.relative_to(folder)
        if file.name in {'.DS_Store', 'Thumbs.db'}:
            continue
        if (file.is_symlink() or file.name.lower() in {'config.json', 'signing-password', 'local.properties', '.env'}
                or file.suffix.lower() in {'.keystore', '.jks', '.pfx', '.pem', '.key', '.pyc'}
                or set(name.parts).intersection({'.tools', '__pycache__', '.git'})):
            raise ValueError('构建输出含有本地配置或凭据：' + str(name))
        archive.write(file, prefix + name.as_posix())


def write_documents(archive, root, version):
    # 离线保留使用指南和截图，开发资料链接指向对应版本。
    guide = 'docs/development/使用说明.md'
    files = {'README.md', 'README.en.md', 'dashboard.png', guide, 'LICENSE.md', 'THIRD_PARTY_NOTICES.md'}

    def document_link(match):
        path = match.group(1)
        if path in files:
            return match.group()
        if not (root / path).is_file():
            raise ValueError('说明文档引用的文件不存在：' + path)
        return f'](https://github.com/AriesOxO/GlanceRelay/blob/v{version}/{path}'

    for name in ('README.md', 'README.en.md'):
        text = (root / name).read_text(encoding='utf-8')
        text = text.replace('src="web/icon.svg"', 'src="电脑端/web/icon.svg"')
        files.update(re.findall(r'!\[[^\]]*\]\((docs/assets/[\w.-]+)\)', text))
        text = re.sub(r'\]\(((?:docs/)?[\w./-]+\.md)(?=[)#])', document_link, text)
        archive.writestr(name, text)
    for name in sorted(files - {'README.md', 'README.en.md'}):
        archive.write(root / name, name)
    write_tree(archive, root / 'licenses', 'licenses/')


def write_windows(target, root, desktop, version, guide, *, portable=True):
    ble = desktop if (desktop / 'GlanceRelay.Ble.exe').is_file() else desktop / 'ble'
    for suffix in ('exe', 'dll', 'deps.json', 'runtimeconfig.json'):
        if not (ble / ('GlanceRelay.Ble.' + suffix)).is_file():
            raise ValueError('BLE 组件不完整：' + suffix)
    for name in ('Microsoft.Windows.SDK.NET.dll', 'WinRT.Runtime.dll'):
        if not (ble / name).is_file():
            raise ValueError('BLE 缺少依赖：' + name)
    for name in ('PulseDesk.exe', 'PulseDesk.dll', 'web/icon.svg', 'usb/NOTICE.txt'):
        if not (desktop / name).is_file():
            raise ValueError('电脑端缺少 ' + name)
    with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        write_tree(archive, desktop, '电脑端/')
        write_documents(archive, root, version)
        for name in ('Install-Desktop.ps1', 'Start-Desktop.ps1', 'Allow-Lan.ps1'):
            text = (root / 'scripts' / name).read_bytes().decode('utf-8-sig')
            archive.writestr('scripts/' + name, text.encode('utf-8-sig'))
        archive.write(root / '.tools/PawnIO_setup.exe', 'drivers/PawnIO_setup.exe')
        archive.write(root / 'installer/PawnIO.json', 'drivers/PawnIO.json')
        archive.writestr('使用说明.txt', guide)
        if portable:
            command = ('@echo off\r\n'
                       'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\\Install-Desktop.ps1"\r\n'
                       'if errorlevel 1 pause\r\n')
            archive.writestr('安装并启动电脑端.cmd', command.encode('ascii'))
