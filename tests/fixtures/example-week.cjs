'use strict';
// A made-up Wednesday. The CLI, phone and desktop all receive the same readings.
const { fixture } = require('./weighted-fixtures.cjs');
const series = require('../../build/app/pace/weekly-series.js');
const { preset } = require('../../build/app/ui/pace-guide.cjs');
const { report } = require('../../build/app/agents/agent-export.cjs');
const { defaults } = require('../../build/app/settings/setup.cjs');

const now = Date.parse('2026-12-16T21:00:00Z');
const schedule = preset('workhours', 'America/Los_Angeles');
const hour = 3600000;
const iso = ms => new Date(ms).toISOString();
const agents = { ...defaults().agents, enabled: true, clients: ['codex', 'claude'],
  alerts: true, allowed: ['Codex', 'Claude', 'Gemini'], warnAhead: 5, reserve: 10, maxWorkers: 4 };
const examples = [
  // Cumulative readings at the end of each workday and at 1 PM on Wednesday.
  ['Codex', [21, 45, 60], 31, 20],
  ['Claude', [12, 31, 52, 58], 76, 145],
  ['Gemini', [13, 23, 35, 40, 49], 63, 80],
];

function example([name, levels, shortLeft, minutes]) {
  const row = fixture(name === 'Codex' ? name : 'Claude', 'weighted', now);
  row.name = name;
  const weekly = row.windows[0];
  const start = now - ([0, 0, 0, 2, 5, 6][levels.length] * 24 + 4) * hour;
  const startAt = iso(start), resetAt = iso(start + 7 * 24 * hour);
  const slot = name === 'Codex' ? 'primary' : 'seven_day';
  const limitId = name === 'Gemini' ? 'gemini' : weekly.limitId;
  const source = name === 'Gemini' ? 'Google Antigravity CLI usage' : weekly.source;
  const used = levels.at(-1), baseline = levels.at(-2), spent = used - baseline;
  const allowance = (100 - baseline) / (6 - levels.length);
  const template = { limitId, slot, startAt, resetAt, startInferred: true, source };
  const samples = [];
  let total = 0;
  for (let t = start, day = 0; t <= now; t += hour / 4) {
    const workday = ![0, 6].includes(new Date(t - 8 * hour).getUTCDay());
    const elapsed = (t - start) / hour % 24;
    if (workday && elapsed <= 8) {
      const from = levels[day - 1] || 0;
      const fraction = Math.min(1, elapsed / (day === levels.length - 1 ? 4 : 8));
      const wave = Math.sin(fraction * Math.PI * 4) * 0.055;
      total = Math.max(total, Math.round(from + (levels[day] - from) * (fraction - wave)));
      if (elapsed === 8) day++;
    }
    samples.push({ ...template, usedPercent: total, observedAt: iso(t) });
  }
  Object.assign(weekly, template, { used, remaining: 100 - used, observedAt: iso(now),
    weeklySamples: samples, weeklyCycle: series.cycle(name, samples.at(-1), schedule) });
  Object.assign(weekly.budget, { today: allowance - spent, usedToday: spent, allocation: allowance,
    baselineUsed: baseline, periodEnd: iso(now + 4 * hour), basis: 'morning reading' });
  row.settings = schedule;
  row.collection = { state: 'connected', sourceObservedAt: iso(now) };
  row.observedAt = iso(now);
  const short = structuredClone(fixture('Claude', 'weighted', now).windows[1]);
  const end = now + minutes * 60000;
  Object.assign(short, { limitId, slot: name === 'Codex' ? 'secondary' : 'five_hour',
    observedAt: iso(now), startAt: iso(end - 5 * hour), resetAt: iso(end), used: 100 - shortLeft, remaining: shortLeft });
  if (name === 'Claude') {
    const fable = row.windows[2];
    Object.assign(fable, { used: 28, remaining: 72, resetAt: iso(now + 21 * hour) });
    row.windows = [weekly, short, fable];
  } else row.windows = [weekly, short];
  if (name === 'Codex') row.manualResets = { verified: true, source: 'example', status: 'available',
    observedAt: iso(now), remaining: 2, credits: [] };
  return row;
}
function week() {
  const dashboard = examples.map(example);
  const settings = { ...defaults(), completed: true, providers: dashboard.map(p => p.name), schedule, agents };
  return { dashboard, settings, now, report: report(dashboard, agents, now) };
}
module.exports = { week };
