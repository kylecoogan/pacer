'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../../build/app/providers/provider-readings.cjs');
const { History } = require('../../build/app/usage/weekly-history-store.cjs');
const Series = require('../../build/app/pace/weekly-series.js');
const Orbit = require('../../build/app/ui/orbit-model.cjs');
const Mobile = require('../../src/ui/companion-model.cjs');
const { snapshot } = require('../../build/app/mobile/phone-display.cjs');
const { report } = require('../../build/app/agents/agent-export.cjs');
const { plan } = require('../../build/app/agents/agent-advice.cjs');
const { raw, schedule } = require('../fixtures/reset-fixtures.cjs');

const day = 86400000;
const refill = Date.parse('2026-09-16T08:00:00Z');
const end = refill + 2 * day;
const settings = { enabled: true, allowed: ['Claude'], warnAhead: 5 };
const observe = (store, at, used) => store.update('Claude', raw('Claude', at, end, used), at).dashboard;
const open = (history = new History(), hours = schedule) => new Store({ history, schedule: hours, weekdayWeights: true });

test('two remaining workdays after a full Claude refill agree across desktop, phone and agent advice', () => {
  const history = new History(), store = open(history);
  observe(store, refill - 60000, 98);
  const fresh = observe(store, refill, 0);
  const guide = Series.view(fresh, refill);
  assert.equal(guide.delta, 0);
  assert.equal(guide.end, end);
  assert.equal(guide.points.length, 2, 'keep the genuine pre-refill reading');
  assert.equal(guide.segments.length, 2, 'never draw a line across the refill');
  assert.equal(Series.idealAt(guide.plan, end), 100);
  assert.equal(Orbit.view(fresh, refill).today, 50);

  const now = refill + day;
  const dashboard = observe(open(history), now, 60);
  const desktop = Orbit.view(dashboard, now);
  const graph = Orbit.graphRows(desktop, now);
  const provider = snapshot([dashboard], now).providers[0];
  const phone = Mobile.account(provider, now, false);
  const advice = plan(report([dashboard], settings, now), { provider: 'Claude' }, now);
  assert.equal(graph.planned, 50);
  assert.equal(graph.delta, 10);
  assert.equal(Mobile.series(provider).delta, 10);
  assert.equal(phone.week, 40);
  assert.equal(phone.today, 40);
  assert.equal(desktop.today, 40);
  assert.equal(advice.reason, 'ahead-of-plan');
  assert.equal(advice.providers[0].aheadBy, 10);
  assert.equal(advice.providers[0].resetAt, new Date(end).toISOString());
});

function claudeReport(at, shared, fable, fableEnd = end) {
  // Windows serves the current windows without a raw observations array.
  const result = raw('Claude', at, end, shared);
  const f = raw('Claude', at, fableEnd, fable).windows[0];
  f.slot = f.pace.latest.slot = 'seven_day_fable';
  f.budget = null;
  result.windows.push(f);
  delete result.observations;
  return result;
}

test('a same-deadline Fable refill keeps non-Fable spending and apportions only the actual balance', () => {
  const history = new History();
  const update = (at, shared, fable) => open(history).update('Claude', claudeReport(at, shared, fable), at).dashboard;
  update(refill - 300000, 55, 80);
  const fresh = update(refill, 15, 0);
  const view = Series.view(fresh, refill);
  assert.equal(view.expected, 15);
  assert.equal(view.delta, 0);
  assert.equal(view.plan.start, refill);
  assert.equal(view.end, end);
  assert.equal(Series.idealAt(view.plan, end), 100);
  assert.equal(Series.allowanceDays(view, refill).days.at(-1).allowance, 42.5);
  const initial = Orbit.view(fresh, refill);
  assert.equal(initial.week, 85);
  assert.equal(initial.fable.remaining, 100);
  assert.equal(initial.today, 42.5);
  const now = refill + 7 * 3600000;
  const current = update(now, 40, 5);
  const account = Orbit.view(current, now);
  const desktop = Orbit.graphRows(account, now);
  const mobile = snapshot([current], now).providers[0];
  const agent = report([current], settings, now).accounts[0];
  assert.equal(account.used, 25);
  assert.equal(account.today, 17.5);
  assert.equal(desktop.planned, 36.25);
  assert.equal(desktop.delta, 3.75);
  assert.equal(agent.delta, 3.75);
  assert.equal(agent.todayLeft, 17.5);
  assert.equal(agent.fable.left, 95);
  assert.equal(Mobile.account(mobile, now, false).today, 17.5);
  assert.equal(Mobile.series(mobile).delta, 3.75);
  assert.equal(mobile.allowances.days.find(d => d.current).actual.used, 25);
  assert.equal(current.windows[0].fixed.gap, 3.75);
  // Fable has its own denominator. Its fresh 100% is paced over 28 hours.
  assert.equal(current.windows[1].fixed.elapsedPercent, 25);
  assert.equal(current.windows[1].fixed.gap, -20);
});

test('corrections, unpaired drops and independent Fable windows do not restart the shared guide', () => {
  for (const [before, after] of [
    [[1, 2], [0, 0]],
    [[23, 30], [22, 29]],
    [[80, 85], [30, 85]],
    [[80, 85], [30, 0, end + day]],
    [[80, 85], [80, 0]]
  ]) {
    const store = open();
    store.update('Claude', claudeReport(refill - 300000, ...before), refill - 300000);
    const result = store.update('Claude', claudeReport(refill, ...after), refill);
    const weekly = Series.view(result.dashboard, refill);
    assert.equal(weekly.refill, null);
    assert.equal(weekly.plan.start, end - 7 * day);
  }
});

test('a refill does not override stale, conflicting or expired readings', () => {
  const store = open();
  observe(store, refill - 300000, 88);
  const good = observe(store, refill, 0);
  for (const at of [refill + 16 * 60000, end]) {
    assert.equal(Orbit.view(good, at).today, null);
    assert.equal(Mobile.account(snapshot([good], at).providers[0], at, false).today, null);
    assert.equal(plan(report([good], settings, at), { provider: 'Claude' }, at).action, 'verify');
  }
  // A contradictory receipt can be rejected as an incomplete update.
  // The prior snapshot remains for history only, without live advice.
  const rejected = observe(store, refill, 88);
  assert.equal(Orbit.view(rejected, refill).today, null);
  assert.equal(plan(report([rejected], settings, refill), { provider: 'Claude' }, refill).action, 'verify');

  const batch = raw('Claude', refill, end, 0);
  batch.observations.unshift(raw('Claude', refill, end, 88).observations[0]);
  const conflict = store.update('Claude', batch, refill).dashboard;
  const graph = Series.view(conflict, refill);
  assert.equal(graph.refill, null);
  assert.equal(graph.delta, null);
  assert.equal(Orbit.view(conflict, refill).today, null);
});

test('restored collector evidence survives a restart and shows the first reading, never a guessed click time', () => {
  const rows = [];
  for (const [time, shared, fable] of [[refill - 300000, 65, 90], [refill, 20, 0], [refill + 60000, 20, 0]]) {
    rows.push(...claudeReport(time, shared, fable).windows.map(w => w.pace.latest));
  }
  const archive = new Map([['quota', JSON.stringify({ history: rows })]]);
  const io = {
    statSync(name) {
      if (!archive.has(name)) throw Object.assign(Error('Missing'), { code: 'ENOENT' });
      return { size: Buffer.byteLength(archive.get(name)) };
    },
    readFileSync: name => archive.get(name),
    mkdirSync() {},
    writeFileSync: (name, data) => archive.set(name, data),
    renameSync(from, to) { archive.set(to, archive.get(from)); archive.delete(from); }
  };
  const first = open(new History({ file: 'week', claudeFile: 'quota', io }));
  const now = refill + 7 * 3600000;
  first.update('Claude', claudeReport(now, 41, 4), now);
  const restored = open(new History({ file: 'week', io }));
  const current = restored.update('Claude', claudeReport(now, 41, 4), now).dashboard;
  const graph = Orbit.graphRows(Orbit.view(current, now), now);
  const phone = snapshot([current], now).providers[0];
  assert.equal(graph.delta, 1);
  assert.deepEqual(graph.refill, { at: refill, used: 20 });
  assert.deepEqual(Mobile.series(phone).refill, graph.refill);
  assert.doesNotMatch(JSON.stringify(phone), /fableUsedPercent|claude-shared|Official Claude Code/);
  assert.match(Orbit.refillNote(graph.refill, 'UTC'), /80%/);
  assert.match(Orbit.refillNote(graph.refill, 'UTC'), /first seen/i);
  assert.equal(Orbit.refillNote(null, 'UTC'), '');
});

test('the projected burn after a refill uses only new spending and scheduled hours', () => {
  const store = open();
  store.update('Claude', claudeReport(refill - 300000, 75, 80), refill - 300000);
  const start = store.update('Claude', claudeReport(refill, 35, 0), refill).dashboard.windows[0];
  assert.equal(start.fixed.projectedUsedAtReset, null);
  const now = refill + 7 * 3600000;
  const later = store.update('Claude', claudeReport(now, 49, 10), now).dashboard.windows[0];
  // Fourteen points used in seven hours. Another 21 scheduled hours at this rate adds 42.
  assert.equal(later.fixed.projectedUsedAtReset, 91);
  assert.equal(later.fixed.totalHours, 28);
  assert.equal(later.fixed.elapsedHours, 7);
  assert.equal(later.fixed.remainingHours, 21);
});
