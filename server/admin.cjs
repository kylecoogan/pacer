#!/usr/bin/env node
'use strict';
// Team admin command: changes a member in Pacer's sync server and in agent-mail together, under one name.
// Usage and exit codes: server/README.md, "Manage members in both services", or `node server/admin.cjs --help`.
// Admin tokens come only from the environment or a hidden prompt, and are never printed.

const USAGE = `Usage: node server/admin.cjs <command> <name>

Commands:
  add <name>     Add the member to both services and print both new member tokens
  rotate <name>  Replace the member's token in both services and print the new ones.
                 Also lets a revoked member back in
  revoke <name>  Stop both member tokens (Pacer keeps the member; agent-mail removes it)
  remove <name>  Remove the member from both services

Settings (environment):
  PACER_SYNC_URL, AGENT_MAIL_URL                  The two services
  PACER_ADMIN_TOKEN, AGENT_MAIL_ADMIN_TOKEN       Admin tokens; asked for if unset and this is a terminal

Exit codes: 0 done; 1 refused, nothing changed; 2 bad command or settings;
3 the services now differ or may differ (the message says how, and what to run next).`;

const EXIT = { done: 0, refused: 1, usage: 2, differ: 3 };

// New members must suit both services: agent-mail's rule (1 to 32 characters, starting with a letter or
// digit, no dots) is the stricter of the two, and agent-mail reserves two names for itself. The other
// commands accept any name either service allows, which is Pacer's rule, so they can clear up any member.
const NEW_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const RESERVED = ['team', 'agent-mail'];
const ANY_NAME = /^[a-z0-9_-]{1,64}$/;

class Stop extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// A change whose outcome is unknown: the request went out, but no usable reply came back.
class Unsure extends Stop {
  constructor(message) {
    super(EXIT.differ, message);
  }
}

const reason = (status, data) => {
  const text = data && (data.message || data.error);
  return 'HTTP ' + status + (text ? ': ' + text : '');
};

// One service's admin API. A call returns the reply's JSON, or throws:
//   Stop (exit 1)  the service could not be reached for a read, refused, or a read got no usable JSON;
//   Unsure         a change got no reply or no usable JSON, so it may have been made.
function service(label, urlKey, base, token) {
  return async function call(method, route, { body, ok = [200], valid = data => data !== null && typeof data === 'object' } = {}) {
    const changes = method !== 'GET';
    let response, data;
    try {
      response = await fetch(base.replace(/\/+$/, '') + route, {
        method,
        headers: { authorization: 'Bearer ' + token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
      data = await response.json().catch(() => null);
    } catch (error) {
      const why = error.cause?.code || error.name;
      if (changes) throw new Unsure(`No reply from ${label} at ${base} (${why}), so it may have made the change.`);
      throw new Stop(EXIT.refused, `Could not reach ${label} at ${base} (${why}).`);
    }
    const success = response.status >= 200 && response.status < 300;
    if (!ok.includes(response.status) && !success) throw new Stop(EXIT.refused, `${label} refused: ${reason(response.status, data)}.`);
    // Any other success, or one without the expected JSON, is not this service's normal answer.
    if (!ok.includes(response.status) || !valid(data)) {
      const what = `${label} answered HTTP ${response.status} without the expected JSON; check ${urlKey}`;
      if (changes) throw new Unsure(what + ', and note it may have made the change.');
      throw new Stop(EXIT.refused, what + '.');
    }
    return data;
  };
}

const hasMembers = data => Array.isArray(data?.members);
const hasToken = data => typeof data?.token === 'string';

// Both services as the same small set of member operations.
function services(settings) {
  const pacerCall = service('Pacer', 'PACER_SYNC_URL', settings.pacerUrl, settings.pacerToken);
  const mailCall = service('agent-mail', 'AGENT_MAIL_URL', settings.mailUrl, settings.mailToken);
  const at = name => encodeURIComponent(name);
  const pacer = {
    label: 'Pacer',
    // name -> { hasToken }
    async members() {
      const data = await pacerCall('GET', '/v1/members', { valid: hasMembers });
      return new Map(data.members.map(m => [m.name, { hasToken: m.hasToken }]));
    },
    add: async name => (await pacerCall('POST', '/v1/members', { body: { name }, ok: [201], valid: hasToken })).token,
    rotate: async name => (await pacerCall('POST', '/v1/members/' + at(name) + '/token', { valid: hasToken })).token,
    // Pacer keeps the member and their last snapshot.
    revoke: name => pacerCall('DELETE', '/v1/members/' + at(name) + '/token'),
    remove: name => pacerCall('DELETE', '/v1/members/' + at(name)),
    removeIfThere: name => pacerCall('DELETE', '/v1/members/' + at(name), { ok: [200, 404] }),
  };
  const mail = {
    label: 'agent-mail',
    async members() {
      const data = await mailCall('GET', '/v1/admin/members', { valid: hasMembers });
      return new Map(data.members.map(m => [m.name, { hasToken: true }]));
    },
    add: async name => (await mailCall('POST', '/v1/admin/members', { body: { name }, ok: [201], valid: hasToken })).token,
    rotate: async name => (await mailCall('POST', '/v1/admin/members/' + at(name) + '/rotate', { valid: hasToken })).token,
    // agent-mail has no revoke of its own: removing the member is how it stops a token.
    revoke: name => mailCall('DELETE', '/v1/admin/members/' + at(name)),
    remove: name => mailCall('DELETE', '/v1/admin/members/' + at(name)),
    removeIfThere: name => mailCall('DELETE', '/v1/admin/members/' + at(name), { ok: [200, 404] }),
  };
  return { pacer, mail };
}

// Read both member lists first: this checks that both services answer and accept their admin tokens
// before either is changed.
async function survey({ pacer, mail }) {
  const [inPacer, inMail] = await Promise.all([pacer.members(), mail.members()]);
  return { inPacer, inMail };
}

const nothingChanged = error => (error instanceof Unsure ? error : new Stop(EXIT.refused, error.message + ' Nothing changed.'));

async function add(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  const where = [inPacer.has(name) && 'Pacer', inMail.has(name) && 'agent-mail'].filter(Boolean);
  if (where.length) {
    throw new Stop(EXIT.refused, `${name} is already a member of ${where.join(' and ')}. Nothing changed.` +
      (where.length === 1 ? ` To start again, run: node server/admin.cjs remove ${name}` : ''));
  }
  // Take the member out of the services that did, or may have, added them. A service that refused the
  // add is left alone: the name there may be someone else's.
  async function undo(error, from) {
    const failed = [];
    for (const one of from) {
      try {
        await one.removeIfThere(name);
      } catch {
        failed.push(one.label);
      }
    }
    if (failed.length) {
      return new Stop(EXIT.differ, `${error.message} ${name} may still be a member of ${failed.join(' and ')}. ` +
        `Run: node server/admin.cjs remove ${name}`);
    }
    return new Stop(EXIT.refused, `${error.message} ${name} was taken out of ${from.map(one => one.label).join(' and ')} again. Nothing changed.`);
  }
  let pacerToken, mailToken;
  try {
    pacerToken = await pacer.add(name);
  } catch (error) {
    throw error instanceof Unsure ? await undo(error, [pacer]) : nothingChanged(error);
  }
  try {
    mailToken = await mail.add(name);
  } catch (error) {
    throw await undo(error, error instanceof Unsure ? [mail, pacer] : [pacer]);
  }
  print(`Added ${name} to Pacer and agent-mail. Give ${name} these tokens; neither service can show them again.`);
  print(`Pacer token: ${pacerToken}`);
  print(`agent-mail token: ${mailToken}`);
}

// A rotated-out token cannot be brought back, so rotate is not undone: if agent-mail fails after Pacer has
// rotated, the new Pacer token is still printed and the message says what agent-mail holds. Running rotate
// again replaces both. A member in Pacer but not in agent-mail (as after revoke) is added to agent-mail.
async function rotate(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  if (!inPacer.has(name)) {
    throw new Stop(EXIT.refused, `${name} is not a member of Pacer. Nothing changed.` +
      (inMail.has(name) ? ` To start again, run: node server/admin.cjs remove ${name}, then add ${name}` : ''));
  }
  const readmit = !inMail.has(name);
  const again = `run: node server/admin.cjs rotate ${name}`;
  let pacerToken, mailToken;
  try {
    pacerToken = await pacer.rotate(name);
  } catch (error) {
    if (!(error instanceof Unsure)) throw nothingChanged(error);
    throw new Stop(EXIT.differ, `${error.message} If it did, ${name}'s old Pacer token no longer works and the new one is lost. ` +
      `Nothing was changed in agent-mail. To issue new tokens in both, ${again}`);
  }
  try {
    mailToken = readmit ? await mail.add(name) : await mail.rotate(name);
  } catch (error) {
    print(`Pacer token: ${pacerToken}`);
    let mailState;
    if (error instanceof Unsure) {
      mailState = readmit ? `agent-mail may have added ${name}, with a token that is lost.`
        : `agent-mail may have replaced ${name}'s token, so the old agent-mail token may no longer work.`;
    } else {
      mailState = readmit ? `${name} is still not a member of agent-mail.` : `The old agent-mail token still works.`;
    }
    throw new Stop(EXIT.differ, `${error.message} ${name} has the new Pacer token printed above; the old Pacer token no longer works. ` +
      `${mailState} To issue new tokens in both, ${again}`);
  }
  print(readmit ? `New tokens for ${name}, who is a member of agent-mail again. Neither service can show these again.`
    : `New tokens for ${name}; the old ones no longer work. Neither service can show these again.`);
  print(`Pacer token: ${pacerToken}`);
  print(`agent-mail token: ${mailToken}`);
}

// Revoke and remove cannot be undone either (a new token is not the old one, and removed data is gone),
// so they skip whatever is already done. If a step fails or its reply is lost, running the command again
// finishes.
async function finish(name, verb, steps) {
  const [first, second] = steps.filter(step => step.needed);
  if (!first) return false;
  const again = ` To finish, run: node server/admin.cjs ${verb} ${name}`;
  try {
    await first.run();
  } catch (error) {
    if (error instanceof Unsure) throw new Stop(EXIT.differ, error.message + again);
    throw nothingChanged(error);
  }
  if (second) {
    try {
      await second.run();
    } catch (error) {
      throw new Stop(EXIT.differ, `${error.message} ${first.done} ${error instanceof Unsure ? second.unsure : second.left}${again}`);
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
      done: `${name}'s Pacer token no longer works.` },
    { needed: inMail.has(name), run: () => mail.revoke(name),
      done: `${name}'s agent-mail token no longer works.`, left: `${name}'s agent-mail token still works.`,
      unsure: `${name}'s agent-mail token may still work.` },
  ]);
  print(changed ? `Revoked ${name}'s tokens in Pacer and agent-mail.` : `${name} has no working token in Pacer or agent-mail already.`);
  print(`Pacer keeps ${name} and their last snapshot; agent-mail removes a member to revoke them, and keeps their mail.`);
  if (inPacer.has(name)) print(`To let ${name} back in, run: node server/admin.cjs rotate ${name}`);
}

async function remove(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  unknown(name, inPacer, inMail);
  await finish(name, 'remove', [
    { needed: inPacer.has(name), run: () => pacer.remove(name), done: `${name} was removed from Pacer.` },
    { needed: inMail.has(name), run: () => mail.remove(name),
      left: `${name} is still a member of agent-mail.`, unsure: `${name} may still be a member of agent-mail.` },
  ]);
  print(`Removed ${name} from Pacer and agent-mail; their tokens no longer work.`);
}

const commands = { add, rotate, revoke, remove };

function checkName(command, name) {
  if (command === 'add') {
    if (typeof name === 'string' && NEW_NAME.test(name) && !RESERVED.includes(name)) return name;
    throw new Stop(EXIT.usage, `Bad member name ${JSON.stringify(name ?? '')}: use 1 to 32 lowercase letters, digits, "_" or "-", ` +
      `starting with a letter or digit, no dots, and not ${RESERVED.join(' or ')}. Nothing changed.`);
  }
  if (typeof name === 'string' && ANY_NAME.test(name)) return name;
  throw new Stop(EXIT.usage, `Bad member name ${JSON.stringify(name ?? '')}: no service allows it. ` +
    'Member names use 1 to 64 lowercase letters, digits, "_" or "-". Nothing changed.');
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
  return { command, name: checkName(command, name) };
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
