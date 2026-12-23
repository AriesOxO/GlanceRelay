"""核对实际 Windows 安装包；可选运行只包含前置检查的 MSI 副本。"""
import argparse
import ctypes
from ctypes import wintypes as win
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as xml

root = Path(__file__).resolve().parents[1]
artifacts = root / 'artifacts'
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
msi = ctypes.WinDLL('msi')
for name, arguments in {
    'MsiOpenDatabaseW': [win.LPCWSTR, win.LPCWSTR, ctypes.POINTER(win.UINT)],
    'MsiDatabaseOpenViewW': [win.UINT, win.LPCWSTR, ctypes.POINTER(win.UINT)],
    'MsiViewExecute': [win.UINT, win.UINT],
    'MsiViewFetch': [win.UINT, ctypes.POINTER(win.UINT)],
    'MsiRecordGetStringW': [win.UINT, win.UINT, win.LPWSTR, ctypes.POINTER(win.DWORD)],
    'MsiCloseHandle': [win.UINT],
    'MsiDatabaseCommit': [win.UINT],
    'MsiCreateRecord': [win.UINT],
    'MsiRecordSetStreamW': [win.UINT, win.UINT, win.LPCWSTR],
    'MsiOpenPackageExW': [win.LPCWSTR, win.DWORD, ctypes.POINTER(win.UINT)],
    'MsiSetPropertyW': [win.UINT, win.LPCWSTR, win.LPCWSTR],
    'MsiDoActionW': [win.UINT, win.LPCWSTR],
    'MsiGetTargetPathW': [win.UINT, win.LPCWSTR, win.LPWSTR, ctypes.POINTER(win.DWORD)],
    'MsiSetInternalUI': [win.UINT, ctypes.POINTER(win.HWND)],
    'MsiGetSummaryInformationW': [win.UINT, win.LPCWSTR, win.UINT, ctypes.POINTER(win.UINT)],
    'MsiSummaryInfoGetPropertyW': [win.UINT, win.UINT, ctypes.POINTER(win.UINT), ctypes.POINTER(win.INT),
                                  ctypes.POINTER(win.FILETIME), win.LPWSTR, ctypes.POINTER(win.DWORD)],
}.items():
    getattr(msi, name).argtypes = arguments


def require(condition, message):
    if not condition:
        raise ValueError(message)


def success(code):
    require(code == 0, 'Windows Installer 操作失败：' + str(code))


def open_database(path, writable=False):
    handle = win.UINT()
    mode = ctypes.cast(ctypes.c_void_p(1 if writable else 0), win.LPCWSTR)
    success(msi.MsiOpenDatabaseW(str(path), mode, ctypes.byref(handle)))
    return handle


def query(database, sql, columns=0):
    view = win.UINT()
    success(msi.MsiDatabaseOpenViewW(database, sql, ctypes.byref(view)))
    rows = []
    try:
        success(msi.MsiViewExecute(view, 0))
        if not columns:
            return rows
        while True:
            record = win.UINT()
            code = msi.MsiViewFetch(view, ctypes.byref(record))
            if code == 259:
                break
            success(code)
            try:
                values = []
                for index in range(1, columns + 1):
                    text = ctypes.create_unicode_buffer(65536)
                    length = win.DWORD(len(text))
                    success(msi.MsiRecordGetStringW(record, index, text, ctypes.byref(length)))
                    values.append(text.value)
                rows.append(values)
            finally:
                msi.MsiCloseHandle(record)
    finally:
        msi.MsiCloseHandle(view)
    return rows


def verify(lite, folder):
    stem = f'GlanceRelay-{version}-windows-x64' + ('-lite' if lite else '')
    package = artifacts / (stem + '.msi')
    summary = win.UINT()
    success(msi.MsiGetSummaryInformationW(0, str(package), 0, ctypes.byref(summary)))
    try:
        text = ctypes.create_unicode_buffer(256)
        length, kind, number, timestamp = win.DWORD(len(text)), win.UINT(), win.INT(), win.FILETIME()
        success(msi.MsiSummaryInfoGetPropertyW(summary, 3, ctypes.byref(kind), ctypes.byref(number),
                                              ctypes.byref(timestamp), text, ctypes.byref(length)))
        require(text.value == '屏脉 GlanceRelay ' + ('轻量版' if lite else '离线版'), 'MSI 中文文件描述乱码')
    finally:
        msi.MsiCloseHandle(summary)
    database = open_database(package)
    try:
        files = {row[0].split('|')[-1] for row in query(database, 'SELECT `FileName` FROM `File`', 1)}
        require({'PulseDesk.exe', 'PawnIO_setup.exe', 'Install-Desktop.ps1', 'GlanceRelay.exe', 'Uninstall.exe', 'Uninstall.json',
                 '安装并启动电脑端.cmd', 'LibreHardwareMonitorLib.dll'} <= files, '安装包缺少程序或启动依赖')
        require(('coreclr.dll' in files) == (not lite), '安装包运行时与版本不符')
        require('PresentationFramework.dll' not in files, '离线安装包包含未使用的 WPF')
        properties = dict(query(database, 'SELECT `Property`, `Value` FROM `Property`', 2))
        hint = properties.get('WIXUI_EXITDIALOGOPTIONALTEXT', '')
        require('CPU 温度和功率' in hint and '以管理员身份运行' in hint, 'MSI 完成页缺少 CPU 传感器授权提示')
        require(properties.get('WIXUI_INSTALLDIR') == 'APPDIR' and 'APPDIR' in properties.get('SecureCustomProperties', '').split(';'),
                'MSI 安装目录选择未绑定实际程序目录或未传入提权安装')
        dialogs = {row[0] for row in query(database, 'SELECT `Dialog` FROM `Dialog`', 1)}
        agreement = query(database, "SELECT `Text` FROM `Control` WHERE `Dialog_` = 'LicenseAgreementDlg' AND `Type` = 'ScrollableText'", 1)
        require(agreement and all(term in agreement[0][0] for term in
                ('MIT', 'MIT License', 'Copyright (c) 2026 AriesOxO', 'Permission is hereby granted, free of charge', 'THE SOFTWARE IS PROVIDED')),
                'MSI 许可页面缺少 MIT 声明或条款')
        require({'LICENSE.md', 'MIT.txt', 'THIRD_PARTY_NOTICES.md'} <= files, 'MSI 缺少许可文件')
        require({'WelcomeDlg', 'InstallDirDlg', 'BrowseDlg', 'VerifyReadyDlg', 'ExitDialog'} <= dialogs,
                'MSI 缺少目录选择、确认或完成向导')
        events = query(database, "SELECT `Event`, `Argument` FROM `ControlEvent` WHERE `Dialog_` = 'InstallDirDlg'", 2)
        require(['SetTargetPath', '[WIXUI_INSTALLDIR]'] in events and ['NewDialog', 'VerifyReadyDlg'] in events,
                'MSI 目录选择未写入目标路径或未经过安装确认')
        shortcuts = query(database, 'SELECT `Name`, `Directory_`, `WkDir`, `Icon_`, `Target` FROM `Shortcut`', 5)
        by_name = {row[0].split('|')[-1]: row for row in shortcuts}
        require(set(by_name) == {'屏脉 GlanceRelay', '卸载屏脉 GlanceRelay'}, '开始菜单缺少主程序或卸载入口')
        require(all(row[1:4] == ['ProgramMenuFolder', 'APPDIR', 'AppIcon'] for row in shortcuts), '开始菜单入口路径或图标错误')
        require(by_name['屏脉 GlanceRelay'][4].startswith('[#'), '主程序快捷方式未直接指向实际程序 EXE')
        shortcut_component = query(database, "SELECT `Component_` FROM `Shortcut` WHERE `Shortcut` = 'StartMenu'", 1)[0][0]
        target_files = query(database, "SELECT `FileName` FROM `File` WHERE `Component_` = '"+shortcut_component+"'", 1)
        require(any(row[0].split('|')[-1] == 'GlanceRelay.exe' for row in target_files), '主程序快捷方式仍指向脚本或错误目标')
        shell_properties = query(database, 'SELECT `Shortcut_`, `PropertyKey`, `PropVariantValue` FROM `MsiShortcutProperty`', 3)
        require(['StartMenu', 'System.AppUserModel.UninstallCommand', '"[APPDIR]Uninstall.exe"'] in shell_properties,
                '主程序快捷方式未提供 Windows 卸载命令')
        require(['StartMenu', 'System.AppUserModel.ID', 'AriesOxO.GlanceRelay'] in shell_properties,
                '主程序快捷方式缺少稳定的 Windows 应用标识')
        require(by_name['卸载屏脉 GlanceRelay'][4].startswith('[#'), '卸载快捷方式未指向已安装的卸载程序')
        actions = dict(query(database, 'SELECT `Action`, `Target` FROM `CustomAction`', 2))
        require(actions.get('SetARPINSTALLLOCATION') == '[APPDIR]', '没有登记实际程序安装目录')
        registry = query(database, 'SELECT `Name`, `Value` FROM `Registry`', 2)
        require(['BundleId', '[GLANCEBUNDLEID]'] in registry and ['InstallDirectory', '[APPDIR]'] in registry, '卸载器未记录 EXE 关联与安装目录')
        if lite:
            checks = query(database, 'SELECT `RuntimeType`, `Platform`, `Version`, `Property` FROM `Wix4NetFxDotNetCheck`', 4)
            require(sorted(checks) == sorted([
                ['Microsoft.WindowsDesktop.App', 'x64', '8.0.0', 'CHECK_DESKTOP'],
                ['Microsoft.AspNetCore.App', 'x64', '8.0.0', 'CHECK_ASPNET'],
                ['Microsoft.NETCore.App', 'x64', '8.0.0', 'CHECK_CORE'],
            ]), '轻量 MSI 运行时检查错误')
            conditions = query(database, 'SELECT `Condition`, `Description` FROM `LaunchCondition`', 2)
            require({'Installed OR CHECK_DESKTOP = "0"', 'Installed OR CHECK_ASPNET = "0"', 'Installed OR CHECK_CORE = "0"'}
                    <= {row[0] for row in conditions}, '轻量 MSI 未拦截缺失依赖')
            messages = dict(conditions)
            for key, runtime_name in [('CHECK_DESKTOP', '.NET 8 桌面运行时（Windows x64）'),
                                      ('CHECK_ASPNET', 'ASP.NET Core 8 运行时（Windows x64）')]:
                message = messages[f'Installed OR {key} = "0"']
                require(runtime_name in message and 'https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0' in message
                        and '完整界面打开本 MSI 自动准备环境' in message and 'EXE' not in message,
                        'MSI 缺失依赖提示未说明自动准备入口')
            action = query(database, "SELECT `Type`, `Source` FROM `CustomAction` WHERE `Action` = 'PrepareRuntimes'", 2)
            require(action == [['2', 'RuntimePreparation']], 'MSI 未内嵌同步执行的独立依赖准备程序')
            binary = query(database, "SELECT `Name` FROM `Binary` WHERE `Name` = 'RuntimePreparation'", 1)
            require(binary == [['RuntimePreparation']], 'MSI 缺少依赖准备程序')
            for table in ['InstallUISequence', 'InstallExecuteSequence']:
                sequence = dict(query(database, f'SELECT `Action`, `Sequence` FROM `{table}`', 2))
                require(int(sequence['Wix4NetFxDotNetCompatibilityCheck_X64']) < int(sequence['LaunchConditions'])
                        < int(sequence['CostInitialize']), '运行时检查未排在安装前')
                if table == 'InstallUISequence':
                    require(int(sequence['PrepareRuntimes']) < int(sequence['Wix4NetFxDotNetCompatibilityCheck_X64'])
                            < int(sequence['ExecuteAction']), 'MSI 未在应用安装事务前完成准备和复检')
                else:
                    require('PrepareRuntimes' not in sequence, 'MSI 在安装事务中嵌套补装依赖')
    finally:
        msi.MsiCloseHandle(database)
    # 只运行路径计算，核对用户选择的中文与空格目录；不执行文件或注册表安装。
    msi.MsiSetInternalUI(2, None)
    session = win.UINT()
    success(msi.MsiOpenPackageExW(str(package), 1, ctypes.byref(session)))
    try:
        selected = folder / '自定义安装目录 有空格' / stem
        success(msi.MsiSetPropertyW(session, 'APPDIR', str(selected)))
        for action in ['CostInitialize', 'FileCost', 'CostFinalize']:
            success(msi.MsiDoActionW(session, action))
        actual = ctypes.create_unicode_buffer(8192)
        length = win.DWORD(len(actual))
        success(msi.MsiGetTargetPathW(session, 'APPDIR', actual, ctypes.byref(length)))
        require(Path(actual.value) == selected, 'MSI 未使用用户选择的实际安装目录')
    finally:
        msi.MsiCloseHandle(session)
    unpacked = folder / stem
    subprocess.run([root / '.tools/wix4/wix.exe', 'burn', 'extract', artifacts / (stem + '.exe'),
                    '-o', unpacked, '-oba', unpacked / 'ba'], check=True, capture_output=True)
    require((unpacked / 'WixAttachedContainer' / package.name).read_bytes() == package.read_bytes(),
            'EXE 内嵌 MSI 与单独发行文件不一致')
    manifest = xml.parse(unpacked / 'ba/manifest.xml')
    chain = manifest.find('.//{*}Chain')
    app = chain.find('{*}MsiPackage')
    require(app.find('{*}MsiProperty[@Id="APPDIR"]').get('Value') == '[InstallFolder]',
            'EXE 选择的安装目录未传给实际 MSI')
    require(app.find('{*}MsiProperty[@Id="GLANCEBUNDLEID"]').get('Value') == '[WixBundleProviderKey]', 'EXE 安装未传递关联卸载登记')
    variable = manifest.find('./{*}Variable[@Id="InstallFolder"]')
    require(variable is not None and variable.get('Value') == '[ProgramFiles64Folder]GlanceRelay', 'EXE 缺少可选择的安装目录变量')
    ba = xml.parse(unpacked / 'ba/BootstrapperApplicationData.xml')
    require('https://opensource.org/license/mit/' in xml.tostring(ba.getroot(), encoding='unicode'),
            'EXE 缺少 MIT 许可链接')
    options = ba.find('.//{*}WixStdbaOptions')
    require(options is None or options.get('SuppressOptionsUI') != '1', 'EXE 隐藏了安装位置选择入口')
    theme = xml.parse(unpacked / 'ba/thm.xml')
    require(theme.find('.//{*}Editbox[@Name="InstallFolder"]') is not None
            and theme.find('.//{*}BrowseDirectoryAction[@VariableName="InstallFolder"]') is not None,
            'EXE 缺少实际目录输入和浏览操作')
    localization = xml.parse(unpacked / 'ba/thm.wxl')
    for key in ('InstallMessage', 'InstallMessageOptions'):
        hint = localization.find(f'.//{{*}}String[@Id="{key}"]').get('Value')
        require('CPU 温度和功率' in hint and '管理员授权' in hint, 'EXE 安装页缺少 CPU 传感器授权提示')
    require(localization.find('.//{*}String[@Id="InstallOptionsButton"]').get('Value') == '安装位置', 'EXE 安装位置入口没有中文说明')
    require([item.tag.split('}')[-1] for item in chain] ==
            (['ExePackage', 'MsiPackage'] if lite else ['MsiPackage']), 'EXE 安装顺序错误')
    dependencies = chain.findall('{*}ExePackage')
    require([item.get('Id') for item in dependencies] == (['PrepareRuntimes'] if lite else []), 'EXE 依赖错误')
    for item in dependencies:
        require(item.get('DetectCondition') == ' AND '.join(f'Runtime_{kind} >= v8.0.0 AND Runtime_{kind} < v9.0.0' for kind in ['desktop', 'aspnet', 'core'])
                and item.get('Permanent') == 'yes' and item.get('Vital') == 'yes', 'EXE 检测或失败处理错误')
        payload_id = item.find('{*}PayloadRef').get('Id')
        payload = manifest.find(f'./{{*}}Payload[@Id="{payload_id}"]')
        require(payload.get('Packaging') == 'embedded', 'EXE 未内嵌依赖准备程序')
        require((unpacked / 'WixAttachedContainer' / 'RuntimePreparation.exe').read_bytes()
                == (artifacts / 'RuntimePreparation.exe').read_bytes(), 'EXE 依赖准备程序与本次构建不一致')
    print('通过：' + ('轻量版' if lite else '离线版') + ' MSI 内容、开始菜单、EXE 内嵌文件与依赖顺序')


def check_runtime(folder):
    package = folder / 'runtime-check.msi'
    shutil.copy2(artifacts / f'GlanceRelay-{version}-windows-x64-lite.msi', package)
    database = open_database(package, writable=True)
    try:
        for table in ['InstallUISequence', 'InstallExecuteSequence']:
            query(database, f"DELETE FROM `{table}` WHERE `Action` <> 'Wix4NetFxDotNetCompatibilityCheck_X64' AND `Action` <> 'LaunchConditions'")
            actions = {row[0] for row in query(database, f'SELECT `Action` FROM `{table}`', 1)}
            require(actions == {'Wix4NetFxDotNetCompatibilityCheck_X64', 'LaunchConditions'}, '验证副本包含安装操作')
        success(msi.MsiDatabaseCommit(database))
    finally:
        msi.MsiCloseHandle(database)
    log = artifacts / 'installer-runtime-verification.log'
    result = subprocess.run(['msiexec.exe', '/i', str(package), '/qn', '/norestart', '/l*v', str(log)],
                            creationflags=subprocess.CREATE_NO_WINDOW, timeout=60)
    text = log.read_text(encoding='utf-16')
    values = {}
    for line in text.splitlines():
        for key in ['CHECK_DESKTOP', 'CHECK_ASPNET', 'CHECK_CORE']:
            if line.startswith('Property(S): ' + key + ' = '):
                values[key] = line.split(' = ', 1)[1]
    require(len(values) == 3, '未完成实际运行时检测，查看日志')
    missing = any(value != '0' for value in values.values())
    require(result.returncode == (1603 if missing else 0), '前置检查退出码错误')
    require(not missing or ('完整界面打开本 MSI 自动准备环境' in text
                            and 'https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0' in text),
            '缺少运行时未给出安装入口或继续步骤')
    for key, runtime_name in [('CHECK_DESKTOP', '.NET 8 桌面运行时（Windows x64）'),
                              ('CHECK_ASPNET', 'ASP.NET Core 8 运行时（Windows x64）')]:
        if values[key] != '0':
            require('缺少 ' + runtime_name in text, '未说明实际缺少的运行时')
            break
    print('通过：实际运行时前置检查，' + str(values) + '；副本不执行应用安装')
    return package


def check_ui_preparation(folder, child_package):
    compiler = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    probe = folder/'MsiPreparationProbe.exe'
    subprocess.run([compiler, '/nologo', '/target:winexe', '/platform:x64', '/out:'+str(probe),
                    root/'tests/MsiPreparationProbe.cs'], check=True)
    parent = folder/'ui-check.msi'
    result_file = folder/'nested-result.txt'
    shutil.copy2(artifacts / f'GlanceRelay-{version}-windows-x64-lite.msi', parent)
    database = open_database(parent, writable=True)
    try:
        # 验证副本仅保留 UI 准备动作；不允许执行应用安装序列。
        query(database, "DELETE FROM `InstallExecuteSequence`")
        query(database, "DELETE FROM `InstallUISequence` WHERE `Action` <> 'PrepareRuntimes'")
        require(query(database, 'SELECT `Action` FROM `InstallExecuteSequence`', 1) == [], 'UI 验证副本含应用安装操作')
        query(database, "UPDATE `CustomAction` SET `Target` = '" + f'"{child_package}" "{result_file}"'.replace("'", "''")
              + "' WHERE `Action` = 'PrepareRuntimes'")
        record = msi.MsiCreateRecord(1)
        view = win.UINT()
        try:
            success(msi.MsiRecordSetStreamW(record, 1, str(probe)))
            success(msi.MsiDatabaseOpenViewW(database, "UPDATE `Binary` SET `Data` = ? WHERE `Name` = 'RuntimePreparation'", ctypes.byref(view)))
            success(msi.MsiViewExecute(view, record))
        finally:
            msi.MsiCloseHandle(record)
            if view.value:
                msi.MsiCloseHandle(view)
        success(msi.MsiDatabaseCommit(database))
    finally:
        msi.MsiCloseHandle(database)
    result = subprocess.run(['msiexec.exe', '/i', str(parent), '/qr', '/norestart'],
                            creationflags=subprocess.CREATE_NO_WINDOW, timeout=45)
    require(result_file.exists(), 'MSI 界面阶段未启动内嵌 EXE 准备动作')
    nested = result_file.read_text().strip()
    require(nested in {'0', '1603'}, '界面阶段子安装前置检查被安装互斥锁阻止：' + nested)
    require(result.returncode != 0, '验证取消后父 MSI 意外继续')
    print('通过：MSI 界面阶段实际启动内嵌 EXE，子 MSI 前置检查未被安装互斥锁阻止；父流程取消后未安装应用')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check-runtime', action='store_true', help='额外执行只包含前置检查的 MSI 副本')
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=artifacts) as work:
        folder = Path(work)
        verify(True, folder)
        verify(False, folder)
        if options.check_runtime:
            child_package = check_runtime(folder)
            check_ui_preparation(folder, child_package)
