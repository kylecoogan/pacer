'use strict';
// The HTTP calls that server/deploy-wizard.sh makes. Run the wizard, not this file.
//   address      print PACER_SYNC_URL without a trailing slash, or refuse it
//   health       wait for the sync server to answer and to accept the admin token
//   find <name>  print "<in Pacer> <in agent-mail>": yes or no; off if agent-mail is not set up,
//                unknown if its member list could not be read
//   add <name>, rotate <name>   change Pacer only and print the new member token; agent-mail is left alone
// Admin tokens come only from the environment, and are never printed.
// Exit codes are those of admin.cjs: 0 done, 1 refused, 2 bad name or address, 3 the change may have been made.
const { services, checkName, Stop, EXIT } = require('./admin.cjs');
const { checkServer } = require('../src/team/team-rules.cjs');

const env = process.env;
const waitMs = Number(env.PACER_WIZARD_WAIT_SECONDS || 90) * 1000;

function address(key) {
  try {
    return checkServer(env[key]);
  } catch (error) {
    throw new Stop(EXIT.usage, `${key}: ${error.message}`);
  }
}

// Call `attempt` until it succeeds or `deadline` has passed, then throw its last error.
async function eventually(deadline, attempt) {
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      const left = deadline - Date.now();
      if (!(error instanceof Stop) || left <= 0) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.min(2000, left)));
    }
  }
}

async function askHealth(base) {
  let response, text;
  try {
    response = await fetch(base + '/v1/health', { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    text = await response.text();
  } catch (error) {
    throw new Stop(EXIT.refused, `No answer from ${base}/v1/health (${error.cause?.code || error.name}).`);
  }
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON, so not Pacer */ }
  if (response.status === 200 && data?.ok === true && data.service === 'pacer-sync') return data;
  // This text is not Pacer's, so keep control characters off the terminal.
  const start = text.replace(/[^\x20-\x7e]+/g, ' ').trim().slice(0, 200);
  throw new Stop(EXIT.refused, `Something answered at ${base}/v1/health, but it was not the Pacer sync server: ` +
    `HTTP ${response.status}, ${start ? `"${start}"` : 'with no text'}.`);
}

async function main([command, name]) {
  const pacerUrl = address('PACER_SYNC_URL');
  if (command === 'address') return console.log(pacerUrl);
  const tokens = { pacerToken: env.PACER_ADMIN_TOKEN, mailToken: env.AGENT_MAIL_ADMIN_TOKEN };
  const { pacer } = services({ ...tokens, pacerUrl });
  if (command === 'health') {
    const { api } = await eventually(Date.now() + waitMs, () => askHealth(pacerUrl));
    console.log(`  The Pacer sync server answered at ${pacerUrl} (API version ${api}).`);
    // A wait of its own: a slow new address must not use up the time a new token needs.
    await eventually(Date.now() + waitMs, () => pacer.members());
    console.log('  It accepts your admin token.');
    return;
  }
  checkName('add', name);
  if (command === 'find') {
    const inPacer = (await pacer.members()).has(name);
    let inMail = 'off';
    if (env.AGENT_MAIL_URL) {
      try {
        const { mail } = services({ ...tokens, mailUrl: address('AGENT_MAIL_URL') });
        inMail = (await mail.members()).has(name) ? 'yes' : 'no';
      } catch (error) {
        if (!(error instanceof Stop)) throw error;
        console.error(error.message);
        inMail = 'unknown';
      }
    }
    console.log(`${inPacer ? 'yes' : 'no'} ${inMail}`);
  } else if (command === 'add' || command === 'rotate') {
    console.log(`Pacer token: ${await pacer[command](name)}`);
  } else {
    throw new Stop(EXIT.usage, `Unknown command ${command}. Run server/deploy-wizard.sh instead.`);
  }
}

main(process.argv.slice(2)).catch(error => {
  if (!(error instanceof Stop)) throw error;
  console.error(error.message);
  process.exitCode = error.code;
});
