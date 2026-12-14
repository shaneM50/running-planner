'use strict';
// Routes: Loading and saving the training plan.
const { HttpError, sendJson, readJson } = require('../lib/http');

module.exports = function register(ctx) {
  const {
    db, route,
  } = ctx;

  /* ---------- plans ---------- */
  route('GET', /^\/api\/plan$/, async (req, res, { user }) => {
    const row = await db.get('SELECT data, updated_at FROM plans WHERE user_id = ?', [user.id]);
    sendJson(res, 200, row ? { data: JSON.parse(row.data), updatedAt: Number(row.updated_at) } : { data: null, updatedAt: null });
  });

  route('PUT', /^\/api\/plan$/, async (req, res, { user }) => {
    const body = await readJson(req, 600_000);
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
      throw new HttpError(400, 'Plan data must be an object');
    }
    const now = Date.now();
    await db.run(`INSERT INTO plans (user_id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    [user.id, JSON.stringify(body.data), now]);
    sendJson(res, 200, { updatedAt: now });
  });
};
