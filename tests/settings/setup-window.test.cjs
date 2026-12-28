'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const app = path.resolve(__dirname, '../../build/app');
const Setup = require('../../build/app/settings/setup.cjs');

// Stand in for Electron so that a test can send the window events macOS sends.
function open(t) {
  let handler;
  const load = Module._load;
  t.mock.method(Module, '_load', function mocked(name, ...rest) {
    if (name !== 'electron') return load.call(this, name, ...rest);
    return { BrowserWindow: class {}, shell: {}, screen: {}, ipcMain: { handle(_channel, fn) { handler = fn; } } };
  });
  const file = path.join(app, 'setup-window.cjs');
  delete require.cache[file];
  const url = pathToFileURL(path.join(app, 'fullscreen.html')).href;
  const wc = Object.assign(new EventEmitter(), { mainFrame: { url } });
  const owner = Object.assign(new EventEmitter(), { webContents: wc, visible: true, isDestroyed: () => false, isVisible() { return this.visible; } });
  const state = { active: true, resumed: 0, saves: 0, checks: [] };
  const value = { ...Setup.defaults(), providers: ['Claude'] };
  const controller = require(file)({
    dashboard: () => state.active ? owner : null, getSettings: () => value,
    hotkeys: { suspend() {}, available: () => true }, resumeKeys() { state.resumed++; },
    async apply() { state.saves++; }, async check(name) { state.checks.push(name); return 'connected'; },
  });
  const call = (method, input) => handler({ sender: wc, senderFrame: wc.mainFrame }, method, input);
  return { call, owner, wc, state, value, controller };
}

test('a covered macOS window keeps its settings open for save, connect and return', async t => {
  const { call, owner, state, value, controller } = open(t);
  await call('init');
  // Another window, a Space or fullscreen covers Pacer. It is still visible to the app.
  owner.emit('hide');
  assert.equal(controller.editing, true);
  assert.equal(state.resumed, 0, 'Shortcuts stay off while the form is open');
  assert.equal(await call('connect', 'Claude'), 'connected');
  owner.emit('hide');
  assert.deepEqual(await call('save', value), { saved: true });
  assert.equal(state.saves, 1);
  assert.equal(controller.editing, false);
  await call('init');
  owner.emit('hide');
  await call('cancel');
  assert.equal(controller.editing, false);
});
test('leaving the dashboard or losing its page still ends the settings session', async t => {
  for (const leave of [s => { s.state.active = false; s.owner.emit('hide'); }, s => s.wc.emit('render-process-gone'),
    s => s.wc.emit('did-start-loading'), s => s.wc.emit('destroyed')]) {
    const session = open(t);
    await session.call('init');
    session.owner.emit('hide');
    leave(session);
    assert.equal(session.controller.editing, false);
    assert.equal(session.state.resumed, 1);
    session.state.active = true;
    await assert.rejects(session.call('save', session.value), /Open settings first/);
    assert.equal(session.state.saves, 0);
    for (const item of ['hide', 'render-process-gone', 'did-start-loading', 'destroyed']) {
      assert.equal(session.owner.listenerCount(item) + session.wc.listenerCount(item), 0, item);
    }
  }
});
test('Dashboard and Cancel return even when no settings session is left', async t => {
  const { call, wc, state } = open(t);
  await call('init');
  wc.emit('did-start-loading');
  assert.equal(await call('cancel'), undefined);
  for (const method of ['save', 'connect', 'detect', 'key-test', 'help', 'login']) {
    await assert.rejects(call(method, 'Claude'), /Open settings first/);
  }
  assert.deepEqual(state.checks, []);
});
