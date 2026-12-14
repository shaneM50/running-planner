'use strict';
// Plan tests: Phases around races, choosing a phase, races close together, B races, and the rolling plan.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { P, TODAY, makeState, race, phases, daysOf } = require('./helpers');

describe('genPlan: phases around races', () => {
  test('A marathon gets build, peak, two-week taper, race and a three-week reverse taper', () => {
    const plan = P.genPlan(makeState({ races: [race(20)] }));
    const p = phases(plan);
    assert.deepEqual(p.slice(0, 7), Array(7).fill('base'));
    assert.deepEqual(p.slice(7, 15), Array(8).fill('build'));
    assert.deepEqual(p.slice(15, 18), Array(3).fill('peak'));
    assert.deepEqual(p.slice(18, 20), ['taper', 'taper']);
    assert.equal(p[20], 'race');
    assert.deepEqual(p.slice(21, 24), ['recovery', 'recovery', 'recovery']);
    assert.equal(p[24], 'base');
    assert.ok(plan[24].returnWeek);
  });

  test('A 10K gets a one-week taper and one recovery week', () => {
    const p = phases(P.genPlan(makeState({ races: [race(20, { dist: '10K' })] })));
    assert.deepEqual(p.slice(16, 23), ['peak', 'peak', 'peak', 'taper', 'race', 'recovery', 'base']);
    assert.equal(p[15], 'build');
  });

  test('B race gets one taper week and one recovery week, no build or peak', () => {
    const p = phases(P.genPlan(makeState({ races: [race(10, { dist: 'Half marathon', priority: 'B' })] })));
    assert.deepEqual(p.slice(8, 13), ['base', 'taper', 'race', 'recovery', 'base']);
    assert.ok(!p.includes('build') && !p.includes('peak'));
  });

  test('C race is just a race week', () => {
    const p = phases(P.genPlan(makeState({ races: [race(10, { dist: '5K', priority: 'C' })] })));
    assert.deepEqual(p.slice(9, 12), ['base', 'race', 'base']);
  });

  test('a B race inside an A race’s build keeps its taper and recovery, and the build continues around it', () => {
    const p = phases(P.genPlan(makeState({ races: [race(20), race(12, { dist: '10K', priority: 'B' })] })));
    assert.equal(p[11], 'taper');
    assert.equal(p[12], 'race');
    assert.equal(p[13], 'recovery');
    assert.equal(p[14], 'build');
    assert.equal(p[10], 'build');
    assert.equal(p[20], 'race');
  });

  test('week races list the highest priority first', () => {
    const plan = P.genPlan(makeState({ races: [race(10, { weekday: 2, dist: '5K', priority: 'C' }), race(10, { weekday: 6, dist: '10K', priority: 'B' })] }));
    assert.deepEqual(plan[10].races.map((r) => r.priority), ['B', 'C']);
  });

  test('a race early in the plan builds as much as fits', () => {
    const p = phases(P.genPlan(makeState({ races: [race(4)] })));
    assert.deepEqual(p.slice(0, 5), ['peak', 'peak', 'taper', 'taper', 'race']);
  });
});

describe('choosing a phase for a week', () => {
  test('a chosen phase replaces the planned one, and the week’s sessions follow it', () => {
    const state = makeState({ races: [race(25)], weeks: { 12: { phase: 'recovery' } } });
    const plan = P.genPlan(state);
    assert.equal(plan[12].phase, 'recovery');
    assert.equal(plan[12].autoPhase, 'build');
    assert.ok(plan[12].phaseEdited);
    const slugs = daysOf(state, plan, 12).map((d) => d.slug);
    assert.ok(slugs.filter((s) => s !== 'rest').every((s) => s === 'recovery-run'));
  });

  test('a recovery week has less volume than the build week it replaced', () => {
    const before = P.genPlan(makeState({ races: [race(25)] }));
    const after = P.genPlan(makeState({ races: [race(25)], weeks: { 12: { phase: 'recovery' } } }));
    assert.ok(after[12].vol < before[12].vol * 0.7);
  });

  test('base weeks can become build or peak weeks, with their workouts', () => {
    const state = makeState({ weeks: { 5: { phase: 'peak' }, 6: { phase: 'build' } } });
    const plan = P.genPlan(state);
    assert.equal(plan[5].phase, 'peak');
    assert.ok(daysOf(state, plan, 6).some((d) => d.slug === 'intervals-1k')); // no race yet: 10K-style build
  });

  test('choosing the phase it already had is harmless', () => {
    const plan = P.genPlan(makeState({ weeks: { 2: { phase: 'base' } } }));
    assert.equal(plan[2].phase, 'base');
    assert.equal(plan[2].autoPhase, 'base');
  });

  test('race weeks always stay race weeks', () => {
    const plan = P.genPlan(makeState({ races: [race(20)], weeks: { 20: { phase: 'build' } } }));
    assert.equal(plan[20].phase, 'race');
    assert.ok(!plan[20].phaseEdited);
  });

  test('unknown phases are ignored', () => {
    for (const phase of ['race', 'holiday', '', null, 5]) {
      assert.equal(P.genPlan(makeState({ weeks: { 3: { phase } } }))[3].phase, 'base', String(phase));
    }
  });

  test('weeks after the changed one carry on sensibly', () => {
    const plan = P.genPlan(makeState({ weeks: { 8: { phase: 'recovery' } } }));
    assert.ok(plan.every((w) => Number.isFinite(w.vol) && w.vol > 0));
    assert.ok(plan[9].vol > plan[8].vol);
  });
});

describe('racing every few months: races keep their own weeks', () => {
  // Three A half marathons 12 and 14 weeks apart, like a real season.
  const season = () => makeState({
    settings: { baseVol: 20, peakVol: 35 },
    races: [race(18, { dist: 'Half marathon', name: 'First' }), race(30, { dist: 'Half marathon', name: 'Second' }), race(44, { dist: 'Half marathon', name: 'Third' })],
  });

  test('a later race’s build can’t take over an earlier race’s taper', () => {
    const p = phases(P.genPlan(season()));
    for (const r of [18, 30, 44]) {
      assert.equal(p[r - 1], 'taper', `taper before week ${r}`);
      assert.equal(p[r], 'race');
      assert.equal(p[r - 2], 'peak', `longest run 2 weeks before week ${r}`);
    }
  });

  test('each cycle goes recovery, base, build, peak, taper', () => {
    const plan = P.genPlan(season());
    const between = phases(plan).slice(19, 30);
    assert.deepEqual(between.slice(0, 3), ['recovery', 'recovery', 'base']);
    const firstBuild = between.indexOf('build'), firstPeak = between.indexOf('peak');
    assert.ok(firstBuild > 2 && firstPeak > firstBuild, between.join(' '));
    assert.deepEqual(between.slice(-1), ['taper']);
  });

  test('close races get a shorter build, never no base', () => {
    const plan = P.genPlan(makeState({ races: [race(18, { dist: 'Half marathon' }), race(26, { dist: 'Half marathon' })] }));
    const between = phases(plan).slice(19, 26);
    assert.ok(between.includes('base'));
    assert.ok(between.filter((x) => x === 'build' || x === 'peak').length <= 4);
  });

  test('two races in a row keep both race weeks', () => {
    const p = phases(P.genPlan(makeState({ races: [race(18, { dist: '10K' }), race(19, { dist: '10K' })] })));
    assert.equal(p[18], 'race');
    assert.equal(p[19], 'race');
  });
});

describe('B races: run to finish, but still built for', () => {
  const twoRaces = (bWeek, aWeek, extra = {}) => makeState({
    settings: { baseVol: 20, longRun: 8 },
    races: [race(bWeek, { dist: 'Half marathon', priority: 'B', name: 'B' }), race(aWeek, { dist: 'Half marathon', name: 'A' })],
    ...extra,
  });

  test('a B half marathon before an A one gets built for: volume and long run reached by its taper', () => {
    const plan = P.genPlan(twoRaces(18, 29));
    const t = plan.raceTargets['r18Half marathonB'];
    assert.equal(t.reachedVol, 40);
    assert.equal(t.reachedLR, 18);
    assert.ok(!t.short);
    assert.equal(plan[16].vol, 40, 'the week before the B race’s taper');
  });

  test('no recovery week falls right before a B race’s taper', () => {
    for (let b = 8; b <= 24; b++) {
      const plan = P.genPlan(twoRaces(b, b + 12));
      assert.ok(!plan[b - 2].cutback || plan[b - 2].easierEdited, `B race in week ${b}`);
    }
  });

  test('a B race too soon to build for is flagged', () => {
    const plan = P.genPlan(twoRaces(6, 20));
    assert.ok(plan.raceTargets['r6Half marathonB'].short);
  });

  test('the A race still gets its full build after the B race', () => {
    const plan = P.genPlan(twoRaces(18, 29));
    const t = plan.raceTargets['r29Half marathonA'];
    assert.ok(!t.short);
    assert.equal(t.reachedVol, 40);
  });

  test('B races keep their short taper and quicker recovery', () => {
    const plan = P.genPlan(twoRaces(18, 29));
    assert.deepEqual(phases(plan).slice(17, 21), ['taper', 'race', 'recovery', 'build']);
  });

  test('C races set no targets', () => {
    const plan = P.genPlan(makeState({ races: [race(10, { dist: 'Half marathon', priority: 'C' })] }));
    assert.deepEqual(plan.raceTargets, {});
  });
});

describe('the plan rolls forward', () => {
  test('it always reaches at least a year past today', () => {
    for (const weeksIn of [0, 30, 100, 300]) {
      const today = P.addDays(TODAY, weeksIn * 7);
      const plan = P.genPlan(makeState(), { today });
      assert.ok(plan.length >= weeksIn + 52, `${weeksIn} weeks in: ${plan.length} weeks`);
      assert.equal(Math.round((plan[plan.length - 1].start - plan[0].start) / P.DAY), (plan.length - 1) * 7);
      assert.ok(plan.every((w) => w.start.getDay() === 1), 'every week starts on a Monday, across daylight-saving changes');
    }
  });

  test('a race years ahead extends the plan to it, with room for its recovery', () => {
    const plan = P.genPlan(makeState({ races: [race(150, { dist: 'Marathon' })] }), { today: TODAY });
    assert.ok(plan.length >= 150 + 4);
    assert.equal(plan[150].phase, 'race');
    assert.deepEqual(phases(plan).slice(151, 154), ['recovery', 'recovery', 'recovery']);
  });

  test('races a year apart each get their own build', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20 }, races: [race(30, { dist: 'Half marathon' }), race(82, { dist: 'Half marathon' })] }), { today: TODAY });
    assert.ok(!plan.raceTargets.r30HalfmarathonA && Object.keys(plan.raceTargets).length === 2);
    for (const t of Object.values(plan.raceTargets)) assert.ok(!t.short);
  });

  test('it never goes beyond 10 years', () => {
    const plan = P.genPlan(makeState(), { today: P.addDays(TODAY, 600 * 7) });
    assert.equal(plan.length, P.MAX_WEEKS);
  });

  test('the view starts 8 weeks before today, within the plan', () => {
    const plan = P.genPlan(makeState(), { today: P.addDays(TODAY, 40 * 7) });
    assert.equal(P.defaultWindowStart(plan, P.addDays(TODAY, 40 * 7)), 32);
    assert.equal(P.defaultWindowStart(plan, TODAY), 0, 'never before the start');
    assert.equal(P.defaultWindowStart(plan, P.addDays(TODAY, 10000)), plan.length - P.N, 'never past the end');
  });

  test('history is kept: weeks long ago still carry their data', () => {
    const state = P.normalize({ settings: { start: '2026-12-07', baseVol: 30 }, weeks: { '2026-12-14': { notes: 'first week back', actual: 28 } } });
    const plan = P.genPlan(state, { today: new Date(2029, 5, 1) });
    assert.ok(plan.length > 52 * 2);
    assert.equal(P.weekData(state, plan[1]).notes, 'first week back');
  });
});
