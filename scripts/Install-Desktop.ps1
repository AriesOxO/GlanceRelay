param([switch]$Background, [switch]$Elevated)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$taskLogDirectory = Join-Path $env:LOCALAPPDATA 'PulseDesk'
New-Item -ItemType Directory -Path $taskLogDirectory -Force | Out-Null
$taskLog = Join-Path $taskLogDirectory ('install-' + $PID + '.log')
Start-Transcript -LiteralPath $taskLog -Force | Out-Null
try {
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskExecutable = Join-Path $taskRoot '电脑端\PulseDesk.exe'
if (-not (Test-Path -LiteralPath $taskExecutable)) { $taskExecutable = Join-Path $taskRoot 'artifacts\desktop\PulseDesk.exe' }
if (-not (Test-Path -LiteralPath $taskExecutable)) { throw '发行包缺少电脑采集端' }
# 轻量版在停止现有采集进程或安装驱动之前检查运行环境。
if (-not (Test-Path -LiteralPath (Join-Path (Split-Path $taskExecutable) 'coreclr.dll'))) {
    $taskRuntimeRoot = Join-Path $env:ProgramW6432 'dotnet'
    $taskDotnet = Join-Path $taskRuntimeRoot 'dotnet.exe'
    function Test-GlanceRuntime([string]$Framework) {
        if (-not (Test-Path -LiteralPath $taskDotnet)) { return $false }
        return [bool](@(& $taskDotnet --list-runtimes) -match ('^' + [regex]::Escape($Framework) + ' 8\.0\.\d+ '))
    }
    $taskRequirements = [ordered]@{
        'Microsoft.WindowsDesktop.App' = 'Microsoft.DotNet.DesktopRuntime.8'
        'Microsoft.AspNetCore.App' = 'Microsoft.DotNet.AspNetCore.8'
    }
    foreach ($taskFramework in $taskRequirements.Keys) {
        if (Test-GlanceRuntime $taskFramework) { continue }
        if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) { throw '未找到 WinGet，请改用轻量版 EXE 补齐依赖或使用离线版。' }
        Write-Output "正在通过 WinGet 补装 $taskFramework 8.0 x64…"
        & winget.exe install --exact --id $taskRequirements[$taskFramework] --source winget --architecture x64 --interactive
        if (-not (Test-GlanceRuntime $taskFramework)) { throw "未检测到 $taskFramework 8.0 x64，已中止。可改用轻量版 EXE 或离线版。" }
    }
    if (-not (Test-GlanceRuntime 'Microsoft.NETCore.App')) { throw '缺少 .NET 8 基础运行时，请修复运行时或使用离线版。' }
}
$taskAdministrator = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $taskAdministrator) {
    if ($Elevated) { throw 'Windows 管理员授权未完成' }
    $taskShell = (Get-Process -Id $PID).Path
    $taskArguments = @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $PSCommandPath + '"'))
    $taskArguments += '-Elevated'
    if ($Background) { $taskArguments += '-Background' }
    $taskChild = Start-Process -FilePath $taskShell -ArgumentList $taskArguments -Verb RunAs -WindowStyle Hidden -PassThru
    $taskChild.WaitForExit()
    if ($taskChild.ExitCode -ne 0) {
        $taskChildLog = Join-Path $taskLogDirectory ('install-' + $taskChild.Id + '.log')
        $taskDetail = if (Test-Path -LiteralPath $taskChildLog) { (Get-Content -LiteralPath $taskChildLog -Encoding UTF8 -Tail 20) -join "`n" } else { '请查看管理员账户的 PulseDesk 目录下 install-*.log。' }
        throw ('管理员安装流程失败，退出码：' + $taskChild.ExitCode + "`n" + $taskDetail)
    }
    Write-Output '管理员安装与启动流程已完成。'
    exit 0
}
$taskDriver = Get-Service -Name PawnIO -ErrorAction SilentlyContinue
$taskDriverLibrary = Join-Path $env:ProgramFiles 'PawnIO\PawnIOLib.dll'
if (-not $taskDriver -or -not (Test-Path -LiteralPath $taskDriverLibrary)) {
    $taskInstaller = Join-Path $taskRoot 'drivers\PawnIO_setup.exe'
    $taskMetadata = Join-Path $taskRoot 'drivers\PawnIO.json'
    if (-not (Test-Path -LiteralPath $taskInstaller)) { $taskInstaller = Join-Path $taskRoot '.tools\PawnIO_setup.exe'; $taskMetadata = Join-Path $taskRoot 'installer\PawnIO.json' }
    $taskManifest = Get-Content -LiteralPath $taskMetadata -Raw | ConvertFrom-Json
    if ((Get-FileHash -LiteralPath $taskInstaller -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskManifest.sha256) { throw 'PawnIO 安装器完整性校验失败' }
    $taskSignature = Get-AuthenticodeSignature -LiteralPath $taskInstaller
    if ($taskSignature.Status -ne 'Valid' -or $taskSignature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne $taskManifest.signer) { throw 'PawnIO 安装器官方签名校验失败' }
    $taskInstall = Start-Process -FilePath $taskInstaller -ArgumentList '-install','-silent' -Wait -PassThru -WindowStyle Hidden
    if ($taskInstall.ExitCode -notin 0,3010 -or -not (Get-Service -Name PawnIO -ErrorAction SilentlyContinue)) { throw 'PawnIO 驱动安装失败' }
    Write-Output '官方签名 PawnIO 驱动已安装。'
} else { Write-Output '检测到已安装 PawnIO，跳过重复安装。' }
$taskService = Get-Service -Name PawnIO
if ($taskService.Status -ne 'Running') { Start-Service -Name PawnIO }
$taskSession = (Get-Process -Id $PID).SessionId
$taskRunning = @(Get-Process -Name PulseDesk -ErrorAction SilentlyContinue | Where-Object {$_.SessionId -eq $taskSession})
foreach($taskProcess in $taskRunning) { Stop-Process -Id $taskProcess.Id; $taskProcess.WaitForExit(5000) | Out-Null }
$taskArguments = if ($Background) { @('--background') } else { @() }
if ($taskArguments.Count) { $taskStarted = Start-Process -FilePath $taskExecutable -ArgumentList $taskArguments -WindowStyle Hidden -PassThru }
else { $taskStarted = Start-Process -FilePath $taskExecutable -WindowStyle Hidden -PassThru }
$taskDeadline = (Get-Date).AddSeconds(30)
$taskHealthy = $false
$taskLastError = '健康接口尚未就绪'
do {
    $taskStarted.Refresh()
    if ($taskStarted.HasExited) { throw ('采集端启动后退出，退出码：' + $taskStarted.ExitCode + '。请查看 PulseDesk\collector.log') }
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
Write-Output '电脑采集端已以管理员身份启动。'

} catch {
    Write-Error ($_ | Out-String) -ErrorAction Continue
    Write-Output ('诊断日志：' + $taskLog)
    exit 1
} finally { Stop-Transcript | Out-Null }
