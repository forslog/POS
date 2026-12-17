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

if (Test-Path $InstallDir -PathType Container) {
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
}

Write-Host "POS Store Server uninstalled from: $InstallDir"
Write-Host "Local data directory and PostgreSQL database were preserved."
