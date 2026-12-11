'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { PdfDocument, encode, measure, wrap, truncate } = require('../pdf/writer');
const { buildPlanPdf, buildWeekPdf } = require('../pdf/exports');
const P = require('../public/plan.js');
const SEED = require('../exercises.seed');
const { pdfText, checkPdfStructure } = require('./helpers');

const EX = Object.fromEntries(SEED.map((e) => [e.slug, e]));
const TODAY = new Date(2026, 11, 7);
const NOW = new Date(2026, 11, 5, 12);

function state(over = {}) {
  const s = P.defaults(TODAY);
  s.races = [
    { id: 'm', name: 'Valencia Marathon', date: P.iso(P.addDays(TODAY, 20 * 7 + 6)), dist: 'Marathon', priority: 'A' },
    { id: 't', name: 'Carrera (San Antón)', date: P.iso(P.addDays(TODAY, 6 * 7 + 6)), dist: '10K', priority: 'B' },
  ];
  return Object.assign(s, over);
}

describe('PDF writer: text encoding', () => {
  test('keeps ASCII and Latin-1 characters', () => {
    assert.deepEqual(encode('Ab1'), [0x41, 0x62, 0x31]);
    assert.deepEqual(encode('éñü'), [0xe9, 0xf1, 0xfc]);
  });

  test('maps typographic punctuation to WinAnsi', () => {
    assert.deepEqual(encode('’“”–—…•€×'), [0x92, 0x93, 0x94, 0x96, 0x97, 0x85, 0x95, 0x80, 0xd7]);
  });

  test('simplifies or replaces characters it can’t show', () => {
    assert.deepEqual(encode('ő'), [0x6f]); // accent stripped
    assert.deepEqual(encode('→'), [0x2d, 0x3e]); // ->
    assert.deepEqual(encode('🏃'), [0x3f]); // ?
    assert.deepEqual(encode('東'), [0x3f]);
    assert.deepEqual(encode('a\nb'), [0x61, 0x20, 0x62]);
  });
});

describe('PDF writer: measuring and wrapping', () => {
  test('measures with Helvetica widths', () => {
    assert.equal(measure('A', 10), 6.67);
    assert.ok(measure('Week', 10, 'bold') > measure('Week', 10));
    assert.equal(measure('', 10), 0);
  });

  test('wrapped lines fit and keep every word', () => {
    const text = 'Builds your aerobic engine, capillaries and tendon strength with little fatigue, so you can handle the harder sessions.';
    const lines = wrap(text, 150, 10);
    assert.ok(lines.length > 1);
    for (const l of lines) assert.ok(measure(l, 10) <= 150, l);
    assert.equal(lines.join(' '), text);
  });

  test('splits words longer than a line and keeps blank lines', () => {
    const lines = wrap('x'.repeat(80), 60, 10);
    assert.ok(lines.length > 1);
    assert.ok(lines.every((l) => measure(l, 10) <= 60));
    assert.equal(lines.join(''), 'x'.repeat(80));
    assert.deepEqual(wrap('a\n\nb', 100, 10), ['a', '', 'b']);
  });

  test('truncates with an ellipsis', () => {
    const t = truncate('A very long race name indeed', 60, 10);
    assert.ok(t.endsWith('…'));
    assert.ok(measure(t, 10) <= 60);
    assert.equal(truncate('Short', 60, 10), 'Short');
  });
});

describe('PDF writer: document structure', () => {
  test('produces a valid file with correct cross-references', () => {
    const doc = new PdfDocument({ title: 'Test' });
    doc.addPage().text(10, 10, 'Hello (world) \\ back');
    doc.addPage().rect(10, 10, 50, 20, { fill: '#ff0000' });
    const buf = doc.toBuffer({ compress: false, now: NOW });
    const s = checkPdfStructure(buf);
    assert.equal(s.pages, 2);
    assert.match(buf.toString('latin1'), /\(Hello \\\(world\\\) \\\\ back\) Tj/);
    assert.equal(pdfText(buf)[0], 'Hello (world) \\ back');
  });

  test('compressed output has the same text', () => {
    const doc = new PdfDocument();
    doc.addPage().text(10, 10, 'Compressed text');
    assert.equal(pdfText(doc.toBuffer())[0], 'Compressed text');
  });

  test('rejects bad colours', () => {
    const doc = new PdfDocument();
    assert.throws(() => doc.addPage().rect(0, 0, 1, 1, { fill: 'red' }), /Bad colour/);
  });
});

describe('overall plan PDF', () => {
  const buf = buildPlanPdf({ state: state(), locale: 'en-GB', owner: 'ana', now: NOW });
  const text = pdfText(buf).join('\n');

  test('is a valid multi-page PDF', () => {
    assert.ok(checkPdfStructure(buf).pages >= 2);
  });

  test('includes the races, chart legend and 52 weeks, shown by date', () => {
    assert.match(text, /Training plan/);
    assert.match(text, /Valencia Marathon/);
    assert.match(text, /Carrera \(San Antón\)/);
    assert.match(text, /The year at a glance/);
    assert.match(text, /Week by week/);
    const table = text.slice(text.indexOf('Week by week')).split('\n');
    assert.equal(table.filter((l) => /^\d{1,2}\D.*\b20\d\d$/.test(l)).length, 52, 'one row per week, each a date range');
    assert.ok(!table.includes('1') && !table.includes('52'), 'no week numbers');
  });


  test('leaves out workout details', () => {
    for (const name of ['Tempo run', 'How to do it', 'Marathon pace 2 × 20 min', 'Easy run + strides']) {
      assert.ok(!text.includes(name), name);
    }
  });

  test('labels pages and the owner', () => {
    assert.match(text, /Page 1 of \d/);
    assert.match(text, /Training plan for ana/);
  });

  test('shows a message when there are no races', () => {
    const t = pdfText(buildPlanPdf({ state: state({ races: [] }), now: NOW })).join('\n');
    assert.match(t, /No races added yet/);
  });

  test('lists races before the plan starts too', () => {
    const s = state();
    s.races.push({ id: 'x', name: 'Last year', date: P.iso(P.addDays(TODAY, -30 * 7)), dist: '5K', priority: 'C' });
    assert.match(pdfText(buildPlanPdf({ state: s, now: NOW })).join('\n'), /Last year/);
  });


  test('covers 52 weeks from the chosen week', () => {
    const s = state({ races: [{ id: 'far', name: 'Faraway marathon', date: P.iso(P.addDays(TODAY, 90 * 7 + 6)), dist: 'Marathon', priority: 'A' }] });
    // A window from 30 weeks in covers that week and the 51 after it.
    const text = pdfText(buildPlanPdf({ state: s, now: NOW, from: P.iso(P.addDays(TODAY, 30 * 7)) })).join('\n');
    const table = text.slice(text.indexOf('Week by week')).replace(/\x96/g, '–');
    const range = (a) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).formatRange(a, P.addDays(a, 6)).replace(/[\u2009\u202f]/g, ' ');
    assert.ok(table.includes(range(P.addDays(TODAY, 30 * 7))), 'starts with the week of 5 July 2027');
    assert.ok(table.includes(range(P.addDays(TODAY, 81 * 7))), 'ends 52 weeks later');
    assert.ok(!table.includes(range(P.addDays(TODAY, 29 * 7))) && !table.includes(range(P.addDays(TODAY, 82 * 7))));
    assert.match(text, /Faraway marathon/);
  });

  test('a start beyond the plan is pulled back to its last 52 weeks', () => {
    const s = state();
    const text = pdfText(buildPlanPdf({ state: s, now: NOW, from: '2099-01-05' })).join('\n');
    assert.match(text, /52 weeks/);
  });

  test('copes with a damaged saved plan', () => {
    const b = buildPlanPdf({ state: { settings: { days: 'x' }, races: 'nope' }, now: NOW });
    assert.ok(checkPdfStructure(b).pages >= 1);
  });

  test('uses miles when the plan does', () => {
    const t = pdfText(buildPlanPdf({ state: state({ settings: { ...state().settings, units: 'mi', baseVol: 20, peakVol: 40 } }), now: NOW })).join('\n');
    assert.match(t, /\d+ mi/);
    assert.ok(!/\d+ km/.test(t));
  });
});

describe('weekly PDF', () => {
  test('lists each day and full details for each workout', () => {
    const s = state();
    const buf = buildWeekPdf({ state: s, exercises: EX, weekIndex: 17, locale: 'en-GB', now: NOW });
    checkPdfStructure(buf);
    const text = pdfText(buf).join('\n');
    assert.match(text, /Training week/);
    assert.match(text, /Week of 5 April 2027/);
    assert.match(text, /Day by day/);
    for (const d of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) assert.ok(text.includes(d), d);
    assert.match(text, /Workout details/);
    for (const slug of ['long-run-mp', 'mp-2x20']) {
      const e = EX[slug];
      assert.ok(text.includes(e.name), e.name);
      assert.ok(text.includes(e.steps[0].slice(0, 25)), `first step of ${slug}`);
    }
    assert.match(text, /How to do it/);
    assert.match(text, /Effort/);
    assert.ok(!text.includes('Rest day\nNo running'), 'rest days have no details block');
  });

  test('the day distances add up to the planned total', () => {
    const s = state();
    const buf = buildWeekPdf({ state: s, exercises: EX, weekIndex: 10, now: NOW });
    const plan = P.genPlan(s);
    const days = P.sessions(plan[10], { state: s, plan, exercises: EX });
    const total = Math.round(days.reduce((a, d) => a + d.dist, 0) * 10) / 10;
    assert.ok(pdfText(buf).join('\n').includes(`${total} km`));
  });

  test('race week shows the race', () => {
    const text = pdfText(buildWeekPdf({ state: state(), exercises: EX, weekIndex: 20, now: NOW })).join('\n');
    assert.match(text, /Race: Valencia Marathon/);
    assert.match(text, /42\.2 km/);
  });

  test('notes are only included when asked for', () => {
    const s = state({ weeks: { 5: { notes: 'Left hamstring tight after Thursday' } } });
    const without = pdfText(buildWeekPdf({ state: s, exercises: EX, weekIndex: 5, now: NOW })).join('\n');
    const withNotes = pdfText(buildWeekPdf({ state: s, exercises: EX, weekIndex: 5, includeNotes: true, now: NOW })).join('\n');
    assert.ok(!without.includes('hamstring'));
    assert.match(withNotes, /Left hamstring tight after Thursday/);
  });

  test('shows swaps and logged mileage', () => {
    const s = state({ weeks: { 2: { swaps: { 1: 'fartlek' }, actual: 31.5 } } });
    const text = pdfText(buildWeekPdf({ state: s, exercises: EX, weekIndex: 2, now: NOW })).join('\n');
    assert.match(text, /Fartlek \(changed from plan\)/);
    assert.match(text, /Logged: 31\.5 km/);
  });

  test('uses the reader’s language for dates', () => {
    const text = pdfText(buildWeekPdf({ state: state(), exercises: EX, weekIndex: 0, locale: 'es-ES', now: NOW })).join('\n');
    assert.match(text, /Lunes/);
    assert.match(text, /dic/);
  });

  test('falls back to English for unknown or malformed locales', () => {
    for (const locale of ['zz-ZZ', 'not a locale!!', '', null]) {
      const text = pdfText(buildWeekPdf({ state: state(), exercises: EX, weekIndex: 0, locale, now: NOW })).join('\n');
      assert.match(text, /Monday/, String(locale));
    }
  });

  test('rejects weeks outside the plan', () => {
    assert.throws(() => buildWeekPdf({ state: state(), exercises: EX, weekIndex: 600 }), RangeError);
    assert.throws(() => buildWeekPdf({ state: state(), exercises: EX, weekOf: '2045-01-02' }), RangeError);
    assert.throws(() => buildWeekPdf({ state: state(), exercises: EX, weekIndex: -1 }), RangeError);
  });

  test('long content flows onto more pages with headers on each', () => {
    const s = state({ weeks: { 5: { notes: 'A long note. '.repeat(400) } } });
    const buf = buildWeekPdf({ state: s, exercises: EX, weekIndex: 5, includeNotes: true, now: NOW });
    const pages = pdfText(buf);
    assert.ok(pages.length >= 3);
    pages.forEach((p, i) => assert.match(p, new RegExp(`Page ${i + 1} of ${pages.length}`)));
  });
});

describe('PDFs with edited weeks', () => {
  test('the week PDF shows changed distances, phase and the new total', () => {
    const s = state({ weeks: { 8: { phase: 'recovery', dist: { 6: 9 } } } });
    const text = pdfText(buildWeekPdf({ state: s, exercises: EX, weekIndex: 8, now: NOW })).join('\n');
    assert.match(text, /Recovery/);
    assert.match(text, /\b9 km\b/);
    const plan = P.genPlan(s, { exercises: EX });
    assert.ok(text.includes(`Planned: ${plan[8].total} km`));
  });

  test('the overall plan uses the edited weekly totals', () => {
    const s = state({ weeks: { 3: { dist: { 6: 30 } } } });
    const plan = P.genPlan(s, { exercises: EX });
    const text = pdfText(buildPlanPdf({ state: s, exercises: EX, now: NOW })).join('\n');
    assert.ok(text.includes(`${plan[3].total} km`));
  });
});

describe('strength in the weekly PDF', () => {
  test('shows the strength session on its day and explains it', () => {
    const s = state();
    const text = pdfText(buildWeekPdf({ state: s, exercises: EX, weekIndex: 2, now: NOW })).join('\n');
    assert.match(text, /\+ Strength for runners/);
    const s2 = state({ weeks: { 2: { extras: { 3: [{ slug: 'easy-run', dist: 6 }] } } } });
    const t2 = pdfText(buildWeekPdf({ state: s2, exercises: EX, weekIndex: 2, now: NOW })).join('\n');
    assert.match(t2, /\+ Easy run \(6 km\)/);
    assert.match(text, /3 rounds of: 10 squats/);
  });

  test('not in a race week', () => {
    const text = pdfText(buildWeekPdf({ state: state(), exercises: EX, weekIndex: 20, now: NOW })).join('\n');
    assert.ok(!text.includes('Strength for runners'));
  });
});

