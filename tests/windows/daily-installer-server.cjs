'use strict';
// Executed with the bundled Node in a fresh, permission-limited fixture.
// Only the transport and the child process are synthetic. No socket is opened.
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const [name, mode] = process.argv.slice(2);
const codex = name === 'Codex';
const port = codex ? 4317 : 4318;
const home = process.env.USERPROFILE;
const exe = path.join(home, '.local/bin/codex.exe');
assert.equal(process.permission.has('child'), false);
assert.equal(process.permission.has('fs.write', process.cwd()), true);
assert.equal(process.permission.has('fs.write', path.dirname(process.cwd())), false);
net.Socket.prototype.connect = net.Server.prototype.listen = () => assert.fail('No sockets in this fixture');
let handler, closed = false, attempts = 0;
http.createServer = handle => ({
  listen(number, host, ready) {
    assert.equal(number, port);
    assert.equal(host, '127.0.0.1');
    handler = handle;
    ready();
  },
  close() { closed = true; },
});
require('node:child_process').spawn = (file, args, options) => {
  attempts++;
  assert.ok(codex, 'Missing Claude CLI must not start a reader');
  assert.equal(file, exe);
  assert.equal(options.env.CODEX_HOME, path.join(home, '.codex'));
  assert.deepEqual(args, ['app-server', '--listen', 'stdio://']);
  const proc = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill() { this.stdout.end(); this.stderr.end(); },
  });
  proc.stdin.on('data', data => {
    const { method, id } = JSON.parse(data);
    if (method === 'initialized') return;
    assert.ok(['initialize', 'account/rateLimits/read'].includes(method));
    const result = method === 'initialize' ? {} : {
      rateLimits: { limitId: 'codex', secondary: {
        usedPercent: 21, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400,
      } },
      rateLimitResetCredits: { availableCount: 1, credits: [
        { status: 'available', id: 'fixture-private-id', resetType: 'codexRateLimits' },
      ] },
    };
    queueMicrotask(() => {
      if (mode === 'offline') proc.emit('error', new Error('Fixture offline'));
      else proc.stdout.write(JSON.stringify({ id, result }) + '\n');
    });
  });
  return proc;
};

async function request(action) {
  let code, result;
  await handler({
    method: action === 'status' ? 'GET' : 'POST',
    url: '/api/' + action + '?client=fixture-client',
    headers: { host: '127.0.0.1:' + port, [codex ? 'x-codex-pace' : 'x-claude-pacer']: 'local' },
  }, {
    setHeader() {}, writeHead(status) { code = status; }, end(body) { result = JSON.parse(body); },
  });
  assert.equal(code, 200);
  return result;
}

async function run() {
  const entry = path.join(process.cwd(), 'server.cjs');
  process.argv = [process.execPath, entry];
  if (codex) process.argv.push('--automatic', '--resident', '--codex', exe, '--profile', home);
  require(entry);
  const initial = await request('status');
  const state = await request('refresh');
  if (codex) {
    assert.equal(attempts, 1);
    assert.equal(state.automatic && state.resident, true);
    assert.equal(initial.lastSuccess, null);
    assert.equal(initial.snapshot, null);
    if (mode === 'offline') {
      assert.match(state.error, /could not start/);
      assert.equal(state.lastSuccess, null);
      assert.equal(state.snapshot, null);
    } else {
      assert.equal(state.error, null);
      assert.ok(state.lastSuccess);
      assert.equal(state.snapshot.result.rateLimitResetCredits.availableCount, 1);
      assert.ok(!JSON.stringify(state).includes('fixture-private-id'));
    }
  } else {
    assert.equal(attempts, 0);
    assert.equal(state.reader.state, 'missing-runtime');
    assert.equal(state.access.numeric, false);
    assert.equal(state.reader.sessionRunning, false);
  }
  assert.equal((await request('pause')).paused, true);
  process.emit('SIGTERM');
  assert.equal(closed, true);
  console.log(JSON.stringify({ previous: initial.observations?.length, saved: state.observations?.length }));
}
run().catch(error => { console.error(error); process.exit(1); });
