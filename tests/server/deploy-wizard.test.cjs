'use strict';
// The deploy wizard (server/deploy-wizard.sh), run in a real bash from a copy of the repo whose path has spaces.
// Stand-ins for npx and node come first on PATH, so nothing is installed, signed in to or deployed, and every
// command line is recorded. The "deployed" Worker is the real sync server on this computer. Home folders are
// temporary and tokens are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { startServer } = require('../../server/local.cjs');
const { startAgentMail } = require('../fixtures/admin-services.cjs');

const root = path.resolve(__dirname, '../..');
const windows = process.platform === 'win32';
const gitFolders = [process.env.ProgramFiles, process.env.ProgramW6432, process.env['ProgramFiles(x86)'],
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
const bash = windows ? gitFolders.map(dir => path.join(dir, 'Git', 'bin', 'bash.exe')).find(file => fs.existsSync(file)) : 'bash';
const missingBash = 'Git for Windows bash.exe was not found in the standard install folders.';
// On CI a missing bash fails these tests, so a passing run always covered them. Each wizard run starts dozens of
// programs, which is slow on a busy Windows computer, so the timeout only guards against a hang.
const options = { skip: bash || process.env.CI ? false : missingBash, timeout: 600000 };

const WORKER = 'https://pacer-sync.made-up.workers.dev';
const MAIL_ADMIN = 'made-up-mail-admin-token-5d21';

// Wrangler, as far as the wizard uses it. Files in $STANDIN choose what fails and record what happened.
const NPX = `#!/bin/sh
printf 'npx %s\\n' "$*" >> "$STANDIN/commands"
[ "$1" = --yes ] && [ "$2" = wrangler@4.175.0 ] || { echo "unexpected npx $*" >&2; exit 9; }
shift 2
case "$*" in
  --version) echo 4.175.0 ;;
  whoami)
    if [ -e "$STANDIN/signed-in" ]; then echo "You are logged in with an OAuth Token, associated with the email owner@example.test."
    else echo "You are not authenticated. Please run wrangler login."; fi ;;
  login) [ ! -e "$STANDIN/fail-login" ] || exit 1; : > "$STANDIN/signed-in" ;;
  "deploy --config server/wrangler.json")
    [ -f server/wrangler.json ] || { echo "no config here" >&2; exit 9; }
    [ ! -e "$STANDIN/fail-deploy" ] || { echo "made-up deploy error" >&2; exit 1; }
    : > "$STANDIN/deployed"
    [ -e "$STANDIN/no-address" ] || echo "  ${WORKER}" ;;
  "secret put PACER_ADMIN_TOKEN --config server/wrangler.json")
    cat > "$STANDIN/received"
    [ ! -e "$STANDIN/fail-secret" ] || { echo "made-up secret error" >&2; exit 1; }
    mv "$STANDIN/received" "$STANDIN/secret" ;;
  *) echo "unexpected wrangler $*" >&2; exit 9 ;;
esac
`;
// The real Node, with its command line recorded.
const NODE = `#!/bin/sh
printf 'node %s\\n' "$*" >> "$STANDIN/commands"
exec "$REAL_NODE" "$@"
`;

const listing = dir => fs.readdirSync(dir, { recursive: true }).map(String).sort();

async function setup(t) {
  assert.ok(bash, missingBash + ' Install Git for Windows on this CI machine.');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Pacer wizard '));
  const repo = path.join(home, 'Pacer clone'), standin = path.join(home, 'standin'), bin = path.join(home, 'bin');
  for (const dir of [repo, standin, bin]) fs.mkdirSync(dir);
  fs.cpSync(path.join(root, 'server'), path.join(repo, 'server'), { recursive: true });
  fs.cpSync(path.join(root, 'src', 'team'), path.join(repo, 'src', 'team'), { recursive: true });
  fs.writeFileSync(path.join(bin, 'npx'), NPX, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'node'), NODE, { mode: 0o755 });
  const before = listing(repo);

  // The Worker: a page that is not Pacer until the deploy, and then the real sync server, which refuses every
  // admin token until the stand-in has received one. `skips` answers that many requests as if not yet applied.
  const worker = { skips: { health: 0, admin: 0 }, page: false };
  const servers = new Map();
  const serverFor = async adminToken => {
    if (!servers.has(adminToken)) servers.set(adminToken, await startServer({ adminToken }));
    return servers.get(adminToken);
  };
  const front = http.createServer(async (req, res) => {
    const kind = req.url === '/v1/health' ? 'health' : 'admin';
    const late = worker.skips[kind] > 0 && worker.skips[kind]--;
    if (worker.page || !fs.existsSync(path.join(standin, 'deployed')) || (late && kind === 'health')) {
      res.writeHead(404, { 'content-type': 'text/html' });
      return res.end('<h1>There is nothing here yet</h1>');
    }
    const secret = path.join(standin, 'secret');
    const server = await serverFor(fs.existsSync(secret) && !late ? fs.readFileSync(secret, 'utf8') : '');
    let body = '';
    for await (const chunk of req) body += chunk;
    const answer = await fetch(server.url + req.url, {
      method: req.method, body: body || undefined, headers: { authorization: req.headers.authorization || '', 'content-type': 'application/json' },
    });
    res.writeHead(answer.status, { 'content-type': 'application/json' });
    res.end(await answer.text());
  });
  await new Promise(resolve => front.listen(0, '127.0.0.1', resolve));
  worker.url = 'http://127.0.0.1:' + front.address().port;
  t.after(async () => {
    front.closeAllConnections();
    await new Promise(resolve => front.close(resolve));
    for (const server of servers.values()) await server.close();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  const inherited = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(PATH|HOME|USERPROFILE|PACER_.*|AGENT_MAIL_.*|CLOUDFLARE_.*)$/i.test(key)));
  const env = {
    ...inherited, HOME: home, USERPROFILE: home, STANDIN: standin, REAL_NODE: process.execPath,
    PATH: bin + path.delimiter + process.env.PATH, NO_PROXY: '127.0.0.1,localhost',
  };
  const inBash = (args, { input = '', more = {} } = {}) => new Promise((resolve, reject) => {
    // Started from another folder than the repo.
    const child = spawn(bash, args, { cwd: home, env: { ...env, ...more }, windowsHide: true });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { out += text; });
    child.on('error', reject);
    child.stdin.on('error', () => { /* the wizard stopped before it read every answer */ });
    child.on('close', code => resolve({ code, out }));
    child.stdin.end(input);
  });
  const file = name => path.join(standin, name);
  const read = (...parts) => { try { return fs.readFileSync(path.join(...parts), 'utf8'); } catch { return ''; } };
  const adminFile = path.join(home, '.config', 'pacer', 'admin.env');
  return {
    home, repo, worker, inBash, adminFile,
    set: (...names) => names.forEach(name => fs.writeFileSync(file(name), '')),
    unset: (...names) => names.forEach(name => fs.rmSync(file(name))),
    has: name => fs.existsSync(file(name)),
    secret: () => read(standin, 'secret'),
    savedToken: () => (/^PACER_ADMIN_TOKEN='(.*)'$/m.exec(read(adminFile)) || [])[1],
    commands: () => read(standin, 'commands'),
    newFiles: () => listing(repo).filter(name => !before.includes(name)),
    repoText: () => listing(repo).map(name => path.join(repo, name)).filter(name => fs.statSync(name).isFile())
      .map(name => fs.readFileSync(name, 'utf8')).join('\n'),
    // agent-mail as its own wizard leaves it on this computer.
    useMail(mail, token = MAIL_ADMIN) {
      const dir = path.join(home, '.config', 'agent-mail');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'admin.env'), `AGENT_MAIL_ADMIN_TOKEN='${token}'\nAGENT_MAIL_URL='${mail.url}'\n`);
    },
    wizard: (answers, more = {}) => inBash([path.join(repo, 'server', 'deploy-wizard.sh')], {
      input: answers.map(line => line + '\n').join(''),
      more: { PACER_WIZARD_LOCAL_URL: worker.url, PACER_WIZARD_WAIT_SECONDS: '0', ...more },
    }),
  };
}

// The answers up to the last stage. Enter starts, and ends each stage.
const signedIn = ['', '', '', 'y', '', '', ''];
const signingIn = ['', '', '', '', 'y', '', '', ''];
const pacerToken = out => {
  const found = [...out.matchAll(/Pacer token: (pacer_\S+)$/gm)].map(match => match[1]);
  assert.equal(found.length, 1, 'one Pacer token is shown once:\n' + out);
  assert.equal(out.split(found[0]).length, 2, 'the Pacer token appears once');
  return found[0];
};
const status = async (url, route, token) => (await fetch(url + route, { headers: { authorization: 'Bearer ' + token } })).status;
const pacerWorks = async (w, token) => await status(w.worker.url, '/v1/snapshots', token) === 200;
const pacerMembers = async w => (await (await fetch(w.worker.url + '/v1/members', {
  headers: { authorization: 'Bearer ' + w.secret() } })).json()).members.map(member => member.name);

async function startMail(t) {
  const mail = await startAgentMail({ adminToken: MAIL_ADMIN });
  t.after(() => mail.stop());
  const admin = (method, route, body) => fetch(mail.url + '/v1/admin/members' + route, {
    method, headers: { authorization: 'Bearer ' + MAIL_ADMIN, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  }).then(response => response.json());
  return {
    url: mail.url,
    add: async name => (await admin('POST', '', { name })).token,
    members: async () => (await admin('GET', '')).members.map(member => member.name),
    works: async token => await status(mail.url, '/v1/inbox', token) === 200,
  };
}

// What must hold after any run: the admin tokens are in no output, command line or repo file.
function assertPrivate(w, ...outputs) {
  const admin = w.savedToken();
  for (const token of [admin, MAIL_ADMIN].filter(Boolean)) {
    for (const out of outputs) assert.ok(!out.includes(token), 'an admin token was printed');
    assert.ok(!w.commands().includes(token), 'an admin token was on a command line');
    assert.ok(!w.repoText().includes(token), 'an admin token was written in the repo');
  }
  assert.deepEqual(w.newFiles(), [], 'nothing was written in the repo');
}

test('first run: signs in, deploys, sets a random admin token, checks the server and adds the member (agent-mail not set up)', options, async t => {
  const w = await setup(t);
  // A new Worker, and then its new token, take a moment to apply.
  w.worker.skips = { health: 1, admin: 1 };
  const r = await w.wizard([...signingIn, 'kyle', ''], { PACER_WIZARD_WAIT_SECONDS: '9' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Press Enter to open the sign-in page/);
  assert.match(w.commands(), /^npx --yes wrangler@4\.175\.0 login$/m);
  assert.match(r.out, /Wrangler reported: https:\/\/pacer-sync\.made-up\.workers\.dev/);
  assert.match(r.out, /The Pacer sync server answered at .* \(API version 1\)/);
  assert.match(w.secret(), /^[0-9a-f]{64}$/);
  assert.equal(fs.readFileSync(w.adminFile, 'utf8'), `PACER_SYNC_URL='${WORKER}'\nPACER_ADMIN_TOKEN='${w.secret()}'\n`);
  if (!windows) assert.equal(fs.statSync(w.adminFile).mode & 0o777, 0o600);
  assert.ok(await pacerWorks(w, pacerToken(r.out)));
  // What to enter, by the names on Pacer's own Team settings page.
  const page = fs.readFileSync(path.join(root, 'src/ui/settings/team-settings.jsx'), 'utf8');
  const settings = fs.readFileSync(path.join(root, 'src/ui/settings/settings.jsx'), 'utf8');
  for (const label of ['Share usage with my team', 'Server address', 'Member name', 'Member token']) {
    assert.ok(page.includes(label), 'Pacer has no ' + label);
    assert.ok(r.out.includes(label), 'the wizard does not name ' + label);
  }
  assert.ok(settings.includes('Save changes') && r.out.includes('Save changes'));
  assert.match(r.out, /Server address: +https:\/\/pacer-sync\.made-up\.workers\.dev/);
  assert.match(r.out, /Member name: +kyle/);
  assert.match(r.out, /Setup complete[^]*still to do by hand[^]*add kyle to agent-mail/);
  assertPrivate(w, r.out);
});

test('a rerun keeps the admin token, and replaces the Pacer token only when asked', options, async t => {
  const w = await setup(t), mail = await startMail(t);
  w.set('signed-in');
  w.useMail(mail);
  const mailToken = await mail.add('kyle');
  const first = await w.wizard([...signedIn, 'kyle', '']);
  assert.equal(first.code, 0, first.out);
  const firstToken = pacerToken(first.out), admin = w.secret();

  const kept = await w.wizard([...signedIn, 'kyle', 'n', '']);
  assert.equal(kept.code, 0, kept.out);
  assert.match(kept.out, /Using the admin token already saved/);
  assert.match(kept.out, /kyle is already a member of Pacer/);
  assert.doesNotMatch(kept.out, /Pacer token: /);
  assert.match(kept.out, /still to do by hand[^]*no new Pacer token was issued/);
  // This computer has no saved agent-mail name, so an earlier run may have lost that token.
  assert.match(first.out, /still to do by hand[^]*no working agent-mail token/);
  assert.match(kept.out, /still to do by hand[^]*no working agent-mail token/);
  assert.equal(w.secret(), admin);
  assert.ok(await pacerWorks(w, firstToken));

  const replaced = await w.wizard([...signedIn, 'kyle', 'y', '']);
  assert.equal(replaced.code, 0, replaced.out);
  const newToken = pacerToken(replaced.out);
  assert.notEqual(newToken, firstToken);
  assert.ok(await pacerWorks(w, newToken));
  assert.ok(!await pacerWorks(w, firstToken));
  assert.ok(await mail.works(mailToken), 'the agent-mail token still works');
  assert.doesNotMatch(w.commands(), / login$/m, 'someone already signed in is not asked to sign in');
  assertPrivate(w, first.out, kept.out, replaced.out);
});

test('a name in neither service is added to both, after a bad name is refused', options, async t => {
  const w = await setup(t), mail = await startMail(t);
  w.set('signed-in');
  w.useMail(mail);
  const r = await w.wizard([...signedIn, 'Kyle.Laptop', 'team', '', 'kyle', '']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out.match(/Bad member name/g).length, 3);
  assert.match(w.commands(), /^node server\/admin\.cjs add kyle$/m);
  assert.ok(await pacerWorks(w, pacerToken(r.out)));
  const mailToken = /^agent-mail token: (\S+)$/m.exec(r.out)[1];
  assert.ok(await mail.works(mailToken));
  assert.match(r.out, /AGENT_MAIL_NAME='kyle'[^]*AGENT_MAIL_TOKEN=/);
  assert.doesNotMatch(r.out, /still to do by hand/);
  assertPrivate(w, r.out);
});

test('a name that agent-mail already has is added to Pacer only, and its mail and token are left alone', options, async t => {
  const w = await setup(t), mail = await startMail(t);
  w.set('signed-in');
  w.useMail({ url: mail.url + '/' });
  fs.writeFileSync(path.join(w.home, '.config', 'agent-mail', 'env'), "AGENT_MAIL_NAME='kyle.laptop'\n");
  const mailToken = await mail.add('kyle');
  const r = await w.wizard([...signedIn, 'kyle', '']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /agent-mail on this computer uses the name kyle\./);
  assert.match(r.out, /kyle is already in agent-mail, so only Pacer changes/);
  assert.ok(await pacerWorks(w, pacerToken(r.out)));
  assert.ok(await mail.works(mailToken), 'the agent-mail token still works');
  assert.deepEqual(await mail.members(), ['kyle'], 'the member was not set aside');
  assert.doesNotMatch(w.commands(), /admin\.cjs/);
  assert.doesNotMatch(r.out, /still to do by hand/);
  assertPrivate(w, r.out);
});

test('if agent-mail cannot be read, adding to Pacer only needs a yes and is listed at the end', options, async t => {
  const w = await setup(t), mail = await startMail(t);
  w.set('signed-in');
  w.useMail(mail, 'made-up-wrong-admin-token');
  const no = await w.wizard([...signedIn, 'kyle', 'n']);
  assert.equal(no.code, 1, no.out);
  assert.match(no.out, /agent-mail refused: HTTP 401[^]*Stopped: No member was added/);
  assert.deepEqual(await pacerMembers(w), []);
  const yes = await w.wizard([...signedIn, 'kyle', 'y', '']);
  assert.equal(yes.code, 0, yes.out);
  assert.ok(await pacerWorks(w, pacerToken(yes.out)));
  assert.match(yes.out, /still to do by hand[^]*check agent-mail/);
  // An address that would send the agent-mail admin token in the clear is never called.
  w.useMail({ url: 'http://mail.example.test' });
  const clear = await w.wizard([...signedIn, 'sam', 'n']);
  assert.match(clear.out, /AGENT_MAIL_URL: The team server address must use https/);
  assertPrivate(w, no.out, yes.out, clear.out);
});

test('a failed or declined step stops the wizard there, and running it again finishes', options, async t => {
  const w = await setup(t);
  const stops = (r, reason) => {
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, reason);
    assert.match(r.out, /Next: .*run this wizard again/i);
    assert.doesNotMatch(r.out, /Setup complete/);
  };
  w.set('fail-login');
  const login = await w.wizard(signingIn);
  stops(login, /Stopped: The Cloudflare sign-in failed/);
  w.unset('fail-login');
  w.set('signed-in');

  const declined = await w.wizard(['', '', '', 'n']);
  stops(declined, /Stopped: You chose not to deploy/);
  assert.doesNotMatch(w.commands(), /wrangler@\S+ deploy/);

  w.set('fail-deploy');
  const deploy = await w.wizard(signedIn);
  stops(deploy, /made-up deploy error[^]*Stopped: The deploy failed/);
  assert.doesNotMatch(w.commands(), /secret put/);
  assert.ok(!fs.existsSync(w.adminFile));
  w.unset('fail-deploy');

  w.set('fail-secret');
  const secret = await w.wizard(signedIn);
  stops(secret, /made-up secret error[^]*Stopped: Cloudflare did not take the admin token/);
  assert.doesNotMatch(w.commands(), /deploy-wizard-calls/);
  w.unset('fail-secret');
  const saved = w.savedToken();
  assert.match(saved, /^[0-9a-f]{64}$/);

  w.worker.page = true;
  const health = await w.wizard(signedIn);
  stops(health, /it was not the Pacer sync server: HTTP 404, "<h1>There is nothing here yet<\/h1>"[^]*did not pass the check/);
  assert.doesNotMatch(health.out, /Stage 6/);
  w.worker.page = false;

  // A port that nothing listens on.
  const silent = await w.wizard(signedIn, { PACER_WIZARD_LOCAL_URL: 'http://127.0.0.1:9' });
  stops(silent, /No answer from http:\/\/127\.0\.0\.1:9\/v1\/health/);

  // The answers end: the wizard stops instead of claiming success.
  const ended = await w.wizard(signedIn);
  stops(ended, /Stopped: No member was added/);

  const done = await w.wizard([...signedIn, 'kyle', '']);
  assert.equal(done.code, 0, done.out);
  assert.equal(w.secret(), saved, 'the token saved before the failure is the one in use');
  assert.ok(await pacerWorks(w, pacerToken(done.out)));
  assertPrivate(w, login.out, declined.out, deploy.out, secret.out, health.out, silent.out, ended.out, done.out);
});

test('it asks for an address that Wrangler did not show, and the saved files load in sh for admin.cjs', options, async t => {
  const w = await setup(t), mail = await startMail(t);
  w.set('signed-in', 'no-address');
  w.useMail(mail);
  const answers = ['', '', '', 'y', 'http://pacer-sync.example.test', w.worker.url + '/', '', '', ''];
  const r = await w.wizard([...answers, 'kyle', ''], { PACER_WIZARD_LOCAL_URL: '' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /must use https/);
  assert.match(fs.readFileSync(w.adminFile, 'utf8'), new RegExp(`^PACER_SYNC_URL='${w.worker.url}'$`, 'm'));
  // The command that the wizard shows, as it shows it.
  const command = /^ *(\(set -a; .*node server\/admin\.cjs )add <name>\)$/m.exec(r.out)[1];
  assert.ok(fs.readFileSync(path.join(root, 'server/README.md'), 'utf8').includes(command), 'the README gives the same command');
  fs.writeFileSync(path.join(w.home, 'later.sh'), `cd 'Pacer clone' && ${command}add sam)\necho "left behind: \${PACER_ADMIN_TOKEN:-nothing}"\n`);
  const later = await w.inBash([...(windows ? [] : ['--posix']), 'later.sh']);
  assert.equal(later.code, 0, later.out);
  assert.match(later.out, /Added sam to Pacer and agent-mail/);
  assert.match(later.out, /left behind: nothing/);
  assert.deepEqual((await pacerMembers(w)).sort(), ['kyle', 'sam']);
  assert.deepEqual(await mail.members(), ['kyle', 'sam']);
  assertPrivate(w, r.out, later.out);
});

test('the settings for tests cannot send a token to another machine', options, async t => {
  const w = await setup(t);
  for (const url of ['http://example.test', 'https://pacer-sync.other.workers.dev', 'http://127.0.0.1:80@example.test', 'http://127.0.0.1.example.test:80']) {
    const r = await w.wizard(signedIn, { PACER_WIZARD_LOCAL_URL: url });
    assert.equal(r.code, 1, url + r.out);
    assert.match(r.out, /PACER_WIZARD_LOCAL_URL is for tests/);
  }
  assert.equal(w.commands(), '');
});

test('the script has LF line endings and is marked executable in Git', () => {
  const name = 'server/deploy-wizard.sh';
  assert.ok(!fs.readFileSync(path.join(root, name), 'utf8').includes('\r'));
  if (!fs.existsSync(path.join(root, '.git'))) return;
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.match(git('ls-files', '-s', name), /^100755 /);
  assert.match(git('check-attr', 'text', 'eol', '--', name), /text: set[^]*eol: lf/);
});
