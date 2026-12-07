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
const TAPER = { '5K': 1, '10K': 1, 'Half marathon': 2, 'Marathon': 2, 'Ultra': 2 };
const PATTERNS = { 3: [0, -3, -5], 4: [0, -2, -4, -5], 5: [0, -1, -3, -4, -5], 6: [0, -1, -2, -3, -4, -5], 7: [0, -1, -2, -3, -4, -5, -6] };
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
    settings: { start: iso(monday(today)), units: 'km', baseVol: 30, peakVol: 65, days: 5, longDay: 6 },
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
  races.sort((a, b) => rank[a.priority] - rank[b.priority] || a.w - b.w);
  for (const r of races) {
    if (r.priority === 'A') {
      const t = TAPER[r.dist], peakStart = r.w - t - 3, buildStart = peakStart - 8;
      for (let w = buildStart; w < peakStart; w++) if (ok(w)) { weeks[w].phase = 'build'; weeks[w].factor = null; }
      for (let w = peakStart; w < r.w - t; w++) if (ok(w)) { weeks[w].phase = 'peak'; weeks[w].factor = null; }
      const f = t === 2 ? [0.85, 0.7] : [0.75];
      for (let k = 0; k < t; k++) { const w = r.w - t + k; if (ok(w)) { weeks[w].phase = 'taper'; weeks[w].factor = f[k]; } }
    } else if (r.priority === 'B') {
      const w = r.w - 1; if (ok(w) && weeks[w].phase !== 'taper') { weeks[w].phase = 'taper'; weeks[w].factor = 0.85; }
    }
  }
  for (const r of races) {
    const n = r.priority === 'C' ? 0 : (r.priority === 'A' && (r.dist === 'Marathon' || r.dist === 'Ultra')) ? 2 : 1;
    const f = [0.55, 0.75];
    for (let k = 0; k < n; k++) { const w = r.w + 1 + k; if (ok(w)) { weeks[w].phase = 'recovery'; weeks[w].factor = f[k]; } }
  }
  for (const r of races) weeks[r.w].races.push(r);
  for (const w of weeks) if (w.races.length) { w.races.sort((a, b) => rank[b.priority] - rank[a.priority]); w.phase = 'race'; }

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
  let level = base, streak = 0;
  for (const w of weeks) {
    let v;
    if (w.phase === 'base' || w.phase === 'build' || w.phase === 'peak') {
      streak++;
      const ceil = peak * (w.phase === 'base' ? 0.8 : w.phase === 'build' ? 0.95 : 1);
      if (streak % 4 === 0) { v = level * 0.75; w.cutback = true; }
      else { v = level; if (level < ceil) level = Math.min(ceil, level * 1.08); else if (level > ceil) level = Math.max(ceil, level * 0.96); }
    } else if (w.phase === 'race') {
      streak = 0;
      v = w.races.reduce((t, x) => t + DIST[x.dist][ui], 0) + level * ({ A: 0.3, B: 0.4, C: 0.6 })[w.races[0].priority];
    } else if (w.phase === 'recovery') {
      streak = 0; v = level * (w.factor || 0.6); level = Math.max(base, level * 0.96);
    } else { streak = 0; v = level * (w.factor || 0.8); }
    w.auto = Math.round(v);
    const o = state.weeks[w.i] && state.weeks[w.i].override;
    w.vol = (o != null && o !== '') ? +o : w.auto;
    w.total = w.vol;
  }
  // Weeks where the runner changed a run's distance add up differently.
  if (exercises) {
    for (const w of weeks) {
      const d = state.weeks[w.i] && state.weeks[w.i].dist;
      if (d && Object.keys(d).length) {
        const sum = sessions(w, { state, plan: weeks, exercises }).reduce((t, x) => t + x.dist, 0);
        w.total = Math.round(sum * 10) / 10;
      }
    }
  }
  return weeks;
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
    if (run.has(before) && before < raceDay) days[before] = { slug: 'shakeout', w: 0.4 };
    const sh = pick(mod7(raceDay - 4));
    if (sh != null && sh < raceDay) days[sh] = { slug: 'race-week-sharpener', w: 0.9 };
    for (let d = raceDay + 1; d < 7; d++) if (days[d].slug !== 'rest') days[d] = { slug: 'recovery-run', w: 0.5 };
    for (const r of wk.races) {
      const d = mod7(r.d.getDay() - 1);
      days[d] = { slug: 'race-day', fixed: DIST[r.dist][ui], note: (r.name || r.dist) + ', ' + r.dist };
    }
  } else {
    const q1 = pick(mod7(L - 3)), q2 = st.days >= 5 ? pick(mod7(L - 5)) : null;
    const P = ph === 'peak' ? PEAK_EX[gd] : PHASE_EX[ph];
    days[L] = { slug: wk.cutback && ph !== 'recovery' ? 'long-run-short' : P.L, w: ph === 'recovery' ? 1.4 : 2.3 };
    if (ph === 'recovery') run.forEach((d) => { if (d !== L) days[d] = { slug: 'recovery-run', w: 1 }; });
    if (P.a && q1 != null) days[q1] = { slug: P.a, w: 1.4 };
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
  return days;
}


return {
  DAY, N, DN, DN_LONG, PH, CAT_NAMES, CAT_WEIGHT, DIST, TAPER, PATTERNS, PHASE_EX, PEAK_EX,
  iso, parse, addDays, monday, r1, uid, mod7,
  defaults, normalize, genPlan, nextGoal, sessions, EDITABLE_PHASES,
};
});
