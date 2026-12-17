'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const run = (file, args, options = {}) => execFileSync(file, args, {
  windowsHide: true, stdio: 'pipe', encoding: 'utf8', timeout: 30000, ...options,
}).trim();
let temp, release, collectors;
before(() => {
  temp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'daily-installer-'));
  release = path.join(temp, 'Preview files');
  fs.mkdirSync(release);
  run(process.execPath, [path.join(__dirname, '../../tools/packaging/windows-build.cjs'), release]);
  collectors = path.join(release, 'collectors');
});
after(() => {
  if (temp) fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
});

function file(name, content = 'fixture only') {
  fs.mkdirSync(path.dirname(name), { recursive: true });
  fs.writeFileSync(name, content);
  return name;
}

test('Claude finds an installed executable, ignoring the working directory, shims and non-files', () => {
  const home = path.join(temp, 'Claude user');
  const cwd = path.join(home, 'working');
  const bin = path.join(home, 'CLI tools 約');
  const local = path.join(home, 'Local');
  const find = () => JSON.parse(run(path.join(collectors, 'runtime/node.exe'), [
    '-e', 'console.log(JSON.stringify(require(process.argv[1]).find()))',
    path.join(collectors, 'Claude/runtime.cjs'),
  ], { cwd, env: {
    SystemRoot: process.env.SystemRoot, USERPROFILE: home, LOCALAPPDATA: local,
    PATH: [path.join(process.env.SystemRoot, 'System32'), '.', '"' + bin + '"'].join(';'),
  } }));
  file(path.join(cwd, 'claude.cmd'));
  file(path.join(bin, 'claude.cmd'));
  assert.equal(find(), null);
  const installed = file(path.join(bin, 'claude.exe'));
  assert.equal(find(), installed);
  file(path.join(cwd, 'claude.exe'));
  assert.equal(find(), installed, 'The shortcut working directory is not the installed CLI');
  const standalone = path.join(home, '.local/bin/claude.exe');
  fs.mkdirSync(standalone, { recursive: true });
  assert.equal(find(), installed, 'A directory is not a CLI');
  fs.rmdirSync(standalone);
  file(standalone);
  assert.equal(find(), standalone);
  const desktop = path.join(local, 'Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/claude-code');
  const previous = file(path.join(desktop, '2.0.9/build/claude.exe'));
  const current = file(path.join(desktop, '2.0.10/build/claude.exe'));
  fs.mkdirSync(path.join(desktop, '2.0.11/partial/claude.exe'), { recursive: true });
  assert.equal(find(), current);
  fs.unlinkSync(current);
  assert.equal(find(), previous, 'An incomplete desktop update must not break discovery');
});

test('Codex skips malformed PATH entries and finds the next native CLI', () => {
  const home = path.join(temp, 'Codex user');
  const bin = path.join(home, 'CLI tools');
  const installed = file(path.join(bin, 'codex.exe'));
  const lookup = prefix => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    '$dll = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($env:FIXTURE_TRAY))',
    "$method = $dll.GetType('TrayHost').GetMethod('FindStandalone',[Reflection.BindingFlags]'NonPublic,Static')",
    '$method.Invoke($null, [object[]]@($env:FIXTURE_HOME,$env:FIXTURE_HOME,$env:FIXTURE_PATH))',
  ].join(';')], { env: {
    SystemRoot: process.env.SystemRoot, FIXTURE_HOME: home,
    FIXTURE_TRAY: path.join(collectors, 'Codex/CodexPace.exe'),
    FIXTURE_PATH: prefix + ';"' + bin + '"',
  } });
  assert.equal(lookup('.'), installed);
  assert.equal(lookup('C:\\bad<dir>'), installed);
  assert.equal(lookup('C:\\bad|dir'), installed);
});

test('staged servers restart offline, retain dated samples and report missing dependencies', () => {
  const base = path.join(temp, 'server simulation');
  const home = path.join(base, 'User');
  const script = path.join(base, 'daily-installer-server.cjs');
  fs.mkdirSync(home, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'daily-installer-server.cjs'), script);
  const start = (name, mode) => {
    const cwd = path.join(base, name);
    if (!fs.existsSync(cwd)) fs.cpSync(path.join(collectors, name), cwd, { recursive: true });
    const result = run(path.join(collectors, 'runtime/node.exe'), [
      '--permission', '--allow-fs-read=' + base, '--allow-fs-write=' + cwd, script, name, mode,
    ], { cwd, env: {
      SystemRoot: process.env.SystemRoot, USERPROFILE: home, LOCALAPPDATA: path.join(home, 'Local'), PATH: '',
    } });
    return JSON.parse(result.split('\n').at(-1));
  };
  assert.deepEqual(start('Codex', 'offline'), { previous: 0, saved: 0 });
  assert.deepEqual(start('Codex', 'sample'), { previous: 0, saved: 1 });
  assert.deepEqual(start('Codex', 'offline'), { previous: 1, saved: 1 });
  start('Claude', 'offline');
  start('Claude', 'offline');
});

test('a missing runtime or reader dependency stops packaging before an installer is written', () => {
  file(path.join(release, 'PacerPreview.exe'));
  for (const relative of ['runtime/node.exe', 'Claude/PtyHost.exe', 'Claude/runtime.cjs', 'Codex/codex-runtime.cjs']) {
    const dependency = path.join(collectors, relative);
    const hold = path.join(temp, 'held-file');
    fs.renameSync(dependency, hold);
    try {
      assert.throws(() => run(process.execPath, [path.join(__dirname, '../../tools/packaging/windows-build-installer.cjs'), release]),
        error => error.status === 1 && error.stderr.includes('Incomplete release: collectors/' + relative));
      assert.equal(fs.existsSync(release + '-Setup.exe'), false);
    } finally {
      fs.renameSync(hold, dependency);
    }
  }
});

function simulatedTrays() {
  const { providers, common } = require('../../tools/packaging/windows-build.cjs');
  const original = process.env.PACER_COLLECTOR_SOURCE || path.resolve(__dirname, '../../collectors/windows');
  const source = path.join(temp, 'input');
  const output = path.join(temp, 'tray simulation');
  fs.mkdirSync(output);
  const stubs = fs.readFileSync(path.join(__dirname, 'daily-installer-host.cs'), 'utf8');
  for (const [name, { host, files }] of Object.entries(providers)) {
    const dir = name === 'Claude' ? 'claude-pacer' : '';
    const read = filename => fs.readFileSync(path.join(original, dir, filename), 'utf8');
    const write = (filename, content) => file(path.join(source, dir, filename), content);
    const tray = read(host);
    assert.doesNotMatch(tray, /System\.(?:Net|Diagnostics)\.\w+|HttpClient|WebRequest|TcpClient|System\.Windows\.Forms\.(?!Timer)/);
    write(host, tray.replaceAll('System.Windows.Forms.Timer', 'FixtureTimer') + '\n' + stubs);
    write('app.manifest', read('app.manifest'));
    for (const filename of [...common, ...files]) write(filename, filename === 'collector.cjs' ? read(filename) : '');
    if (name === 'Claude') write('PtyHost.cs', 'class Dummy { static void Main() {} }');
  }
  run(process.execPath, [path.join(__dirname, '../../tools/packaging/windows-build.cjs'), output],
    { env: { ...process.env, PACER_COLLECTOR_SOURCE: source } });
  const root = path.join(output, 'collectors');
  const node = file(path.join(root, 'runtime/node.exe'));
  const home = path.join(temp, 'Synthetic user');
  const cli = path.join(home, '.local/bin/codex.exe');
  const launch = (name, mode, expectedCode = 0, args = []) => {
    const dir = path.join(root, name);
    const log = path.join(dir, 'fixture.log');
    file(log, '');
    const failure = path.join(dir, 'tray-error.local.txt');
    if (fs.existsSync(failure)) fs.unlinkSync(failure);
    const { status, error } = require('node:child_process').spawnSync(path.join(dir, providers[name].exe), args, {
      cwd: dir, windowsHide: true, timeout: 10000,
      env: { SystemRoot: process.env.SystemRoot, FIXTURE_HOME: home, FIXTURE_MODE: mode, CLAUDE_PACER_PORT: '9999' },
    });
    assert.ifError(error);
    const diagnostic = fs.existsSync(failure) ? fs.readFileSync(failure, 'utf8') : '';
    assert.equal(status, expectedCode, diagnostic);
    return { dir, diagnostic, events: fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) };
  };
  return { launch, node, cli, home };
}

test('offline Windows trays use only the bundled runtime and respect existing recovery limits', async t => {
  const { launch, node, cli, home } = simulatedTrays();
  const starts = events => events.filter(line => line.startsWith('node '));
  const missing = launch('Codex', 'offline', 1);
  assert.match(missing.diagnostic, /Codex executable not found/);
  assert.deepEqual(starts(missing.events), []);
  file(cli);
  for (const name of ['Codex', 'Claude']) {
    await t.test(name + ' starts once while HTTP is offline and leaves an occupied route alone', () => {
      assert.deepEqual(starts(launch(name, 'occupied', 1).events), []);
      const { dir, events } = launch(name, 'offline');
      assert.deepEqual(starts(events), ['node ' + node]);
      assert.ok(events.includes('request /api/quit'), 'A normal quit still stops a live child');
      assert.ok(events.includes('cwd ' + dir + path.sep));
      const args = 'args "' + path.join(dir, 'server.cjs') + '"';
      if (name === 'Claude') {
        assert.ok(events.includes('port 4318'));
        assert.ok(events.includes(args));
      } else {
        assert.ok(events.includes(args + ' --automatic --resident --codex "' + cli + '" --profile "' + home + '"'));
      }
    });
    await t.test(name + ' does not send quit to a replacement after its own child exited', () => {
      assert.ok(!launch(name, 'quit-after-crash').events.includes('request /api/quit'));
    });
    await t.test(name + ' reports a failed Node launch without trying to stop another process', () => {
      const { diagnostic, events } = launch(name, 'start-failed', 1);
      assert.match(diagnostic, /Synthetic Node launch failure/);
      assert.ok(!events.includes('request /api/quit'));
    });
    await t.test(name + ' does not automatically restart a paused collector', () => {
      const { events } = launch(name, 'paused-exit');
      assert.equal(starts(events).length, 1);
      assert.ok(events.indexOf('exit') > events.indexOf('end of loop'));
      assert.ok(!events.includes('request /api/quit'));
    });
  }
  await t.test('Codex releases its tray so the app can recover a crashed server', () => {
    const { events } = launch('Codex', 'crash');
    assert.ok(events.indexOf('exit') >= 0 && events.indexOf('exit') < events.indexOf('end of loop'), events.join('\n'));
    assert.equal(starts(events).length, 1);
  });
  await t.test('Claude restarts only its exited child and leaves the replacement running', () => {
    assert.equal(starts(launch('Claude', 'crash').events).length, 2);
  });
  fs.unlinkSync(node);
  for (const name of ['Codex', 'Claude']) {
    const { diagnostic, events } = launch(name, 'offline', 1);
    assert.match(diagnostic, /Node runtime/);
    assert.deepEqual(starts(events), []);
  }
});
