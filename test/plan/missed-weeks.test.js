'use strict';
// Plan tests: Missed weeks, fresh starts after a break, and finished weeks kept as they were.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { P, EX, TODAY, makeState, race } = require('./helpers');

describe('missed weeks: hold or reduce, never catch up', () => {
  const later = P.addDays(TODAY, 20 * 7); // "today" for these tests: 20 weeks in
  const plan = (weeks, extra = {}) => P.genPlan(makeState({ settings: { baseVol: 20, longRun: 8 }, races: [race(30, { dist: 'Half marathon' })], weeks, ...extra }), { today: later });
  const normal = plan({});

  test('nothing changes if you don’t log anything', () => {
    assert.deepEqual(plan({}).map((w) => w.vol), normal.map((w) => w.vol));
  });

  test('a small shortfall (75% or more of plan) changes nothing', () => {
    const p = plan({ 5: { actual: Math.ceil(normal[5].vol * 0.8) } });
    assert.deepEqual(p.map((w) => w.vol), normal.map((w) => w.vol));
  });

  test('one short week: the next week holds at your last full week instead of rising', () => {
    const p = plan({ 5: { actual: 8 } });
    assert.ok(p[5].short);
    assert.ok(p[6].held);
    assert.equal(p[6].held.reduced, false);
    assert.equal(p[6].vol, normal[4].vol, 'repeats week 5, the last full week');
    assert.ok(p[6].vol < normal[6].vol);
    assert.equal(p[6].held.wouldBe, normal[6].vol);
  });

  test('missed km are never added back later', () => {
    const p = plan({ 5: { actual: 0 } });
    for (let i = 6; i < 26; i++) assert.ok(p[i].vol <= normal[i].vol, `week ${i}`);
  });

  test('two or more short weeks in a row: steps back to 80% of the last full week, then builds again', () => {
    const p = plan({ 5: { actual: 0 }, 6: { actual: 4 } });
    assert.ok(p[7].held.reduced);
    assert.equal(p[7].held.missedWeeks, 2);
    const nextFull = p.slice(7).find((w) => !w.cutback && ['base', 'build', 'peak'].includes(w.phase));
    assert.equal(nextFull.vol, Math.round(normal[4].vol * 0.8));
    assert.ok(p[12].vol > nextFull.vol, 'builds again');
  });

  test('the long run steps back too', () => {
    const p = plan({ 5: { actual: 0 }, 6: { actual: 0 } });
    const nextFull = p.slice(7).find((w) => !w.cutback);
    assert.ok(nextFull.longRun <= normal[4].longRun * 0.8 + 0.5);
  });

  test('races are rechecked: lost time can make a race too soon', () => {
    const tight = (weeks) => P.genPlan(makeState({ settings: { baseVol: 20, longRun: 8 }, races: [race(18, { dist: 'Half marathon' })], weeks }), { today: later });
    assert.ok(!tight({}).raceTargets['r18Half marathonA'].short);
    assert.ok(tight({ 6: { actual: 0 }, 7: { actual: 0 }, 9: { actual: 0 }, 10: { actual: 0 } }).raceTargets['r18Half marathonA'].short);
  });

  test('a week that hasn’t finished yet isn’t judged', () => {
    const p = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(30, { dist: 'Half marathon' })], weeks: { 5: { actual: 3 } } }), { today: P.addDays(TODAY, 5 * 7 + 3) });
    assert.ok(!p[5].short);
    assert.ok(!p[6].held);
  });

  test('“Keep the plan as it was” undoes the hold for that week', () => {
    const p = plan({ 5: { actual: 8 }, 6: { keepPlan: true } });
    assert.ok(!p[6].held);
    assert.ok(p[6].holdSkipped);
    assert.equal(p[6].vol, normal[6].vol);
  });

  test('a week you set by hand keeps your number', () => {
    const p = plan({ 5: { actual: 8 }, 6: { override: 40 } });
    assert.equal(p[6].vol, 40);
  });

  test('race weeks, tapers and recovery aren’t judged', () => {
    const p = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(10, { dist: '10K' })], weeks: { 9: { actual: 0 }, 10: { actual: 0 }, 11: { actual: 0 } } }), { today: later });
    assert.ok(!p[9].short && !p[10].short && !p[11].short);
    assert.ok(!p[12].held);
  });
});

describe('marking a week as missed', () => {
  const now = P.addDays(TODAY, 3 * 7); // "today": week 4 of the plan
  const plan = (weeks) => P.genPlan(makeState({ settings: { baseVol: 20, longRun: 8 }, races: [race(30, { dist: 'Half marathon' })], weeks }), { today: now });
  const normal = plan({});

  test('a future week marked missed counts straight away: the week after holds', () => {
    const p = plan({ 12: { missed: true, actual: 0 } });
    assert.ok(p[12].short && p[12].short.missed);
    assert.ok(p[13].held);
    assert.ok(p[13].vol < normal[13].vol);
  });

  test('the current week marked missed counts too', () => {
    const p = plan({ 3: { missed: true, actual: 0 } });
    assert.ok(p[3].short);
    assert.ok(p[4].held);
  });

  test('a low number typed into a week that isn’t over waits until it ends', () => {
    const p = plan({ 12: { actual: 0 } });
    assert.ok(!p[12].short);
    assert.ok(p[12].shortSoFar);
    assert.ok(!p[13].held);
  });

  test('undoing (no longer missed) puts the plan back', () => {
    assert.deepEqual(plan({ 12: {} }).map((w) => w.vol), normal.map((w) => w.vol));
  });
});

describe('missed weeks with no race ahead', () => {
  const now = P.addDays(TODAY, 30 * 7);
  const at = (w) => P.iso(P.addDays(TODAY, w * 7));
  const plan = (weeks, extra = {}) => P.genPlan(P.normalize({ settings: { start: P.iso(TODAY), baseVol: 20, longRun: 8, days: 4 }, races: [], weeks, ...extra }), { today: now });
  const full = (p, from, to) => p.slice(from, to).filter((w) => !w.cutback);

  test('after missed weeks, volume rebuilds to where it was, then holds there', () => {
    const p = plan({ [at(4)]: { missed: true, actual: 0 }, [at(5)]: { missed: true, actual: 0 }, [at(6)]: { missed: true, actual: 0 } });
    assert.ok(Math.min(...full(p, 5, 9).map((w) => w.vol)) < 20, 'drops after the missed weeks');
    assert.ok(full(p, 14, 30).every((w) => w.vol === 20), 'back to 20 and holding');
    assert.ok(p.every((w) => w.vol <= 20), 'never above where it was');
  });

  test('the rebuild is gentle: at most 10% a week', () => {
    const p = plan({ [at(4)]: { missed: true, actual: 0 }, [at(5)]: { missed: true, actual: 0 } });
    const f = full(p, 6, 20);
    for (let i = 1; i < f.length; i++) assert.ok(f[i].vol <= Math.round(f[i - 1].vol * 1.1) + 1, `${f[i - 1].vol} then ${f[i].vol}`);
  });

  test('the long run comes back too', () => {
    const p = plan({ [at(4)]: { missed: true, actual: 0 }, [at(5)]: { missed: true, actual: 0 } });
    assert.ok(full(p, 6, 8).some((w) => w.longRun < 8));
    assert.ok(full(p, 20, 30).every((w) => w.longRun === 8));
  });

  test('after a fresh start, it holds at the fresh start’s level and rebuilds to that', () => {
    const p = plan({ [at(14)]: { missed: true, actual: 0 }, [at(15)]: { missed: true, actual: 0 } }, { restarts: [{ from: at(10), baseVol: 15, longRun: 6 }] });
    assert.ok(full(p, 25, 30).every((w) => w.vol === 15));
  });
});

describe('starting again after a break or injury', () => {
  const at = (w) => P.iso(P.addDays(TODAY, w * 7));
  const build = (restarts) => P.genPlan(P.normalize({
    settings: { start: P.iso(TODAY), baseVol: 30, longRun: 12 },
    races: [{ id: 'h', name: 'Half', date: P.iso(P.addDays(TODAY, 40 * 7 + 6)), dist: 'Half marathon', priority: 'A' }],
    restarts,
  }), { today: TODAY });
  const normal = build([]);

  test('from that week, the plan builds from the running entered then', () => {
    const plan = build([{ from: at(12), baseVol: 15, longRun: 6 }]);
    assert.ok(plan[12].restart);
    const first = plan.slice(12).find((w) => !w.cutback);
    assert.equal(first.vol, 15);
    assert.ok(first.longRun <= 7);
    assert.ok(plan[20].vol > 15, 'and builds again');
  });

  test('earlier weeks stay as they were', () => {
    const plan = build([{ from: at(12), baseVol: 15, longRun: 6 }]);
    assert.deepEqual(plan.slice(0, 12).map((w) => w.vol), normal.slice(0, 12).map((w) => w.vol));
  });

  test('races are rechecked from the fresh start', () => {
    const plan = build([{ from: at(30), baseVol: 10, longRun: 5 }]);
    assert.ok(plan.raceTargets.h.short);
    assert.ok(!normal.raceTargets.h.short);
  });

  test('one fresh start per week (the latest), kept in date order; junk dropped', () => {
    const s = P.normalize({ restarts: [{ from: '2027-03-03', baseVol: 20, longRun: 8 }, { from: '2027-01-04', baseVol: 10, longRun: 5 }, { from: '2027-03-01', baseVol: 25, longRun: 9 }, { from: 'soon', baseVol: 5, longRun: 2 }, { from: '2027-05-03', baseVol: 0, longRun: 3 }] });
    assert.deepEqual(s.restarts.map((r) => [r.from, r.baseVol]), [['2027-01-04', 10], ['2027-03-01', 25]]);
  });

  test('what the plan is building from now: the latest fresh start so far, or the original start', () => {
    const state = P.normalize({ settings: { start: '2026-12-07', baseVol: 30, longRun: 12 }, restarts: [{ from: '2027-02-01', baseVol: 18, longRun: 7 }, { from: '2027-09-06', baseVol: 22, longRun: 8 }] });
    assert.deepEqual(P.currentStart(state, new Date(2027, 0, 10)), { from: '2026-12-07', baseVol: 30, longRun: 12, restart: false });
    assert.deepEqual(P.currentStart(state, new Date(2027, 4, 10)), { from: '2027-02-01', baseVol: 18, longRun: 7, restart: true });
  });
});

describe('finished weeks keep the plan they had', () => {
  const now = P.addDays(TODAY, 10 * 7 + 2); // "today": a Wednesday, 10 weeks in
  const base = () => P.normalize({
    settings: { start: P.iso(TODAY), baseVol: 25, longRun: 9 },
    races: [{ id: 'h', name: 'Half', date: P.iso(P.addDays(TODAY, 20 * 7 + 6)), dist: 'Half marathon', priority: 'A' }],
  });
  // Freeze what's finished, the way the app does when it loads.
  function freeze(state) {
    const plan = P.genPlan(state, { exercises: EX, today: now });
    for (const w of P.weeksToFreeze(plan, state, now)) {
      state.weeks[P.weekKey(w)] = { ...(state.weeks[P.weekKey(w)] || {}), frozen: P.freezeWeek(w, { state, plan, exercises: EX }) };
    }
    return state;
  }

  test('only weeks that have ended are saved', () => {
    const state = base();
    const plan = P.genPlan(state, { exercises: EX, today: now });
    assert.deepEqual(P.weeksToFreeze(plan, state, now).map((w) => w.i), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  test('a snapshot has the phase, distance, long run and every day', () => {
    const state = freeze(base());
    const fz = state.weeks[P.iso(P.addDays(TODAY, 5 * 7))].frozen;
    assert.ok(P.isFrozen(fz));
    assert.equal(fz.days.length, 7);
    assert.ok(fz.days.some((d) => d.extras && d.extras.some((e) => e.slug === 'strength')));
  });

  test('changing a race afterwards doesn’t rewrite finished weeks', () => {
    const state = freeze(base());
    const before = P.genPlan(state, { exercises: EX, today: now });
    state.races[0].date = P.iso(P.addDays(TODAY, 12 * 7 + 6)); state.races[0].dist = '10K';
    state.settings.days = 3;
    const after = P.genPlan(state, { exercises: EX, today: now });
    for (let i = 0; i < 10; i++) {
      assert.equal(after[i].vol, before[i].vol, `week ${i}`);
      assert.equal(after[i].phase, before[i].phase, `week ${i}`);
      assert.deepEqual(P.sessions(after[i], { state, plan: after, exercises: EX }).map((d) => [d.slug, d.dist]),
        P.sessions(before[i], { state, plan: before, exercises: EX }).map((d) => [d.slug, d.dist]), `week ${i} days`);
    }
    assert.notEqual(after[11].phase, before[11].phase, 'later weeks do change');
  });

  test('without snapshots, the same change would have rewritten them', () => {
    const state = base();
    const before = P.genPlan(state, { exercises: EX, today: now });
    state.settings.days = 3;
    state.races[0].date = P.iso(P.addDays(TODAY, 12 * 7 + 6));
    const after = P.genPlan(state, { exercises: EX, today: now });
    assert.ok(after.slice(0, 10).some((w, i) => w.phase !== before[i].phase || w.vol !== before[i].vol));
  });

  test('the weeks after carry on from the finished ones, without a jump', () => {
    const state = freeze(base());
    const plan = P.genPlan(state, { exercises: EX, today: now });
    const lastFull = plan.slice(0, 10).filter((w) => !w.cutback && ['base', 'build', 'peak'].includes(w.phase)).pop();
    const next = plan.slice(10).find((w) => !w.cutback && ['base', 'build', 'peak'].includes(w.phase));
    assert.ok(next.vol >= lastFull.vol && next.vol <= Math.round(lastFull.vol * 1.25) + 1, `${lastFull.vol} then ${next.vol}`);
  });

  test('finished weeks’ days can’t be edited, swapped or added to', () => {
    const state = freeze(base());
    const k = P.iso(P.addDays(TODAY, 3 * 7));
    state.weeks[k] = { ...state.weeks[k], dist: { 1: 30 }, swaps: { 2: 'fartlek' }, extras: { 3: [{ slug: 'cross-training' }] }, override: 99 };
    const plan = P.genPlan(state, { exercises: EX, today: now });
    const days = P.sessions(plan[3], { state, plan, exercises: EX });
    assert.equal(plan[3].vol, state.weeks[k].frozen.vol);
    assert.ok(days.every((d) => !d.editable));
    assert.deepEqual(days.map((d) => [d.slug, d.dist]), state.weeks[k].frozen.days.map((d) => [d.slug, d.dist]));
  });

  test('logs on finished weeks still count: a missed week still holds the next one', () => {
    const state = freeze(base());
    state.weeks[P.iso(P.addDays(TODAY, 9 * 7))].actual = 0;
    const plan = P.genPlan(state, { exercises: EX, today: now });
    assert.ok(plan[9].short);
    assert.ok(plan.slice(10).find((w) => ['base', 'build', 'peak'].includes(w.phase)).held);
  });

  test('damaged snapshots are ignored', () => {
    const state = base();
    state.weeks[P.iso(TODAY)] = { frozen: { phase: 'nap', vol: 'x', days: [] } };
    const plan = P.genPlan(state, { exercises: EX, today: now });
    assert.ok(!plan[0].frozen);
  });
});
