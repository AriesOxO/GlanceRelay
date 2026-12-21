param([switch]$Background, [switch]$Admin)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskExecutable = Join-Path $taskRoot 'artifacts\desktop\PulseDesk.exe'
if (-not (Test-Path -LiteralPath $taskExecutable)) { $taskExecutable = Join-Path $taskRoot '电脑端\PulseDesk.exe' }
if (-not (Test-Path -LiteralPath $taskExecutable)) { throw '请先运行电脑端构建脚本，或从发行包启动 PulseDesk.exe' }
$taskArguments = if ($Background) { '--background' } else { '' }
$taskExisting = Get-Process -Name PulseDesk -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId -and $_.Path -eq $taskExecutable } | Select-Object -First 1
if ($taskExisting) { $taskStarted = $taskExisting }
else {
if ($Admin -and $taskArguments) { $taskStarted = Start-Process -FilePath $taskExecutable -ArgumentList $taskArguments -Verb RunAs -WindowStyle Hidden -PassThru }
elseif ($Admin) { $taskStarted = Start-Process -FilePath $taskExecutable -Verb RunAs -WindowStyle Hidden -PassThru }
elseif ($taskArguments) { $taskStarted = Start-Process -FilePath $taskExecutable -ArgumentList $taskArguments -WindowStyle Hidden -PassThru }
else { $taskStarted = Start-Process -FilePath $taskExecutable -WindowStyle Hidden -PassThru }
}
$taskDeadline = (Get-Date).AddSeconds(30)
$taskHealthy = $false
$taskLastError = '健康接口尚未就绪'
do {
    $taskStarted.Refresh()
    if ($taskStarted.HasExited) {
        # 单实例程序可正常退出并把请求交给同一会话的既有采集端。
        if ($taskStarted.ExitCode -eq 0) {
            $taskOwners = @(Get-NetTCPConnection -LocalPort 47630 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
            $taskExisting = Get-Process -Name PulseDesk -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId -and $_.Id -in $taskOwners } | Select-Object -First 1
            if ($taskExisting) { $taskStarted = $taskExisting }
            else { throw '采集端已退出，未找到同一会话的健康服务' }
        } else { throw ('采集端启动后退出，退出码：' + $taskStarted.ExitCode + '。请查看 PulseDesk\collector.log') }
    }
    try {
        $taskHealth = Invoke-RestMethod -Uri 'http://127.0.0.1:47630/api/health' -TimeoutSec 2
        $taskListener = Get-NetTCPConnection -LocalPort 47630 -State Listen -ErrorAction Stop | Where-Object { $_.OwningProcess -eq $taskStarted.Id }
        $taskHealthy = $taskListener -and -not [string]::IsNullOrWhiteSpace([string]$taskHealth.version)
        if (!$taskHealthy) { $taskLastError = '健康接口不属于本次采集进程或响应无效' }
    } catch { $taskLastError = $_.Exception.Message }
    if (!$taskHealthy) { Start-Sleep -Milliseconds 250 }
} while (!$taskHealthy -and (Get-Date) -lt $taskDeadline)
if (!$taskHealthy) { throw ('采集端健康检查超时：' + $taskLastError + '。请查看 PulseDesk\collector.log') }
$taskStarted.Refresh()
if ($taskStarted.HasExited) { throw ('采集端健康检查后退出，退出码：' + $taskStarted.ExitCode) }
Write-Output '屏脉已启动，托盘菜单可打开监控与配对面板。'
