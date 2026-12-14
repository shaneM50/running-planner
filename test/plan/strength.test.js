'use strict';
// Plan tests: The weekly strength session: where it goes, and how it changes in a taper.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { P, EX, makeState, race, daysOf } = require('./helpers');

describe('weekly strength session', () => {
  const strengthDays = (state, plan, i) => daysOf(state, plan, i).map((d, k) => (d.extras.some((e) => /^strength/.test(e.slug)) ? k : null)).filter((k) => k != null);

  test('one in every week of the plan, race weeks included', () => {
    const state = makeState({ races: [race(20), race(36, { dist: 'Half marathon' })] });
    const plan = P.genPlan(state);
    for (const w of plan) assert.equal(strengthDays(state, plan, w.i).length, 1, `week ${w.i} (${w.phase})`);
  });


  test('goes alongside a run, so distances and rest days don’t change', () => {
    const on = makeState();
    const off = makeState({ settings: { strength: false } });
    const a = daysOf(on, P.genPlan(on), 2), b = daysOf(off, P.genPlan(off), 2);
    assert.deepEqual(a.map((d) => [d.slug, d.dist]), b.map((d) => [d.slug, d.dist]));
    const k = a.findIndex((d) => d.extras.length);
    assert.notEqual(a[k].slug, 'rest');
    assert.deepEqual(a[k].extras, [{ slug: 'strength', auto: true, isRun: false, dist: 0 }]);
  });

  test('never on the long run or the day before it, for any setup', () => {
    for (let days = 3; days <= 7; days++) {
      for (let longDay = 0; longDay < 7; longDay++) {
        const state = makeState({ settings: { days, longDay }, races: [race(30)] });
        const plan = P.genPlan(state);
        for (const i of [2, 12, 25]) {
          const ks = strengthDays(state, plan, i);
          assert.equal(ks.length, 1, `days=${days} long=${longDay} week ${i}`);
          assert.notEqual(ks[0], longDay);
          assert.notEqual(ks[0], P.mod7(longDay - 1), `days=${days} long=${longDay} week ${i}: day before long run`);
        }
      }
    }
  });





  test('can be moved to another day, or skipped, for one week', () => {
    const moved = makeState({ weeks: { 2: { strength: 0 } } });
    assert.deepEqual(strengthDays(moved, P.genPlan(moved), 2), [0]);
    const skipped = makeState({ weeks: { 2: { strength: 'none' } } });
    assert.deepEqual(strengthDays(skipped, P.genPlan(skipped), 2), []);
    assert.equal(strengthDays(skipped, P.genPlan(skipped), 3).length, 1, 'other weeks unchanged');
  });

  test('settings from earlier versions can’t switch it off', () => {
    const state = makeState({ settings: { strength: false } });
    const plan = P.genPlan(P.normalize(state));
    assert.equal(strengthDays(state, plan, 2).length, 1);
  });


  test('isn’t doubled if the day’s session is already strength', () => {
    const state = makeState({ weeks: { 2: { swaps: { 0: 'strength' } } } });
    const days = daysOf(state, P.genPlan(state), 2);
    assert.equal(days.filter((d) => d.extras.length).length, 0);
  });

  test('ignores nonsense choices', () => {
    for (const strength of [9, -1, 'tuesday', 2.5]) {
      const state = makeState({ weeks: { 2: { strength } } });
      assert.equal(strengthDays(state, P.genPlan(state), 2).length, 1, String(strength));
    }
  });
});

describe('strength placement: hard days hard, easy days easy', () => {
  const strengthOn = (state, plan, i) => daysOf(state, plan, i).findIndex((d) => d.extras.some((e) => /^strength/.test(e.slug)));

  test('with 4 or more run days, goes on the quality session day when the week has one', () => {
    for (let days = 4; days <= 7; days++) {
      const state = makeState({ settings: { days }, races: [race(30)] });
      const plan = P.genPlan(state);
      for (const w of plan.filter((x) => ['build', 'peak'].includes(x.phase) && !x.cutback && x.i >= 4)) {
        const d = daysOf(state, plan, w.i);
        const q = d.findIndex((x) => EX[x.slug].category === 'workout');
        if (q >= 0) assert.equal(strengthOn(state, plan, w.i), q, `days ${days} week ${w.i}`);
      }
    }
  });

  test('with 3 run days, gets a day of its own: a rest day that isn’t before a quality session or the long run', () => {
    for (let L = 0; L < 7; L++) {
      const state = makeState({ settings: { days: 3, longDay: L }, races: [race(30)] });
      const plan = P.genPlan(state);
      for (const w of plan.filter((x) => x.phase !== 'race')) {
        const d = daysOf(state, plan, w.i);
        const k = strengthOn(state, plan, w.i);
        assert.equal(d[k].slug, 'rest', `long ${L} week ${w.i}`);
        assert.ok(!['workout', 'long'].includes(EX[d[P.mod7(k + 1)].slug].category), `long ${L} week ${w.i}: day before a hard session`);
      }
    }
    const fri = makeState({ settings: { days: 3, longDay: 6 }, races: [race(30)] });
    assert.equal(strengthOn(fri, P.genPlan(fri), 10), 4, 'Friday, with a Sunday long run');
  });

  test('in weeks without one, an easy day that isn’t the day before the long run', () => {
    const state = makeState({ races: [race(30)] });
    const plan = P.genPlan(state);
    const k = strengthOn(state, plan, 0); // first weeks are all easy
    const d = daysOf(state, plan, 0);
    assert.ok(['easy', 'recovery'].includes(EX[d[k].slug].category));
    assert.notEqual(k, P.mod7(state.settings.longDay - 1));
  });
});

describe('strength during a taper (rough guidelines)', () => {
  const strengthIn = (state, plan, i) => {
    const days = daysOf(state, plan, i);
    const k = days.findIndex((d) => d.extras.some((e) => /^strength/.test(e.slug)));
    return k < 0 ? null : { day: k, slug: days[k].extras.find((e) => /^strength/.test(e.slug)).slug };
  };

  test('5K, 10K and half marathon: no lower-body strength in the taper, only light core and upper body', () => {
    for (const dist of ['5K', '10K', 'Half marathon']) {
      const state = makeState({ races: [race(20, { dist })] });
      const plan = P.genPlan(state);
      for (const w of plan.filter((x) => x.phase === 'taper')) assert.equal(strengthIn(state, plan, w.i).slug, 'strength-core', `${dist} week ${w.i}`);
    }
  });

  test('marathon: limited lower-body work in the first taper week, then core and upper body only', () => {
    const state = makeState({ races: [race(20, { dist: 'Marathon' })] });
    const plan = P.genPlan(state);
    assert.deepEqual(plan.filter((w) => w.phase === 'taper').map((w) => strengthIn(state, plan, w.i).slug), ['strength-light', 'strength-core']);
  });

  test('race week: light core and upper body, at least 3 days before the race, or none if the race is too early in the week', () => {
    const sun = makeState({ races: [race(20, { weekday: 6 })] });
    const p1 = P.genPlan(sun);
    const s1 = strengthIn(sun, p1, 20);
    assert.equal(s1.slug, 'strength-core');
    assert.ok(s1.day <= 6 - 3);
    const tue = makeState({ settings: { days: 6 }, races: [race(20, { weekday: 1, dist: '10K' })] });
    assert.equal(strengthIn(tue, P.genPlan(tue), 20), null);
  });

  test('B races: core and upper body only in their lighter week', () => {
    const state = makeState({ races: [race(12, { dist: 'Marathon', priority: 'B' }), race(30)] });
    const plan = P.genPlan(state);
    assert.equal(strengthIn(state, plan, 11).slug, 'strength-core');
  });

  test('normal strength comes back after the race', () => {
    const state = makeState({ races: [race(20, { dist: 'Half marathon' })] });
    const plan = P.genPlan(state);
    assert.equal(strengthIn(state, plan, 22).slug, 'strength');
  });

  test('taper weeks explain the strength rule, and say nothing new', () => {
    const plan = P.genPlan(makeState({ races: [race(20, { dist: 'Marathon' })] }));
    const [first, second] = plan.filter((w) => w.phase === 'taper');
    assert.match(P.describeWeek(first), /light session this week/);
    assert.match(P.describeWeek(second), /core and upper body only/);
    assert.match(P.describeWeek(second), /Nothing new/);
  });

  test('the light taper sessions exist in the library and carry the guidance', () => {
    for (const slug of ['strength-light', 'strength-core']) {
      assert.equal(EX[slug].category, 'strength');
      assert.ok(EX[slug].tips.some((t) => /little research/.test(t)), slug);
    }
    assert.ok(!/squat|lunge|calf/i.test(EX['strength-core'].steps.join(' ')), 'no leg work in the core and upper body session');
  });
});
