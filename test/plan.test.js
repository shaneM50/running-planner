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
