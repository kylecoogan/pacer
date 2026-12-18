#!/usr/bin/env node
'use strict';
// Team admin command: changes a member in Pacer's sync server and in agent-mail together, under one name.
// Usage and exit codes: server/README.md, "Manage members in both services", or `node server/admin.cjs --help`.
// Admin tokens come only from the environment or a hidden prompt, and are never printed.

const { checkServer } = require('../src/team/team-rules.cjs');

const USAGE = `Usage: node server/admin.cjs <command> <name>

Commands:
  add <name>     Add the member to both services and print both new member tokens
  rotate <name>  Replace the member's token in both services and print the new ones.
                 Also lets a revoked member back in
  revoke <name>  Stop both member tokens. The member stays in both services; rotate lets
                 them back in. agent-mail does not record a revoke, so this command
                 cannot tell if one was done before; running it again is harmless
  remove <name>  Remove the member from both services. This also deletes their
                 Pacer snapshot. agent-mail sets their old mail and offers aside, so
                 a member added again starts with none

Settings (environment):
  PACER_SYNC_URL, AGENT_MAIL_URL                  The two services. Each must use https, unless it
                                                  runs on this computer
  PACER_ADMIN_TOKEN, AGENT_MAIL_ADMIN_TOKEN       Admin tokens; asked for if unset and this is a terminal

Exit codes: 0 done; 1 refused, nothing changed, or an uncertain add was undone (the
message says which); 2 bad command or settings;
3 the services now differ or may differ (the message says how, and what to run next).`;

const EXIT = { done: 0, refused: 1, usage: 2, differ: 3 };

// New members must suit both services: agent-mail's rule (1 to 32 characters, starting with a letter or
// digit, no dots) is the stricter of the two, and agent-mail reserves two names for itself. The other
// commands accept any name either service allows, which is Pacer's rule, so they can clear up any member.
const NEW_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const RESERVED = ['team', 'agent-mail'];
const ANY_NAME = /^[a-z0-9_-]{1,64}$/;
const suitsBoth = name => NEW_NAME.test(name) && !RESERVED.includes(name);

class Stop extends Error {
  // `status` is the HTTP status when a service itself refused.
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// A change whose outcome is unknown: the request went out, but no reply came back that settles it.
class Unsure extends Stop {
  constructor(message) {
    super(EXIT.differ, message);
  }
}

const reason = (status, data) => {
  const text = data && (data.message || data.error);
  return 'HTTP ' + status + (text ? ': ' + String(text).replace(/\.$/, '') : '');
};

// One service's admin API. A call returns the reply's JSON, or throws:
//   Stop (exit 1)  the service could not be reached for a read, refused, or a read got no usable JSON;
//   Unsure         a change got any other answer, or none, so it may have been made. Only a 4xx with the
//                  service's own JSON error proves it was not: a 5xx, a 408 or a web page can come from a
//                  gateway, and a 5xx also from the service after it stored the change.
function service(label, urlKey, base, token) {
  return async function call(method, route, { body, ok = [200], valid = data => data !== null && typeof data === 'object' } = {}) {
    const changes = method !== 'GET';
    let response, data;
    try {
      response = await fetch(base + route, {
        method,
        redirect: 'manual', // Following one could take the admin token, or the change, somewhere else.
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
    if (response.status >= 300 && response.status < 400) {
      const what = `${label} answered with a redirect (HTTP ${response.status}), which this command does not follow; check ${urlKey}`;
      if (changes) throw new Unsure(what + ', and note it may have made the change.');
      throw new Stop(EXIT.refused, what + '.');
    }
    const refused = response.status >= 400 && response.status < 500 && response.status !== 408 && typeof data?.error === 'string';
    if (changes && response.status >= 400 && !ok.includes(response.status) && !refused) {
      throw new Unsure(`${label} answered ${reason(response.status, data)}, so it may have made the change.`);
    }
    const success = response.status >= 200 && response.status < 300;
    if (!ok.includes(response.status) && !success) throw new Stop(EXIT.refused, `${label} refused: ${reason(response.status, data)}.`, response.status);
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
    // Gives whether the member was there to remove.
    remove: async name => !(await pacerCall('DELETE', '/v1/members/' + at(name), { ok: [200, 404] })).error,
  };
  const mail = {
    label: 'agent-mail',
    async members() {
      const data = await mailCall('GET', '/v1/admin/members', { valid: hasMembers });
      return new Map(data.members.map(m => [m.name, { hasToken: true }]));
    },
    add: async name => (await mailCall('POST', '/v1/admin/members', { body: { name }, ok: [201], valid: hasToken })).token,
    rotate: async name => (await mailCall('POST', '/v1/admin/members/' + at(name) + '/rotate', { valid: hasToken })).token,
    // agent-mail has no revoke of its own: issue a new token and drop it here, so nobody holds a working one.
    async revoke(name) {
      await mailCall('POST', '/v1/admin/members/' + at(name) + '/rotate', { valid: hasToken });
    },
    remove: async name => !(await mailCall('DELETE', '/v1/admin/members/' + at(name), { ok: [200, 404] })).error,
  };
  return { pacer, mail };
}

// Read both member lists first: this checks that both services answer and accept their admin tokens
// before either is changed.
async function survey({ pacer, mail }) {
  const [inPacer, inMail] = await Promise.all([pacer.members(), mail.members()]);
  return { inPacer, inMail };
}

// The command to run next, with what it costs when that is not plain from its name.
const run = (command, name) => `node server/admin.cjs ${command} ${name}` +
  (command === 'remove' ? ' (this also deletes their Pacer snapshot, if any)' : '');

// The repair for a member whom only agent-mail has.
const startAgain = name => ` To start again, run: ${run('remove', name)}, then add ${name}. ` +
  'agent-mail sets their old mail and offers aside, so the re-added member starts with none.';

const nothingChanged = error => (error instanceof Unsure ? error : new Stop(EXIT.refused, error.message + ' Nothing changed.'));

async function add(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  const where = [inPacer.has(name) && 'Pacer', inMail.has(name) && 'agent-mail'].filter(Boolean);
  if (where.length) {
    const repair = where.length === 2 ? ''
      : inPacer.has(name) ? ` To add them to agent-mail too, with new tokens for both, run: ${run('rotate', name)}`
        : startAgain(name);
    throw new Stop(EXIT.refused, `${name} is already a member of ${where.join(' and ')}. Nothing changed.${repair}`);
  }
  // Take the member out of the services that did, or may have, added them. A service that refused the
  // add is left alone: the name there may be someone else's. `unsure` is the service that may have added
  // them: if it has no such member yet, its add could still arrive after this check. If it has one, nothing
  // tells this command's add from one that someone else made since the survey, so the message says both.
  async function undo(error, from, unsure) {
    const failed = [];
    let late = '', others = '';
    for (const one of from) {
      try {
        const removed = await one.remove(name);
        if (one !== unsure) continue;
        if (removed) others = ` If someone else added ${name} to ${one.label} at the same time, their add was undone too.`;
        else late = ` ${one.label} does not have ${name}, but that add could still arrive.`;
      } catch {
        failed.push(one.label);
      }
    }
    if (failed.length) {
      return new Stop(EXIT.differ, `${error.message} ${name} may still be a member of ${failed.join(' and ')}.${others} ` +
        `To take them out, run: ${run('remove', name)}`);
    }
    if (late) {
      return new Stop(EXIT.differ, `${error.message}${late}${from.length > 1 ? ` ${name} is out of Pacer again.` : ''} ` +
        `To try again, or to see if it arrived, run: ${run('add', name)}`);
    }
    return new Stop(EXIT.refused, `${error.message} ${name} was taken out of ${from.map(one => one.label).join(' and ')} again.${others || ' Nothing changed.'}`);
  }
  let pacerToken, mailToken;
  try {
    pacerToken = await pacer.add(name);
  } catch (error) {
    throw error instanceof Unsure ? await undo(error, [pacer], pacer) : nothingChanged(error);
  }
  try {
    mailToken = await mail.add(name);
  } catch (error) {
    throw error instanceof Unsure ? await undo(error, [mail, pacer], mail) : await undo(error, [pacer]);
  }
  print(`Added ${name} to Pacer and agent-mail. Give ${name} these tokens; neither service can show them again.`);
  print(`Pacer token: ${pacerToken}`);
  print(`agent-mail token: ${mailToken}`);
}

// A rotated-out token cannot be brought back, so rotate is not undone: if agent-mail fails after Pacer has
// rotated, the new Pacer token is still printed and the message says what agent-mail holds. Running rotate
// again replaces both. A member in Pacer but not in agent-mail is added to agent-mail.
async function rotate(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  if (!inPacer.has(name)) {
    throw new Stop(EXIT.refused, `${name} is not a member of Pacer. Nothing changed.` +
      (inMail.has(name) ? startAgain(name) : ''));
  }
  const readmit = !inMail.has(name);
  // Check this before Pacer rotates: agent-mail would refuse the add, however often rotate ran.
  if (readmit && !suitsBoth(name)) {
    throw new Stop(EXIT.refused, `${name} is a member of Pacer only, and agent-mail does not accept that name, so rotate cannot ` +
      'give them both tokens. Nothing changed. To give them both, add them under a name that both services accept.');
  }
  const again = `run: ${run('rotate', name)}`;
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
    } else if (error.status === (readmit ? 409 : 404)) {
      // Someone else changed agent-mail after this command read its members.
      mailState = `${name} is ${readmit ? 'already a member of agent-mail now' : 'no longer a member of agent-mail'}.`;
    } else {
      mailState = readmit ? `${name} is still not a member of agent-mail.` : `${name}'s agent-mail token was not changed, so it still works unless it was revoked before.`;
    }
    throw new Stop(EXIT.differ, `${error.message} ${name} has the new Pacer token printed above; the old Pacer token no longer works. ` +
      `${mailState} To issue new tokens in both, ${again}`);
  }
  print(readmit ? `New tokens for ${name}, who was missing from agent-mail and is now a member there too. Neither service can show these again.`
    : `New tokens for ${name}; the old ones no longer work. Neither service can show these again.`);
  print(`Pacer token: ${pacerToken}`);
  print(`agent-mail token: ${mailToken}`);
}

// Revoke and remove cannot be undone either (a new token is not the old one, and removed data is gone).
// If a step fails or its reply is lost, running the command again finishes. A step that is not needed gives
// `already` when an earlier run may have done it: a failure then still leaves the services different.
async function finish(name, verb, steps) {
  const known = steps.filter(step => !step.needed && step.already).map(step => step.already);
  const todo = steps.filter(step => step.needed);
  for (const [at, step] of todo.entries()) {
    try {
      await step.run();
      known.push(step.done);
    } catch (error) {
      const unsure = error instanceof Unsure;
      if (!unsure && !known.length) throw nothingChanged(error);
      const state = unsure ? step.unsure : error.status === 404 ? `${name} is no longer a member of ${step.label}.` : step.left;
      const untouched = todo.slice(at + 1).map(next => `Nothing was changed in ${next.label}.`);
      throw new Stop(EXIT.differ, [error.message, ...known, state, ...untouched, `To finish, run: ${run(verb, name)}`].join(' '));
    }
  }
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
  const hadToken = inPacer.has(name) && inPacer.get(name).hasToken;
  await finish(name, 'revoke', [
    { label: pacer.label, needed: hadToken, run: () => pacer.revoke(name), unsure: `${name}'s Pacer token may still work.`,
      done: `${name}'s Pacer token no longer works.`, already: inPacer.has(name) && `${name} has no Pacer token.` },
    { label: mail.label, needed: inMail.has(name), run: () => mail.revoke(name),
      left: `${name}'s agent-mail token was not changed, so it still works unless it was revoked before.`,
      unsure: `${name}'s agent-mail token may still work.` },
  ]);
  const there = [inPacer.has(name) && 'Pacer', inMail.has(name) && 'agent-mail'].filter(Boolean);
  print(`Revoked ${name} in ${there.join(' and ')}.`);
  for (const { label } of [pacer, mail].filter(one => !there.includes(one.label))) {
    print(`${name} is not a member of ${label}, so there was no token to stop there.`);
  }
}

async function remove(name, both, print) {
  const { pacer, mail } = both;
  const { inPacer, inMail } = await survey(both);
  unknown(name, inPacer, inMail);
  await finish(name, 'remove', [
    { label: pacer.label, needed: inPacer.has(name), run: () => pacer.remove(name), unsure: `${name} may still be a member of Pacer.`,
      done: `${name} was removed from Pacer.`, already: `${name} is not a member of Pacer.`, left: `${name} is still a member of Pacer.` },
    { label: mail.label, needed: inMail.has(name), run: () => mail.remove(name), already: `${name} is not a member of agent-mail.`,
      left: `${name} is still a member of agent-mail.`, unsure: `${name} may still be a member of agent-mail.` },
  ]);
  print(`Removed ${name} from Pacer and agent-mail; their tokens no longer work.`);
}

const commands = { add, rotate, revoke, remove };

function checkName(command, name) {
  if (command === 'add') {
    if (typeof name === 'string' && suitsBoth(name)) return name;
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

// Ask for a secret on the terminal without echoing it. Gives '' if the prompt closes without an answer
// (Ctrl+C or Ctrl+D).
function prompt(question) {
  const readline = require('node:readline');
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    rl._writeToOutput = text => { if (text.includes(question)) process.stderr.write(question); };
    let typed = '';
    rl.on('close', () => {
      process.stderr.write('\n');
      resolve(typed);
    });
    rl.question(question, answer => {
      typed = answer.trim();
      rl.close();
    });
  });
}

async function settings(env) {
  const missing = ['PACER_SYNC_URL', 'AGENT_MAIL_URL'].filter(key => !env[key]);
  if (missing.length) throw new Stop(EXIT.usage, `Set ${missing.join(' and ')} to the service address.`);
  // The rule Pacer itself uses, so an admin token never crosses the network in the clear.
  const address = key => {
    try {
      return checkServer(env[key]);
    } catch (error) {
      throw new Stop(EXIT.usage, `${key}: ${error.message} Only a server on this computer may use http. Nothing was sent.`);
    }
  };
  const pacerUrl = address('PACER_SYNC_URL'), mailUrl = address('AGENT_MAIL_URL');
  const token = async key => {
    if (env[key]) return env[key];
    if (!process.stdin.isTTY) throw new Stop(EXIT.usage, `Set ${key}, or run this in a terminal to type it at a prompt.`);
    const typed = await prompt(key + ': ');
    if (!typed) throw new Stop(EXIT.usage, `No ${key} given. Nothing changed.`);
    return typed;
  };
  return {
    pacerUrl, mailUrl,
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

// deploy-wizard-calls.cjs uses everything here but `main`.
module.exports = { main, services, checkName, Stop, EXIT };
