'use strict';
// Shared helpers for the plan tests in this folder.
const P = require('../../public/plan.js');
const SEED = require('../../exercises.seed');

const EX = Object.fromEntries(SEED.map((e) => [e.slug, e]));
const TODAY = new Date(2026, 11, 7); // a Monday, so plans start today

/** A plan state with no races unless given, starting TODAY. */
function makeState({ settings = {}, races = [], weeks = {} } = {}) {
  const s = P.defaults(TODAY);
  Object.assign(s.settings, settings);
  s.races = races;
  s.weeks = weeks;
  return s;
}
/** A race on the given weekday (0 = Monday) of the given plan week (0-based). */
function race(week, { weekday = 6, dist = 'Marathon', priority = 'A', name = 'Test race' } = {}) {
  return { id: 'r' + week + dist + priority, name, dist, priority, date: P.iso(P.addDays(TODAY, week * 7 + weekday)) };
}
const phases = (plan) => plan.map((w) => w.phase);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const daysOf = (state, plan, i) => P.sessions(plan[i], { state, plan, exercises: EX });

module.exports = { P, SEED, EX, TODAY, makeState, race, phases, sum, daysOf };
