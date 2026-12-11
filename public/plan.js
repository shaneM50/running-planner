/*
 * Training plan logic: pure functions with no DOM access, so the browser
 * app and the Node test suite share exactly the same code.
 * In the browser this file sets window.Planner; in Node it is a CommonJS module.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Planner = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- constants ---------- */
// N: weeks shown at a time (the chart, the overall PDF). The plan itself rolls
// on: at least a year past today, and past the furthest race, up to MAX_WEEKS.
const DAY = 864e5, N = 52, MAX_WEEKS = 520, HORIZON = 104;
const DN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DN_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const PH = {
  base: { name: 'Base', desc: 'Build aerobic durability with mostly easy running. Strides and hill sprints keep your legs quick without adding fatigue.' },
  build: { name: 'Build', desc: 'Threshold and interval sessions come in while volume keeps climbing. Keep easy days truly easy.' },
  peak: { name: 'Peak', desc: 'Your hardest, most race-specific weeks. Sessions rehearse goal pace and the long run carries race-pace work.' },
  taper: { name: 'Taper', desc: 'Volume comes down so you arrive fresh. Keep a little intensity so your legs stay sharp.' },
  race: { name: 'Race week', desc: 'Stay rested, keep runs short, and trust the work you’ve done.' },
  recovery: { name: 'Recovery', desc: 'Easy running only while your body absorbs the race. Cross-training is a good swap for any run.' },
};
const CAT_NAMES = {
  easy: 'Easy', long: 'Long run', workout: 'Workout', race: 'Race', recovery: 'Recovery',
  cross: 'Cross-training', strength: 'Strength', rest: 'Rest',
};
// How much of the week's volume each kind of day gets (relative weights).
const CAT_WEIGHT = { easy: 1, recovery: 1, long: 2.3, workout: 1.1, race: 0, cross: 0, strength: 0, rest: 0 };
const DIST = { '5K': [5, 3.1], '10K': [10, 6.2], 'Half marathon': [21.1, 13.1], 'Marathon': [42.2, 26.2] };

/*
 * Coaching targets per race distance, from established coaching guidelines,
 * at the cautious low end of every range:
 *   vol       indicative peak weekly volume, km
 *   longRun   peak long run, km (at or just below the typical longest run for the distance)
 * Peak weekly volume is lower with only 3 run days, so midweek runs stay modest.
 */
const TARGETS = {
  '5K': { vol: 25, longRun: 10 },
  '10K': { vol: 30, longRun: 14 },
  'Half marathon': { vol: 40, longRun: 18 },
  'Marathon': { vol: 55, longRun: 30 },
};
const THREE_DAY_FACTOR = 0.95;
/**
 * A "gentle" weekly rise. Plans use the smallest rise that reaches the target
 * in time, up to the safe maximum for the current volume; rises above this are
 * allowed but flagged, since those maximums are ceilings, not targets.
 */
const GENTLE_STEP = 0.10;
/** The safe maximum weekly increase for a current weekly volume, in km. */
function maxWeeklyIncrease(km) {
  return km < 8 ? 0.5 : km < 17 ? 0.35 : km < 33 ? 0.25 : km < 49 ? 0.2 : km < 65 ? 0.15 : km < 81 ? 0.1 : 0.07;
}
/** Longest the long run may be as a share of the week, by run days (more days, smaller share). */
const LONG_SHARE = { 3: 0.5, 4: 0.45, 5: 0.4, 6: 0.35, 7: 0.3 };
/** A starting estimate of the long run from weekly volume, used if none is given. */
const LONG_START = { 3: 0.4, 4: 0.35, 5: 0.33, 6: 0.3, 7: 0.27 };
/**
 * After a race: the reverse taper, as shares of the pre-race level, one per
 * week. All-out (A) races get the full ramp; controlled-effort (B) races
 * skip the first, lightest week. C races are training runs: no recovery.
 * Roughly one easy day per mile raced: ~2 weeks for a half, ~3–4 for a full.
 */
const RECOVERY = { '5K': [0.65], '10K': [0.6], 'Half marathon': [0.5, 0.78], 'Marathon': [0.35, 0.55, 0.8] };
/**
 * Missed running. The guidelines: after missed weeks or illness, hold or reduce
 * volume rather than catching up. A finished week logged under 75% of plan
 * counts as short. The next training week then repeats the last week you
 * completed in full (a hold), or after 2 or more short weeks in a row drops
 * to 80% of it (a reduction), and builds again normally from there.
 */
const SHORT_WEEK = 0.75;
const REDUCE_AFTER_MISSED = 0.8;

/**
 * A recovery (easier) week keeps this share of the current level: a 30% cut,
 * the cautious end of the usual 30–50%. All easy running, RPE 6 or below.
 */
const CUTBACK = 0.7;

/** Where volume settles after recovery: back to base, not back to peak. */
const RETURN_LEVEL = { A: 0.8, B: 0.9 };

function recoveryFactors(r) {
  if (r.priority === 'C') return [];
  const a = RECOVERY[r.dist];
  if (r.priority === 'A') return a;
  return a.length > 1 ? a.slice(1) : [Math.min(0.85, a[0] + 0.15)];
}

// Taper weeks before race week. The longest run then falls 2 weeks before a
// 5K, 10K or half marathon and 3 weeks before a marathon, as the guidelines set out.
const TAPER = { '5K': 1, '10K': 1, 'Half marathon': 1, 'Marathon': 2 };
// Run days, counted back from the long run (0). Up to 5 days a week there's
// a rest day on both sides of the long run (-1 and +1, which is -6). Six days
// keep the rest day after it; seven days have none.
const PATTERNS = { 3: [0, -3, -5], 4: [0, -2, -3, -5], 5: [0, -2, -3, -4, -5], 6: [0, -1, -2, -3, -4, -5], 7: [0, -1, -2, -3, -4, -5, -6] };
// Which library workout each phase uses for the long run (L) and quality days (a, b).
// One quality session a week at most, as the guidelines set out. 'a' is that
// session; base weeks only get strides, and the first 4 weeks are all easy.
const PHASE_EX = {
  base: { L: 'long-run', a: 'strides' },
  build: { L: 'long-run-steady-finish', a: 'tempo-run' },
  taper: { L: 'long-run-short', a: 'taper-sharpener' },
  recovery: { L: 'recovery-run', a: null },
};
// Build-phase quality: shorter and faster for 5K and 10K, longer and closer
// to race pace for the half and marathon.
const BUILD_EX = { '5K': 'intervals-1k', '10K': 'intervals-1k', 'Half marathon': 'tempo-run', 'Marathon': 'tempo-run' };
const PEAK_EX = {
  'Marathon': { L: 'long-run-mp', a: 'mp-2x20' },
  'Half marathon': { L: 'long-run-hmp', a: 'hmp-3x15' },
  '10K': { L: 'long-run', a: '10k-pace-1k' },
  '5K': { L: 'long-run', a: '5k-400s' },
};
/** The first weeks of a plan are all easy, before any quality work. */
const ALL_EASY_WEEKS = 4;

/* ---------- date and number helpers ---------- */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
/** A YYYY-MM-DD date, or null. Impossible dates (like 2026-13-40) are rejected, not rolled over. */
const parse = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return null;
  const d = new Date(+m[1], m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === m[2] - 1 && d.getDate() === +m[3] ? d : null;
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
const r1 = (v) => Math.round(v * 2) / 2;
const uid = () => Math.random().toString(36).slice(2, 9);
const mod7 = (n) => ((n % 7) + 7) % 7;


const P_isDate = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !!parse(x);

/* ---------- week data, stored by date ---------- */
/**
 * Each week's choices and logs (notes, ticks, distances, swaps, added
 * workouts, missed weeks...) are stored under the date of its Monday, like
 * "2026-12-07". So they stay with the real week they belong to, whatever the
 * plan's start date and however far the plan reaches.
 */
const weekKey = (w) => iso(w.start);
const NO_DATA = Object.freeze({});
/** A week's stored data (read-only; may be an empty object). */
function weekData(state, w) {
  const all = state && state.weeks;
  if (!all) return NO_DATA;
  // Plans saved before dates were used stored weeks by number; normalize()
  // converts them, and this fallback covers anything not yet converted.
  return all[weekKey(w)] || all[w.i] || NO_DATA;
}

/* ---------- state ---------- */
function defaults(today = new Date()) {
  return {
    settings: { start: iso(monday(today)), units: 'km', baseVol: 30, longRun: 10, days: 5, longDay: 6 },
    races: [],
    weeks: {},
    restarts: [],
  };
}
function normalize(s) {
  const d = defaults();
  if (!s || typeof s !== 'object') return d;
  const st = Object.assign({}, d.settings, s.settings || {});
  st.baseVol = Math.max(1, +st.baseVol || d.settings.baseVol);
  st.days = Math.min(7, Math.max(3, +st.days || 5));
  st.longDay = mod7(+st.longDay || 0);
  if (!parse(st.start)) st.start = d.settings.start;
  // Settings from earlier versions: peak volume now comes from each race,
  // and strength is always part of the plan.
  delete st.peakVol; delete st.strength;
  const lr = Number((s.settings || {}).longRun);
  st.longRun = Number.isFinite(lr) && lr > 0 ? Math.min(lr, 60) : Math.max(1, Math.round(st.baseVol * LONG_START[st.days] * 2) / 2);
  if (st.units !== 'mi') st.units = 'km';
  const races = Array.isArray(s.races) ? s.races.filter((r) => r && typeof r === 'object').map((r) => ({
    id: String(r.id || uid()), name: String(r.name || ''), date: String(r.date || ''),
    dist: DIST[r.dist] ? r.dist : r.dist === 'Ultra' ? 'Marathon' : '10K', priority: ['A', 'B', 'C'].includes(r.priority) ? r.priority : 'B',
  })) : [];
  const weeks = {};
  if (s.weeks && typeof s.weeks === 'object' && !Array.isArray(s.weeks)) {
    const start = monday(parse(st.start));
    // Dates first, then weeks stored by number in earlier versions, moved to
    // the date they meant. A date already there wins.
    for (const [k, v] of Object.entries(s.weeks)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && typeof v === 'object') weeks[k] = v;
    for (const [k, v] of Object.entries(s.weeks)) {
      if (!/^\d+$/.test(k) || !v || typeof v !== 'object') continue;
      const key = iso(addDays(start, Number(k) * 7));
      if (!weeks[key]) weeks[key] = v;
    }
  }
  // Fresh starts after a break or injury: from that week, the plan builds
  // from the running entered then, instead of carrying on from before.
  const restarts = (Array.isArray(s.restarts) ? s.restarts : [])
    .filter((r) => r && P_isDate(r.from) && +r.baseVol > 0 && +r.longRun > 0)
    .map((r) => ({ from: iso(monday(parse(r.from))), baseVol: +r.baseVol, longRun: Math.min(+r.longRun, 60) }))
    .sort((a, b) => a.from.localeCompare(b.from))
    .filter((r, i, a) => i === a.length - 1 || a[i + 1].from !== r.from); // one per week: the latest
  return { settings: st, races, weeks, restarts };
}

/* ---------- plan generation ---------- */
/** Phases a runner can choose for a week (race weeks come from races). */
const EDITABLE_PHASES = ['base', 'build', 'peak', 'taper', 'recovery'];

/** A run's distance the runner typed in, or null. */
function dayEdit(wd, k) {
  const v = wd.dist && wd.dist[k];
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return v != null && Number.isFinite(n) && n >= 0 && n <= 400 ? n : null;
}

/**
 * Build the 52-week plan. With `exercises` (the workout library), each
 * week's `total` also accounts for distances the runner edited and for
 * workout swaps; without it, `total` is simply the planned volume.
 */
function genPlan(state, { exercises, today = new Date() } = {}) {
  const st = state.settings, start = monday(parse(st.start));
  const weeksFromStart = (d) => Math.round((monday(d) - start) / DAY / 7);
  const allRaces = state.races.map((r) => { const d = parse(r.date); return d ? Object.assign({}, r, { d, w: weeksFromStart(d) }) : null; })
    .filter((r) => r && r.w >= 0 && r.w < MAX_WEEKS);
  // How far the plan reaches: a year past today, and past the furthest race
  // with room for its recovery, but never more than MAX_WEEKS.
  const furthest = allRaces.reduce((m, r) => Math.max(m, r.w), -1);
  // How far ahead: 2 years past today (so there's always a year to look ahead to
  // beyond the current view), and past the furthest race with room for recovery.
  const NW = Math.min(MAX_WEEKS, Math.max(N, weeksFromStart(today) + HORIZON, furthest + 9));
  const weeks = Array.from({ length: NW }, (_, i) => ({ i, start: addDays(start, i * 7), phase: 'base', factor: null, races: [], cutback: false, vol: 0, auto: 0 }));
  const ok = (w) => w >= 0 && w < NW;
  const races = allRaces.filter((r) => r.w < NW);
  const rank = { C: 0, B: 1, A: 2 };
  races.sort((a, b) => a.w - b.w || rank[b.priority] - rank[a.priority]);

  // Who each week belongs to. An A race's taper, race week, recovery and
  // first week back are its own: the next race's build can't take them.
  // B and C race weeks sit inside a build and don't stop it.
  const owner = Array(NW).fill(null); // null | 'A' | 'B' | 'C'
  const own = (w, who) => { if (ok(w)) owner[w] = who; };
  const free = (w) => ok(w) && owner[w] === null;

  // 1. Race weeks
  for (const r of races) weeks[r.w].races.push(r);
  for (const w of weeks) {
    if (!w.races.length) continue;
    w.races.sort((a, b) => rank[b.priority] - rank[a.priority]);
    w.phase = 'race';
    own(w.i, w.races[0].priority);
  }
  const mainRaces = races.filter((r) => weeks[r.w].races[0] === r); // one per race week

  // 2. Tapers: A races first, so they win over anything else
  for (const r of mainRaces.filter((x) => x.priority === 'A')) {
    const t = TAPER[r.dist], f = t === 2 ? [0.85, 0.7] : [0.75];
    for (let k = 0; k < t; k++) {
      const w = r.w - t + k;
      if (ok(w) && owner[w] !== 'A') { weeks[w].phase = 'taper'; weeks[w].factor = f[k]; own(w, 'A'); }
    }
  }
  for (const r of mainRaces.filter((x) => x.priority === 'B')) {
    const w = r.w - 1;
    if (free(w)) { weeks[w].phase = 'taper'; weeks[w].factor = 0.85; own(w, 'B'); }
  }

  // 3. Reverse taper after each race, then (after A races) a first week back at base
  for (const r of mainRaces) {
    const f = recoveryFactors(r);
    let w = r.w + 1, k = 0;
    for (; k < f.length && free(w); k++, w++) {
      Object.assign(weeks[w], { phase: 'recovery', factor: f[k], recIdx: k, recOf: r, recLast: k === f.length - 1 });
      own(w, r.priority);
    }
    if (k && k < f.length) weeks[w - 1].recLast = true; // cut short by the next race
    if (r.priority === 'A' && k && free(w)) { weeks[w].returnWeek = true; own(w, 'A'); }
  }

  // 4. Build and peak, counting back from each A race's taper through the
  //    weeks that are still free, and stopping at the previous A race's weeks.
  //    Close races get a shorter build; there's always some base first.
  for (const r of mainRaces.filter((x) => x.priority === 'A')) {
    const taperStart = r.w - TAPER[r.dist];
    const span = [];
    let hitPrev = false;
    for (let w = taperStart - 1; w >= 0; w--) {
      if (owner[w] === 'A') { hitPrev = true; break; }
      if (owner[w] === null) span.push(w); // B/C weeks inside the build keep their phase
    }
    let peakN, buildN;
    if (hitPrev) {
      // Between two A races: recovery and base come first, then a shorter cycle.
      const available = span.length - (span.length >= 8 ? 1 : 0); // a second base week when there's room
      peakN = available >= 9 ? 3 : available >= 6 ? 2 : available >= 3 ? 1 : 0;
      buildN = Math.min(8, available - peakN);
    } else {
      // The first race: up to 3 peak and 8 build weeks, as much as fits.
      peakN = Math.min(3, span.length);
      buildN = Math.min(8, span.length - peakN);
    }
    span.slice(0, peakN).forEach((w) => { weeks[w].phase = 'peak'; owner[w] = 'A'; });
    span.slice(peakN, peakN + buildN).forEach((w) => { weeks[w].phase = 'build'; owner[w] = 'A'; });
  }

  // Strength in taper and race weeks (rough guidelines; little
  // research exists): no lower-body work in a 5K, 10K or half marathon taper;
  // for a marathon, limited lower-body work in the first taper week only.
  // Core and upper body can continue throughout, lighter than usual.
  for (const w of weeks) {
    if (w.phase === 'race') { w.strengthSlug = 'strength-core'; continue; }
    if (w.phase !== 'taper') continue;
    let j = w.i + 1;
    while (j < NW && !weeks[j].races.length) j++;
    const r = j < NW ? weeks[j].races[0] : null;
    const firstTaperWeek = w.i === 0 || weeks[w.i - 1].phase !== 'taper';
    w.strengthSlug = r && r.priority === 'A' && r.dist === 'Marathon' && firstTaperWeek ? 'strength-light' : 'strength-core';
  }

  // Finished weeks keep the plan they had: a snapshot taken when the week ended.
  for (const w of weeks) {
    const fz = weekData(state, w).frozen;
    if (isFrozen(fz)) { w.frozen = fz; w.phase = fz.phase; }
  }

  // Phases the runner chose for particular weeks. Race weeks always stay race weeks.
  for (const w of weeks) {
    if (w.frozen) continue;
    const choice = weekData(state, w).phase;
    if (w.phase !== 'race' && EDITABLE_PHASES.includes(choice)) {
      w.autoPhase = w.phase;
      if (choice !== w.phase) { w.phase = choice; w.factor = null; }
      w.phaseEdited = true;
    }
  }

  const base = st.baseVol, ui = st.units === 'mi' ? 1 : 0;
  const toKm = ui ? 1.609344 : 1;
  const step = ui ? 0.5 : 1; // the long run grows about 1 km (or half a mile) a week
  const round1 = (x) => Math.round(x * 2) / 2;
  const isTraining = (w) => w.phase === 'base' || w.phase === 'build' || w.phase === 'peak';

  // Targets: each A and B race sets a peak weekly volume and peak long run
  // for its distance (you still need to be ready to finish a B race, even
  // if you're not racing it all out). Training weeks grow toward the next
  // such race's targets; with none ahead, volume holds steady. C races are
  // training runs and set no targets.
  const goalRaces = mainRaces.filter((r) => r.priority === 'A' || r.priority === 'B');
  const targetFor = (r) => {
    const t = TARGETS[r.dist];
    const vol = Math.round((t.vol * (st.days === 3 ? THREE_DAY_FACTOR : 1)) / toKm);
    // A races: the full taper. B races: one lighter week before race week.
    const taper = r.priority === 'A' ? TAPER[r.dist] : 1;
    return { vol, longRun: round1(t.longRun / toKm), peakEnd: r.w - taper - 1 };
  };
  const goalFor = (i) => goalRaces.find((r) => targetFor(r).peakEnd >= i) || null;

  // 1. Which training weeks are recovery (easier) weeks: one after every 3
  //    build weeks (every 2 for runners under 16 km a week). Before a race,
  //    the pattern is counted back from the last week before its taper, as
  //    the guidelines do: full, full, full, recovery, full, full, full... so the
  //    run-in to a taper is never more than 3 hard weeks. Weeks with no race
  //    ahead count forward from the start. The runner's choice always wins.
  const cycle = base * toKm < 16 ? 3 : 4;
  const anchored = new Set();
  for (const r of goalRaces) {
    // The run of training weeks leading to this race's taper, latest first.
    const seg = [];
    for (let j = targetFor(r).peakEnd; j >= 0 && isTraining(weeks[j]) && !anchored.has(j); j--) seg.push(j);
    const L = seg.length;
    const recovery = new Set(seg.map((_, idx) => idx).filter((idx) => idx % cycle === cycle - 1));
    // The block starts straight after easy weeks (the plan's start, or a
    // race and its recovery), so a recovery week right at the start wastes a
    // week. In the first week: drop it, so the block opens with 4 full weeks.
    // In the second: move it to the third (in a short block that can leave
    // just 2 full weeks before the taper, which is fine).
    const first = Math.max(...recovery, -1); // the earliest recovery week (largest idx)
    if (first >= 0) {
      const pos = L - 1 - first; // its position from the block's start
      if (pos === 0) recovery.delete(first);
      else if (pos === 1) { recovery.delete(first); if (first - 1 >= 1 && !recovery.has(first - 2)) recovery.add(first - 1); }
    }
    seg.forEach((j, idx) => { anchored.add(j); weeks[j].autoEasier = recovery.has(idx); });
  }
  let streak = 0;
  for (const w of weeks) {
    if (!isTraining(w) || anchored.has(w.i)) { streak = 0; continue; }
    streak++;
    w.autoEasier = streak % cycle === 0;
    if (weekData(state, w).easier === true) streak = 0; // a chosen easier week restarts the count
  }
  for (const w of weeks) {
    if (!isTraining(w)) continue;
    const choice = weekData(state, w).easier;
    if (choice === true || choice === false) w.easierEdited = true;
    w.cutback = choice === true || choice === false ? choice : !!w.autoEasier;
    if (w.frozen) w.cutback = !!w.frozen.cutback;
  }

  // 2. (Targets are set out above.)
  /** Full (not easier) training weeks after week i, up to and including week `last`. */
  const fullWeeksAfter = (i, last) => {
    let n = 0;
    for (let j = i + 1; j <= last && j < NW; j++) if (isTraining(weeks[j]) && !weeks[j].cutback) n++;
    return n;
  };

  // The long run's largest share of the week: lower with more run days, but
  // never below what the race's own targets need (18 of 40 km for a half,
  // 30 of 55 km for a marathon).
  const shareCap = (t) => Math.max(LONG_SHARE[st.days], t ? t.longRun / t.vol : 0);

  // 3. Volumes, week by week.
  // level: the current full-week volume. lastVol: the latest full week, which
  // tapers and races are measured from, so a taper is always below your last peak.
  let level = base, raceLevel = base, lastVol = base;
  const maxRise = {}; // the biggest weekly rise used on the way to each race
  let lr = st.longRun, lastLR = lr;
  // Missed running: the last full week you completed, and any short weeks since.
  const todayMonday = monday(today);
  let lastGood = { vol: base, longRun: lr }, shortRun = 0, pending = null;
  // The level being held when there's no race ahead: your starting volume,
  // or where you settled after a race or a fresh start. After missed weeks
  // lower things, the plan rebuilds toward it rather than staying low.
  let holdLevel = base, holdLR = lr;
  const restartAt = new Map((state.restarts || []).map((r) => [r.from, r]));
  for (const w of weeks) {
    let v;
    // A fresh start entered for this week: build from that running from here on.
    const rs = restartAt.get(weekKey(w));
    if (rs) {
      level = lastVol = raceLevel = rs.baseVol;
      lr = lastLR = rs.longRun;
      lastGood = { vol: rs.baseVol, longRun: rs.longRun };
      holdLevel = rs.baseVol; holdLR = rs.longRun;
      shortRun = 0; pending = null;
      w.restart = rs;
    }
    if (isTraining(w)) {
      const g = goalFor(w.i);
      const t = g && targetFor(g);
      w.lrShare = shareCap(t);
      // After short weeks: hold at the last completed week, or reduce after 2+.
      if (pending) {
        const factor = pending.weeks >= 2 ? REDUCE_AFTER_MISSED : 1;
        const holdVol = lastGood.vol * factor;
        const info = { fromWeek: pending.week, logged: pending.logged, planned: pending.planned, missedWeeks: pending.weeks, reduced: factor < 1, missed: pending.missed };
        if (weekData(state, w).keepPlan) {
          w.holdSkipped = info; // the runner chose to keep the plan this time
        } else if (holdVol < level) {
          info.wouldBe = Math.round(w.cutback ? level * CUTBACK : level);
          level = holdVol;
          lastVol = Math.min(lastVol, holdVol);
          lr = Math.min(lr, round1(lastGood.longRun * factor));
          lastLR = Math.min(lastLR, lr);
          w.held = info;
        }
        pending = null;
      }
      if (w.cutback) {
        v = level * CUTBACK;
        w.longRun = round1(lastLR * CUTBACK);
      } else {
        v = level; lastVol = v;
        // Long run: about 1 km more each full week toward the race's peak
        // long run, but never too big a share of the week.
        if (t && lr < t.longRun) lr = Math.min(t.longRun, lr + step);
        else if (!t && lr < holdLR) lr = Math.min(holdLR, lr + step); // back to where it was
        lr = Math.min(lr, round1(v * shareCap(t)));
        w.longRun = round1(lr); lastLR = w.longRun;
        // Growth to next week: the smallest steady rate that reaches the
        // target by the race's peak week, never above the safe maximum for the
        // current volume (a ceiling, not a target). Never raised beyond that
        // to fit a date.
        if (t && level < t.vol) {
          const m = fullWeeksAfter(w.i, t.peakEnd);
          if (m > 0) {
            const needed = Math.pow(t.vol / level, 1 / m) - 1;
            const rate = Math.min(needed, maxWeeklyIncrease(level * toKm));
            level = Math.min(t.vol, level * (1 + rate));
            w.rise = rate;
            maxRise[g.id] = Math.max(maxRise[g.id] || 0, rate);
          }
        } else if (!t && level < holdLevel) {
          // No race ahead, but below the level being held (after missed weeks):
          // rebuild toward it gently, at most 10% a week, then hold there.
          const rate = Math.min(GENTLE_STEP, maxWeeklyIncrease(level * toKm));
          level = Math.min(holdLevel, level * (1 + rate));
          w.rise = rate;
        }
      }
    } else if (w.phase === 'race') {
      level = Math.min(level, lastVol);
      raceLevel = level; // the level you raced off; recovery is measured against it
      v = w.races.reduce((t, x) => t + DIST[x.dist][ui], 0) + level * ({ A: 0.3, B: 0.4, C: 0.6 })[w.races[0].priority];
    } else if (w.phase === 'recovery' && w.recOf) {
      // Reverse taper: a share of the pre-race level, then settle back at base.
      v = raceLevel * w.factor;
      if (w.recLast) {
        level = Math.max(base, Math.min(level, raceLevel * RETURN_LEVEL[w.recOf.priority]));
        lr = Math.min(lr, round1(level * shareCap(null)));
        holdLevel = level; holdLR = lr; // after a race, this is the level to hold
      }
    } else if (w.phase === 'recovery') {
      v = level * (w.factor || 0.6);
    } else {
      // Taper: measured from the last full week, long run shrinking with it.
      level = Math.min(level, lastVol);
      v = level * (w.factor || 0.8);
      w.longRun = round1(lastLR * (w.factor || 0.8));
      w.lrShare = 1;
    }
    w.auto = Math.round(v);
    const o = weekData(state, w).override;
    w.vol = (o != null && o !== '') ? +o : w.auto;
    w.total = w.vol;
    if (w.longRun != null) w.longRun = Math.min(w.longRun, round1(w.vol * (w.lrShare || shareCap(null))));

    // A finished week shows what was planned for it then. The weeks after it
    // carry on from that, growing at the rate worked out for this week.
    if (w.frozen) {
      const fz = w.frozen;
      if (isTraining(w) && !w.cutback && v > 0) { level = fz.vol * (level / v); lastVol = fz.vol; }
      if (fz.longRun != null && isTraining(w) && !w.cutback) { lr = fz.longRun; lastLR = fz.longRun; }
      w.auto = fz.vol; w.vol = fz.vol; w.total = fz.total; w.longRun = fz.longRun;
    }

    // Was this week short? A logged number is only judged once the week is
    // over, so ticking off Monday's run doesn't count as a short week. A week
    // marked missed counts straight away, even ahead of time: you know it's lost.
    const wd = weekData(state, w);
    const finished = addDays(w.start, 7) <= todayMonday;
    const n = wd.missed === true ? 0 : wd.actual === '' || wd.actual == null ? null : Number(wd.actual);
    if (isTraining(w)) {
      if (!finished && wd.missed !== true && n != null && Number.isFinite(n) && n < w.vol * SHORT_WEEK) w.shortSoFar = true;
      if ((finished || wd.missed === true) && n != null && Number.isFinite(n) && n < w.vol * SHORT_WEEK) {
        shortRun++;
        w.short = { logged: n, planned: w.vol, missed: wd.missed === true };
        pending = { week: w.i, logged: n, planned: w.vol, weeks: shortRun, missed: wd.missed === true };
      } else {
        shortRun = 0;
        if (!w.cutback) lastGood = { vol: w.vol, longRun: w.longRun != null ? w.longRun : lastGood.longRun };
      }
    } else {
      // Tapers, races and recovery reset things anyway.
      shortRun = 0; pending = null;
    }
  }

  // 4. Can each A and B race's targets be reached safely? If not, say so:
  //    the advice is a later or shorter race, not faster increases.
  weeks.raceTargets = {};
  for (const r of goalRaces) {
    const t = targetFor(r);
    const pw = t.peakEnd >= 0 ? weeks[t.peakEnd] : null;
    const reachedVol = pw && isTraining(pw) ? pw.auto : null;
    const reachedLR = pw && isTraining(pw) ? pw.longRun : null;
    weeks.raceTargets[r.id] = {
      targetVol: t.vol, longRun: t.longRun, reachedVol, reachedLR,
      holding: base >= t.vol, // already running at least the target: hold, don't raise
      maxRise: maxRise[r.id] || 0, steep: (maxRise[r.id] || 0) > GENTLE_STEP + 0.005,
      short: reachedVol == null || reachedVol < t.vol * 0.97 || reachedLR < t.longRun - step,
      peakWeek: t.peakEnd,
    };
  }
  // Weeks where the runner changed a run's distance add up differently.
  if (exercises) {
    for (const w of weeks) {
      if (w.frozen) continue; // its total was saved with it
      const wd = weekData(state, w);
      if ((wd.dist && Object.keys(wd.dist).length) || (wd.extras && Object.keys(wd.extras).length)) {
        const sum = sessions(w, { state, plan: weeks, exercises }).reduce((t, x) => t + dayDistance(x), 0);
        w.total = Math.round(sum * 10) / 10;
      }
    }
  }
  return weeks;
}

/**
 * Where the 52-week view starts by default: 8 weeks before today, so recent
 * weeks and the year ahead are both on screen, within the plan's range.
 */
function defaultWindowStart(plan, today = new Date()) {
  if (!plan.length) return 0;
  const idx = Math.round((monday(today) - plan[0].start) / DAY / 7);
  return Math.max(0, Math.min(idx - 8, plan.length - N));
}

/**
 * What the plan is currently building from: the latest fresh start on or
 * before `today`, or the running entered when the plan began.
 */
function currentStart(state, today = new Date()) {
  const key = iso(monday(today));
  const past = (state.restarts || []).filter((r) => r.from <= key);
  const r = past[past.length - 1];
  return r ? { from: r.from, baseVol: r.baseVol, longRun: r.longRun, restart: true }
    : { from: state.settings.start, baseVol: state.settings.baseVol, longRun: state.settings.longRun, restart: false };
}

/* ---------- finished weeks ---------- */
/** Is this a usable snapshot of a finished week? */
function isFrozen(fz) {
  return !!fz && typeof fz === 'object' && PH[fz.phase] && Number.isFinite(fz.vol) && Number.isFinite(fz.total)
    && Array.isArray(fz.days) && fz.days.length === 7 && fz.days.every((d) => d && typeof d.slug === 'string' && Number.isFinite(d.dist));
}

/**
 * A snapshot of a week's plan as it stands, to keep once the week is over:
 * its phase, distance and long run, and each day's workouts and distances.
 */
function freezeWeek(w, { state, plan, exercises }) {
  const days = sessions(w, { state, plan, exercises }).map((d) => {
    const x = { slug: d.slug, dist: d.dist };
    if (d.note) x.note = d.note;
    if (d.swapped) { x.swapped = true; x.planned = d.planned; }
    if (d.edited) x.edited = true;
    if (d.extras && d.extras.length) x.extras = d.extras.map((e) => ({ slug: e.slug, dist: e.dist, isRun: !!e.isRun, ...(e.auto ? { auto: true } : {}) }));
    return x;
  });
  return { phase: w.phase, vol: w.vol, total: w.total, cutback: !!w.cutback, longRun: w.longRun == null ? null : w.longRun, days };
}

/** Weeks that have finished (before this week) and haven't been saved as they were yet. */
function weeksToFreeze(plan, state, today = new Date()) {
  const thisMonday = monday(today);
  return plan.filter((w) => addDays(w.start, 7) <= thisMonday && !isFrozen(weekData(state, w).frozen));
}

/** A day's total distance: its main session plus any extra runs. */
function dayDistance(day) {
  return day.dist + (day.extras || []).reduce((t, e) => t + (e.dist || 0), 0);
}

/** A sentence about what the week is for, including the weeks around races. */
function describeWeek(w) {
  const listen = ' Hold back if you notice lingering soreness, heavy legs on easy runs, a raised resting heart rate, poor sleep, or a pain that doesn’t ease as you run.';
  if (w.phase === 'recovery' && w.recOf) {
    const pct = Math.round(w.factor * 100);
    if (!(w.recIdx > 0)) {
      return `Recovery after ${w.recOf.name || w.recOf.dist}: about ${pct}% of your pre-race volume, all easy. Take a day or two off or cross-train right after the race, then do short, easy runs. No hard workouts yet.` + listen;
    }
    return `Reverse taper: volume builds back gradually, to about ${pct}% of your pre-race level. Still mostly easy; strides are fine late in the week, but no hard workouts yet.` + listen;
  }
  if (w.cutback && TRAINING_PHASES.includes(w.phase)) {
    return 'Recovery week: about 30% less volume and a shorter long run, all easy (RPE 6 or below, comfortably conversational). It lets the last three weeks of training sink in before the next block.' + listen;
  }
  if (w.i < ALL_EASY_WEEKS && TRAINING_PHASES.includes(w.phase)) {
    return 'Getting started: all easy running while your body adapts to the routine. One quality session a week comes in after the first four weeks.';
  }
  if (w.returnWeek && w.phase === 'base') {
    return 'Back to base volume after the race, not back to peak, with one light workout. Bring volume back first and intensity after it: stacking both too soon is where most post-race injuries come from.' + listen;
  }
  if (w.phase === 'taper') {
    return PH.taper.desc + (w.strengthSlug === 'strength-light'
      ? ' Strength: a light session this week (a little lower-body work, body weight only), then core and upper body only until the race.'
      : ' Strength: core and upper body only, lighter than usual: no lower-body work until after the race.') + ' Nothing new during a taper.';
  }
  return PH[w.phase].desc;
}

function nextGoal(plan, i) {
  const later = plan.slice(i).flatMap((w) => w.races);
  return later.find((r) => r.priority === 'A') || later[0] || null;
}

/* ---------- daily sessions ---------- */
function sessions(wk, { state, plan, exercises = {} }) {
  // A finished week: the days exactly as they were planned.
  if (wk.frozen) return wk.frozen.days.map((d) => ({ ...d, editable: false, extras: (d.extras || []).map((e) => ({ ...e })) }));
  const EX = exercises;
  const st = state.settings, L = st.longDay, ui = st.units === 'mi' ? 1 : 0;
  const run = new Set(PATTERNS[st.days].map((o) => mod7(L + o)));
  const raceR = wk.races[0];
  const raceDay = raceR ? mod7(raceR.d.getDay() - 1) : null;
  const pick = (pref) => { for (const off of [0, -1, 1, -2, 2]) { const d = mod7(pref + off); if (run.has(d) && d !== L && d !== raceDay) return d; } return null; };
  const ph = wk.phase, goal = nextGoal(plan, wk.i), gd = goal ? goal.dist : '10K';
  const days = DN.map(() => ({ slug: 'rest', w: 0 }));
  run.forEach((d) => { days[d] = { slug: 'easy-run', w: 1 }; });

  if (ph === 'race') {
    run.add(raceDay);
    days.forEach((x) => { if (x.slug !== 'rest') x.w = 0.7; });
    const before = mod7(raceDay - 1);
    // A short shakeout the day before the race, even if that's normally a rest day.
    if (before < raceDay) { run.add(before); days[before] = { slug: 'shakeout', w: 0.4 }; }
    const sh = pick(mod7(raceDay - 4));
    if (sh != null && sh < raceDay) days[sh] = { slug: 'race-week-sharpener', w: 0.9 };
    for (let d = raceDay + 1; d < 7; d++) if (days[d].slug !== 'rest') days[d] = { slug: 'recovery-run', w: 0.5 };
    for (const r of wk.races) {
      const d = mod7(r.d.getDay() - 1);
      days[d] = { slug: 'race-day', fixed: DIST[r.dist][ui], note: (r.name || r.dist) + ', ' + r.dist };
    }
  } else {
    const q1 = pick(mod7(L - 3));
    // After a race, volume comes back before intensity: the first recovery
    // week is all easy, later ones add strides, and the first week back at
    // base has one light workout before normal training resumes.
    const firstRecovery = ph === 'recovery' && !(wk.recIdx > 0);
    const P = ph === 'peak' ? PEAK_EX[gd]
      : ph === 'recovery' && wk.recIdx > 0 ? { L: 'long-run', a: 'strides' }
      : ph === 'base' && wk.returnWeek ? { L: 'long-run', a: 'fartlek' }
      : ph === 'build' ? { L: PHASE_EX.build.L, a: BUILD_EX[gd] }
      : PHASE_EX[ph];
    // Easier (recovery) weeks are all easy, at RPE 6 or below, and so are
    // the first weeks of a plan, before any quality work.
    const allEasy = wk.cutback || wk.i < ALL_EASY_WEEKS;
    days[L] = { slug: wk.cutback && ph !== 'recovery' ? 'long-run-short' : P.L, w: firstRecovery ? 1.4 : ph === 'recovery' ? 1.8 : 2.3 };
    // The long run's distance comes from its own progression; the other
    // runs share what's left of the week.
    if (wk.longRun != null) days[L].fixed = wk.longRun;
    if (firstRecovery) run.forEach((d) => { if (d !== L) days[d] = { slug: 'recovery-run', w: 1 }; });
    if (P.a && q1 != null && !allEasy) days[q1] = { slug: P.a, w: ph === 'recovery' ? 1 : 1.1 };
  }

  // Swaps the runner chose from the library replace the planned workout.
  const swaps = weekData(state, wk).swaps || {};
  days.forEach((x, k) => {
    const s = swaps[k];
    if (s && EX[s] && x.slug !== 'race-day') {
      x.planned = x.slug; x.slug = s; x.swapped = true; delete x.fixed;
      x.w = CAT_WEIGHT[EX[s].category] != null ? CAT_WEIGHT[EX[s].category] : 1;
    }
  });

  const fixed = days.reduce((s, x) => s + (x.fixed || 0), 0);
  const wsum = days.reduce((s, x) => s + (x.fixed ? 0 : x.w), 0);
  const remaining = Math.max(0, wk.vol - fixed);
  days.forEach((x) => { x.dist = x.fixed != null ? x.fixed : (wsum ? r1(remaining * x.w / wsum) : 0); });

  // Distances the runner typed in replace the suggestion for that run only.
  // Rest, cross-training, strength and race days can't be edited.
  days.forEach((x, k) => {
    x.editable = x.slug !== 'race-day' && x.w > 0;
    const v = dayEdit(weekData(state, wk), k);
    if (x.editable && v != null) { x.suggested = x.dist; x.dist = r1(v); x.edited = true; }
  });

  // Extra workouts the runner added to a day (a day can have several).
  // Extra runs have their own distance; other workouts have none.
  const added = weekData(state, wk).extras || {};
  days.forEach((x, k) => {
    x.extras = (Array.isArray(added[k]) ? added[k] : [])
      .map((e, j) => ({ e, j }))
      .filter(({ e }) => e && typeof e.slug === 'string' && (!Object.keys(EX).length || EX[e.slug]) && e.slug !== 'race-day')
      .map(({ e, j }) => {
        const cat = (EX[e.slug] && EX[e.slug].category) || catOf(e.slug);
        const isRun = ['easy', 'long', 'workout', 'recovery'].includes(cat);
        const n = Number(e.dist);
        return { slug: e.slug, index: j, isRun, dist: isRun && Number.isFinite(n) && n > 0 && n <= 400 ? r1(n) : 0 };
      });
  });

  // One strength session a week in base, build and peak weeks, added to a
  // day alongside a run so mileage and rest days stay the same.
  const sDay = strengthDay(wk, days, state);
  if (sDay != null) days[sDay].extras.unshift({ slug: wk.strengthSlug || 'strength', auto: true, isRun: false, dist: 0 });
  return days;
}

/** Weeks that can be made easier, and that build toward a race. */
const TRAINING_PHASES = ['base', 'build', 'peak'];
/** Strength is part of every week's plan (light, core and upper body only, around a race). */
const STRENGTH_PHASES = ['base', 'build', 'peak', 'taper', 'recovery', 'race'];
const isStrength = (slug) => /^strength/.test(slug);

/** Which day gets the week's strength session, or null for none. */
function strengthDay(wk, days, state) {
  const choice = weekData(state, wk).strength;
  if (choice === 'none') return null;
  if (!STRENGTH_PHASES.includes(wk.phase)) return null;
  // Already doing strength this week (as a day's session or an added one)? Then it's covered.
  if (days.some((d) => isStrength(d.slug) || (d.extras || []).some((e) => isStrength(e.slug)))) return null;
  const n = Number(choice);
  if (choice !== undefined && choice !== null && choice !== '' && Number.isInteger(n) && n >= 0 && n < 7) {
    return days[n].slug === 'race-day' ? null : n; // the runner's pick, on any day
  }
  const L = state.settings.longDay;
  const isEasy = (k) => ['easy-run', 'strides', 'hill-sprints', 'recovery-run'].includes(days[k].slug);
  // Race week: a light core and upper-body session early in the week, at
  // least 3 days before the race, or none if the race comes too early.
  if (wk.phase === 'race') {
    const raceDay = days.findIndex((d) => d.slug === 'race-day');
    for (let k = 0; k <= raceDay - 3; k++) if (isEasy(k)) return k;
    for (let k = 0; k <= raceDay - 3; k++) if (days[k].slug === 'rest') return k;
    return null;
  }
  // A sensible default the runner can move: never the day before a quality
  // session or the long run, so they go into those fresh.
  const order = [2, 3, 4, 1, 5].map((o) => mod7(L + o)); // counting on from the long run
  const dayBefore = (k) => days[mod7(k + 1)];
  const restBeforeHard = (k) => dayBefore(k).slug === 'rest' || !['workout', 'long'].includes(catOf(dayBefore(k).slug));
  const isQuality = (k) => catOf(days[k].slug) === 'workout';
  // With 3 run days there's room for strength on a day of its own: a rest
  // day, preferably later in the week (Friday, with a Sunday long run).
  if (state.settings.days <= 3) {
    for (const k of [5, 3, 1, 2, 4].map((o) => mod7(L + o))) if (days[k].slug === 'rest' && !(days[k].extras || []).length && restBeforeHard(k)) return k;
  }
  // Otherwise with the quality session (strength on a hard day keeps easy days easy)...
  for (const k of order) if (isQuality(k) && restBeforeHard(k)) return k;
  // Weeks without a quality session (the first weeks, recovery weeks, after a
  // race): an easy day that isn't the day before the long run.
  for (const k of order) if (isEasy(k) && restBeforeHard(k)) return k;
  for (const k of order) if (isQuality(k)) return k;
  for (const k of order) if (isEasy(k)) return k;
  for (const k of order) if (days[k].slug === 'rest') return k;
  return null;
}

/** Category of a built-in session, without needing the library loaded. */
function catOf(slug) {
  if (slug === 'rest') return 'rest';
  if (slug === 'race-day') return 'race';
  if (/^long-run/.test(slug)) return 'long';
  if (['easy-run', 'strides', 'hill-sprints', 'shakeout'].includes(slug)) return 'easy';
  if (slug === 'recovery-run') return 'recovery';
  if (slug === 'cross-training') return 'cross';
  if (isStrength(slug)) return 'strength';
  return 'workout';
}


return {
  DAY, N, MAX_WEEKS, DN, DN_LONG, PH, CAT_NAMES, CAT_WEIGHT, DIST, TAPER, PATTERNS, PHASE_EX, PEAK_EX,
  iso, parse, addDays, monday, r1, uid, mod7,
  weekKey, weekData, defaultWindowStart, freezeWeek, weeksToFreeze, isFrozen, HORIZON, currentStart,
  defaults, normalize, genPlan, nextGoal, sessions, describeWeek, dayDistance, strengthDay, STRENGTH_PHASES, TRAINING_PHASES, CUTBACK,
  TARGETS, THREE_DAY_FACTOR, GENTLE_STEP, SHORT_WEEK, REDUCE_AFTER_MISSED, maxWeeklyIncrease, LONG_SHARE, BUILD_EX, ALL_EASY_WEEKS, EDITABLE_PHASES, RECOVERY, RETURN_LEVEL,
};
});
