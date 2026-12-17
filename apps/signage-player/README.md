# POS Signage Player — Windows x64

Native WPF/.NET 8 player. No WebView and no browser runtime.

## Features

- Stable `DisplayConfig` monitor identification (`device_path`), EDID manufacturer/product IDs, output connector (`HDMI`, `DisplayPort`, `eDP`, etc.), orientation, refresh rate, and per-monitor DPI/scale reporting.
- Real-time hot-plug reconciliation via `SystemEvents.DisplaySettingsChanged` (1.5 s debounce).
- Three display window modes configured per screen without mutating Windows display settings: `borderless_fullscreen`, `maximized`, and `windowed`.
- Sleep & screen-off inhibition during active playback via `SetThreadExecutionState` when `prevent_sleep` is enabled.
- Strict SHA-256 content verification + ISO BMFF (`ftyp`/`moov`) MP4 container preflight + per-item failure quarantine & neutral dark fallback card on decoder errors or offline missing assets.
- Background preloading for active playlists & pinned offline assets, bounded by local LRU cache eviction (`max_cache_bytes`).
- Isolated `--supervisor` child-process watchdog with exponential backoff (`2s..30s`) that restarts unexpected crashes without impacting the POS application, while `Ctrl+Shift+F12` clean exits (`code 0`) terminate both cleanly.

## Install for the current Windows user

1. Extract the complete ZIP to a writable folder.
2. Open PowerShell in that folder.
3. Run: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`

The installer copies the self-contained player to
`%LOCALAPPDATA%\Programs\Forslog\POS\SignagePlayer`, registers a per-user
Task Scheduler logon task (`SignagePlayer.exe --supervisor`), and starts the player. No administrator rights are
intended or required for this per-user installation.

The player polls the local POS Store Server at `http://127.0.0.1:8765`.
The POS Store Server must be installed and running on this computer. Media
must be imported into the store's signage library (or uploaded from the console) before a playlist can play.

Before first use:

- Apply `apps/store-server/migrations/20261216190000_digital_signage_config.sql`
  to the local POS PostgreSQL database using the installation's database
  administration procedure. The server intentionally fails closed if the
  migration is missing; it does not silently modify the database at startup.
- Configure `POS_LOCAL_ADMIN_TOKEN` in the store-server service environment
  with a secret of at least 32 characters. Enter the same token in the signage
  console. Never commit this token to the repository.
- Configure `POS_SIGNAGE_MEDIA_DIR` in the store-server service environment
  to the directory where administrators place signage media before importing or uploading.

## Emergency exit

Press **Ctrl+Shift+F12** to close all signage windows, emit the `emergency_hotkey` audit event, and stop both the player and supervisor cleanly.
The Task Scheduler entry starts it again at the next Windows sign-in.

## Uninstall

Run `uninstall.ps1` from the extracted folder or installed folder:
`powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1`

The uninstall script removes the current user's startup task and player files.
It deliberately preserves the media cache and diagnostic logs.

## Diagnostics

The player writes a bounded log file to:
`%LOCALAPPDATA%\Forslog\POS\signage\logs\player.log`

Cached media is stored under:
`%LOCALAPPDATA%\Forslog\POS\signage\cache`

The last-known screen assignments and per-screen playlist snapshots are stored
under:
`%LOCALAPPDATA%\Forslog\POS\signage\state`

This lets the player reopen its last valid layout after a restart when the local
POS Store Server is temporarily unavailable. Pinned media assets are protected from automatic cache pruning so offline playback remains resilient.

## Limitations

- This is a per-user companion player installer, not the POS desktop installer.
- It does not configure the POS Store Server or Supabase.
- Physical monitor hot-plug, codecs and playback must be validated on the target
  Windows hardware. MP4 support depends on the installed Windows Media Foundation
  codecs.
- The ZIP is self-contained .NET output but is not Authenticode-signed. Windows
  SmartScreen may display an untrusted publisher warning.
