'use strict';
// Optional full-size check: npm run test:installer
// Build a snapshot in TEMP, install there with --fixture, and never launch it.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

function run(exe, args, options = {}) {
  return execFileSync(exe, args, {
    windowsHide: true, encoding: 'utf8', timeout: 300000, stdio: 'pipe', ...options,
  }).trim();
}

async function hash(file) {
  const result = createHash('sha256');
  for await (const buffer of fs.createReadStream(file)) result.update(buffer);
  return result.digest('hex');
}

function files(root) {
  return fs.readdirSync(root, { recursive: true }).filter(name => fs.statSync(path.join(root, name)).isFile())
    .map(name => name.split(path.sep).join('/')).sort();
}

test('complete Windows package installs in a clean fixture and matches its inputs', async t => {
  const temp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'daily-installer-package-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));
  const list = [...require('../../tools/runtime.cjs').windows];
  const release = require('../../tools/packaging/package.cjs').stage(temp);
  assert.equal(path.dirname(release), path.join(temp, 'release'));
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'SOURCE-MANIFEST.json'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(release, 'version'), 'utf8').trim(), manifest.electron);
  assert.equal(manifest.platform, 'win32-x64');
  assert.deepEqual(manifest.files.map(entry => entry.path).sort(), list.map(name => 'resources/app/' + name).sort());
  for (const entry of manifest.files) assert.equal(await hash(path.join(release, entry.path)), entry.sha256, entry.path);
  run(process.execPath, [path.join(__dirname, '../../tools/packaging/windows-build.cjs'), release]);
  const staged = files(release);
  assert.deepEqual(files(path.join(release, 'resources/app')), list.sort());
  assert.equal(staged.filter(name => /(?:\.local\.|\.log$|\.test\.|daily-installer|preview-data|tray-error)/i.test(name)).length, 0);
  assert.equal(await hash(path.join(release, 'collectors/Claude/runtime.cjs')),
    await hash(path.join(__dirname, '../../collectors/windows/claude-pacer/runtime.cjs')));
  assert.equal(await hash(path.join(release, 'collectors/runtime/node.exe')), await hash(process.execPath));
  const setup = run(process.execPath, [path.join(__dirname, '../../tools/packaging/windows-build-installer.cjs'), release]);
  assert.equal(setup, release + '-Setup.exe');
  const fixture = path.join(temp, "Friend's PC 約");
  const install = () => run(setup, ['--fixture', fixture]);
  fs.mkdirSync(fixture);
  const link = path.join(fixture, 'Pacer Preview.lnk');
  fs.writeFileSync(link, 'existing shortcut fixture');
  assert.throws(install, error => error.status === 1);
  assert.equal(fs.readFileSync(link, 'utf8'), 'existing shortcut fixture');
  assert.deepEqual(fs.readdirSync(fixture), ['Pacer Preview.lnk']);
  fs.unlinkSync(link);
  install();
  const installed = path.join(fixture, 'Pacer Preview');
  assert.deepEqual(files(installed), staged);
  for (const name of staged) assert.equal(await hash(path.join(installed, name)), await hash(path.join(release, name)), name);
  const shortcut = JSON.parse(run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
    "$ErrorActionPreference='Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "$link=(New-Object -ComObject Shell.Application).Namespace($env:FIXTURE_DIR).ParseName('Pacer Preview.lnk').GetLink",
    '$link | Select-Object Path,WorkingDirectory,Arguments,Description | ConvertTo-Json -Compress',
  ].join(';')], { env: { ...process.env, FIXTURE_DIR: fixture } }));
  assert.equal(shortcut.Path.toLowerCase(), path.join(installed, 'PacerPreview.exe').toLowerCase());
  assert.equal(shortcut.WorkingDirectory.toLowerCase(), installed.toLowerCase());
  assert.equal(shortcut.Arguments, '');
  assert.equal(shortcut.Description, 'Pacer Preview');
  const settings = path.join(installed, 'preview-data/setup.json');
  fs.mkdirSync(path.dirname(settings));
  fs.writeFileSync(settings, '{"fixture":true}');
  assert.throws(install, error => error.status === 1);
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"fixture":true}');
  assert.deepEqual(fs.readdirSync(fixture).sort(), ['Pacer Preview', 'Pacer Preview.lnk']);
  t.diagnostic(manifest.version + ' · Electron ' + manifest.electron + ' · ' + manifest.files.length +
    ' manifest entries · ' + staged.length + ' files compared · ' + fs.statSync(setup).size + ' setup bytes');
});
