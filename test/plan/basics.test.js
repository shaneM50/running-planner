'use strict';
// Plan tests: Date helpers, defaults, the plan’s structure, the next goal, and weeks stored by date.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { P, TODAY, makeState, race, phases } = require('./helpers');

describe('date and number helpers', () => {
  test('parse accepts YYYY-MM-DD and rejects anything else', () => {
    assert.deepEqual(P.parse('2027-03-28'), new Date(2027, 2, 28));
    for (const bad of ['', null, undefined, '2027-3-28', '28/03/2027', 'not a date']) {
      assert.equal(P.parse(bad), null, String(bad));
    }
  });

  test('parse rejects impossible dates instead of rolling them over', () => {
    for (const bad of ['2026-13-01', '2026-02-30', '2026-00-10', '2027-02-29']) assert.equal(P.parse(bad), null, bad);
    assert.deepEqual(P.parse('2028-02-29'), new Date(2028, 1, 29), 'a real leap day is fine');
  });

  test('iso and parse round-trip', () => {
    const d = new Date(2027, 0, 5);
    assert.deepEqual(P.parse(P.iso(d)), d);
  });

  test('monday returns the Monday of the same week', () => {
    assert.deepEqual(P.monday(new Date(2026, 11, 13)), new Date(2026, 11, 7)); // Sunday
    assert.deepEqual(P.monday(new Date(2026, 11, 7)), new Date(2026, 11, 7)); // Monday
    assert.deepEqual(P.monday(new Date(2026, 11, 9)), new Date(2026, 11, 7)); // Wednesday
  });

  test('addDays keeps local midnight across daylight saving changes', () => {
    const d = P.addDays(new Date(2027, 2, 22), 14); // spans late-March DST in Europe and the US
    assert.equal(d.getHours(), 0);
    assert.equal(d.getDate(), 5);
  });

  test('r1 rounds to the nearest half', () => {
    assert.equal(P.r1(4.2), 4);
    assert.equal(P.r1(4.3), 4.5);
    assert.equal(P.r1(4.76), 5);
  });

  test('mod7 wraps negatives', () => {
    assert.equal(P.mod7(-1), 6);
    assert.equal(P.mod7(9), 2);
  });
});

describe('defaults and normalize', () => {
  test('defaults start on the Monday of today, with no races until you add them', () => {
    const s = P.defaults(new Date(2026, 11, 10));
    assert.equal(s.settings.start, '2026-12-07');
    assert.deepEqual(s.races, []);
    assert.deepEqual(s.restarts, []);
  });


  test('normalize turns junk into a usable state', () => {
    for (const junk of [null, undefined, 42, 'x', []]) {
      const s = P.normalize(junk);
      assert.ok(P.parse(s.settings.start));
      assert.ok(Array.isArray(s.races));
    }
  });

  test('normalize clamps and repairs settings', () => {
    const s = P.normalize({ settings: { days: 12, units: 'furlongs', baseVol: -5, longRun: 'far', start: 'soon', longDay: 9 } });
    assert.equal(s.settings.days, 7);
    assert.equal(s.settings.units, 'km');
    assert.ok(s.settings.baseVol > 0);
    assert.ok(s.settings.longRun > 0);
    assert.ok(P.parse(s.settings.start));
    assert.equal(s.settings.longDay, 2);
    assert.equal(P.normalize({ settings: { days: 1 } }).settings.days, 3);
  });

  test('settings from earlier versions are upgraded', () => {
    const s = P.normalize({ settings: { baseVol: 30, peakVol: 65, strength: false, days: 4 }, races: [{ id: 'u', dist: 'Ultra', priority: 'A', date: '2027-05-01' }] });
    assert.ok(!('peakVol' in s.settings), 'peak volume now comes from each race');
    assert.ok(!('strength' in s.settings), 'strength is always on');
    assert.equal(s.settings.longRun, 10.5, 'longest run estimated from weekly volume when missing');
    assert.equal(s.races[0].dist, 'Marathon', 'ultras become marathons');
  });

  test('normalize repairs races and drops non-objects', () => {
    const s = P.normalize({ races: [null, 'x', { name: 'Odd', dist: '3K', priority: 'Z', date: '2027-01-01' }] });
    assert.equal(s.races.length, 1);
    assert.equal(s.races[0].dist, '10K');
    assert.equal(s.races[0].priority, 'B');
    assert.ok(s.races[0].id);
  });

  test('normalize keeps saved weeks', () => {
    const s = P.normalize({ settings: { start: '2026-12-07' }, weeks: { '2026-12-28': { override: 40, notes: 'hi' } } });
    assert.equal(s.weeks['2026-12-28'].override, 40);
  });
});

describe('genPlan: structure', () => {
  test('returns consecutive weeks starting on Mondays, at least 2 years ahead', () => {
    const plan = P.genPlan(makeState(), { today: TODAY });
    assert.equal(plan.length, P.HORIZON);
    plan.forEach((w, i) => {
      assert.equal(w.i, i);
      assert.equal(w.start.getDay(), 1, `week ${i} starts on a Monday`);
      if (i) assert.equal(Math.round((w.start - plan[i - 1].start) / P.DAY), 7);
    });
  });

  test('a start date mid-week snaps to that week’s Monday', () => {
    const plan = P.genPlan(makeState({ settings: { start: '2026-12-10' } }));
    assert.equal(P.iso(plan[0].start), '2026-12-07');
  });

  test('with no races every week is base', () => {
    assert.ok(phases(P.genPlan(makeState())).every((p) => p === 'base'));
  });

  test('races before the plan starts, more than 10 years away, or without a date are ignored', () => {
    const s = makeState({ races: [race(-2), race(600), { id: 'x', name: 'No date', dist: '5K', priority: 'A', date: '' }] });
    assert.ok(phases(P.genPlan(s, { today: TODAY })).every((p) => p === 'base'));
  });
});

describe('nextGoal', () => {
  test('prefers the next A race over nearer B and C races', () => {
    const state = makeState({ races: [race(8, { priority: 'C', dist: '5K' }), race(12, { priority: 'B', dist: '10K' }), race(25)] });
    const plan = P.genPlan(state);
    assert.equal(P.nextGoal(plan, 0).w, 25);
    assert.equal(P.nextGoal(plan, 26), null);
  });

  test('falls back to the next race of any priority', () => {
    const plan = P.genPlan(makeState({ races: [race(8, { priority: 'B', dist: '10K' })] }));
    assert.equal(P.nextGoal(plan, 0).dist, '10K');
  });
});

describe('weeks are stored by the date of their Monday', () => {
  test('weeks saved by number in earlier versions move to the date they meant', () => {
    const s = P.normalize({ settings: { start: '2026-12-07' }, weeks: { 0: { notes: 'first' }, 3: { override: 40 }, 51: { actual: 12 } } });
    assert.deepEqual(Object.keys(s.weeks).sort(), ['2026-12-07', '2026-12-28', '2027-11-29']);
    assert.equal(s.weeks['2026-12-07'].notes, 'first');
    assert.equal(s.weeks['2026-12-28'].override, 40);
  });

  test('a start date mid-week converts from that week’s Monday', () => {
    const s = P.normalize({ settings: { start: '2026-12-10' }, weeks: { 1: { notes: 'x' } } });
    assert.deepEqual(Object.keys(s.weeks), ['2026-12-14']);
  });

  test('if a week exists both ways, the date wins', () => {
    const s = P.normalize({ settings: { start: '2026-12-07' }, weeks: { 0: { notes: 'old' }, '2026-12-07': { notes: 'new' } } });
    assert.equal(s.weeks['2026-12-07'].notes, 'new');
  });

  test('junk is dropped', () => {
    const s = P.normalize({ settings: { start: '2026-12-07' }, weeks: { 0: null, abc: { x: 1 }, '2026-13-99x': {}, 2: 'nope' } });
    assert.deepEqual(s.weeks, {});
  });

  test('the plan reads weeks by date', () => {
    const state = P.normalize({ settings: { start: '2026-12-07', baseVol: 30 }, weeks: { '2026-12-28': { override: 44 } } });
    const plan = P.genPlan(state);
    assert.equal(plan[3].vol, 44);
    assert.equal(P.weekKey(plan[3]), '2026-12-28');
  });

  test('changing the start date keeps every week’s data with its real week', () => {
    const weeks = { '2027-01-04': { notes: 'Ran in the snow', override: 33 } };
    const a = P.genPlan(P.normalize({ settings: { start: '2026-12-07' }, weeks }));
    const b = P.genPlan(P.normalize({ settings: { start: '2026-12-21' }, weeks }));
    const wa = a.find((w) => P.weekKey(w) === '2027-01-04'), wb = b.find((w) => P.weekKey(w) === '2027-01-04');
    assert.equal(wa.i, 4);
    assert.equal(wb.i, 2);
    assert.equal(wa.vol, 33);
    assert.equal(wb.vol, 33);
    assert.equal(P.weekData({ weeks }, wb).notes, 'Ran in the snow');
  });

  test('a week before the plan starts is kept, just not shown', () => {
    const s = P.normalize({ settings: { start: '2027-01-04' }, weeks: { '2026-12-07': { notes: 'history' } } });
    assert.equal(s.weeks['2026-12-07'].notes, 'history');
  });
});
