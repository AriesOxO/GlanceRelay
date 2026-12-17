$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskRelease = Join-Path $taskRoot ('artifacts\release-' + [guid]::NewGuid().ToString('N'))
if (Test-Path -LiteralPath $taskRelease) {
    $taskResolved = (Resolve-Path -LiteralPath $taskRelease).Path
    if (-not $taskResolved.StartsWith((Join-Path $taskRoot 'artifacts') + [IO.Path]::DirectorySeparatorChar)) { throw '发行暂存目录不在预期工作区内' }
    Remove-Item -LiteralPath $taskResolved -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $taskRelease,(Join-Path $taskRelease '电脑端'),(Join-Path $taskRelease 'scripts') | Out-Null
& (Join-Path $PSScriptRoot 'Prepare-PawnIO.ps1')
New-Item -ItemType Directory -Force -Path (Join-Path $taskRelease 'drivers') | Out-Null
Copy-Item -LiteralPath (Join-Path $taskRoot '.tools\PawnIO_setup.exe'),(Join-Path $taskRoot 'installer\PawnIO.json') -Destination (Join-Path $taskRelease 'drivers')
Copy-Item -Path (Join-Path $taskRoot 'artifacts\desktop\*') -Destination (Join-Path $taskRelease '电脑端') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $taskRoot 'artifacts\GlanceRelay-1.1.0.apk') -Destination $taskRelease
Copy-Item -LiteralPath (Join-Path $taskRoot 'README.md'),(Join-Path $taskRoot 'LICENSE.md'),(Join-Path $taskRoot 'CONTRIBUTING.md'),(Join-Path $taskRoot 'THIRD_PARTY_NOTICES.md') -Destination $taskRelease
Copy-Item -LiteralPath (Join-Path $taskRoot 'docs'),(Join-Path $taskRoot 'licenses') -Destination $taskRelease -Recurse
New-Item -ItemType Directory -Force -Path (Join-Path $taskRelease 'server') | Out-Null
Copy-Item -LiteralPath (Join-Path $taskRoot 'server\monitor.py'),(Join-Path $taskRoot 'server\requirements.txt') -Destination (Join-Path $taskRelease 'server')
Copy-Item -LiteralPath (Join-Path $taskRoot 'mac'),(Join-Path $taskRoot 'web') -Destination $taskRelease -Recurse
Copy-Item -LiteralPath (Join-Path $taskRoot 'scripts\Start-Desktop.ps1'),(Join-Path $taskRoot 'scripts\Allow-Lan.ps1') -Destination (Join-Path $taskRelease 'scripts')
Copy-Item -LiteralPath (Join-Path $taskRoot 'scripts\Install-Desktop.ps1') -Destination (Join-Path $taskRelease 'scripts')
foreach($taskScript in Get-ChildItem -LiteralPath (Join-Path $taskRelease 'scripts') -Filter '*.ps1') {
    $taskSource = [IO.File]::ReadAllText($taskScript.FullName)
    [IO.File]::WriteAllText($taskScript.FullName,$taskSource,[Text.UTF8Encoding]::new($true))
}
$taskCommand = '@echo off' + "`r`n" + 'powershell.exe -NoProfile -File "%~dp0scripts\Install-Desktop.ps1"' + "`r`n" + 'if errorlevel 1 pause' + "`r`n"
[IO.File]::WriteAllText((Join-Path $taskRelease '安装并启动电脑端.cmd'),$taskCommand,[Text.Encoding]::ASCII)
$taskZip = Join-Path $taskRoot 'artifacts\GlanceRelay-1.1.0-bundle.zip'
& python -X utf8 (Join-Path $PSScriptRoot 'archive.py') $taskRelease $taskZip
if ($LASTEXITCODE -ne 0) { throw '发行归档创建失败' }
Write-Output ('完整发行包已生成：' + $taskZip)
