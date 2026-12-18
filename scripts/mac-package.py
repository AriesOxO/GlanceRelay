"""Prepare a non-relocatable /Applications package and native Installer UI."""
from pathlib import Path
import plistlib
import shutil
import sys
from xml.sax.saxutils import escape

directory, version, architecture = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
components = plistlib.loads((directory / 'components.plist').read_bytes())
for component in components:
    component.update(BundleIsRelocatable=False, BundleHasStrictIdentifier=True,
                     BundleIsVersionChecked=True, BundleOverwriteAction='upgrade')
(directory / 'components.plist').write_bytes(plistlib.dumps(components))
shutil.copyfile('LICENSE.md', directory / 'resources/LICENSE.txt')
(directory / 'resources/Welcome.html').write_text('''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<h1>屏脉 GlanceRelay</h1><p>安装 macOS 性能监控服务端到 /Applications/GlanceRelay.app。</p>
<p>安装后打开应用，从菜单栏打开监控面板或配对现有 Android 手机。两端使用同一局域网。</p>
<p>升级前请退出屏脉。安装保留用户的配对配置和证书。应用自带 .NET 运行时。</p>
<p>这是供本机验证的临时签名构建，安装包未签名、未公证。</p></html>''', encoding='utf-8')
(directory / 'Distribution.xml').write_text('''<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>屏脉 GlanceRelay</title>
  <welcome file="Welcome.html"/>
  <license file="LICENSE.txt"/>
  <options customize="never" require-scripts="false" hostArchitectures="''' + escape(architecture) + '''"/>
  <domains enable_localSystem="true" enable_currentUserHome="false" enable_anywhere="false"/>
  <allowed-os-versions><os-version min="13.0"/></allowed-os-versions>
  <choices-outline><line choice="server"/></choices-outline>
  <choice id="server" title="屏脉 macOS 服务端" visible="false">
    <pkg-ref id="cn.pulsedesk.glancerelay.server"/>
  </choice>
  <pkg-ref id="cn.pulsedesk.glancerelay.server" version="''' + escape(version) + '''" onConclusion="none">server.pkg</pkg-ref>
</installer-gui-script>
''', encoding='utf-8')
