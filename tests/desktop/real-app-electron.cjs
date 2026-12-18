'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const { openPage, until, pause } = require('./real-app-page.cjs');
const { macClaude, windowsClaude } = require('../fixtures/claude-account.cjs');
const { QA_APP: root, QA_HOME: home, QA_OUT: out, QA_PHASE: phase, QA_DONE: done } = process.env;
const mac = process.platform === 'darwin';
const settingsFile = path.join(root, 'preview-data/setup.json');
const saved = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));

// Record what the app asks the system to do instead of opening it.
const opened = [], menus = [], calls = [], problems = [];
shell.openExternal = async url => { opened.push(url); };
Menu.prototype.popup = function popup(options) { menus.push(this); options?.callback?.(); };
const gemini = require(path.join(root, 'providers/gemini.cjs'));
let geminiLogins = 0;
gemini.binary = () => path.join(home, 'agy');
gemini.login = async () => { geminiLogins++; return true; };
gemini.create = () => ({ read: async () => ({ error: 'Sign in to Google.', actionRequired: 'sign-in' }) });
for (const method of ['handle', 'on']) {
  const original = ipcMain[method].bind(ipcMain);
  ipcMain[method] = (channel, fn) => original(channel, (event, ...args) => {
    if (channel !== 'strip-ready') calls.push([channel, ...args].join(' '));
    return fn(event, ...args);
  });
}
process.on('unhandledRejection', error => problems.push('Unhandled rejection: ' + (error?.stack || error)));
process.on('uncaughtException', error => problems.push('Uncaught error: ' + (error.stack || error)));
app.on('web-contents-created', (_event, wc) => {
  wc.on('render-process-gone', (_e, details) => { if (details.reason !== 'clean-exit') problems.push('Page stopped: ' + details.reason); });
  wc.on('console-message', event => { if (event.level === 'error') problems.push('Page error: ' + event.message); });
});

const setup = openPage('setup.html', out), dash = openPage('fullscreen.html', out), strip = openPage('index.html', out);
const steps = [];
async function step(name, run, recover) {
  let timer;
  try {
    await Promise.race([run(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timed out')), 240000); })]);
    steps.push({ name });
    console.log('PASS ' + name);
  } catch (error) {
    steps.push({ name, error: String(error.message || error) });
    console.error('FAIL ' + name + ' · ' + (error.message || error));
    for (const [id, view] of Object.entries({ setup, dash })) {
      if (view.window?.isVisible()) await view.capture('failure-' + steps.length + '-' + id).catch(() => {});
    }
    await recover?.().catch(() => {});
  } finally { clearTimeout(timer); }
}

const claude = {};
const status = (view, name) => view.js(`document.getElementById('${name}-status')?.dataset.state`);
const settled = view => until(() => view.js(`[...document.querySelectorAll('.provider-status')].every(e=>!['checking','connecting'].includes(e.dataset.state))`), 'Provider checks did not finish', 70000);
const onDashboard = () => dash.wait('#refresh-all');
const refreshed = () => until(() => dash.js('!document.getElementById("refresh-all").disabled'), 'Refresh did not finish', 70000);
async function settings(section = 'usage') {
  await onDashboard();
  await dash.click('[aria-label="Settings"]');
  await dash.wait('#usage-page');
  await settled(dash);
  if (section !== 'usage') await dash.click('#' + section + '-page');
}
async function returned() {
  await onDashboard().catch(async () => { throw Error('Still in settings: ' + await dash.text('#notice')); });
}
// A reload gives the next check a working page after a failure.
async function reload() {
  dash.window.show();
  dash.window.webContents.reload();
  await onDashboard();
}
// Put another window over the dashboard, as Terminal or a browser does.
// macOS reports the covered window as hidden although it is still open.
async function cover() {
  const owner = dash.window;
  let covered = 0;
  const count = () => { if (owner.isVisible()) covered++; };
  owner.on('hide', count);
  const other = new BrowserWindow({ ...owner.getBounds(), frame: false, backgroundColor: '#336699' });
  other.show();
  other.focus();
  if (mac) await until(() => covered, 'macOS did not report the covered window', 15000);
  else await pause(700);
  other.destroy();
  owner.show();
  owner.focus();
  await until(() => dash.js('!document.hidden'), 'The dashboard did not come back');
  await pause(mac ? 900 : 200);
  owner.removeListener('hide', count);
}
async function refuseSave(view) {
  fs.mkdirSync(settingsFile + '.tmp');
  try {
    await view.click('#save');
    await until(async () => /Could not save/.test(await view.text('#notice')), 'No message after a failed save');
  } finally { fs.rmdirSync(settingsFile + '.tmp'); }
}

async function quit() {
  await step('Onboarding · Quit setup closes the app without saving', async () => {
    await setup.wait('#continue', 30000);
    const closing = new Promise(resolve => app.once('will-quit', event => { event.preventDefault(); resolve(true); }));
    await setup.click('#cancel');
    assert.ok(await Promise.race([closing, pause(10000)]), 'Pacer stayed open');
    assert.equal(fs.existsSync(settingsFile), false);
  });
}

async function onboarding() {
  await step('Onboarding · provider states, guides and sign-in buttons', async () => {
    await setup.wait('#continue', 30000);
    await settled(setup);
    await setup.capture('onboarding');
    assert.equal(await setup.js('document.getElementById("continue").disabled'), true, 'No provider is selected yet');
    assert.match(await setup.text('#notice'), /Select at least one provider/);
    for (const name of ['Codex', 'Claude', 'Gemini']) {
      const count = opened.length;
      await setup.click(`[aria-label="Setup guide for ${name}"]`);
      await until(() => opened.length > count, name + ' guide did not open');
      assert.match(opened.at(-1), /^https:\/\//);
    }
    await setup.click('#Gemini-check');
    await until(async () => await status(setup, 'Gemini') === 'signin', 'Gemini needs a sign-in');
    await setup.click('#gemini-login');
    await until(async () => geminiLogins === 1 && await status(setup, 'Gemini') === 'login', 'Gemini sign-in did not start');
    await setup.click('#Gemini');
    await setup.click('#Codex-check');
    await until(async () => await status(setup, 'Codex') === 'unavailable', 'A missing Codex needs an install message', 20000);
    assert.match(await setup.text('#Codex-status'), /Install/);
    await setup.click('#Codex');
    assert.equal(await setup.value('#Codex'), false);
  });
  await step('Onboarding · a signed-out Claude says what to do', async () => {
    await setup.click('#Claude-check');
    await settled(setup);
    assert.equal(await status(setup, 'Claude'), 'signin', await setup.text('#Claude-status'));
    assert.match(await setup.text('#Claude-status'), /Claude Code/);
  });
  if (mac) await step('Onboarding · Claude asks about Pacer’s folder and the user answers in Terminal', async () => {
    claude.set('untrusted');
    await setup.click('#Claude-check');
    await settled(setup);
    assert.equal(await status(setup, 'Claude'), 'setup', await setup.text('#Claude-status'));
    await setup.capture('claude-setup');
    await setup.click('#claude-login');
    await until(() => fs.existsSync(claude.opened), 'Terminal did not open Claude Code', 30000);
    assert.equal(fs.readFileSync(claude.opened, 'utf8').trim(), fs.realpathSync(path.join(root, 'preview-data')));
    await until(async () => await status(setup, 'Claude') === 'login', 'The page did not say how to continue');
  });
  await step('Onboarding · Connect Claude', async () => {
    claude.set('ready');
    await setup.click('#Claude-check');
    await settled(setup);
    assert.equal(await status(setup, 'Claude'), 'connected', await setup.text('#Claude-status'));
    await setup.capture('claude-connected');
  });
  await step('Onboarding · every step, Back, Review and save', async () => {
    const at = name => until(() => setup.js(`document.getElementById('settings').dataset.step===${JSON.stringify(name)}`), 'Did not reach ' + name);
    const next = async name => { await setup.click('#continue'); await at(name); };
    await setup.set('#Claude', true);
    await next('pace');
    await setup.click('#back');
    await at('providers');
    await next('pace');
    for (const guide of ['smooth', 'waking', 'workdays', 'workhours']) {
      await setup.click('#guide-' + guide);
      await until(() => setup.value('#guide-' + guide), guide + ' was not selected');
    }
    await setup.click('#change-hours');
    await at('hours');
    await setup.select('#start', 10);
    await setup.select('#end', 10);
    assert.match(await setup.text('#notice'), /end time after the start/);
    await setup.select('#end', 19);
    await next('week');
    await setup.click('#weekdays');
    await setup.click('#customize-days');
    await setup.select('#day-Fri', 0.5);
    await next('peek');
    await setup.click('#record-peek');
    await setup.key('F8');
    await until(async () => await setup.text('#record-peek') === 'F8', 'F8 was not recorded');
    await next('toggle');
    await next('agents');
    await setup.click('#cli-only');
    await setup.click('#cli-only');
    await setup.click('#client-claude');
    await next('alerts');
    await setup.click('#instructions-only');
    assert.equal(await setup.value('#instructions-only'), true);
    await setup.click('#with-alerts');
    await setup.click('#back');
    await at('agents');
    await setup.click('#client-claude');
    await next('review');
    await setup.click('#edit-hours');
    await at('hours');
    await setup.click('#continue');
    await at('review');
    await setup.capture('onboarding-review');
    await setup.click('#save');
    await until(() => fs.existsSync(settingsFile), 'Nothing was saved');
    const value = saved();
    assert.deepEqual(value.providers, ['Claude']);
    assert.deepEqual([value.schedule.startHour, value.schedule.endHour], [10, 19]);
    assert.deepEqual(value.schedule.weekdayWeights, [0, 1, 1, 1, 1, 0.5, 0]);
    assert.equal(value.shortcuts.peek, 'F8');
    await dash.wait('#refresh-all', 30000);
  }, async () => {
    // Later checks still need a configured app.
    if (!fs.existsSync(settingsFile) && setup.window) {
      for (let i = 0; i < 12 && await setup.shown('#back'); i++) { await setup.click('#back'); await pause(250); }
      await setup.set('#Claude', true);
      await setup.click('#use-defaults');
      await setup.click('#save');
    }
    await dash.wait('#refresh-all', 30000);
  });
}

async function reported() {
  await step('Dashboard · opens in fullscreen', () => until(() => dash.window.isVisible() && dash.window.isFullScreen(), 'Not fullscreen', 20000));
  await pause(1500);
  await dash.capture('dashboard');
  await step('Settings · Dashboard button', async () => { await settings(); await dash.click('.back-home'); await returned(); }, reload);
  await step('Settings · Cancel button and Escape', async () => {
    await settings(); await dash.click('#cancel'); await returned();
    await settings(); await dash.key('Escape'); await returned();
  }, reload);
  await step('Settings · Dashboard button after another window covered Pacer', async () => {
    await settings(); await cover(); await dash.click('.back-home'); await returned();
  }, reload);
  await step('Settings · Save changes after another window covered Pacer', async () => {
    await settings();
    await dash.select('#zone', 'Asia/Tokyo');
    await cover();
    await dash.click('#save');
    await returned();
    assert.equal(saved().schedule.timezone, 'Asia/Tokyo');
    assert.match(await dash.text('.saved-note'), /Settings saved/);
  }, reload);
  await step('Settings · Connect Claude after signing in from another window', async () => {
    claude.set('signed-out');
    if (mac) {
      // A good reading stays valid for five minutes, so ask for a new one.
      await dash.click('#refresh-all');
      await pause(1800);
      await refreshed();
    }
    await settings();
    assert.equal(await status(dash, 'Claude'), 'signin', await dash.text('#Claude-status'));
    await cover();
    claude.set('ready');
    await dash.click('#Claude-check');
    await settled(dash);
    assert.equal(await status(dash, 'Claude'), 'connected', await dash.text('#Claude-status'));
    await dash.click('.back-home');
    await returned();
  }, reload);
  await step('Settings · a failed save shows a message and keeps the changes', async () => {
    const before = fs.readFileSync(settingsFile, 'utf8');
    await settings();
    await dash.select('#zone', 'UTC');
    await refuseSave(dash);
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), before);
    assert.equal(await dash.value('#zone'), 'UTC');
    await dash.click('#save');
    await returned();
    assert.equal(saved().schedule.timezone, 'UTC');
  }, reload);
  await step('Settings · leaving fullscreen closes settings, and they open again', async () => {
    await settings();
    dash.window.close();
    await until(() => strip.window?.isVisible() && !dash.window.isVisible(), 'The strip did not return');
    await pause(1500);
    await strip.click('#open-dashboard');
    await until(() => dash.window.isVisible(), 'The dashboard did not open');
    await pause(mac ? 2500 : 600);
    await settings();
    await dash.click('.back-home');
    await returned();
  }, reload);
}

async function dashboard() {
  await step('Dashboard · every button on the page', async () => {
    const mark = () => dash.js(`[...document.querySelectorAll('.shell button')].filter(e=>e.getClientRects().length)
      .map((e,i)=>{e.dataset.qa=i;return {i,name:e.getAttribute('aria-label')||e.innerText.trim(),pressed:e.getAttribute('aria-pressed')==='true'}})`);
    const look = () => dash.js(`document.getElementById('root').innerHTML.replace(/<time.*?<\\/time>/gs,'').replace(/ data-qa="\\d+"/g,'')+document.documentElement.dataset.theme`);
    const found = await mark();
    assert.ok(found.length > 12, 'Too few buttons: ' + found.map(b => b.name).join(' | '));
    // A selected choice does something only after another one has been selected.
    for (const { name } of found.sort((a, b) => a.pressed - b.pressed)) {
      if (name === 'Switch to compact strip') continue; // checked with the strip
      const item = (await mark()).find(b => b.name === name);
      assert.ok(item, 'The button went away: ' + name);
      const before = await look(), asked = calls.length;
      await dash.click(`[data-qa="${item.i}"]`);
      await until(async () => calls.length > asked || await look() !== before, 'Nothing happened after “' + name + '”', 3000);
      if (name === 'Mobile view') {
        const phone = openPage('phone.html', out);
        await phone.wait('#start');
        phone.window.close();
        dash.window.focus();
      }
      await pause(200);
      if (await dash.shown('dialog[open]')) await dash.click('dialog[open] [aria-label="Close"]');
      else if (await dash.shown('#settings,.inline-error,.fallback')) {
        await dash.wait('#settings');
        await dash.click(await dash.shown('#settings[data-preview="true"]') ? '#cancel' : '.back-home');
      }
      await onDashboard();
      await refreshed();
    }
    assert.ok(menus.length, 'Choose display did not open a menu');
    console.log('     ' + found.length + ' buttons');
  }, reload);
  await step('Dashboard · Preview onboarding finishes without saving', async () => {
    const before = fs.readFileSync(settingsFile, 'utf8');
    await dash.click('#preview-onboarding');
    await dash.wait('#continue');
    await dash.click('#Codex-check');
    await dash.click('#use-defaults');
    await dash.click('#save');
    await onDashboard();
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), before);
  }, reload);
}

const wanted = {
  providers: ['Codex', 'Claude'], zone: 'Asia/Tokyo', start: 7, end: 21,
  days: { Mon: 1.5, Tue: 1, Wed: 0.75, Thu: 2, Fri: 0.25, Sat: 0, Sun: 0.5 },
  choices: { 'warn-ahead': 7, reserve: 12, 'when-fast': 'pause', 'when-spent': 'solo', 'worker-count': 5 },
};
// Use one control at a time and require a visible or recorded effect.
async function controls(section, skip) {
  const found = await dash.js(`[...document.querySelectorAll('#settings button,#settings input,#settings select,#settings summary,#settings a')]
    .filter(e=>!e.disabled&&e.getClientRects().length).map(e=>{
      const label=e.getAttribute('aria-label');
      return {name:label||e.innerText||e.id,tag:e.tagName,pressed:e.getAttribute('aria-pressed')==='true',
        key:e.id?'#'+CSS.escape(e.id):e.matches('summary')?'#settings summary':label?'#settings [aria-label="'+label+'"]':''};
    })`);
  assert.deepEqual(found.filter(item => !item.key), [], 'Give every control an id or a label');
  const work = found.filter(item => !skip.includes(item.key));
  const look = () => dash.js(`[...document.querySelectorAll('#settings input,#settings select,#settings details')].map(e=>[e.value,e.checked,e.open]).join()+document.getElementById('settings').innerHTML`);
  async function use(item) {
    const before = await look(), asked = calls.length;
    if (item.tag === 'SELECT') {
      const other = await dash.js(`(e=>[...e.options].find(o=>o.value!==e.value&&o.value)?.value)(document.querySelector(${JSON.stringify(item.key)}))`);
      if (other === undefined) return; // a list with one choice
      await dash.select(item.key, other);
    } else await dash.click(item.key);
    await until(async () => calls.length > asked || await look() !== before, 'Nothing happened after ' + item.key, 3000);
  }
  for (const item of work) {
    if (item.pressed) {
      const other = await dash.js(`(e=>[...e.parentElement.children].find(b=>b!==e&&b.id&&b.matches('button[aria-pressed=false]'))?.id)(document.querySelector(${JSON.stringify(item.key)}))`);
      assert.ok(other, 'No other choice next to ' + item.key);
      await use({ key: '#' + other, tag: 'BUTTON' });
    }
    await use(item);
    // Start the next control from the saved settings.
    await settled(dash);
    if (await dash.js(`!!document.querySelector('#peek-key,#toggle-key,.record[aria-pressed=true],#try-keys[aria-pressed=true]')`)) await dash.key('Escape');
    await dash.click('#cancel');
    await settings(section);
  }
  return work.length;
}
async function sweep() {
  await step('Settings · change and save every setting', async () => {
    await settings();
    await dash.set('#Codex', true);
    await dash.set('#Claude', true);
    await dash.set('#Gemini', false);
    await dash.click('#guide-custom');
    await dash.select('#zone', wanted.zone);
    await dash.select('#start', wanted.start);
    await dash.select('#end', wanted.end);
    if (!await dash.shown('#day-Mon')) await dash.click('#customize-days');
    for (const [day, weight] of Object.entries(wanted.days)) await dash.select('#day-' + day, weight);
    await dash.click('#agents-page');
    await dash.set('#agents-enabled', true);
    for (const id of ['codex', 'antigravity', 'copilot']) await dash.set('#client-' + id, false);
    await dash.set('#client-claude', true);
    await dash.set('#agent-alerts', false);
    for (const [id, value] of Object.entries(wanted.choices)) await dash.select('#' + id, value);
    await dash.set('#allowed-Codex', false);
    await dash.set('#allowed-Claude', true);
    await dash.set('#allow-switch', true);
    await dash.click('#shortcuts-page');
    await dash.click('#record-peek');
    await dash.key('F7');
    await until(async () => await dash.text('#record-peek') === 'F7', 'F7 was not recorded');
    await dash.click('#choose-toggle');
    await dash.select('#toggle-key', 'F9');
    await dash.click('#toggle-Shift');
    await dash.click('#check-toggle');
    await until(async () => /F9/.test(await dash.text('#record-toggle')), 'The chosen keys were not accepted');
    await dash.click('#save');
    await returned();
    const value = saved();
    assert.deepEqual(value.providers, wanted.providers);
    assert.deepEqual(value.schedule, { timezone: wanted.zone, startHour: 7, endHour: 21, weekdayWeights: [0.5, 1.5, 1, 0.75, 2, 0.25, 0] });
    assert.deepEqual(value.shortcuts, { peek: 'F7', toggle: 'Shift+F9' });
    assert.deepEqual(value.agents, { enabled: true, alerts: false, warnAhead: 7, reserve: 12, maxWorkers: 5,
      whenFast: 'pause', whenSpent: 'solo', allowSwitch: true, allowed: ['Claude'], clients: ['claude'] });
    assert.match(fs.readFileSync(path.join(home, '.claude/CLAUDE.md'), 'utf8'), /Local Pacer/);
  }, reload);
  const expected = { usage: 20, agents: 18, shortcuts: 6 };
  for (const section of Object.keys(expected)) {
    await step('Settings · every control on the ' + section + ' page', async () => {
      const before = fs.readFileSync(settingsFile, 'utf8');
      await settings(section);
      await dash.js(`document.querySelector('.back-home').id='back-home'`);
      await dash.capture('settings-' + section);
      // The other checks cover these five on their own.
      const count = await controls(section, ['#back-home', '#cancel', '#save', '#usage-page', '#agents-page', '#shortcuts-page']);
      assert.ok(count >= expected[section], 'Only ' + count + ' controls were found');
      console.log('     ' + count + ' controls');
      await dash.click('#cancel');
      await returned();
      assert.equal(fs.readFileSync(settingsFile, 'utf8'), before, 'Cancel must not save');
    }, reload);
  }
  fs.writeFileSync(path.join(home, 'theme.txt'), await dash.js('document.documentElement.dataset.theme'));
}

async function compact() {
  await step('Strip · buttons and options menu', async () => {
    await dash.click('[aria-label="Switch to compact strip"]');
    await until(() => strip.window.isVisible() && !dash.window.isVisible(), 'The strip did not open');
    await pause(mac ? 1500 : 400);
    const pressed = id => strip.js(`document.getElementById('${id}').getAttribute('aria-pressed')`);
    for (const id of ['pin', 'orientation']) {
      for (let i = 0; i < 2; i++) {
        const before = await pressed(id);
        await strip.click('#' + id);
        await until(async () => await pressed(id) !== before, id + ' did not change');
        await pause(200);
      }
    }
    const count = menus.length;
    await strip.click('#menu');
    await until(() => menus.length > count, 'The options menu did not open');
  });
  const open = async () => {
    menus.at(-1).items.find(item => item.label === 'Settings').click();
    await until(() => setup.window?.isVisible(), 'The Settings window did not open');
    await setup.wait('#save');
    await settled(setup);
    await pause(mac ? 600 : 100);
  };
  const closed = name => until(() => !setup.window, name + ' did not close the window');
  await step('Strip · Settings window saves, cancels and reports a failure', async () => {
    await open();
    await setup.capture('settings-window');
    await setup.select('#zone', 'Europe/Paris');
    await setup.click('#cancel');
    await closed('Cancel');
    assert.equal(saved().schedule.timezone, wanted.zone);
    await open();
    await setup.select('#zone', 'Europe/Paris');
    await refuseSave(setup);
    await setup.click('#save');
    await closed('Save');
    assert.equal(saved().schedule.timezone, 'Europe/Paris');
    await open();
    await setup.select('#zone', wanted.zone);
    await setup.click('#save');
    await closed('Save');
  }, async () => { setup.window?.destroy(); });
  await step('Strip · Dashboard button', async () => {
    await strip.click('#open-dashboard');
    await until(() => dash.window.isVisible(), 'The dashboard did not open');
    await onDashboard();
    await pause(mac ? 2500 : 600);
  });
}

async function restart() {
  await step('Restart · the dashboard opens with every saved value', async () => {
    await until(() => dash.window?.isVisible(), 'The dashboard did not open', 30000);
    await onDashboard();
    await pause(mac ? 2500 : 600);
    assert.equal(await dash.js('document.documentElement.dataset.theme'), fs.readFileSync(path.join(home, 'theme.txt'), 'utf8'));
    await settings();
    const actual = {
      providers: await dash.js(`['Codex','Claude','Gemini'].filter(id=>document.getElementById(id).checked)`),
      zone: await dash.value('#zone'), start: Number(await dash.value('#start')), end: Number(await dash.value('#end')), days: {}, choices: {},
    };
    for (const day of Object.keys(wanted.days)) actual.days[day] = Number(await dash.value('#day-' + day));
    await dash.click('#agents-page');
    for (const [id, value] of Object.entries(wanted.choices)) {
      const shown = await dash.value('#' + id);
      actual.choices[id] = typeof value === 'number' ? Number(shown) : shown;
    }
    assert.deepEqual(actual, wanted);
    const boxes = { 'agents-enabled': true, 'client-claude': true, 'client-codex': false, 'agent-alerts': false,
      'allowed-Codex': false, 'allowed-Claude': true, 'allow-switch': true };
    for (const [id, checked] of Object.entries(boxes)) assert.equal(await dash.value('#' + id), checked, id);
    await dash.click('#shortcuts-page');
    assert.equal(await dash.text('#record-peek'), 'F7');
    assert.match(await dash.text('#record-toggle'), /F9/);
    await dash.click('.back-home');
    await returned();
  });
  await step('Restart · Claude shows its reading without another connection', async () => {
    await until(() => dash.js(`document.querySelector('[data-provider=Claude]')?.dataset.state==='ready'`), 'No current Claude reading', 60000);
    assert.equal(await dash.js(`document.querySelector('[data-provider=Claude] [data-week]').dataset.week`), '58');
    await dash.capture('restart');
  });
}

app.whenReady().then(async () => {
  Object.assign(claude, mac ? macClaude(home) : await windowsClaude(root));
  claude.set(phase === 'restart' ? 'ready' : 'signed-out');
  require(path.join(root, 'main.cjs'));
  if (phase === 'quit') await quit();
  if (phase === 'first') for (const part of [onboarding, reported, dashboard, sweep, compact]) await part();
  if (phase === 'restart') await restart();
  await step(phase + ' · no page or app errors', async () => assert.deepEqual(problems, []));
  claude.close();
  fs.writeFileSync(done, JSON.stringify(steps));
  app.quit();
  setTimeout(() => app.exit(0), 5000);
}).catch(error => { console.error(error); app.exit(1); });
