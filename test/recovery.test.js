'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, signedIn, usingPostgres } = require('./helpers');

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

let n = 0;
const newEmail = (p = 'u') => `${p}${++n}-${Math.random().toString(36).slice(2, 6)}@example.com`;
const tokenFrom = (mail, kind) => {
  assert.ok(mail, `no email found for ${kind}`);
  const m = new RegExp(`https://planner\\.example/#${kind}=([0-9a-f]{64})`).exec(mail.text);
  assert.ok(m, `no ${kind} link in email`);
  return m[1];
};
const skipCooldown = (kind) => srv.db.run('UPDATE tokens SET created_at = 0 WHERE kind = ?', [kind]);

/** Sign up, confirm the address, and return the signed-in client. */
async function confirmedUser() {
  const email = newEmail();
  const c = client(srv.base);
  assert.equal((await c.post('/api/register', { email, password: 'first password' })).status, 201);
  const token = tokenFrom(await srv.lastMailTo(email), 'verify');
  assert.equal((await client(srv.base).post('/api/email/verify', { token })).status, 200);
  return Object.assign(c, { email });
}

describe('confirming the sign-up address', () => {
  test('signing up sends a confirmation link; clicking it confirms the address', async () => {
    const email = newEmail('ana');
    const c = client(srv.base);
    const r = await c.post('/api/register', { email, password: 'correct horse' });
    assert.equal(r.json.user.emailVerified, false);
    const mail = await srv.lastMailTo(email);
    assert.equal(mail.subject, 'Confirm your email address');
    const v = await client(srv.base).post('/api/email/verify', { token: tokenFrom(mail, 'verify') }); // works signed out, e.g. on a phone
    assert.equal(v.status, 200);
    assert.equal(v.json.email, email);
    assert.equal((await c.get('/api/me')).json.user.emailVerified, true);
  });

  test('invalid addresses are rejected, including header injection attempts', async () => {
    for (const email of ['nope', 'a@b', 'a b@example.com', 'x@example.com\r\nBcc: victim@example.com', '<a@example.com>']) {
      const r = await client(srv.base).post('/api/register', { email, password: 'correct horse' });
      assert.equal(r.status, 400, JSON.stringify(email));
    }
  });

  test('a confirmation link works once', async () => {
    const email = newEmail();
    await client(srv.base).post('/api/register', { email, password: 'correct horse' });
    const token = tokenFrom(await srv.lastMailTo(email), 'verify');
    assert.equal((await client(srv.base).post('/api/email/verify', { token })).status, 200);
    assert.equal((await client(srv.base).post('/api/email/verify', { token })).status, 400);
  });

  test('garbage and expired links are rejected', async () => {
    assert.equal((await client(srv.base).post('/api/email/verify', { token: 'abc' })).status, 400);
    assert.equal((await client(srv.base).post('/api/email/verify', { token: 'f'.repeat(64) })).status, 400);
    const email = newEmail();
    await client(srv.base).post('/api/register', { email, password: 'correct horse' });
    const token = tokenFrom(await srv.lastMailTo(email), 'verify');
    await srv.db.run("UPDATE tokens SET expires_at = 0 WHERE kind = 'verify'");
    assert.equal((await client(srv.base).post('/api/email/verify', { token })).status, 400);
  });

  test('the link can be resent, at most once a minute', async () => {
    const c = await signedIn(srv.base);
    const email = c.user.email;
    assert.equal((await c.post('/api/email/resend', {})).status, 429);
    await skipCooldown('verify');
    const r = await c.post('/api/email/resend', {});
    assert.equal(r.status, 200);
    assert.equal(r.json.email, email);
    assert.equal((await srv.mail()).filter((m) => m.to === email && m.subject === 'Confirm your email address').length, 2);
  });

  test('nothing to resend once confirmed', async () => {
    const c = await confirmedUser();
    assert.equal((await c.post('/api/email/resend', {})).status, 400);
  });
});

describe('changing the email address', () => {
  test('the new address must be confirmed before it replaces the old one', async () => {
    const c = await confirmedUser();
    const next = newEmail('next');
    const r = await c.post('/api/email', { email: next });
    assert.equal(r.json.user.email, c.email);
    assert.equal(r.json.user.pendingEmail, next);
    // Until confirmed: sign in with the old address only
    assert.equal((await client(srv.base).post('/api/login', { email: c.email, password: 'first password' })).status, 200);
    assert.equal((await client(srv.base).post('/api/login', { email: next, password: 'first password' })).status, 401);

    assert.equal((await client(srv.base).post('/api/email/verify', { token: tokenFrom(await srv.lastMailTo(next), 'verify') })).status, 200);
    const me = (await c.get('/api/me')).json.user;
    assert.equal(me.email, next);
    assert.equal(me.emailVerified, true);
    assert.equal(me.pendingEmail, null);
    assert.equal((await client(srv.base).post('/api/login', { email: next, password: 'first password' })).status, 200);
    assert.equal((await client(srv.base).post('/api/login', { email: c.email, password: 'first password' })).status, 401);
    const notice = await srv.lastMailTo(c.email);
    assert.equal(notice.subject, 'Your email address was changed');
    assert.match(notice.text, new RegExp(next.replace('.', '\\.')));
  });

  test('reset links sent to the old address stop working after the change', async () => {
    const c = await confirmedUser();
    await client(srv.base).post('/api/password/forgot', { email: c.email });
    const reset = tokenFrom(await srv.lastMailTo(c.email), 'reset');
    const next = newEmail();
    await c.post('/api/email', { email: next });
    await client(srv.base).post('/api/email/verify', { token: tokenFrom(await srv.lastMailTo(next), 'verify') });
    assert.equal((await client(srv.base).post('/api/password/reset', { token: reset, password: 'second password' })).status, 400);
  });

  test('can’t switch to an address another account uses', async () => {
    const a = await confirmedUser();
    const b = await signedIn(srv.base); // unconfirmed accounts count too
    const c = await confirmedUser();
    for (const taken of [a.email, b.user.email, a.email.toUpperCase()]) {
      const r = await c.post('/api/email', { email: taken });
      assert.equal(r.status, 409, taken);
    }
  });

  test('if two people try to switch to the same new address, only the first to confirm gets it', async () => {
    const shared = newEmail('shared');
    const a = await confirmedUser();
    const b = await confirmedUser();
    await a.post('/api/email', { email: shared });
    await b.post('/api/email', { email: shared });
    const links = (await srv.mail()).filter((m) => m.to === shared).map((m) => tokenFrom(m, 'verify'));
    assert.equal((await client(srv.base).post('/api/email/verify', { token: links[0] })).status, 200);
    const r = await client(srv.base).post('/api/email/verify', { token: links[1] });
    assert.equal(r.status, 409);
    assert.equal((await b.get('/api/me')).json.user.email, b.email);
  });

  test('changing again makes the earlier link out of date', async () => {
    const c = await confirmedUser();
    const first = newEmail('first'), second = newEmail('second');
    await c.post('/api/email', { email: first });
    const old = tokenFrom(await srv.lastMailTo(first), 'verify');
    await c.post('/api/email', { email: second });
    assert.equal((await client(srv.base).post('/api/email/verify', { token: old })).status, 400);
  });

  test('setting the current address again cancels the change', async () => {
    const c = await confirmedUser();
    const next = newEmail();
    await c.post('/api/email', { email: next });
    const link = tokenFrom(await srv.lastMailTo(next), 'verify');
    const r = await c.post('/api/email', { email: c.email.toUpperCase() });
    assert.equal(r.json.user.pendingEmail, null);
    assert.equal((await client(srv.base).post('/api/email/verify', { token: link })).status, 400);
    assert.equal((await c.get('/api/me')).json.user.email, c.email);
  });

  test('resend goes to the new address while a change is waiting', async () => {
    const c = await confirmedUser();
    const next = newEmail();
    await c.post('/api/email', { email: next });
    await skipCooldown('verify');
    assert.equal((await c.post('/api/email/resend', {})).json.email, next);
  });

  test('a repeat request for the same new address within a minute is refused', async () => {
    const c = await confirmedUser();
    const next = newEmail();
    await c.post('/api/email', { email: next });
    assert.equal((await c.post('/api/email', { email: next })).status, 429);
  });

  test('needs a valid address and a session', async () => {
    const c = await signedIn(srv.base);
    assert.equal((await c.post('/api/email', { email: '' })).status, 400);
    assert.equal((await c.post('/api/email', { email: 'nope' })).status, 400);
    assert.equal((await client(srv.base).post('/api/email', { email: 'a@example.com' })).status, 401);
    assert.equal((await client(srv.base).post('/api/email/resend', {})).status, 401);
  });
});

describe('forgot password', () => {
  test('emails a reset link to the account’s address', async () => {
    const c = await confirmedUser();
    const r = await client(srv.base).post('/api/password/forgot', { email: c.email.toUpperCase() });
    assert.equal(r.status, 200);
    const mail = await srv.lastMailTo(c.email);
    assert.equal(mail.subject, 'Reset your password');
    assert.match(mail.text, /expires in 60 minutes/);
    tokenFrom(mail, 'reset');
  });

  test('works before the address is confirmed, and resetting confirms it', async () => {
    const c = await signedIn(srv.base);
    await client(srv.base).post('/api/password/forgot', { email: c.user.email });
    const token = tokenFrom(await srv.lastMailTo(c.user.email), 'reset');
    const r = await client(srv.base).post('/api/password/reset', { token, password: 'second password' });
    assert.equal(r.status, 200);
    assert.equal(r.json.user.emailVerified, true);
  });

  test('gives the same answer for unknown addresses and sends nothing', async () => {
    const before = (await srv.mail()).length;
    const answers = [];
    for (const email of ['ghost@example.com', 'not an email', '', undefined]) {
      const r = await client(srv.base).post('/api/password/forgot', { email });
      answers.push([r.status, r.text]);
    }
    assert.ok(answers.every((a) => a[0] === 200 && a[1] === answers[0][1]));
    assert.equal((await srv.mail()).length, before);
  });

  test('repeat requests within a minute don’t send more emails', async () => {
    const c = await confirmedUser();
    for (let i = 0; i < 3; i++) await client(srv.base).post('/api/password/forgot', { email: c.email });
    assert.equal((await srv.mail()).filter((m) => m.to === c.email && m.subject === 'Reset your password').length, 1);
  });

  test('links use APP_URL, never the Host header (stops reset-link poisoning)', async () => {
    const c = await confirmedUser();
    await client(srv.base).post('/api/password/forgot', { email: c.email }, { headers: { 'x-forwarded-host': 'evil.example' } });
    const mail = await srv.lastMailTo(c.email);
    assert.ok(!/evil/.test(mail.text + mail.html));
    assert.match(mail.text, /^https:\/\/planner\.example\/#reset=/m);
  });

  test('is rate limited', async () => {
    const s = await startServer({ loginLimit: 2 });
    try {
      const c = client(s.base);
      await c.post('/api/password/forgot', { email: 'x@example.com' });
      await c.post('/api/password/forgot', { email: 'x@example.com' });
      assert.equal((await c.post('/api/password/forgot', { email: 'x@example.com' })).status, 429);
    } finally { await s.close(); }
  });
});

describe('resetting the password', () => {
  async function resetLink(c) {
    await skipCooldown('reset');
    await client(srv.base).post('/api/password/forgot', { email: c.email });
    return tokenFrom(await srv.lastMailTo(c.email), 'reset');
  }

  test('sets the new password, signs you in and signs out every other device', async () => {
    const c = await confirmedUser();
    const other = client(srv.base);
    await other.post('/api/login', { email: c.email, password: 'first password' });
    const token = await resetLink(c);
    assert.deepEqual((await client(srv.base).post('/api/password/reset/check', { token })).json, { valid: true });

    const fresh = client(srv.base);
    const r = await fresh.post('/api/password/reset', { token, password: 'second password' });
    assert.equal(r.status, 200);
    assert.equal(r.json.user.email, c.email);
    assert.equal((await fresh.get('/api/plan')).status, 200, 'signed in on this device');
    assert.equal((await c.get('/api/plan')).status, 401, 'old session ended');
    assert.equal((await other.get('/api/plan')).status, 401, 'other device signed out');
    assert.equal((await client(srv.base).post('/api/login', { email: c.email, password: 'first password' })).status, 401);
    assert.equal((await client(srv.base).post('/api/login', { email: c.email, password: 'second password' })).status, 200);
    assert.equal((await srv.lastMailTo(c.email)).subject, 'Your password was changed');
  });

  test('a link works only once', async () => {
    const c = await confirmedUser();
    const token = await resetLink(c);
    assert.equal((await client(srv.base).post('/api/password/reset', { token, password: 'second password' })).status, 200);
    const again = await client(srv.base).post('/api/password/reset', { token, password: 'third password' });
    assert.equal(again.status, 400);
    assert.match(again.json.error, /expired or has already been used/);
    assert.deepEqual((await client(srv.base).post('/api/password/reset/check', { token })).json, { valid: false });
  });

  test('asking again makes the earlier link useless', async () => {
    const c = await confirmedUser();
    const first = await resetLink(c);
    const second = await resetLink(c);
    assert.equal((await client(srv.base).post('/api/password/reset', { token: first, password: 'second password' })).status, 400);
    assert.equal((await client(srv.base).post('/api/password/reset', { token: second, password: 'second password' })).status, 200);
  });

  test('links expire', async () => {
    const c = await confirmedUser();
    const token = await resetLink(c);
    await srv.db.run("UPDATE tokens SET expires_at = ? WHERE kind = 'reset'", [Date.now() - 1]);
    assert.equal((await client(srv.base).post('/api/password/reset', { token, password: 'second password' })).status, 400);
  });

  test('a too-short password is rejected without using up the link', async () => {
    const c = await confirmedUser();
    const token = await resetLink(c);
    const r = await client(srv.base).post('/api/password/reset', { token, password: 'short' });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /at least 8/);
    assert.equal((await client(srv.base).post('/api/password/reset', { token, password: 'long enough now' })).status, 200);
  });

  test('tokens are stored hashed, never as sent', async () => {
    const c = await confirmedUser();
    const token = await resetLink(c);
    const rows = (await srv.db.all('SELECT token_hash FROM tokens')).map((r) => r.token_hash);
    assert.ok(!rows.includes(token));
  });

  test('malformed tokens are rejected', async () => {
    for (const token of [undefined, '', 'x', 'g'.repeat(64), "' OR 1=1 --"]) {
      assert.equal((await client(srv.base).post('/api/password/reset', { token, password: 'long enough now' })).status, 400, String(token));
    }
  });
});

describe('changing the password while signed in', () => {
  test('needs the current password, keeps this device signed in and signs out others', async () => {
    const c = await confirmedUser();
    const other = client(srv.base);
    await other.post('/api/login', { email: c.email, password: 'first password' });
    const wrong = await c.post('/api/password/change', { current: 'not it', password: 'second password' });
    assert.equal(wrong.status, 400);
    assert.match(wrong.json.error, /current password is wrong/);
    assert.equal((await c.post('/api/password/change', { current: 'first password', password: 'second password' })).status, 200);
    assert.equal((await c.get('/api/plan')).status, 200);
    assert.equal((await other.get('/api/plan')).status, 401);
    assert.equal((await srv.lastMailTo(c.email)).subject, 'Your password was changed');
  });

  test('also cancels outstanding reset links', async () => {
    const c = await confirmedUser();
    await client(srv.base).post('/api/password/forgot', { email: c.email });
    const token = tokenFrom(await srv.lastMailTo(c.email), 'reset');
    await c.post('/api/password/change', { current: 'first password', password: 'second password' });
    assert.equal((await client(srv.base).post('/api/password/reset', { token, password: 'third password' })).status, 400);
  });

  test('validates the new password and needs a session', async () => {
    const c = await signedIn(srv.base);
    assert.equal((await c.post('/api/password/change', { current: 'correct horse', password: 'short' })).status, 400);
    assert.equal((await client(srv.base).post('/api/password/change', { current: 'a', password: 'long enough now' })).status, 401);
  });
});

describe('/api/me', () => {
  test('includes email status but never secrets', async () => {
    const c = await confirmedUser();
    const me = (await c.get('/api/me')).json.user;
    assert.deepEqual(Object.keys(me).sort(), ['email', 'emailVerified', 'id', 'pendingEmail']);
  });
});

describe('upgrading SQLite databases from username-based versions', { skip: usingPostgres && 'SQLite only' }, () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const { openDatabase } = require('../db');

  function legacyDb(withEmailColumns) {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mig-')), 'old.db');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at INTEGER NOT NULL
      ${withEmailColumns ? ', email TEXT, pending_email TEXT' : ''})`);
    old.exec('CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)');
    old.exec('CREATE TABLE plans (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL, updated_at INTEGER NOT NULL)');
    return { file, old };
  }

  test('turns usernames into email sign-ins and keeps plans and sessions', async () => {
    const { file, old } = legacyDb(true);
    const ins = old.prepare('INSERT INTO users (id, username, pass_hash, salt, created_at, email, pending_email) VALUES (?, ?, ?, ?, 0, ?, ?)');
    ins.run(1, 'Confirmed', 'h', 's', 'conf@example.com', null);
    ins.run(2, 'pending', 'h', 's', null, 'pend@example.com');
    ins.run(3, 'Bob Smith', 'h', 's', null, null);
    old.exec("INSERT INTO plans VALUES (3, '{\"v\":1}', 0)");
    old.exec("INSERT INTO sessions VALUES ('abc', 1, 9999999999999)");
    old.close();

    const db = await openDatabase({ file });
    const users = await db.all('SELECT id, email, email_verified, pending_email FROM users ORDER BY id');
    assert.deepEqual(users, [
      { id: 1, email: 'conf@example.com', email_verified: 1, pending_email: null },
      { id: 2, email: 'pend@example.com', email_verified: 0, pending_email: null },
      { id: 3, email: 'bob-smith@users.invalid', email_verified: 0, pending_email: null },
    ]);
    assert.equal((await db.get('SELECT data FROM plans WHERE user_id = 3')).data, '{"v":1}');
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM sessions')).n, 1);
    assert.deepEqual(await db.all('PRAGMA foreign_key_check'), []);
    await db.run('DELETE FROM users WHERE id = 3');
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM plans')).n, 0, 'cascading deletes still work');
    await db.close();
    await (await openDatabase({ file })).close(); // running it again is harmless
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });

  test('upgrades the very first version too', async () => {
    const { file, old } = legacyDb(false);
    old.exec("INSERT INTO users (username, pass_hash, salt, created_at) VALUES ('legacy', 'x', 'y', 0)");
    old.close();
    const db = await openDatabase({ file });
    assert.equal((await db.get('SELECT email FROM users')).email, 'legacy@users.invalid');
    await db.close();
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
});

describe('admin set-password script', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const path = require('node:path');
  const script = path.join(__dirname, '..', 'scripts', 'set-password.js');

  test('sets a temporary password and signs the person out', async () => {
    const c = await signedIn(srv.base);
    const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, c.user.email.toUpperCase()],
      { env: { ...process.env, ...srv.dbEnv }, encoding: 'utf8' });
    const temp = /Temporary password for .+: (\S+)/.exec(out)[1];
    assert.equal((await c.get('/api/plan')).status, 401);
    assert.equal((await client(srv.base).post('/api/login', { email: c.user.email, password: temp })).status, 200);
  });

  test('fails clearly for unknown accounts', () => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'nobody@example.com'],
      { env: { ...process.env, ...srv.dbEnv }, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /No account for/);
  });
});
