$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskTools = Join-Path $taskRoot '.tools'
New-Item -ItemType Directory -Force -Path $taskTools | Out-Null
$taskArchive = Join-Path $taskTools 'platform-tools-33.0.2-windows.zip'
if (!(Test-Path -LiteralPath $taskArchive)) {
    & curl.exe --fail --location --silent --show-error --connect-timeout 20 --max-time 120 'https://dl.google.com/android/repository/platform-tools_r33.0.2-windows.zip' --output $taskArchive
    if ($LASTEXITCODE -ne 0) { throw 'USB 直连工具下载失败' }
}
if ((Get-FileHash -LiteralPath $taskArchive -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'c8cd6757416cc31b0d838a9d294eda13863450d156ffa45c29dcdb2bcd7f08fe') { throw 'USB 直连工具完整性校验失败' }
$taskSource = Join-Path $taskTools 'usb-tools-source'
$taskOutput = Join-Path $taskTools 'usb-adb'
Expand-Archive -LiteralPath $taskArchive -DestinationPath $taskSource -Force
New-Item -ItemType Directory -Force -Path $taskOutput | Out-Null
foreach ($taskName in @('adb.exe','AdbWinApi.dll','AdbWinUsbApi.dll','NOTICE.txt')) {
    Copy-Item -LiteralPath (Join-Path $taskSource ('platform-tools\' + $taskName)) -Destination $taskOutput -Force
}
Write-Output 'USB 直连工具已校验，原始第三方许可已保留。'
