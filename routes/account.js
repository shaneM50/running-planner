'use strict';
// Routes: Your data (download and import), deleting the account, and changing or confirming the email address.
const { HttpError, sendJson, readJson } = require('../lib/http');
const templates = require('../mail/templates');
const crypto = require('node:crypto');

module.exports = function register(ctx) {
  const {
    db, route, sessionCookie, userById, emailTaken, findToken,
    recentlySent, checkRate, checkAccount, wrongPassword, accountKey, queueMail,
    sendVerification, emailInput, passwordMatches, exerciseInput, rowToExercise, slugify,
  } = ctx;

  /* ---------- your data: download and import ---------- */
  const EXPORT_FORMAT = 'running-planner-export';

  // Everything you've put in the app, as a file you can keep or import later.
  // Never includes the password hash, sessions or email links.
  route('GET', /^\/api\/account\/export$/, async (req, res, { user }) => {
    const acct = await db.get('SELECT email, email_verified, created_at FROM users WHERE id = ?', [user.id]);
    const plan = await db.get('SELECT data, updated_at FROM plans WHERE user_id = ?', [user.id]);
    const rows = await db.all('SELECT * FROM exercises WHERE owner_id = ? ORDER BY id', [user.id]);
    const body = {
      format: EXPORT_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      account: { email: acct.email, emailVerified: !!acct.email_verified, createdAt: new Date(acct.created_at).toISOString() },
      plan: plan ? JSON.parse(plan.data) : null,
      planUpdatedAt: plan ? new Date(plan.updated_at).toISOString() : null,
      customWorkouts: rows.map((r) => {
        const { custom, ...e } = rowToExercise(r); // eslint-disable-line no-unused-vars
        return e;
      }),
    };
    const json = JSON.stringify(body, null, 2);
    const day = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="running-planner-data-${day}.json"`,
      'Cache-Control': 'no-store',
    });
    res.end(json);
  });

  // Import a downloaded file: replaces the plan and adds the custom workouts.
  // Workouts get new IDs, and the plan's days that used them are pointed at
  // the new copies. Workouts you already have (same name, type and steps)
  // aren't duplicated.
  route('POST', /^\/api\/account\/import$/, async (req, res, { user }) => {
    const file = await readJson(req, 3_000_000);
    if (!file || file.format !== EXPORT_FORMAT) throw new HttpError(400, 'That file isn’t a Running planner data download');
    if (file.version !== 1) throw new HttpError(400, 'That file was made by a newer version of the app');
    const plan = file.plan;
    if (plan !== null && plan !== undefined && (typeof plan !== 'object' || Array.isArray(plan))) throw new HttpError(400, 'The plan in that file is damaged');
    if (plan && JSON.stringify(plan).length > 600_000) throw new HttpError(413, 'The plan in that file is too large');
    const workouts = file.customWorkouts == null ? [] : file.customWorkouts;
    if (!Array.isArray(workouts)) throw new HttpError(400, 'The workouts in that file are damaged');
    const valid = workouts.map((w, i) => {
      try { return { old: typeof w.slug === 'string' ? w.slug : null, e: exerciseInput(w || {}) }; }
      catch (err) { throw new HttpError(400, `Workout ${i + 1} in that file: ${err.message}`); }
    });
    const { n } = await db.get('SELECT COUNT(*) AS n FROM exercises WHERE owner_id = ?', [user.id]);
    const existing = (await db.all('SELECT * FROM exercises WHERE owner_id = ?', [user.id])).map(rowToExercise);
    const sameAs = (a, b) => a.name === b.name && a.category === b.category && JSON.stringify(a.steps) === JSON.stringify(b.steps);
    const map = {};
    let added = 0;
    for (const { old, e } of valid) {
      const match = existing.find((x) => sameAs(x, e));
      let slug;
      if (match) slug = match.slug;
      else {
        if (n + added >= 500) throw new HttpError(400, 'You can save up to 500 custom workouts');
        slug = `u${user.id}-${slugify(e.name)}-${crypto.randomBytes(3).toString('hex')}`;
        await db.run(`INSERT INTO exercises (slug, owner_id, name, category, summary, purpose, steps, effort, tips, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [slug, user.id, e.name, e.category, e.summary, e.purpose, JSON.stringify(e.steps), e.effort, JSON.stringify(e.tips), Date.now()]);
        existing.push({ ...e, slug });
        added++;
      }
      if (old) map[old] = slug;
    }
    if (plan) {
      // Point swapped and added workouts at their new IDs.
      for (const w of Object.values(plan.weeks || {})) {
        if (!w || typeof w !== 'object') continue;
        if (w.swaps && typeof w.swaps === 'object') for (const k in w.swaps) if (map[w.swaps[k]]) w.swaps[k] = map[w.swaps[k]];
        if (w.extras && typeof w.extras === 'object') {
          for (const k in w.extras) if (Array.isArray(w.extras[k])) w.extras[k].forEach((x) => { if (x && map[x.slug]) x.slug = map[x.slug]; });
        }
      }
      await db.run(`INSERT INTO plans (user_id, data, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      [user.id, JSON.stringify(plan), Date.now()]);
    }
    sendJson(res, 200, { plan: !!plan, workoutsAdded: added, workoutsMatched: valid.length - added });
  });

  /* ---------- deleting the account ---------- */
  // Asks for the password again so a session left open on someone else's
  // device can't wipe the account. Deleting the user row removes their
  // sessions, links, plan and custom workouts too (foreign keys cascade).
  route('DELETE', /^\/api\/account$/, async (req, res, { user }) => {
    checkRate(req);
    const body = await readJson(req);
    const password = typeof body.password === 'string' ? body.password : '';
    checkAccount(accountKey(user.id));
    const row = await db.get('SELECT pass_hash, salt FROM users WHERE id = ?', [user.id]);
    if (!row || !(await passwordMatches(row, password))) { wrongPassword(accountKey(user.id)); throw new HttpError(400, 'That password isn’t right'); }
    await db.run('DELETE FROM users WHERE id = ?', [user.id]);
    queueMail({ to: user.email, ...templates.accountDeleted({ email: user.email }) });
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  });

  /* ---------- email address ---------- */
  // Changing the address: the new one must be confirmed before it replaces
  // the old one, so a typo can't lock anyone out.
  route('POST', /^\/api\/email$/, async (req, res, { user }) => {
    const body = await readJson(req);
    const email = emailInput(body.email);
    if (email.toLowerCase() === user.email.toLowerCase()) {
      await db.run('UPDATE users SET pending_email = NULL WHERE id = ?', [user.id]);
      await db.run("DELETE FROM tokens WHERE user_id = ? AND kind = 'verify' AND lower(email) != lower(?)", [user.id, user.email]);
      return sendJson(res, 200, { user: await userById(user.id) });
    }
    if (await emailTaken(email, user.id)) throw new HttpError(409, 'That email address is already used by another account');
    if (user.pendingEmail && user.pendingEmail.toLowerCase() === email.toLowerCase() && await recentlySent(user.id, 'verify')) {
      throw new HttpError(429, 'We just sent a link to that address. Check your inbox, or try again in a minute.');
    }
    await db.run('UPDATE users SET pending_email = ? WHERE id = ?', [email, user.id]);
    await sendVerification(user, email);
    sendJson(res, 200, { user: await userById(user.id) });
  });

  route('POST', /^\/api\/email\/resend$/, async (req, res, { user }) => {
    const target = user.pendingEmail || (!user.emailVerified ? user.email : null);
    if (!target) throw new HttpError(400, 'Your email address is already confirmed');
    if (await recentlySent(user.id, 'verify')) throw new HttpError(429, 'We just sent a link. Check your inbox, or try again in a minute.');
    await sendVerification(user, target);
    sendJson(res, 200, { ok: true, email: target });
  });

  route('POST', /^\/api\/email\/verify$/, async (req, res) => {
    checkRate(req);
    const body = await readJson(req);
    const row = await findToken(body.token, 'verify');
    if (!row) throw new HttpError(400, 'This confirmation link has expired or has already been used.');
    const u = await db.get('SELECT email, pending_email FROM users WHERE id = ?', [row.user_id]);
    const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
    if (same(row.email, u.email)) {
      // Confirming the address the account was created with
      await db.run('UPDATE users SET email_verified = 1 WHERE id = ?', [row.user_id]);
    } else if (same(row.email, u.pending_email)) {
      // Switching to a new address
      const taken = new HttpError(409, 'That email address is already used by another account.');
      if (await emailTaken(row.email, row.user_id)) throw taken;
      try {
        await db.run('UPDATE users SET email = ?, email_verified = 1, pending_email = NULL WHERE id = ?', [row.email, row.user_id]);
      } catch (err) {
        if (db.isUniqueViolation(err)) throw taken;
        throw err;
      }
      queueMail({ to: u.email, ...templates.emailChanged({ oldEmail: u.email, newEmail: row.email }) });
      // Reset links sent to the old address stop working.
      await db.run("DELETE FROM tokens WHERE user_id = ? AND kind = 'reset'", [row.user_id]);
    } else {
      throw new HttpError(400, 'This confirmation link is out of date. Use the link in your most recent email.');
    }
    await db.run("DELETE FROM tokens WHERE user_id = ? AND kind = 'verify'", [row.user_id]);
    sendJson(res, 200, { ok: true, email: row.email });
  }, { auth: false });
};
