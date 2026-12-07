// Rebuilds better-sqlite3 against the locally installed Electron runtime.
// Required after `npm install` because better-sqlite3 ships V8-ABI specific binaries.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const electronVersion = require(path.join(root, 'node_modules', 'electron', 'package.json')).version;
const packageDir = path.join(root, 'node_modules', 'better-sqlite3');
const bin = path.join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'prebuild-install.cmd' : 'prebuild-install',
);

const result = spawnSync(
  `"${bin}"`,
  [
    '--runtime=electron',
    `--target=${electronVersion}`,
    `--arch=${process.arch}`,
    `--platform=${process.platform}`,
  ],
  { cwd: packageDir, stdio: 'inherit', shell: process.platform === 'win32' },
);

process.exit(result.status ?? 1);
