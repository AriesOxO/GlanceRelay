param([switch]$Elevated)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$taskLogDirectory = Join-Path $env:LOCALAPPDATA 'PulseDesk'
New-Item -ItemType Directory -Path $taskLogDirectory -Force | Out-Null
$taskLog = Join-Path $taskLogDirectory ('stop-' + $PID + '.log')
Start-Transcript -LiteralPath $taskLog -Force | Out-Null
try {
$taskProcesses = @(Get-Process -Name PulseDesk -ErrorAction SilentlyContinue)
if ($taskProcesses.Count -eq 0) { Write-Output '屏脉服务端后台已全部停止。'; exit 0 }
$taskAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $taskAdmin) {
    if ($Elevated) { throw 'Windows 管理员授权未完成' }
    $taskShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $taskChild = Start-Process -FilePath $taskShell -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $PSCommandPath + '"'),'-Elevated' -Verb RunAs -WindowStyle Hidden -PassThru
    $taskChild.WaitForExit()
    if ($taskChild.ExitCode -ne 0) {
        $taskChildLog = Join-Path $taskLogDirectory ('stop-' + $taskChild.Id + '.log')
        $taskDetail = if (Test-Path -LiteralPath $taskChildLog) { (Get-Content -LiteralPath $taskChildLog -Encoding UTF8 -Tail 20) -join "`n" } else { '请查看管理员账户的 PulseDesk 目录下 stop-*.log。' }
        throw ('停止服务端后台失败，退出码：' + $taskChild.ExitCode + "`n" + $taskDetail)
    }
} else {
    foreach ($taskProcess in $taskProcesses) {
        if ($taskProcess.ProcessName -ne 'PulseDesk') { throw '进程与屏脉服务端不符，停止处理。' }
        Stop-Process -Id $taskProcess.Id -Force -ErrorAction Stop
        $taskProcess.WaitForExit(5000) | Out-Null
    }
}
if (Get-Process -Name PulseDesk -ErrorAction SilentlyContinue) { throw '仍有屏脉服务端后台进程。' }
Write-Output '屏脉服务端后台已全部停止。'

} catch {
    Write-Error ($_ | Out-String) -ErrorAction Continue
    Write-Output ('诊断日志：' + $taskLog)
    exit 1
} finally { Stop-Transcript | Out-Null }
