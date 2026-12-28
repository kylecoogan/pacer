'use strict';
// The other collector tests replace the child process. These start the real
// macOS terminal tools with a made-up claude, because the two must work together.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { create, installed } = require('../../collectors/mac/mac-collector.cjs');
const { macClaude } = require('../fixtures/claude-account.cjs');
const only = { skip: process.platform !== 'darwin' && 'macOS terminal tools', timeout: 60000 };

function account(t) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pacer mac '));
  const before = process.env.HOME;
  process.env.HOME = home;
  const data = path.join(home, 'Pacer Preview');
  fs.mkdirSync(data);
  const collector = create({ data, timeoutMs: 15000 });
  t.after(() => {
    collector.close();
    process.env.HOME = before;
    fs.rmSync(home, { recursive: true, force: true });
  });
  return { home, data, collector };
}
// Two w options stop ps from cutting long commands. The second text finds Pacer's shell line and script.
const running = text => execFileSync('/bin/ps', ['-axwwo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
  .filter(line => line.includes(text) || line.includes('--ax-screen-reader'));
async function cleared(text) {
  for (let i = 0; i < 50 && running(text).length; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(running(text), [], 'Pacer left processes behind');
}

test('Claude usage is read through a real macOS terminal and nothing keeps running', only, async t => {
  const { home, collector } = account(t);
  const claude = macClaude(home);
  claude.set('ready');
  const raw = await collector.read('Claude');
  assert.equal(raw.reader.state, 'observed', raw.reader.reason);
  assert.equal(raw.windows.find(w => w.slot === 'seven_day').remaining, 58);
  await cleared(home);
});
test('a signed-out Claude and an unanswered folder question name the next step', only, async t => {
  const { home, collector } = account(t);
  const claude = macClaude(home);
  for (const [state, action] of [['signed-out', 'sign-in'], ['untrusted', 'setup']]) {
    claude.set(state);
    assert.equal((await collector.read('Claude', true)).reader.actionRequired, action);
    await cleared(home);
  }
});
test('closing Pacer stops a running Claude check', only, async t => {
  const { home, collector } = account(t);
  const claude = macClaude(home);
  claude.set('waiting');
  fs.writeFileSync(path.join(home, 'claude-usage'), '');
  const reading = collector.read('Claude');
  for (let i = 0; i < 100 && !fs.existsSync(claude.started); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(running(home).length >= 3, 'The shell line, script and claude should be running: ' + running(home));
  collector.close();
  assert.equal(await reading, null);
  await cleared(home);
});
test('a Claude that stops early is reported at once', only, async t => {
  const { home, collector } = account(t);
  const claude = macClaude(home);
  fs.writeFileSync(path.join(home, '.local/bin/claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  assert.ok(claude && installed('Claude'));
  const start = Date.now();
  assert.equal((await collector.read('Claude')).reader.state, 'unavailable');
  assert.ok(Date.now() - start < 8000, 'It waited for the time limit');
});
