$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not (Test-Path (Join-Path $taskRoot 'node_modules/esbuild'))) {
    npm ci
    if ($LASTEXITCODE) { throw '小程序构建依赖安装失败' }
}
npm run test:parity
if ($LASTEXITCODE) { throw '小程序候选构建或跨端验收失败' }
& (Join-Path $PSScriptRoot 'Build-Desktop.ps1') -ShareBleRuntime
& (Join-Path $PSScriptRoot 'Build-Android.ps1')
& (Join-Path $PSScriptRoot 'Package.ps1')
