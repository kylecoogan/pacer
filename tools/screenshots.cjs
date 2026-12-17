'use strict';
// Generate documentation figures from the same Electron pages and a fictional week.
// No main process, provider CLI, agent configuration, or existing profile is opened.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { root, app: runtime } = require('./runtime.cjs');
const output = path.join(root, 'artifacts', 'screenshots');

if (!process.versions.electron) {
  const temp = fs.realpathSync.native(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(temp, 'pacer-figures-'));
  const env = { ...process.env, PACER_FIGURES: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = spawnSync(require('electron'), [
      '--user-data-dir=' + profile, '--force-device-scale-factor=1', '--lang=en-US', __filename,
    ], { env, windowsHide: true, stdio: 'inherit', timeout: 60000 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
    assert.ok(fs.existsSync(path.join(profile, 'completed')));
  } finally {
    if (path.dirname(fs.realpathSync.native(profile)) === temp && /^pacer-figures-[\w-]{6}$/.test(path.basename(profile))) {
      fs.rmSync(profile, { recursive: true, maxRetries: 5 });
    }
  }
} else {
  const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
  const profile = app.commandLine.getSwitchValue('user-data-dir');
  assert.ok(profile && profile === process.env.PACER_FIGURES);
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  // The fictional week is fixed. Give each page the same clock before its own
  // scripts run. Otherwise the readings look stale. Only these test windows change.
  async function setClock(win, now) {
    await win.loadURL('about:blank');
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Page.enable');
    await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
      source: '{const Real=Date,at=' + now + ';globalThis.Date=class extends Real{' +
        'constructor(...a){super(...(a.length?a:[at]))}static now(){return at}};}',
    });
  }
  function windowFor(width, height, desktop = false) {
    const win = new BrowserWindow({ width, height, useContentSize: true, frame: false, show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
        backgroundThrottling: false, ...(desktop ? { preload: path.join(runtime, 'preload.cjs') } : {}) } });
    const run = text => win.webContents.executeJavaScript(text);
    async function waitFor(condition) {
      for (let i = 0; i < 100; i++) {
        if (await run(condition)) return;
        await pause(50);
      }
      throw Error('Missing documentation view ' + condition);
    }
    async function capture(name) {
      await run('document.fonts.ready.then(()=>true)');
      // A hidden window can return its previous frame. A resize forces a new one.
      win.setContentSize(width + 1, height);
      await pause(100);
      win.setContentSize(width, height);
      await pause(500);
      const image = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      assert.deepEqual(image.getSize(), { width, height });
      fs.writeFileSync(path.join(output, name + '.png'), image.toPNG());
    }
    return { win, run, waitFor, capture };
  }
  async function generate() {
    fs.mkdirSync(output, { recursive: true });
    nativeTheme.themeSource = 'dark';
    const { dashboard, settings, report, now } = require('../tests/fixtures/example-week.cjs').week();
    const desk = windowFor(1600, 900, true);
    await setClock(desk.win, now);
    const wizard = require('../build/app/setup-window.cjs')({
      dashboard: () => desk.win, hotkeys: { suspend() {}, available: () => true }, resumeKeys() {},
      getSettings: () => ({ ...settings, theme: 'dark', agentInfo: {
        detected: settings.agents.clients, connected: settings.agents.clients, report } }),
      apply() { throw Error('Documentation must never save settings'); }, check: async () => 'connected',
    });
    const ready = new Promise(resolve => ipcMain.once('strip-ready', resolve));
    await desk.win.loadFile(path.join(runtime, 'fullscreen.html'));
    await Promise.race([ready, pause(2500)]);
    desk.win.webContents.send('strip-state', { dashboard, now, schedule: settings.schedule,
      fullscreen: { active: true, theme: 'dark' }, checks: {} });
    await desk.waitFor('document.querySelectorAll("polyline.actual").length >= 3');
    await desk.capture('dashboard');
    await desk.run('document.querySelector("button[aria-label=\\"Local agents\\"]").click()');
    await desk.waitFor('!!document.getElementById("preview-fast")');
    await desk.run('document.getElementById("preview-fast").click()');
    await desk.waitFor('document.getElementById("advice").innerText.includes("One agent at a time")');
    await desk.capture('agents');
    desk.win.destroy();

    const net = { name: 'Example', address: '127.0.0.1', netmask: '255.0.0.0' };
    const share = require('../build/app/mobile/mobile-share.cjs').create({
      dashboard: () => dashboard, getNetworks: () => [net], now: () => now,
    });
    const phone = windowFor(390, 844);
    try {
      await setClock(phone.win, now);
      const state = await share.start(net.address, { pair: true });
      await phone.win.loadURL(state.url);
      await phone.run('Object.defineProperty(document,"hidden",{configurable:true,get:()=>false});document.dispatchEvent(new Event("visibilitychange"));true');
      await phone.waitFor('document.querySelectorAll("[data-limit]").length === 7');
      await phone.waitFor('document.querySelectorAll("polyline.actual").length >= 3');
      await phone.capture('phone');
    } finally {
      phone.win.destroy();
      await share.stop();
    }
    fs.writeFileSync(path.join(profile, 'completed'), 'ok');
    console.log('Wrote dashboard, agents and phone examples to artifacts/screenshots');
  }
  app.whenReady().then(generate).then(() => app.exit(0), error => {
    console.error(error.message);
    app.exit(1);
  });
}
