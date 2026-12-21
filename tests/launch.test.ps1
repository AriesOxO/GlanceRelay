param([switch]$SkipDialog)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskWork = Join-Path $taskRoot ('.tools\launch-regression-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path (Join-Path $taskWork 'scripts'),(Join-Path $taskWork 'artifacts\desktop') | Out-Null
$taskShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$taskCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
function Assert-Launch($Condition, [string]$Message) { if (!$Condition) { throw $Message } }
$taskSource = Join-Path $taskWork 'Collector.cs'
$taskExecutable = Join-Path $taskWork 'artifacts\desktop\PulseDesk.exe'
[IO.File]::WriteAllText($taskSource, @'
using System;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
internal static class Collector {
    private static int Main() {
        string mode = Environment.GetEnvironmentVariable("GLANCE_TEST_MODE");
        if (mode == "immediate") return 7;
        if (mode == "delayed") { Thread.Sleep(1200); return 9; }
        if (mode == "timeout") { Thread.Sleep(15000); return 0; }
        var listener = new TcpListener(IPAddress.Loopback, 48639); listener.Start();
        while (true) { using (var client = listener.AcceptTcpClient()) using (var stream = client.GetStream()) {
            byte[] request = new byte[4096]; stream.Read(request, 0, request.Length);
            string body = "{\"version\":\"test\"}";
            byte[] response = Encoding.UTF8.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n" + body);
            stream.Write(response, 0, response.Length); } }
    }
}
'@)
& $taskCompiler /nologo /target:winexe ('/out:' + $taskExecutable) $taskSource
Assert-Launch ($LASTEXITCODE -eq 0) '模拟采集端编译失败'
$taskScript = Join-Path $taskWork 'scripts\Start-Desktop.ps1'
$taskText = [IO.File]::ReadAllText((Join-Path $taskRoot 'scripts\Start-Desktop.ps1')).Replace('47630','48639').Replace('AddSeconds(30)','AddSeconds(4)')
[IO.File]::WriteAllText($taskScript,$taskText,[Text.UTF8Encoding]::new($true))
$taskPreviousMode = $env:GLANCE_TEST_MODE
$taskPreviousPolicy = $env:PSExecutionPolicyPreference
try {
    foreach ($taskMode in @('immediate','delayed','timeout','healthy')) {
        $env:GLANCE_TEST_MODE = $taskMode
        $env:PSExecutionPolicyPreference = 'Restricted'
        $taskOutput = & $taskShell -NoProfile -ExecutionPolicy Bypass -File $taskScript -Background 2>&1 | Out-String
        $taskCode = $LASTEXITCODE
        if ($taskMode -eq 'healthy') {
            Assert-Launch ($taskCode -eq 0 -and $taskOutput.Contains('屏脉已启动')) '正常启动未通过健康检查'
            # 重复启动应复用同目录的健康实例。
            & $taskShell -NoProfile -ExecutionPolicy Bypass -File $taskScript -Background | Out-Null
            Assert-Launch ($LASTEXITCODE -eq 0) '重复启动未复用正常实例'
        } else {
            Assert-Launch ($taskCode -ne 0 -and !$taskOutput.Contains('屏脉已启动')) ($taskMode + ' 错误地报告启动成功')
            if ($taskMode -eq 'immediate') { Assert-Launch ($taskOutput.Contains('退出码：7')) '未保留即时退出码' }
            if ($taskMode -eq 'delayed') { Assert-Launch ($taskOutput.Contains('退出码：9')) '未检测延迟退出' }
            if ($taskMode -eq 'timeout') { Assert-Launch ($taskOutput.Contains('健康检查超时')) '未检测健康检查超时' }
        }
        Get-Process -Name PulseDesk -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $taskExecutable } | Stop-Process -Force
        Write-Output ('通过：' + $taskMode)
    }
    if (!$SkipDialog) {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $taskLauncher = Join-Path $taskWork 'GlanceRelay.exe'
    & $taskCompiler /nologo /target:winexe /platform:x64 ('/out:' + $taskLauncher) /r:System.Windows.Forms.dll (Join-Path $taskRoot 'installer\ApplicationLauncher.cs')
    Assert-Launch ($LASTEXITCODE -eq 0) '启动器编译失败'
    [IO.File]::WriteAllText((Join-Path $taskWork 'scripts\Install-Desktop.ps1'), "[Console]::OutputEncoding = [Text.UTF8Encoding]::new(`$false)`nthrow '模拟驱动初始化失败'",[Text.UTF8Encoding]::new($true))
    $taskProcess = Start-Process -FilePath $taskLauncher -PassThru
    try {
        $taskDeadline = (Get-Date).AddSeconds(10)
        do {
            $taskWindow = [Windows.Automation.AutomationElement]::RootElement.FindFirst([Windows.Automation.TreeScope]::Children,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$taskProcess.Id))
            if (!$taskWindow) { Start-Sleep -Milliseconds 100 }
        } while (!$taskWindow -and (Get-Date) -lt $taskDeadline)
        Assert-Launch ($null -ne $taskWindow) '未出现启动失败对话框'
        $taskNames = ($taskWindow.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }) -join "`n"
        Assert-Launch ($taskNames.Contains('模拟驱动初始化失败') -and $taskNames.Contains('launcher.log')) '对话框未保留中文原因和日志位置'
        $taskWindow.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close()
        $taskProcess.WaitForExit()
        Assert-Launch ($taskProcess.ExitCode -eq 1) '启动器没有返回失败状态'
        Write-Output '通过：受限策略启动、中文真实错误与日志提示'
    } finally { if (!$taskProcess.HasExited) { $taskProcess.Kill() } }
    }
} finally {
    $env:GLANCE_TEST_MODE = $taskPreviousMode
    $env:PSExecutionPolicyPreference = $taskPreviousPolicy
    Get-Process -Name PulseDesk -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $taskExecutable } | Stop-Process -Force
}
