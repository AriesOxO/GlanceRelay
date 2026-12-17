param([switch]$Background, [switch]$Admin)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskExecutable = Join-Path $taskRoot 'artifacts\desktop\PulseDesk.exe'
if (-not (Test-Path -LiteralPath $taskExecutable)) { $taskExecutable = Join-Path $taskRoot '电脑端\PulseDesk.exe' }
if (-not (Test-Path -LiteralPath $taskExecutable)) { throw '请先运行电脑端构建脚本，或从发行包启动 PulseDesk.exe' }
$taskArguments = if ($Background) { '--background' } else { '' }
if ($Admin -and $taskArguments) { Start-Process -FilePath $taskExecutable -ArgumentList $taskArguments -Verb RunAs -WindowStyle Hidden }
elseif ($Admin) { Start-Process -FilePath $taskExecutable -Verb RunAs -WindowStyle Hidden }
elseif ($taskArguments) { Start-Process -FilePath $taskExecutable -ArgumentList $taskArguments -WindowStyle Hidden }
else { Start-Process -FilePath $taskExecutable -WindowStyle Hidden }
Write-Output '屏脉已启动，托盘菜单可打开监控与配对面板。'
