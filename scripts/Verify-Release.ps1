$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskVersion = (Get-Content (Join-Path $taskRoot 'package.json') -Raw | ConvertFrom-Json).version
$taskArtifacts = Join-Path $taskRoot 'artifacts'
$taskPrefix = "GlanceRelay-$taskVersion"
$taskChecks = Join-Path $taskArtifacts "$taskPrefix-SHA256SUMS.txt"
$taskLines = @(Get-Content -LiteralPath $taskChecks)
if ($taskLines.Count -ne 8) { throw '发行清单数量错误' }
Add-Type -AssemblyName System.Drawing
$taskIcon = [Drawing.Icon]::ExtractAssociatedIcon((Join-Path $taskArtifacts 'desktop/PulseDesk.exe'))
if (!$taskIcon) { throw '无法加载电脑端图标' }
$taskIcon.Dispose()
$taskAssembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $taskArtifacts 'desktop/PulseDesk.dll')))
if ($taskAssembly.GetName().Version.ToString(3) -cne $taskVersion) { throw 'Windows 程序版本与产品版本不一致' }
$taskStream = $taskAssembly.GetManifestResourceStream('GlanceRelay.ico')
if (!$taskStream) { throw '托盘图标未嵌入' }
try {
    if ((Get-FileHash -InputStream $taskStream).Hash -ne (Get-FileHash (Join-Path $taskRoot 'desktop/GlanceRelay.ico')).Hash) { throw '托盘图标不一致' }
} finally { $taskStream.Dispose() }
$taskVerified = Join-Path $taskArtifacts 'verified'
New-Item -ItemType Directory -Path $taskVerified -Force | Out-Null
foreach ($taskSuffix in 'windows-x64.zip','windows-x64-lite.zip','windows-x64.exe','windows-x64-lite.exe','windows-x64.msi','windows-x64-lite.msi','android-universal.apk','bundle.zip') {
    $taskName = "$taskPrefix-$taskSuffix"
    $taskPath = Join-Path $taskArtifacts $taskName
    $taskHash = (Get-FileHash -LiteralPath $taskPath).Hash
    if ($taskLines -notcontains "$taskHash  $taskName") { throw "文件校验失败 $taskName" }
    Copy-Item -LiteralPath $taskPath -Destination $taskVerified -Force
}
Copy-Item -LiteralPath $taskChecks -Destination $taskVerified -Force
& python -X utf8 (Join-Path $taskRoot 'tests/runtime-preparation.test.py')
if ($LASTEXITCODE -ne 0) { throw '运行时准备与失败恢复验证失败' }
& python -X utf8 (Join-Path $taskRoot 'tests/installer.test.py')
if ($LASTEXITCODE -ne 0) { throw 'Windows 安装内容或依赖链校验失败' }
Write-Output '程序图标、托盘资源和八个安装包均已验证。'
