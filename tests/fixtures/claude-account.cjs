'use strict';
// A made-up Claude account. On macOS the app starts a small shell script named
// claude in a real terminal. On Windows the app reads a made-up local collector.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

function usage(now = Date.now()) {
  const reset = hours => {
    const at = new Date(now + hours * 3600000);
    const day = at.toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
    const time = at.toLocaleString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '').toLowerCase();
    return 'Resets ' + day + ', ' + time + ' (UTC)';
  };
  return ['Current session', '19% used', reset(2), '', 'Current week (all models)', '42% used', reset(72), ''].join('\r\n');
}
const ready = 'Claude Code v2.1.352\r\nplan mode on\r\n';

function macClaude(home) {
  const bin = path.join(home, '.local/bin'), state = path.join(home, 'claude-state');
  const file = path.join(bin, 'claude'), opened = path.join(home, 'claude-opened'), started = path.join(home, 'claude-started');
  fs.mkdirSync(bin, { recursive: true });
  // Terminal keeps the real home folder, so every path here is absolute.
  fs.writeFileSync(file, `#!/bin/sh
state='${state}'
if [ $# -eq 0 ]; then pwd -P > '${opened}'; echo ready > "$state"; exit; fi
echo started >> '${started}'
[ -t 0 ] && [ -t 1 ] || { echo 'not a terminal'; exit 1; }
case "$(cat "$state")" in
 signed-out) printf 'Claude Code v2.1.352\\r\\nplan mode on\\r\\nNot logged in\\r\\n';;
 untrusted) printf 'Permission Required: Accessing workspace:\\r\\nYes, I trust this folder\\r\\n';;
 *) printf 'Claude Code v2.1.352\\r\\nplan mode on\\r\\n'
  read line
  [ "$line" = /usage ] && { printf '\\033[2J\\033[H'; cat '${home}/claude-usage'; };;
esac
exec '${bin}/claude-waits' 300
`, { mode: 0o755 });
  // Its own name keeps the waiting program easy to find in a process list.
  // A restarted app uses the same home again.
  fs.rmSync(path.join(bin, 'claude-waits'), { force: true });
  fs.symlinkSync('/bin/sleep', path.join(bin, 'claude-waits'));
  const set = value => {
    fs.writeFileSync(path.join(home, 'claude-usage'), usage());
    fs.writeFileSync(state, value + '\n');
  };
  return { set, opened, started, close() {} };
}

// The macOS collector turns the same screen into a status without a terminal,
// and that status has the shape the Windows collectors serve.
async function reading(app) {
  const collector = require(path.join(app, 'mac/mac-collector.cjs')).create({ settleMs: 1, spawnProcess() {
    const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
    proc.stdin.on('data', chunk => {
      if (String(chunk).startsWith('/usage')) proc.stdout.write('\x1b[2J\x1b[H' + usage());
    });
    setImmediate(() => proc.stdout.write(ready));
    return proc;
  } });
  const raw = await collector.read('Claude', true);
  collector.close();
  return raw;
}
async function windowsClaude(app) {
  let state = 'signed-out';
  const server = http.createServer(async (req, res) => {
    req.resume();
    const raw = state === 'signed-out'
      ? { access: { actionRequired: 'sign-in' }, reader: { state: 'user-action', actionRequired: 'sign-in', reason: 'Not logged in' } }
      : await reading(app);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(raw));
  });
  // Fails when another Pacer already uses the port, so it never talks to a real one.
  await new Promise((resolve, reject) => server.once('error', reject).listen(4318, '127.0.0.1', resolve));
  return { set(value) { state = value; }, close() { server.closeAllConnections(); server.close(); } };
}
module.exports = { usage, ready, macClaude, windowsClaude, reading };
