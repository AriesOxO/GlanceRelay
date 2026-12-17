"""构建 Windows Installer 与 WiX 引导安装器。"""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import uuid
import xml.etree.ElementTree as xml
import zipfile

root = Path(__file__).resolve().parents[1]
out = root / 'artifacts'
version = json.loads((root/'package.json').read_text(encoding='utf8'))['version']
prefix = 'GlanceRelay-' + version
wix = root/'.tools/wix4/wix.exe'
ns = 'http://wixtoolset.org/schemas/v4/wxs'
net = ns + '/netfx'
bal = ns + '/bal'
ui_namespace = ns + '/ui'
xml.register_namespace('netfx', net)
xml.register_namespace('bal', bal)
xml.register_namespace('ui', ui_namespace)
child = xml.SubElement
runtimes = ['desktop', 'aspnet', 'core']
helper = out/'RuntimePreparation.exe'


def build_helper():
    import os
    compiler = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([compiler, '/nologo', '/target:winexe', '/platform:x64', '/optimize+',
                    '/out:'+str(helper), '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
                    '/r:System.Net.Http.dll', '/r:System.Web.Extensions.dll',
                    root/'installer/RuntimePreparation.cs', root/'installer/RuntimePreparationWindow.cs'], check=True)
    for source, target in [('ApplicationLauncher.cs', 'GlanceRelay.exe'), ('ApplicationUninstaller.cs', 'Uninstall.exe')]:
        subprocess.run([compiler, '/nologo', '/target:winexe', '/platform:x64', '/optimize+',
                        '/out:'+str(out/target), '/win32icon:'+str(root/'desktop/GlanceRelay.ico'),
                        '/r:System.Windows.Forms.dll', '/r:System.Web.Extensions.dll', root/'installer'/source], check=True)
    license_text = ("屏脉 GlanceRelay © 2026 AriesOxO\n"
                    "自有代码采用 GPL-3.0-only。第三方组件保留各自许可。\n"
                    "源码 https://github.com/AriesOxO/GlanceRelay\n\n"
                    + (root/'LICENSE.md').read_text(encoding='utf-8'))
    def rtf_character(char):
        if char == '\n': return '\\par\n'
        if char in '\\{}': return '\\' + char
        if ord(char) < 128: return char
        return ''.join('\\u'+str(value if value < 32768 else value-65536)+'?' for value in
                       [int.from_bytes(char.encode('utf-16-le')[i:i+2], 'little') for i in range(0,len(char.encode('utf-16-le')),2)])
    (out/'InstallLicense.rtf').write_text('{\\rtf1\\ansi\\uc1 '+''.join(map(rtf_character,license_text))+'}',encoding='ascii')


def compile_wix(doc, target, folder):
    source = folder/(target.suffix[1:]+'.wxs')
    xml.ElementTree(doc).write(source, encoding='utf-8', xml_declaration=True)
    subprocess.run([wix, 'build', source, '-arch', 'x64', '-ext', 'WixToolset.Netfx.wixext',
                    '-ext', 'WixToolset.Bal.wixext', '-ext', 'WixToolset.UI.wixext',
                    '-culture', 'zh-CN', '-pdbtype', 'none', '-o', target], cwd=root, check=True)


def build(lite, folder):
    stem = prefix + '-windows-x64' + ('-lite' if lite else '')
    name = '屏脉 GlanceRelay ' + ('轻量版' if lite else '离线版')
    msi = out/(stem+'.msi')
    exe = out/(stem+'.exe')
    product_code = '{'+str(uuid.uuid4()).upper()+'}'
    with zipfile.ZipFile(out/(stem+'.zip')) as package:
        package.extractall(folder)
    import shutil
    for filename in ['GlanceRelay.exe', 'Uninstall.exe']:
        shutil.copy2(out/filename, folder/filename)
    (folder/'Uninstall.json').write_text(json.dumps({'productCode':product_code,'name':name},ensure_ascii=False),encoding='utf-8')
    doc = xml.Element('Wix', xmlns=ns)
    pkg = child(doc,'Package',Name=name,Manufacturer='AriesOxO',Version=version,Language='2052',
                Codepage='936',Scope='perMachine',ProductCode=product_code,UpgradeCode='B5145FA6-726E-4003-892F-EBE9AE8B3651')
    child(pkg,'SummaryInformation',Codepage='936',Description=name)
    child(pkg,'MajorUpgrade',DowngradeErrorMessage='已安装较新版本。',AllowSameVersionUpgrades='yes')
    child(pkg,'MediaTemplate',EmbedCab='yes',CompressionLevel='high')
    child(pkg,'{'+ui_namespace+'}WixUI',Id='WixUI_InstallDir',InstallDirectory='APPDIR')
    child(pkg,'Property',Id='APPDIR',Secure='yes')
    saved_bundle = child(pkg,'Property',Id='GLANCEBUNDLEID',Secure='yes')
    child(saved_bundle,'RegistrySearch',Id='SavedBundleId',Root='HKLM',
          Key='Software\\AriesOxO\\GlanceRelay\\Products\\'+product_code,Name='BundleId',Type='raw',Bitness='always64')
    child(pkg,'SetProperty',Id='ARPINSTALLLOCATION',Value='[APPDIR]',After='CostFinalize',Sequence='execute')
    child(pkg,'WixVariable',Id='WixUILicenseRtf',Value=str(out/'InstallLicense.rtf'))
    child(pkg,'Property',Id='WIXUI_EXITDIALOGOPTIONALTEXT',Value='安装完成后，请从开始菜单打开“屏脉 GlanceRelay”。需要卸载时，可使用开始菜单的“卸载屏脉 GlanceRelay”、安装目录中的 Uninstall.exe，或 Windows 设置中的应用卸载入口。首次启动可能请求管理员授权。')
    if lite:
        child(pkg,'Binary',Id='RuntimePreparation',SourceFile=str(helper))
        child(pkg,'CustomAction',Id='PrepareRuntimes',BinaryRef='RuntimePreparation',ExeCommand='',
              Execute='immediate',Return='check')
        ui = child(pkg,'InstallUISequence')
        child(ui,'Custom',Action='PrepareRuntimes',Before='Wix4NetFxDotNetCompatibilityCheck_X64',
              Condition='NOT Installed AND UILevel >= 4')
        for kind in runtimes:
            prop = 'CHECK_' + kind.upper()
            runtime_name = {'desktop': '.NET 8 桌面运行时（Windows x64）', 'aspnet': 'ASP.NET Core 8 运行时（Windows x64）',
                            'core': '.NET 8 基础运行时（Windows x64）'}[kind]
            child(pkg,'{'+net+'}DotNetCompatibilityCheck',Id=prop,Property=prop,RuntimeType=kind,Platform='x64',Version='8.0.0',RollForward='latestPatch')
            child(pkg,'Launch',Condition=f'Installed OR {prop} = "0"',Message=f'缺少 {runtime_name}。请用完整界面打开本 MSI 自动准备环境；静默部署需预装依赖。\n微软官方页面：https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0')
    app = child(child(pkg,'StandardDirectory',Id='ProgramFiles64Folder'),'Directory',Id='APPDIR',Name='GlanceRelay')
    child(pkg,'StandardDirectory',Id='ProgramMenuFolder')
    feature = child(pkg,'Feature',Id='Main',Title=name,Level='1')
    shell_registration = child(app,'Component',Id='BundleShellRegistration',Guid=str(uuid.uuid4()),Condition='GLANCEBUNDLEID')
    child(shell_registration,'RegistryValue',Root='HKLM',Key='Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\[GLANCEBUNDLEID]',
          Name='InstallLocation',Value='[APPDIR]',Type='string',KeyPath='yes')
    child(shell_registration,'RegistryValue',Root='HKLM',Key='Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\[GLANCEBUNDLEID]',
          Name='DisplayIcon',Value='[APPDIR]GlanceRelay.exe',Type='string')
    child(feature,'ComponentRef',Id='BundleShellRegistration')
    dirs = {folder: app}
    for i,path in enumerate(sorted(folder.rglob('*'))):
        if path.is_dir():
            dirs[path] = child(dirs[path.parent],'Directory',Id='Dir'+str(i),Name=path.name)
            continue
        key = 'File'+str(i)
        component = child(dirs[path.parent],'Component',Id=key,Guid='*')
        file = child(component,'File',Source=str(path),KeyPath='yes')
        child(feature,'ComponentRef',Id=key)
        if path.name == 'GlanceRelay.exe':
            shortcut = child(file,'Shortcut',Id='StartMenu',Directory='ProgramMenuFolder',Name='屏脉 GlanceRelay',WorkingDirectory='APPDIR',Icon='AppIcon')
            child(shortcut,'ShortcutProperty',Key='System.AppUserModel.ID',Value='AriesOxO.GlanceRelay')
            child(shortcut,'ShortcutProperty',Key='System.AppUserModel.UninstallCommand',Value='"[APPDIR]Uninstall.exe"')
        if path.name == 'Uninstall.exe':
            child(file,'Shortcut',Id='UninstallMenu',Directory='ProgramMenuFolder',Name='卸载屏脉 GlanceRelay',WorkingDirectory='APPDIR',Icon='AppIcon')
        if path.name == 'Uninstall.json':
            child(component,'RegistryValue',Root='HKLM',Key='Software\\AriesOxO\\GlanceRelay\\Products\\[ProductCode]',Name='BundleId',Value='[GLANCEBUNDLEID]',Type='string')
            child(component,'RegistryValue',Root='HKLM',Key='Software\\AriesOxO\\GlanceRelay\\Products\\[ProductCode]',Name='InstallDirectory',Value='[APPDIR]',Type='string')
    child(pkg,'Icon',Id='AppIcon',SourceFile=str(root/'desktop/GlanceRelay.ico'))
    child(pkg,'Property',Id='ARPPRODUCTICON',Value='AppIcon')
    compile_wix(doc,msi,folder)
    doc = xml.Element('Wix', xmlns=ns)
    bundle = child(doc,'Bundle',Name=name,Manufacturer='AriesOxO',Version=version,
                   IconSourceFile=str(root/'desktop/GlanceRelay.ico'),UpgradeCode='6C53D67F-CF24-47FA-9340-F0CD82E169A2')
    child(child(bundle,'BootstrapperApplication'),'{'+bal+'}WixStandardBootstrapperApplication',
          Theme='hyperlinkLicense',LicenseUrl='https://www.gnu.org/licenses/gpl-3.0.html',LocalizationFile=str(root/'installer/Bootstrapper.zh-CN.wxl'))
    child(bundle,'Variable',Name='InstallFolder',Type='formatted',Value='[ProgramFiles64Folder]GlanceRelay',
          **{'{'+bal+'}Overridable':'yes'})
    chain = child(bundle,'Chain')
    if lite:
        for kind in runtimes:
            variable = 'Runtime_' + kind
            child(bundle,'{'+net+'}DotNetCoreSearch',Id=variable,Variable=variable,RuntimeType=kind,Platform='x64',MajorVersion='8')
        child(chain,'ExePackage',Id='PrepareRuntimes',DisplayName='自动准备 .NET 8 运行环境',
              SourceFile=str(helper),PerMachine='yes',Permanent='yes',Vital='yes',
              DetectCondition=' AND '.join(f'Runtime_{kind} >= v8.0.0 AND Runtime_{kind} < v9.0.0' for kind in runtimes),
              Compressed='yes')
    app_package = child(chain,'MsiPackage',SourceFile=str(msi),Vital='yes',Compressed='yes')
    child(app_package,'MsiProperty',Name='APPDIR',Value='[InstallFolder]')
    child(app_package,'MsiProperty',Name='GLANCEBUNDLEID',Value='[WixBundleProviderKey]')
    compile_wix(doc,exe,folder)
    unpacked = folder/'verify'
    subprocess.run([wix,'burn','extract',exe,'-o',unpacked,'-oba',folder/'ba'],cwd=root,check=True)
    embedded = unpacked/'WixAttachedContainer'/msi.name
    if embedded.read_bytes() != msi.read_bytes():
        raise ValueError('引导程序内的 MSI 不一致')
    manifest = xml.parse(folder/'ba/manifest.xml')
    deps = manifest.findall('.//{*}Chain/{*}ExePackage')
    if [item.get('Id') for item in deps] != (['PrepareRuntimes'] if lite else []):
        raise ValueError('运行时安装顺序错误')
    return [msi,exe]


if __name__ == '__main__':
    build_helper()
    packages = []
    for online in [True,False]:
        with tempfile.TemporaryDirectory(dir=out) as work:
            packages.extend(build(online,Path(work)))
    manifest = out/(prefix+'-SHA256SUMS.txt')
    lines = [line for line in manifest.read_text().splitlines() if not line.endswith(('.msi','.exe'))]
    for path in packages:
        lines.append(hashlib.sha256(path.read_bytes()).hexdigest()+'  '+path.name)
        print('已生成',path.name,path.stat().st_size)
    manifest.write_bytes(('\n'.join(lines)+'\n').encode())
