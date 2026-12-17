$ErrorActionPreference = 'Stop'
$taskProcesses = @(Get-Process -Name PulseDesk -ErrorAction SilentlyContinue)
if ($taskProcesses.Count -eq 0) { Write-Output '屏脉服务端后台已全部停止。'; exit 0 }
$taskAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $taskAdmin) {
    $taskShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $taskChild = Start-Process -FilePath $taskShell -ArgumentList '-NoProfile','-File',('"' + $PSCommandPath + '"') -Verb RunAs -WindowStyle Hidden -PassThru
    $taskChild.WaitForExit()
    if ($taskChild.ExitCode -ne 0) { throw '停止服务端后台失败。' }
} else {
    foreach ($taskProcess in $taskProcesses) {
        if ($taskProcess.ProcessName -ne 'PulseDesk') { throw '进程与屏脉服务端不符，停止处理。' }
        Stop-Process -Id $taskProcess.Id -Force -ErrorAction Stop
        $taskProcess.WaitForExit(5000) | Out-Null
    }
}
if (Get-Process -Name PulseDesk -ErrorAction SilentlyContinue) { throw '仍有屏脉服务端后台进程。' }
Write-Output '屏脉服务端后台已全部停止。'
