$ErrorActionPreference = 'Stop'

$source = $PSScriptRoot
$exe = Join-Path $source 'SignagePlayer.exe'
if (-not (Test-Path $exe -PathType Leaf)) {
    throw "SignagePlayer.exe is missing from $source. Extract the complete release ZIP first."
}
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Forslog\POS\SignagePlayer'
$taskName = 'Forslog POS Signage Player'
& schtasks.exe /End /TN $taskName 2>$null | Out-Null
$running = Get-Process -Name 'SignagePlayer' -ErrorAction SilentlyContinue
if ($running) {
    $running | Stop-Process -Force
    Start-Sleep -Seconds 1
}
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
Get-ChildItem -LiteralPath $source -File | Where-Object { $_.Name -ne 'install.ps1' } | Copy-Item -Destination $installDir -Force
$installedExe = Join-Path $installDir 'SignagePlayer.exe'
if (-not (Test-Path $installedExe -PathType Leaf)) { throw "Installation failed: $installedExe was not copied." }
$action = '"' + $installedExe + '" --supervisor'
& schtasks.exe /Create /TN $taskName /SC ONLOGON /TR $action /F
if ($LASTEXITCODE -ne 0) { throw "Could not register the per-user logon task (exit code $LASTEXITCODE)." }
Start-Process -FilePath $installedExe -ArgumentList '--supervisor'
Write-Host "Native signage player (supervised) installed for the current Windows user."
Write-Host "Install path: $installDir"
Write-Host "Autostart task: $taskName"
Write-Host "Emergency exit: Ctrl+Shift+F12"
