// Installs the NSIS setup produced in release/ for the current user, then launches it.
// Used by `npm run install:app` so a fresh clone can be installed in one command.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const setup = path.join(root, 'release', `AgentVault-Setup-${version}-x64.exe`);

if (!fs.existsSync(setup)) {
  console.error(`Setup not found: ${path.relative(root, setup)}`);
  console.error('Run `npm run dist:win` first, or use `npm run install:app`.');
  process.exit(1);
}

// The NSIS installer cannot replace a running copy of the app.
spawnSync('taskkill', ['/IM', 'AgentVault.exe', '/F'], {
  stdio: 'ignore',
  windowsHide: true,
});

console.log(`installing ${path.basename(setup)} ...`);
const result = spawnSync(setup, ['/S'], { stdio: 'inherit', windowsHide: true });
if (result.status !== 0) {
  console.error(`Installation failed (exit code ${result.status ?? 'unknown'}).`);
  process.exit(result.status ?? 1);
}

const installed = path.join(
  process.env.LOCALAPPDATA ?? '',
  'Programs',
  'AgentVault',
  'AgentVault.exe',
);
const deadline = Date.now() + 30_000;
while (!fs.existsSync(installed) && Date.now() < deadline) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
}

if (!fs.existsSync(installed)) {
  console.error(`Installed executable not found at ${installed}`);
  process.exit(1);
}

const probe = spawnSync(
  'powershell',
  ['-NoProfile', '-Command', `(Get-Item '${installed}').VersionInfo.ProductVersion`],
  { encoding: 'utf8', windowsHide: true },
);
const installedVersion = probe.status === 0 ? probe.stdout.trim() : 'unknown';

console.log(`installed AgentVault ${installedVersion} -> ${installed}`);
spawn(installed, [], { detached: true, stdio: 'ignore' }).unref();
console.log('AgentVault launched.');
