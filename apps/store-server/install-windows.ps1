param(
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\Forslog\POS\StoreServer'),
    [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'Forslog\POS\data'),
    [string]$DatabaseUrl = $env:POS_STORE_DATABASE_URL,
    [string]$MigrationDatabaseUrl = $env:POS_STORE_MIGRATION_DATABASE_URL,
    [string]$AppRole = $(if ($env:POS_STORE_APP_ROLE) { $env:POS_STORE_APP_ROLE } else { 'pos_app' })
)

$ErrorActionPreference = 'Stop'

$source = $PSScriptRoot
$exe = Join-Path $source 'pos-store-server.exe'
if (-not (Test-Path $exe -PathType Leaf)) {
    throw "pos-store-server.exe is missing from $source. Extract the complete Store Server ZIP first."
}
$migrationsDir = Join-Path $source 'migrations'
if (-not (Test-Path (Join-Path $migrationsDir '20261218100000_persist_pos_ticket_drafts.sql') -PathType Leaf)) {
    throw "The Store Server bundle is incomplete: the POS ticket drafts migration is missing from $migrationsDir."
}
if ([string]::IsNullOrWhiteSpace($DatabaseUrl) -or [string]::IsNullOrWhiteSpace($MigrationDatabaseUrl)) {
    throw "Both POS_STORE_DATABASE_URL and POS_STORE_MIGRATION_DATABASE_URL are required. Configure a runtime role and a separate migration role before installing."
}
try {
    $runtimeUri = [Uri]::new($DatabaseUrl)
    $migrationUri = [Uri]::new($MigrationDatabaseUrl)
    $runtimeUser = [Uri]::UnescapeDataString(($runtimeUri.UserInfo -split ':', 2)[0])
    $migrationUser = [Uri]::UnescapeDataString(($migrationUri.UserInfo -split ':', 2)[0])
} catch {
    throw "Both PostgreSQL connection URLs must be valid absolute postgres:// or postgresql:// URLs."
}
if ($runtimeUri.Scheme -notin @('postgres', 'postgresql') -or $migrationUri.Scheme -notin @('postgres', 'postgresql')) {
    throw "Both connection URLs must use postgres:// or postgresql://."
}
if ($runtimeUri.Host -ne $migrationUri.Host -or $runtimeUri.Port -ne $migrationUri.Port -or $runtimeUri.AbsolutePath -ne $migrationUri.AbsolutePath) {
    throw "Runtime and migration URLs must target the same PostgreSQL host, port and database."
}
if ([string]::IsNullOrWhiteSpace($runtimeUser) -or [string]::IsNullOrWhiteSpace($migrationUser) -or $runtimeUser -eq $migrationUser) {
    throw "Runtime and migration URLs must use two distinct PostgreSQL login roles."
}
if ($AppRole -ne 'pos_app') {
    throw "This release's versioned SQL migrations grant runtime access to pos_app; POS_STORE_APP_ROLE must remain 'pos_app'."
}

# Persist the supplied connection strings for the scheduled task, which starts
# in a new logon process and does not inherit this installer process environment.
[Environment]::SetEnvironmentVariable('POS_STORE_DATABASE_URL', $DatabaseUrl, 'User')
[Environment]::SetEnvironmentVariable('POS_STORE_MIGRATION_DATABASE_URL', $null, 'User')
[Environment]::SetEnvironmentVariable('POS_STORE_APP_ROLE', $AppRole, 'User')
$env:POS_STORE_DATABASE_URL = $DatabaseUrl
$env:POS_STORE_MIGRATION_DATABASE_URL = $MigrationDatabaseUrl
$env:POS_STORE_APP_ROLE = $AppRole

$taskName = 'Forslog POS Store Server'
& schtasks.exe /End /TN $taskName 2>$null | Out-Null
$running = Get-Process -Name 'pos-store-server' -ErrorAction SilentlyContinue
if ($running) {
    $running | Stop-Process -Force
    Start-Sleep -Seconds 1
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

Copy-Item $exe (Join-Path $InstallDir 'pos-store-server.exe') -Force
Copy-Item $migrationsDir (Join-Path $InstallDir 'migrations') -Recurse -Force
if (Test-Path (Join-Path $source 'README.md') -PathType Leaf) {
    Copy-Item (Join-Path $source 'README.md') (Join-Path $InstallDir 'README.md') -Force
}

# The release Store Server bundle contains the matching native signage player.
# Keep its cache and logs outside the install directory so upgrades/uninstalls
# never remove customer media or the last-known playback state.
$playerSource = Join-Path $source 'signage-player'
$playerExe = Join-Path $playerSource 'SignagePlayer.exe'
if (Test-Path $playerExe -PathType Leaf) {
    $playerInstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Forslog\POS\SignagePlayer'
    New-Item -ItemType Directory -Force -Path $playerInstallDir | Out-Null
    Get-ChildItem -LiteralPath $playerSource -File | Copy-Item -Destination $playerInstallDir -Force
    $installedPlayerExe = Join-Path $playerInstallDir 'SignagePlayer.exe'
    if (-not (Test-Path $installedPlayerExe -PathType Leaf)) {
        throw "Native signage player installation failed: $installedPlayerExe is missing."
    }
    $playerTaskName = 'Forslog POS Signage Player'
    & schtasks.exe /End /TN $playerTaskName 2>$null | Out-Null
    $playerAction = '"' + $installedPlayerExe + '" --supervisor'
    & schtasks.exe /Create /TN $playerTaskName /SC ONLOGON /TR $playerAction /F
    if ($LASTEXITCODE -ne 0) {
        throw "Could not register the native signage player logon task (exit code $LASTEXITCODE)."
    }
    Write-Host "Native signage player installed and scheduled: $playerInstallDir"
} else {
    Write-Warning "This Store Server package has no bundled signage-player folder; signage playback was not installed."
}

$installedExe = Join-Path $InstallDir 'pos-store-server.exe'
$launcher = Join-Path $InstallDir 'start-store-server.ps1'
$launcherContent = @"
`$ErrorActionPreference = 'Stop'
if (-not `$env:POS_STORE_BIND) { `$env:POS_STORE_BIND = '127.0.0.1:8765' }
if (-not `$env:POS_STORE_DATA_DIR) { `$env:POS_STORE_DATA_DIR = '$DataDir' }
if (-not `$env:POS_STORE_APP_ROLE) { `$env:POS_STORE_APP_ROLE = '$AppRole' }
& '$installedExe'
"@
Set-Content -Path $launcher -Value $launcherContent -Encoding UTF8

Write-Host "Running local PostgreSQL migrations (--migrate-only)..."
$env:POS_STORE_DATA_DIR = $DataDir
try {
    & $installedExe --migrate-only
    if ($LASTEXITCODE -ne 0) {
        throw "PostgreSQL migration failed with exit code $LASTEXITCODE"
    }
} finally {
    # Migration credentials are one-shot installer input; never persist them
    # in the user environment or the scheduled runtime process.
    Remove-Item Env:POS_STORE_MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
}

$action = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcher`""
& schtasks.exe /Create /TN $taskName /SC ONLOGON /TR $action /F
if ($LASTEXITCODE -ne 0) {
    throw "Could not register the store-server logon task (exit code $LASTEXITCODE)."
}

# Start the local API immediately; the scheduled task keeps it running at later logons.
& schtasks.exe /Run /TN $taskName | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "Could not start the POS Store Server task (exit code $LASTEXITCODE)."
}
Start-Sleep -Seconds 2
if ($installedPlayerExe -and (Test-Path $installedPlayerExe -PathType Leaf)) {
    Start-Process -FilePath $installedPlayerExe -ArgumentList '--supervisor'
}

Write-Host "POS Store Server installed to: $InstallDir"
Write-Host "Data directory: $DataDir"
Write-Host "Scheduled task: $taskName"
Write-Host "PostgreSQL connection settings were saved to the current Windows user's environment."
