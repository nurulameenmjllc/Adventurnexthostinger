# Installs the Hostinger CLI 9.5.1 on Windows from the official GitHub release.
# It checks the file hash, then puts the folder on your user PATH.
# Run: powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-hostinger-cli.ps1
# Then sign in with: hostinger auth login

$ErrorActionPreference = "Stop"

$version = "9.5.1"
$file = "hostinger-$version-windows-amd64.tar.gz"
$hash = "c2a4f9585fe60a009a0b9ff977e1e781fcf83ec4de51c34ca28b6f0c7b338d4d"
$dir = Join-Path $env:LOCALAPPDATA "Programs\hostinger"
$archive = Join-Path $env:TEMP $file

New-Item -ItemType Directory -Force -Path $dir | Out-Null
Invoke-WebRequest "https://github.com/hostinger/api-cli/releases/download/v$version/$file" -OutFile $archive
if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne $hash) { throw "Hash check failed. The file was not installed." }

& "$env:SystemRoot\System32\tar.exe" -xzf $archive -C $dir
if ($LASTEXITCODE -ne 0) { throw "Unpack failed." }

$path = [Environment]::GetEnvironmentVariable("Path", "User")
if (($path -split ";") -notcontains $dir) {
  [Environment]::SetEnvironmentVariable("Path", ($path.TrimEnd(";") + ";" + $dir), "User")
}

& (Join-Path $dir "hostinger.exe") version
Write-Host "Installed at $dir"
