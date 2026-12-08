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
const DAY = 864e5, N = 52;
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
const CAT_WEIGHT = { easy: 1, recovery: 1, long: 2.3, workout: 1.4, race: 0, cross: 0, strength: 0, rest: 0 };
const DIST = { '5K': [5, 3.1], '10K': [10, 6.2], 'Half marathon': [21.1, 13.1], 'Marathon': [42.2, 26.2], 'Ultra': [50, 31] };
/**
 * After a race: the reverse taper, as shares of the pre-race level, one per
 * week. All-out (A) races get the full ramp; controlled-effort (B) races
 * skip the first, lightest week. C races are training runs: no recovery.
 * Roughly one easy day per mile raced: ~2 weeks for a half, ~3–4 for a full.
 */
const RECOVERY = { '5K': [0.65], '10K': [0.6], 'Half marathon': [0.5, 0.78], 'Marathon': [0.35, 0.55, 0.8], 'Ultra': [0.35, 0.55, 0.8] };
/** An easier week keeps this share of the current level (a 15% drop). */
const CUTBACK = 0.85;

/** Where volume settles after recovery: back to base, not back to peak. */
const RETURN_LEVEL = { A: 0.8, B: 0.9 };

function recoveryFactors(r) {
  if (r.priority === 'C') return [];
  const a = RECOVERY[r.dist];
  if (r.priority === 'A') return a;
  return a.length > 1 ? a.slice(1) : [Math.min(0.85, a[0] + 0.15)];
}

const TAPER = { '5K': 1, '10K': 1, 'Half marathon': 2, 'Marathon': 2, 'Ultra': 2 };
// Run days, counted back from the long run (0). Up to 5 days a week there's
// a rest day on both sides of the long run (-1 and +1, which is -6). Six days
// keep the rest day after it; seven days have none.
const PATTERNS = { 3: [0, -3, -5], 4: [0, -2, -4, -5], 5: [0, -2, -3, -4, -5], 6: [0, -1, -2, -3, -4, -5], 7: [0, -1, -2, -3, -4, -5, -6] };
// Which library workout each phase uses for the long run (L) and quality days (a, b).
const PHASE_EX = {
  base: { L: 'long-run', a: 'strides', b: 'hill-sprints' },
  build: { L: 'long-run-steady-finish', a: 'tempo-run', b: 'intervals-1k' },
  taper: { L: 'long-run-short', a: 'taper-sharpener', b: null },
  recovery: { L: 'recovery-run', a: null, b: null },
};
const PEAK_EX = {
  'Marathon': { L: 'long-run-mp', a: 'mp-2x20', b: 'threshold-cruise' },
  'Ultra': { L: 'long-run-ultra', a: 'ultra-steady', b: 'threshold-cruise' },
  'Half marathon': { L: 'long-run-hmp', a: 'hmp-3x15', b: 'intervals-1k' },
  '10K': { L: 'long-run', a: '10k-pace-1k', b: 'tempo-run' },
  '5K': { L: 'long-run', a: '5k-400s', b: 'tempo-run' },
};

/* ---------- date and number helpers ---------- */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
const r1 = (v) => Math.round(v * 2) / 2;
const uid = () => Math.random().toString(36).slice(2, 9);
const mod7 = (n) => ((n % 7) + 7) % 7;


/* ---------- state ---------- */
function defaults(today = new Date()) {
  return {
    settings: { start: iso(monday(today)), units: 'km', baseVol: 30, peakVol: 65, days: 5, longDay: 6, strength: true },
    races: [{ id: uid(), name: 'Spring marathon', date: iso(addDays(monday(today), 7 * 20 + 6)), dist: 'Marathon', priority: 'A' }],
    weeks: {},
  };
}
function normalize(s) {
  const d = defaults();
  if (!s || typeof s !== 'object') return d;
  const st = Object.assign({}, d.settings, s.settings || {});
  st.baseVol = Math.max(1, +st.baseVol || d.settings.baseVol);
  st.peakVol = Math.max(1, +st.peakVol || d.settings.peakVol);
  st.days = Math.min(7, Math.max(3, +st.days || 5));
  st.longDay = mod7(+st.longDay || 0);
  if (!parse(st.start)) st.start = d.settings.start;
  st.strength = st.strength !== false; // on unless switched off
  if (st.units !== 'mi') st.units = 'km';
  const races = Array.isArray(s.races) ? s.races.filter((r) => r && typeof r === 'object').map((r) => ({
    id: String(r.id || uid()), name: String(r.name || ''), date: String(r.date || ''),
    dist: DIST[r.dist] ? r.dist : '10K', priority: ['A', 'B', 'C'].includes(r.priority) ? r.priority : 'B',
  })) : [];
  const weeks = (s.weeks && typeof s.weeks === 'object') ? s.weeks : {};
  return { settings: st, races, weeks };
}

/* ---------- plan generation ---------- */
/** Phases a runner can choose for a week (race weeks come from races). */
const EDITABLE_PHASES = ['base', 'build', 'peak', 'taper', 'recovery'];

/** A run's distance the runner typed in, or null. */
function dayEdit(state, i, k) {
  const v = state.weeks[i] && state.weeks[i].dist && state.weeks[i].dist[k];
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return v != null && Number.isFinite(n) && n >= 0 && n <= 400 ? n : null;
}

/**
 * Build the 52-week plan. With `exercises` (the workout library), each
 * week's `total` also accounts for distances the runner edited and for
 * workout swaps; without it, `total` is simply the planned volume.
 */
function genPlan(state, { exercises } = {}) {
  const st = state.settings, start = monday(parse(st.start));
  const weeks = Array.from({ length: N }, (_, i) => ({ i, start: addDays(start, i * 7), phase: 'base', factor: null, races: [], cutback: false, vol: 0, auto: 0 }));
  const ok = (w) => w >= 0 && w < N;
  const races = state.races.map((r) => { const d = parse(r.date); return d ? Object.assign({}, r, { d, w: Math.floor((d - start) / DAY / 7) }) : null; })
    .filter((r) => r && r.w >= 0 && r.w < N);
  const rank = { C: 0, B: 1, A: 2 };
  races.sort((a, b) => a.w - b.w || rank[b.priority] - rank[a.priority]);

  // Who each week belongs to. An A race's taper, race week, recovery and
  // first week back are its own: the next race's build can't take them.
  // B and C race weeks sit inside a build and don't stop it.
  const owner = Array(N).fill(null); // null | 'A' | 'B' | 'C'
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

  // Phases the runner chose for particular weeks. Race weeks always stay race weeks.
  for (const w of weeks) {
    const choice = state.weeks[w.i] && state.weeks[w.i].phase;
    if (w.phase !== 'race' && EDITABLE_PHASES.includes(choice)) {
      w.autoPhase = w.phase;
      if (choice !== w.phase) { w.phase = choice; w.factor = null; }
      w.phaseEdited = true;
    }
  }

  const base = st.baseVol, peak = Math.max(st.peakVol, base), ui = st.units === 'mi' ? 1 : 0;
  // lastVol: the most recent full training week (not an easier week). Tapers
  // and races are measured from it, so a taper is always below your last peak.
  let level = base, streak = 0, raceLevel = base, lastVol = base;
  for (const w of weeks) {
    let v;
    if (w.phase === 'base' || w.phase === 'build' || w.phase === 'peak') {
      streak++;
      const ceil = peak * (w.phase === 'base' ? 0.8 : w.phase === 'build' ? 0.95 : 1);
      // Every fourth training week is an easier week, except in peak (the
      // taper straight after is the recovery, so peak weeks stay high).
      // The runner can override either way for a week: true makes it
      // easier, false keeps it a normal week.
      const choice = state.weeks[w.i] && state.weeks[w.i].easier;
      const auto = streak % 4 === 0 && w.phase !== 'peak';
      w.autoEasier = auto;
      const easier = choice === true || choice === false ? choice : auto;
      if (choice === true || choice === false) w.easierEdited = true;
      if (easier) { v = level * CUTBACK; w.cutback = true; if (choice === true) streak = 0; } // count afresh from a chosen easier week
      else { v = level; lastVol = v; if (level < ceil) level = Math.min(ceil, level * 1.08); else if (level > ceil) level = Math.max(ceil, level * 0.96); }
    } else if (w.phase === 'race') {
      streak = 0;
      level = Math.min(level, lastVol);
      raceLevel = level; // the level you raced off; recovery is measured against it
      v = w.races.reduce((t, x) => t + DIST[x.dist][ui], 0) + level * ({ A: 0.3, B: 0.4, C: 0.6 })[w.races[0].priority];
    } else if (w.phase === 'recovery' && w.recOf) {
      // Reverse taper: a share of the pre-race level, then settle back at base.
      streak = 0; v = raceLevel * w.factor;
      if (w.recLast) level = Math.max(base, Math.min(level, raceLevel * RETURN_LEVEL[w.recOf.priority]));
    } else if (w.phase === 'recovery') {
      streak = 0; v = level * (w.factor || 0.6); level = Math.max(base, level * 0.96);
    } else { streak = 0; level = Math.min(level, lastVol); v = level * (w.factor || 0.8); }
    w.auto = Math.round(v);
    const o = state.weeks[w.i] && state.weeks[w.i].override;
    w.vol = (o != null && o !== '') ? +o : w.auto;
    w.total = w.vol;
  }
  // Weeks where the runner changed a run's distance add up differently.
  if (exercises) {
    for (const w of weeks) {
      const wd = state.weeks[w.i] || {};
      if ((wd.dist && Object.keys(wd.dist).length) || (wd.extras && Object.keys(wd.extras).length)) {
        const sum = sessions(w, { state, plan: weeks, exercises }).reduce((t, x) => t + dayDistance(x), 0);
        w.total = Math.round(sum * 10) / 10;
      }
    }
  }
  return weeks;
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
  if (w.returnWeek && w.phase === 'base') {
    return 'Back to base volume after the race, not back to peak, with one light workout. Bring volume back first and intensity after it: stacking both too soon is where most post-race injuries come from.' + listen;
  }
  return PH[w.phase].desc;
}

function nextGoal(plan, i) {
  const later = plan.slice(i).flatMap((w) => w.races);
  return later.find((r) => r.priority === 'A') || later[0] || null;
}

/* ---------- daily sessions ---------- */
function sessions(wk, { state, plan, exercises = {} }) {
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
    const q1 = pick(mod7(L - 3)), q2 = st.days >= 5 ? pick(mod7(L - 5)) : null;
    // After a race, volume comes back before intensity: the first recovery
    // week is all easy, later ones add strides, and the first week back at
    // base has one light workout before normal training resumes.
    const firstRecovery = ph === 'recovery' && !(wk.recIdx > 0);
    const P = ph === 'peak' ? PEAK_EX[gd]
      : ph === 'recovery' && wk.recIdx > 0 ? { L: 'long-run', a: 'strides', b: null }
      : ph === 'base' && wk.returnWeek ? { L: 'long-run', a: 'fartlek', b: null }
      : PHASE_EX[ph];
    days[L] = { slug: wk.cutback && ph !== 'recovery' ? 'long-run-short' : P.L, w: firstRecovery ? 1.4 : ph === 'recovery' ? 1.8 : 2.3 };
    if (firstRecovery) run.forEach((d) => { if (d !== L) days[d] = { slug: 'recovery-run', w: 1 }; });
    if (P.a && q1 != null) days[q1] = { slug: P.a, w: ph === 'recovery' ? 1.1 : 1.4 };
    if (P.b && q2 != null && !wk.cutback) days[q2] = { slug: P.b, w: 1.3 };
  }

  // Swaps the runner chose from the library replace the planned workout.
  const swaps = (state.weeks[wk.i] && state.weeks[wk.i].swaps) || {};
  days.forEach((x, k) => {
    const s = swaps[k];
    if (s && EX[s] && x.slug !== 'race-day') {
      x.planned = x.slug; x.slug = s; x.swapped = true;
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
    const v = dayEdit(state, wk.i, k);
    if (x.editable && v != null) { x.suggested = x.dist; x.dist = r1(v); x.edited = true; }
  });

  // Extra workouts the runner added to a day (a day can have several).
  // Extra runs have their own distance; other workouts have none.
  const added = (state.weeks[wk.i] && state.weeks[wk.i].extras) || {};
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
  if (sDay != null) days[sDay].extras.unshift({ slug: 'strength', auto: true, isRun: false, dist: 0 });
  return days;
}

const STRENGTH_PHASES = ['base', 'build', 'peak'];

/** Which day gets the week's strength session, or null for none. */
function strengthDay(wk, days, state) {
  const choice = state.weeks[wk.i] && state.weeks[wk.i].strength;
  if (choice === 'none') return null;
  if (!STRENGTH_PHASES.includes(wk.phase)) return null;
  // Already doing strength this week (as a day's session or an added one)? Then it's covered.
  if (days.some((d) => d.slug === 'strength' || (d.extras || []).some((e) => e.slug === 'strength'))) return null;
  const n = Number(choice);
  if (choice !== undefined && choice !== null && choice !== '' && Number.isInteger(n) && n >= 0 && n < 7) {
    return days[n].slug === 'race-day' ? null : n; // the runner's pick, on any day
  }
  if (state.settings.strength === false) return null;
  const L = state.settings.longDay;
  const isEasy = (k) => days[k].slug === 'easy-run' || days[k].slug === 'strides' || days[k].slug === 'hill-sprints';
  // Best: after an easy run early in the week, away from the long run and
  // not the day before a workout or the long run, so hard days stay fresh.
  const order = [2, 3, 4, 1, 5].map((o) => mod7(L + o)); // counting on from the long run
  const dayBefore = (k) => days[mod7(k + 1)];
  const restBeforeHard = (k) => dayBefore(k).slug === 'rest' || !['workout', 'long'].includes(catOf(dayBefore(k).slug));
  for (const k of order) if (isEasy(k) && restBeforeHard(k)) return k;
  // Otherwise pair it with a workout: strength on a hard day keeps easy days easy.
  for (const k of order) if (catOf(days[k].slug) === 'workout' && restBeforeHard(k)) return k;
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
  if (slug === 'strength') return 'strength';
  return 'workout';
}


return {
  DAY, N, DN, DN_LONG, PH, CAT_NAMES, CAT_WEIGHT, DIST, TAPER, PATTERNS, PHASE_EX, PEAK_EX,
  iso, parse, addDays, monday, r1, uid, mod7,
  defaults, normalize, genPlan, nextGoal, sessions, describeWeek, dayDistance, strengthDay, STRENGTH_PHASES, CUTBACK, EDITABLE_PHASES, RECOVERY, RETURN_LEVEL,
};
});
