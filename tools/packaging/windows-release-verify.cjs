'use strict';
// Usage: node windows-release-verify.cjs <release-folder>
// Checks an already built release and its sibling <release-folder>-Setup.exe.
// Installs only into a disposable TEMP folder through --fixture. Never builds,
// launches Pacer, uses the network or writes to the release.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PREFIX = 'pacer-release-verify-';
const APP = 'resources/app/';
const PRIVATE_NAME = /\.local\.|\.log$|\.test\.|(?:^|\/)(?:preview-data|tray-error[^/]*|\.[^/]+|(?:credentials|settings|history|auth)\.[^/]+)(?:\/|$)/i;
const TEXT = /\.(?:cjs|js|json|html|css|md|webmanifest|manifest|cs)$/i;
const SECRET = /sk-(?:ant|proj)-[\w-]{20}|gh[pousr]_\w{30}|tskey-\w+-\w{10}|AIza[\w-]{35}|-----BEGIN (?:\w+ )?PRIVATE KEY-----|\btail[0-9a-f]{4,}\.ts\.net/;

async function hash(file) {
  const digest = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

// Map of relative path to SHA-256. Links and other special files are refused.
async function inventory(root) {
  const found = new Map();
  async function scan(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      const stat = fs.lstatSync(file);
      const relative = path.relative(root, file).split(path.sep).join('/');
      if (stat.isDirectory()) await scan(file);
      else {
        assert(stat.isFile(), 'Not a regular file: ' + relative);
        found.set(relative, await hash(file));
      }
    }
  }
  await scan(root);
  return found;
}

function compare(actual, expected, label) {
  const names = new Set([...actual.keys(), ...expected.keys()]);
  const wrong = [...names].filter(name => actual.get(name) !== expected.get(name));
  assert.equal(wrong.length, 0, label + ' differs: ' + wrong.slice(0, 10).join(', '));
}

function checkManifest(release, files) {
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'SOURCE-MANIFEST.json'), 'utf8'));
  assert.equal(manifest.platform, 'win32-x64');
  const listed = new Map(manifest.files.map(entry => [entry.path, entry.sha256]));
  assert.equal(listed.size, manifest.files.length, 'SOURCE-MANIFEST.json has duplicate paths');
  compare(new Map([...files].filter(([name]) => name.startsWith(APP))), listed, 'App folder against SOURCE-MANIFEST.json');
  for (const name of ['package.json', 'mobile.webmanifest']) assert(listed.has(APP + name), 'Manifest lacks ' + APP + name);
  const app = JSON.parse(fs.readFileSync(path.join(release, APP, 'package.json'), 'utf8'));
  assert.equal(manifest.version, app.version, 'Manifest and package.json versions differ');
  return manifest;
}

// Report file names only, so a finding never prints the private value.
function checkPrivacy(root, files) {
  const home = os.homedir();
  const homes = [home, home.replaceAll('\\', '/'), home.replaceAll('\\', '\\\\')]
    .flatMap(value => [Buffer.from(value), Buffer.from(value, 'utf16le')]);
  for (const name of files.keys()) {
    assert(!PRIVATE_NAME.test(name), 'Private or development file: ' + name);
    const bytes = fs.readFileSync(path.join(root, name));
    assert(!homes.some(value => bytes.includes(value)), 'Contains this user\'s home path: ' + name);
    if (TEXT.test(name)) assert(!SECRET.test(bytes.toString('utf8')), 'Contains a credential or tailnet name: ' + name);
  }
}

function validateTemp(temp) {
  const stat = fs.lstatSync(temp);
  assert(stat.isDirectory() && !stat.isSymbolicLink(), 'Fixture is not a plain directory');
  assert.equal(fs.realpathSync.native(temp), temp);
  assert.equal(path.dirname(temp), fs.realpathSync.native(os.tmpdir()));
  assert(path.basename(temp).startsWith(PREFIX));
}

function run(exe, args, env = process.env) {
  const result = spawnSync(exe, args, { windowsHide: true, encoding: 'utf8', timeout: 300000, env });
  assert.ifError(result.error);
  return result;
}

function checkShortcut(fixture, installed) {
  const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
    "$ErrorActionPreference='Stop'",
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    "$link=(New-Object -ComObject Shell.Application).Namespace($env:FIXTURE_DIR).ParseName('Pacer Preview.lnk').GetLink",
    '$link | Select-Object Path,WorkingDirectory,Arguments,Description | ConvertTo-Json -Compress',
  ].join(';')], { ...process.env, FIXTURE_DIR: fixture });
  assert.equal(result.status, 0, result.stderr);
  const link = JSON.parse(result.stdout);
  assert.equal(link.Path.toLowerCase(), path.join(installed, 'PacerPreview.exe').toLowerCase());
  assert.equal(link.WorkingDirectory.toLowerCase(), installed.toLowerCase());
  assert.equal(link.Arguments, '');
  assert.equal(link.Description, 'Pacer Preview');
}

async function verify(input) {
  assert.equal(process.platform, 'win32', 'Run this on Windows');
  const release = path.resolve(input);
  const setup = release + '-Setup.exe';
  assert(fs.lstatSync(release).isDirectory(), 'Release is not a plain directory');
  assert(fs.lstatSync(setup).isFile(), 'Setup is not a regular file');
  const files = await inventory(release);
  const setupHash = await hash(setup);
  const manifest = checkManifest(release, files);
  checkPrivacy(release, files);

  const temp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), PREFIX));
  try {
    validateTemp(temp);
    const fixture = path.join(temp, "Friend's PC 約");
    fs.mkdirSync(fixture);
    const installed = path.join(fixture, 'Pacer Preview');
    const link = installed + '.lnk';
    const refuse = async label => {
      const before = await inventory(fixture);
      const result = run(setup, ['--fixture', fixture]);
      assert.equal(result.status, 1, label + ' was not refused');
      assert.match(result.stderr, /existing installation or shortcut/i, label);
      compare(await inventory(fixture), before, label);
    };
    fs.writeFileSync(link, 'existing shortcut fixture');
    await refuse('Existing shortcut');
    assert.deepEqual(fs.readdirSync(fixture), ['Pacer Preview.lnk']);
    fs.unlinkSync(link);

    const result = run(setup, ['--fixture', fixture]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(fixture).sort(), ['Pacer Preview', 'Pacer Preview.lnk']);
    compare(await inventory(installed), files, 'Installed folder');
    checkShortcut(fixture, installed);

    // Stand in for user data, then try again with and without the shortcut.
    fs.mkdirSync(path.join(installed, 'preview-data'));
    fs.writeFileSync(path.join(installed, 'preview-data/setup.json'), '{"fixture":true}');
    await refuse('Existing installation and shortcut');
    fs.unlinkSync(link);
    await refuse('Existing installation');
  } finally {
    validateTemp(temp);
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  compare(await inventory(release), files, 'Release after verification');
  assert.equal(await hash(setup), setupHash, 'Setup changed during verification');
  return { verified: true, version: manifest.version, manifestFiles: manifest.files.length,
    installedFiles: files.size, setup, setupSha256: setupHash };
}

if (require.main === module) {
  if (process.argv.length !== 3) {
    console.error('Usage: node windows-release-verify.cjs <release-folder>');
    process.exitCode = 2;
  } else verify(process.argv[2]).then(result => console.log(JSON.stringify(result, null, 2)),
    error => { console.error('Verification failed: ' + error.message); process.exitCode = 1; });
}
module.exports = { verify };
