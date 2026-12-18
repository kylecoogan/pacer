'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { inspect, links } = require('../../tools/check-repo.cjs');
const { app, windows, mac, diagnostics } = require('../../tools/runtime.cjs');

test('public sources accept an example, refuse private state and never echo a secret', () => {
  assert.deepEqual(inspect('src/main.cjs', Buffer.from('const host = "pc.example.ts.net"')), []);
  const workflow = '.github/workflows/windows.yml';
  assert.deepEqual(inspect(workflow, fs.readFileSync(path.resolve(__dirname, '../..', workflow))), []);
  for (const file of ['server/sync-core.cjs', 'server/worker.js', 'server/wrangler.json', 'server/README.md',
    'server/deploy-wizard.sh']) {
    assert.deepEqual(inspect(file, Buffer.from('{}')), [], 'The sync server folder holds ordinary source: ' + file);
  }
  const personal = ['tail', 'abcdef', '.ts.net'].join('');
  const secret = ['sk', 'ant', 'x'.repeat(31)].join('-');
  for (const [file, text] of [
    ['.github/workflows/other.yml', 'name: Other'], [workflow, secret],
    ['src/settings/setup.json', '{}'], ['assets/example.exe', 'program'],
    ['src/preview-data/session.json', '{}'], ['docs/profile.local.json', '{}'],
    ['src/main.cjs', 'http://pc.example.test:8787/#' + 'x'.repeat(22)], ['src/main.cjs', personal], ['src/main.cjs', secret],
    ['src/main.cjs', ['C:', 'Users', 'Sample Owner', 'Documents', 'project'].join('\\')],
    ['assets/fake.png', 'MZ'], ['docs/notebook.md', 'a' + String.fromCharCode(0) + 'b'],
    ['servers/worker.js', 'export default {}'], ['server/.dev.vars', 'PACER_ADMIN_TOKEN=x'],
    ['server/.env', 'PACER_ADMIN_TOKEN=x'], ['server/wrangler.toml', 'name = "x"'], ['server/worker.js', secret],
    ['server/other.sh', 'echo'], ['tools/deploy-wizard.sh', 'echo'], ['server/more/deploy-wizard.sh', 'echo'],
    ['server/deploy-wizard.sh', secret],
  ]) {
    const errors = inspect(file, Buffer.from(text));
    assert.ok(errors.length, 'expected a refusal for ' + file);
    assert.ok(!errors.join(' ').includes(secret), 'Report only the offending file and category.');
  }
});

test('repository documentation flags broken relative links, root escapes and missing headings', () => {
  const files = new Map([['README.md', ''], ['docs/start.md', '## A real heading'], ['assets/icon.png', null]]);
  assert.deepEqual(links('README.md', '[Start](docs/start.md#a-real-heading) ![Pacer](assets/icon.png)', files), []);
  for (const target of ['missing.md', '../docs/start.md', 'docs/start.md#missing']) {
    assert.equal(links('README.md', '[broken](' + target + ')', files).length, 1);
  }
});

test('runtime references resolve in the app, and packaging omits diagnostics and test helpers', () => {
  const files = new Set(windows);
  for (const name of diagnostics) assert.ok(!files.has('diagnostics/' + name));
  for (const name of require('../../platform/windows/build-native.cjs').testHelpers) assert.ok(!files.has(name));
  assert.ok(!files.has('IconTools.exe'));
  for (const name of ['LICENSE.md', 'UI-LICENSES.md', 'pacer-strip.png', 'mobile.webmanifest', 'mobile/mobile-session.js', 'agents/agent-cli.cjs']) {
    assert.ok(files.has(name), 'Missing runtime file ' + name);
  }
  assert.deepEqual(fs.readFileSync(path.join(app, 'LICENSE.md')), fs.readFileSync(path.resolve(__dirname, '../../LICENSE')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).license, 'GPL-3.0-only');
  for (const name of [...windows, ...mac.map(n => 'mac/' + n), ...diagnostics.map(n => 'diagnostics/' + n)]) {
    if (name.endsWith('.exe') && process.platform !== 'win32') continue;
    const file = path.join(app, name);
    assert.ok(fs.statSync(file).isFile(), name);
    if (name.includes('.bundle.') || !/\.(c?js|html)$/.test(name)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const refs = name.endsWith('.html') ? /(?:src|href)="([^"]+)"/g : /require\(['"](\.[^'"]+)['"]\)/g;
    for (const [, ref] of text.matchAll(refs)) {
      if (name === 'mobile.html' && ref.startsWith('/')) {
        assert.ok(require('../../src/mobile/mobile-assets.cjs').assets(app).has(ref), 'Missing phone route ' + ref);
        continue;
      }
      const resolved = path.resolve(path.dirname(file), ref);
      assert.ok(resolved.startsWith(app + path.sep) && fs.existsSync(resolved), name + ' cannot load ' + ref);
      const dest = path.relative(app, resolved).split(path.sep).join('/');
      if (files.has(name) && !files.has(dest)) {
        assert.ok(name === 'main.cjs' && (mac.some(n => dest === 'mac/' + n) || diagnostics.some(n => dest === 'diagnostics/' + n)),
          'Packaged module ' + name + ' points to unshipped ' + dest);
      }
    }
  }
});
