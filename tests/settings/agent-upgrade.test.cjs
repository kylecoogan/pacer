'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { app, windows } = require('../../tools/runtime.cjs');

test('existing Claude Code hooks still reach the packaged CLI through their original path', t => {
  assert.ok(windows.includes('agent-cli.cjs'), 'Installed hooks refer to resources/app/agent-cli.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pacer-hook-example-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = Date.now(), file = path.join(dir, 'report.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 1, updatedAt: now,
    preferences: { enabled: true, alerts: true, allowed: ['Claude'], whenFast: 'slow', warnAhead: 5, reserve: 10, maxWorkers: 4 },
    accounts: [{ name: 'Claude', state: 'ready', observedAt: now, weekLeft: 40, resetAt: now + 4 * 86400000,
      todayLeft: 3.33, budget: 18.33, dayEnds: now + 4 * 3600000, delta: 10,
      session: { left: 31, resetAt: now + 1200000, observedAt: now } }],
  }));
  const call = (...args) => {
    const r = spawnSync(process.execPath, [path.join(app, 'agent-cli.cjs'), ...args], {
      cwd: dir, windowsHide: true, encoding: 'utf8', input: '{}',
      env: { ...process.env, HOME: dir, USERPROFILE: dir, PACER_STATUS_FILE: file },
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const hook = call('hook', '--host', 'claude').hookSpecificOutput;
  assert.equal(hook.hookEventName, 'UserPromptSubmit');
  assert.match(hook.additionalContext, /40% week left.*10 points above plan[\s\S]*1\. Do more now[\s\S]*Slow down/);
  const plan = call('plan', '--mode', 'autonomous', '--provider', 'Claude', '--workers', '4', '--json');
  assert.deepEqual([plan.action, plan.workers], ['slow', 1]);
});
