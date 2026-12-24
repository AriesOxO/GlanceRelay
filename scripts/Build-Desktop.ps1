param([switch]$FrameworkDependent, [switch]$ShareBleRuntime)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'Prepare-UsbTools.ps1')
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskDotnet = Join-Path $taskRoot '.tools\dotnet\dotnet.exe'
if (-not (Test-Path -LiteralPath $taskDotnet)) { $taskDotnet = 'dotnet' }
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_NOLOGO = '1'
Push-Location $taskRoot
try {
    $taskDirectory = if ($FrameworkDependent) { 'artifacts\desktop-lite' } else { 'artifacts\desktop' }
    $taskOutput = Join-Path $taskRoot $taskDirectory
    if (Test-Path -LiteralPath $taskOutput) {
        $taskResolved = (Resolve-Path -LiteralPath $taskOutput).Path
        $taskExpected = [IO.Path]::GetFullPath((Join-Path $taskRoot $taskDirectory))
        if ($taskResolved -ne $taskExpected -or -not $taskResolved.StartsWith($taskRoot + [IO.Path]::DirectorySeparatorChar)) { throw '构建输出目录不在预期工作区内' }
        Remove-Item -LiteralPath $taskResolved -Recurse -Force
    }
    $taskContained = if ($FrameworkDependent) { 'false' } else { 'true' }
    & $taskDotnet publish 'desktop\PulseDesk.csproj' -c Release -r win-x64 --self-contained $taskContained -o $taskOutput -p:DebugType=None -p:SatelliteResourceLanguages=zh-Hans -p:CompactDesktop=true -v quiet
    if ($LASTEXITCODE -ne 0) { throw '电脑采集端构建失败' }
    if ($ShareBleRuntime -and !$FrameworkDependent) {
        & python -X utf8 (Join-Path $PSScriptRoot 'publish-ble.py') $taskDotnet
        if ($LASTEXITCODE -ne 0) { throw 'BLE 共享运行时构建失败' }
    }
    if (!(Test-Path -LiteralPath (Join-Path $taskOutput 'GlanceRelay.Ble.exe'))) {
        Write-Output '使用独立的 BLE 组件目录。'
        & $taskDotnet publish 'bluetooth\GlanceRelay.Ble.csproj' -c Release -r win-x64 --self-contained $taskContained -o (Join-Path $taskOutput 'ble') -p:DebugType=None -v quiet
        if ($LASTEXITCODE -ne 0) { throw '小程序 BLE 组件构建失败' }
    }
    Write-Output ('电脑采集端已生成：' + (Join-Path $taskOutput 'PulseDesk.exe'))
} finally { Pop-Location }
