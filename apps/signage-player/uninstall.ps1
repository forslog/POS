$ErrorActionPreference = 'Stop'
$taskName = 'Forslog POS Signage Player'
& schtasks.exe /End /TN $taskName 2>$null | Out-Null
& schtasks.exe /Delete /TN $taskName /F 2>$null | Out-Null
Get-Process -Name 'SignagePlayer' -ErrorAction SilentlyContinue | Stop-Process -Force
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Forslog\POS\SignagePlayer'
if (Test-Path $installDir) { Remove-Item -LiteralPath $installDir -Recurse -Force }
Write-Host "Native signage player and its per-user autostart task have been removed."
Write-Host "Media cache and logs were preserved under %LOCALAPPDATA%\Forslog\POS\signage."
