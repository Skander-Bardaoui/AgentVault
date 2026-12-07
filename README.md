<div align="center">
  <img src="assets/readme/hero.svg" alt="AgentVault — local-first recorder for AI coding agents" width="100%" />
</div>

<p align="center">
  <a href="https://github.com/Skander-Bardaoui/AgentVault/releases/latest"><img src="https://img.shields.io/github/v/release/Skander-Bardaoui/AgentVault?color=5E6AD2&label=release" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011%20x64-5E6AD2" alt="Windows 10/11 x64" />
  <img src="https://img.shields.io/badge/storage-SQLite-22D3EE" alt="SQLite storage" />
  <img src="https://img.shields.io/badge/telemetry-none-34D399" alt="No telemetry" />
</p>

<h3 align="center">Every prompt, every file, accounted for — entirely on your machine.</h3>

<p align="center">
  AgentVault is a local-first Windows app that observes the AI coding agents already running on your computer.
  It records sessions and prompts, watches the files they touch, and shows which change came from which request —
  with visible evidence instead of guesswork.
</p>

<p align="center">
  <a href="https://github.com/Skander-Bardaoui/AgentVault/releases/download/v1.6.17/AgentVault-Setup-1.6.17-x64.exe"><b>Download for Windows</b></a>
  &nbsp;·&nbsp;
  <a href="#build-from-source">Build from source</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Skander-Bardaoui/AgentVault/releases">All releases</a>
</p>

---

## Why AgentVault

AI agents write a lot of code. When you come back to a branch a week later, the question is always the same:
**why does this file look like this?**

AgentVault keeps the paper trail:

| Capture | Correlate | Inspect |
| --- | --- | --- |
| Reads local session logs and agent spool files to record each prompt and response, without uploading anything. | Links file changes to the prompt and tool events that produced them, with a confidence score and the evidence behind it. | Browse sessions, diffs, function-level changes, and per-project activity from a single offline dashboard. |

## A look inside

<p align="center">
  <img src="assets/readme/dashboard.webp" alt="AgentVault dashboard with session, prompt, file and code-intelligence totals" width="100%" />
</p>

Sessions, prompts, tracked projects, file changes, and code-intelligence totals at a glance — with active sessions surfaced first.

<p align="center">
  <img src="assets/readme/session-details.webp" alt="Session details with prompt timeline, file changes, and attribution evidence" width="100%" />
</p>

Open any session to replay its prompt timeline, see the files each prompt changed, and inspect attribution evidence: tool events, timing, working directory, and symbol-level diffs.

<table>
  <tr>
    <td width="33%" align="center">
      <a href="assets/readme/sessions.webp"><img src="assets/readme/sessions.webp" alt="Sessions explorer with filters" width="100%" /></a>
      <sub><b>Sessions explorer</b><br />Search, filter by agent, project or date</sub>
    </td>
    <td width="33%" align="center">
      <a href="assets/readme/file-activity.webp"><img src="assets/readme/file-activity.webp" alt="File activity explorer" width="100%" /></a>
      <sub><b>File activity</b><br />Every AI-attributed change, with confidence</sub>
    </td>
    <td width="33%" align="center">
      <a href="assets/readme/projects.webp"><img src="assets/readme/projects.webp" alt="Tracked projects" width="100%" /></a>
      <sub><b>Projects</b><br />Per-folder sessions, prompts and changes</sub>
    </td>
  </tr>
</table>

## Highlights

- **Local by construction.** SQLite database, no cloud service, no telemetry upload, no hosted backend.
- **Honest attribution.** Every file change carries a confidence level and evidence. Manual edits are never labeled as AI-generated.
- **Commit context.** The latest local Git commit for each changed file — short hash, message, and author — straight from your repository, no GitHub or network required.
- **Agent detection.** Finds the supported AI coding tools installed on your machine and shows each one's explicit capture-support level.
- **Recursive monitoring.** Watch chosen folders; session project folders are picked up automatically, with exclusions when you need them.
- **Nested-project aware.** Projects are resolved from session metadata, so a nested repository stays its own project and a marker-less monitored folder owns its sessions.
- **Function-level insight.** Tree-sitter (WASM) analysis turns file diffs into added, modified, and deleted symbols.
- **Built for daily use.** System tray, optional launch at startup, background monitoring, backups, restore, one-click pause, and automatic updates.
- **Stays current.** Installed builds check GitHub Releases in the background, download new versions, and offer a one-click restart to update.
- **Reopen the past.** Date filters are based on latest activity, so long-running sessions stay visible in "Last 24h".

## Download & install

1. Open the [latest release](https://github.com/Skander-Bardaoui/AgentVault/releases/latest).
2. Download [**AgentVault-Setup-1.6.17-x64.exe**](https://github.com/Skander-Bardaoui/AgentVault/releases/download/v1.6.17/AgentVault-Setup-1.6.17-x64.exe).
3. Run the installer and choose:
   - **Just for me** (per-user install, no administrator rights needed)
   - an installation folder (default is under your local AppData)
   - Start Menu and Desktop shortcuts
4. Launch AgentVault from the Start Menu.

**Requirements:** Windows 10 or 11, 64-bit.

Want the code? Clone this repository and run `npm run install:app` — see [One-command install from a clone](#one-command-install-from-a-clone). Don't want the code? Just run the setup above.

The installer is currently unsigned, so Windows SmartScreen may show a warning. Choose **More info → Run anyway** to continue.

### Portable version

Prefer no installation? Download [**AgentVault-Portable-1.6.17-x64.exe**](https://github.com/Skander-Bardaoui/AgentVault/releases/download/v1.6.17/AgentVault-Portable-1.6.17-x64.exe) from the same release and run it directly. It extracts to a temporary folder at startup. Your database and settings still live in `%APPDATA%\agentvault`, so data is shared with the installed version.

### Uninstalling

Use Windows Settings → Apps → AgentVault → Uninstall, or the uninstaller in the installation folder. Shortcuts and program files are removed.

**Your data is kept.** The uninstaller shows a dialog explaining that the database, backups, and settings remain in:

```
%APPDATA%\agentvault
```

Delete that folder manually if you want to erase all captured data. Backups can also be created and restored from **Settings → Data Safety** before uninstalling.

## Supported agents

AgentVault detects popular local AI coding tools — Claude Code, Qoder, Cursor, VS Code, OpenCode, and GitHub Copilot — through process and executable detection. The **AI Agents** screen shows each tool's presence, integration state, and exact capture-support level, so you always know what is being recorded and what is not.

## Data & privacy

| What | Where |
| --- | --- |
| Database | `%APPDATA%\agentvault\database\agentvault.db` |
| Backups | `%APPDATA%\agentvault\backups` |
| Logs | `%APPDATA%\agentvault\logs\main.log` |

AgentVault does not upload prompts, responses, file contents, or usage data. Manual file changes are never labeled as AI-generated; attribution always exposes confidence and evidence. Monitoring can be paused at any time from the app or the tray.

### Automatic updates

Installed builds check the public GitHub Releases feed in the background (shortly after launch, then every few hours) and download new versions automatically — the only network requests the app makes. Update checks send no prompts, file contents, usage data, or account information; they only request the release metadata file. Automatic checks can be turned off in **Settings → Application Updates**, and the portable build never self-updates — download the new portable from the releases page instead.

## Build from source

Prerequisites: Node.js 20+ and npm on Windows x64.

### One-command install from a clone

Cloned the repository and just want the app installed? From the repo folder:

```bash
npm run install:app
```

This installs dependencies, rebuilds `better-sqlite3` for Electron, packages the Windows installer, runs it for the current user (no administrator rights), and launches AgentVault. Data lives in `%APPDATA%\agentvault`, exactly like a release install.

### Development

```bash
npm ci
npm run rebuild:native   # builds better-sqlite3 for the installed Electron version
npm run dev              # development with Vite + Electron
```

Production build and Windows packages:

```bash
npm run build            # production bundles (renderer + main)
npm run typecheck        # TypeScript validation
npm test                 # full test suite
npm run dist:win         # NSIS installer + portable exe in release/
```

`npm run dist:win:clean` performs a clean rebuild (removes `dist/`, `dist-electron/`, `dist-tests/`, `release/`, rebuilds the native module, then packages).

Output artifacts:

- `release/AgentVault-Setup-<version>-x64.exe`
- `release/AgentVault-Portable-<version>-x64.exe`

## License

No license is granted. This source is published for review and installation; all rights are reserved.
