'use strict';
// Plan tests: After a race: the reverse taper, and volume before intensity.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { P, EX, makeState, race, phases, daysOf } = require('./helpers');

describe('reverse taper after a race', () => {
  test('half marathon: about 50% then 78% of the pre-race level, then base at 80%', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(20, { dist: 'Half marathon' })] }));
    const level = 40; // the half marathon's peak, reached 2 weeks before the race
    assert.equal(plan[18].vol, level);
    assert.deepEqual(phases(plan).slice(21, 24), ['recovery', 'recovery', 'base']);
    assert.equal(plan[21].vol, Math.round(level * 0.5));
    assert.equal(plan[22].vol, Math.round(level * 0.78));
    assert.equal(plan[23].vol, Math.round(level * 0.8));
  });

  test('marathon: 35%, 55%, 80%, then base', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 35 }, races: [race(20, { dist: 'Marathon' })] }));
    const level = plan[17].vol; // the last full week before the taper
    assert.deepEqual([21, 22, 23].map((i) => plan[i].vol), [0.35, 0.55, 0.8].map((f) => Math.round(level * f)));
    assert.equal(plan[24].phase, 'base');
    assert.equal(plan[24].vol, Math.round(level * 0.8));
  });

  test('volume never jumps straight back to peak after a race', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(18, { dist: 'Half marathon' }), race(30, { dist: 'Half marathon' })] }));
    // From the first week back at base, it climbs at most 10% a week.
    for (let i = 22; i < 28; i++) {
      if (plan[i].cutback || plan[i - 1].cutback || plan[i].phase === 'taper') continue;
      assert.ok(plan[i].vol <= Math.round(plan[i - 1].vol * 1.1) + 1, `week ${i}: ${plan[i].vol} after ${plan[i - 1].vol}`);
    }
    assert.ok(plan[21].vol <= 40 * 0.8 + 0.5, 'first week back is at base, not peak');
  });

  test('B races recover faster; C races are just training', () => {
    const b = P.genPlan(makeState({ races: [race(20, { dist: 'Half marathon', priority: 'B' })] }));
    assert.deepEqual(phases(b).slice(21, 23), ['recovery', 'base']);
    assert.equal(b[21].factor, 0.78);
    const c = P.genPlan(makeState({ races: [race(20, { dist: 'Half marathon', priority: 'C' })] }));
    assert.equal(c[21].phase, 'base');
  });

  test('a manual recovery week still works without a race', () => {
    const plan = P.genPlan(makeState({ weeks: { 8: { phase: 'recovery' } } }));
    assert.equal(plan[8].phase, 'recovery');
    assert.ok(plan[8].vol < plan[7].vol);
  });
});

describe('after a race: volume before intensity', () => {
  const kinds = (state, plan, i) => daysOf(state, plan, i).map((d) => EX[d.slug].category);

  test('first recovery week is all easy; the next adds strides only; the week back has one light workout', () => {
    const state = makeState({ races: [race(20, { dist: 'Half marathon' })] });
    const plan = P.genPlan(state);
    assert.ok(daysOf(state, plan, 21).filter((d) => d.slug !== 'rest').every((d) => d.slug === 'recovery-run'));
    const wk2 = daysOf(state, plan, 22).map((d) => d.slug);
    assert.ok(wk2.includes('strides'));
    assert.ok(!kinds(state, plan, 22).includes('workout'));
    const back = daysOf(state, plan, 23);
    assert.deepEqual(back.filter((d) => EX[d.slug].category === 'workout').map((d) => d.slug), ['fartlek']);
  });

  test('no hard workouts for about a day per mile raced', () => {
    for (const [dist, minDays] of [['Half marathon', 13], ['Marathon', 21]]) {
      const state = makeState({ races: [race(20, { dist })] });
      const plan = P.genPlan(state);
      let firstHard = null;
      for (let i = 21; i < 30 && firstHard == null; i++) {
        daysOf(state, plan, i).forEach((d, k) => { if (firstHard == null && EX[d.slug].category === 'workout') firstHard = (i - 20) * 7 + k - 6; });
      }
      assert.ok(firstHard >= minDays, `${dist}: first workout ${firstHard} days after the race`);
    }
  });

  test('the week descriptions explain recovery and the return to base', () => {
    const plan = P.genPlan(makeState({ races: [race(20, { dist: 'Half marathon', name: 'Ibiza' })] }));
    assert.match(P.describeWeek(plan[21]), /Recovery after Ibiza: about 50%/);
    assert.match(P.describeWeek(plan[22]), /Reverse taper.*78%/);
    assert.match(P.describeWeek(plan[23]), /Back to base volume/);
    assert.match(P.describeWeek(plan[23]), /heavy legs/);
    assert.equal(P.describeWeek(plan[5]), P.PH.base.desc);
  });
});
