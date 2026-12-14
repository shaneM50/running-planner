'use strict';
// Routes: Who is signed in, health check, signing up and in and out, and passwords.
const { HttpError, sendJson, readJson, parseCookies, sha256 } = require('../lib/http');
const templates = require('../mail/templates');

module.exports = function register(ctx) {
  const {
    db, baseUrl, allowSignup, resetMinutes, route, sessionCookie,
    userJson, publicUser, userById, emailTaken, findUser, createSession,
    issueToken, findToken, recentlySent, checkRate, checkAccount, wrongPassword,
    loginKey, accountKey, failures, queueMail, sendVerification, validatePassword,
    emailInput, setPassword, passwordMatches, hashPassword, SESSION_DAYS,
  } = ctx;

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
};
