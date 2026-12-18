param([switch]$IncludeDesktop)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $taskRoot
try {
    & node (Join-Path $PSScriptRoot 'Build-MiniProgram.cjs')
    if ($LASTEXITCODE -ne 0) { throw '小程序候选版构建失败' }
    $taskVersion = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
    $taskArtifacts = Join-Path $taskRoot 'artifacts'
    $taskFiles = @()
    $taskMiniZip = Join-Path $taskArtifacts "GlanceRelay-$taskVersion-miniprogram-candidate.zip"
    Compress-Archive -LiteralPath (Join-Path $taskArtifacts 'miniprogram-candidate') -DestinationPath $taskMiniZip -Force
    $taskFiles += $taskMiniZip
    if ($IncludeDesktop) {
        $taskDesktop = Join-Path $taskArtifacts 'miniprogram-desktop'
        if (!(Test-Path -LiteralPath (Join-Path $taskDesktop 'PulseDesk.exe')) -or !(Test-Path -LiteralPath (Join-Path $taskDesktop 'ble\GlanceRelay.Ble.exe'))) {
            throw '请先生成 artifacts/miniprogram-desktop 的主程序与 BLE 组件'
        }
        Copy-Item -LiteralPath (Join-Path $taskRoot 'LICENSE.md'),(Join-Path $taskRoot 'THIRD_PARTY_NOTICES.md') -Destination $taskDesktop -Force
        Copy-Item -LiteralPath (Join-Path $taskRoot 'licenses') -Destination $taskDesktop -Recurse -Force
        New-Item -ItemType Directory -Path (Join-Path $taskDesktop 'scripts') -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $taskRoot 'scripts\Allow-Lan.ps1') -Destination (Join-Path $taskDesktop 'scripts') -Force
        $taskGuide = @'
# 屏脉 Windows 小程序配套候选版

先通过托盘退出已有屏脉，再运行本目录的 PulseDesk.exe。配对配置沿用原版本，不需要同时启动两个采集端。

在微信开发者工具加载另一个小程序候选包，填写自己的 AppID 并完成真机调试；进入小程序后扫描电脑托盘「配对手机」里的二维码。

如需放行局域网，在本目录打开管理员 PowerShell，执行：

```powershell
./scripts/Allow-Lan.ps1 -Program ./PulseDesk.exe
```

硬件驱动与管理员采集权限沿用正式版要求，缺失指标显示「—」。本机 BLE 能力检查报告支持，但实际广播被系统中止，尚未通过蓝牙真机验收。

该目录是离线候选版，未替换已安装的正式版本，也没有发布到微信平台。完整源码及验证文档在项目工作区；小程序候选包的 docs 中附有导入与提审说明。
'@
        $taskGuide | Set-Content -LiteralPath (Join-Path $taskDesktop '使用说明.md') -Encoding utf8
        $taskDesktopZip = Join-Path $taskArtifacts "GlanceRelay-$taskVersion-miniprogram-windows-candidate.zip"
        Compress-Archive -LiteralPath $taskDesktop -DestinationPath $taskDesktopZip -Force
        $taskFiles += $taskDesktopZip
    }
    $taskHashes = foreach ($taskFile in $taskFiles) { (Get-FileHash -LiteralPath $taskFile -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($taskFile) }
    $taskHashes | Set-Content -LiteralPath (Join-Path $taskArtifacts 'miniprogram-candidate-SHA256SUMS.txt') -Encoding utf8
    Write-Output '候选包及独立 SHA-256 清单已生成；没有执行平台上传或发布。'
} finally { Pop-Location }
