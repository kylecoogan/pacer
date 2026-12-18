'use strict';
// Both team services on this computer, for tests of the admin command (server/admin.cjs).
// Pacer's sync server runs from server/local.cjs. agent-mail runs from a clone of its repo with `wrangler dev`
// when AGENT_MAIL_DIR names that clone (with its dependencies installed); otherwise a small stand-in that
// answers agent-mail's admin API the same way runs instead, so the suite still runs where agent-mail is absent.
// Made-up tokens only.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body) + '\n');
};

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise(resolve => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  try { return JSON.parse(text); } catch { return null; }
}

// Stand-in for agent-mail's admin API (agent-mail src/admin.ts at its team-mode branch): status codes and
// JSON shapes only. GET /v1/inbox answers 200 for a current member token, so tests can check which tokens work.
async function startFakeAgentMail({ adminToken }) {
  const members = new Map(); // name -> token
  const newToken = () => 'am_' + crypto.randomBytes(30).toString('base64url');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const bearer = (/^Bearer (.+)$/.exec(req.headers.authorization || '') || [])[1];
    if (url.pathname === '/v1/inbox') {
      return [...members.values()].includes(bearer) ? json(res, 200, { messages: [] }) : json(res, 401, { error: 'Unknown token.' });
    }
    if (!url.pathname.startsWith('/v1/admin/')) return json(res, 404, { error: 'No such endpoint.' });
    if (bearer !== adminToken) return json(res, 401, { error: 'Wrong admin token. Managing members needs the admin token.' });
    const now = new Date().toISOString();
    let match;
    if (req.method === 'GET' && url.pathname === '/v1/admin/members') {
      return json(res, 200, { members: [...members.keys()].sort().map(name => ({ name, created_at: now, token_issued_at: now })) });
    }
    if (req.method === 'POST' && url.pathname === '/v1/admin/members') {
      const name = (await readBody(req) || {}).name;
      if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) return json(res, 400, { error: 'Bad member name.' });
      if (['team', 'agent-mail'].includes(name)) return json(res, 400, { error: name + ' is reserved.' });
      if (members.has(name)) return json(res, 409, { error: name + ' is already a member. Rotate its token instead.' });
      const token = newToken();
      members.set(name, token);
      return json(res, 201, { member: { name, created_at: now, token_issued_at: now }, token });
    }
    if (req.method === 'POST' && (match = /^\/v1\/admin\/members\/([^/]+)\/rotate$/.exec(url.pathname))) {
      const name = decodeURIComponent(match[1]);
      if (!members.has(name)) return json(res, 404, { error: 'No member ' + name + '.' });
      const token = newToken();
      members.set(name, token);
      return json(res, 200, { member: { name, created_at: now, token_issued_at: now }, token });
    }
    if (req.method === 'DELETE' && (match = /^\/v1\/admin\/members\/([^/]+)$/.exec(url.pathname))) {
      const name = decodeURIComponent(match[1]);
      if (!members.delete(name)) return json(res, 404, { error: 'No member ' + name + '.' });
      return json(res, 200, { removed: name, kept_as: name + '~1' });
    }
    return json(res, 404, { error: 'No such admin endpoint.' });
  });
  const port = await listen(server);
  return { url: 'http://127.0.0.1:' + port, real: false, stop: () => close(server) };
}

async function freePort() {
  const server = http.createServer();
  const port = await listen(server);
  await close(server);
  return port;
}

// The real agent-mail Worker under `wrangler dev`, with its storage in a new temporary folder.
async function startRealAgentMail({ adminToken, dir, startTimeoutMs = 90000 }) {
  const wrangler = path.join(dir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  if (!fs.existsSync(wrangler)) throw Error('AGENT_MAIL_DIR has no node_modules/wrangler. Run npm ci in the agent-mail clone.');
  const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'pacer-admin-agent-mail-'));
  const port = await freePort();
  const child = spawn(process.execPath, [wrangler, 'dev', '--ip', '127.0.0.1', '--port', String(port),
    '--var', 'ADMIN_TOKEN:' + adminToken, '--persist-to', persist, '--log-level', 'error'], {
    cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', CI: '1' },
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  child.stdout.resume();
  const exited = new Promise(resolve => child.once('exit', resolve));
  // wrangler starts workerd as its own child, so stop the whole tree that this process id started.
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else child.kill();
    }
    await exited;
    // workerd can hold its files for a moment after it exits on Windows.
    try { fs.rmSync(persist, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* temp folder */ }
  };
  const url = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + startTimeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      await fetch(url + '/v1/admin/members', { headers: { authorization: 'Bearer ' + adminToken, accept: 'application/json' } });
      return { url, real: true, pid: child.pid, stop };
    } catch {
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  }
  await stop();
  throw Error('agent-mail did not start under wrangler dev. ' + errors);
}

function startAgentMail({ adminToken }) {
  const dir = process.env.AGENT_MAIL_DIR;
  return dir ? startRealAgentMail({ adminToken, dir }) : startFakeAgentMail({ adminToken });
}

// Forwards every request to `target`, with the fault that `fault(method, path)` picks for it, if any.
// Tests use it to make a service fail after the command's first checks have passed. The faults:
//   true or 'refuse'  answer 403 without forwarding it (a definite refusal)
//   'apply-502'       forward it, then answer 502 (a gateway error after the change was made)
//   'apply-408'       forward it, then answer 408 (a gateway that stopped waiting)
//   'apply-page'      forward it, then answer 403 with an HTML page that is not the service's own refusal
//   'only-502'        answer 502 without forwarding it
//   'drop'            forward it, then close the connection instead of answering (a lost reply)
//   'html'            forward it, then answer 200 with an HTML page instead of the service's reply
//   { redirect: url } answer 307 to the same path at `url` without forwarding it
// `fault` may be async, so a test can change the service just before the request reaches it.
// `replies` holds the text of every reply the service gave.
async function startFaultProxy(target, fault) {
  const replies = [];
  const server = http.createServer(async (req, res) => {
    const kind = await fault(req.method, new URL(req.url, 'http://127.0.0.1').pathname);
    if (kind === true || kind === 'refuse') {
      return json(res, 403, { error: 'forbidden', message: 'Refused by the test proxy.' });
    }
    if (kind === 'only-502') return json(res, 502, { error: 'bad_gateway', message: 'Bad gateway.' });
    if (kind && kind.redirect) {
      res.writeHead(307, { location: kind.redirect + req.url });
      return res.end();
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const headers = { ...req.headers };
    delete headers.host;
    delete headers['content-length'];
    const answer = await fetch(target + req.url, { method: req.method, headers, body: body || undefined });
    const bytes = Buffer.from(await answer.arrayBuffer());
    replies.push(bytes.toString('utf8'));
    if (kind === 'drop') return res.destroy();
    if (kind === 'apply-502') return json(res, 502, { error: 'bad_gateway', message: 'Bad gateway.' });
    if (kind === 'apply-408') return json(res, 408, { error: 'timeout', message: 'Request timeout.' });
    if (kind === 'html' || kind === 'apply-page') {
      res.writeHead(kind === 'html' ? 200 : 403, { 'content-type': 'text/html' });
      return res.end('<!doctype html><title>Not the service</title>');
    }
    res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') || 'application/json' });
    res.end(bytes);
  });
  const port = await listen(server);
  return { url: 'http://127.0.0.1:' + port, replies, stop: () => close(server) };
}

module.exports = { startAgentMail, startFaultProxy };
