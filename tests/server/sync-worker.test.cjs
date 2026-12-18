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
  const body = { version: 1, reportedAt: '2027-10-13T20:00:00.000Z', data: { week: 50 } };
  assert.equal((await call('PUT', '/v1/snapshots/ada', token, body)).status, 200);
  assert.deepEqual((await call('GET', '/v1/snapshots', token)).body.members[0].snapshot.data, { week: 50 });
  assert.equal((await call('PUT', '/v1/snapshots/bo', token, body)).status, 403);
  assert.equal((await call('GET', '/v1/members', 'made-up-wrong-token')).status, 401);
});
