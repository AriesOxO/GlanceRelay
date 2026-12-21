$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskManifest = Get-Content -LiteralPath (Join-Path $taskRoot 'installer\PawnIO.json') -Raw | ConvertFrom-Json
$taskInstaller = Join-Path $taskRoot '.tools\PawnIO_setup.exe'
New-Item -ItemType Directory -Force -Path (Join-Path $taskRoot '.tools') | Out-Null
if (-not (Test-Path -LiteralPath $taskInstaller)) { Invoke-WebRequest -Uri $taskManifest.url -OutFile $taskInstaller }
if ((Get-FileHash -LiteralPath $taskInstaller -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskManifest.sha256) { throw 'PawnIO 安装器完整性校验失败' }
$taskSignature = Get-AuthenticodeSignature -LiteralPath $taskInstaller
if ($taskSignature.Status -ne 'Valid' -or $taskSignature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne $taskManifest.signer) { throw 'PawnIO 安装器官方签名校验失败' }
Write-Output ('官方 PawnIO ' + $taskManifest.version + ' 已准备并通过完整性与签名校验。')
