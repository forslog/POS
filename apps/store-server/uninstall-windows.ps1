param(
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\Forslog\POS\StoreServer')
)

$ErrorActionPreference = 'Stop'

$taskName = 'Forslog POS Store Server'
& schtasks.exe /End /TN $taskName 2>$null | Out-Null
& schtasks.exe /Delete /TN $taskName /F 2>$null | Out-Null

$running = Get-Process -Name 'pos-store-server' -ErrorAction SilentlyContinue
if ($running) {
    $running | Stop-Process -Force
    Start-Sleep -Seconds 1
}

# The Store Server release installs the companion signage player beside it.
# Stop its autostart task and remove binaries, but preserve media/cache/state/logs.
$playerTaskName = 'Forslog POS Signage Player'
& schtasks.exe /End /TN $playerTaskName 2>$null | Out-Null
& schtasks.exe /Delete /TN $playerTaskName /F 2>$null | Out-Null
Get-Process -Name 'SignagePlayer' -ErrorAction SilentlyContinue | Stop-Process -Force
$playerInstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Forslog\POS\SignagePlayer'
if (Test-Path $playerInstallDir -PathType Container) {
    Remove-Item -LiteralPath $playerInstallDir -Recurse -Force
}

if (Test-Path $InstallDir -PathType Container) {
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
}

Write-Host "POS Store Server uninstalled from: $InstallDir"
Write-Host "Local data directory and PostgreSQL database were preserved."
