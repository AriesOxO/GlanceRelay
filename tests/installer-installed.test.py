"""先卸载旧版本，实装到隔离目录核对程序和卸载入口，最后卸载测试安装。"""
import ctypes
from ctypes import wintypes as win
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid
import winreg

root = Path(__file__).resolve().parents[1]
version = json.loads((root/'package.json').read_text())['version']


def uninstall_previous():
    subprocess.run(['powershell.exe', '-NoProfile', '-File', root/'scripts/Uninstall-Desktop.ps1'], check=True)


uninstall_previous()
installed = root/'artifacts'/('installed-verification-'+uuid.uuid4().hex)
with tempfile.TemporaryDirectory(dir=root/'artifacts') as work:
    folder = Path(work)
    script = folder/'Install-Verification.ps1'
    script.write_text('''param([string]$Package,[string]$Directory,[string]$Log)
$ErrorActionPreference = 'Stop'
if ([IO.Path]::GetExtension($Package) -eq '.exe') {
    $taskProcess = Start-Process -FilePath $Package -ArgumentList '/install','/quiet','/norestart',('InstallFolder="' + $Directory + '"'),'/log',('"' + $Log + '"') -Verb RunAs -WindowStyle Hidden -PassThru
} else {
    $taskProcess = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\\msiexec.exe') -ArgumentList '/i',('"' + $Package + '"'),'/qn','/norestart',('APPDIR="' + $Directory + '"'),'/l*v',('"' + $Log + '"') -Verb RunAs -WindowStyle Hidden -PassThru
}
$taskProcess.WaitForExit()
if ($taskProcess.ExitCode -notin 0,3010) { throw "安装验证失败：$($taskProcess.ExitCode)" }
''', encoding='utf-8-sig')
    try:
        subprocess.run(['powershell.exe', '-NoProfile', '-File', script, '-Package',
                        root/'artifacts'/(f'GlanceRelay-{version}-windows-x64'+('.exe' if '--exe' in sys.argv else '.msi')), '-Directory', installed,
                        '-Log', root/'artifacts/installer-installed-verification.log'], check=True, timeout=120)
        for name in ['GlanceRelay.exe', 'Uninstall.exe', 'Uninstall.json', '电脑端/PulseDesk.exe']:
            assert (installed/name).is_file(), '实际安装缺少 '+name
        metadata = json.loads((installed/'Uninstall.json').read_text(encoding='utf-8'))
        product = metadata['productCode']
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+product) as registration:
            assert Path(winreg.QueryValueEx(registration, 'InstallLocation')[0]) == installed, '系统应用登记未使用所选位置'
            assert 'MsiExec' in winreg.QueryValueEx(registration, 'UninstallString')[0], '系统应用登记缺少卸载命令'
        if '--exe' in sys.argv:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, 'Software\\AriesOxO\\GlanceRelay\\Products\\'+product) as registration:
                bundle = winreg.QueryValueEx(registration, 'BundleId')[0]
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+bundle) as registration:
                assert Path(winreg.QueryValueEx(registration, 'InstallLocation')[0]) == installed, 'EXE 系统应用登记缺少实际安装目录关联'
                assert 'Package Cache' in winreg.QueryValueEx(registration, 'UninstallString')[0], 'EXE 卸载入口未关联安装器'
        programs = Path(os.environ['ProgramData'])/'Microsoft/Windows/Start Menu/Programs'
        main = programs/'屏脉 GlanceRelay.lnk'
        assert main.exists() and (programs/'卸载屏脉 GlanceRelay.lnk').exists(), '开始菜单缺少主程序或卸载入口'
        target_script = folder/'Check-Shortcut.ps1'
        target_script.write_text('''param([string]$Shortcut,[string]$Expected)
$ErrorActionPreference = 'Stop'
$taskShortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
if ($taskShortcut.TargetPath -ne $Expected) { throw '开始菜单快捷方式未直接指向已安装的程序 EXE。' }
''', encoding='utf-8-sig')
        subprocess.run(['powershell.exe', '-NoProfile', '-File', target_script, '-Shortcut', main,
                        '-Expected', installed/'GlanceRelay.exe'], check=True, timeout=20)
        print('通过：实际程序安装到选定目录，系统应用登记和开始菜单 EXE 目标正确', flush=True)
        framework = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319'
        property_test = folder/'ShortcutShellProperties.exe'
        subprocess.run([framework/'csc.exe', '/nologo', '/target:exe', '/platform:x64', '/out:'+str(property_test),
                        '/r:System.Web.Extensions.dll', root/'tests/ShortcutShellProperties.cs'], check=True)
        property_output = root/'artifacts/shortcut-shell-properties.json'
        subprocess.run([property_test, main, property_output, '"'+str(installed/'Uninstall.exe')+'"'], check=True, timeout=20)
        print('通过：实际快捷方式属性包含指向独立卸载器的 Windows 卸载命令', flush=True)
        if '--start-menu' in sys.argv:
            framework = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319'
            menu_test = folder/'StartMenuUninstallTests.exe'
            subprocess.run([framework/'csc.exe', '/nologo', '/target:exe', '/platform:x64', '/out:'+str(menu_test),
                            '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
                            *['/r:'+str(framework/'WPF'/name) for name in ['UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll']],
                            root/'tests/StartMenuUninstallTests.cs'], check=True)
            subprocess.run([menu_test, root/'artifacts'], check=True, timeout=45)
        if '--shell' in sys.argv:
            shell_script = folder/'Check-Shell.ps1'
            shell_script.write_text('''param([string]$Output)
$ErrorActionPreference = 'Stop'
$taskShell = New-Object -ComObject Shell.Application
$taskApps = $taskShell.NameSpace('shell:AppsFolder')
for ($taskAttempt=0; $taskAttempt -lt 5; $taskAttempt++) {
    $taskItems = @($taskApps.Items() | Where-Object { $_.Name -eq '屏脉 GlanceRelay' })
    if ($taskItems.Count) { break }
    Start-Sleep -Seconds 1
}
$taskResult = @($taskItems | ForEach-Object { @{ name=$_.Name; uninstallCommand=$_.ExtendedProperty('System.AppUserModel.UninstallCommand'); verbs=@($_.Verbs() | ForEach-Object { $_.Name }) } })
ConvertTo-Json -InputObject $taskResult -Depth 4 | Out-File -LiteralPath $Output -Encoding utf8
''', encoding='utf-8-sig')
            shell_output = root/'artifacts/installer-shell-verification.json'
            subprocess.run(['powershell.exe', '-NoProfile', '-File', shell_script, '-Output', shell_output], check=True, timeout=30)
            items = json.loads(shell_output.read_text(encoding='utf-8-sig'))
            print('Windows 应用右键命令：'+json.dumps(items, ensure_ascii=False), flush=True)
            assert items, 'Windows 应用文件夹未显示程序'
            assert any(verb.replace('&', '').strip().casefold() in ('卸载', 'uninstall')
                       for item in items for verb in item['verbs']), 'Windows 应用右键缺少卸载命令'
            print('通过：Windows 应用右键包含卸载命令', flush=True)
        compiler = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
        test = folder/'UninstallerConfirmationTests.exe'
        subprocess.run([compiler, '/nologo', '/target:exe', '/platform:x64', '/out:'+str(test), root/'tests/UninstallerConfirmationTests.cs'], check=True)
        subprocess.run([test, installed/'Uninstall.exe'], check=True, timeout=30)
        assert (installed/'GlanceRelay.exe').exists(), '拒绝卸载后意外删除了程序'
    finally:
        uninstall_previous()
    assert not (installed/'GlanceRelay.exe').exists() and not (programs/'屏脉 GlanceRelay.lnk').exists(), '测试卸载后仍有程序或快捷方式'
    print('通过：实际卸载删除程序和开始菜单入口，测试结束未留下安装', flush=True)
