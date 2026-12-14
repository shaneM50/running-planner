(function () {
'use strict';

/* ---------- shared plan logic (plan.js) ---------- */
const P = window.Planner;
const { DAY, N, DN, DN_LONG, PH, CAT_NAMES, DIST, iso, parse, addDays, monday, r1, uid, mod7, normalize } = P;
const defaults = () => P.defaults();

/* ---------- utilities ---------- */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d, o) => d.toLocaleDateString(undefined, o || { day: 'numeric', month: 'short' });

const OFFLINE_MSG = 'You’re offline. Connect to the internet and try again.';
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    // No connection (or the server couldn't be reached at all).
    const err = new Error(OFFLINE_MSG);
    err.offline = true;
    throw err;
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'Request failed (' + res.status + ')');
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------- state ---------- */
let state = defaults(), PLAN = [], selected = 0;
let me = null, EX = {}, EXLIST = [], CATS = Object.keys(CAT_NAMES);
const exName = (slug, fallback) => (EX[slug] && EX[slug].name) || fallback || 'Workout';

function genPlan() { PLAN = P.genPlan(state, { exercises: EX }); }
function sessions(wk) { return P.sessions(wk, { state, plan: PLAN, exercises: EX }); }

/* ---------- plan rendering ---------- */
const U = () => state.settings.units;
function niceStep(m) { const raw = m / 4, p = Math.pow(10, Math.floor(Math.log10(raw))); const n = raw / p; return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p; }
function actual(i) { const w = PLAN[i] && P.weekData(state, PLAN[i]); return w && w.actual != null && w.actual !== '' ? +w.actual : null; }
function todayIdx() { return Math.floor((monday(new Date()) - monday(parse(state.settings.start))) / DAY / 7); }
/** A week's stored data, created if needed, under the date of its Monday. */
function wkData(i) {
  const key = P.weekKey(PLAN[i]);
  if (!state.weeks[key]) state.weeks[key] = {};
  return state.weeks[key];
}

/*
 * The chart draws every week of the plan in a strip you scroll sideways
 * (swipe on a phone). On a wide screen 52 weeks fit across; on a phone, fewer.
 * winStart is the first week at the left edge: the summary, the dates above
 * the chart and the overall PDF cover the 52 weeks from there.
 */
const AXIS_W = 34, BW = 20, CH = 250;
let winStart = null;
const windowWeeks = () => PLAN.slice(winStart, winStart + N);
function clampWindow() {
  if (winStart == null) winStart = P.defaultWindowStart(PLAN);
  winStart = Math.max(0, Math.min(winStart, PLAN.length - N));
}
/** Pixels per chart unit: 52 weeks fill the width, but never smaller than a phone can tap. */
function chartScale() {
  const w = $('#strip').clientWidth || 1074;
  return Math.max(0.63, w / (AXIS_W + N * BW + 6));
}
const weekX = (i) => i * BW; // in chart units, within the bars' own SVG
function scrollToWeek(i, smooth) {
  const strip = $('#strip');
  strip.scrollTo({ left: Math.max(0, weekX(i) * chartScale()), behavior: smooth ? 'smooth' : 'instant' });
}
/** After scrolling: the first week at the left edge becomes the window. */
function windowFromScroll() {
  const strip = $('#strip');
  const first = Math.round(strip.scrollLeft / (BW * chartScale()));
  const next = Math.max(0, Math.min(first, PLAN.length - N));
  if (next !== winStart) { winStart = next; renderSummary(); }
  renderChartNav();
}

function renderChart() {
  clampWindow();
  const base = 200, top = 34, scale = chartScale();
  const maxV = Math.max(10, ...PLAN.map((w) => Math.max(w.total, actual(w.i) || 0))) * 1.1; // whole plan: bars don't change height as you scroll
  const y = (v) => base - v / maxV * (base - top);
  const W = PLAN.length * BW + 6;
  // The pinned scale on the left.
  let ax = `<text class="gl" x="0" y="${top - 14}">${U()}</text>`; // per week; kept short so it fits the narrow scale
  const step = niceStep(maxV);
  for (let v = step; v < maxV; v += step) ax += `<text class="gl" x="0" y="${y(v) + 3}">${v}</text>`;
  const axis = $('#axis');
  axis.setAttribute('viewBox', `0 0 ${AXIS_W} ${CH}`);
  axis.setAttribute('width', AXIS_W * scale); axis.setAttribute('height', CH * scale);
  axis.innerHTML = ax;
  // The weeks.
  let s = '';
  for (let v = step; v < maxV; v += step) s += `<line class="grid" x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>`;
  s += `<line class="grid" x1="0" x2="${W}" y1="${base}" y2="${base}"/>`;
  let lastM = -1, lastX = -99;
  PLAN.forEach((w) => {
    const x = weekX(w.i) + 3, h = Math.max(1, base - y(w.total));
    s += `<rect x="${x}" y="${base - h}" width="14" height="${h}" rx="2" fill="var(--${w.phase})" opacity="${w.cutback ? 0.55 : 1}"/>`;
    const a = actual(w.i);
    if (a != null && a > 0) { const ah = base - y(a); s += `<rect x="${x + 5}" y="${base - ah}" width="4" height="${ah}" rx="1" fill="var(--ink)"/>`; }
    if (w.races.length) {
      const r = w.races[0], cy = base - h - 9;
      s += `<circle cx="${x + 7}" cy="${cy}" r="4" fill="var(--race)"/>`;
      if (r.priority !== 'C') { const nm = r.name || r.dist; s += `<text class="rl" x="${x + 7}" y="${cy - 8}" text-anchor="middle">${esc(nm.length > 16 ? nm.slice(0, 15) + '…' : nm)}</text>`; }
    }
    // Month labels; January (and the first label) also show the year.
    const m = w.start.getMonth();
    if (m !== lastM) {
      if (x - lastX > 36) {
        const withYear = m === 0 || w.i === 0;
        s += `<text class="ml${withYear ? ' yr' : ''}" x="${x}" y="${base + 18}">${esc(fmt(w.start, withYear ? { month: 'short', year: 'numeric' } : { month: 'short' }))}</text>`;
        lastX = x + (withYear ? 30 : 0);
      }
      lastM = m;
    }
    if (w.i === selected) s += `<rect class="sel" x="${x - 2.5}" y="${base - h - 2.5}" width="19" height="${h + 5}" rx="3"/>`;
  });
  const t = todayIdx();
  if (t >= 0 && t < PLAN.length) { const tx = weekX(t) + 10; s += `<line class="today" x1="${tx}" x2="${tx}" y1="${top - 6}" y2="${base + 24}"/><text class="tl" x="${tx + 4}" y="${base + 36}">Today</text>`; }
  PLAN.forEach((w) => {
    const lbl = `Week of ${fmt(w.start, { day: 'numeric', month: 'short', year: 'numeric' })}: ${PH[w.phase].name}, ${w.total} ${U()}${w.races.length ? ', race: ' + (w.races[0].name || w.races[0].dist) : ''}`;
    s += `<rect class="hit" data-w="${w.i}" x="${weekX(w.i)}" y="0" width="${BW}" height="${CH}" tabindex="${w.i === selected ? 0 : -1}" role="button" aria-label="${esc(lbl)}" aria-pressed="${w.i === selected}"><title>${esc(lbl)}</title></rect>`;
  });
  const chart = $('#chart');
  chart.setAttribute('viewBox', `0 0 ${W} ${CH}`);
  chart.setAttribute('width', W * scale); chart.setAttribute('height', CH * scale);
  chart.innerHTML = s;
  if (!chartPlaced) { chartPlaced = true; scrollToWeek(winStart, false); }
  renderChartNav();
  requestAnimationFrame(renderChartNav); // once the browser has applied the scroll position
  keepSelectedInView();
}
let chartPlaced = false;

/** Earlier / Today / Later, and the dates on screen. */
function renderChartNav() {
  const win = windowWeeks(), first = win[0], last = win[win.length - 1];
  $('#navRange').textContent = `${fmt(first.start, { month: 'short', year: 'numeric' })} to ${fmt(addDays(last.start, 6), { month: 'short', year: 'numeric' })}`;
  const strip = $('#strip');
  $('#navEarlier').disabled = strip.scrollLeft <= 1;
  $('#navLater').disabled = strip.scrollLeft >= strip.scrollWidth - strip.clientWidth - 1;
  const t = todayIdx();
  $('#navToday').disabled = winStart === P.defaultWindowStart(PLAN) && selected === Math.max(0, t);
}

/** Scroll just enough to show the selected week, if it's off screen. */
function keepSelectedInView() {
  const strip = $('#strip');
  if (!strip || strip.scrollWidth <= strip.clientWidth + 1) return;
  const scale = chartScale(), axisPx = AXIS_W * scale;
  const x = weekX(selected) * scale; // from the start of the bars
  const visibleFrom = strip.scrollLeft, visibleTo = strip.scrollLeft + strip.clientWidth - axisPx - 40 * scale;
  if (x < visibleFrom || x > visibleTo) strip.scrollLeft = Math.max(0, x - (strip.clientWidth - axisPx) / 2);
}

function renderLegend() {
  $('#legend').innerHTML = ['base', 'build', 'peak', 'taper', 'race', 'recovery'].map((p) => `<span><i style="background:var(--${p})"></i>${PH[p].name}</span>`).join('')
    + `<span><i style="background:var(--base);opacity:.55"></i>Easier week</span><span><i class="act"></i>What you ran</span>`;
}

function renderSummary() {
  const win = windowWeeks();
  const total = Math.round(win.reduce((s, w) => s + w.total, 0));
  const done = win.reduce((s, w) => s + (actual(w.i) || 0), 0);
  const pk = win.reduce((a, w) => (w.total > a.total ? w : a), win[0]);
  const t = Math.max(0, todayIdx());
  const today0 = new Date(new Date().toDateString());
  const nx = PLAN.slice(t).flatMap((w) => w.races).find((r) => r.d >= today0);
  const inWin = win.reduce((n, w) => n + w.races.length, 0);
  const range = `${fmt(win[0].start, { day: 'numeric', month: 'long', year: 'numeric' })} to ${fmt(addDays(win[win.length - 1].start, 6), { day: 'numeric', month: 'long', year: 'numeric' })}`;
  let txt = `${esc(range)}: ${inWin} race${inWin === 1 ? '' : 's'}, <strong>${total.toLocaleString()} ${U()}</strong> planned`;
  if (done > 0) txt += ` and ${Math.round(done).toLocaleString()} ${U()} logged`;
  txt += `. Biggest week: ${pk.total} ${U()}, week of ${esc(fmt(pk.start))}.`;
  if (nx) { const wks = Math.round((nx.d - new Date()) / DAY / 7); txt += ` Next up: <strong>${esc(nx.name || nx.dist)}</strong> ${wks <= 0 ? 'this week' : 'in ' + wks + ' week' + (wks === 1 ? '' : 's')}.`; }
  else if (!state.races.length) txt += ' Add a goal race to shape the year around it.';
  $('#summary').innerHTML = txt;
  renderYears();
}

/** Planned and logged distance for each calendar year the plan covers. */
function renderYears() {
  const years = new Map();
  for (const w of PLAN) {
    const y = w.start.getFullYear();
    const e = years.get(y) || { planned: 0, logged: 0 };
    e.planned += w.total; e.logged += actual(w.i) || 0;
    years.set(y, e);
  }
  const now = new Date().getFullYear();
  $('#years').innerHTML = [...years].map(([y, e]) => `<span class="${y === now ? 'now' : ''}"><strong>${y}</strong> ${Math.round(e.planned).toLocaleString()} ${U()} planned${e.logged ? `, ${Math.round(e.logged).toLocaleString()} ${U()} logged` : ''}</span>`).join('');
}

function ovNote(w, d) {
  return d.override != null && d.override !== ''
    ? `Suggested: ${w.auto} ${U()} <button class="link" id="resetOv">Use suggested</button>`
    : 'Suggested from your setup';
}

/**
 * Missed running: on a short week, what happens next; on the week after,
 * why it holds (or steps back) instead of catching up, with an undo.
 */
function missedNote(w) {
  const u = U();
  if (w.held) {
    const h = w.held;
    const why = h.reduced
      ? `You’ve logged well under plan for ${h.missedWeeks} weeks in a row, so this week steps back to about 80% of your last full week`
      : h.missed
        ? 'You marked last week as missed, so this week holds at the level of your last full week rather than rising'
        : `Last week you logged ${h.logged} of ${h.planned} ${u}, so this week holds at the level of your last full week rather than rising`;
    return `<p class="holdnote">${why}: <strong>${w.vol} ${u}</strong> instead of ${h.wouldBe} ${u}, then it builds again from there. Catching up on missed running raises injury risk. <button class="link" id="keepPlan">Keep the plan as it was</button></p>`;
  }
  if (w.holdSkipped) {
    return `<p class="holdnote">You chose to keep the plan after last week’s missed running. <button class="link" id="useHold">Hold this week instead</button></p>`;
  }
  if (w.short) {
    return w.short.missed
      ? `<p class="holdnote">You’ve marked this week as missed, so next week holds rather than catching up. Don’t try to make up the difference.</p>`
      : `<p class="holdnote">You logged ${w.short.logged} of ${w.short.planned} ${u} this week. Next week holds rather than catching up, so don’t try to make up the difference.</p>`;
  }
  if (w.shortSoFar) {
    return `<p class="holdnote">This week isn’t over yet. If you’re still under 75% of the plan when it ends, the plan holds next week rather than catching up. If you already know you’ll miss it, use <strong>I missed this week</strong>.</p>`;
  }
  return '';
}

/** The phase control: a menu for normal weeks, a fixed label for race weeks. */
function phasePicker(w) {
  if (w.frozen) {
    return `<div class="phaserow"><span class="phasetag" style="background:var(--${w.phase})">${esc(PH[w.phase].name)}${w.cutback && w.phase !== 'race' ? ', easier' : ''}</span>
      <span class="small muted">Finished. Its plan is kept as it was; you can still log what you ran and add notes.</span></div>`;
  }
  const canEase = P.TRAINING_PHASES.includes(w.phase); // base, build and peak weeks
  const easier = canEase ? `<label class="check easier" title="An easier week keeps about 85% of the current level"><input type="checkbox" id="easierChk" ${w.cutback ? 'checked' : ''}> Easier week</label>${w.easierEdited ? ` <button class="link" id="resetEasier">${w.autoEasier ? 'Use planned easier week' : 'Use planned week'}</button>` : ''}` : '';
  if (w.phase === 'race') {
    return `<div class="phaserow"><span class="phasetag" style="background:var(--race)">${PH.race.name}</span>
      <span class="small muted">Set by the race. Move or remove the race to change it.</span></div>`;
  }
  const planned = w.phaseEdited ? w.autoPhase : w.phase;
  const opts = [`<option value="">${esc(PH[planned].name)} (planned)</option>`]
    .concat(P.EDITABLE_PHASES.filter((p) => p !== planned).map((p) => `<option value="${p}" ${w.phaseEdited && w.phase === p ? 'selected' : ''}>${esc(PH[p].name)}</option>`));
  return `<div class="phaserow">
    <label class="phasepick" style="--pc:var(--${w.phase})"><span class="sr">Phase for this week</span>
      <select id="phaseSel" aria-label="Phase for this week">${opts.join('')}</select></label>
    ${w.phaseEdited && w.phase !== planned ? `<span class="swapped">changed</span> <button class="link" id="resetPhase">Use planned phase</button>` : ''}
    ${easier}
  </div>`;
}

/** A week as dates, like "9–15 Aug 2027" or "29 Mar – 4 Apr 2027". */
function weekRange(w) {
  try { return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).formatRange(w.start, addDays(w.start, 6)); }
  catch (e) { return `${fmt(w.start)} to ${fmt(addDays(w.start, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`; }
}

/** Line under the days explaining how your changes affect the week's total. */
function totalNote(w) {
  if (w.frozen) return `This week’s plan came to <strong>${w.total} ${U()}</strong>.`;
  const d = P.weekData(state, w);
  const edited = Object.keys(d.dist || {}).length;
  const addedRuns = sessions(w).reduce((t, x) => t + x.extras.filter((e) => e.isRun && e.dist > 0).length, 0);
  if (!edited && !addedRuns) return 'Tip: click or tap a distance to change it, or use + Add workout to add another workout to a day.';
  const parts = [];
  if (edited) parts.push(`changed the distance of ${edited === 1 ? '1 run' : `${edited} runs`}`);
  if (addedRuns) parts.push(`added ${addedRuns === 1 ? '1 run' : `${addedRuns} runs`}`);
  const diff = Math.round((w.total - w.vol) * 10) / 10;
  const change = diff === 0 ? '' : `, ${Math.abs(diff)} ${U()} ${diff > 0 ? 'more' : 'less'} than planned`;
  return `You ${parts.join(' and ')}. This week adds up to <strong>${w.total} ${U()}</strong>${change}.${edited ? ' <button class="link" id="resetDists">Use suggested distances</button>' : ''}`;
}

function renderWeek() {
  const w = PLAN[selected], d = P.weekData(state, w), end = addDays(w.start, 6);
  const o = d.override != null && d.override !== '';
  const racesTxt = w.races.map((r) => `${esc(r.name || r.dist)} (${esc(r.dist)}, ${r.priority} race) on ${esc(fmt(r.d, { weekday: 'long', day: 'numeric', month: 'short' }))}`).join('; ');
  $('#week').innerHTML = `
    <div class="wkhead">
      <div>
        <h2>${esc(weekRange(w))}</h2>
        ${phasePicker(w)}
      </div>
      <div class="nav">
        <button id="exportWeek">Export week PDF</button>
        <button class="icon" data-nav="-1" aria-label="Previous week" ${w.i === 0 ? 'disabled' : ''}>‹</button>
        <button class="icon" data-nav="1" aria-label="Next week" ${w.i === PLAN.length - 1 ? 'disabled' : ''}>›</button>
      </div>
    </div>
    <p class="wkdesc">${racesTxt ? racesTxt + '. ' : ''}${esc(P.describeWeek(w))}${w.cutback ? ' Volume drops this week so the hard weeks around it pay off.' : ''}</p>
    ${missedNote(w)}
    <div class="volrow">
      <label class="f">Planned (${U()})<input class="w-num" type="number" min="0" max="400" step="1" id="ov" value="${o && !w.frozen ? esc(d.override) : ''}" placeholder="${w.frozen ? w.vol : w.auto}" ${w.frozen ? 'disabled' : ''}></label>
      <label class="f">Actually ran (${U()})<input class="w-num" type="number" min="0" max="400" step="0.5" id="act" value="${d.actual != null ? esc(d.actual) : ''}" placeholder="—"></label>
      <span class="small muted" id="ovnote">${ovNote(w, d)}</span>
      ${d.missed ? '<span class="small muted">Marked as missed. <button type="button" class="link" id="unmissBtn">Undo</button></span>' : '<button type="button" class="link" id="missedBtn">I missed this week</button>'}
    </div>
    <ul class="days" id="days"></ul>
    <p class="totalnote small" id="totalNote" role="status"></p>
    <h3>Notes</h3>
    <textarea id="notes" placeholder="How did the week feel? Niggles, sleep, conditions…">${esc(d.notes || '')}</textarea>`;
  renderDays();
}

function renderDays() {
  const w = PLAN[selected], d = P.weekData(state, w), ticks = d.ticks || [];
  const ss = sessions(w);
  const distInput = (attrs, value, label, edited, title) =>
    `<input class="dayd${edited ? ' edited' : ''}" type="number" inputmode="decimal" min="0" max="400" step="0.5" ${attrs} value="${value || ''}" placeholder="0" aria-label="${esc(label)}" title="${esc(title)}"> <span class="small muted">${U()}</span>`;
  $('#days').innerHTML = ss.map((x, k) => {
    const cat = EX[x.slug] ? EX[x.slug].category : 'easy';
    const cls = cat === 'rest' ? 'rest' : cat === 'race' ? 'racex' : (cat === 'workout' || cat === 'long') ? 'q' : '';
    const label = x.slug === 'race-day' ? 'Race: ' + x.note : exName(x.slug);
    const isRest = cat === 'rest' && !x.extras.length;
    // The day's main session: the one the plan chose (or you swapped in).
    const main = `<div class="item">
      <span class="ds ${cls}"><button class="exlink" data-day="${k}">${esc(label)}</button>${x.swapped ? ' <span class="swapped">swapped</span>' : ''}</span>
      <span class="dist">${x.editable
        ? distInput(`data-dist="${k}"`, x.dist, `Distance on ${DN_LONG[k]} (${U()})`, x.edited, x.edited ? `Suggested: ${x.suggested} ${U()}` : 'Change this run’s distance')
          + (x.edited ? `<button class="undist" data-undist="${k}" aria-label="Use the suggested distance, ${x.suggested} ${U()}" title="Use the suggested ${x.suggested} ${U()}">↺</button>` : '')
        : (x.dist ? x.dist + ' <span class="small muted">' + U() + '</span>' : '')}<span class="rmx-spacer" aria-hidden="true"></span></span>
    </div>`;
    // Extra workouts on the same day: the weekly strength session and any you added.
    const extras = x.extras.map((e) => `<div class="item extra">
      <span class="ds ${EX[e.slug] && ['workout', 'long'].includes(EX[e.slug].category) ? 'q' : ''}"><button class="exlink" data-extra="${esc(e.slug)}">${esc(exName(e.slug))}</button></span>
      <span class="dist">${w.frozen
        ? (e.isRun && e.dist ? e.dist + ' <span class="small muted">' + U() + '</span>' : '') + '<span class="rmx-spacer" aria-hidden="true"></span>'
        : (e.isRun ? distInput(`data-xdist="${k}:${e.index}"`, e.dist, `Distance for ${exName(e.slug)} on ${DN_LONG[k]} (${U()})`, false, 'Distance for this run') : '') + `<button class="rmx" data-rmextra="${k}:${e.auto ? 'auto' : e.index}" aria-label="Remove ${esc(exName(e.slug))} from ${DN_LONG[k]}" title="Remove">×</button>`}</span>
    </div>`).join('');
    return `<li>
      ${isRest ? '<span></span>' : `<input type="checkbox" data-tick="${k}" ${ticks[k] ? 'checked' : ''} aria-label="Mark ${DN_LONG[k]} done">`}
      <span><span class="dn">${DN[k]}</span><br><span class="dd">${esc(fmt(addDays(w.start, k)))}</span></span>
      <div class="items">${main}${extras}
        ${w.frozen ? '' : `<button class="addw" data-add="${k}">+ Add workout</button>`}
      </div>
    </li>`;
  }).join('');
  $('#totalNote').innerHTML = totalNote(w);
}

/** Pick a workout from the library to add to a day. */
function openAddWorkout(k) {
  const w = PLAN[selected];
  openModal(`
    <div class="mhead"><h2 id="modalTitle">Add a workout to ${DN_LONG[k]} ${esc(fmt(addDays(w.start, k)))}</h2><button class="icon" data-close aria-label="Close">✕</button></div>
    <p class="exdesc">Choose from your workout library. Runs you add get their own distance, which counts toward the week’s total.</p>
    <label class="f">Search<input type="search" id="addSearch" placeholder="Strength, cross-training, easy run…" autocomplete="off"></label>
    <div id="addList" class="addlist"></div>`);
  modal.dataset.addday = k;
  renderAddList('');
  $('#addSearch').focus();
}
function renderAddList(q) {
  q = q.trim().toLowerCase();
  const groups = CATS.filter((c) => c !== 'race' && c !== 'rest').map((c) => {
    const items = EXLIST.filter((x) => x.category === c && (!q || (x.name + ' ' + x.summary).toLowerCase().includes(q)));
    return items.length ? `<h3>${esc(CAT_NAMES[c] || c)}</h3>${items.map((x) => `<button class="addpick" data-addslug="${esc(x.slug)}"><strong>${esc(x.name)}</strong><span>${esc(x.summary)}</span></button>`).join('')}` : '';
  }).join('');
  $('#addList').innerHTML = groups || '<p class="muted">No workouts match.</p>';
}

function renderRaces() {
  const box = $('#races');
  if (!state.races.length) { box.innerHTML = '<div class="empty">No races yet. Add your goal race and the year arranges itself around it.</div>'; return; }
  const sorted = state.races.slice().sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
  const start = monday(parse(state.settings.start)), endD = addDays(start, P.MAX_WEEKS * 7);
  box.innerHTML = sorted.map((r) => {
    const d = parse(r.date), out = d && (d < start || d >= endD);
    return `<div class="race ${r.priority}" data-id="${esc(r.id)}">
      <label class="f">Name<input type="text" data-k="name" value="${esc(r.name)}" placeholder="Race name"></label>
      <div class="r3">
        <label class="f">Date<input type="date" data-k="date" value="${esc(r.date)}"></label>
        <label class="f">Distance<select data-k="dist">${Object.keys(DIST).map((k) => `<option ${k === r.dist ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label class="f">Priority<select data-k="priority">${['A', 'B', 'C'].map((k) => `<option ${k === r.priority ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      </div>
      <p class="racenote" data-note="${esc(r.id)}"></p>
      <div class="rfoot"><span>${out ? (d < start ? 'Before the plan starts' : 'More than 10 years away') : d ? whenFromNow(d) : 'Pick a date'}</span><button class="link" data-del="${esc(r.id)}">Remove</button></div>
    </div>`;
  }).join('');
  updateRaceNotes();
}

/** "In 17 weeks", "This week", "3 weeks ago". */
function whenFromNow(d) {
  const wks = Math.round((monday(d) - monday(new Date())) / DAY / 7);
  if (wks === 0) return 'This week';
  if (wks === 1) return 'Next week';
  if (wks === -1) return 'Last week';
  return wks > 0 ? `In ${wks} weeks` : `${-wks} weeks ago`;
}

/** Under each A race: the targets its distance needs, and whether the plan can safely reach them. */
function updateRaceNotes() {
  const targets = (PLAN && PLAN.raceTargets) || {};
  document.querySelectorAll('[data-note]').forEach((el) => {
    const r = state.races.find((x) => x.id === el.dataset.note);
    const t = targets[el.dataset.note];
    el.className = 'racenote';
    if (!r || !t) {
      el.textContent = r && r.priority === 'C' ? 'C race: run as part of training. It doesn’t set targets for your build.' : '';
      return;
    }
    const u = U();
    const dist = /K$/.test(r.dist) ? r.dist : r.dist.toLowerCase();
    const pre = r.priority === 'B' ? 'B race: a lighter week before and a short recovery, but you still need to be ready to finish. ' : '';
    const need = `about ${t.targetVol} ${u} a week and a long run of ${t.longRun} ${u}`;
    if (t.reachedVol == null) {
      el.className = 'racenote warn';
      el.innerHTML = `${pre}This race is too soon to build toward what a ${esc(dist)} needs (${need}). Consider a later or shorter race.`;
      return;
    }
    const volShort = t.reachedVol < t.targetVol * 0.97, lrShort = t.reachedLR < t.longRun - (u === 'mi' ? 0.5 : 1);
    if (!volShort && !lrShort) {
      el.innerHTML = pre + (t.reachedVol > t.targetVol * 1.03
        ? `A ${esc(dist)} needs ${need}. You’ll already be running more (about <strong>${t.reachedVol} ${u}</strong> a week), so volume holds rather than rising; the long run builds to <strong>${t.reachedLR} ${u}</strong>.`
        : `Builds to about <strong>${t.reachedVol} ${u}</strong> a week with a long run of <strong>${t.reachedLR} ${u}</strong>, what a ${esc(dist)} needs.`);
      if (t.steep) {
        el.className = 'racenote warn';
        el.innerHTML += ` To get there in time, some weeks rise by up to ${Math.round(t.maxRise * 100)}%: within the safe maximum for your volume, but steeper than the usual 5–10%. A later race would allow gentler increases.`;
      }
      return;
    }
    el.className = 'racenote warn';
    const short = [volShort && `about ${t.reachedVol} ${u} a week (it needs ${t.targetVol})`, lrShort && `a long run of ${t.reachedLR} ${u} (it needs ${t.longRun})`].filter(Boolean).join(' and ');
    const steep = t.steep ? ` Getting volume there already takes weekly rises of up to ${Math.round(t.maxRise * 100)}%: within the safe maximum for your volume, but steeper than the usual 5–10%.` : '';
    el.innerHTML = `${pre}A ${esc(dist)} needs ${need}, but by then the plan can only safely reach ${short}.${steep} Volume isn’t raised faster than is safe to fit a date: consider a later or shorter race.`;
  });
}

/** Warnings about the setup itself. */
function updateSetupWarn() {
  const st = P.currentStart(state), km = st.baseVol * (state.settings.units === 'mi' ? 1.609 : 1);
  const el = $('#setupWarn');
  el.className = 'help';
  if (km < 8) { el.className = 'help warn'; el.textContent = 'Under about 8 km a week, focus on running form and consistency first: short, easy runs, building slowly, before training for a race.'; }
  else if (st.longRun > st.baseVol * 0.6) { el.className = 'help warn'; el.textContent = 'Your longest recent run is a big share of your weekly volume. The plan keeps long runs to a safer share of each week to begin with.'; }
  else el.textContent = '';
}

function renderSettings() {
  const st = state.settings;
  document.querySelectorAll('[data-s]').forEach((el) => {
    if (el.type === 'checkbox') el.checked = !!st[el.dataset.s]; else el.value = st[el.dataset.s];
  });
  document.querySelectorAll('.u').forEach((el) => { el.textContent = st.units; });
  // What the plan is building from: the running entered at the start, or
  // at the latest fresh start.
  const cs = P.currentStart(state), u = st.units;
  const since = fmt(parse(cs.from), { day: 'numeric', month: 'long', year: 'numeric' });
  $('#buildingFrom').innerHTML = cs.restart
    ? `Building from <strong>${cs.baseVol} ${u}</strong> a week with a <strong>${cs.longRun} ${u}</strong> long run, since your fresh start on ${esc(since)}.`
    : `Building from <strong>${cs.baseVol} ${u}</strong> a week with a <strong>${cs.longRun} ${u}</strong> long run, since you started on ${esc(since)}. Your plan and what you log show where you are now.`;
}

/* ---------- getting started, and fresh starts ---------- */
function startFields(u, baseVol, longRun) {
  return `
    <label class="f">How much you run a week now${u ? ` (${u})` : ''}<input name="baseVol" type="number" inputmode="decimal" min="1" max="300" step="1" value="${baseVol}" required></label>
    <label class="f">Your longest run lately${u ? ` (${u})` : ''}<input name="longRun" type="number" inputmode="decimal" min="1" max="60" step="0.5" value="${longRun}" required></label>
    <p class="hint">Use what you’ve run in the last few weeks without pain or injury, not what you’d like to run.</p>`;
}

/** For new users: the few things the plan needs to know, asked once. */
function openGettingStarted() {
  const st = state.settings;
  openModal(`
    <form id="startForm" novalidate>
      <div class="mhead"><h2 id="modalTitle">Let’s build your plan</h2></div>
      <p class="exdesc">A few questions about your running now. You can change your units, run days and long run day any time under <strong>Your running</strong>. Your weekly running and longest run are only needed to start: after that, your plan builds from here (or, after a break, use <strong>Starting again after a break or injury?</strong> in the same place).</p>
      <div class="formgrid">
        <label class="f">Units<select name="units"><option value="km">Kilometres</option><option value="mi">Miles</option></select></label>
        ${startFields('', 20, 8)}
        <label class="f">Run days per week<select name="days">${[3, 4, 5, 6, 7].map((n) => `<option ${n === 4 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label class="f">Long run day<select name="longDay">${DN_LONG.map((d, k) => `<option value="${k}" ${k === st.longDay ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      </div>
      <p class="error" id="startError" role="alert"></p>
      <div class="mfoot"><button class="primary" type="submit">Build my plan</button></div>
    </form>`, { locked: true });
}

/** After a break or injury: build from what you're running now, from this week on. */
function openRestart() {
  const cs = P.currentStart(state), u = state.settings.units;
  openModal(`
    <form id="restartForm" novalidate>
      <div class="mhead"><h2 id="modalTitle">Start again from where you are</h2><button type="button" class="icon" data-close aria-label="Close">✕</button></div>
      <p class="exdesc">After a break, illness or injury, tell the plan what you’re running now. From this week, it builds again from there, as gently as before. Earlier weeks stay as they were, and your races are rechecked.</p>
      <div class="formgrid">${startFields(u, cs.baseVol, cs.longRun)}</div>
      <p class="error" id="restartError" role="alert"></p>
      <div class="mfoot"><button type="button" data-close>Cancel</button><button class="primary" type="submit">Start from this week</button></div>
    </form>`);
}
function readStart(f, errEl) {
  const baseVol = Number(f.baseVol.value), longRun = Number(f.longRun.value);
  if (!(baseVol > 0)) { errEl.textContent = 'Enter how much you run a week.'; return null; }
  if (!(longRun > 0)) { errEl.textContent = 'Enter your longest recent run.'; return null; }
  return { baseVol, longRun: Math.min(longRun, 60) };
}


/**
 * Save finished weeks as they were: once a week is over, its plan is kept,
 * so later changes to races or settings can't rewrite it.
 */
function freezeFinished() {
  const due = P.weeksToFreeze(PLAN, state);
  if (!due.length || !Object.keys(EX).length) return false;
  for (const w of due) wkData(w.i).frozen = P.freezeWeek(w, { state, plan: PLAN, exercises: EX });
  return true;
}

function refresh(opts) {
  genPlan();
  if (freezeFinished()) { genPlan(); save(); }
  updateRaceNotes();
  updateSetupWarn();
  selected = Math.min(PLAN.length - 1, Math.max(0, selected));
  renderChart(); renderSummary();
  if (opts && opts.week) renderWeek();
  if (opts && opts.days) renderDays();
}
function renderPlan() { renderSettings(); renderRaces(); renderLegend(); refresh({ week: true }); }
function clampToday() { genPlan(); winStart = null; chartPlaced = false; return Math.min(PLAN.length - 1, Math.max(0, todayIdx())); }

/* ---------- saving ---------- */
let saveT = null, saving = Promise.resolve(), unsaved = false;
// Back online with a change that didn't save: save it now.
window.addEventListener('online', () => { if (unsaved && me) saveNow(); });
const status = (t) => { $('#status').textContent = t; };
/** Send the current plan to the server now. Resolves true if it saved. */
function saveNow() {
  clearTimeout(saveT); saveT = null;
  const snapshot = JSON.parse(JSON.stringify(state));
  saving = saving.then(async () => {
    try { await api('/api/plan', { method: 'PUT', body: { data: snapshot } }); unsaved = false; status('Saved'); return true; }
    catch (e) {
      if (e.status === 401) { signedOut(); return false; }
      unsaved = true;
      status(e.offline
        ? 'You’re offline, so your latest change isn’t saved yet. It will save as soon as you’re back online. Keep this page open until then.'
        : 'Couldn’t save: ' + e.message + '. Your next change will try again.');
      return false;
    }
  });
  return saving;
}
function save() {
  clearTimeout(saveT);
  status('Saving…');
  saveT = setTimeout(saveNow, 700);
}

/* ---------- PDF export ---------- */
let exportJob = 0, exportFile = null;
function openExport(kind) {
  const week = selected;
  const isWeek = kind === 'week';
  openModal(`
    <div class="mhead"><h2 id="modalTitle">${isWeek ? `Export ${esc(weekRange(PLAN[week]))}` : 'Export the plan'}</h2><button class="icon" data-close aria-label="Close">✕</button></div>
    <p class="exdesc">${isWeek
      ? 'A PDF of this week’s day-by-day sessions, with full instructions for each workout.'
      : 'A PDF of the 52 weeks on screen: your races, a chart and a week-by-week table of phases and mileage. Workout details aren’t included, so it’s easy to share.'}</p>
    ${isWeek ? '<label class="check"><input type="checkbox" id="exNotes"> Include my notes for this week</label>' : ''}
    <p class="exstatus" id="exStatus" role="status"></p>
    <div class="mfoot">
      <button data-close>Cancel</button>
      <button id="exShare" hidden>Share</button>
      <button class="primary" id="exDownload" disabled>Download PDF</button>
    </div>`);
  modal.dataset.export = kind;
  modal.dataset.week = week;
  prepareExport();
}

async function prepareExport() {
  const job = ++exportJob;
  const kind = modal.dataset.export, week = +modal.dataset.week;
  const notes = $('#exNotes') && $('#exNotes').checked;
  const dl = $('#exDownload'), share = $('#exShare'), st = $('#exStatus');
  exportFile = null; dl.disabled = true; share.hidden = true;
  st.textContent = 'Preparing your PDF…';
  // Export reads the saved plan, so save any pending changes first.
  if (!(await saveNow())) { if (job === exportJob) st.textContent = 'Your latest changes couldn’t be saved, so the PDF can’t be made yet. Try again in a moment.'; return; }
  const params = new URLSearchParams({ locale: navigator.language || 'en-GB' });
  if (kind !== 'week') params.set('from', P.weekKey(PLAN[winStart])); // the weeks on screen
  if (notes) params.set('notes', '1');
  const weekOf = P.weekKey(PLAN[week]);
  const url = (kind === 'week' ? `/api/export/week/${weekOf}.pdf` : '/api/export/plan.pdf') + '?' + params;
  const name = kind === 'week' ? `training-week-${weekOf}.pdf` : 'training-plan.pdf';
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) {
      let msg = 'Request failed (' + res.status + ')';
      try { msg = (await res.json()).error || msg; } catch (e) { /* not JSON */ }
      throw new Error(msg);
    }
    const blob = await res.blob();
    if (job !== exportJob || !modal.open) return;
    exportFile = new File([blob], name, { type: 'application/pdf' });
    dl.disabled = false;
    share.hidden = !(navigator.canShare && navigator.canShare({ files: [exportFile] }));
    st.textContent = `Ready: ${name}, ${Math.max(1, Math.round(blob.size / 1024))} KB`;
  } catch (e) {
    if (job === exportJob) st.textContent = 'Couldn’t make the PDF: ' + (e instanceof TypeError ? OFFLINE_MSG : e.message);
  }
}

function downloadExport() {
  if (!exportFile) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(exportFile);
  a.download = exportFile.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  const name = exportFile.name;
  closeModal();
  toast('Downloaded ' + name);
}

async function shareExport() {
  if (!exportFile) return;
  try {
    await navigator.share({ files: [exportFile], title: exportFile.name });
    closeModal();
    toast('Shared');
  } catch (e) {
    if (e.name !== 'AbortError') $('#exStatus').textContent = 'Couldn’t share: ' + e.message + '. Try downloading instead.';
  }
}

/* ---------- workout library ---------- */
async function loadExercises() {
  const { exercises, categories } = await api('/api/exercises');
  EXLIST = exercises; CATS = categories;
  EX = Object.fromEntries(exercises.map((e) => [e.slug, e]));
}

function renderLibrary() {
  const q = $('#exSearch').value.trim().toLowerCase(), cat = $('#exCat').value;
  const list = EXLIST.filter((e) => (!cat || e.category === cat) &&
    (!q || (e.name + ' ' + e.summary + ' ' + e.purpose).toLowerCase().includes(q)));
  if (!list.length) {
    $('#exList').innerHTML = `<div class="empty">No workouts match. <button class="link" id="clearFilters">Clear filters</button> or add a new one.</div>`;
    return;
  }
  const groups = CATS.filter((c) => list.some((e) => e.category === c));
  $('#exList').innerHTML = groups.map((c) => `
    <h2 class="exgroup">${esc(CAT_NAMES[c] || c)}</h2>
    <div class="excards">${list.filter((e) => e.category === c).map((e) => `
      <button class="excard" data-ex="${esc(e.slug)}">
        <span class="exname">${esc(e.name)}${e.custom ? ' <span class="mine">yours</span>' : ''}</span>
        <span class="exsum">${esc(e.summary)}</span>
      </button>`).join('')}
    </div>`).join('');
}

function exerciseHtml(e) {
  const steps = e.steps.length ? `<h3>How to do it</h3><ol>${e.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '';
  const tips = e.tips.length ? `<h3>Tips</h3><ul>${e.tips.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : '';
  return `
    <span class="cattag cat-${esc(e.category)}">${esc(CAT_NAMES[e.category] || e.category)}</span>
    ${e.summary ? `<p class="exlead">${esc(e.summary)}</p>` : ''}
    ${e.purpose ? `<h3>Why</h3><p>${esc(e.purpose)}</p>` : ''}
    ${steps}
    ${e.effort ? `<h3>Effort</h3><p>${esc(e.effort)}</p>` : ''}
    ${tips}`;
}

const modal = $('#modal');
// A locked popup (getting started) only closes through its own button: not by
// clicking outside it or pressing Escape, so its answers can't be skipped.
function openModal(html, { locked = false } = {}) {
  exportJob++; delete modal.dataset.export;
  if (locked) modal.dataset.locked = '1'; else delete modal.dataset.locked;
  $('#modalBody').innerHTML = html;
  if (!modal.open) modal.showModal();
}
function closeModal() { delete modal.dataset.locked; if (modal.open) modal.close(); }
modal.addEventListener('close', () => { exportJob++; exportFile = null; delete modal.dataset.export; });
modal.addEventListener('cancel', (e) => { if (modal.dataset.locked) e.preventDefault(); }); // Escape
modal.addEventListener('click', (e) => { if (e.target === modal && !modal.dataset.locked) closeModal(); });

function showExercise(slug, ctx) {
  const e = EX[slug];
  if (!e) return;
  let dayBox = '';
  if (ctx) {
    const w = PLAN[ctx.week], day = sessions(w)[ctx.day];
    const options = CATS.filter((c) => c !== 'race').map((c) => {
      const items = EXLIST.filter((x) => x.category === c);
      return items.length ? `<optgroup label="${esc(CAT_NAMES[c] || c)}">${items.map((x) => `<option value="${esc(x.slug)}" ${x.slug === day.slug ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>` : '';
    }).join('');
    dayBox = `<div class="daybox">
      <p><strong>${DN_LONG[ctx.day]} ${esc(fmt(addDays(w.start, ctx.day)))}</strong>${day.dist ? `: ${day.dist} ${U()}` : ''}${day.swapped ? `. Planned: ${esc(exName(day.planned))}` : ''}</p>
      ${day.dist && e.category === 'workout' ? `<div><strong>How to run it</strong>
        <ol>
          <li>Do the main set as written.</li>
          <li>Fill the rest of the ${day.dist} ${U()} with easy running. Warm up first and cool down after, splitting the remaining distance between them.</li>
        </ol>
        <p class="small muted">If the main set and a 10-minute warm-up already come to more than ${day.dist} ${U()}, run the workout as written and trim an easy run later in the week.</p></div>` : ''}
      ${slug === 'race-day' || PLAN[ctx.week].frozen ? '' : `<label class="f">Do a different workout this day<select id="swapSel" data-week="${ctx.week}" data-day="${ctx.day}">${options}</select></label>
      ${day.swapped ? `<button class="link" id="unswap" data-week="${ctx.week}" data-day="${ctx.day}">Go back to the planned workout</button>` : ''}`}
    </div>`;
  }
  openModal(`
    <div class="mhead"><h2 id="modalTitle">${esc(e.name)}</h2><button class="icon" data-close aria-label="Close">✕</button></div>
    ${dayBox}
    ${exerciseHtml(e)}
    <div class="mfoot">
      ${e.custom ? `<button data-edit="${esc(e.slug)}">Edit</button><button class="danger" data-delete="${esc(e.slug)}">Delete</button>` : `<button data-copy="${esc(e.slug)}">Copy and customise</button>`}
      <button class="primary" data-close>Done</button>
    </div>`);
}

function exerciseForm(e, mode) {
  e = e || { name: '', category: 'workout', summary: '', purpose: '', steps: [], effort: '', tips: [] };
  openModal(`
    <form id="exForm" data-mode="${mode}" data-slug="${esc(e.slug || '')}" novalidate>
      <div class="mhead"><h2 id="modalTitle">${mode === 'edit' ? 'Edit workout' : 'New workout'}</h2><button type="button" class="icon" data-close aria-label="Close">✕</button></div>
      <div class="formgrid">
        <label class="f">Name<input name="name" maxlength="80" required value="${esc(e.name)}"></label>
        <label class="f">Type<select name="category">${CATS.map((c) => `<option value="${c}" ${c === e.category ? 'selected' : ''}>${esc(CAT_NAMES[c] || c)}</option>`).join('')}</select></label>
        <label class="f">Summary<input name="summary" maxlength="240" value="${esc(e.summary)}" placeholder="One line shown in lists"></label>
        <label class="f">Why do it<textarea name="purpose" maxlength="1500">${esc(e.purpose)}</textarea></label>
        <label class="f">Steps, one per line<textarea name="steps" rows="5">${esc(e.steps.join('\n'))}</textarea></label>
        <label class="f">Effort<input name="effort" maxlength="400" value="${esc(e.effort)}" placeholder="e.g. RPE 7, comfortably hard"></label>
        <label class="f">Tips, one per line<textarea name="tips" rows="3">${esc(e.tips.join('\n'))}</textarea></label>
      </div>
      <p class="error" id="exError" role="alert"></p>
      <div class="mfoot"><button type="button" data-close>Cancel</button><button class="primary" type="submit">${mode === 'edit' ? 'Save changes' : 'Add workout'}</button></div>
    </form>`);
  modal.querySelector('input[name="name"]').focus();
}

modal.addEventListener('click', async (ev) => {
  const t = ev.target.closest('button'); if (!t) return;
  if (t.hasAttribute('data-close')) return closeModal();
  if (t.dataset.addslug) {
    const k = modal.dataset.addday, d = wkData(selected);
    d.extras = d.extras || {};
    (d.extras[k] = d.extras[k] || []).push({ slug: t.dataset.addslug });
    closeModal(); refresh({ days: true }); save();
    // An added run needs a distance: put the cursor there.
    const inputs = document.querySelectorAll(`[data-xdist^="${k}:"]`);
    if (inputs.length) inputs[inputs.length - 1].focus();
    return;
  }
  if (t.id === 'exDownload') return downloadExport();
  if (t.id === 'exShare') return shareExport();
  if (t.dataset.edit) return exerciseForm(EX[t.dataset.edit], 'edit');
  if (t.dataset.copy) { const src = EX[t.dataset.copy]; return exerciseForm(Object.assign({}, src, { slug: '', name: src.name + ' (my version)' }), 'new'); }
  if (t.dataset.delete) {
    const slug = t.dataset.delete;
    if (!t.dataset.confirm) { t.dataset.confirm = '1'; t.textContent = 'Delete for good?'; return; }
    try {
      await api('/api/exercises/' + slug, { method: 'DELETE' });
      // Remove it from any day it was swapped into.
      Object.values(state.weeks).forEach((w) => {
        if (w.swaps) for (const k in w.swaps) if (w.swaps[k] === slug) delete w.swaps[k];
        if (w.extras) for (const k in w.extras) { w.extras[k] = w.extras[k].filter((e) => e.slug !== slug); if (!w.extras[k].length) delete w.extras[k]; }
      });
      await loadExercises(); renderLibrary(); refresh({ week: true }); save(); closeModal();
    } catch (e) { t.textContent = e.message; }
    return;
  }
  if (t.id === 'unswap') {
    const d = wkData(+t.dataset.week); if (d.swaps) delete d.swaps[t.dataset.day];
    refresh({ days: true }); save();
    const day = sessions(PLAN[+t.dataset.week])[+t.dataset.day];
    showExercise(day.slug, { week: +t.dataset.week, day: +t.dataset.day });
  }
});

modal.addEventListener('input', (ev) => { if (ev.target.id === 'addSearch') renderAddList(ev.target.value); });
modal.addEventListener('change', (ev) => {
  if (ev.target.id === 'exNotes') return prepareExport();
  const el = ev.target; if (el.id !== 'swapSel') return;
  const wi = +el.dataset.week, di = +el.dataset.day, d = wkData(wi);
  d.swaps = d.swaps || {};
  const planned = (() => { const tmp = d.swaps[di]; delete d.swaps[di]; const p = sessions(PLAN[wi])[di].slug; if (tmp) d.swaps[di] = tmp; return p; })();
  if (el.value === planned) delete d.swaps[di]; else d.swaps[di] = el.value;
  refresh({ days: true }); save();
  showExercise(el.value, { week: wi, day: di });
});

modal.addEventListener('submit', async (ev) => {
  if (ev.target.id !== 'exForm') return;
  ev.preventDefault();
  const f = ev.target, fd = new FormData(f), lines = (v) => String(v || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const body = {
    name: fd.get('name'), category: fd.get('category'), summary: fd.get('summary'),
    purpose: fd.get('purpose'), steps: lines(fd.get('steps')), effort: fd.get('effort'), tips: lines(fd.get('tips')),
  };
  if (!String(body.name).trim()) { $('#exError').textContent = 'Give the workout a name.'; return; }
  try {
    const edit = f.dataset.mode === 'edit';
    const { exercise } = await api(edit ? '/api/exercises/' + f.dataset.slug : '/api/exercises', { method: edit ? 'PUT' : 'POST', body });
    await loadExercises(); renderLibrary(); if (PLAN.length) renderDays();
    showExercise(exercise.slug);
  } catch (e) { $('#exError').textContent = e.message; }
});

/* ---------- views & routing ---------- */
const VIEWS = ['plan', 'library', 'account'];
function route() {
  const h = location.hash.slice(1);
  const view = VIEWS.includes(h) ? h : 'plan';
  VIEWS.forEach((v) => { $('#view-' + v).hidden = v !== view; });
  document.querySelectorAll('[data-tab]').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === view ? 'page' : 'false'));
  if (view === 'library') renderLibrary();
  if (view === 'account') renderAccount();
}
window.addEventListener('hashchange', () => { if (!handleLinkToken()) route(); });

/* ---------- toast ---------- */
let toastT = null;
function toast(msg) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 6000);
}

/* ---------- sign in screens ---------- */
let authMode = 'login', allowSignup = true;
const AUTH_PANELS = ['authForm', 'forgotForm', 'forgotSent', 'resetForm', 'resetBad'];
function showAuthPanel(id) {
  $('#app').hidden = true; $('#auth').hidden = false;
  AUTH_PANELS.forEach((p) => { $('#' + p).hidden = p !== id; });
  const first = $('#' + id).querySelector('input:not([hidden])');
  if (first) first.focus();
}
function authNotice(msg, kind = 'ok') {
  const n = $('#authNotice');
  n.textContent = msg || ''; n.hidden = !msg; n.className = 'notice ' + kind;
}
function setAuthMode(m) {
  authMode = m;
  const f = $('#authForm'), login = m === 'login';
  $('#authTitle').textContent = login ? 'Sign in' : 'Create an account';
  $('#authSubmit').textContent = login ? 'Sign in' : 'Create account';
  $('#pwHint').hidden = login;
  $('#forgotRow').hidden = !login;
  $('#authSwitchRow').innerHTML = !allowSignup ? '' : login
    ? 'New here? <button type="button" class="link" id="authSwitch">Create an account</button>'
    : 'Already have an account? <button type="button" class="link" id="authSwitch">Sign in</button>';
  f.password.autocomplete = login ? 'current-password' : 'new-password';
  $('#authError').textContent = '';
}
$('#authForm').addEventListener('click', (e) => {
  if (e.target.id === 'authSwitch') setAuthMode(authMode === 'login' ? 'register' : 'login');
  if (e.target.id === 'showForgot') {
    $('#forgotForm').email.value = $('#authForm').email.value;
    $('#forgotError').textContent = '';
    authNotice('');
    showAuthPanel('forgotForm');
  }
});
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#authSubmit').disabled = true;
  try {
    const body = { email: f.email.value.trim(), password: f.password.value };
    if (!body.email) { $('#authError').textContent = 'Enter your email address.'; return; }
    const { user } = await api(authMode === 'login' ? '/api/login' : '/api/register', { method: 'POST', body });
    f.password.value = '';
    authNotice('');
    await startApp(user);
  } catch (err) { $('#authError').textContent = err.message; }
  finally { $('#authSubmit').disabled = false; }
});
$('#auth').addEventListener('click', (e) => {
  if (e.target.closest('[data-back]')) {
    authNotice('');
    if (me) { $('#auth').hidden = true; $('#app').hidden = false; route(); return; } // still signed in
    setAuthMode('login'); showAuthPanel('authForm');
  }
});

// Forgot password
$('#forgotForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('button[type=submit]');
  const email = f.email.value.trim();
  if (!email) { $('#forgotError').textContent = 'Enter your email address.'; return; }
  btn.disabled = true;
  try {
    await api('/api/password/forgot', { method: 'POST', body: { email } });
    $('#forgotTo').textContent = email;
    showAuthPanel('forgotSent');
  } catch (err) { $('#forgotError').textContent = err.message; }
  finally { btn.disabled = false; }
});

// Reset password from an emailed link
let resetToken = null;
$('#resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, err = $('#resetError'), btn = f.querySelector('button[type=submit]');
  err.textContent = '';
  if (f.password.value.length < 8) { err.textContent = 'Use at least 8 characters.'; return; }
  if (f.password.value !== f.confirm.value) { err.textContent = 'The two passwords don’t match.'; return; }
  btn.disabled = true;
  try {
    const { user } = await api('/api/password/reset', { method: 'POST', body: { token: resetToken, password: f.password.value } });
    f.reset(); resetToken = null;
    await startApp(user);
    toast('Password changed. You’re signed in, and every other device has been signed out.');
  } catch (e2) {
    if (/expired|used/i.test(e2.message)) showAuthPanel('resetBad');
    else err.textContent = e2.message;
  } finally { btn.disabled = false; }
});
$('#resetAgain').addEventListener('click', () => { authNotice(''); $('#forgotError').textContent = ''; showAuthPanel('forgotForm'); });

/**
 * Links in emails look like /#reset=<token> or /#verify=<token>. Handle
 * them, then remove the token from the address bar and history.
 * Returns true if the hash was a link token.
 */
function handleLinkToken() {
  const m = /^#(reset|verify)=([0-9a-f]{64})$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const [, kind, token] = m;
  if (kind === 'reset') {
    resetToken = token;
    authNotice('');
    api('/api/password/reset/check', { method: 'POST', body: { token } })
      .then((r) => showAuthPanel(r.valid ? 'resetForm' : 'resetBad'))
      .catch(() => showAuthPanel('resetBad'));
  } else {
    api('/api/email/verify', { method: 'POST', body: { token } })
      .then(async (r) => {
        const msg = `Thanks, ${r.email} is confirmed.`;
        if (me) { me = (await api('/api/me')).user; toast(msg); renderVerifyBar(); $('#who').textContent = me.email; if (location.hash === '#account') renderAccount(); }
        else authNotice(msg);
      })
      .catch((e) => { if (me) toast(e.message); else authNotice(e.message, 'bad'); });
  }
  return true;
}

function signedOut() {
  me = null;
  setAuthMode('login');
  showAuthPanel('authForm');
}
$('#logout').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST', body: {} }); } catch (e) { /* ignore */ }
  authNotice('');
  signedOut();
});

/* ---------- account page ---------- */
function renderVerifyBar() {
  const show = !!me && !me.emailVerified && !me.pendingEmail;
  $('#verifyBar').hidden = !show;
  if (show) $('#verifyTo').textContent = me.email;
}
async function resendVerification() {
  try {
    const r = await api('/api/email/resend', { method: 'POST', body: {} });
    toast(`Sent another link to ${r.email}.`);
  } catch (err) { toast(err.message); }
}
$('#verifyResend').addEventListener('click', resendVerification);

function renderAccount() {
  if (!me) return;
  $('#accName').textContent = me.email;
  let html = `<p class="emailline">${me.emailVerified ? '<span class="badge okb">Confirmed</span>' : '<span class="badge waitb">Not confirmed yet</span>'} ${esc(me.email)}</p>`;
  if (!me.emailVerified && !me.pendingEmail) {
    html += '<p class="help">Click the link we sent to confirm it. <button class="link" id="resendEmail">Send the link again</button></p>';
  }
  if (me.pendingEmail) {
    html += `<p class="emailline"><span class="badge waitb">Changing to</span> ${esc(me.pendingEmail)}</p>
      <p class="help">Click the link we sent to that address to finish the change. <button class="link" id="resendEmail">Send the link again</button> <button class="link" id="cancelChange">Cancel the change</button></p>`;
  }
  $('#emailStatus').innerHTML = html;
  $('#emailForm').email.value = '';
  $('#emailError').textContent = '';
  renderVerifyBar();
}
$('#emailStatus').addEventListener('click', async (e) => {
  if (e.target.id === 'resendEmail') return resendVerification();
  if (e.target.id === 'cancelChange') {
    try { me = (await api('/api/email', { method: 'POST', body: { email: me.email } })).user; renderAccount(); toast('Email change cancelled.'); }
    catch (err) { toast(err.message); }
  }
});
$('#emailForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = e.target.email.value.trim();
  if (!v) { $('#emailError').textContent = 'Enter the new email address.'; return; }
  try {
    me = (await api('/api/email', { method: 'POST', body: { email: v } })).user;
    renderAccount();
    if (me.pendingEmail) toast(`We’ve sent a link to ${me.pendingEmail}. Click it to finish the change.`);
  } catch (err) { $('#emailError').textContent = err.message; }
});
$('#pwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, err = $('#pwError');
  err.textContent = ''; $('#pwOk').textContent = '';
  if (f.password.value.length < 8) { err.textContent = 'Use at least 8 characters for the new password.'; return; }
  if (f.password.value !== f.confirm.value) { err.textContent = 'The two new passwords don’t match.'; return; }
  try {
    await api('/api/password/change', { method: 'POST', body: { current: f.current.value, password: f.password.value } });
    f.reset();
    $('#pwOk').textContent = 'Password changed. Your other devices have been signed out.';
  } catch (e2) {
    if (e2.status === 401) return signedOut();
    err.textContent = e2.message;
  }
});

/* ---------- appearance ---------- */
// Light, Dark, or follow the device. Remembered per device (see theme.js).
function currentTheme() {
  try { const t = localStorage.getItem('theme'); return t === 'light' || t === 'dark' ? t : 'system'; } catch (e) { return 'system'; }
}
function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  else document.documentElement.removeAttribute('data-theme');
  try { if (t === 'system') localStorage.removeItem('theme'); else localStorage.setItem('theme', t); } catch (e) { /* not remembered */ }
}
document.querySelectorAll('input[name="theme"]').forEach((el) => {
  el.checked = el.value === currentTheme();
  el.addEventListener('change', () => { if (el.checked) applyTheme(el.value); });
});

/* ---------- your data ---------- */
$('#exportData').addEventListener('click', async () => {
  const ok = $('#dataOk'), err = $('#dataError');
  ok.textContent = ''; err.textContent = '';
  try {
    await saveNow(); // include the latest changes
    const res = await fetch('/api/account/export', { credentials: 'same-origin' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Request failed (' + res.status + ')');
    const blob = await res.blob();
    const name = (/filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '') || [])[1] || 'running-planner-data.json';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
    ok.textContent = 'Downloaded ' + name + '. Keep it somewhere safe: it includes your email address and training notes.';
  } catch (e) { err.textContent = 'Couldn’t download your data: ' + e.message; }
});

let importData = null;
$('#importFile').addEventListener('change', async (e) => {
  const ok = $('#dataOk'), err = $('#dataError'), f = e.target.files[0];
  ok.textContent = ''; err.textContent = ''; importData = null; $('#importRow').hidden = true;
  if (!f) return;
  try {
    importData = JSON.parse(await f.text());
    if (!importData || importData.format !== 'running-planner-export') throw new Error('that file isn’t a Running planner data download');
    const races = importData.plan && Array.isArray(importData.plan.races) ? importData.plan.races.length : 0;
    const workouts = Array.isArray(importData.customWorkouts) ? importData.customWorkouts.length : 0;
    ok.textContent = `Ready to import ${f.name}: a plan with ${races} race${races === 1 ? '' : 's'} and ${workouts} custom workout${workouts === 1 ? '' : 's'}. This replaces your current plan.`;
    $('#importRow').hidden = false;
  } catch (e2) { importData = null; err.textContent = 'Couldn’t read that file: ' + e2.message; }
});
$('#importCancel').addEventListener('click', () => { importData = null; $('#importFile').value = ''; $('#importRow').hidden = true; $('#dataOk').textContent = ''; });
$('#importBtn').addEventListener('click', async () => {
  if (!importData) return;
  const ok = $('#dataOk'), err = $('#dataError'), btn = $('#importBtn');
  btn.disabled = true; err.textContent = '';
  try {
    clearTimeout(saveT); // a pending save mustn't overwrite the imported plan
    const r = await api('/api/account/import', { method: 'POST', body: importData });
    const [, plan] = await Promise.all([loadExercises(), api('/api/plan')]);
    state = normalize(plan.data);
    selected = clampToday();
    renderPlan();
    ok.textContent = `Imported${r.plan ? ' your plan' : ''}${r.workoutsAdded ? `${r.plan ? ' and' : ''} ${r.workoutsAdded} custom workout${r.workoutsAdded === 1 ? '' : 's'}` : ''}.`;
    importData = null; $('#importFile').value = ''; $('#importRow').hidden = true;
  } catch (e2) {
    if (e2.status === 401) return signedOut();
    err.textContent = 'Couldn’t import that file: ' + e2.message;
  } finally { btn.disabled = false; }
});

// Two steps: the first click asks for confirmation, the second deletes.
$('#deleteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, btn = $('#deleteBtn'), err = $('#deleteError');
  err.textContent = '';
  if (!f.password.value) { err.textContent = 'Enter your password to confirm.'; return; }
  if (!btn.dataset.confirm) {
    btn.dataset.confirm = '1';
    btn.textContent = 'Yes, delete everything permanently';
    err.textContent = 'Click again to confirm. Your plan, notes and custom workouts will be gone for good.';
    return;
  }
  btn.disabled = true;
  try {
    clearTimeout(saveT); // don't save anything for a deleted account
    await api('/api/account', { method: 'DELETE', body: { password: f.password.value } });
    f.reset(); resetDeleteButton();
    signedOut();
    authNotice('Your account and all its data have been deleted.');
  } catch (e2) {
    if (e2.status === 401) return signedOut();
    err.textContent = e2.message;
    resetDeleteButton();
  } finally { btn.disabled = false; }
});
function resetDeleteButton() { const b = $('#deleteBtn'); delete b.dataset.confirm; b.textContent = 'Delete my account'; }
$('#deleteForm').password.addEventListener('input', () => { if ($('#deleteBtn').dataset.confirm) { resetDeleteButton(); $('#deleteError').textContent = ''; } });

let isNewPlan = false;
async function startApp(user) {
  me = user;
  $('#auth').hidden = true; $('#app').hidden = false;
  $('#who').textContent = user.email;
  $('#pwForm').email.value = user.email;
  $('#deleteForm').email.value = user.email;
  renderVerifyBar();
  status('Loading your plan…');
  try {
    const [, plan] = await Promise.all([loadExercises(), api('/api/plan')]);
    state = normalize(plan.data);
    isNewPlan = !plan.data;
    status(plan.data ? 'Saved' : '');
  } catch (e) {
    if (e.status === 401) return signedOut();
    status('Couldn’t load your plan: ' + e.message);
  }
  $('#exCat').innerHTML = '<option value="">All types</option>' + CATS.map((c) => `<option value="${c}">${esc(CAT_NAMES[c] || c)}</option>`).join('');
  selected = clampToday();
  renderPlan();
  route();
  if (isNewPlan) openGettingStarted(); // first time: ask about their running
}

/* ---------- plan events ---------- */
$('#navEarlier').addEventListener('click', () => $('#strip').scrollBy({ left: -13 * BW * chartScale(), behavior: 'smooth' }));
$('#navLater').addEventListener('click', () => $('#strip').scrollBy({ left: 13 * BW * chartScale(), behavior: 'smooth' }));
$('#navToday').addEventListener('click', () => {
  winStart = P.defaultWindowStart(PLAN);
  selected = Math.min(PLAN.length - 1, Math.max(0, todayIdx()));
  refresh({ week: true });
  scrollToWeek(winStart, true);
});
// While scrolling, keep the buttons current; once it settles, update the summary.
let scrollT = null;
$('#strip').addEventListener('scroll', () => {
  clearTimeout(scrollT);
  scrollT = setTimeout(windowFromScroll, 120);
}, { passive: true });
let resizeT = null;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (PLAN.length) { renderChart(); scrollToWeek(winStart, false); } }, 150); });
$('#chart').addEventListener('click', (e) => { const t = e.target.closest('[data-w]'); if (t) { selected = +t.dataset.w; refresh({ week: true }); } });
$('#chart').addEventListener('keydown', (e) => {
  const t = e.target.closest('[data-w]'); if (!t) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selected = +t.dataset.w; refresh({ week: true }); focusBar(); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); selected = Math.min(PLAN.length - 1, Math.max(0, +t.dataset.w + (e.key === 'ArrowRight' ? 1 : -1))); refresh({ week: true }); focusBar(); }
});
function focusBar() { const b = document.querySelector(`[data-w="${selected}"]`); if (b) b.focus(); }

$('#week').addEventListener('click', (e) => {
  const n = e.target.closest('[data-nav]');
  if (n) { selected += +n.dataset.nav; refresh({ week: true }); return; }
  if (e.target.id === 'resetOv') { delete wkData(selected).override; refresh({ week: true }); save(); return; }
  if (e.target.id === 'exportWeek') { openExport('week'); return; }
  if (e.target.id === 'resetPhase') { delete wkData(selected).phase; refresh({ week: true }); save(); return; }
  if (e.target.id === 'resetDists') { delete wkData(selected).dist; refresh({ days: true }); save(); return; }
  const und = e.target.closest('[data-undist]');
  if (und) {
    const d = wkData(selected);
    if (d.dist) { delete d.dist[und.dataset.undist]; if (!Object.keys(d.dist).length) delete d.dist; }
    refresh({ days: true }); save(); return;
  }
  const extra = e.target.closest('[data-extra]');
  if (extra) { showExercise(extra.dataset.extra); return; }
  const add = e.target.closest('[data-add]');
  if (add) { openAddWorkout(+add.dataset.add); return; }
  const rm = e.target.closest('[data-rmextra]');
  if (rm) {
    const [k, which] = rm.dataset.rmextra.split(':');
    const d = wkData(selected);
    if (which === 'auto') d.strength = 'none'; // the automatic weekly strength session
    else if (d.extras && d.extras[k]) {
      d.extras[k].splice(+which, 1);
      if (!d.extras[k].length) delete d.extras[k];
      if (!Object.keys(d.extras).length) delete d.extras;
    }
    refresh({ days: true }); save(); return;
  }
  if (e.target.id === 'resetEasier') { delete wkData(selected).easier; refresh({ week: true }); save(); return; }
  if (e.target.id === 'keepPlan') { wkData(selected).keepPlan = true; refresh({ week: true }); save(); return; }
  if (e.target.id === 'useHold') { delete wkData(selected).keepPlan; refresh({ week: true }); save(); return; }
  if (e.target.id === 'missedBtn') {
    const d = wkData(selected);
    d.missed = true; d.actual = 0; delete d.autoActual;
    refresh({ week: true }); save(); return;
  }
  if (e.target.id === 'unmissBtn') {
    const d = wkData(selected);
    delete d.missed; delete d.actual; delete d.autoActual;
    refresh({ week: true }); save(); return;
  }
  const ex = e.target.closest('[data-day]');
  if (ex) { const k = +ex.dataset.day; showExercise(sessions(PLAN[selected])[k].slug, { week: selected, day: k }); }
});
$('#week').addEventListener('input', (e) => {
  const el = e.target, d = wkData(selected);
  if (el.id === 'ov') {
    if (el.value === '') delete d.override; else d.override = Math.max(0, +el.value);
    refresh({ days: true });
    $('#ovnote').innerHTML = ovNote(PLAN[selected], d);
    save();
  } else if (el.id === 'act') {
    delete d.autoActual;
    if (d.missed) { delete d.missed; const note = document.querySelector('#unmissBtn'); if (note) note.parentElement.outerHTML = '<button type="button" class="link" id="missedBtn">I missed this week</button>'; }
    if (el.value === '') delete d.actual; else d.actual = Math.max(0, +el.value);
    refresh(); save();
  } else if (el.id === 'notes') { d.notes = el.value; save(); }
  else if (el.dataset.xdist != null) {
    const [k, j] = el.dataset.xdist.split(':');
    const item = d.extras && d.extras[k] && d.extras[k][+j];
    if (item) { if (el.value === '' || !(Number(el.value) >= 0)) delete item.dist; else item.dist = Number(el.value); }
    refresh();
    $('#totalNote').innerHTML = totalNote(PLAN[selected]);
    save();
  }
  else if (el.dataset.dist != null) {
    // While typing, update the chart and totals but leave the field alone.
    const k = el.dataset.dist;
    d.dist = d.dist || {};
    if (el.value === '' || !(Number(el.value) >= 0)) delete d.dist[k]; else d.dist[k] = Number(el.value);
    if (!Object.keys(d.dist).length) delete d.dist;
    refresh();
    $('#totalNote').innerHTML = totalNote(PLAN[selected]);
    save();
  }
});
$('#week').addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'easierChk') {
    const d = wkData(selected), w = PLAN[selected];
    if (el.checked === w.autoEasier) delete d.easier; else d.easier = el.checked;
    refresh({ week: true }); save(); return;
  }
  if (el.id === 'phaseSel') {
    const d = wkData(selected);
    if (el.value) d.phase = el.value; else delete d.phase;
    refresh({ week: true }); save(); return;
  }
  if (el.dataset.dist != null) {
    // When the field is left: drop edits that match the suggestion, then redraw.
    const d = wkData(selected), k = el.dataset.dist;
    if (d.dist && d.dist[k] != null) {
      const plain = P.sessions(PLAN[selected], { state: { ...state, weeks: { ...state.weeks, [P.weekKey(PLAN[selected])]: { ...d, dist: {} } } }, plan: PLAN, exercises: EX })[k];
      if (plain && Math.abs(plain.dist - d.dist[k]) < 0.01) { delete d.dist[k]; if (!Object.keys(d.dist).length) delete d.dist; }
    }
    refresh({ days: true }); save(); return;
  }
  if (el.dataset.tick == null) return;
  const d = wkData(selected); d.ticks = d.ticks || []; d.ticks[+el.dataset.tick] = el.checked;
  if (d.actual == null || d.autoActual) {
    const ss = sessions(PLAN[selected]); const sum = ss.reduce((s, x, k) => s + (d.ticks[k] ? P.dayDistance(x) : 0), 0);
    if (sum > 0) { d.actual = r1(sum); d.autoActual = true; } else { delete d.actual; delete d.autoActual; }
    const a = $('#act'); if (a) a.value = d.actual != null ? d.actual : '';
  }
  refresh(); save();
});

$('#races').addEventListener('input', (e) => {
  const el = e.target, box = el.closest('[data-id]'); if (!box || !el.dataset.k) return;
  const r = state.races.find((x) => x.id === box.dataset.id); if (!r) return;
  r[el.dataset.k] = el.value;
  if (el.dataset.k === 'priority') box.className = 'race ' + el.value;
  refresh({ week: true }); save();
});
$('#races').addEventListener('change', (e) => { if (e.target.dataset.k === 'date') renderRaces(); });
$('#races').addEventListener('click', (e) => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  state.races = state.races.filter((r) => r.id !== b.dataset.del); renderRaces(); refresh({ week: true }); save();
});
$('#addRace').addEventListener('click', () => {
  const start = monday(parse(state.settings.start));
  state.races.push({ id: uid(), name: '', date: iso(addDays(start, 7 * 12 + 5)), dist: '10K', priority: 'B' });
  renderRaces(); refresh({ week: true }); save();
  const last = [...document.querySelectorAll('#races input[data-k="name"]')].find((i) => i.value === '');
  if (last) last.focus();
});

document.querySelectorAll('[data-s]').forEach((el) => {
  el.addEventListener('change', () => {
    const k = el.dataset.s, st = state.settings;
    if (k === 'start') { if (!parse(el.value)) { el.value = st.start; return; } st.start = el.value; }
    else if (k === 'units') {
      if (el.value !== st.units) {
        const f = el.value === 'mi' ? 0.621371 : 1.609344;
        st.baseVol = Math.round(st.baseVol * f); st.longRun = r1(st.longRun * f);
        (state.restarts || []).forEach((r) => { r.baseVol = Math.round(r.baseVol * f); r.longRun = r1(r.longRun * f); });
        Object.values(state.weeks).forEach((w) => {
          if (w.override != null) w.override = Math.round(w.override * f);
          if (w.actual != null) w.actual = r1(w.actual * f);
          if (w.dist) for (const k in w.dist) w.dist[k] = r1(w.dist[k] * f);
          if (w.extras) for (const k in w.extras) w.extras[k].forEach((e) => { if (e.dist != null) e.dist = r1(e.dist * f); });
          if (w.frozen) {
            const z = w.frozen;
            z.vol = Math.round(z.vol * f); z.total = r1(z.total * f); if (z.longRun != null) z.longRun = r1(z.longRun * f);
            z.days.forEach((x) => { x.dist = r1(x.dist * f); (x.extras || []).forEach((e) => { e.dist = r1((e.dist || 0) * f); }); });
          }
        });
        st.units = el.value;
      }
    }
    else st[k] = +el.value;
    renderSettings(); renderRaces(); refresh({ week: true }); save();
  });
});

$('#exportPlan').addEventListener('click', () => openExport('plan'));
$('#openRestart').addEventListener('click', openRestart);


/* ---------- library events ---------- */
$('#exSearch').addEventListener('input', renderLibrary);
$('#exCat').addEventListener('change', renderLibrary);
$('#exList').addEventListener('click', (e) => {
  if (e.target.id === 'clearFilters') { $('#exSearch').value = ''; $('#exCat').value = ''; renderLibrary(); return; }
  const c = e.target.closest('[data-ex]'); if (c) showExercise(c.dataset.ex);
});
$('#newEx').addEventListener('click', () => exerciseForm(null, 'new'));

/* ---------- getting started and fresh starts: form handling ---------- */
modal.addEventListener('submit', (ev) => {
  const f = ev.target;
  if (f.id === 'startForm') {
    ev.preventDefault();
    const v = readStart(f, $('#startError')); if (!v) return;
    Object.assign(state.settings, { start: iso(monday(new Date())), units: f.units.value, days: +f.days.value, longDay: +f.longDay.value, ...v });
    state.restarts = [];
    closeModal();
    selected = clampToday();
    renderPlan(); saveNow();
    toast('Your plan is ready. Add your races in the Races panel, and it builds toward them.');
  } else if (f.id === 'restartForm') {
    ev.preventDefault();
    const v = readStart(f, $('#restartError')); if (!v) return;
    const from = iso(monday(new Date()));
    state.restarts = (state.restarts || []).filter((r) => r.from !== from).concat([{ from, ...v }]);
    closeModal();
    renderSettings(); refresh({ week: true }); save();
    toast('From this week, your plan builds from what you’re running now.');
  }
});

/* ---------- installing the app ---------- */
// The service worker makes the app installable and shows a friendly page
// when it's opened with no connection. See sw.js.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* installing just won't be offered */ });
}
let installPrompt = null;
const isStandalone = () => (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function renderInstall() {
  const text = $('#installText'), row = $('#installRow');
  row.hidden = true;
  if (isStandalone()) { text.textContent = 'You’re using the installed app.'; return; }
  if (installPrompt) {
    text.textContent = 'Add it to your home screen or desktop to open it like an app: full screen, with its own icon. It needs an internet connection, as it does in the browser.';
    row.hidden = false;
  } else if (isIOS()) {
    text.innerHTML = 'To add it to your home screen: in Safari, tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>. It opens like an app, full screen with its own icon, and needs an internet connection as it does in the browser.';
  } else {
    text.innerHTML = 'To add it to your home screen, open your browser’s menu and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>. It opens like an app, full screen with its own icon, and needs an internet connection as it does in the browser.';
  }
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; renderInstall(); });
window.addEventListener('appinstalled', () => { installPrompt = null; renderInstall(); toast('Installed. Open it from your home screen.'); });
$('#installBtn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  try { await installPrompt.userChoice; } catch (e) { /* dismissed */ }
  installPrompt = null; renderInstall();
});
renderInstall();

/* ---------- boot ---------- */
(async function boot() {
  // Arriving from the offline page's "Try again": tidy the address.
  if (/[?&]retry=/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash);
  let user = null;
  try {
    const r = await api('/api/me');
    allowSignup = r.allowSignup;
    user = r.user;
  } catch (e) { /* fall through to sign in */ }
  setAuthMode('login');
  const isReset = /^#reset=/.test(location.hash);
  if (user && !isReset) await startApp(user);
  else if (!isReset) signedOut();
  handleLinkToken();
})();
})();
