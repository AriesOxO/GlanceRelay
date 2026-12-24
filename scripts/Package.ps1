$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskVersion = (Get-Content -Raw (Join-Path $taskRoot 'package.json') | ConvertFrom-Json).version
& (Join-Path $PSScriptRoot 'Build-Desktop.ps1') -FrameworkDependent
& (Join-Path $PSScriptRoot 'Prepare-PawnIO.ps1')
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
