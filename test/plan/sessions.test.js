'use strict';
// Plan tests: Each day’s workouts: the daily breakdown, swaps, changing distances, rest days and several workouts on a day.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { P, EX, makeState, race, sum, daysOf } = require('./helpers');

describe('sessions: daily breakdown', () => {
  test('every workout the planner uses exists in the library', () => {
    const used = new Set(['rest', 'easy-run', 'recovery-run', 'shakeout', 'race-week-sharpener', 'race-day', 'long-run-short']);
    for (const set of [...Object.values(P.PHASE_EX), ...Object.values(P.PEAK_EX)]) {
      for (const slug of Object.values(set)) if (slug) used.add(slug);
    }
    for (const slug of used) assert.ok(EX[slug], `missing from library: ${slug}`);
  });

  test('days add up to the week and match run days, for every setup', () => {
    for (let days = 3; days <= 7; days++) {
      for (let longDay = 0; longDay < 7; longDay++) {
        const state = makeState({ settings: { days, longDay }, races: [race(30, { weekday: longDay })] });
        const plan = P.genPlan(state);
        plan.forEach((w) => {
          const ss = daysOf(state, plan, w.i);
          assert.equal(ss.length, 7);
          assert.ok(ss.every((d) => d.dist >= 0));
          const total = sum(ss.map((d) => d.dist));
          assert.ok(Math.abs(total - w.vol) <= 1.75, `days=${days} long=${longDay} week ${w.i}: ${total} vs ${w.vol}`);
          if (w.phase !== 'race') {
            assert.equal(ss.filter((d) => d.dist > 0).length, days, `run days, week ${w.i}`);
            assert.ok(ss.filter((d) => d.dist === 0).every((d) => d.slug === 'rest'));
          }
        });
      }
    }
  });

  test('the long run is on the chosen day and is the longest run', () => {
    const state = makeState({ settings: { longDay: 5 } });
    const plan = P.genPlan(state);
    const ss = daysOf(state, plan, 2);
    assert.equal(EX[ss[5].slug].category, 'long');
    assert.equal(ss[5].dist, Math.max(...ss.map((d) => d.dist)));
  });

  test('each phase uses the right kind of sessions', () => {
    const state = makeState({ races: [race(25)] });
    const plan = P.genPlan(state);
    const slugs = (i) => daysOf(state, plan, i).map((d) => d.slug);
    const quality = (i) => daysOf(state, plan, i).filter((d) => EX[d.slug].category === 'workout').map((d) => d.slug);
    assert.deepEqual(quality(0), [], 'first weeks all easy');
    assert.ok(slugs(0).includes('long-run'));
    assert.ok(slugs(5).includes('strides'), 'base weeks: strides');
    assert.deepEqual(quality(13), ['tempo-run'], 'one quality session: tempo for a marathon');
    assert.ok(slugs(21).includes('long-run-mp'));
    assert.deepEqual(quality(21), ['mp-2x20']);
    assert.ok(slugs(23).includes('taper-sharpener'));
    assert.ok(slugs(23).includes('long-run-short'));
    assert.ok(slugs(26).filter((s) => s !== 'rest').every((s) => s === 'recovery-run'));
  });

  test('never more than one quality session a week', () => {
    for (let days = 3; days <= 7; days++) {
      const state = makeState({ settings: { days }, races: [race(20, { dist: '10K' }), race(40)] });
      const plan = P.genPlan(state);
      plan.forEach((w) => assert.ok(daysOf(state, plan, w.i).filter((d) => EX[d.slug].category === 'workout').length <= 1, `days ${days} week ${w.i}`));
    }
  });

  test('5K and 10K builds use intervals; half and marathon builds use tempo', () => {
    for (const [dist, slug] of [['5K', 'intervals-1k'], ['10K', 'intervals-1k'], ['Half marathon', 'tempo-run'], ['Marathon', 'tempo-run']]) {
      const state = makeState({ races: [race(25, { dist })] });
      const plan = P.genPlan(state);
      const w = plan.find((x) => x.phase === 'build' && !x.cutback && x.i >= 4);
      assert.ok(daysOf(state, plan, w.i).some((d) => d.slug === slug), dist);
    }
  });

  test('peak sessions match the goal race distance', () => {
    for (const [dist, set] of Object.entries(P.PEAK_EX)) {
      const state = makeState({ races: [race(25, { dist })] });
      const plan = P.genPlan(state);
      const peakWeek = plan.find((w) => w.phase === 'peak' && !w.cutback);
      assert.ok(daysOf(state, plan, peakWeek.i).some((d) => d.slug === set.a), dist);
    }
  });

  test('easier weeks shorten the long run and drop the second workout', () => {
    const state = makeState();
    const plan = P.genPlan(state);
    const ss = daysOf(state, plan, 3);
    assert.equal(ss[6].slug, 'long-run-short');
    assert.ok(!ss.some((d) => d.slug === 'hill-sprints'));
  });

  test('three run days get only one workout', () => {
    const state = makeState({ settings: { days: 3 }, races: [race(25)] });
    const plan = P.genPlan(state);
    assert.equal(daysOf(state, plan, 13).filter((d) => EX[d.slug].category === 'workout').length, 1);
  });

  test('race week puts the race on its day with a shakeout the day before', () => {
    const state = makeState({ races: [race(20, { weekday: 6, name: 'Valencia' })] });
    const plan = P.genPlan(state);
    const ss = daysOf(state, plan, 20);
    assert.equal(ss[6].slug, 'race-day');
    assert.equal(ss[6].dist, 42.2);
    assert.match(ss[6].note, /Valencia/);
    assert.equal(ss[5].slug, 'shakeout');
    assert.ok(ss.some((d) => d.slug === 'race-week-sharpener'));
  });

  test('a midweek race gets easy running after it', () => {
    const state = makeState({ settings: { days: 6 }, races: [race(10, { weekday: 2, dist: '5K', priority: 'B' })] });
    const plan = P.genPlan(state);
    const ss = daysOf(state, plan, 10);
    assert.equal(ss[2].slug, 'race-day');
    assert.ok(ss.slice(3).filter((d) => d.slug !== 'rest').every((d) => d.slug === 'recovery-run'));
  });

  test('race distance is in miles when units are miles', () => {
    const state = makeState({ settings: { units: 'mi' }, races: [race(20, { dist: 'Half marathon' })] });
    const plan = P.genPlan(state);
    assert.equal(daysOf(state, plan, 20)[6].dist, 13.1);
  });
});

describe('sessions: swaps', () => {
  test('swapping a run for cross-training moves its distance to the other runs', () => {
    const base = makeState();
    const plan0 = P.genPlan(base);
    const before = daysOf(base, plan0, 1);
    const state = makeState({ weeks: { 1: { swaps: { 1: 'cross-training' } } } });
    const plan = P.genPlan(state);
    const after = daysOf(state, plan, 1);
    assert.equal(after[1].slug, 'cross-training');
    assert.equal(after[1].dist, 0);
    assert.ok(after[1].swapped);
    assert.equal(after[1].planned, before[1].slug);
    assert.ok(Math.abs(sum(after.map((d) => d.dist)) - plan[1].vol) <= 1.75);
    assert.equal(after[6].dist, before[6].dist, 'the long run keeps its distance');
    assert.ok(after[2].dist > before[2].dist, 'the other runs pick it up');
  });

  test('swapping a rest day for a run gives it distance', () => {
    const state = makeState({ weeks: { 1: { swaps: { 0: 'easy-run' } } } });
    const plan = P.genPlan(state);
    assert.ok(daysOf(state, plan, 1)[0].dist > 0);
  });

  test('unknown workouts are ignored', () => {
    const state = makeState({ weeks: { 1: { swaps: { 1: 'does-not-exist' } } } });
    const plan = P.genPlan(state);
    assert.ok(!daysOf(state, plan, 1)[1].swapped);
  });

  test('race day can’t be swapped away', () => {
    const state = makeState({ races: [race(20)], weeks: { 20: { swaps: { 6: 'rest' } } } });
    const plan = P.genPlan(state);
    assert.equal(daysOf(state, plan, 20)[6].slug, 'race-day');
  });
});

describe('changing the distance of a run', () => {
  const run = (plan, state, i) => daysOf(state, plan, i);

  test('only the changed run moves; the others keep their suggested distance', () => {
    const base = makeState();
    const before = run(P.genPlan(base), base, 4);
    const state = makeState({ weeks: { 4: { dist: { 6: 16 } } } });
    const after = run(P.genPlan(state), state, 4);
    assert.equal(after[6].dist, 16);
    assert.ok(after[6].edited);
    assert.equal(after[6].suggested, before[6].dist);
    for (const k of [0, 1, 2, 3, 4, 5]) assert.equal(after[k].dist, before[k].dist, `day ${k}`);
  });

  test('the week’s total includes the change', () => {
    const state = makeState({ weeks: { 4: { dist: { 6: 20 } } } });
    const plan = P.genPlan(state, { exercises: EX });
    const sum = run(plan, state, 4).reduce((t, d) => t + d.dist, 0);
    assert.equal(plan[4].total, Math.round(sum * 10) / 10);
    assert.ok(plan[4].total > plan[4].vol);
    assert.equal(plan[3].total, plan[3].vol, 'other weeks unchanged');
  });

  test('without the workout library, totals fall back to the planned volume', () => {
    const plan = P.genPlan(makeState({ weeks: { 4: { dist: { 6: 20 } } } }));
    assert.equal(plan[4].total, plan[4].vol);
  });

  test('distances round to the nearest half', () => {
    const state = makeState({ weeks: { 4: { dist: { 6: 12.3 } } } });
    assert.equal(run(P.genPlan(state), state, 4)[6].dist, 12.5);
  });

  test('rest days, race days and cross-training can’t be given a distance', () => {
    const state = makeState({
      races: [race(20)],
      weeks: { 4: { dist: { 0: 10 } }, 20: { dist: { 6: 50 } }, 5: { swaps: { 1: 'cross-training' }, dist: { 1: 8 } } },
    });
    const plan = P.genPlan(state);
    assert.equal(run(plan, state, 4)[0].dist, 0);
    assert.ok(!run(plan, state, 4)[0].editable);
    assert.equal(run(plan, state, 20)[6].dist, 42.2);
    assert.equal(run(plan, state, 5)[1].dist, 0);
  });

  test('a run can be set to zero', () => {
    const state = makeState({ weeks: { 4: { dist: { 1: 0 } } } });
    assert.equal(run(P.genPlan(state), state, 4)[1].dist, 0);
  });

  test('nonsense values are ignored', () => {
    for (const v of [-5, 'abc', '', 1000, null]) {
      const state = makeState({ weeks: { 4: { dist: { 6: v } } } });
      assert.ok(!run(P.genPlan(state), state, 4)[6].edited, String(v));
    }
  });

  test('changing the week’s planned volume rescales only the runs you didn’t change', () => {
    const state = makeState({ weeks: { 4: { override: 60, dist: { 6: 15 } } } });
    const days = run(P.genPlan(state), state, 4);
    assert.equal(days[6].dist, 15);
    const s2 = makeState({ weeks: { 4: { override: 40, dist: { 6: 15 } } } });
    const days2 = run(P.genPlan(s2), s2, 4);
    assert.equal(days2[6].dist, 15);
    assert.ok(days2[1].dist < days[1].dist);
  });
});

describe('rest days around the long run', () => {
  const restAround = (days, L) => [days[P.mod7(L - 1)].slug, days[P.mod7(L + 1)].slug];

  test('with up to 5 run days, the days before and after the long run are rest days, for every long-run day', () => {
    for (let n = 3; n <= 5; n++) {
      for (let L = 0; L < 7; L++) {
        const state = makeState({ settings: { days: n, longDay: L }, races: [race(30, { weekday: L })] });
        const plan = P.genPlan(state);
        plan.filter((w) => w.phase !== 'race').forEach((w) => {
          assert.deepEqual(restAround(daysOf(state, plan, w.i), L), ['rest', 'rest'], `days=${n} long=${L} week ${w.i} (${w.phase})`);
        });
      }
    }
  });

  test('with 6 run days, the day after the long run is rest', () => {
    for (let L = 0; L < 7; L++) {
      const state = makeState({ settings: { days: 6, longDay: L } });
      const plan = P.genPlan(state);
      assert.equal(daysOf(state, plan, 2)[P.mod7(L + 1)].slug, 'rest', `long=${L}`);
    }
  });

  test('5 run days: one quality run, the long run, and easy runs', () => {
    const state = makeState({ races: [race(25)] });
    const plan = P.genPlan(state);
    const days = daysOf(state, plan, 13);
    assert.equal(days.filter((d) => EX[d.slug].category === 'workout').length, 1);
    assert.equal(days.filter((d) => d.dist > 0).length, 5);
  });

  test('race week keeps a short shakeout the day before the race', () => {
    for (let n = 3; n <= 5; n++) {
      const state = makeState({ settings: { days: n }, races: [race(20, { weekday: 6 })] });
      const plan = P.genPlan(state);
      assert.equal(daysOf(state, plan, 20)[5].slug, 'shakeout', `days=${n}`);
    }
  });
});

describe('several workouts on one day', () => {
  test('added workouts appear after the day’s main session, in the order added', () => {
    const state = makeState({ weeks: { 2: { extras: { 1: [{ slug: 'strength' }, { slug: 'cross-training' }] } } } });
    const days = daysOf(state, P.genPlan(state), 2);
    assert.deepEqual(days[1].extras.map((e) => e.slug), ['strength', 'cross-training']);
    assert.ok(days[1].extras.every((e) => !e.isRun && e.dist === 0));
    assert.equal(days[1].slug, 'easy-run', 'main session unchanged');
  });

  test('an added run has its own distance, which counts toward the week', () => {
    const base = makeState({ settings: { strength: false } });
    const before = P.genPlan(base, { exercises: EX })[2].total;
    const state = makeState({ settings: { strength: false }, weeks: { 2: { extras: { 3: [{ slug: 'easy-run', dist: 6 }] } } } });
    const plan = P.genPlan(state, { exercises: EX });
    const days = daysOf(state, plan, 2);
    assert.deepEqual(days[3].extras, [{ slug: 'easy-run', index: 0, isRun: true, dist: 6 }]);
    assert.equal(P.dayDistance(days[3]), days[3].dist + 6);
    assert.ok(Math.abs(plan[2].total - (before + 6)) <= 0.5);
  });

  test('a run can be added to a rest day', () => {
    const state = makeState({ weeks: { 2: { extras: { 0: [{ slug: 'easy-run', dist: 5 }] } } } });
    const days = daysOf(state, P.genPlan(state), 2);
    assert.equal(days[0].slug, 'rest');
    assert.equal(P.dayDistance(days[0]), 5);
  });

  test('an added run without a distance yet counts as 0', () => {
    const state = makeState({ weeks: { 2: { extras: { 3: [{ slug: 'easy-run' }] } } } });
    assert.equal(daysOf(state, P.genPlan(state), 2)[3].extras[0].dist, 0);
  });

  test('unknown workouts, race days and nonsense are ignored', () => {
    const state = makeState({ weeks: { 2: { extras: { 3: [{ slug: 'nope' }, null, 'x', { slug: 'race-day' }, { slug: 'easy-run', dist: -4 }] } } } });
    const ex = daysOf(state, P.genPlan(state), 2)[3].extras;
    assert.deepEqual(ex.map((e) => [e.slug, e.dist]), [['easy-run', 0]]);
    assert.equal(ex[0].index, 4, 'keeps its position in the saved list, so removing it removes the right one');
  });

  test('adding strength yourself replaces the automatic one for that week', () => {
    const state = makeState({ weeks: { 2: { extras: { 4: [{ slug: 'strength' }] } } } });
    const days = daysOf(state, P.genPlan(state), 2);
    const withStrength = days.map((d, k) => (d.extras.some((e) => e.slug === 'strength') ? k : null)).filter((k) => k != null);
    assert.deepEqual(withStrength, [4]);
    assert.ok(!days[4].extras[0].auto);
  });

  test('removing the automatic strength session keeps it off that week only', () => {
    const state = makeState({ weeks: { 2: { strength: 'none' } } });
    const plan = P.genPlan(state);
    assert.ok(daysOf(state, plan, 2).every((d) => !d.extras.length));
    assert.ok(daysOf(state, plan, 3).some((d) => d.extras.length));
  });

  test('works in taper, race and recovery weeks too (only the automatic strength session skips them)', () => {
    const state = makeState({ races: [race(20)], weeks: { 21: { extras: { 2: [{ slug: 'cross-training' }] } } } });
    const days = daysOf(state, P.genPlan(state), 21);
    assert.deepEqual(days[2].extras.map((e) => e.slug), ['cross-training']);
  });
});
