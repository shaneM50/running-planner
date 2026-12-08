'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/plan.js');
const SEED = require('../exercises.seed');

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

describe('date and number helpers', () => {
  test('parse accepts YYYY-MM-DD and rejects anything else', () => {
    assert.deepEqual(P.parse('2027-03-28'), new Date(2027, 2, 28));
    for (const bad of ['', null, undefined, '2027-3-28', '28/03/2027', 'not a date']) {
      assert.equal(P.parse(bad), null, String(bad));
    }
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
  test('defaults start on the Monday of today with one A marathon', () => {
    const s = P.defaults(new Date(2026, 11, 10));
    assert.equal(s.settings.start, '2026-12-07');
    assert.equal(s.races.length, 1);
    assert.equal(s.races[0].priority, 'A');
    assert.equal(s.races[0].dist, 'Marathon');
  });

  test('normalize turns junk into a usable state', () => {
    for (const junk of [null, undefined, 42, 'x', []]) {
      const s = P.normalize(junk);
      assert.ok(P.parse(s.settings.start));
      assert.ok(Array.isArray(s.races));
    }
  });

  test('normalize clamps and repairs settings', () => {
    const s = P.normalize({ settings: { days: 12, units: 'furlongs', baseVol: -5, peakVol: 'lots', start: 'soon', longDay: 9 } });
    assert.equal(s.settings.days, 7);
    assert.equal(s.settings.units, 'km');
    assert.ok(s.settings.baseVol > 0);
    assert.ok(s.settings.peakVol > 0);
    assert.ok(P.parse(s.settings.start));
    assert.equal(s.settings.longDay, 2);
    assert.equal(P.normalize({ settings: { days: 1 } }).settings.days, 3);
  });

  test('normalize repairs races and drops non-objects', () => {
    const s = P.normalize({ races: [null, 'x', { name: 'Odd', dist: '3K', priority: 'Z', date: '2027-01-01' }] });
    assert.equal(s.races.length, 1);
    assert.equal(s.races[0].dist, '10K');
    assert.equal(s.races[0].priority, 'B');
    assert.ok(s.races[0].id);
  });

  test('normalize keeps saved weeks', () => {
    const s = P.normalize({ weeks: { 3: { override: 40, notes: 'hi' } } });
    assert.equal(s.weeks[3].override, 40);
  });
});

describe('genPlan: structure', () => {
  test('returns 52 consecutive weeks starting on Mondays', () => {
    const plan = P.genPlan(makeState());
    assert.equal(plan.length, 52);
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

  test('races outside the 52 weeks or without a date are ignored', () => {
    const s = makeState({ races: [race(-2), race(60), { id: 'x', name: 'No date', dist: '5K', priority: 'A', date: '' }] });
    assert.ok(phases(P.genPlan(s)).every((p) => p === 'base'));
  });
});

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

describe('genPlan: weekly volume', () => {
  test('first week equals current volume', () => {
    assert.equal(P.genPlan(makeState({ settings: { baseVol: 33 } }))[0].vol, 33);
  });

  test('volume never rises more than 8% a week (allowing for rounding)', () => {
    const plan = P.genPlan(makeState({ races: [race(30)] }));
    let last = plan[0].vol;
    for (const w of plan.slice(1)) {
      if (w.phase === 'race') break;
      if (!w.cutback) { assert.ok(w.vol <= Math.round(last * 1.08) + 1, `week ${w.i}: ${w.vol} after ${last}`); last = w.vol; }
    }
  });

  test('every fourth training week is an easier week at about 85%', () => {
    const plan = P.genPlan(makeState());
    plan.forEach((w) => assert.equal(w.cutback, (w.i + 1) % 4 === 0, `week ${w.i}`));
    assert.equal(P.CUTBACK, 0.85);
    assert.ok(Math.abs(plan[3].vol - plan[2].vol * 1.08 * 0.85) <= 1);
  });

  test('no easier weeks during peak, and peak weeks are never below the first taper week', () => {
    for (const dist of Object.keys(P.DIST)) {
      for (let w = 12; w <= 30; w++) {
        const plan = P.genPlan(makeState({ races: [race(w, { dist })] }));
        const peak = plan.filter((x) => x.phase === 'peak');
        assert.ok(peak.every((x) => !x.cutback), `${dist} race in week ${w}`);
        const firstTaper = plan.find((x) => x.phase === 'taper');
        assert.ok(peak.every((x) => x.vol >= firstTaper.vol), `${dist} race in week ${w}`);
      }
    }
  });

  test('an easier week is never below 80% of the week before it', () => {
    const plan = P.genPlan(makeState({ races: [race(20), race(40, { dist: 'Half marathon' })] }));
    plan.filter((w) => w.cutback && w.i > 0 && !plan[w.i - 1].cutback && ['base', 'build'].includes(plan[w.i - 1].phase))
      .forEach((w) => assert.ok(w.vol >= plan[w.i - 1].vol * 0.8, `week ${w.i}: ${w.vol} after ${plan[w.i - 1].vol}`));
  });

  test('base volume levels off at 80% of peak', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 30, peakVol: 60 } }));
    assert.ok(plan.every((w) => w.vol <= 48));
    assert.equal(Math.max(...plan.map((w) => w.vol)), 48);
  });

  test('training weeks never exceed peak volume', () => {
    for (const dist of Object.keys(P.DIST)) {
      const plan = P.genPlan(makeState({ settings: { peakVol: 70 }, races: [race(25, { dist })] }));
      plan.filter((w) => w.phase !== 'race').forEach((w) => assert.ok(w.vol <= 70, `${dist} week ${w.i}: ${w.vol}`));
      assert.equal(Math.max(...plan.filter((w) => w.phase === 'peak').map((w) => w.vol)), 70, dist);
    }
  });

  test('taper weeks step down and race week includes the race distance', () => {
    const plan = P.genPlan(makeState({ races: [race(25)] }));
    assert.ok(plan[23].vol < plan[22].vol);
    assert.ok(plan[24].vol < plan[23].vol);
    assert.ok(plan[25].vol >= 42.2);
  });

  test('race week volume covers the race in miles too', () => {
    const plan = P.genPlan(makeState({ settings: { units: 'mi', baseVol: 10, peakVol: 15 }, races: [race(25)] }));
    assert.ok(plan[25].vol >= 26.2);
  });

  test('recovery weeks are well below the week before the race', () => {
    const plan = P.genPlan(makeState({ races: [race(25)] }));
    assert.ok(plan[26].vol < plan[22].vol * 0.6);
    assert.ok(plan[27].vol > plan[26].vol);
  });

  test('a manual override replaces the volume but keeps the suggestion', () => {
    const plan = P.genPlan(makeState({ weeks: { 5: { override: 99 } } }));
    assert.equal(plan[5].vol, 99);
    assert.notEqual(plan[5].auto, 99);
    assert.equal(P.genPlan(makeState({ weeks: { 5: { override: '' } } }))[5].vol, plan[5].auto);
  });

  test('peak lower than current volume still produces a sensible plan', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 50, peakVol: 30 }, races: [race(20)] }));
    assert.ok(plan.every((w) => Number.isFinite(w.vol) && w.vol > 0));
  });
});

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
    assert.ok(slugs(0).includes('strides'));
    assert.ok(slugs(0).includes('long-run'));
    assert.ok(slugs(13).includes('tempo-run'));
    assert.ok(slugs(13).includes('intervals-1k'));
    assert.ok(slugs(20).includes('long-run-mp'));
    assert.ok(slugs(20).includes('mp-2x20'));
    assert.ok(slugs(23).includes('taper-sharpener'));
    assert.ok(slugs(23).includes('long-run-short'));
    assert.ok(slugs(26).filter((s) => s !== 'rest').every((s) => s === 'recovery-run'));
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
    assert.ok(after[6].dist > before[6].dist);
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
    assert.ok(daysOf(state, plan, 6).some((d) => d.slug === 'tempo-run'));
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

describe('racing every few months: races keep their own weeks', () => {
  // Three A half marathons 12 and 14 weeks apart, like a real season.
  const season = () => makeState({
    settings: { baseVol: 20, peakVol: 35 },
    races: [race(18, { dist: 'Half marathon', name: 'First' }), race(30, { dist: 'Half marathon', name: 'Second' }), race(44, { dist: 'Half marathon', name: 'Third' })],
  });

  test('a later race’s build can’t take over an earlier race’s taper', () => {
    const p = phases(P.genPlan(season()));
    assert.deepEqual(p.slice(16, 19), ['taper', 'taper', 'race']);
    assert.deepEqual(p.slice(28, 31), ['taper', 'taper', 'race']);
    assert.deepEqual(p.slice(42, 45), ['taper', 'taper', 'race']);
  });

  test('each cycle goes recovery, base, build, peak, taper', () => {
    const plan = P.genPlan(season());
    const between = phases(plan).slice(19, 30);
    assert.deepEqual(between.slice(0, 3), ['recovery', 'recovery', 'base']);
    const firstBuild = between.indexOf('build'), firstPeak = between.indexOf('peak');
    assert.ok(firstBuild > 2 && firstPeak > firstBuild, between.join(' '));
    assert.deepEqual(between.slice(-2), ['taper', 'taper']);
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

describe('reverse taper after a race', () => {
  const pre = (plan, i) => plan[i - 3].vol; // a peak week before the taper
  test('half marathon: about 50% then 78% of the pre-race level, then base at 80%', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20, peakVol: 40 }, races: [race(20, { dist: 'Half marathon' })] }));
    const level = 40; // reached in the peak weeks
    assert.equal(pre(plan, 20), level);
    assert.deepEqual(phases(plan).slice(21, 24), ['recovery', 'recovery', 'base']);
    assert.equal(plan[21].vol, Math.round(level * 0.5));
    assert.equal(plan[22].vol, Math.round(level * 0.78));
    assert.equal(plan[23].vol, Math.round(level * 0.8));
  });

  test('marathon: 35%, 55%, 80%, then base', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 30, peakVol: 60 }, races: [race(20, { dist: 'Marathon' })] }));
    assert.deepEqual([21, 22, 23].map((i) => plan[i].vol), [21, 33, 48].map((x) => x));
    assert.equal(plan[24].phase, 'base');
    assert.equal(plan[24].vol, 48);
  });

  test('volume never jumps straight back to peak after a race', () => {
    const plan = P.genPlan(makeState({ settings: { baseVol: 20, peakVol: 35 }, races: [race(18, { dist: 'Half marathon' }), race(30, { dist: 'Half marathon' })] }));
    // From the first week back at base, it climbs at most ~8% a week.
    for (let i = 22; i < 28; i++) {
      if (plan[i].cutback || plan[i - 1].cutback) continue;
      assert.ok(plan[i].vol <= Math.round(plan[i - 1].vol * 1.08) + 1, `week ${i}: ${plan[i].vol} after ${plan[i - 1].vol}`);
    }
    assert.ok(plan[21].vol < 35 * 0.85, 'first week back is at base, not peak');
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


describe('weekly strength session', () => {
  const strengthDays = (state, plan, i) => daysOf(state, plan, i).map((d, k) => (d.extras.some((e) => e.slug === 'strength') ? k : null)).filter((k) => k != null);

  test('one in every base, build and peak week; none in taper, race or recovery weeks', () => {
    const state = makeState({ races: [race(20), race(36, { dist: 'Half marathon' })] });
    const plan = P.genPlan(state);
    for (const w of plan) {
      const n = strengthDays(state, plan, w.i).length;
      assert.equal(n, ['base', 'build', 'peak'].includes(w.phase) ? 1 : 0, `week ${w.i} (${w.phase})`);
    }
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

  test('can be switched off in the setup', () => {
    const state = makeState({ settings: { strength: false } });
    const plan = P.genPlan(state);
    assert.ok(plan.every((w) => strengthDays(state, plan, w.i).length === 0));
  });

  test('is on by default, including for plans saved before it existed', () => {
    assert.equal(P.defaults(TODAY).settings.strength, true);
    assert.equal(P.normalize({ settings: { days: 4 } }).settings.strength, true);
    assert.equal(P.normalize({ settings: { strength: false } }).settings.strength, false);
  });

  test('can be moved to another day, or skipped, for one week', () => {
    const moved = makeState({ weeks: { 2: { strength: 0 } } });
    assert.deepEqual(strengthDays(moved, P.genPlan(moved), 2), [0]);
    const skipped = makeState({ weeks: { 2: { strength: 'none' } } });
    assert.deepEqual(strengthDays(skipped, P.genPlan(skipped), 2), []);
    assert.equal(strengthDays(skipped, P.genPlan(skipped), 3).length, 1, 'other weeks unchanged');
  });

  test('a week can have one even when it’s switched off in the setup', () => {
    const state = makeState({ settings: { strength: false }, weeks: { 2: { strength: 3 } } });
    assert.deepEqual(strengthDays(state, P.genPlan(state), 2), [3]);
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

  test('5 run days still get two workouts and the same weekly total', () => {
    const state = makeState({ races: [race(25)] });
    const plan = P.genPlan(state);
    const days = daysOf(state, plan, 13);
    assert.equal(days.filter((d) => EX[d.slug].category === 'workout').length, 2);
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
    const state = makeState({ settings: { strength: false }, weeks: { 2: { extras: { 1: [{ slug: 'strength' }, { slug: 'cross-training' }] } } } });
    const days = daysOf(state, P.genPlan(state), 2);
    assert.deepEqual(days[1].extras.map((e) => e.slug), ['strength', 'cross-training']);
    assert.ok(days[1].extras.every((e) => !e.isRun && e.dist === 0));
    assert.equal(days[1].slug, 'hill-sprints', 'main session unchanged');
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

  test('an easier week shortens the long run and drops the second workout', () => {
    const state = makeState({ races: [race(25)], weeks: { 13: { easier: true } } });
    const days = daysOf(state, P.genPlan(state), 13);
    assert.ok(days.some((d) => d.slug === 'long-run-short'));
    assert.equal(days.filter((d) => EX[d.slug].category === 'workout').length, 1);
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

