param([string]$Program)
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw '配置防火墙需要管理员权限，请在管理员 PowerShell 中运行本脚本' }
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $Program) { $Program = Join-Path $taskRoot 'artifacts\desktop\PulseDesk.exe' }
if (-not (Test-Path -LiteralPath $Program)) { $Program = Join-Path $taskRoot '电脑端\PulseDesk.exe' }
$taskProgram = (Resolve-Path -LiteralPath $Program).Path
foreach($taskRule in @(@{Name='PulseDesk-LAN-HTTPS';Protocol='TCP';Port=47631},@{Name='PulseDesk-LAN-Discovery';Protocol='UDP';Port=47632},@{Name='PulseDesk-LAN-MiniProgram';Protocol='TCP';Port=47633})) {
    if (-not (Get-NetFirewallRule -Name $taskRule.Name -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -Name $taskRule.Name -DisplayName ('屏脉局域网访问 ' + $taskRule.Protocol) -Direction Inbound -Program $taskProgram -Protocol $taskRule.Protocol -LocalPort $taskRule.Port -RemoteAddress LocalSubnet -Profile Private -Action Allow | Out-Null
    }
}
Write-Output '已允许专用网络内的局域网监控与发现。'
