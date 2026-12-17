'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { root, app, native, windows } = require('../runtime.cjs');
const { version, devDependencies } = require('../../package.json');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function stage(destination = root) {
  if (process.platform !== 'win32' || process.arch !== 'x64' || process.version !== 'v24.19.0') {
    throw Error('The Windows installer bundles the licensed Node 24.19.0 x64 runtime. Build on Windows x64 with that version.');
  }
  const release = path.join(destination, 'release', 'Pacer-Preview-v' + version);
  if (fs.existsSync(release) || fs.existsSync(release + '-Setup.exe')) {
    throw Error('A release for ' + version + ' exists. Keep the original and use a fresh checkout or a new version.');
  }
  const runtime = process.env.PACER_ELECTRON_RUNTIME || path.dirname(require('electron'));
  if (!fs.existsSync(path.join(runtime, 'electron.exe')) ||
      fs.readFileSync(path.join(runtime, 'version'), 'utf8').trim() !== devDependencies.electron) {
    throw Error('Expected the official Windows x64 build of Electron ' + devDependencies.electron);
  }
  if (JSON.parse(fs.readFileSync(path.join(app, 'package.json'))).version !== version) {
    throw Error('Rebuild the app before packaging this version.');
  }
  const files = windows.map(file => {
    const input = path.join(app, file);
    if (!fs.lstatSync(input).isFile()) throw Error('Expected a regular app file at ' + file);
    return { path: 'resources/app/' + file, sha256: digest(input) };
  });
  fs.mkdirSync(path.dirname(release), { recursive: true });
  fs.mkdirSync(release);
  fs.cpSync(runtime, release, { recursive: true, force: false, errorOnExist: true });
  const exe = path.join(release, 'PacerPreview.exe');
  fs.renameSync(path.join(release, 'electron.exe'), exe);
  for (const file of windows) {
    const out = path.join(release, 'resources/app', file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(path.join(app, file), out, fs.constants.COPYFILE_EXCL);
  }
  execFileSync(path.join(native, 'IconTools.exe'), ['embed', exe, path.join(app, 'pacer-strip.ico')], { windowsHide: true });
  fs.copyFileSync(path.join(root, 'docs/getting-started.md'), path.join(release, 'START-HERE.md'));
  const manifest = { version, electron: devDependencies.electron, platform: 'win32-x64', files };
  fs.writeFileSync(path.join(release, 'SOURCE-MANIFEST.json'), JSON.stringify(manifest, null, 2));
  return release;
}

module.exports = { stage };
