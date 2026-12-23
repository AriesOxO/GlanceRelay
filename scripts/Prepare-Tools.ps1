param([switch]$DotNetOnly)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskTools = Join-Path $taskRoot '.tools'
New-Item -ItemType Directory -Force -Path $taskTools | Out-Null
function Get-VerifiedArchive([string]$Url,[string]$Path,[string]$Expected,[string]$Algorithm='SHA256') {
    if (-not (Test-Path -LiteralPath $Path)) {
        & curl.exe --fail --location --silent --show-error --connect-timeout 20 --max-time 360 $Url --output $Path
        if ($LASTEXITCODE -ne 0) { throw '构建工具下载失败' }
    }
    if ((Get-FileHash -LiteralPath $Path -Algorithm $Algorithm).Hash.ToLowerInvariant() -ne $Expected.ToLowerInvariant()) { throw '构建工具完整性校验失败，请移除该下载文件后重试' }
}
if (-not (Test-Path -LiteralPath (Join-Path $taskTools 'dotnet\dotnet.exe'))) {
    $taskZip = Join-Path $taskTools 'dotnet-sdk-alt.zip'
    Get-VerifiedArchive 'https://dotnetcli.blob.core.windows.net/dotnet/Sdk/8.0.428/dotnet-sdk-8.0.428-win-x64.zip' $taskZip 'cce1dc5cfb2c5b73ddd9d3658f6009deb85be3a58dbec44a6dfe3910bb32b044ad2fc6bb28c77aded70c73270a204d207fe790dcb82ffca6c7b42c1335b51c21' 'SHA512'
    Expand-Archive -LiteralPath $taskZip -DestinationPath (Join-Path $taskTools 'dotnet') -Force
}
if ($DotNetOnly) { return }
if (-not (Test-Path -LiteralPath (Join-Path $taskTools 'android-platform\android-35-ext15\android.jar'))) {
    $taskZip = Join-Path $taskTools 'platform.zip'
    Get-VerifiedArchive 'https://dl.google.com/android/repository/platform-35-ext15_r01.zip' $taskZip 'a93712aedd4f851d9cf1f7281f7c4fe5581ce03a9df37ffc8c53a487eadf311f'
    Expand-Archive -LiteralPath $taskZip -DestinationPath (Join-Path $taskTools 'android-platform') -Force
}
if (-not (Test-Path -LiteralPath (Join-Path $taskTools 'android-build-tools\android-15\aapt2.exe'))) {
    $taskZip = Join-Path $taskTools 'build-tools.zip'
    Get-VerifiedArchive 'https://dl.google.com/android/repository/build-tools_r35_windows.zip' $taskZip '5753c679a1b90bcf6fbc9945a2ce39dfb9e74f1df0831a1e1866ae5b594326f0'
    Expand-Archive -LiteralPath $taskZip -DestinationPath (Join-Path $taskTools 'android-build-tools') -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $taskTools 'java-libs') | Out-Null
Get-VerifiedArchive 'https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar' (Join-Path $taskTools 'java-libs\zxing-core-3.5.3.jar') '8d8064c1636fdaef7189dd9055c7d59950a8940a12f2293956446ec3c109fd82'
if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) { throw '请安装 JDK 21 并配置 JAVA_HOME' }
Write-Output '构建工具已准备，下载文件完整性校验通过。'
