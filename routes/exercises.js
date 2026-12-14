'use strict';
// Routes: The workout library: built-in workouts and your own.
const { HttpError, sendJson, readJson } = require('../lib/http');
const crypto = require('node:crypto');
const { CATEGORIES } = require('../db');

module.exports = function register(ctx) {
  const {
    db, route, exerciseInput, rowToExercise, slugify, listExercises,
  } = ctx;

  /* ---------- workout library ---------- */

  route('GET', /^\/api\/exercises$/, async (req, res, { user }) => {
    const rows = await listExercises(user.id);
    sendJson(res, 200, { exercises: rows.map(rowToExercise), categories: CATEGORIES });
  });

  route('GET', /^\/api\/exercises\/([\w-]+)$/, async (req, res, { user, params }) => {
    const row = await db.get('SELECT * FROM exercises WHERE slug = ? AND (owner_id IS NULL OR owner_id = ?)', [params[0], user.id]);
    if (!row) throw new HttpError(404, 'Workout not found');
    sendJson(res, 200, { exercise: rowToExercise(row) });
  });

  route('POST', /^\/api\/exercises$/, async (req, res, { user }) => {
    const e = exerciseInput(await readJson(req));
    const { n } = await db.get('SELECT COUNT(*) AS n FROM exercises WHERE owner_id = ?', [user.id]);
    if (n >= 500) throw new HttpError(400, 'You can save up to 500 custom workouts');
    const slug = `u${user.id}-${slugify(e.name)}-${crypto.randomBytes(3).toString('hex')}`;
    await db.run(`INSERT INTO exercises (slug, owner_id, name, category, summary, purpose, steps, effort, tips, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [slug, user.id, e.name, e.category, e.summary, e.purpose, JSON.stringify(e.steps), e.effort, JSON.stringify(e.tips), Date.now()]);
    const row = await db.get('SELECT * FROM exercises WHERE slug = ?', [slug]);
    sendJson(res, 201, { exercise: rowToExercise(row) });
  });

  route('PUT', /^\/api\/exercises\/([\w-]+)$/, async (req, res, { user, params }) => {
    const e = exerciseInput(await readJson(req));
    const info = await db.run(`UPDATE exercises SET name = ?, category = ?, summary = ?, purpose = ?, steps = ?, effort = ?, tips = ?, updated_at = ?
      WHERE slug = ? AND owner_id = ?`,
    [e.name, e.category, e.summary, e.purpose, JSON.stringify(e.steps), e.effort, JSON.stringify(e.tips), Date.now(), params[0], user.id]);
    if (!info.changes) throw new HttpError(404, 'Only your own workouts can be edited');
    const row = await db.get('SELECT * FROM exercises WHERE slug = ?', [params[0]]);
    sendJson(res, 200, { exercise: rowToExercise(row) });
  });

  route('DELETE', /^\/api\/exercises\/([\w-]+)$/, async (req, res, { user, params }) => {
    const info = await db.run('DELETE FROM exercises WHERE slug = ? AND owner_id = ?', [params[0], user.id]);
    if (!info.changes) throw new HttpError(404, 'Only your own workouts can be deleted');
    sendJson(res, 200, { ok: true });
  });
};
