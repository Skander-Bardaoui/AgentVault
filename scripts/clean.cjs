// Removes generated build, test and packaging output. Source and user data are untouched.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
for (const directory of ['dist', 'dist-electron', 'dist-tests', 'release']) {
  const target = path.join(root, directory);
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
    console.log(`removed ${directory}/`);
  }
}
