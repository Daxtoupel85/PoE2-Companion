# Adds a password to the update signing key WITHOUT changing the key (installed copies keep updating), and keeps
# the password for release.mjs, encrypted by Windows for your user account (DPAPI).
#
#   powershell -ExecutionPolicy Bypass -File app\scripts\set-signing-password.ps1
#
# Needs minisign (winget install jedisct1.minisign). Run it in your own terminal: it asks for the password.
# Steps: copy of the current key (kept until release.mjs has checked the new one), decode, minisign -C (old password:
# just press Enter, then the new one twice), encode back, then the password once more to store it.
$ErrorActionPreference = "Stop"
$keyFile = Join-Path $env:USERPROFILE ".tauri\poe2-companion.key"
$store = Join-Path $env:USERPROFILE ".poe2-companion\signing-password.dpapi"
$backup = "$keyFile.before-password"

if (-not (Get-Command minisign -ErrorAction SilentlyContinue)) {
  throw "minisign not found: run 'winget install jedisct1.minisign', open a new terminal, then run this script again."
}
if (-not (Test-Path $keyFile)) { throw "Signing key not found: $keyFile" }
if (Test-Path $backup) { throw "$backup already exists: a previous run did not finish. Ask before going on." }

Copy-Item $keyFile $backup
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("poe2c-key-" + [guid]::NewGuid() + ".key")
try {
  $raw = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String((Get-Content $keyFile -Raw).Trim()))
  [IO.File]::WriteAllText($tmp, $raw)
  Write-Host "`nOld password: just press Enter. Then type the new password twice." -ForegroundColor Yellow
  & minisign -C -s $tmp
  if ($LASTEXITCODE -ne 0) { throw "minisign could not change the password (nothing was changed)." }
  $enc = [Convert]::ToBase64String([IO.File]::ReadAllBytes($tmp))
  [IO.File]::WriteAllText($keyFile, $enc)
} finally {
  if (Test-Path $tmp) { Remove-Item $tmp -Force }
}

Write-Host "`nType the same password once more, so release.mjs can use it (kept encrypted for your Windows account):" -ForegroundColor Yellow
$secure = Read-Host -AsSecureString "Password"
New-Item -ItemType Directory -Force (Split-Path $store) | Out-Null
$secure | ConvertFrom-SecureString | Set-Content $store
Write-Host "`nDone. Ask Claude to check the key: release.mjs signs a test file with it, then the old copy" -ForegroundColor Green
Write-Host "($backup) can be deleted." -ForegroundColor Green
