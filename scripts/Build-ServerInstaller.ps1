param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (!$SkipBuild) { & (Join-Path $PSScriptRoot 'Build-Desktop.ps1') }
$taskStage = Join-Path $taskRoot ('artifacts\local-server-staging-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskStage -Force | Out-Null
try {
    & python -X utf8 (Join-Path $PSScriptRoot 'Build-ServerInstaller.py') --staging $taskStage
    if ($LASTEXITCODE -ne 0) { throw '本地服务端安装包构建失败' }
} finally {
    $taskResolved = (Resolve-Path -LiteralPath $taskStage).Path
    $taskExpected = [IO.Path]::GetFullPath($taskStage)
    $taskAllowed = (Join-Path $taskRoot 'artifacts') + [IO.Path]::DirectorySeparatorChar
    if ($taskResolved -ne $taskExpected -or !$taskResolved.StartsWith($taskAllowed,[StringComparison]::OrdinalIgnoreCase)) { throw '构建暂存目录不在预期工作区范围' }
    Remove-Item -LiteralPath $taskResolved -Recurse -Force
}
