'use strict';
// Routes: PDF exports of the plan and of a single week.
const { HttpError } = require('../lib/http');
const { buildPlanPdf, buildWeekPdf } = require('../pdf/exports');

module.exports = function register(ctx) {
  const {
    db, route, rowToExercise, listExercises,
  } = ctx;

  /* ---------- PDF exports ---------- */
  async function loadPlanFor(user) {
    const row = await db.get('SELECT data FROM plans WHERE user_id = ?', [user.id]);
    if (!row) throw new HttpError(404, 'Save your plan before exporting it');
    return JSON.parse(row.data);
  }
  function sendPdf(res, buf, filename) {
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
  }

  route('GET', /^\/api\/export\/plan\.pdf$/, async (req, res, { user, query }) => {
    const state = await loadPlanFor(user);
    const rows = await listExercises(user.id);
    const exercises = Object.fromEntries(rows.map((r) => [r.slug, rowToExercise(r)]));
    const buf = buildPlanPdf({ state, exercises, locale: query.get('locale'), from: query.get('from') || undefined });
    sendPdf(res, buf, 'training-plan.pdf');
  });

  // A week's PDF, by the date of any day in it (YYYY-MM-DD).
  route('GET', /^\/api\/export\/week\/(\d{4}-\d{2}-\d{2})\.pdf$/, async (req, res, { user, params, query }) => {
    const state = await loadPlanFor(user);
    const rows = await listExercises(user.id);
    const exercises = Object.fromEntries(rows.map((r) => [r.slug, rowToExercise(r)]));
    let buf;
    try {
      buf = buildWeekPdf({ state, exercises, weekOf: params[0], locale: query.get('locale'), includeNotes: query.get('notes') === '1' });
    } catch (err) {
      if (err instanceof RangeError) throw new HttpError(404, 'That week isn’t in your plan');
      throw err;
    }
    sendPdf(res, buf, `training-week-${params[0]}.pdf`);
  });
};
