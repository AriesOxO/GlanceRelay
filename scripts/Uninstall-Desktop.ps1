param([string]$LogDirectory)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'Stop-Desktop.ps1')
if (-not $?) { throw '后台服务未能停止，暂不执行卸载。' }
if (-not $LogDirectory) { $LogDirectory = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path 'artifacts' }
New-Item -ItemType Directory -Path $LogDirectory -Force | Out-Null
function Get-GlanceInstallations {
    $taskRegistryPaths = @('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
    @(Get-ItemProperty -Path $taskRegistryPaths -ErrorAction SilentlyContinue | Where-Object {
        $_.Publisher -eq 'AriesOxO' -and ($_.DisplayName -like '屏脉 GlanceRelay*' -or $_.DisplayName -like '屏脉安装交互验证*')
    })
}
for ($taskAttempt = 0; $taskAttempt -lt 20; $taskAttempt++) {
    $taskInstalled = @(Get-GlanceInstallations)
    if ($taskInstalled.Count -eq 0) { Write-Output '确认屏脉已卸载，可以开始下一次安装测试。'; exit 0 }
    $taskRegistration = $taskInstalled | Sort-Object @{Expression={if ($_.WindowsInstaller -eq 1) {1} else {0}}} | Select-Object -First 1
    $taskCode = [guid]::Empty
    if (-not [guid]::TryParse($taskRegistration.PSChildName,[ref]$taskCode)) { throw '安装登记标识无效，停止卸载。' }
    $taskInstalledDirectory = $taskRegistration.InstallLocation
    $taskLog = Join-Path $LogDirectory ('uninstall-before-test-' + $taskCode.ToString('N') + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
    if ($taskRegistration.WindowsInstaller -eq 1) {
        $taskExecutable = Join-Path $env:WINDIR 'System32\msiexec.exe'
        $taskArguments = @('/x',$taskCode.ToString('B'),'/qn','/norestart','/l*v',('"' + $taskLog + '"'))
    } else {
        $taskMatch = [regex]::Match($taskRegistration.UninstallString,'^"([^"]+)"')
        if (-not $taskMatch.Success) { throw '没有找到系统登记的 EXE 卸载入口。' }
        $taskExecutable = [IO.Path]::GetFullPath($taskMatch.Groups[1].Value)
        $taskExpectedCache = [IO.Path]::GetFullPath((Join-Path $env:ProgramData 'Package Cache')) + [IO.Path]::DirectorySeparatorChar
        if (-not $taskExecutable.StartsWith($taskExpectedCache,[StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $taskExecutable)) { throw '系统卸载器不在预期缓存目录内或已缺失。' }
        $taskArguments = @('/burn.clean.room','/uninstall','/quiet','/norestart','/log',('"' + $taskLog + '"'))
    }
    Write-Output ('正在卸载之前的安装：' + $taskRegistration.DisplayName)
    $taskProcess = Start-Process -FilePath $taskExecutable -ArgumentList $taskArguments -Verb RunAs -WindowStyle Hidden -PassThru
    $taskProcess.WaitForExit()
    if ($taskProcess.ExitCode -notin 0,3010,1605) { throw "卸载失败，退出码 $($taskProcess.ExitCode)，详见 $taskLog" }
    if (Get-ItemProperty -LiteralPath $taskRegistration.PSPath -ErrorAction SilentlyContinue) { throw '卸载后仍有系统登记，停止开始新的测试。' }
    if ($taskInstalledDirectory -and [IO.Path]::IsPathRooted($taskInstalledDirectory) -and (Test-Path -LiteralPath (Join-Path $taskInstalledDirectory '电脑端\PulseDesk.exe'))) {
        throw '卸载后仍有已安装的程序文件，停止开始新的测试。'
    }
}
throw '安装登记过多或卸载没有完成，停止开始新的测试。'
