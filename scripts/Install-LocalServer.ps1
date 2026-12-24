param([switch]$Elevated)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskManifestPath = Join-Path $taskRoot 'artifacts\local-server-install.json'
$taskReportPath = Join-Path $taskRoot 'artifacts\local-server-install-result.json'
$taskAdministrator = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (!$taskAdministrator) {
    if ($Elevated) { throw 'Windows 管理员授权未完成' }
    $taskShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $taskArguments = @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $PSCommandPath + '"'),'-Elevated')
    $taskChild = Start-Process -FilePath $taskShell -ArgumentList $taskArguments -Verb RunAs -WindowStyle Hidden -PassThru
    $taskChild.WaitForExit()
    if ($taskChild.ExitCode -ne 0) { throw '本地服务端升级未完成，请查看安装结果与 MSI 日志' }
    if (!(Test-Path -LiteralPath $taskReportPath)) { throw '升级进程未生成结果记录' }
    $taskSummary = Get-Content -LiteralPath $taskReportPath -Raw -Encoding utf8 | ConvertFrom-Json
    if ($taskSummary.status -ne 'installed') { throw '安装结果未达到预期' }
    Write-Output ('最新服务端已安装并启动：' + $taskSummary.installedVersion + '；' + $taskSummary.installDirectory)
    exit 0
}

$taskResult = [ordered]@{ status='preparing'; installedVersion=$null; installDirectory=$null }
$taskStopped = $false
$taskExecutable = $null
try {
    $taskManifest = Get-Content -LiteralPath $taskManifestPath -Raw -Encoding utf8 | ConvertFrom-Json
    $taskPackage = (Resolve-Path -LiteralPath $taskManifest.package).Path
    $taskAllowed = (Join-Path $taskRoot 'artifacts') + [IO.Path]::DirectorySeparatorChar
    if (!$taskPackage.StartsWith($taskAllowed,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetExtension($taskPackage) -ne '.msi') { throw '安装包不在预期工作区或格式错误' }
    if ((Get-FileHash -LiteralPath $taskPackage -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskManifest.packageSha256) { throw '安装包 SHA-256 校验失败' }
    $taskKeys = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')
    $taskRegistrations = @(Get-ItemProperty -Path $taskKeys -ErrorAction SilentlyContinue | Where-Object { $_.Publisher -eq 'AriesOxO' -and $_.DisplayName -like '屏脉 GlanceRelay*' -and $_.WindowsInstaller -eq 1 })
    if ($taskRegistrations.Count -ne 1) { throw '当前服务端安装登记不唯一，停止升级' }
    $taskPrevious = $taskRegistrations[0]
    $taskInstallDirectory = [IO.Path]::GetFullPath($taskPrevious.InstallLocation).TrimEnd('\')
    $taskExpectedDirectory = [IO.Path]::GetFullPath((Join-Path $env:ProgramFiles 'GlanceRelay')).TrimEnd('\')
    if (![string]::Equals($taskInstallDirectory,$taskExpectedDirectory,[StringComparison]::OrdinalIgnoreCase)) { throw '当前安装位置与已确认的目录不一致' }
    $taskExecutable = Join-Path $taskInstallDirectory '电脑端\PulseDesk.exe'
    if (!(Test-Path -LiteralPath $taskExecutable)) { throw '当前服务端程序缺失' }
    $taskResult.previousVersion = $taskPrevious.DisplayVersion
    $taskResult.installDirectory = $taskInstallDirectory
    $taskResult.package = $taskPackage
    $taskStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $taskLog = Join-Path $taskRoot ('artifacts\local-server-install-' + $taskStamp + '.log')
    $taskResult.installerLog = $taskLog
    $taskBackup = Join-Path $taskRoot ('.tools\local-server-backup-' + $taskStamp + '-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $taskBackup -Force | Out-Null
    $taskConfigurationDirectory = Join-Path $env:LOCALAPPDATA 'PulseDesk'
    $taskHashesBefore = @{}
    foreach ($taskName in @('config.json','server.pfx')) {
        $taskFile = Join-Path $taskConfigurationDirectory $taskName
        if (Test-Path -LiteralPath $taskFile) { Copy-Item -LiteralPath $taskFile -Destination $taskBackup; $taskHashesBefore[$taskName] = (Get-FileHash -LiteralPath $taskFile -Algorithm SHA256).Hash }
    }
    $taskResult.privateBackupDirectory = $taskBackup
    $taskStartup = (Get-ItemProperty 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue).PulseDesk
    $taskResult.status = 'installing'
    $taskResult | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $taskReportPath -Encoding utf8
    foreach ($taskProcess in @(Get-Process -Name PulseDesk -ErrorAction SilentlyContinue)) {
        if (![string]::Equals($taskProcess.Path,$taskExecutable,[StringComparison]::OrdinalIgnoreCase)) { throw '发现其他位置的服务端进程，停止升级' }
        Stop-Process -Id $taskProcess.Id -Force
        $taskProcess.WaitForExit(5000) | Out-Null
        $taskStopped = $true
    }
    $taskInstaller = Join-Path $env:WINDIR 'System32\msiexec.exe'
    $taskArguments = @('/i',('"' + $taskPackage + '"'),'/qn','/norestart',('APPDIR="' + $taskInstallDirectory + '"'),'/l*v',('"' + $taskLog + '"'))
    if ($taskPrevious.DisplayVersion -eq $taskManifest.version -and $taskPrevious.PSChildName -eq $taskManifest.productCode) {
        # 本地修复保持产品版本，强制刷新同版本文件，避免 MSI 维护模式保留旧界面。
        $taskArguments += @('REINSTALL=ALL','REINSTALLMODE=amus')
    }
    $taskInstall = Start-Process -FilePath $taskInstaller -ArgumentList $taskArguments -WindowStyle Hidden -PassThru -Wait
    if ($taskInstall.ExitCode -notin 0,3010) { throw ('MSI 安装失败，退出码：' + $taskInstall.ExitCode) }
    $taskResult.installerExitCode = $taskInstall.ExitCode
    $taskCurrent = Get-ItemProperty -LiteralPath ('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\' + $taskManifest.productCode) -ErrorAction Stop
    if ($taskCurrent.DisplayVersion -ne $taskManifest.version) { throw '系统登记版本与构建版本不一致' }
    if ($taskPrevious.PSChildName -ne $taskManifest.productCode -and (Test-Path -LiteralPath $taskPrevious.PSPath)) { throw '旧 MSI 安装登记仍存在' }
    $taskDesktopDll = Join-Path $taskInstallDirectory '电脑端\PulseDesk.dll'
    $taskBleDll = Join-Path $taskInstallDirectory '电脑端\GlanceRelay.Ble.dll'
    if (!(Test-Path -LiteralPath $taskBleDll)) { $taskBleDll = Join-Path $taskInstallDirectory '电脑端\ble\GlanceRelay.Ble.dll' }
    if ((Get-FileHash -LiteralPath $taskDesktopDll -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskManifest.desktopSha256) { throw '已安装主程序与本地构建不一致' }
    if ((Get-FileHash -LiteralPath $taskBleDll -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskManifest.bleSha256) { throw '已安装 BLE 组件与本地构建不一致' }
    foreach ($taskName in $taskHashesBefore.Keys) {
        if ((Get-FileHash -LiteralPath (Join-Path $taskConfigurationDirectory $taskName) -Algorithm SHA256).Hash -ne $taskHashesBefore[$taskName]) { throw '升级改变了既有配对配置或证书' }
    }
    $taskResult.pairingPreserved = $true
    $taskShortcutPath = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\屏脉 GlanceRelay.lnk'
    $taskShortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($taskShortcutPath)
    if ($taskShortcut.TargetPath -ne (Join-Path $taskInstallDirectory 'GlanceRelay.exe')) { throw '开始菜单入口没有指向新安装目录' }
    $taskResult.startMenuVerified = $true
    & (Join-Path $taskInstallDirectory 'scripts\Allow-Lan.ps1') -Program $taskExecutable
    foreach ($taskRuleName in @('PulseDesk-LAN-HTTPS','PulseDesk-LAN-Discovery','PulseDesk-LAN-MiniProgram')) {
        $taskRule = Get-NetFirewallRule -Name $taskRuleName -ErrorAction Stop
        $taskApplication = $taskRule | Get-NetFirewallApplicationFilter
        if (![string]::Equals($taskApplication.Program,$taskExecutable,[StringComparison]::OrdinalIgnoreCase)) {
            $taskApplication | Set-NetFirewallApplicationFilter -Program $taskExecutable | Out-Null
        }
        if ($taskRule.Enabled -ne 'True' -or $taskRule.Action -ne 'Allow') { throw '局域网防火墙规则没有启用允许访问' }
    }
    $taskResult.firewallConfigured = $true
    $taskStartupAfter = (Get-ItemProperty 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue).PulseDesk
    if ($taskStartupAfter -ne $taskStartup) { throw '升级改变了既有登录启动配置' }
    $taskResult.startupPreserved = $true
    $taskStarted = Start-Process -FilePath $taskExecutable -ArgumentList '--background' -WorkingDirectory (Split-Path $taskExecutable) -WindowStyle Hidden -PassThru
    $taskDeadline = (Get-Date).AddSeconds(40)
    $taskHealthy = $false
    do {
        $taskStarted.Refresh()
        if ($taskStarted.HasExited) { throw ('新服务端启动后退出，退出码：' + $taskStarted.ExitCode) }
        try {
            $taskHealth = Invoke-RestMethod -Uri 'http://127.0.0.1:47630/api/health' -TimeoutSec 2
            $taskListener = Get-NetTCPConnection -LocalPort 47630 -State Listen -ErrorAction Stop | Where-Object { $_.OwningProcess -eq $taskStarted.Id }
            $taskHealthy = $taskListener -and $taskHealth.version -eq $taskManifest.version
        } catch { }
        if (!$taskHealthy) { Start-Sleep -Milliseconds 500 }
    } while (!$taskHealthy -and (Get-Date) -lt $taskDeadline)
    if (!$taskHealthy) { throw '新服务端健康检查超时' }
    foreach ($taskName in $taskHashesBefore.Keys) {
        if ((Get-FileHash -LiteralPath (Join-Path $taskConfigurationDirectory $taskName) -Algorithm SHA256).Hash -ne $taskHashesBefore[$taskName]) { throw '启动后配对配置或证书与升级前不一致' }
    }
    $taskResult.installedVersion = $taskHealth.version
    $taskResult.processId = $taskStarted.Id
    $taskResult.status = 'installed'
    $taskResult | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $taskReportPath -Encoding utf8
    Write-Output ('本地服务端升级成功：' + $taskHealth.version)
} catch {
    $taskResult.status = 'failed'
    $taskResult.error = $_.Exception.Message
    $taskResult | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $taskReportPath -Encoding utf8
    if ($taskStopped -and $taskExecutable -and (Test-Path -LiteralPath $taskExecutable) -and !(Get-Process -Name PulseDesk -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath $taskExecutable -ArgumentList '--background' -WindowStyle Hidden | Out-Null
    }
    throw
}
