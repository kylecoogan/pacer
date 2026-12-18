'use strict';
// The Cloudflare Worker entry, bundled offline with esbuild and run in Node against a stand-in for
// the Durable Object binding. No Cloudflare account or tooling is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const { MemoryStore } = require('../../server/sync-core.cjs');

const serverDir = path.resolve(__dirname, '../../server');
const admin = 'made-up-admin-token-for-tests';

function load(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pacer-sync-worker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outfile = path.join(dir, 'worker.cjs');
  // A neutral bundle fails if the server code imports a Node built-in the Worker runtime lacks.
  esbuild.buildSync({ entryPoints: [path.join(serverDir, 'worker.js')], bundle: true, platform: 'neutral',
    format: 'cjs', outfile, logLevel: 'silent' });
  return require(outfile);
}

function namespace(DurableObject, env) {
  const objects = new Map();
  return {
    idFromName: name => ({ name }),
    get: id => {
      if (!objects.has(id.name)) objects.set(id.name, new DurableObject({ storage: new MemoryStore() }, env));
      return objects.get(id.name);
    },
  };
}

test('the Worker entry bundles without Node built-ins and serves the same API from one shared object', async t => {
  const worker = load(t);
  const config = JSON.parse(fs.readFileSync(path.join(serverDir, 'wrangler.json'), 'utf8'));
  const binding = config.durable_objects.bindings[0];
  assert.equal(typeof worker[binding.class_name], 'function', 'wrangler.json binds a class the Worker exports');
  assert.ok(config.migrations.some(m => (m.new_sqlite_classes || []).includes(binding.class_name)),
    'The free plan needs a SQLite-backed Durable Object.');
  assert.ok(!JSON.stringify(config).includes(admin) && !('vars' in config && 'PACER_ADMIN_TOKEN' in config.vars),
    'The admin token is a deploy secret, never in the config.');

  const env = { PACER_ADMIN_TOKEN: admin };
  env[binding.name] = namespace(worker[binding.class_name], env);
  const call = async (method, route, token, body) => {
    const response = await worker.default.fetch(new Request('https://sync.example.test' + route, {
      method, headers: token ? { authorization: 'Bearer ' + token } : {}, body: body && JSON.stringify(body),
    }), env);
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await call('GET', '/v1/health')).status, 200);
  const added = await call('POST', '/v1/members', admin, { name: 'ada' });
  assert.equal(added.status, 201);
  const token = added.body.token;
  const body = { version: 1, reportedAt: '2026-10-13T20:00:00.000Z', data: { week: 50 } };
  assert.equal((await call('PUT', '/v1/snapshots/ada', token, body)).status, 200);
  assert.deepEqual((await call('GET', '/v1/snapshots', token)).body.members[0].snapshot.data, { week: 50 });
  assert.equal((await call('PUT', '/v1/snapshots/bo', token, body)).status, 403);
  assert.equal((await call('GET', '/v1/members', 'made-up-wrong-token')).status, 401);
});

test('the Worker answers health checks and requests without a token without waking the Durable Object', async t => {
  const worker = load(t);
  let wakes = 0;
  const env = { PACER_ADMIN_TOKEN: admin };
  const objects = namespace(worker.PacerSync, env);
  env.PACER_SYNC = { idFromName: objects.idFromName, get: id => { wakes += 1; return objects.get(id); } };
  const send = (method, route, headers = {}) =>
    worker.default.fetch(new Request('https://sync.example.test' + route, { method, headers }), env);

  const health = await send('GET', '/v1/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, service: 'pacer-sync', api: 1 });
  for (const [method, route, headers] of [['GET', '/v1/snapshots'], ['PUT', '/v1/snapshots/ada'],
    ['POST', '/v1/members'], ['GET', '/v1/snapshots', { authorization: 'Basic abc' }], ['GET', '/anything']]) {
    const refused = await send(method, route, headers);
    assert.equal(refused.status, 401, method + ' ' + route);
    assert.equal((await refused.json()).error, 'unauthorized');
  }
  assert.equal(wakes, 0, 'Unauthenticated traffic must not spend Durable Object requests.');
  assert.equal((await send('GET', '/v1/snapshots', { authorization: 'Bearer made-up-wrong-token' })).status, 401);
  assert.equal(wakes, 1, 'A request with a bearer token goes to the team object, which checks it.');
});
