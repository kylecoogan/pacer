'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root, app } = require('./runtime.cjs');
const [command, ...args] = process.argv.slice(2);
process.chdir(root);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

function run(exe, ...argv) {
  const child = spawnSync(exe, argv, { env, windowsHide: true, stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}
const node = (...argv) => run(process.execPath, ...argv);

function tests() {
  const files = fs.readdirSync('tests', { recursive: true })
    .filter(name => name.endsWith('.test.cjs'))
    .map(name => path.join('tests', name)).sort();
  if (process.platform === 'win32') files.push('platform/windows/build-native.test.cjs');
  else console.log('Windows-only native, collector and installer checks require Windows.');
  node('--test', ...files.filter(file => process.platform === 'win32' || !file.startsWith('tests/windows/')));
}
function desktop() {
  const check = mode => node('tests/desktop/daily-ui-run.cjs', mode, ...args.slice(1));
  if (args[0] === 'keys') {
    require('../platform/windows/build-native.cjs').build('build/test-helpers', { testOnly: true });
  }
  if (args[0] === 'window') return node('tests/desktop/window-mode-run.cjs', ...args.slice(1));
  if (args.length && args[0] !== 'all') return check(args[0]);
  // Give each existing suite its own isolated profile and timeout.
  for (const mode of ['orbit', 'inline', 'welcome', 'recorder', 'access', 'duet']) check(mode);
}
function start() {
  if (process.platform === 'win32' && !fs.existsSync('build/collectors')) {
    node('tools/packaging/windows-build.cjs', 'build');
  }
  run(require('electron'), app);
}
function windowsRelease() {
  const release = require('./packaging/package.cjs').stage();
  node('tools/packaging/windows-build.cjs', release);
  node('tools/packaging/windows-build-installer.cjs', release);
  node('tools/packaging/windows-release-verify.cjs', release);
}
const tasks = {
  start, test: tests, desktop,
  app: () => node('tests/desktop/real-app-run.cjs', ...args),
  mobile: () => node('tests/mobile/mobile-ui-run.cjs', ...args),
  strip: () => node('tests/desktop/strip-daily-run.cjs', ...args),
  installer: () => node('--test', 'tests/windows/daily-installer-package.cjs'),
  package: windowsRelease,
};
if (!Object.hasOwn(tasks, command)) throw Error('Use a command listed in package.json.');
require('./build.cjs').build();
tasks[command]();
