param([switch]$DebugMode)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskVersion = (Get-Content -Raw (Join-Path $taskRoot 'package.json') | ConvertFrom-Json).version
$taskPlatform = Get-ChildItem -LiteralPath (Join-Path $taskRoot '.tools\android-platform') -Filter android.jar -Recurse | Select-Object -First 1
$taskTools = (Get-ChildItem -LiteralPath (Join-Path $taskRoot '.tools\android-build-tools') -Filter aapt2.exe -Recurse | Select-Object -First 1).Directory.FullName
$taskZxing = Join-Path $taskRoot '.tools\java-libs\zxing-core-3.5.3.jar'
if (-not $taskPlatform -or -not $taskTools -or -not (Test-Path -LiteralPath $taskZxing)) { throw '缺少 Android 构建工具，请先运行准备工具脚本' }
$taskWork = Join-Path $taskRoot '.tools\android-work'
$taskClasses = Join-Path $taskWork 'classes'
$taskDex = Join-Path $taskWork 'dex'
$taskArtifacts = Join-Path $taskRoot 'artifacts'
New-Item -ItemType Directory -Force -Path $taskWork,$taskClasses,$taskDex,$taskArtifacts | Out-Null
$taskManifest = [IO.File]::ReadAllText((Join-Path $taskRoot 'android\AndroidManifest.xml'))
if ($DebugMode) { $taskManifest = $taskManifest.Replace('android:debuggable="false"','android:debuggable="true"') }
[IO.File]::WriteAllText((Join-Path $taskWork 'AndroidManifest.xml'),$taskManifest,[Text.UTF8Encoding]::new($false))
$taskSources = @(Get-ChildItem -LiteralPath (Join-Path $taskRoot 'android\src') -Filter '*.java' -Recurse | ForEach-Object { $_.FullName })
& (Join-Path $env:JAVA_HOME 'bin\javac.exe') '-J-Dfile.encoding=UTF-8' --release 8 '-Xlint:-options' -encoding UTF-8 -classpath ($taskPlatform.FullName + ';' + $taskZxing) -d $taskClasses @taskSources
if ($LASTEXITCODE -ne 0) { throw 'Android Java 编译失败' }
& (Join-Path $env:JAVA_HOME 'bin\jar.exe') --create --file (Join-Path $taskWork 'classes.jar') -C $taskClasses .
if ($LASTEXITCODE -ne 0) { throw 'Android 类打包失败' }
& (Join-Path $taskTools 'd8.bat') --min-api 26 --lib $taskPlatform.FullName --output $taskDex (Join-Path $taskWork 'classes.jar') $taskZxing
if ($LASTEXITCODE -ne 0) { throw 'Android DEX 编译失败' }
& (Join-Path $taskTools 'aapt2.exe') compile --dir (Join-Path $taskRoot 'android\res') -o (Join-Path $taskWork 'resources.zip')
if ($LASTEXITCODE -ne 0) { throw 'Android 资源编译失败' }
$taskUnsigned = Join-Path $taskWork 'unsigned.apk'
& (Join-Path $taskTools 'aapt2.exe') link -o $taskUnsigned -I $taskPlatform.FullName --manifest (Join-Path $taskWork 'AndroidManifest.xml') -A (Join-Path $taskRoot 'web') --min-sdk-version 26 --target-sdk-version 35 (Join-Path $taskWork 'resources.zip')
if ($LASTEXITCODE -ne 0) { throw 'Android APK 组装失败' }
$taskArchive = [IO.Compression.ZipFile]::Open($taskUnsigned,[IO.Compression.ZipArchiveMode]::Update)
try {
    foreach($taskEntry in @($taskArchive.Entries | Where-Object {$_.FullName.Contains('\')})) {
        $taskNormalized = $taskEntry.FullName.Replace('\','/')
        $taskBuffer = [IO.MemoryStream]::new()
        $taskInput = $taskEntry.Open()
        try { $taskInput.CopyTo($taskBuffer) } finally { $taskInput.Dispose() }
        $taskEntry.Delete()
        $taskOutput = $taskArchive.CreateEntry($taskNormalized,[IO.Compression.CompressionLevel]::Optimal).Open()
        try { $taskBuffer.Position = 0; $taskBuffer.CopyTo($taskOutput) } finally { $taskOutput.Dispose(); $taskBuffer.Dispose() }
    }
    foreach($taskFile in Get-ChildItem -LiteralPath $taskDex -Filter '*.dex') { [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($taskArchive,$taskFile.FullName,$taskFile.Name,[IO.Compression.CompressionLevel]::Optimal) | Out-Null }
} finally { $taskArchive.Dispose() }
$taskAligned = Join-Path $taskWork 'aligned.apk'
& (Join-Path $taskTools 'zipalign.exe') -f 4 $taskUnsigned $taskAligned
if ($LASTEXITCODE -ne 0) { throw 'Android APK 对齐失败' }
$taskPasswordPath = Join-Path $taskRoot '.tools\signing-password'
if (-not (Test-Path -LiteralPath $taskPasswordPath)) { [IO.File]::WriteAllText($taskPasswordPath,[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))) }
$env:PULSEDESK_STORE_PASSWORD = [IO.File]::ReadAllText($taskPasswordPath)
$taskKeyStore = Join-Path $taskRoot '.tools\pulsedesk.keystore'
if (-not (Test-Path -LiteralPath $taskKeyStore)) {
    & (Join-Path $env:JAVA_HOME 'bin\keytool.exe') '-J-Dfile.encoding=UTF-8' -genkeypair -keystore $taskKeyStore -alias pulsedesk -keyalg RSA -keysize 2048 -validity 10000 -storepass:env PULSEDESK_STORE_PASSWORD -keypass:env PULSEDESK_STORE_PASSWORD -dname 'CN=PulseDesk, OU=Development, O=PulseDesk, C=CN'
    if ($LASTEXITCODE -ne 0) { throw '本地 APK 签名密钥创建失败' }
}
$taskSuffix = if ($DebugMode) { '-debug' } else { '' }
$taskApk = Join-Path $taskArtifacts ('GlanceRelay-' + $taskVersion + $taskSuffix + '.apk')
try {
    & (Join-Path $taskTools 'apksigner.bat') sign --ks $taskKeyStore --ks-key-alias pulsedesk --ks-pass env:PULSEDESK_STORE_PASSWORD --out $taskApk $taskAligned
    if ($LASTEXITCODE -ne 0) { throw 'Android APK 签名失败' }
    & (Join-Path $taskTools 'apksigner.bat') verify $taskApk
    if ($LASTEXITCODE -ne 0) { throw 'Android APK 签名校验失败' }
} finally { Remove-Item Env:\PULSEDESK_STORE_PASSWORD -ErrorAction SilentlyContinue }
Write-Output ('Android 应用已生成并校验：' + $taskApk)
