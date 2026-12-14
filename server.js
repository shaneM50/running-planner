'use strict';
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { openDatabase, describeDatabase, CATEGORIES } = require('./db');
const { createMailer, mailerFromEnv, isEmail } = require('./mail/mailer');
const { HttpError, sendJson, parseCookies, sha256 } = require('./lib/http');
const { serveStatic } = require('./lib/static');
const templates = require('./mail/templates');

const SESSION_DAYS = 30;
const scrypt = promisify(crypto.scrypt);



async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const buf = await scrypt(password, salt, 64);
  return { hash: buf.toString('hex'), salt };
}

/* ---------- static files ---------- */

/* ---------- app ---------- */
/**
 * Build the server without starting it, so tests can run it on a
 * throwaway database and a random port. Async because it connects to the
 * database and prepares it first.
 *
 * Data goes to Postgres when `databaseUrl` is set (e.g. Neon), otherwise
 * to the SQLite file at `dbPath`.
 */
async function createApp({
  databaseUrl,           // Postgres connection string, e.g. from Neon
  dbSchema,              // optional Postgres schema (used by the tests)
  dbPath = path.join(__dirname, 'data', 'planner.db'),
  allowSignup = true,
  cookieSecure,          // true | false | undefined (auto-detect HTTPS)
  loginLimit = 20,       // sign-in attempts per IP per 15 minutes
  accountLimit = 20,     // wrong passwords per account per 15 minutes, from anywhere
  appUrl = 'http://localhost:3000', // public address used in email links
  mailer = createMailer({ transport: 'console' }),
  resetMinutes = 60,     // how long a password reset link works
  verifyHours = 24,      // how long an email confirmation link works
  emailCooldownMs = 60e3, // minimum gap between emails of one kind to one account
} = {}) {
  const db = await openDatabase({ url: databaseUrl, file: dbPath, schema: dbSchema });
  const baseUrl = String(appUrl).replace(/\/+$/, '');

  function isSecure(req) {
    if (cookieSecure === true) return true;
    if (cookieSecure === false) return false;
    return req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted;
  }

  function sessionCookie(req, token, maxAgeSec) {
    return [
      `sid=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`,
      isSecure(req) ? 'Secure' : '',
    ].filter(Boolean).join('; ');
  }

  /* ---------- users and sessions ---------- */
  const userJson = (row) => ({ id: row.id, email: row.email, emailVerified: !!row.email_verified, pendingEmail: row.pending_email || null });
  const publicUser = (u) => ({ id: u.id, email: u.email, emailVerified: u.emailVerified, pendingEmail: u.pendingEmail });
  const userById = async (id) => userJson(await db.get('SELECT id, email, email_verified, pending_email FROM users WHERE id = ?', [id]));
  const emailTaken = async (email, exceptId = 0) =>
    !!(await db.get('SELECT 1 AS x FROM users WHERE lower(email) = lower(?) AND id != ?', [email, exceptId]));
  /** Find a user by their sign-in email address (any letter case). */
  async function findUser(email) {
    const e = typeof email === 'string' ? email.trim() : '';
    return e ? db.get('SELECT * FROM users WHERE lower(email) = lower(?)', [e]) : null;
  }

  async function createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      [sha256(token), userId, Date.now() + SESSION_DAYS * 86400e3]);
    return token;
  }

  async function currentUser(req) {
    const token = parseCookies(req).sid;
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
    const row = await db.get(`
      SELECT u.id, u.email, u.email_verified, u.pending_email, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`, [sha256(token)]);
    if (!row || row.expires_at < Date.now()) return null;
    return { ...userJson(row), sessionHash: sha256(token) };
  }

  /* ---------- one-time tokens for email links ---------- */
  /** Create a token, replacing any earlier one of the same kind for this user. */
  async function issueToken(userId, kind, ttlMs, email = null) {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    await db.run('DELETE FROM tokens WHERE user_id = ? AND kind = ?', [userId, kind]);
    await db.run('INSERT INTO tokens (token_hash, user_id, kind, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      [sha256(token), userId, kind, email, now, now + ttlMs]);
    return token;
  }
  async function findToken(token, kind) {
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
    const row = await db.get('SELECT * FROM tokens WHERE token_hash = ? AND kind = ?', [sha256(token), kind]);
    return row && row.expires_at > Date.now() ? row : null;
  }
  /** True if an email of this kind went to this user very recently. */
  async function recentlySent(userId, kind) {
    const row = await db.get('SELECT MAX(created_at) AS t FROM tokens WHERE user_id = ? AND kind = ?', [userId, kind]);
    return row && row.t != null && Date.now() - row.t < emailCooldownMs;
  }

  // Tidy up expired sessions and links once an hour.
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    Promise.all([
      db.run('DELETE FROM sessions WHERE expires_at < ?', [now]),
      db.run('DELETE FROM tokens WHERE expires_at < ?', [now]),
    ]).catch((err) => console.error('Cleanup failed:', err.message));
  }, 3600e3);
  cleanupTimer.unref();

  /* ---------- simple login rate limit ---------- */
  const attempts = new Map();
  function checkRate(req) {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const now = Date.now();
    const a = attempts.get(ip);
    if (!a || a.reset < now) { attempts.set(ip, { count: 1, reset: now + 15 * 60e3 }); return; }
    if (++a.count > loginLimit) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  }
  /*
   * Wrong passwords per account: works the same on any host, whatever
   * address the attempts come from. Unknown emails are counted too, so the
   * limit doesn't reveal which accounts exist. A correct password or a
   * password reset by email clears the count, so a deliberate lock-out
   * can always be undone with "Forgot your password?".
   */
  const failures = new Map(); // key -> { count, reset }
  const tooManyWrong = () => new HttpError(429, 'Too many wrong passwords for this account. Try again in 15 minutes, or use “Forgot your password?” to reset it.');
  function checkAccount(key) {
    const f = failures.get(key);
    if (f && f.reset > Date.now() && f.count >= accountLimit) throw tooManyWrong();
  }
  function wrongPassword(key) {
    const now = Date.now();
    const f = failures.get(key);
    if (!f || f.reset < now) failures.set(key, { count: 1, reset: now + 15 * 60e3 });
    else f.count++;
  }
  const loginKey = (email) => 'login:' + String(email || '').trim().toLowerCase();
  const accountKey = (id) => 'account:' + id;

  const attemptTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
    for (const [k, v] of failures) if (v.reset < now) failures.delete(k);
  }, 600e3);
  attemptTimer.unref();

  /* ---------- outgoing email ---------- */
  // Emails go out in the background so responses take the same time
  // whether or not an email was sent (which would reveal who has an account).
  let outbox = Promise.resolve();
  function queueMail(msg) {
    outbox = outbox.then(() => mailer.send(msg)).catch((err) => {
      console.error(`Email to ${msg.to} failed: ${err.message}`);
    });
  }
  /** Email a confirmation link for `email` (the account's own address, or a new one). */
  async function sendVerification(user, email) {
    const token = await issueToken(user.id, 'verify', verifyHours * 3600e3, email);
    queueMail({ to: email, ...templates.verifyEmail({ email, link: `${baseUrl}/#verify=${token}`, hours: verifyHours }) });
  }

  /* ---------- validation ---------- */
  function validatePassword(password, field = 'Password') {
    if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, `${field} must be at least 8 characters`);
    if (password.length > 200) throw new HttpError(400, `${field} is too long`);
    return password;
  }
  function emailInput(v) {
    const email = typeof v === 'string' ? v.trim() : '';
    if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address');
    return email;
  }
  async function setPassword(userId, password) {
    const { hash, salt } = await hashPassword(password);
    await db.run('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?', [hash, salt, userId]);
  }
  async function passwordMatches(row, password) {
    const { hash } = await hashPassword(password, row.salt);
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(row.pass_hash, 'hex'));
  }
  function str(v, field, { min = 0, max = 1000 } = {}) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (s.length < min) throw new HttpError(400, `${field} is required`);
    if (s.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer`);
    return s;
  }
  function strList(v, field) {
    if (v == null) return [];
    if (!Array.isArray(v)) throw new HttpError(400, `${field} must be a list`);
    if (v.length > 20) throw new HttpError(400, `${field} can have at most 20 items`);
    return v.map((x) => str(x, field, { max: 400 })).filter(Boolean);
  }
  function exerciseInput(body) {
    const category = str(body.category, 'Category', { min: 1, max: 20 });
    if (!CATEGORIES.includes(category)) throw new HttpError(400, 'Unknown category');
    return {
      name: str(body.name, 'Name', { min: 1, max: 80 }),
      category,
      summary: str(body.summary, 'Summary', { max: 240 }),
      purpose: str(body.purpose, 'Purpose', { max: 1500 }),
      steps: strList(body.steps, 'Steps'),
      effort: str(body.effort, 'Effort', { max: 400 }),
      tips: strList(body.tips, 'Tips'),
    };
  }
  function rowToExercise(r) {
    return {
      slug: r.slug, name: r.name, category: r.category, summary: r.summary,
      purpose: r.purpose, steps: JSON.parse(r.steps), effort: r.effort,
      tips: JSON.parse(r.tips), custom: r.owner_id != null,
    };
  }
  function slugify(s) {
    return s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim()
      .replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40) || 'workout';
  }

  /* ---------- routes ---------- */
  const routes = [];
  // auth: must be signed in. withUser: look up the user even when not required.
  const route = (method, pattern, handler, { auth = true, withUser = auth } = {}) =>
    routes.push({ method, pattern, handler, auth, withUser });

  const listExercises = (userId) => db.all(`SELECT * FROM exercises WHERE owner_id IS NULL OR owner_id = ?
    ORDER BY CASE WHEN owner_id IS NULL THEN 0 ELSE 1 END, name, id`, [userId]);

  // Everything the routes share, handed to each file in routes/.
  const ctx = {
    db, baseUrl, allowSignup, resetMinutes, verifyHours, emailCooldownMs,
    route, isSecure, sessionCookie, userJson, publicUser, userById,
    emailTaken, findUser, createSession, currentUser, issueToken, findToken,
    recentlySent, checkRate, checkAccount, wrongPassword, loginKey, accountKey,
    failures, queueMail, sendVerification, validatePassword, emailInput, setPassword,
    passwordMatches, hashPassword, SESSION_DAYS, str, strList, exerciseInput,
    rowToExercise, slugify, listExercises,
  };
  for (const register of [require('./routes/auth'), require('./routes/account'), require('./routes/plan'), require('./routes/exercises'), require('./routes/exports')]) register(ctx);

  /* ---------- server ---------- */
  const server = http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    try {
      if (pathname.startsWith('/api/') || pathname === '/healthz') {
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = r.pattern.exec(pathname);
          if (!m) continue;
          const user = r.withUser ? await currentUser(req) : null;
          if (r.auth && !user) throw new HttpError(401, 'Sign in to continue');
          return await r.handler(req, res, { user, params: m.slice(1), query: searchParams });
        }
        throw new HttpError(404, 'Not found');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      serveStatic(req, res, pathname);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Something went wrong on the server' : err.message });
    }
  });

  function close() {
    clearInterval(cleanupTimer);
    clearInterval(attemptTimer);
    return new Promise((resolve) => {
      server.close(() => { outbox.then(() => db.close()).then(resolve, resolve); });
      server.closeAllConnections?.();
    });
  }

  /** Resolves once queued emails have been handed to the mailer (used by tests). */
  const mailIdle = () => outbox;

  return { server, db, close, mailIdle };
}

/* ---------- start ---------- */
async function main() {
  const port = Number(process.env.PORT) || 3000;
  const databaseUrl = process.env.DATABASE_URL || undefined;
  const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'planner.db');
  const allowSignup = process.env.ALLOW_SIGNUP !== 'false';
  const cookieSecure = process.env.COOKIE_SECURE === 'true' ? true
    : process.env.COOKIE_SECURE === 'false' ? false : undefined;
  const appUrl = process.env.APP_URL || `http://localhost:${port}`;
  let mailer;
  try { mailer = mailerFromEnv(); } catch (err) {
    console.error(`Email settings problem: ${err.message}`);
    process.exit(1);
  }
  let app;
  try {
    app = await createApp({ databaseUrl, dbSchema: process.env.DB_SCHEMA || undefined, dbPath, allowSignup, cookieSecure, appUrl, mailer });
  } catch (err) {
    // Exiting makes the hosting platform mark the deploy as failed, so the
    // previous version keeps running.
    console.error(`Couldn’t open the database: ${err.message}`);
    process.exit(1);
  }
  app.server.listen(port, () => {
    console.log(`Running planner on http://localhost:${port}`);
    console.log(`Database: ${describeDatabase(app.db)}${allowSignup ? '' : ' (sign-ups closed)'}`);
    console.log(`Email: ${mailer.describe}`);
    if (mailer.kind === 'console' && process.env.NODE_ENV === 'production') {
      console.warn('Warning: emails, including password reset links, are NOT being sent, only printed here. Set RESEND_API_KEY or BREVO_API_KEY (and MAIL_FROM) to send them.');
    }
    if (mailer.kind === 'smtp' && process.env.RENDER) {
      console.warn('Warning: Render’s free plan blocks SMTP, so emails may fail. If they do, use RESEND_API_KEY or BREVO_API_KEY instead.');
    }
    if (process.env.NODE_ENV === 'production' && app.db.kind === 'sqlite' && path.resolve(dbPath).startsWith(__dirname + path.sep)) {
      console.warn('Warning: the database is inside the app folder. Most hosts wipe this on every deploy. Set DATABASE_URL, or DB_PATH to a persistent disk.');
    }
    if (!process.env.APP_URL && process.env.NODE_ENV === 'production') {
      console.warn('Warning: set APP_URL to your site’s public address, or links in emails will point to localhost.');
    }
  });
  const shutdown = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) main();

module.exports = { createApp };
