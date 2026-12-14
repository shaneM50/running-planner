'use strict';
// Plan tests: Weekly volume and its coaching rules, the long run, and easier weeks.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { P, EX, makeState, race, daysOf } = require('./helpers');

describe('genPlan: weekly volume (coaching guidelines)', () => {
  test('first week equals current volume', () => {
    assert.equal(P.genPlan(makeState({ settings: { baseVol: 33 } }))[0].vol, 33);
  });

  test('peak weekly volume comes from the race distance, not a setting', () => {
    for (const [dist, vol] of [['5K', 25], ['10K', 30], ['Half marathon', 40], ['Marathon', 55]]) {
      const plan = P.genPlan(makeState({ settings: { baseVol: 15 }, races: [race(40, { dist })] }));
      assert.equal(Math.max(...plan.filter((w) => w.phase !== 'race').map((w) => w.vol)), vol, dist);
      assert.equal(plan.raceTargets[`r40${dist}A`].targetVol, vol);
    }
  });

  test('a 5K doesn’t need a big peak', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(30, { dist: '5K' })] }));
    assert.ok(plan.every((w) => w.vol <= 25));
  });

  test('with 3 run days the peak is a little lower', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 15, days: 3 }, races: [race(40, { dist: 'Half marathon' })] }));
    assert.equal(plan.raceTargets['r40Half marathonA'].targetVol, Math.round(40 * P.THREE_DAY_FACTOR));
  });

  test('a runner already above the target holds their volume instead of rising or dropping', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 45 }, races: [race(30, { dist: '10K' })] }));
    plan.filter((w) => ['base', 'build', 'peak'].includes(w.phase) && !w.cutback).forEach((w) => assert.equal(w.vol, 45));
    assert.ok(plan.raceTargets['r3010KA'].holding);
    assert.ok(!plan.raceTargets['r3010KA'].short);
  });

  test('with no A race, volume holds steady', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 30 } }));
    plan.filter((w) => !w.cutback).forEach((w) => assert.equal(w.vol, 30));
  });

  test('volume never rises more than the safe maximum for the current volume, checked across many setups', () => {
    for (const baseVol of [10, 20, 30, 50, 70]) {
      for (const dist of Object.keys(P.DIST)) {
        const plan = P.genPlan(makeState({ settings: { baseVol }, races: [race(24, { dist }), race(44, { dist })] }));
        let last = null;
        for (const w of plan) {
          if (!['base', 'build', 'peak'].includes(w.phase) || w.cutback) { if (w.phase !== 'base' && w.phase !== 'build' && w.phase !== 'peak') last = null; continue; }
          if (last != null) {
            const cap = P.maxWeeklyIncrease(last);
            assert.ok(w.vol <= Math.round(last * (1 + cap)) + 1, `base ${baseVol} ${dist} week ${w.i}: ${w.vol} after ${last}`);
          }
          last = w.vol;
        }
      }
    }
  });

  test('the safe maximum increases by weekly volume', () => {
    assert.deepEqual([5, 12, 25, 40, 55, 70, 90].map(P.maxWeeklyIncrease), [0.5, 0.35, 0.25, 0.2, 0.15, 0.1, 0.07]);
  });

  test('uses the smallest steady rise that reaches the target: a distant race rises slowly', () => {
    const near = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(18, { dist: 'Half marathon' })] }));
    const far = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(40, { dist: 'Half marathon' })] }));
    assert.ok(far[1].vol < near[1].vol, 'both are full weeks in week 2');
    assert.equal(far.raceTargets['r40Half marathonA'].reachedVol, 40);
  });

  test('if the target can’t be reached within the safe limits, the plan says so instead of rising faster', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 15 }, races: [race(6, { dist: 'Marathon' })] }));
    const t = plan.raceTargets['r6MarathonA'];
    assert.ok(t.short);
    assert.ok(t.reachedVol < 55);
  });

  test('The safe maximum is a ceiling, not a target: rises are only as big as needed', () => {
    const relaxed = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(40, { dist: 'Half marathon' })] }));
    const t = relaxed.raceTargets['r40Half marathonA'];
    assert.ok(t.maxRise < 0.05, `a distant race rises gently (${t.maxRise})`);
    assert.ok(!t.steep);
  });

  test('when the date needs it, rises can go above 10% (up to the safe maximum), and are flagged', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(8, { dist: 'Half marathon' })] }));
    const t = plan.raceTargets['r8Half marathonA'];
    assert.ok(t.maxRise > 0.1 && t.maxRise <= P.maxWeeklyIncrease(20), String(t.maxRise));
    assert.ok(t.steep);
    assert.equal(t.reachedVol, 40);
  });

  test('33 km a week can rise up to 20%, but only when needed', () => {
    assert.equal(P.maxWeeklyIncrease(33), 0.2);
    const plan = P.genPlan(makeState({ settings: { baseVol: 33 }, races: [race(9, { dist: 'Marathon' })] }));
    const rises = plan.filter((w) => w.rise).map((w) => w.rise);
    assert.ok(rises.every((r) => r <= P.maxWeeklyIncrease(plan.find((w) => w.rise === r).vol) + 1e-9));
    assert.ok(Math.max(...rises) > 0.1, 'needs more than 10% to reach 55 km in time');
  });

  test('a race in the first weeks is flagged as too soon', () => {
    const plan = P.genPlan(makeState({ races: [race(1, { dist: 'Marathon' })] }));
    assert.equal(plan.raceTargets['r1MarathonA'].reachedVol, null);
    assert.ok(plan.raceTargets['r1MarathonA'].short);
  });

  test('a recovery week after every three build weeks, 30% lighter', () => {
    const plan = P.genPlan(makeState());
    plan.forEach((w) => assert.equal(w.cutback, (w.i + 1) % 4 === 0, `week ${w.i}`));
    assert.equal(P.CUTBACK, 0.7);
    assert.equal(plan[3].vol, Math.round(30 * 0.7));
  });

  test('before a race, recovery weeks are counted back from its taper: a worked example', () => {
    // 20 km a week, half marathon in week 17: recovery weeks 4, 8 and 12, then 3 full weeks to the taper.
    const plan = P.genPlan(makeState({ settings: { baseVol: 20, longRun: 7, days: 4 }, races: [race(16, { dist: 'Half marathon' })] }));
    assert.deepEqual(plan.filter((w) => w.cutback && w.i < 16).map((w) => w.i + 1), [4, 8, 12]);
  });

  test('never more than 3 hard weeks in a row into a taper, for any race date', () => {
    for (const baseVol of [20, 35]) {
      for (let a = 8; a <= 45; a++) {
        for (const b of [null, a - 9, a - 12]) {
          const races = [race(a, { dist: 'Half marathon' })];
          if (b && b > 3) races.push(race(b, { dist: '10K', priority: 'B' }));
          const plan = P.genPlan(makeState({ settings: { baseVol }, races }));
          for (const t of plan.filter((w) => w.phase === 'taper' && plan[w.i - 1] && ['base', 'build', 'peak'].includes(plan[w.i - 1].phase))) {
            let run = 0, j = t.i - 1;
            for (; j >= 0 && ['base', 'build', 'peak'].includes(plan[j].phase) && !plan[j].cutback; j--) run++;
            // A race in the plan's first weeks may have up to 4 (the opening weeks are all easy).
            const limit = j < 0 ? 4 : 3;
            assert.ok(run <= limit, `base ${baseVol}, A ${a}, B ${b}: ${run} hard weeks before the taper in week ${t.i}`);
          }
        }
      }
    }
  });

  test('a recovery week never comes straight after a race’s recovery or at the plan’s start', () => {
    for (let a = 10; a <= 45; a++) {
      const plan = P.genPlan(makeState({ settings: { baseVol: 25 }, races: [race(a, { dist: 'Half marathon' }), race(a - 12 > 3 ? a - 12 : 4, { dist: '10K', priority: 'B' })] }));
      assert.ok(!plan[0].cutback, `A ${a}: first week`);
      plan.forEach((w) => {
        if (w.cutback && w.i > 0) assert.ok(['base', 'build', 'peak'].includes(plan[w.i - 1].phase), `A ${a}: week ${w.i} follows ${plan[w.i - 1].phase}`);
      });
    }
  });

  test('newer runners (under 16 km a week) get a recovery week after every two', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 12 } }));
    plan.forEach((w) => assert.equal(w.cutback, (w.i + 1) % 3 === 0, `week ${w.i}`));
  });

  test('no recovery weeks during peak; every taper week is below the last full week before it', () => {
    for (const dist of Object.keys(P.DIST)) {
      for (let w = 12; w <= 30; w++) {
        const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(w, { dist })] }));
        const peak = plan.filter((x) => x.phase === 'peak');
        assert.ok(peak.every((x) => !x.cutback), `${dist} race in week ${w}`);
        const tapers = plan.filter((x) => x.phase === 'taper');
        const lastFull = plan[tapers[0].i - 1];
        assert.ok(tapers.every((x) => x.vol < lastFull.vol), `${dist} race in week ${w}`);
      }
    }
  });

  test('after a recovery week, volume returns to about the pre-recovery level', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(17, { dist: 'Half marathon' })] }));
    for (const w of plan.filter((x) => x.cutback && x.i < 14)) {
      assert.ok(plan[w.i + 1].vol >= plan[w.i - 1].vol, `week ${w.i + 1}`);
    }
  });

  test('taper weeks step down and race week includes the race distance', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 30 }, races: [race(25)] }));
    assert.ok(plan[23].vol < plan[22].vol);
    assert.ok(plan[24].vol < plan[23].vol);
    assert.ok(plan[25].vol >= 42.2);
  });

  test('race week volume covers the race in miles too', () => {
    const plan = P.genPlan(makeState({ settings: { units: 'mi', baseVol: 10, longRun: 5 }, races: [race(25)] }));
    assert.ok(plan[25].vol >= 26.2);
    assert.equal(plan.raceTargets.r25MarathonA.targetVol, Math.round(55 / 1.609344));
  });

  test('a manual override replaces the volume but keeps the suggestion', () => {
    const plan = P.genPlan(makeState({ weeks: { 5: { override: 99 } } }));
    assert.equal(plan[5].vol, 99);
    assert.notEqual(plan[5].auto, 99);
    assert.equal(P.genPlan(makeState({ weeks: { 5: { override: '' } } }))[5].vol, plan[5].auto);
  });
});

describe('the long run', () => {
  const lrs = (plan) => plan.map((w) => w.longRun);

  test('grows about 1 km per build week toward the race’s peak long run', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20, longRun: 7, days: 4 }, races: [race(16, { dist: 'Half marathon' })] }));
    const full = plan.filter((w) => ['base', 'build', 'peak'].includes(w.phase) && !w.cutback);
    for (let i = 1; i < full.length; i++) assert.ok(full[i].longRun - full[i - 1].longRun <= 1, `week ${full[i].i}`);
    assert.equal(full[0].longRun, 8);
    assert.equal(Math.max(...lrs(plan).filter((x) => x != null)), 18);
  });

  test('the longest run comes 2 weeks before a half (3 before a marathon)', () => {
    const hm = P.genPlan(makeState({ settings: { baseVol: 25 }, races: [race(20, { dist: 'Half marathon' })] }));
    const top = Math.max(...lrs(hm).filter((x) => x != null));
    assert.equal(hm[18].longRun, top);
    assert.equal(hm[19].phase, 'taper');
    const m = P.genPlan(makeState({ settings: { baseVol: 35, longRun: 16 }, races: [race(30, { dist: 'Marathon' })] }));
    assert.equal(m[27].longRun, 30);
    assert.deepEqual([m[28].phase, m[29].phase], ['taper', 'taper']);
  });

  test('peak long runs by distance: 10, 14, 18, 30 km', () => {
    for (const [dist, lr] of [['5K', 10], ['10K', 14], ['Half marathon', 18], ['Marathon', 30]]) {
      const plan = P.genPlan(makeState({ settings: { baseVol: 25, longRun: 9 }, races: [race(45, { dist })] }));
      assert.equal(Math.max(...lrs(plan).filter((x) => x != null)), lr, dist);
    }
  });

  test('shrinks in recovery weeks and tapers', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(17, { dist: 'Half marathon' })] }));
    const w = plan.find((x) => x.cutback && x.i > 4);
    assert.ok(w.longRun < plan[w.i - 1].longRun);
    const taper = plan.find((x) => x.phase === 'taper');
    assert.ok(taper.longRun < plan[taper.i - 1].longRun);
  });

  test('never more than a safe share of the week', () => {
    for (let days = 3; days <= 7; days++) {
      const plan = P.genPlan(makeState({ settings: { baseVol: 20, longRun: 15, days }, races: [race(20, { dist: 'Marathon' })] }));
      const cap = Math.max(P.LONG_SHARE[days], 30 / Math.round(55 * (days === 3 ? P.THREE_DAY_FACTOR : 1))); // or the race's own target share
      plan.filter((w) => w.longRun != null && w.phase !== 'taper').forEach((w) => assert.ok(w.longRun <= w.vol * cap + 0.5, `days ${days} week ${w.i}`));
    }
  });

  test('the long run day gets the long run; the other runs share the rest', () => {
    const state = makeState({ settings: { baseVol: 20, longRun: 7, days: 4 }, races: [race(16, { dist: 'Half marathon' })] });
    const plan = P.genPlan(state);
    const days = daysOf(state, plan, 14);
    assert.equal(days[6].dist, plan[14].longRun);
    const others = days.filter((d, k) => k !== 6 && d.dist > 0).map((d) => d.dist);
    assert.equal(others.length, 3);
    assert.ok(Math.max(...others) - Math.min(...others) <= 2, 'spread evenly, no big midweek jumps');
  });
});

describe('choosing an easier week', () => {
  test('any base, build or peak week can be made easier', () => {
    const plan = P.genPlan(makeState({ races: [race(25)], weeks: { 5: { easier: true }, 21: { easier: true } } }));
    for (const i of [5, 21]) {
      assert.ok(plan[i].cutback, `week ${i}`);
      assert.ok(plan[i].easierEdited);
      assert.ok(plan[i].vol < plan[i - 1].vol);
    }
    assert.equal(plan[21].phase, 'peak');
  });

  test('an easier week shortens the long run and is all easy (RPE 6 or below)', () => {
    const state = makeState({ races: [race(25)], weeks: { 13: { easier: true } } });
    const days = daysOf(state, P.genPlan(state), 13);
    assert.ok(days.some((d) => d.slug === 'long-run-short'));
    assert.equal(days.filter((d) => EX[d.slug].category === 'workout').length, 0);
  });

  test('an automatic easier week can be made a normal week', () => {
    const plan = P.genPlan(makeState({ weeks: { 3: { easier: false } } }));
    assert.ok(!plan[3].cutback);
    assert.ok(plan[3].autoEasier);
    assert.ok(plan[3].vol >= plan[2].vol);
  });

  test('after an easier week you choose, the count of four starts again', () => {
    const plan = P.genPlan(makeState({ weeks: { 1: { easier: true } } }));
    assert.ok(plan[1].cutback);
    assert.ok(!plan[3].cutback, 'the automatic one two weeks later moves');
    assert.ok(plan[5].cutback, 'four weeks after the chosen one');
  });

  test('without a choice, nothing changes', () => {
    const a = P.genPlan(makeState()), b = P.genPlan(makeState({ weeks: { 3: { notes: 'x' } } }));
    assert.deepEqual(a.map((w) => [w.vol, w.cutback]), b.map((w) => [w.vol, w.cutback]));
  });
});
