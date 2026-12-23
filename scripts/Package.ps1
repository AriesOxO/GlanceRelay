$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskVersion = (Get-Content -Raw (Join-Path $taskRoot 'package.json') | ConvertFrom-Json).version
& (Join-Path $PSScriptRoot 'Build-Desktop.ps1') -FrameworkDependent
$taskRelease = Join-Path $taskRoot ('artifacts\release-' + [guid]::NewGuid().ToString('N'))
if (Test-Path -LiteralPath $taskRelease) {
    $taskResolved = (Resolve-Path -LiteralPath $taskRelease).Path
    if (-not $taskResolved.StartsWith((Join-Path $taskRoot 'artifacts') + [IO.Path]::DirectorySeparatorChar)) { throw '发行暂存目录不在预期工作区内' }
    Remove-Item -LiteralPath $taskResolved -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $taskRelease,(Join-Path $taskRelease '电脑端'),(Join-Path $taskRelease 'scripts') | Out-Null
& (Join-Path $PSScriptRoot 'Prepare-PawnIO.ps1')
New-Item -ItemType Directory -Force -Path (Join-Path $taskRelease 'drivers') | Out-Null
Copy-Item -LiteralPath (Join-Path $taskRoot '.tools\PawnIO_setup.exe'),(Join-Path $taskRoot 'installer\PawnIO.json') -Destination (Join-Path $taskRelease 'drivers')
Copy-Item -Path (Join-Path $taskRoot 'artifacts\desktop\*') -Destination (Join-Path $taskRelease '电脑端') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $taskRoot ('artifacts\GlanceRelay-' + $taskVersion + '.apk')) -Destination $taskRelease
Copy-Item -LiteralPath (Join-Path $taskRoot 'README.md'),(Join-Path $taskRoot 'dashboard.png'),(Join-Path $taskRoot 'LICENSE.md'),(Join-Path $taskRoot 'CONTRIBUTING.md'),(Join-Path $taskRoot 'THIRD_PARTY_NOTICES.md') -Destination $taskRelease
Copy-Item -LiteralPath (Join-Path $taskRoot 'ROADMAP.md') -Destination $taskRelease
Copy-Item -LiteralPath (Join-Path $taskRoot 'docs'),(Join-Path $taskRoot 'licenses') -Destination $taskRelease -Recurse
Copy-Item -LiteralPath (Join-Path $taskRoot 'scripts\Start-Desktop.ps1'),(Join-Path $taskRoot 'scripts\Allow-Lan.ps1') -Destination (Join-Path $taskRelease 'scripts')
Copy-Item -LiteralPath (Join-Path $taskRoot 'scripts\Install-Desktop.ps1') -Destination (Join-Path $taskRelease 'scripts')
$taskGuide = "屏脉 GlanceRelay $taskVersion`n`nWindows：完整解压后运行安装并启动电脑端.cmd。Android：安装通用 APK。`n`n游戏模式：在仪表盘点「游戏」即自动跟随前台应用，全部设备离开游戏页后停止采集。查看 CPU 温度和功率，请在启动时允许管理员授权。`n`nUSB 直连：手机开启 USB 调试并授权电脑，在电脑端配对手机页面点击 USB 数据线直连，再用 Android 版屏脉扫码。数据通过数据线传输，不需要网络共享。`n`n微信小程序正在开发中。完整说明见 README.md 和 docs/development/使用说明.md。`n"
[IO.File]::WriteAllText((Join-Path $taskRelease '使用说明.txt'),$taskGuide,[Text.UTF8Encoding]::new($false))
foreach($taskScript in Get-ChildItem -LiteralPath (Join-Path $taskRelease 'scripts') -Filter '*.ps1') {
    $taskSource = [IO.File]::ReadAllText($taskScript.FullName)
    [IO.File]::WriteAllText($taskScript.FullName,$taskSource,[Text.UTF8Encoding]::new($true))
}
$taskCommand = '@echo off' + "`r`n" + 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Install-Desktop.ps1"' + "`r`n" + 'if errorlevel 1 pause' + "`r`n"
[IO.File]::WriteAllText((Join-Path $taskRelease '安装并启动电脑端.cmd'),$taskCommand,[Text.Encoding]::ASCII)
$taskZip = Join-Path $taskRoot ('artifacts\GlanceRelay-' + $taskVersion + '-bundle.zip')
& python -X utf8 (Join-Path $PSScriptRoot 'archive.py') $taskRelease $taskZip
if ($LASTEXITCODE -ne 0) { throw '发行归档创建失败' }
Write-Output ('完整发行包已生成：' + $taskZip)

& python -X utf8 (Join-Path $PSScriptRoot 'distribution.py') $taskVersion
if ($LASTEXITCODE -ne 0) { throw '分包或验证失败' }
Push-Location $taskRoot
try {
    $taskWix = Join-Path $taskRoot '.tools/wix4/wix.exe'
    if (-not (Test-Path -LiteralPath $taskWix)) {
        & ./.tools/dotnet/dotnet.exe tool install wix --version 4.0.6 --tool-path .tools/wix4
        if ($LASTEXITCODE -ne 0) { throw '安装 WiX 失败' }
    }
    $taskExtensions = @(& $taskWix extension list)
    foreach ($taskExtension in 'WixToolset.Bal.wixext','WixToolset.Netfx.wixext','WixToolset.UI.wixext') {
        if ($taskExtensions -notcontains "$taskExtension 4.0.6") {
            & $taskWix extension add "$taskExtension/4.0.6"
            if ($LASTEXITCODE -ne 0) { throw "安装 $taskExtension 失败" }
        }
    }
    & python -X utf8 scripts/installers.py
    if ($LASTEXITCODE -ne 0) { throw 'Windows 安装包创建失败' }
} finally { Pop-Location }
