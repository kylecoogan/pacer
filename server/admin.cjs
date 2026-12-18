#!/usr/bin/env node
'use strict';
// Team admin command: changes a member in Pacer's sync server and in agent-mail together, under one name.
// Usage and exit codes: server/README.md, "Manage members in both services", or `node server/admin.cjs --help`.
// Admin tokens come only from the environment or a hidden prompt, and are never printed.

const USAGE = `Usage: node server/admin.cjs <command> [name]

Commands:
  add <name>     Add the member to both services and print both new member tokens
  rotate <name>  Replace the member's token in both services and print the new ones
  revoke <name>  Stop both member tokens (Pacer keeps the member; agent-mail removes it)
  remove <name>  Remove the member from both services

Settings (environment):
  PACER_SYNC_URL, AGENT_MAIL_URL                  The two services
  PACER_ADMIN_TOKEN, AGENT_MAIL_ADMIN_TOKEN       Admin tokens; asked for if unset and this is a terminal

Exit codes: 0 done; 1 refused, nothing changed; 2 bad command or settings;
3 the services now differ (the message says how, and what to run next).`;

const EXIT = { done: 0, refused: 1, usage: 2, differ: 3 };

// The member name rule both services accept: agent-mail's (1 to 32 characters, starting with a letter or
// digit, no dots) is the stricter of the two, and agent-mail reserves two names for itself.
const NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const RESERVED = ['team', 'agent-mail'];

class Stop extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// One HTTP admin API. `ask` returns { status, data } or throws Stop when the service cannot be reached.
function client(label, base, token) {
  return async function ask(method, route, body) {
    let response;
    try {
      response = await fetch(base.replace(/\/+$/, '') + route, {
        method,
        headers: { authorization: 'Bearer ' + token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch (error) {
      throw new Stop(EXIT.refused, `Could not reach ${label} at ${base} (${error.cause?.code || error.name}).`);
    }
    const data = await response.json().catch(() => null);
    return { status: response.status, data };
  };
}

const reason = ({ status, data }) => {
  const text = data && (data.message || data.error);
  return 'HTTP ' + status + (text ? ': ' + text : '');
};

// Each service as the same small set of member operations. A refused call throws Stop with the service's reason.
function services(settings) {
  const pacerAsk = client('Pacer', settings.pacerUrl, settings.pacerToken);
  const mailAsk = client('agent-mail', settings.mailUrl, settings.mailToken);
  const expect = (label, ok) => async reply => {
    const answer = await reply;
    if (!ok.includes(answer.status)) throw new Stop(EXIT.refused, `${label} refused: ${reason(answer)}.`);
    return answer.data;
  };
  const at = name => encodeURIComponent(name);
  const pacer = {
    label: 'Pacer',
    // name -> { hasToken }
    async members() {
      const data = await expect('Pacer', [200])(pacerAsk('GET', '/v1/members'));
      return new Map(data.members.map(m => [m.name, { hasToken: m.hasToken }]));
    },
    add: async name => (await expect('Pacer', [201])(pacerAsk('POST', '/v1/members', { name }))).token,
    remove: name => expect('Pacer', [200])(pacerAsk('DELETE', '/v1/members/' + at(name))),
    rotate: async name => (await expect('Pacer', [200])(pacerAsk('POST', '/v1/members/' + at(name) + '/token'))).token,
    // Pacer keeps the member and their last snapshot.
    revoke: name => expect('Pacer', [200])(pacerAsk('DELETE', '/v1/members/' + at(name) + '/token')),
  };
  const mail = {
    label: 'agent-mail',
    async members() {
      const data = await expect('agent-mail', [200])(mailAsk('GET', '/v1/admin/members'));
      return new Map(data.members.map(m => [m.name, { hasToken: true }]));
    },
    add: async name => (await expect('agent-mail', [201])(mailAsk('POST', '/v1/admin/members', { name }))).token,
    remove: name => expect('agent-mail', [200])(mailAsk('DELETE', '/v1/admin/members/' + at(name))),
    rotate: async name => (await expect('agent-mail', [200])(mailAsk('POST', '/v1/admin/members/' + at(name) + '/rotate'))).token,
    // agent-mail has no revoke of its own: removing the member is how it stops a token.
    revoke: name => expect('agent-mail', [200])(mailAsk('DELETE', '/v1/admin/members/' + at(name))),
  };
  return { pacer, mail };
}

// Read both member lists first: this checks that both services answer and accept their admin tokens
// before either is changed.
async function survey({ pacer, mail }) {
  const [inPacer, inMail] = await Promise.all([pacer.members(), mail.members()]);
  return { inPacer, inMail };
}

async function add(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  const where = [inPacer.has(name) && 'Pacer', inMail.has(name) && 'agent-mail'].filter(Boolean);
  if (where.length) {
    throw new Stop(EXIT.refused, `${name} is already a member of ${where.join(' and ')}. Nothing changed.` +
      (where.length === 1 ? ` To start again, run: node server/admin.cjs remove ${name}` : ''));
  }
  const pacerToken = await pacer.add(name);
  let mailToken;
  try {
    mailToken = await mail.add(name);
  } catch (error) {
    try {
      await pacer.remove(name);
    } catch (undo) {
      throw new Stop(EXIT.differ, `${error.message} ${name} was added to Pacer, and removing it again failed (${undo.message}). ` +
        `${name} is now in Pacer only. Run: node server/admin.cjs remove ${name}`);
    }
    throw new Stop(EXIT.refused, `${error.message} ${name} was removed from Pacer again. Nothing changed.`);
  }
  print(`Added ${name} to Pacer and agent-mail. Give ${name} these tokens; neither service can show them again.`);
  print(`Pacer token: ${pacerToken}`);
  print(`agent-mail token: ${mailToken}`);
}

// A rotated-out token cannot be brought back, so rotate is not undone. If agent-mail fails after Pacer has
// rotated, the new Pacer token is still printed, the old agent-mail token keeps working, and running rotate
// again replaces both.
async function rotate(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  const absent = [!inPacer.has(name) && 'Pacer', !inMail.has(name) && 'agent-mail'].filter(Boolean);
  if (absent.length) {
    throw new Stop(EXIT.refused, `${name} is not a member of ${absent.join(' or ')}. Nothing changed. ` +
      `To start again, run: node server/admin.cjs remove ${name}, then add ${name}`);
  }
  const pacerToken = await pacer.rotate(name);
  let mailToken;
  try {
    mailToken = await mail.rotate(name);
  } catch (error) {
    print(`Pacer token: ${pacerToken}`);
    throw new Stop(EXIT.differ, `${error.message} ${name} has the new Pacer token printed above; the old Pacer token no longer works. ` +
      `The old agent-mail token still works. To replace both, run: node server/admin.cjs rotate ${name}`);
  }
  print(`New tokens for ${name}; the old ones no longer work. Neither service can show these again.`);
  print(`Pacer token: ${pacerToken}`);
  print(`agent-mail token: ${mailToken}`);
}

// Revoke and remove cannot be undone either (a new token is not the old one, and removed data is gone),
// so they skip whatever is already done. If the second service fails, running the command again finishes.
async function finish(name, verb, steps) {
  const [first, second] = steps.filter(step => step.needed);
  if (!first) return false;
  await first.run();
  if (second) {
    try {
      await second.run();
    } catch (error) {
      throw new Stop(EXIT.differ, `${error.message} ${first.done} ${second.left} To finish, run: node server/admin.cjs ${verb} ${name}`);
    }
  }
  return true;
}

function unknown(name, inPacer, inMail) {
  if (!inPacer.has(name) && !inMail.has(name)) {
    throw new Stop(EXIT.refused, `${name} is not a member of Pacer or agent-mail. Nothing changed.`);
  }
}

async function revoke(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  unknown(name, inPacer, inMail);
  const changed = await finish(name, 'revoke', [
    { needed: inPacer.has(name) && inPacer.get(name).hasToken, run: () => pacer.revoke(name),
      done: `${name}'s Pacer token no longer works.`, left: `${name}'s Pacer token still works.` },
    { needed: inMail.has(name), run: () => mail.revoke(name),
      done: `${name}'s agent-mail token no longer works.`, left: `${name}'s agent-mail token still works.` },
  ]);
  print(changed ? `Revoked ${name}'s tokens in Pacer and agent-mail.` : `${name} has no working token in Pacer or agent-mail already.`);
  print(`Pacer keeps ${name} and their last snapshot; agent-mail removes a member to revoke them, and keeps their mail.`);
  print(`To let ${name} back in, run: node server/admin.cjs remove ${name}, then add ${name}`);
}

async function remove(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  unknown(name, inPacer, inMail);
  await finish(name, 'remove', [
    { needed: inPacer.has(name), run: () => pacer.remove(name),
      done: `${name} was removed from Pacer.`, left: `${name} is still a member of Pacer.` },
    { needed: inMail.has(name), run: () => mail.remove(name),
      done: `${name} was removed from agent-mail.`, left: `${name} is still a member of agent-mail.` },
  ]);
  print(`Removed ${name} from Pacer and agent-mail; their tokens no longer work.`);
}

const commands = { add, rotate, revoke, remove };

function checkName(name) {
  if (typeof name !== 'string' || !NAME.test(name) || RESERVED.includes(name)) {
    throw new Stop(EXIT.usage, `Bad member name ${JSON.stringify(name ?? '')}: use 1 to 32 lowercase letters, digits, "_" or "-", ` +
      `starting with a letter or digit, no dots, and not ${RESERVED.join(' or ')}. Nothing changed.`);
  }
  return name;
}

function parse(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return { help: true };
  const option = argv.find(arg => arg.startsWith('--'));
  if (option) {
    throw new Stop(EXIT.usage, `Unknown option ${option.split('=')[0]}. Admin tokens are read only from PACER_ADMIN_TOKEN and ` +
      `AGENT_MAIL_ADMIN_TOKEN, or typed at the prompt, never from the command line.\n\n${USAGE}`);
  }
  const [command, name, ...extra] = argv;
  if (!Object.hasOwn(commands, command)) throw new Stop(EXIT.usage, `Unknown command ${command}.\n\n${USAGE}`);
  if (extra.length) throw new Stop(EXIT.usage, `Too many arguments.\n\n${USAGE}`);
  return { command, name: checkName(name) };
}

// Ask for a secret on the terminal without echoing it.
function prompt(question) {
  const readline = require('node:readline');
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    rl._writeToOutput = text => { if (text.includes(question)) process.stderr.write(question); };
    rl.question(question, answer => {
      rl.close();
      process.stderr.write('\n');
      resolve(answer.trim());
    });
  });
}

async function settings(env) {
  const missing = ['PACER_SYNC_URL', 'AGENT_MAIL_URL'].filter(key => !env[key]);
  if (missing.length) throw new Stop(EXIT.usage, `Set ${missing.join(' and ')} to the service address.`);
  const token = async key => {
    if (env[key]) return env[key];
    if (!process.stdin.isTTY) throw new Stop(EXIT.usage, `Set ${key}, or run this in a terminal to type it at a prompt.`);
    const typed = await prompt(key + ': ');
    if (!typed) throw new Stop(EXIT.usage, `No ${key} given.`);
    return typed;
  };
  return {
    pacerUrl: env.PACER_SYNC_URL, mailUrl: env.AGENT_MAIL_URL,
    pacerToken: await token('PACER_ADMIN_TOKEN'), mailToken: await token('AGENT_MAIL_ADMIN_TOKEN'),
  };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  try {
    const request = parse(argv);
    if (request.help) {
      console.log(USAGE);
      return EXIT.done;
    }
    const both = services(await settings(env));
    await commands[request.command](request.name, both, line => console.log(line));
    return EXIT.done;
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    console.error(error.message);
    return error.code;
  }
}

if (require.main === module) main().then(code => { process.exitCode = code; });

module.exports = { main };
