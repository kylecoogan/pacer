'use strict';
// The sync server's HTTP API, run locally with made-up tokens.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('../../server/local.cjs');

const admin = 'made-up-admin-token-for-tests';

async function setup(t) {
  const server = await startServer({ adminToken: admin });
  t.after(() => server.close());
  const call = async (method, route, token, body) => {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(server.url + route, {
      method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const addMember = async name => {
    const added = await call('POST', '/v1/members', admin, { name });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    return added.body.token;
  };
  return { server, call, addMember };
}
const snapshot = (data, version = 1) => ({ version, reportedAt: '2026-10-13T20:00:00.000Z', data });

test('a member writes their own snapshot and reads the whole team', async t => {
  const { call, addMember } = await setup(t);
  assert.deepEqual((await call('GET', '/v1/health')).body, { ok: true, service: 'pacer-sync', api: 1 });
  const ada = await addMember('ada');
  const bo = await addMember('bo_2-x');
  assert.equal(typeof ada, 'string');
  assert.notEqual(ada, bo);

  const saved = await call('PUT', '/v1/snapshots/ada', ada, snapshot({ providers: ['Claude'] }));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.name, 'ada');
  assert.ok(Date.parse(saved.body.receivedAt));

  const team = await call('GET', '/v1/snapshots', bo);
  assert.equal(team.status, 200);
  assert.deepEqual(team.body.members.map(m => m.name), ['ada', 'bo_2-x']);
  const [first, second] = team.body.members;
  assert.deepEqual(first.snapshot.data, { providers: ['Claude'] });
  assert.equal(first.snapshot.version, 1);
  assert.equal(first.snapshot.reportedAt, '2026-10-13T20:00:00.000Z');
  assert.equal(second.snapshot, null, 'A member who has not sent yet has no snapshot, not an empty one.');
  assert.ok(Date.parse(team.body.serverTime));

  const one = await call('GET', '/v1/snapshots/ada', bo);
  assert.equal(one.status, 200);
  assert.deepEqual(one.body.snapshot.data, { providers: ['Claude'] });
  assert.equal((await call('GET', '/v1/snapshots/nobody', bo)).status, 404);
});

test('tokens are checked: a member cannot write another member\'s snapshot or manage members', async t => {
  const { call, addMember } = await setup(t);
  const ada = await addMember('ada');
  const bo = await addMember('bo');
  const forged = await call('PUT', '/v1/snapshots/bo', ada, snapshot({ fake: true }));
  assert.equal(forged.status, 403);
  assert.equal(forged.body.error, 'forbidden');
  assert.equal((await call('PUT', '/v1/snapshots/carol', ada, snapshot({}))).status, 403, 'Not even an unregistered name.');
  assert.equal((await call('PUT', '/v1/snapshots/ada', admin, snapshot({}))).status, 403, 'The admin cannot post readings either.');
  assert.equal((await call('GET', '/v1/snapshots/bo', ada)).body.snapshot, null, 'The forged write stored nothing.');

  assert.equal((await call('POST', '/v1/members', ada, { name: 'mallory' })).status, 403);
  assert.equal((await call('GET', '/v1/members', bo)).status, 403);
  for (const token of [undefined, 'made-up-wrong-token', admin + 'x']) {
    assert.equal((await call('GET', '/v1/snapshots', token)).status, 401);
    assert.equal((await call('PUT', '/v1/snapshots/ada', token, snapshot({}))).status, 401);
    assert.equal((await call('POST', '/v1/members', token, { name: 'mallory' })).status, 401);
  }
  const listed = await call('GET', '/v1/members', admin);
  assert.deepEqual(listed.body.members.map(m => [m.name, m.hasToken]), [['ada', true], ['bo', true]]);
  assert.doesNotMatch(JSON.stringify(listed.body), new RegExp(ada + '|' + bo), 'Issued tokens are shown once, never listed.');
  assert.equal((await call('GET', '/v1/snapshots', admin)).status, 200, 'The admin may read the team.');
});

test('snapshots over 64 KB, malformed snapshots and bad member names are refused', async t => {
  const { call, addMember } = await setup(t);
  const ada = await addMember('ada');
  const sized = (bytes, pad = 'x') => {
    const empty = JSON.stringify(snapshot({ pad: '' }));
    return JSON.stringify(snapshot({ pad: pad.repeat((bytes - empty.length) / Buffer.byteLength(pad)) }));
  };
  assert.equal(Buffer.byteLength(sized(65536)), 65536);
  assert.equal((await call('PUT', '/v1/snapshots/ada', ada, sized(65536))).status, 200, '64 KB exactly is allowed.');
  const over = await call('PUT', '/v1/snapshots/ada', ada, sized(65537));
  assert.equal(over.status, 413);
  assert.equal(over.body.error, 'too_large');
  assert.equal((await call('PUT', '/v1/snapshots/ada', ada, sized(80000, 'é'))).status, 413, 'The limit counts bytes.');
  assert.equal((await call('PUT', '/v1/snapshots/ada', ada, sized(2 * 1024 * 1024))).status, 413);
  assert.equal((await call('GET', '/v1/snapshots/ada', ada)).body.snapshot.data.pad.length,
    65536 - JSON.stringify(snapshot({ pad: '' })).length,
    'A refused snapshot leaves the last accepted one in place.');

  for (const body of ['not json', '[]', { version: 1, reportedAt: '2027-10-13T20:00:00Z' },
    { ...snapshot({}), version: undefined }, { ...snapshot({}), version: 0 }, { ...snapshot({}), version: 1.5 },
    { ...snapshot({}), version: '1' }, { ...snapshot({}), reportedAt: 'yesterday' }, { ...snapshot({}), reportedAt: 5 },
    { ...snapshot([]) }, { ...snapshot('text') }]) {
    const refused = await call('PUT', '/v1/snapshots/ada', ada, body);
    assert.equal(refused.status, 400, 'expected a refusal for ' + JSON.stringify(body));
    assert.match(refused.body.error, /^invalid_(json|snapshot)$/);
  }
  const at = reportedAt => ({ ...snapshot({}), reportedAt });
  for (const reportedAt of ['2026', '2026-10-13', '2026-10-13T20:00', '2026-10-13T20:00:00', 'Tue, 13 Oct 2026 20:00:00 GMT']) {
    const refused = await call('PUT', '/v1/snapshots/ada', ada, at(reportedAt));
    assert.equal(refused.status, 400, 'expected a refusal for reportedAt ' + reportedAt);
    assert.equal(refused.body.error, 'invalid_snapshot');
  }
  const ahead = await call('PUT', '/v1/snapshots/ada', ada, at(new Date(Date.now() + 10 * 60000).toISOString()));
  assert.equal(ahead.status, 400);
  assert.equal(ahead.body.error, 'clock_ahead', 'A fast sender clock has its own code, so the sender can keep trying.');
  for (const reportedAt of ['2026-10-13T22:00:00+02:00', '2026-10-13T20:00:00Z', new Date(Date.now() + 60000).toISOString()]) {
    assert.equal((await call('PUT', '/v1/snapshots/ada', ada, at(reportedAt))).status, 200,
      'A full timestamp with a zone, up to 5 minutes ahead of the server, is accepted: ' + reportedAt);
  }
  assert.equal((await call('PUT', '/v1/snapshots/ada', ada, snapshot({ later: true }, 2))).status, 200,
    'A newer schema version is stored for readers to judge.');

  for (const name of ['Ada', 'a.b', 'robin.coordinator', '', 'a b', 'é', 'x'.repeat(65), 7, null]) {
    const refused = await call('POST', '/v1/members', admin, { name });
    assert.equal(refused.status, 400, 'expected a refusal for ' + JSON.stringify(name));
    assert.equal(refused.body.error, 'invalid_name');
  }
  for (const name of ['a', 'x'.repeat(64), 'team_member-9', '0']) assert.equal(typeof await addMember(name), 'string');
  assert.equal((await call('GET', '/v1/snapshots/Ada', ada)).status, 400);
  assert.equal((await call('GET', '/v1/snapshots/a.b', ada)).status, 400);
  assert.equal((await call('GET', '/v1/snapshots/%E0%A4%A', ada)).status, 400, 'A broken escape is a bad name, not a crash.');
});

test('a server in a child process answers commands that the test runs synchronously, then stops by its own id', async t => {
  const { spawnSync } = require('node:child_process');
  const { spawnServer } = require('../../server/local.cjs');
  const server = await spawnServer({ adminToken: admin });
  t.after(() => server.stop());
  assert.ok(server.pid > 0);
  // spawnSync blocks this process, as a test of a real `pacer` command would.
  const script = 'fetch(process.argv[1] + "/v1/members", { method: "POST", headers: { authorization: "Bearer " + process.argv[2] },'
    + ' body: JSON.stringify({ name: "ada" }) }).then(r => r.json().then(b => console.log(r.status, b.name)))';
  const child = spawnSync(process.execPath, ['-e', script, server.url, admin], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.stdout.trim(), '201 ada', child.stderr);
  await server.stop();
  await assert.rejects(fetch(server.url + '/v1/health'), 'The stopped server no longer listens.');

  const refused = spawnSync(process.execPath, [require.resolve('../../server/local.cjs')], {
    encoding: 'utf8', timeout: 10000, env: { ...process.env, PACER_ADMIN_TOKEN: '' },
  });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /PACER_ADMIN_TOKEN/);
});

test('a body sent without a length is refused once it passes 64 KB, without waiting for its end', async t => {
  const http = require('node:http');
  const { server, addMember } = await setup(t);
  const ada = await addMember('ada');
  const answer = await new Promise(resolve => {
    const request = http.request(server.url + '/v1/snapshots/ada', {
      method: 'PUT', headers: { authorization: 'Bearer ' + ada, 'transfer-encoding': 'chunked' },
    }, response => {
      let text = '';
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(text) }));
    });
    request.on('error', () => {});
    // Keep sending and never finish, as a slow or hostile client might.
    const timer = setInterval(() => request.write('x'.repeat(16 * 1024)), 5);
    request.on('close', () => clearInterval(timer));
    const giveUp = setTimeout(() => { resolve({ status: 'no answer within 5 s' }); request.destroy(); }, 5000);
    request.on('close', () => clearTimeout(giveUp));
    t.after(() => { clearInterval(timer); clearTimeout(giveUp); request.destroy(); });
  });
  assert.equal(answer.status, 413);
  assert.equal(answer.body.error, 'too_large');
});

test('concurrent adds and rotations leave exactly one working token, and none after removal', async t => {
  const { call } = await setup(t);
  const adds = await Promise.all([1, 2, 3].map(() => call('POST', '/v1/members', admin, { name: 'ada' })));
  assert.deepEqual(adds.map(a => a.status).sort(), [201, 409, 409], 'Only one add of a name succeeds.');
  const working = async tokens => (await Promise.all(tokens.map(token => call('GET', '/v1/snapshots', token))))
    .filter(r => r.status === 200).length;

  const rotations = await Promise.all([1, 2, 3].map(() => call('POST', '/v1/members/ada/token', admin)));
  assert.deepEqual(rotations.map(r => r.status), [200, 200, 200]);
  const issued = [...adds, ...rotations].map(r => r.body.token).filter(Boolean);
  assert.equal(issued.length, 4);
  assert.equal(await working(issued), 1, 'Only the last issued token works.');

  assert.equal((await call('DELETE', '/v1/members/ada', admin)).status, 200);
  assert.equal(await working(issued), 0, 'No token outlives its member.');
  const again = await call('POST', '/v1/members', admin, { name: 'ada' });
  assert.equal(await working(issued), 0, 'Re-adding a name does not revive its old tokens.');
  assert.equal(await working([again.body.token]), 1);
});

test('a child server that does not start in time is refused and stopped by its own id', async () => {
  const { spawnServer } = require('../../server/local.cjs');
  const started = Date.now();
  const error = await spawnServer({ adminToken: admin, startTimeoutMs: 1 }).then(server => server.stop().then(() => null), e => e);
  assert.ok(error, 'expected a refusal');
  assert.match(error.message, /did not start within/);
  assert.ok(Date.now() - started < 5000);
  assert.ok(error.pid > 0);
  assert.throws(() => process.kill(error.pid, 0), { code: 'ESRCH' }, 'The child is no longer running.');
});

test('the admin adds, rotates, revokes and removes members while the server keeps running', async t => {
  const { call, addMember } = await setup(t);
  const ada = await addMember('ada');
  const bo = await addMember('bo');
  assert.equal((await call('POST', '/v1/members', admin, { name: 'ada' })).status, 409, 'Names are unique.');
  assert.equal((await call('PUT', '/v1/snapshots/bo', bo, snapshot({ week: 40 }))).status, 200);

  const rotated = await call('POST', '/v1/members/ada/token', admin);
  assert.equal(rotated.status, 200);
  assert.equal(rotated.body.name, 'ada');
  assert.notEqual(rotated.body.token, ada);
  assert.equal((await call('GET', '/v1/snapshots', ada)).status, 401, 'The old token stops working at once.');
  assert.equal((await call('PUT', '/v1/snapshots/ada', rotated.body.token, snapshot({ week: 70 }))).status, 200);

  const revoked = await call('DELETE', '/v1/members/ada/token', admin);
  assert.equal(revoked.status, 200);
  assert.equal((await call('GET', '/v1/snapshots', rotated.body.token)).status, 401);
  const team = await call('GET', '/v1/snapshots', bo);
  assert.deepEqual(team.body.members.find(m => m.name === 'ada').snapshot.data, { week: 70 },
    'A revoked member stays on the team with their last snapshot until removed.');
  const listed = await call('GET', '/v1/members', admin);
  assert.deepEqual(listed.body.members.map(m => [m.name, m.hasToken]), [['ada', false], ['bo', true]]);
  const reissued = await call('POST', '/v1/members/ada/token', admin);
  assert.equal((await call('GET', '/v1/snapshots', reissued.body.token)).status, 200, 'Rotating issues a fresh token.');

  assert.equal((await call('DELETE', '/v1/members/bo', admin)).status, 200);
  assert.equal((await call('GET', '/v1/snapshots', bo)).status, 401, 'A removed member\'s token stops working.');
  assert.deepEqual((await call('GET', '/v1/snapshots', reissued.body.token)).body.members.map(m => m.name), ['ada']);
  assert.equal((await call('GET', '/v1/snapshots/bo', reissued.body.token)).status, 404);
  const back = await addMember('bo');
  assert.equal((await call('GET', '/v1/snapshots/bo', back)).body.snapshot, null, 'Removing a member also drops their data.');

  for (const route of ['/v1/members/nobody/token', '/v1/members/nobody']) {
    assert.equal((await call(route.endsWith('token') ? 'POST' : 'DELETE', route, admin)).status, 404);
  }
  assert.equal((await call('POST', '/v1/members/bo/token', back)).status, 403, 'Members cannot rotate tokens.');
  assert.equal((await call('DELETE', '/v1/members/ada', back)).status, 403, 'Members cannot remove anyone.');
});
