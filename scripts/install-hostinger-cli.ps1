# Installs the Hostinger CLI (Windows) from the official GitHub release.
# Verifies the SHA256 checksum, then adds the folder to your user PATH.
# Run: powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-hostinger-cli.ps1
# After install, sign in with: hostinger auth login

$ErrorActionPreference = "Stop"
$version = "9.5.1"
$dir = Join-Path $env:LOCALAPPDATA "Programs\hostinger"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$archive = Join-Path $env:TEMP "hostinger-$version-windows-amd64.tar.gz"
$checksums = Join-Path $env:TEMP "hostinger-$version-checksums.sha256"
Invoke-WebRequest "https://github.com/hostinger/api-cli/releases/download/v$version/hostinger-$version-windows-amd64.tar.gz" -OutFile $archive
Invoke-WebRequest "https://github.com/hostinger/api-cli/releases/download/v$version/hostinger-$version-checksums.sha256" -OutFile $checksums
$expected = (Select-String -Path $checksums -Pattern "hostinger-$version-windows-amd64.tar.gz").Line.Split()[0]
$actual = (Get-FileHash $archive -Algorithm SHA256).Hash.ToLower()
if ($actual -ne $expected.ToLower()) { throw "Checksum mismatch: expected $expected got $actual" }
Write-Host "Checksum OK"
& "$env:SystemRoot\System32\tar.exe" -xzf $archive -C $dir
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if ($userPath -notlike "*$dir*") {
  [Environment]::SetEnvironmentVariable("Path", $userPath + ";" + $dir, "User")
  Write-Host "Added to user PATH"
}
& (Join-Path $dir "hostinger.exe") version
Write-Host "Installed at $dir"
