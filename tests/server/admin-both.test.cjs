'use strict';
// The admin command (server/admin.cjs) changes a member in Pacer's sync server and agent-mail together.
// Both services run on this computer; see tests/fixtures/admin-services.cjs for how agent-mail runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { spawnServer } = require('../../server/local.cjs');
const { startAgentMail, startFaultProxy } = require('../fixtures/admin-services.cjs');

const ADMIN = path.join(__dirname, '..', '..', 'server', 'admin.cjs');
const PACER_ADMIN = 'made-up-pacer-admin-token-7f3a';
const MAIL_ADMIN = 'made-up-mail-admin-token-91c2';
let pacer, mail, seq = 0;
const outputs = [];
const fresh = () => 'm' + process.pid.toString(36) + '-' + (++seq);

test.before(async () => {
  [pacer, mail] = await Promise.all([spawnServer({ adminToken: PACER_ADMIN }), startAgentMail({ adminToken: MAIL_ADMIN })]);
});
test.after(async () => {
  await Promise.all([pacer && pacer.stop(), mail && mail.stop()]);
});

// Run the command as an admin would, with the admin tokens only in its environment.
function admin(args, { pacerUrl = pacer.url, mailUrl = mail.url, env = {} } = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [ADMIN, ...args], {
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
        PACER_SYNC_URL: pacerUrl, PACER_ADMIN_TOKEN: PACER_ADMIN,
        AGENT_MAIL_URL: mailUrl, AGENT_MAIL_ADMIN_TOKEN: MAIL_ADMIN,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let out = '', err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => {
      outputs.push(out + err);
      resolve({ code, out, err });
    });
  });
}

async function call(base, method, route, token, body) {
  const response = await fetch(base + route, {
    method,
    headers: { authorization: 'Bearer ' + token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

const pacerMembers = async () => (await call(pacer.url, 'GET', '/v1/members', PACER_ADMIN)).data.members.map(m => m.name);
const mailMembers = async () => (await call(mail.url, 'GET', '/v1/admin/members', MAIL_ADMIN)).data.members.map(m => m.name);
const pacerTokenWorks = async token => (await call(pacer.url, 'GET', '/v1/snapshots', token)).status === 200;
const mailTokenWorks = async token => (await call(mail.url, 'GET', '/v1/inbox', token)).status === 200;
const tokenAfter = (text, label) => (new RegExp('^' + label + ' token: (\\S+)$', 'm').exec(text) || [])[1];

async function addBoth(name) {
  const added = await admin(['add', name]);
  assert.equal(added.code, 0, added.out + added.err);
  return { pacer: tokenAfter(added.out, 'Pacer'), mail: tokenAfter(added.out, 'agent-mail') };
}

// An add that may have reached `label` was undone there. It may have been someone else's, so the command must say so.
function assertUndone(err, name, label, cause) {
  assert.match(err, cause);
  assert.match(err, new RegExp(`${name} was taken out of .*${label}.* again\\. If someone else added ${name} to ${label} at the same time, their add was undone too\\.`));
  assert.doesNotMatch(err, /Nothing changed/);
}

test('add registers the name in both services and prints each member token once', async () => {
  const name = fresh();
  const result = await admin(['add', name]);
  assert.equal(result.code, 0, result.out + result.err);
  const tokens = { pacer: tokenAfter(result.out, 'Pacer'), mail: tokenAfter(result.out, 'agent-mail') };
  assert.ok(tokens.pacer && tokens.mail, result.out);
  assert.equal(result.out.split(tokens.pacer).length, 2, 'the Pacer token is printed once');
  assert.equal(result.out.split(tokens.mail).length, 2, 'the agent-mail token is printed once');
  assert.ok((await pacerMembers()).includes(name));
  assert.ok((await mailMembers()).includes(name));
  assert.ok(await pacerTokenWorks(tokens.pacer));
  assert.ok(await mailTokenWorks(tokens.mail));
});

test('a name outside the shared rule is refused before either service is called', async () => {
  const nowhere = 'http://127.0.0.1:9';
  for (const bad of ['has.dot', 'Upper', 'x'.repeat(33), '-lead', 'team', 'agent-mail', 'a b']) {
    const result = await admin(['add', bad], { pacerUrl: nowhere, mailUrl: nowhere });
    assert.equal(result.code, 2, bad + ': ' + result.err);
    assert.match(result.err, /Bad member name/, bad);
  }
  const missing = await admin(['add'], { pacerUrl: nowhere, mailUrl: nowhere });
  assert.equal(missing.code, 2, missing.err);
  assert.ok(!(await pacerMembers()).includes('has.dot'));
});

test('add changes neither service when agent-mail already has the name', async () => {
  const name = fresh();
  assert.equal((await call(mail.url, 'POST', '/v1/admin/members', MAIL_ADMIN, { name })).status, 201);
  const result = await admin(['add', name]);
  assert.equal(result.code, 1, result.err);
  assert.match(result.err, /already a member of agent-mail/);
  assert.ok(!(await pacerMembers()).includes(name), 'Pacer was not changed');
});

test('add changes neither service when agent-mail is stopped', async () => {
  const name = fresh();
  const changes = [];
  const watch = await startFaultProxy(pacer.url, method => { if (method !== 'GET') changes.push(method); return false; });
  try {
    const result = await admin(['add', name], { mailUrl: 'http://127.0.0.1:9', pacerUrl: watch.url });
    assert.equal(result.code, 1, result.err);
    assert.match(result.err, /Could not reach agent-mail/);
  } finally {
    await watch.stop();
  }
  assert.deepEqual(changes, [], 'both services are checked before Pacer is changed');
  assert.ok(!(await pacerMembers()).includes(name), 'Pacer was not changed');
});

test('add takes the member out of Pacer again when agent-mail refuses the add', async () => {
  const name = fresh();
  const proxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route === '/v1/admin/members');
  try {
    const result = await admin(['add', name], { mailUrl: proxy.url });
    assert.equal(result.code, 1, result.err);
    assert.match(result.err, /agent-mail refused.*taken out of Pacer again\. Nothing changed/s);
    assert.doesNotMatch(result.out, /token:/, 'no member token is handed out');
  } finally {
    await proxy.stop();
  }
  assert.ok(!(await pacerMembers()).includes(name), 'rolled back in Pacer');
  assert.ok(!(await mailMembers()).includes(name));
});

test('rotate replaces the member token in both services', async () => {
  const name = fresh();
  const old = await addBoth(name);
  const result = await admin(['rotate', name]);
  assert.equal(result.code, 0, result.err);
  const fresh2 = { pacer: tokenAfter(result.out, 'Pacer'), mail: tokenAfter(result.out, 'agent-mail') };
  assert.ok(fresh2.pacer && fresh2.mail, result.out);
  assert.ok(await pacerTokenWorks(fresh2.pacer));
  assert.ok(await mailTokenWorks(fresh2.mail));
  assert.ok(!(await pacerTokenWorks(old.pacer)), 'old Pacer token refused');
  assert.ok(!(await mailTokenWorks(old.mail)), 'old agent-mail token refused');
});

test('rotate changes nothing when the member is missing from Pacer', async () => {
  const name = fresh();
  const added = await call(mail.url, 'POST', '/v1/admin/members', MAIL_ADMIN, { name });
  const result = await admin(['rotate', name]);
  assert.equal(result.code, 1, result.err);
  assert.match(result.err, /not a member of Pacer/);
  assert.ok(await mailTokenWorks(added.data.token), 'the agent-mail token was not replaced');
});

test('rotate lets a revoked member back in to both services and keeps their Pacer snapshot', async () => {
  const name = fresh();
  const tokens = await addBoth(name);
  const sent = await call(pacer.url, 'PUT', '/v1/snapshots/' + name, tokens.pacer,
    { version: 1, reportedAt: new Date().toISOString(), data: { marker: name } });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  const revoked = await admin(['revoke', name]);
  assert.equal(revoked.code, 0, revoked.err);
  const result = await admin(['rotate', name]);
  assert.equal(result.code, 0, result.err);
  const back = tokenAfter(result.out, 'Pacer');
  assert.ok(await pacerTokenWorks(back));
  assert.ok(await mailTokenWorks(tokenAfter(result.out, 'agent-mail')));
  const kept = await call(pacer.url, 'GET', '/v1/snapshots/' + name, back);
  assert.deepEqual(kept.data.snapshot.data, { marker: name });
});

test('rotate adds a member to agent-mail when only Pacer has them', async () => {
  const name = fresh();
  assert.equal((await call(pacer.url, 'POST', '/v1/members', PACER_ADMIN, { name })).status, 201);
  const result = await admin(['rotate', name]);
  assert.equal(result.code, 0, result.err);
  assert.ok(await pacerTokenWorks(tokenAfter(result.out, 'Pacer')));
  assert.ok(await mailTokenWorks(tokenAfter(result.out, 'agent-mail')));
});

test('add whose agent-mail reply is lost takes the member out of both services again', async () => {
  const name = fresh();
  const proxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route === '/v1/admin/members' && 'drop');
  let result;
  try {
    result = await admin(['add', name], { mailUrl: proxy.url });
  } finally {
    await proxy.stop();
  }
  assert.equal(result.code, 1, result.err);
  assertUndone(result.err, name, 'agent-mail', /No reply from agent-mail/);
  assert.doesNotMatch(result.out, /token:/);
  assert.ok(!(await pacerMembers()).includes(name), 'taken out of Pacer');
  assert.ok(!(await mailMembers()).includes(name), 'taken out of agent-mail, which had added it');
});

test('add whose Pacer reply is not JSON takes the member out of Pacer again, without a stack trace', async () => {
  const name = fresh();
  const proxy = await startFaultProxy(pacer.url, (method, route) => method === 'POST' && route === '/v1/members' && 'html');
  let result;
  try {
    result = await admin(['add', name], { pacerUrl: proxy.url });
  } finally {
    await proxy.stop();
  }
  assert.equal(result.code, 1, result.err);
  assertUndone(result.err, name, 'Pacer', /Pacer answered HTTP 200 without the expected JSON/);
  assert.doesNotMatch(result.err, /TypeError|\n\s+at /);
  assert.ok(!(await pacerMembers()).includes(name));
  assert.ok(!(await mailMembers()).includes(name));
});

test('a service address that answers with a web page is refused cleanly', async () => {
  const page = await startFaultProxy(mail.url, () => 'html');
  let result;
  try {
    result = await admin(['add', fresh()], { mailUrl: page.url });
  } finally {
    await page.stop();
  }
  assert.equal(result.code, 1, result.err);
  assert.match(result.err, /agent-mail answered HTTP 200 without the expected JSON/);
  assert.doesNotMatch(result.err, /TypeError|\n\s+at /);
});

test('rotate whose reply is lost says the token may have changed, and running it again recovers', async () => {
  for (const [service, route] of [['pacer', '/token'], ['mail', '/rotate']]) {
    const name = fresh();
    const old = await addBoth(name);
    const target = service === 'pacer' ? pacer.url : mail.url;
    const proxy = await startFaultProxy(target, (method, path) => method === 'POST' && path.endsWith(route) && 'drop');
    let result;
    try {
      result = await admin(['rotate', name], service === 'pacer' ? { pacerUrl: proxy.url } : { mailUrl: proxy.url });
    } finally {
      await proxy.stop();
    }
    assert.equal(result.code, 3, service + ': ' + result.err);
    assert.match(result.err, /may have/, service);
    assert.doesNotMatch(result.err, /still works/, service + ': no claim the old token works');
    assert.match(result.err, new RegExp('node server/admin\\.cjs rotate ' + name));
    if (service === 'mail') assert.ok(await pacerTokenWorks(tokenAfter(result.out, 'Pacer')), 'the new Pacer token is printed');
    const again = await admin(['rotate', name]);
    assert.equal(again.code, 0, again.err);
    assert.ok(await pacerTokenWorks(tokenAfter(again.out, 'Pacer')));
    assert.ok(await mailTokenWorks(tokenAfter(again.out, 'agent-mail')));
    assert.ok(!(await mailTokenWorks(old.mail)));
  }
});

test('revoke whose agent-mail reply is lost says it may have changed, and running it again finishes', async () => {
  const name = fresh();
  const tokens = await addBoth(name);
  const proxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route.endsWith('/rotate') && 'drop');
  let result;
  try {
    result = await admin(['revoke', name], { mailUrl: proxy.url });
  } finally {
    await proxy.stop();
  }
  assert.equal(result.code, 3, result.err);
  assert.match(result.err, /may have/);
  assert.match(result.err, new RegExp('node server/admin\\.cjs revoke ' + name));
  const again = await admin(['revoke', name]);
  assert.equal(again.code, 0, again.err);
  assert.ok(!(await pacerTokenWorks(tokens.pacer)));
  assert.ok(!(await mailTokenWorks(tokens.mail)));
});

test('remove and revoke accept a Pacer member whose name only Pacer allows', async () => {
  for (const [command, name] of [['remove', '_x' + seq++], ['revoke', 'y'.repeat(40)]]) {
    const added = await call(pacer.url, 'POST', '/v1/members', PACER_ADMIN, { name });
    assert.equal(added.status, 201);
    const result = await admin([command, name]);
    assert.equal(result.code, 0, command + ': ' + result.err);
    assert.ok(!(await pacerTokenWorks(added.data.token)), command);
  }
  const strict = await admin(['add', '_x' + seq++]);
  assert.equal(strict.code, 2, 'add still uses the rule both services accept');
});

test('rotate prints the new Pacer token and says which token works when agent-mail fails part way', async () => {
  const name = fresh();
  const old = await addBoth(name);
  const proxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route.endsWith('/rotate'));
  let result;
  try {
    result = await admin(['rotate', name], { mailUrl: proxy.url });
  } finally {
    await proxy.stop();
  }
  assert.equal(result.code, 3, result.err);
  const newPacer = tokenAfter(result.out, 'Pacer');
  assert.ok(newPacer, 'the new Pacer token is not lost');
  assert.equal(tokenAfter(result.out, 'agent-mail'), undefined);
  assert.match(result.err, /agent-mail token was not changed, so it still works unless it was revoked before/);
  assert.match(result.err, new RegExp('node server/admin\\.cjs rotate ' + name));
  assert.ok(await pacerTokenWorks(newPacer));
  assert.ok(!(await pacerTokenWorks(old.pacer)));
  assert.ok(await mailTokenWorks(old.mail), 'agent-mail still has the old token, as the message says');

  const again = await admin(['rotate', name]);
  assert.equal(again.code, 0, again.err);
  assert.ok(await mailTokenWorks(tokenAfter(again.out, 'agent-mail')));
  assert.ok(!(await mailTokenWorks(old.mail)));
});

test('revoke stops both member tokens, keeps the member in both, and never shows the discarded token', async () => {
  const name = fresh();
  const tokens = await addBoth(name);
  const proxy = await startFaultProxy(mail.url, () => false);
  try {
    // The second run must be as harmless as the first, and must not claim the member was already revoked.
    for (const run of ['first', 'again']) {
      const result = await admin(['revoke', name], { mailUrl: proxy.url });
      assert.equal(result.code, 0, run + ': ' + result.err);
      assert.equal(result.out.trim(), `Revoked ${name} in Pacer and agent-mail.`, run);
      assert.equal(result.err, '', run);
      assert.ok((await pacerMembers()).includes(name), run);
      assert.ok((await mailMembers()).includes(name), run);
      assert.ok(!(await pacerTokenWorks(tokens.pacer)), run);
      assert.ok(!(await mailTokenWorks(tokens.mail)), run);
      const members = (await call(pacer.url, 'GET', '/v1/members', PACER_ADMIN)).data.members;
      assert.equal(members.find(member => member.name === name).hasToken, false, run);
    }
  } finally {
    await proxy.stop();
  }
  const discarded = proxy.replies.map(reply => JSON.parse(reply).token).filter(Boolean);
  assert.equal(discarded.length, 2, 'agent-mail issued a token on each run');
  for (const token of discarded) assert.ok(!outputs.some(output => output.includes(token)), 'a discarded token was printed');
});

test('revoke says when one service does not have the member, and stops the token in the other', async () => {
  const inPacer = fresh(), inMail = fresh();
  const pacerOnly = await call(pacer.url, 'POST', '/v1/members', PACER_ADMIN, { name: inPacer });
  const mailOnly = await call(mail.url, 'POST', '/v1/admin/members', MAIL_ADMIN, { name: inMail });
  const first = await admin(['revoke', inPacer]);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /not a member of agent-mail, so there was no token to stop there/);
  assert.ok(!(await pacerTokenWorks(pacerOnly.data.token)));
  assert.ok(!(await mailMembers()).includes(inPacer));
  const second = await admin(['revoke', inMail]);
  assert.equal(second.code, 0, second.err);
  assert.match(second.out, /not a member of Pacer, so there was no token to stop there/);
  assert.ok(!(await mailTokenWorks(mailOnly.data.token)));
});

test('revoke run again finishes the job when agent-mail failed part way', async () => {
  const name = fresh();
  const tokens = await addBoth(name);
  const proxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route.endsWith('/rotate'));
  let result;
  try {
    result = await admin(['revoke', name], { mailUrl: proxy.url });
    const still = await admin(['revoke', name], { mailUrl: proxy.url });
    assert.equal(still.code, 3, 'a second failure still leaves the services different: ' + still.err);
    assert.match(still.err, /has no Pacer token.*agent-mail token was not changed/s);
  } finally {
    await proxy.stop();
  }
  assert.equal(result.code, 3, result.err);
  assert.match(result.err, /Pacer token no longer works.*agent-mail token was not changed/s);
  assert.ok(!(await pacerTokenWorks(tokens.pacer)));
  assert.ok(await mailTokenWorks(tokens.mail), 'as the message says');
  const again = await admin(['revoke', name]);
  assert.equal(again.code, 0, again.err);
  assert.ok(!(await mailTokenWorks(tokens.mail)));
});

test('revoke and remove refuse a name neither service knows', async () => {
  for (const command of ['revoke', 'remove']) {
    const result = await admin([command, fresh()]);
    assert.equal(result.code, 1, command + ': ' + result.err);
    assert.match(result.err, /not a member of Pacer or agent-mail/);
  }
});

test('remove takes the member out of both services, and run again finishes a partial remove', async () => {
  const name = fresh();
  const tokens = await addBoth(name);
  const proxy = await startFaultProxy(mail.url, method => method === 'DELETE');
  let partial;
  try {
    partial = await admin(['remove', name], { mailUrl: proxy.url });
  } finally {
    await proxy.stop();
  }
  assert.equal(partial.code, 3, partial.err);
  assert.match(partial.err, new RegExp('still a member of agent-mail.*remove ' + name, 's'));
  assert.ok(await mailTokenWorks(tokens.mail));
  const result = await admin(['remove', name]);
  assert.equal(result.code, 0, result.err);
  assert.ok(!(await pacerMembers()).includes(name));
  assert.ok(!(await mailMembers()).includes(name));
  assert.ok(!(await pacerTokenWorks(tokens.pacer)));
  assert.ok(!(await mailTokenWorks(tokens.mail)));
});

test('admin tokens come only from the environment, never from the command line', async () => {
  const name = fresh();
  for (const option of ['--admin-token=made-up-x', '--pacer-admin-token', '--token']) {
    const result = await admin(['add', name, option]);
    assert.equal(result.code, 2, option + ': ' + result.err);
    assert.match(result.err, /never from the command line/);
  }
  const unset = await admin(['add', name], { env: { PACER_ADMIN_TOKEN: '' } });
  assert.equal(unset.code, 2, unset.err);
  assert.match(unset.err, /Set PACER_ADMIN_TOKEN/);
  const wrong = await admin(['add', name], { env: { AGENT_MAIL_ADMIN_TOKEN: 'made-up-wrong-admin-token' } });
  assert.equal(wrong.code, 1, wrong.err);
  assert.match(wrong.err, /agent-mail refused: HTTP 401/);
  assert.ok(!(await pacerMembers()).includes(name), 'nothing changed');
});

test('add says the services differ when the rollback in Pacer fails too', async () => {
  const name = fresh();
  const mailProxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route === '/v1/admin/members');
  const pacerProxy = await startFaultProxy(pacer.url, method => method === 'DELETE');
  try {
    const result = await admin(['add', name], { mailUrl: mailProxy.url, pacerUrl: pacerProxy.url });
    assert.equal(result.code, 3, result.err);
    assert.match(result.err, new RegExp(name + ' may still be a member of Pacer\\. To take them out, run: node server/admin\\.cjs remove ' + name));
  } finally {
    await Promise.all([mailProxy.stop(), pacerProxy.stop()]);
  }
});

// The change each command makes in each service.
const CHANGES = {
  add: { pacer: ['POST', /\/members$/], mail: ['POST', /\/members$/] },
  rotate: { pacer: ['POST', /\/token$/], mail: ['POST', /\/rotate$/] },
  revoke: { pacer: ['DELETE', /\/token$/], mail: ['POST', /\/rotate$/] },
  remove: { pacer: ['DELETE', /\/members\/[^/]+$/], mail: ['DELETE', /\/members\/[^/]+$/] },
};

// Run the command with `kind` going wrong on the change it makes in `service` ('pacer' or 'mail').
async function adminWithFault(command, name, service, kind) {
  const [method, route] = CHANGES[command][service];
  const proxy = await startFaultProxy((service === 'pacer' ? pacer : mail).url,
    (m, path) => m === method && route.test(path) && (typeof kind === 'function' ? kind() : kind));
  try {
    return await admin([command, name], service === 'pacer' ? { pacerUrl: proxy.url } : { mailUrl: proxy.url });
  } finally {
    await proxy.stop();
  }
}

test('a server error after the change was made is treated as a change that may have been made', async () => {
  for (const service of ['pacer', 'mail']) {
    const added = fresh();
    const add = await adminWithFault('add', added, service, 'apply-502');
    assert.equal(add.code, 1, service + ' add: ' + add.err);
    assertUndone(add.err, added, service === 'pacer' ? 'Pacer' : 'agent-mail', /HTTP 502.*may have made the change/s);
    assert.ok(!(await pacerMembers()).includes(added), service + ': add undone in Pacer');
    assert.ok(!(await mailMembers()).includes(added), service + ': add undone in agent-mail');

    for (const command of ['rotate', 'revoke', 'remove']) {
      const name = fresh(), at = service + ' ' + command + ': ';
      const old = await addBoth(name);
      const result = await adminWithFault(command, name, service, 'apply-502');
      assert.equal(result.code, 3, at + result.err);
      assert.match(result.err, /HTTP 502.*may have made the change/s, at);
      assert.doesNotMatch(result.err, /Nothing changed|still works|is still a member/, at);
      assert.match(result.err, new RegExp('node server/admin\\.cjs ' + command + ' ' + name), at);
      assert.ok(!(await (service === 'pacer' ? pacerTokenWorks : mailTokenWorks)(old[service])), at + 'the change was made');
      const again = await admin([command, name]);
      const gone = command === 'remove' && service === 'mail'; // Nothing is left to remove.
      assert.equal(again.code, gone ? 1 : 0, at + again.err);
      assert.ok(!(await pacerTokenWorks(old.pacer)), at);
      assert.ok(!(await mailTokenWorks(old.mail)), at);
    }
  }
});

test('an unsure add that is undone over another admin’s add of the same name says so, even when the rollback is partial', async () => {
  for (const service of ['pacer', 'mail']) {
    const name = fresh();
    // Another admin adds the name just before this command's add is lost on the way.
    const other = async () => {
      const added = service === 'pacer' ? await call(pacer.url, 'POST', '/v1/members', PACER_ADMIN, { name })
        : await call(mail.url, 'POST', '/v1/admin/members', MAIL_ADMIN, { name });
      assert.equal(added.status, 201);
      return 'only-502';
    };
    const result = await adminWithFault('add', name, service, other);
    assert.equal(result.code, 1, result.err);
    assertUndone(result.err, name, service === 'pacer' ? 'Pacer' : 'agent-mail', /HTTP 502/);
    assert.ok(!(await (service === 'pacer' ? pacerMembers : mailMembers)()).includes(name), 'their add is gone');
  }
  const name = fresh();
  const mailProxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route === '/v1/admin/members' && 'apply-502');
  const pacerProxy = await startFaultProxy(pacer.url, method => method === 'DELETE');
  try {
    const result = await admin(['add', name], { mailUrl: mailProxy.url, pacerUrl: pacerProxy.url });
    assert.equal(result.code, 3, result.err);
    assert.match(result.err, /may still be a member of Pacer/);
    assert.match(result.err, /If someone else added .* to agent-mail at the same time, their add was undone too/);
  } finally {
    await Promise.all([mailProxy.stop(), pacerProxy.stop()]);
  }
});

test('a server error on the rollback of add says the member may still be there', async () => {
  const name = fresh();
  const mailProxy = await startFaultProxy(mail.url, (method, route) => method === 'POST' && route === '/v1/admin/members');
  const pacerProxy = await startFaultProxy(pacer.url, method => method === 'DELETE' && 'apply-502');
  try {
    const result = await admin(['add', name], { mailUrl: mailProxy.url, pacerUrl: pacerProxy.url });
    assert.equal(result.code, 3, result.err);
    assert.match(result.err, /may still be a member of Pacer/);
    assert.doesNotMatch(result.err, /Nothing changed/);
  } finally {
    await Promise.all([mailProxy.stop(), pacerProxy.stop()]);
  }
});

test('an address that would send an admin token in the clear is refused before anything is sent', async () => {
  const requests = [];
  const watch = await startFaultProxy(pacer.url, method => { requests.push(method); return false; });
  try {
    for (const [key, env] of [
      ['PACER_SYNC_URL', { PACER_SYNC_URL: 'http://pacer.invalid', AGENT_MAIL_URL: watch.url }],
      ['AGENT_MAIL_URL', { PACER_SYNC_URL: watch.url, AGENT_MAIL_URL: 'http://mail.invalid' }],
      ['AGENT_MAIL_URL', { PACER_SYNC_URL: watch.url, AGENT_MAIL_URL: 'http://127.0.0.1.mail.invalid' }],
      ['AGENT_MAIL_URL', { PACER_SYNC_URL: watch.url, AGENT_MAIL_URL: 'https://made-up:secret@mail.invalid' }],
      ['PACER_SYNC_URL', { PACER_SYNC_URL: 'not a url', AGENT_MAIL_URL: watch.url }],
    ]) {
      // No admin token is set, so a complaint about the token would mean the address was checked second.
      const result = await admin(['add', fresh()], { env: { ...env, PACER_ADMIN_TOKEN: '', AGENT_MAIL_ADMIN_TOKEN: '' } });
      assert.equal(result.code, 2, JSON.stringify(env) + result.err);
      assert.match(result.err, new RegExp('^' + key + ': '));
      assert.doesNotMatch(result.err, /secret/);
    }
    const result = await admin(['add', fresh()], { pacerUrl: watch.url, mailUrl: 'http://mail.invalid' });
    assert.equal(result.code, 2, result.err);
  } finally {
    await watch.stop();
  }
  assert.deepEqual(requests, []);
});

test('a redirect is not followed, for a read or a change', async () => {
  const reached = [];
  const elsewhere = http.createServer((req, res) => { reached.push(req.method + ' ' + req.url); res.end('{"members":[]}'); });
  await new Promise(resolve => elsewhere.listen(0, '127.0.0.1', resolve));
  const redirect = 'http://127.0.0.1:' + elsewhere.address().port;
  const name = fresh();
  await addBoth(name);
  const readProxy = await startFaultProxy(pacer.url, () => ({ redirect }));
  const changeProxy = await startFaultProxy(mail.url, method => method === 'POST' && { redirect });
  let read, change;
  try {
    read = await admin(['rotate', name], { pacerUrl: readProxy.url });
    change = await admin(['rotate', name], { mailUrl: changeProxy.url });
  } finally {
    await Promise.all([readProxy.stop(), changeProxy.stop()]);
    elsewhere.closeAllConnections();
    await new Promise(resolve => elsewhere.close(resolve));
  }
  assert.deepEqual(reached, []);
  assert.equal(read.code, 1, read.err);
  assert.match(read.err, /Pacer answered with a redirect \(HTTP 307\).*PACER_SYNC_URL/);
  assert.equal(change.code, 3, change.err);
  assert.match(change.err, /agent-mail answered with a redirect \(HTTP 307\).*may have made the change/);
});

test('rotate leaves a Pacer-only member alone when agent-mail cannot take their name', async () => {
  for (const name of ['z'.repeat(40), '_r' + seq++, 'team']) {
    const added = await call(pacer.url, 'POST', '/v1/members', PACER_ADMIN, { name });
    assert.equal(added.status, 201);
    const result = await admin(['rotate', name]);
    assert.equal(result.code, 1, name + ': ' + result.err);
    assert.match(result.err, /agent-mail does not accept.*Nothing changed/s, name);
    assert.doesNotMatch(result.err, /admin\.cjs rotate/, name);
    assert.equal(result.out, '', name);
    assert.ok(await pacerTokenWorks(added.data.token), name + ': the old Pacer token still works');
  }
});

// Run the command as if at a terminal, and type each answer when its prompt appears.
function adminTyping(args, answers) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--import', 'data:text/javascript,process.stdin.isTTY=true', ADMIN, ...args], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PACER_SYNC_URL: pacer.url, AGENT_MAIL_URL: mail.url },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    const waiting = Object.entries(answers);
    let out = '', err = '', silent = false, timer;
    // An open pipe, unlike a terminal, keeps the command alive, so close it once the command has answered.
    // `silent` means it said nothing after the last key, until its input closed.
    const answered = () => { if (!waiting.length && timer) { clearTimeout(timer); child.stdin.end(); } };
    child.stdin.on('error', () => {}); // The command may exit first.
    child.stdout.on('data', chunk => { out += chunk; answered(); });
    child.stderr.on('data', chunk => {
      err += chunk;
      if (/Nothing changed|Could not/.test(err)) answered();
      if (waiting.length && err.includes(waiting[0][0] + ': ')) {
        child.stdin.write(waiting.shift()[1]);
        if (!waiting.length) timer = setTimeout(() => { silent = true; child.stdin.end(); }, 5000);
      }
    });
    child.on('exit', code => {
      clearTimeout(timer);
      outputs.push(out + err);
      resolve({ code, out, err, silent });
    });
  });
}

test('admin tokens can be typed at the prompt and are not shown', async () => {
  const name = fresh();
  const result = await adminTyping(['add', name], { PACER_ADMIN_TOKEN: PACER_ADMIN + '\r', AGENT_MAIL_ADMIN_TOKEN: MAIL_ADMIN + '\r' });
  assert.equal(result.code, 0, result.err);
  assert.ok(await pacerTokenWorks(tokenAfter(result.out, 'Pacer')));
});

test('Ctrl+C or Ctrl+D at a prompt stops with exit 2 and changes nothing', async () => {
  for (const key of ['\x03', '\x04']) {
    const name = fresh();
    const first = await adminTyping(['add', name], { PACER_ADMIN_TOKEN: key });
    assert.equal(first.code, 2, JSON.stringify(key) + first.err);
    assert.equal(first.silent, false);
    assert.match(first.err, /No PACER_ADMIN_TOKEN given\. Nothing changed/);
    const second = await adminTyping(['add', name], { PACER_ADMIN_TOKEN: PACER_ADMIN + '\r', AGENT_MAIL_ADMIN_TOKEN: key });
    assert.equal(second.code, 2, JSON.stringify(key) + second.err);
    assert.equal(second.silent, false);
    assert.match(second.err, /No AGENT_MAIL_ADMIN_TOKEN given\. Nothing changed/);
    assert.ok(!(await pacerMembers()).includes(name));
  }
});

test('a partial remove that fails again says the member is still in agent-mail', async () => {
  const name = fresh();
  await addBoth(name);
  for (const run of ['first', 'again']) {
    const result = await adminWithFault('remove', name, 'mail', 'refuse');
    assert.equal(result.code, 3, run + ': ' + result.err);
    assert.match(result.err, new RegExp(name + ' is still a member of agent-mail.*remove ' + name, 's'), run);
    assert.doesNotMatch(result.err, /Nothing changed/, run);
  }
  const done = await admin(['remove', name]);
  assert.equal(done.code, 0, done.err);
  assert.ok(!(await mailMembers()).includes(name));
});

test('add on a member of one service suggests the repair that loses least', async () => {
  const inPacer = fresh(), inMail = fresh();
  await call(pacer.url, 'POST', '/v1/members', PACER_ADMIN, { name: inPacer });
  await call(mail.url, 'POST', '/v1/admin/members', MAIL_ADMIN, { name: inMail });
  const pacerOnly = await admin(['add', inPacer]);
  assert.equal(pacerOnly.code, 1, pacerOnly.err);
  assert.match(pacerOnly.err, new RegExp('node server/admin\\.cjs rotate ' + inPacer));
  assert.doesNotMatch(pacerOnly.err, /admin\.cjs remove/);
  const mailOnly = await admin(['add', inMail]);
  assert.equal(mailOnly.code, 1, mailOnly.err);
  assert.match(mailOnly.err, new RegExp('node server/admin\\.cjs remove ' + inMail));
  const rotated = await admin(['rotate', inMail]);
  assert.equal(rotated.code, 1, rotated.err);
  for (const { err } of [mailOnly, rotated]) {
    assert.match(err, /then add .*agent-mail sets their old mail and offers aside, so the re-added member starts with none/);
  }
});

test('every suggestion of remove says it deletes the Pacer snapshot', () => {
  const suggested = outputs.filter(output => /server\/admin\.cjs remove/.test(output));
  assert.ok(suggested.length > 3, 'some command above suggested remove');
  for (const output of suggested) assert.match(output, /remove \S+ \(this also deletes their Pacer snapshot, if any\)/);
});

test('the help says remove deletes the Pacer snapshot', async () => {
  const result = await admin(['--help']);
  assert.equal(result.code, 0);
  assert.match(result.out, /remove <name>[^\n]*\n[^\n]*Pacer snapshot/);
  assert.match(result.out.replace(/\s+/g, ' '), /agent-mail sets their old mail and offers aside, so a member added again starts with none/);
});

test('an error that is not the service itself refusing is treated as a change that may have been made', async () => {
  for (const kind of ['apply-408', 'apply-page']) {
    const name = fresh();
    const old = await addBoth(name);
    const result = await adminWithFault('rotate', name, 'mail', kind);
    assert.equal(result.code, 3, kind + ': ' + result.err);
    assert.match(result.err, /may have made the change/, kind);
    assert.doesNotMatch(result.err, /still works/, kind);
    assert.ok(!(await mailTokenWorks(old.mail)), kind + ': the change was made');
  }
});

test('a member who leaves agent-mail while the command runs is not said to be there still', async () => {
  for (const command of ['rotate', 'revoke', 'remove']) {
    const name = fresh();
    await addBoth(name);
    const leave = async () => { await call(mail.url, 'DELETE', '/v1/admin/members/' + name, MAIL_ADMIN); return false; };
    const result = await adminWithFault(command, name, 'mail', leave);
    assert.equal(result.code, command === 'remove' ? 0 : 3, command + ': ' + result.err);
    assert.doesNotMatch(result.err, /still works|still a member/, command);
    if (command !== 'remove') assert.match(result.err, new RegExp(name + ' is no longer a member of agent-mail'), command);
    const again = await admin([command, name]);
    assert.equal(again.code, command === 'remove' ? 1 : 0, command + ': ' + again.err);
  }
});

test('rotate says so when someone else adds the member to agent-mail while it runs', async () => {
  const name = fresh();
  await call(pacer.url, 'POST', '/v1/members', PACER_ADMIN, { name });
  const proxy = await startFaultProxy(mail.url, async (method, route) => {
    if (method === 'POST' && route === '/v1/admin/members') await call(mail.url, 'POST', route, MAIL_ADMIN, { name });
    return false;
  });
  let raced;
  try {
    raced = await admin(['rotate', name], { mailUrl: proxy.url });
  } finally {
    await proxy.stop();
  }
  assert.equal(raced.code, 3, raced.err);
  assert.match(raced.err, new RegExp(name + ' is already a member of agent-mail now'));
  assert.doesNotMatch(raced.err, /still not a member/);
});

test('add does not claim nothing changed when a lost add could still arrive', async () => {
  for (const service of ['pacer', 'mail']) {
    const name = fresh();
    const result = await adminWithFault('add', name, service, 'only-502');
    assert.equal(result.code, 3, service + ': ' + result.err);
    assert.doesNotMatch(result.err, /Nothing changed/, service);
    assert.match(result.err, new RegExp('could still arrive.*node server/admin\\.cjs add ' + name, 's'), service);
    assert.ok(!(await pacerMembers()).includes(name), service);
    const again = await admin(['add', name]);
    assert.equal(again.code, 0, service + ': ' + again.err);
  }
});

test('a Pacer change that may have been made also says agent-mail was not touched', async () => {
  for (const command of ['rotate', 'revoke', 'remove']) {
    const name = fresh();
    const old = await addBoth(name);
    const result = await adminWithFault(command, name, 'pacer', 'drop');
    assert.equal(result.code, 3, command + ': ' + result.err);
    assert.match(result.err, /Nothing was changed in agent-mail/, command);
    assert.ok(await mailTokenWorks(old.mail), command);
  }
});

// Last, so it sees what every command above printed.
test('no command printed an admin token', () => {
  assert.ok(outputs.length > 20, 'the commands above ran');
  for (const output of outputs) {
    assert.ok(!output.includes(PACER_ADMIN) && !output.includes(MAIL_ADMIN), output);
    assert.ok(!output.includes('made-up-wrong-admin-token'), output);
  }
});
