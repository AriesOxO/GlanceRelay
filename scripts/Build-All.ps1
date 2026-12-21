$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
& (Join-Path $PSScriptRoot 'Build-Desktop.ps1')
& (Join-Path $PSScriptRoot 'Build-Android.ps1')
& (Join-Path $PSScriptRoot 'Package.ps1')
