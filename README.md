# AgentVault

Local-first Windows desktop monitor for AI coding agents. AgentVault observes the coding agents already running on your machine, records sessions and prompts, and correlates file changes with the prompts that likely caused them.

All data stays on your computer. There is no cloud service, telemetry upload, or hosted backend.

## Download & install

1. Open the [latest release](https://github.com/Skander-Bardaoui/AgentVault/releases/latest).
2. Download [**AgentVault-Setup-1.6.10-x64.exe**](https://github.com/Skander-Bardaoui/AgentVault/releases/download/v1.6.10/AgentVault-Setup-1.6.10-x64.exe).
3. Run the installer and choose:
   - **Just for me** (per-user install, no administrator rights needed)
   - an installation folder (default is under your local AppData)
   - Start Menu and Desktop shortcuts
4. Launch AgentVault from the Start Menu.

Requirements: Windows 10 or 11, 64-bit.

The installer is currently unsigned, so Windows SmartScreen may show a warning. Choose **More info → Run anyway** to continue.

### Portable version

Prefer no installation? Download [**AgentVault-Portable-1.6.10-x64.exe**](https://github.com/Skander-Bardaoui/AgentVault/releases/download/v1.6.10/AgentVault-Portable-1.6.10-x64.exe) from the same release and run it directly. It extracts to a temporary folder at startup. Your database and settings still live in `%APPDATA%\agentvault`, so data is shared with the installed version.

### Uninstalling

Use Windows Settings → Apps → AgentVault → Uninstall, or the uninstaller in the installation folder. Shortcuts and program files are removed.

**Your data is kept.** The uninstaller shows a dialog explaining that the database, backups, and settings remain in:

```
%APPDATA%\agentvault
```

Delete that folder manually if you want to erase all captured data. Backups can also be created and restored from **Settings → Data Safety** before uninstalling.

## Features

- Dashboard for sessions, prompts, tracked projects, and code-intelligence totals
- Global file monitoring across chosen folders, with automatic monitoring of session project folders and exclusions
- Agent detection for supported local AI coding tools
- Conversation capture with explicit support levels
- Prompt-to-file-change correlation with visible confidence and evidence
- Tree-sitter (WASM) code analysis for function-level changes
- System tray, optional start with Windows, and background monitoring
- Local SQLite storage with integrity checks, backups, and restore
- Data-safety controls and clear pause/exit options

## Build from source

Prerequisites: Node.js 20+ and npm on Windows x64.

```bash
npm ci
npm run rebuild:native   # builds better-sqlite3 for the installed Electron version
npm run dev              # development with Vite + Electron
```

Production build and Windows packages:

```bash
npm run build            # type-check-free production bundles (renderer + main)
npm run typecheck        # TypeScript validation
npm test                 # full test suite
npm run dist:win         # NSIS installer + portable exe in release/
```

`npm run dist:win:clean` performs a clean rebuild (removes `dist/`, `dist-electron/`, `dist-tests/`, `release/`, rebuilds the native module, then packages).

Output artifacts:

- `release/AgentVault-Setup-<version>-x64.exe`
- `release/AgentVault-Portable-<version>-x64.exe`

## Data & privacy

- Database: `%APPDATA%\agentvault\database\agentvault.db`
- Backups: `%APPDATA%\agentvault\backups`
- Logs: `%APPDATA%\agentvault\logs\main.log`

AgentVault does not upload prompts, responses, file contents, or usage data. Manual file changes are never labeled as AI-generated; attribution always exposes confidence and evidence. Monitoring can be paused at any time from the app or tray.

## License

No license is granted. This source is published for review and installation; all rights are reserved.
