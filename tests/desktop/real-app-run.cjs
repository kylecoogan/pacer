'use strict';
// Starts the built app itself, not a page with mocked IPC, and clicks through
// it with real mouse events. Every run uses a new temporary home, profile and
// app copy, so it cannot read or change an installed Pacer or a real account.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
if (!process.env.CI && process.argv[2] !== '--here') {
  throw Error('This check opens the real app in fullscreen and takes over local ports 4317 and 4318 on Windows. ' +
    'CI runs it. To run it on this computer, quit Pacer and add: -- --here');
}
const repo = path.resolve(__dirname, '../..');
const out = path.join(repo, 'artifacts/app');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const temp = fs.realpathSync.native(os.tmpdir());
const base = fs.mkdtempSync(path.join(temp, 'Pacer-app-'));
const home = path.join(base, 'home');
// The spaces match the folder of a packaged copy.
const installed = path.join(base, 'Pacer Preview 2.app', 'Contents', 'Resources');
const app = path.join(installed, 'app');
// Windows looks for these two folders inside the profile and Electron stops without them.
const profile = { APPDATA: path.join(home, 'AppData/Roaming'), LOCALAPPDATA: path.join(home, 'AppData/Local') };
for (const dir of [home, ...Object.values(profile)]) fs.mkdirSync(dir, { recursive: true });
fs.cpSync(path.join(repo, 'build/app'), app, { recursive: true });
if (process.platform === 'win32') {
  // Linking agents needs the Node runtime that the installer normally supplies.
  fs.mkdirSync(path.join(installed, 'collectors/runtime'), { recursive: true });
  fs.copyFileSync(process.execPath, path.join(installed, 'collectors/runtime/node.exe'));
}

const env = { ...process.env, HOME: home, USERPROFILE: home, ...profile,
  PACER_PROOF: app, QA_APP: app, QA_HOME: home, QA_OUT: out };
delete env.ELECTRON_RUN_AS_NODE;
delete env.CLAUDE_CONFIG_DIR;
delete env.CODEX_HOME;
let failed = 0;
try {
  for (const phase of ['quit', 'first', 'restart']) {
    const done = path.join(base, phase + '.json');
    const child = spawnSync(require('electron'), [path.join(__dirname, 'real-app-electron.cjs')],
      { env: { ...env, QA_PHASE: phase, QA_DONE: done }, stdio: 'inherit', timeout: 900000 });
    if (child.error) console.error(child.error.message);
    const steps = fs.existsSync(done) ? JSON.parse(fs.readFileSync(done, 'utf8')) : null;
    if (!steps) { failed++; console.error('FAIL ' + phase + ' · Pacer closed before the checks finished.'); continue; }
    failed += steps.filter(step => step.error).length;
  }
} finally {
  if (path.dirname(base) === temp && /^Pacer-app-\w{6}$/.test(path.basename(base))) {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}
if (failed) { console.error(failed + ' real app checks failed.'); process.exitCode = 1; }
