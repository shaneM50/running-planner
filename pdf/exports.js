'use strict';
/*
 * Builds the two shareable PDFs from a saved plan:
 *   - the overall plan: races, a chart of the year and a week-by-week table,
 *     without workout details
 *   - a single week: day-by-day sessions plus full instructions for each workout
 * Uses the same plan logic as the browser (public/plan.js), so the PDF always
 * matches what the person sees in the app.
 */
const P = require('../public/plan.js');
const { PdfDocument, wrap, measure, truncate } = require('./writer');

const C = {
  ink: '#17212E', muted: '#5B6878', line: '#D6DCE3', soft: '#F1F4F7', white: '#FFFFFF',
  base: '#5E9672', build: '#3A6DB3', peak: '#D9971C', taper: '#8466BC', race: '#CF3346', recovery: '#9DA9B6',
};
const PHASE_ORDER = ['base', 'build', 'peak', 'taper', 'race', 'recovery'];
const CAT_NAMES = P.CAT_NAMES;

function lighten(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0');
  return '#' + mix((n >> 16) & 255) + mix((n >> 8) & 255) + mix(n & 255);
}

/** Date formatters for a locale, falling back to British English. */
function dates(locale) {
  let loc = 'en-GB';
  try { if (locale && Intl.DateTimeFormat.supportedLocalesOf([locale]).length) loc = locale; } catch { /* invalid tag */ }
  return {
    locale: loc,
    fmt: (d, o) => d.toLocaleDateString(loc, o || { day: 'numeric', month: 'short' }),
    weekday: (d) => { const s = d.toLocaleDateString(loc, { weekday: 'long' }); return s.charAt(0).toLocaleUpperCase(loc) + s.slice(1); },
    range: (a, b, o) => new Intl.DateTimeFormat(loc, o || { day: 'numeric', month: 'short', year: 'numeric' }).formatRange(a, b),
  };
}

/* ---------- layout helper ---------- */
class Layout {
  constructor(doc, { margin = 44, footer = '' } = {}) {
    this.doc = doc; this.margin = margin; this.footer = footer;
    this.width = doc.width - margin * 2;
    this.bottom = doc.height - margin - 18;
    this.onNewPage = null;
    this.newPage();
  }
  newPage() {
    this.page = this.doc.addPage();
    this.y = this.margin;
    if (this.onNewPage) this.onNewPage(this);
  }
  /** Start a new page unless h points still fit. */
  ensure(h) { if (this.y + h > this.bottom) this.newPage(); }
  gap(h) { this.y += h; }

  text(str, { size = 10, weight = 'regular', color = C.ink, indent = 0, lineGap = 1.35, width } = {}) {
    const w = (width ?? this.width) - indent;
    for (const line of wrap(str, w, size, weight)) {
      this.ensure(size * lineGap);
      this.page.text(this.margin + indent, this.y, line, { size, weight, color });
      this.y += size * lineGap;
    }
  }

  heading(str, size = 14) {
    this.ensure(size * 1.4 + 40); // keep headings with what follows
    this.page.text(this.margin, this.y, str, { size, weight: 'bold', color: C.ink });
    this.y += size * 1.5;
  }

  /** A numbered or bulleted list with hanging indents. */
  list(items, { numbered = false, size = 9.5 } = {}) {
    items.forEach((item, i) => {
      const marker = numbered ? `${i + 1}.` : '•';
      const lines = wrap(item, this.width - 16, size);
      lines.forEach((line, k) => {
        this.ensure(size * 1.4);
        if (k === 0) this.page.text(this.margin, this.y, marker, { size, color: C.muted });
        this.page.text(this.margin + 16, this.y, line, { size });
        this.y += size * 1.4;
      });
      this.y += 1.5;
    });
  }

  /**
   * A table that repeats its header on each new page.
   * columns: [{ title, width (fraction), align, cell(row) -> { text, weight, color, swatch } }]
   */
  table(columns, rows, { size = 8.5, rowH = 15, zebra = true } = {}) {
    const total = columns.reduce((s, c) => s + c.width, 0);
    const cols = columns.map((c) => ({ ...c, w: (c.width / total) * this.width }));
    const pad = 5;
    const header = () => {
      let x = this.margin;
      this.page.rect(this.margin, this.y, this.width, rowH + 2, { fill: C.soft });
      for (const c of cols) {
        this.page.text(x + pad, this.y + (rowH + 2 - size) / 2, c.title, { size, weight: 'bold', color: C.muted, align: c.align || 'left', width: c.w - pad * 2 });
        x += c.w;
      }
      this.y += rowH + 2;
    };
    this.ensure(rowH * 3);
    header();
    rows.forEach((row, ri) => {
      if (this.y + rowH > this.bottom) { this.newPage(); header(); }
      if (zebra && ri % 2 === 1) this.page.rect(this.margin, this.y, this.width, rowH, { fill: '#FAFBFC' });
      let x = this.margin;
      for (const c of cols) {
        const cell = c.cell(row) || {};
        let tx = x + pad, tw = c.w - pad * 2;
        if (cell.swatch) {
          this.page.rect(tx, this.y + (rowH - 7) / 2, 7, 7, { fill: cell.swatch });
          tx += 11; tw -= 11;
        }
        const str = truncate(cell.text ?? '', tw, size, cell.weight || 'regular');
        this.page.text(tx, this.y + (rowH - size) / 2, str, { size, weight: cell.weight || 'regular', color: cell.color || C.ink, align: c.align || 'left', width: tw });
        x += c.w;
      }
      this.page.line(this.margin, this.y + rowH, this.margin + this.width, this.y + rowH, { color: '#E6EAEE', width: 0.4 });
      this.y += rowH;
    });
  }

  /** Write "Page n of N" and the footer text on every page. */
  finish(generatedLabel) {
    const n = this.doc.pages.length;
    this.doc.pages.forEach((page, i) => {
      const y = this.doc.height - this.margin + 2;
      page.line(this.margin, y - 6, this.margin + this.width, y - 6, { color: C.line, width: 0.4 });
      page.text(this.margin, y, [this.footer, generatedLabel].filter(Boolean).join('   '), { size: 7.5, color: C.muted });
      page.text(this.margin, y, `Page ${i + 1} of ${n}`, { size: 7.5, color: C.muted, align: 'right', width: this.width });
    });
  }
}

function legend(L, items) {
  const size = 8;
  let x = L.margin;
  L.ensure(14);
  for (const { label, color } of items) {
    const w = 11 + measure(label, size) + 14;
    if (x + w > L.margin + L.width) { x = L.margin; L.y += 13; L.ensure(14); }
    L.page.rect(x, L.y + 1, 8, 8, { fill: color });
    L.page.text(x + 11, L.y + 1, label, { size, color: C.muted });
    x += w;
  }
  L.y += 16;
}

function niceStep(m) { const raw = m / 4, p = Math.pow(10, Math.floor(Math.log10(raw))); const n = raw / p; return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p; }

/** Bar chart of the year's weekly volume, coloured by phase. */
function chart(L, plan, units, D) {
  const H = 150, axisW = 26, top = 16, bottomPad = 16;
  L.ensure(H + 10);
  const pg = L.page, x0 = L.margin + axisW, y0 = L.y, w = L.width - axisW;
  const baseY = y0 + H - bottomPad, plotH = H - bottomPad - top;
  const maxV = Math.max(10, ...plan.map((wk) => wk.total)) * 1.1;
  const yOf = (v) => baseY - (v / maxV) * plotH;
  const step = niceStep(maxV);
  for (let v = step; v < maxV; v += step) {
    pg.line(x0, yOf(v), x0 + w, yOf(v), { color: '#E3E7EC', width: 0.4 });
    pg.text(L.margin, yOf(v) - 3.5, String(v), { size: 7, color: C.muted, align: 'right', width: axisW - 5 });
  }
  pg.text(L.margin, y0 - 2, `${units}/week`, { size: 7, color: C.muted });
  pg.line(x0, baseY, x0 + w, baseY, { color: C.line, width: 0.6 });
  const slot = w / plan.length, bw = slot * 0.68;
  let lastM = -1, lastX = -99;
  for (const wk of plan) {
    const x = x0 + (wk.i - plan[0].i) * slot + (slot - bw) / 2;
    const h = Math.max(0.5, baseY - yOf(wk.total));
    pg.rect(x, baseY - h, bw, h, { fill: wk.cutback ? lighten(C[wk.phase], 0.45) : C[wk.phase] });
    if (wk.races.length) pg.circle(x + bw / 2, baseY - h - 5, 2.4, { fill: C.race });
    const m = wk.start.getMonth();
    if (m !== lastM) {
      if (x - lastX > 24) { pg.text(x, baseY + 4, D.fmt(wk.start, wk.start.getMonth() === 0 || wk.i === plan[0].i ? { month: 'short', year: 'numeric' } : { month: 'short' }), { size: 7, color: C.muted }); lastX = x; }
      lastM = m;
    }
  }
  L.y = y0 + H + 6;
}

const phaseLabel = (wk) => P.PH[wk.phase].name + (wk.cutback ? ' (easier)' : '');
const fmtVol = (v, units) => `${Number.isInteger(v) ? v : v.toFixed(1)} ${units}`;

/* ---------- overall plan ---------- */
/**
 * The overall plan for 52 weeks: from the week of `from` (a YYYY-MM-DD date,
 * usually the first week on screen in the app), or by default from 8 weeks
 * before today.
 */
function buildPlanPdf({ state, exercises, locale, owner = '', now = new Date(), from }) {
  state = P.normalize(state);
  const D = dates(locale);
  const all = P.genPlan(state, { exercises, today: now });
  const fromDate = P.parse(from);
  let startIdx = fromDate ? Math.round((P.monday(fromDate) - all[0].start) / P.DAY / 7) : P.defaultWindowStart(all, now);
  startIdx = Math.max(0, Math.min(startIdx, all.length - P.N));
  const plan = all.slice(startIdx, startIdx + P.N);
  plan.raceTargets = all.raceTargets;
  const units = state.settings.units;
  const doc = new PdfDocument({ title: 'Training plan', author: owner });
  const L = new Layout(doc, { footer: 'Training plan' + (owner ? ` for ${owner}` : '') });

  const first = plan[0].start, last = P.addDays(plan[plan.length - 1].start, 6);
  const total = Math.round(plan.reduce((s, w) => s + w.total, 0));
  const peak = plan.reduce((a, w) => (w.total > a.total ? w : a), plan[0]);

  L.page.text(L.margin, L.y, 'Training plan', { size: 26, weight: 'bold' });
  L.y += 34;
  L.text(D.range(first, last, { day: 'numeric', month: 'long', year: 'numeric' }), { size: 12, color: C.muted });
  L.gap(4);
  L.text(`${plan.length} weeks, ${total.toLocaleString(D.locale)} ${units} in total. Biggest week: ${fmtVol(peak.total, units)}, the week of ${D.fmt(peak.start, { day: 'numeric', month: 'long' })}. ` +
    `${state.settings.days} run days a week, starting from ${fmtVol(state.settings.baseVol, units)} a week, with a strength session every week.`, { size: 10 });
  L.gap(14);

  // Races
  const start = all[0].start, end = P.addDays(all[all.length - 1].start, 7);
  const races = state.races.map((r) => ({ ...r, d: P.parse(r.date) })).filter((r) => r.d)
    .sort((a, b) => a.d - b.d);
  L.heading('Races');
  if (!races.length) {
    L.text('No races added yet.', { size: 9.5, color: C.muted });
  } else {
    L.table([
      { title: 'Race', width: 3, cell: (r) => ({ text: r.name || r.dist, weight: 'bold' }) },
      { title: 'Date', width: 2.3, cell: (r) => ({ text: D.fmt(r.d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) }) },
      { title: 'Distance', width: 1.6, cell: (r) => ({ text: r.dist }) },
      { title: 'Priority', width: 1.1, cell: (r) => ({ text: r.priority, color: r.priority === 'A' ? C.race : C.ink, weight: r.priority === 'A' ? 'bold' : 'regular' }) },
      { title: 'Builds to', width: 2.6, align: 'right', cell: (r) => {
        const t = plan.raceTargets && plan.raceTargets[r.id];
        if (!t) return { text: '' };
        if (t.holding) return { text: `holds at ${fmtVol(state.settings.baseVol, units)}` };
        if (t.reachedVol == null) return { text: 'too soon', color: C.race };
        return { text: `${fmtVol(t.reachedVol, units)}, long run ${fmtVol(t.reachedLR, units)}`, color: t.short ? C.race : C.ink };
      } },
    ], races, { size: 9, rowH: 17 });
  }
  L.gap(18);

  // Chart
  L.heading('The year at a glance');
  chart(L, plan, units, D);
  legend(L, [...PHASE_ORDER.map((p) => ({ label: P.PH[p].name, color: C[p] })), { label: 'Easier week', color: lighten(C.base, 0.45) }, { label: 'Race', color: C.race }]);
  L.gap(8);

  // Phases explained
  L.heading('Phases', 12);
  for (const p of PHASE_ORDER.filter((ph) => plan.some((w) => w.phase === ph))) {
    L.ensure(14);
    L.page.rect(L.margin, L.y + 2, 7, 7, { fill: C[p] });
    const label = P.PH[p].name + ': ';
    L.page.text(L.margin + 12, L.y, label, { size: 9, weight: 'bold' });
    L.text(P.PH[p].desc, { size: 9, indent: 12 + measure(label, 9, 'bold'), color: C.muted, lineGap: 1.4 });
    L.gap(2);
  }
  L.gap(14);

  // Week by week
  L.heading('Week by week');
  L.table([
    { title: 'Week', width: 3.2, cell: (w) => ({ text: D.range(w.start, P.addDays(w.start, 6), { day: 'numeric', month: 'short', year: 'numeric' }), weight: 'bold' }) },
    { title: 'Phase', width: 2.1, cell: (w) => ({ text: phaseLabel(w), swatch: w.cutback ? lighten(C[w.phase], 0.45) : C[w.phase] }) },
    { title: 'Planned', width: 1.2, align: 'right', cell: (w) => ({ text: fmtVol(w.total, units), weight: w.phase === 'peak' ? 'bold' : 'regular' }) },
    { title: 'Race', width: 3, cell: (w) => ({ text: w.races.map((r) => `${r.name || r.dist} (${r.priority})`).join(', '), color: C.race, weight: 'bold' }) },
  ], plan, { size: 8.5, rowH: 14.5 });

  L.finish(`Generated ${D.fmt(now, { day: 'numeric', month: 'long', year: 'numeric' })}`);
  return doc.toBuffer({ now });
}

/* ---------- single week ---------- */
/** One week, chosen by `weekOf` (any date in it, YYYY-MM-DD), or by `weekIndex`. */
function buildWeekPdf({ state, exercises, weekIndex, weekOf, locale, includeNotes = false, owner = '', now = new Date() }) {
  state = P.normalize(state);
  const D = dates(locale);
  const plan = P.genPlan(state, { exercises, today: now });
  const want = weekOf && P.parse(weekOf) ? P.iso(P.monday(P.parse(weekOf))) : null;
  const wk = want ? plan.find((w) => P.weekKey(w) === want) : plan[weekIndex];
  if (!wk) throw new RangeError('No such week');
  const units = state.settings.units;
  const days = P.sessions(wk, { state, plan, exercises });
  const data = P.weekData(state, wk);
  const end = P.addDays(wk.start, 6);
  const weekName = `Week of ${D.fmt(wk.start, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const doc = new PdfDocument({ title: `Training: ${weekName.toLowerCase()}`, author: owner });
  const L = new Layout(doc, { footer: weekName + (owner ? `, ${owner}` : '') });
  const exName = (slug) => (exercises[slug] && exercises[slug].name) || 'Workout';

  // Title
  L.page.text(L.margin, L.y, 'Training week', { size: 26, weight: 'bold' });
  L.page.text(L.margin, L.y + 8, D.range(wk.start, end, { day: 'numeric', month: 'long', year: 'numeric' }), { size: 12, color: C.muted, align: 'right', width: L.width });
  L.y += 36;

  // Phase pill and volume
  const pill = phaseLabel(wk), pw = measure(pill, 9.5, 'bold') + 16;
  L.page.rect(L.margin, L.y, pw, 17, { fill: wk.cutback ? lighten(C[wk.phase], 0.2) : C[wk.phase] });
  L.page.text(L.margin + 8, L.y + 4, pill, { size: 9.5, weight: 'bold', color: C.white });
  let stats = `Planned: ${fmtVol(wk.total, units)}`;
  if (data.actual != null && data.actual !== '') stats += `     Logged: ${fmtVol(+data.actual, units)}`;
  L.page.text(L.margin + pw + 12, L.y + 3.5, stats, { size: 10.5, weight: 'bold' });
  L.y += 26;

  if (wk.races.length) {
    L.text(wk.races.map((r) => `Race: ${r.name || r.dist}, ${r.dist} (${r.priority} race), ${D.fmt(r.d, { weekday: 'long', day: 'numeric', month: 'long' })}`).join('\n'), { size: 10.5, weight: 'bold', color: C.race });
    L.gap(2);
  }
  L.text(P.describeWeek(wk) + (wk.cutback ? ' Volume drops this week so the hard weeks around it pay off.' : ''), { size: 10, color: C.muted, lineGap: 1.45 });
  L.gap(14);

  // Day by day
  L.heading('Day by day');
  const rows = days.map((d, k) => ({ ...d, k }));
  L.table([
    { title: 'Day', width: 1.1, cell: (d) => ({ text: D.weekday(P.addDays(wk.start, d.k)), weight: 'bold' }) },
    { title: 'Date', width: 1.1, cell: (d) => ({ text: D.fmt(P.addDays(wk.start, d.k)) }) },
    {
      title: 'Session', width: 5,
      cell: (d) => {
        const cat = exercises[d.slug] ? exercises[d.slug].category : 'easy';
        if (d.slug === 'race-day') return { text: 'Race: ' + d.note, weight: 'bold', color: C.race };
        const extras = (d.extras || []).map((e) => exName(e.slug) + (e.isRun && e.dist ? ` (${fmtVol(e.dist, units)})` : ''));
        return { text: [exName(d.slug) + (d.swapped ? ' (changed from plan)' : '')].concat(extras).join(' + '), weight: cat === 'workout' || cat === 'long' ? 'bold' : 'regular', color: cat === 'rest' ? C.muted : C.ink };
      },
    },
    { title: 'Distance', width: 1.2, align: 'right', cell: (d) => { const t = P.dayDistance(d); return { text: t ? fmtVol(Math.round(t * 10) / 10, units) : '' }; } },
  ], rows, { size: 9.5, rowH: 20, zebra: false });
  const sum = days.reduce((s, d) => s + P.dayDistance(d), 0);
  L.ensure(20);
  L.page.text(L.margin, L.y + 5, 'Total', { size: 9.5, weight: 'bold' });
  L.page.text(L.margin, L.y + 5, fmtVol(Math.round(sum * 10) / 10, units), { size: 9.5, weight: 'bold', align: 'right', width: L.width - 5 });
  L.y += 26;

  // Workout details, each distinct workout once, in the order they appear
  const seen = new Set();
  const slugsInOrder = days.flatMap((d) => [d.slug, ...(d.extras || []).map((e) => e.slug)]);
  const details = slugsInOrder.filter((slug) => slug !== 'rest' && exercises[slug] && !seen.has(slug) && seen.add(slug)).map((slug) => ({ slug }));
  if (details.length) {
    L.gap(4);
    L.heading('Workout details', 16);
    details.forEach((d, n) => {
      const e = exercises[d.slug];
      const when = days.map((x, k) => (x.slug === d.slug || (x.extras || []).some((e) => e.slug === d.slug) ? D.weekday(P.addDays(wk.start, k)) : null)).filter(Boolean).join(', ');
      if (n) { L.ensure(60); L.page.line(L.margin, L.y, L.margin + L.width, L.y, { color: C.line, width: 0.5 }); L.gap(12); }
      L.ensure(70);
      L.page.text(L.margin, L.y, e.name, { size: 13, weight: 'bold' });
      L.page.text(L.margin, L.y + 3, when, { size: 9, color: C.muted, align: 'right', width: L.width });
      L.y += 18;
      L.text(`${CAT_NAMES[e.category] || e.category}${e.summary ? '. ' + e.summary : ''}`, { size: 9.5, color: C.muted });
      L.gap(5);
      const section = (title, body) => { L.ensure(30); L.page.text(L.margin, L.y, title, { size: 9.5, weight: 'bold' }); L.y += 13; body(); L.gap(5); };
      if (e.purpose) section('Why', () => L.text(e.purpose, { size: 9.5, lineGap: 1.4 }));
      if (e.category === 'workout') section('Fitting it into the day', () => L.text('Do the main set as written, then fill the rest of the day’s distance with easy running, split between the warm-up and cool-down. If the main set and a 10-minute warm-up already come to more than the day’s distance, run the workout as written and trim an easy run later in the week.', { size: 9.5, lineGap: 1.4 }));
      if (e.steps && e.steps.length) section('How to do it', () => L.list(e.steps, { numbered: true }));
      if (e.effort) section('Effort', () => L.text(e.effort, { size: 9.5, lineGap: 1.4 }));
      if (e.tips && e.tips.length) section('Tips', () => L.list(e.tips));
      L.gap(6);
    });
  }

  if (includeNotes && data.notes && data.notes.trim()) {
    L.gap(6);
    L.heading('Notes', 14);
    L.text(data.notes.trim(), { size: 10, lineGap: 1.45 });
  }

  L.finish(`Generated ${D.fmt(now, { day: 'numeric', month: 'long', year: 'numeric' })}`);
  return doc.toBuffer({ now });
}

module.exports = { buildPlanPdf, buildWeekPdf };
