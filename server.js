'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { openDatabase, describeDatabase, CATEGORIES } = require('./db');
const { buildPlanPdf, buildWeekPdf } = require('./pdf/exports');
const { createMailer, mailerFromEnv, isEmail } = require('./mail/mailer');
const templates = require('./mail/templates');

const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_DAYS = 30;
const scrypt = promisify(crypto.scrypt);

/* ---------- helpers ---------- */
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function readJson(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    // Requiring JSON blocks cross-site form posts (a basic CSRF defence
    // alongside SameSite cookies).
    if (!type.startsWith('application/json')) return reject(new HttpError(415, 'Send JSON'));
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (tooBig) {
        // Keep draining so the client gets a clean 413, but cut off
        // anything absurdly large.
        if (size > limit * 10) req.destroy();
        return;
      }
      if (size > limit) { tooBig = true; chunks.length = 0; reject(new HttpError(413, 'Request too large')); }
      else chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return;
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const buf = await scrypt(password, salt, 64);
  return { hash: buf.toString('hex'), salt };
}

/* ---------- static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

/**
 * The app's version: a fingerprint of everything in public/. The service
 * worker is served with it, so each deploy picks up a fresh offline page.
 */
function appVersion() {
  const hash = crypto.createHash('sha256');
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else { hash.update(path.relative(PUBLIC_DIR, full)); hash.update(fs.readFileSync(full)); }
    }
  };
  walk(PUBLIC_DIR);
  return hash.digest('hex').slice(0, 12);
}
const APP_VERSION = appVersion();

function serveServiceWorker(req, res) {
  fs.readFile(path.join(PUBLIC_DIR, 'sw.js'), 'utf8', (err, text) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache', // always check for a new version
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : text.replace('__VERSION__', APP_VERSION));
  });
}

function serveStatic(req, res, pathname) {
  if (pathname === '/sw.js') return serveServiceWorker(req, res);
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': file.endsWith('.html') || file.endsWith('.webmanifest') ? 'no-cache' : 'public, max-age=300',
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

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

  route('GET', /^\/api\/me$/, async (req, res, { user }) => {
    sendJson(res, 200, { user: user && publicUser(user), allowSignup });
  }, { auth: false, withUser: true });

  // Doesn't touch the database, so hosting platforms' frequent health checks
  // don't keep a sleeping database (like Neon's free tier) awake.
  route('GET', /^\/healthz$/, async (req, res) => {
    sendJson(res, 200, { ok: true });
  }, { auth: false });

  /* ---------- accounts ---------- */
  route('POST', /^\/api\/register$/, async (req, res) => {
    if (!allowSignup) throw new HttpError(403, 'Sign-ups are closed on this site');
    checkRate(req);
    const body = await readJson(req);
    const email = emailInput(body.email);
    const password = validatePassword(body.password);
    const taken = new HttpError(409, 'There’s already an account with that email. Sign in, or reset your password if you’ve forgotten it.');
    if (await emailTaken(email)) throw taken;
    const { hash, salt } = await hashPassword(password);
    let row;
    try {
      row = await db.get('INSERT INTO users (email, email_verified, pass_hash, salt, created_at) VALUES (?, 0, ?, ?, ?) RETURNING id',
        [email, hash, salt, Date.now()]);
    } catch (err) {
      if (db.isUniqueViolation(err)) throw taken; // someone signed up with it a moment ago
      throw err;
    }
    const user = await userById(row.id);
    await sendVerification(user, email);
    const token = await createSession(user.id);
    sendJson(res, 201, { user }, { 'Set-Cookie': sessionCookie(req, token, SESSION_DAYS * 86400) });
  }, { auth: false });

  route('POST', /^\/api\/login$/, async (req, res) => {
    checkRate(req);
    const body = await readJson(req);
    const password = typeof body.password === 'string' ? body.password : '';
    const key = loginKey(body.email);
    checkAccount(key);
    const row = await findUser(body.email);
    // Hash even when the account doesn't exist so timing doesn't reveal who has one.
    const ok = await passwordMatches(row || { salt: 'x'.repeat(32), pass_hash: '0'.repeat(128) }, password) && !!row;
    if (!ok) { wrongPassword(key); throw new HttpError(401, 'Wrong email or password'); }
    failures.delete(key);
    const token = await createSession(row.id);
    sendJson(res, 200, { user: userJson(row) }, { 'Set-Cookie': sessionCookie(req, token, SESSION_DAYS * 86400) });
  }, { auth: false });

  route('POST', /^\/api\/logout$/, async (req, res) => {
    const token = parseCookies(req).sid;
    if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }, { auth: false });

  /* ---------- password recovery ---------- */
  route('POST', /^\/api\/password\/forgot$/, async (req, res) => {
    checkRate(req);
    const body = await readJson(req);
    const user = await findUser(body.email);
    // The link goes to the account's sign-in address. The response is the
    // same either way, so the form can't be used to look up accounts.
    if (user && !(await recentlySent(user.id, 'reset'))) {
      const token = await issueToken(user.id, 'reset', resetMinutes * 60e3, user.email);
      queueMail({ to: user.email, ...templates.passwordReset({ email: user.email, link: `${baseUrl}/#reset=${token}`, minutes: resetMinutes }) });
    }
    sendJson(res, 200, { ok: true });
  }, { auth: false });

  route('POST', /^\/api\/password\/reset\/check$/, async (req, res) => {
    checkRate(req);
    const body = await readJson(req);
    sendJson(res, 200, { valid: !!(await findToken(body.token, 'reset')) });
  }, { auth: false });

  route('POST', /^\/api\/password\/reset$/, async (req, res) => {
    checkRate(req);
    const body = await readJson(req);
    const password = validatePassword(body.password); // check first so a weak password doesn't use up the link
    const row = await findToken(body.token, 'reset');
    if (!row) throw new HttpError(400, 'This reset link has expired or has already been used. Ask for a new one.');
    // Use the link up first, so it can't be used twice even if two requests race.
    const used = await db.run('DELETE FROM tokens WHERE token_hash = ?', [row.token_hash]);
    if (!used.changes) throw new HttpError(400, 'This reset link has expired or has already been used. Ask for a new one.');
    await setPassword(row.user_id, password);
    // Clicking the link proves they can read that inbox, so the address counts as confirmed.
    await db.run('UPDATE users SET email_verified = 1 WHERE id = ? AND lower(email) = lower(?)', [row.user_id, row.email]);
    // Sign out everywhere and make every outstanding reset link useless.
    await db.run("DELETE FROM tokens WHERE user_id = ? AND kind = 'reset'", [row.user_id]);
    await db.run('DELETE FROM sessions WHERE user_id = ?', [row.user_id]);
    const user = await userById(row.user_id);
    failures.delete(loginKey(user.email)); failures.delete(accountKey(user.id)); // proved they own the inbox
    queueMail({ to: user.email, ...templates.passwordChanged({ email: user.email }) });
    const token = await createSession(user.id);
    sendJson(res, 200, { user }, { 'Set-Cookie': sessionCookie(req, token, SESSION_DAYS * 86400) });
  }, { auth: false });

  route('POST', /^\/api\/password\/change$/, async (req, res, { user }) => {
    checkRate(req);
    const body = await readJson(req);
    const current = typeof body.current === 'string' ? body.current : '';
    const password = validatePassword(body.password, 'New password');
    checkAccount(accountKey(user.id));
    const row = await db.get('SELECT pass_hash, salt FROM users WHERE id = ?', [user.id]);
    if (!(await passwordMatches(row, current))) { wrongPassword(accountKey(user.id)); throw new HttpError(400, 'Your current password is wrong'); }
    failures.delete(accountKey(user.id));
    await setPassword(user.id, password);
    // Keep this device signed in; sign out all the others.
    await db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', [user.id, user.sessionHash]);
    await db.run("DELETE FROM tokens WHERE user_id = ? AND kind = 'reset'", [user.id]);
    queueMail({ to: user.email, ...templates.passwordChanged({ email: user.email }) });
    sendJson(res, 200, { ok: true });
  });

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

  /* ---------- workout library ---------- */
  const listExercises = (userId) => db.all(`SELECT * FROM exercises WHERE owner_id IS NULL OR owner_id = ?
    ORDER BY CASE WHEN owner_id IS NULL THEN 0 ELSE 1 END, name, id`, [userId]);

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
