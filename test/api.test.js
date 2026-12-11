'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, signedIn } = require('./helpers');
const { openDatabase } = require('../db');
const SEED = require('../exercises.seed');

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

const newWorkout = (over = {}) => ({
  name: 'Hill repeats', category: 'workout', summary: 'Up and down',
  purpose: 'Strength', steps: ['Warm up', '6 × 90 s uphill', 'Cool down'],
  effort: 'RPE 8', tips: ['Jog down'], ...over,
});

describe('accounts', () => {
  test('signed-out visitors get no user', async () => {
    const r = await client(srv.base).get('/api/me');
    assert.equal(r.status, 200);
    assert.equal(r.json.user, null);
    assert.equal(r.json.allowSignup, true);
  });

  test('register validates email and password', async () => {
    const c = client(srv.base);
    const cases = [
      [{ email: 'not-an-email', password: 'long enough' }, /valid email/],
      [{ email: 'a b@example.com', password: 'long enough' }, /valid email/],
      [{ password: 'long enough' }, /valid email/],
      [{ email: 'ok@example.com', password: 'short' }, /at least 8/],
      [{ email: 'ok@example.com', password: 'x'.repeat(201) }, /too long/],
      [{ email: 'ok@example.com' }, /at least 8/],
    ];
    for (const [body, msg] of cases) {
      const r = await c.post('/api/register', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.json.error, msg);
    }
  });

  test('register signs you in with a secure-by-default session cookie', async () => {
    const c = client(srv.base);
    const r = await c.post('/api/register', { email: 'maria@example.com', password: 'correct horse' });
    assert.equal(r.status, 201);
    assert.equal(r.json.user.email, 'maria@example.com');
    assert.equal(r.json.user.emailVerified, false);
    const cookie = r.headers.get('set-cookie');
    assert.match(cookie, /sid=[0-9a-f]{64}/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.equal((await c.get('/api/me')).json.user.email, 'maria@example.com');
  });

  test('email addresses are unique regardless of case', async () => {
    await client(srv.base).post('/api/register', { email: 'Javier@Example.com', password: 'correct horse' });
    const r = await client(srv.base).post('/api/register', { email: 'javier@example.com', password: 'correct horse' });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /already an account/);
  });

  test('passwords are not stored in plain text', async () => {
    await client(srv.base).post('/api/register', { email: 'plain@example.com', password: 'correct horse' });
    const row = await srv.db.get('SELECT pass_hash, salt FROM users WHERE email = ?', ['plain@example.com']);
    assert.notEqual(row.pass_hash, 'correct horse');
    assert.match(row.pass_hash, /^[0-9a-f]{128}$/);
    assert.ok(row.salt.length >= 32);
  });

  test('login works with the right password, any letter case', async () => {
    await client(srv.base).post('/api/register', { email: 'Lucia@example.com', password: 'correct horse' });
    const c = client(srv.base);
    const r = await c.post('/api/login', { email: ' lucia@EXAMPLE.com ', password: 'correct horse' });
    assert.equal(r.status, 200);
    assert.equal(r.json.user.email, 'Lucia@example.com');
    assert.equal((await c.get('/api/plan')).status, 200);
  });

  test('login works before the email is confirmed', async () => {
    await client(srv.base).post('/api/register', { email: 'early@example.com', password: 'correct horse' });
    assert.equal((await client(srv.base).post('/api/login', { email: 'early@example.com', password: 'correct horse' })).status, 200);
  });

  test('wrong password and unknown email get the same answer', async () => {
    await client(srv.base).post('/api/register', { email: 'pablo@example.com', password: 'correct horse' });
    const a = await client(srv.base).post('/api/login', { email: 'pablo@example.com', password: 'wrong horse' });
    const b = await client(srv.base).post('/api/login', { email: 'nobody@example.com', password: 'wrong horse' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.json.error, b.json.error);
  });

  test('logout ends the session on the server, not just in the browser', async () => {
    const c = await signedIn(srv.base);
    const stolen = c.cookie;
    assert.equal((await c.post('/api/logout', {})).status, 200);
    assert.equal(c.cookie, '');
    const r = await fetch(srv.base + '/api/plan', { headers: { cookie: stolen } });
    assert.equal(r.status, 401);
  });

  test('expired sessions are rejected', async () => {
    const c = await signedIn(srv.base);
    await srv.db.run('UPDATE sessions SET expires_at = 0 WHERE user_id = ?', [c.user.id]);
    assert.equal((await c.get('/api/plan')).status, 401);
  });

  test('malformed session cookies are treated as signed out', async () => {
    const r = await fetch(srv.base + '/api/plan', { headers: { cookie: "sid=' OR 1=1 --" } });
    assert.equal(r.status, 401);
  });
});

describe('request handling', () => {
  test('protected endpoints need a session', async () => {
    const c = client(srv.base);
    for (const [m, u] of [['GET', '/api/plan'], ['PUT', '/api/plan'], ['GET', '/api/exercises'], ['POST', '/api/exercises'], ['DELETE', '/api/exercises/tempo-run']]) {
      const r = await c.request(m, u, m === 'GET' ? {} : { body: {} });
      assert.equal(r.status, 401, `${m} ${u}`);
    }
  });

  test('only JSON bodies are accepted (blocks cross-site form posts)', async () => {
    const r = await client(srv.base).request('POST', '/api/login', {
      raw: 'email=a&password=b', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(r.status, 415);
  });

  test('invalid JSON is a 400', async () => {
    const r = await client(srv.base).request('POST', '/api/login', { raw: '{nope', headers: { 'content-type': 'application/json' } });
    assert.equal(r.status, 400);
  });

  test('oversized bodies are refused', async () => {
    const c = await signedIn(srv.base);
    const r = await c.put('/api/plan', { data: { notes: 'x'.repeat(700_000) } });
    assert.equal(r.status, 413);
  });

  test('unknown API routes are 404 and errors are JSON', async () => {
    const r = await client(srv.base).get('/api/nope');
    assert.equal(r.status, 404);
    assert.equal(r.headers.get('content-type'), 'application/json; charset=utf-8');
  });
});

describe('plans', () => {
  test('a new user has no saved plan', async () => {
    const c = await signedIn(srv.base);
    assert.deepEqual((await c.get('/api/plan')).json, { data: null, updatedAt: null });
  });

  test('a saved plan comes back exactly', async () => {
    const c = await signedIn(srv.base);
    const data = { settings: { units: 'mi', baseVol: 20 }, races: [{ id: 'a', name: 'Berlín', date: '2027-09-26', dist: 'Marathon', priority: 'A' }], weeks: { 3: { notes: 'sore calf' } } };
    const put = await c.put('/api/plan', { data });
    assert.equal(put.status, 200);
    const got = await c.get('/api/plan');
    assert.deepEqual(got.json.data, data);
    assert.equal(got.json.updatedAt, put.json.updatedAt);
  });

  test('saving again replaces the plan', async () => {
    const c = await signedIn(srv.base);
    await c.put('/api/plan', { data: { v: 1 } });
    await c.put('/api/plan', { data: { v: 2 } });
    assert.deepEqual((await c.get('/api/plan')).json.data, { v: 2 });
  });

  test('plan data must be an object', async () => {
    const c = await signedIn(srv.base);
    for (const data of [undefined, null, [], 'x', 5]) {
      assert.equal((await c.put('/api/plan', { data })).status, 400, JSON.stringify(data));
    }
  });

  test('users only ever see their own plan', async () => {
    const a = await signedIn(srv.base);
    const b = await signedIn(srv.base);
    await a.put('/api/plan', { data: { owner: 'a' } });
    assert.equal((await b.get('/api/plan')).json.data, null);
    await b.put('/api/plan', { data: { owner: 'b' } });
    assert.deepEqual((await a.get('/api/plan')).json.data, { owner: 'a' });
  });
});

describe('workout library', () => {
  test('lists every built-in workout with its details', async () => {
    const c = await signedIn(srv.base);
    const r = await c.get('/api/exercises');
    assert.equal(r.status, 200);
    assert.equal(r.json.exercises.length, SEED.length);
    assert.ok(r.json.categories.includes('workout'));
    const tempo = r.json.exercises.find((e) => e.slug === 'tempo-run');
    assert.equal(tempo.custom, false);
    assert.ok(Array.isArray(tempo.steps) && tempo.steps.length > 0);
    assert.ok(Array.isArray(tempo.tips));
  });

  test('every built-in workout is complete and uses a known category', async () => {
    const c = await signedIn(srv.base);
    const { exercises, categories } = (await c.get('/api/exercises')).json;
    const slugs = new Set();
    for (const e of exercises) {
      assert.ok(!slugs.has(e.slug), `duplicate slug ${e.slug}`);
      slugs.add(e.slug);
      assert.ok(categories.includes(e.category), e.slug);
      assert.ok(e.name && e.summary && e.purpose && e.effort, `${e.slug} has empty fields`);
      assert.ok(e.steps.length > 0, `${e.slug} has no steps`);
    }
  });

  test('fetches one workout, 404 for unknown', async () => {
    const c = await signedIn(srv.base);
    assert.equal((await c.get('/api/exercises/long-run')).json.exercise.name, 'Long run');
    assert.equal((await c.get('/api/exercises/no-such-thing')).status, 404);
  });

  test('creates a custom workout', async () => {
    const c = await signedIn(srv.base);
    const r = await c.post('/api/exercises', newWorkout({ name: '  Cuestas de Montjuïc  ' }));
    assert.equal(r.status, 201);
    const e = r.json.exercise;
    assert.equal(e.name, 'Cuestas de Montjuïc');
    assert.equal(e.custom, true);
    assert.match(e.slug, new RegExp(`^u${c.user.id}-cuestas-de-montjuic-[0-9a-f]{6}$`));
    assert.deepEqual(e.steps, ['Warm up', '6 × 90 s uphill', 'Cool down']);
    const list = (await c.get('/api/exercises')).json.exercises;
    assert.equal(list.length, SEED.length + 1);
    assert.equal(list.at(-1).slug, e.slug, 'custom workouts are listed after built-ins');
  });

  test('a name with no usable characters still gets a slug', async () => {
    const c = await signedIn(srv.base);
    const r = await c.post('/api/exercises', newWorkout({ name: '🏃🏃' }));
    assert.equal(r.status, 201);
    assert.match(r.json.exercise.slug, /-workout-/);
  });

  test('two workouts with the same name get different slugs', async () => {
    const c = await signedIn(srv.base);
    const a = await c.post('/api/exercises', newWorkout());
    const b = await c.post('/api/exercises', newWorkout());
    assert.notEqual(a.json.exercise.slug, b.json.exercise.slug);
  });

  test('validates workout input', async () => {
    const c = await signedIn(srv.base);
    const cases = [
      [{ name: '' }, /Name is required/],
      [{ name: 'x'.repeat(81) }, /80 characters/],
      [{ category: 'yoga' }, /Unknown category/],
      [{ category: undefined }, /Category is required/],
      [{ summary: 'x'.repeat(241) }, /Summary/],
      [{ steps: 'not a list' }, /must be a list/],
      [{ steps: Array(21).fill('step') }, /at most 20/],
      [{ tips: ['x'.repeat(401)] }, /Tips/],
    ];
    for (const [over, msg] of cases) {
      const r = await c.post('/api/exercises', newWorkout(over));
      assert.equal(r.status, 400, JSON.stringify(over));
      assert.match(r.json.error, msg);
    }
  });

  test('blank steps and tips are dropped; missing lists become empty', async () => {
    const c = await signedIn(srv.base);
    const r = await c.post('/api/exercises', { name: 'Bare', category: 'easy', steps: ['a', '  ', ''] });
    assert.deepEqual(r.json.exercise.steps, ['a']);
    assert.deepEqual(r.json.exercise.tips, []);
  });

  test('edits and deletes your own workout', async () => {
    const c = await signedIn(srv.base);
    const { slug } = (await c.post('/api/exercises', newWorkout())).json.exercise;
    const ed = await c.put('/api/exercises/' + slug, newWorkout({ name: 'Hill repeats v2', category: 'strength' }));
    assert.equal(ed.status, 200);
    assert.equal(ed.json.exercise.name, 'Hill repeats v2');
    assert.equal(ed.json.exercise.category, 'strength');
    assert.equal(ed.json.exercise.slug, slug, 'slug stays stable so plans keep pointing at it');
    assert.equal((await c.del('/api/exercises/' + slug)).status, 200);
    assert.equal((await c.get('/api/exercises/' + slug)).status, 404);
  });

  test('edits are validated too', async () => {
    const c = await signedIn(srv.base);
    const { slug } = (await c.post('/api/exercises', newWorkout())).json.exercise;
    assert.equal((await c.put('/api/exercises/' + slug, newWorkout({ category: 'nap' }))).status, 400);
  });

  test('built-in workouts can’t be edited or deleted', async () => {
    const c = await signedIn(srv.base);
    assert.equal((await c.put('/api/exercises/tempo-run', newWorkout())).status, 404);
    assert.equal((await c.del('/api/exercises/tempo-run')).status, 404);
    assert.equal((await c.get('/api/exercises/tempo-run')).json.exercise.name, 'Tempo run');
  });

  test('other users can’t see, edit or delete your workouts', async () => {
    const a = await signedIn(srv.base);
    const b = await signedIn(srv.base);
    const { slug } = (await a.post('/api/exercises', newWorkout())).json.exercise;
    assert.equal((await b.get('/api/exercises/' + slug)).status, 404);
    assert.ok(!(await b.get('/api/exercises')).json.exercises.some((e) => e.slug === slug));
    assert.equal((await b.put('/api/exercises/' + slug, newWorkout({ name: 'hijacked' }))).status, 404);
    assert.equal((await b.del('/api/exercises/' + slug)).status, 404);
    assert.equal((await a.get('/api/exercises/' + slug)).json.exercise.name, 'Hill repeats');
  });

  test('deleting an account’s user row removes their workouts and plan', async () => {
    const c = await signedIn(srv.base);
    await c.post('/api/exercises', newWorkout());
    await c.put('/api/plan', { data: { x: 1 } });
    await srv.db.run('DELETE FROM users WHERE id = ?', [c.user.id]);
    assert.equal((await srv.db.get('SELECT COUNT(*) AS n FROM exercises WHERE owner_id = ?', [c.user.id])).n, 0);
    assert.equal((await srv.db.get('SELECT COUNT(*) AS n FROM plans WHERE user_id = ?', [c.user.id])).n, 0);
  });
});

describe('health check', () => {
  test('/healthz answers without signing in', async () => {
    const r = await fetch(srv.base + '/healthz');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
  });
});

describe('static files and headers', () => {
  test('serves the app with security headers', async () => {
    const r = await fetch(srv.base + '/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    const html = await r.text();
    assert.ok(html.indexOf('/plan.js') < html.indexOf('/app.js'), 'plan.js loads before app.js');
  });

  test('serves scripts and styles with the right types', async () => {
    for (const [f, type] of [['/app.js', /javascript/], ['/plan.js', /javascript/], ['/styles.css', /text\/css/]]) {
      const r = await fetch(srv.base + f);
      assert.equal(r.status, 200, f);
      assert.match(r.headers.get('content-type'), type, f);
    }
  });

  test('unknown paths without an extension fall back to the app', async () => {
    assert.equal((await fetch(srv.base + '/library')).status, 200);
  });

  test('missing files are 404', async () => {
    assert.equal((await fetch(srv.base + '/nope.js')).status, 404);
  });

  test('can’t read files outside the public folder', async () => {
    for (const p of ['/../server.js', '/%2e%2e/server.js', '/%2e%2e%2fserver.js', '/..%5cserver.js']) {
      const r = await fetch(srv.base + p);
      assert.ok(r.status === 403 || r.status === 404, `${p} → ${r.status}`);
      assert.doesNotMatch(await r.text(), /createApp/, p);
    }
  });

  test('non-GET requests to pages are refused', async () => {
    assert.equal((await fetch(srv.base + '/', { method: 'POST' })).status, 405);
  });
});

describe('configuration', () => {
  test('sign-ups can be closed', async () => {
    const s = await startServer({ allowSignup: false });
    try {
      assert.equal((await client(s.base).get('/api/me')).json.allowSignup, false);
      const r = await client(s.base).post('/api/register', { email: 'someone@example.com', password: 'correct horse' });
      assert.equal(r.status, 403);
    } finally { await s.close(); }
  });

  test('sign-in attempts are rate limited', async () => {
    const s = await startServer({ loginLimit: 3 });
    try {
      const c = client(s.base);
      for (let i = 0; i < 3; i++) assert.equal((await c.post('/api/login', { email: 'x@example.com', password: 'y' })).status, 401);
      assert.equal((await c.post('/api/login', { email: 'x@example.com', password: 'y' })).status, 429);
    } finally { await s.close(); }
  });

  test('cookies are marked Secure when forced or behind an HTTPS proxy', async () => {
    const forced = await startServer({ cookieSecure: true });
    const auto = await startServer();
    try {
      const a = await client(forced.base).post('/api/register', { email: 'sec1@example.com', password: 'correct horse' });
      assert.match(a.headers.get('set-cookie'), /; Secure/);
      const b = await client(auto.base).post('/api/register', { email: 'sec2@example.com', password: 'correct horse' }, { headers: { 'x-forwarded-proto': 'https' } });
      assert.match(b.headers.get('set-cookie'), /; Secure/);
      const c = await client(auto.base).post('/api/register', { email: 'sec3@example.com', password: 'correct horse' });
      assert.doesNotMatch(c.headers.get('set-cookie'), /Secure/);
    } finally { await forced.close(); await auto.close(); }
  });
});

describe('database setup', () => {
  // Connection settings for a second connection to the same test database.
  const reopen = (s) => ({ url: s.dbOptions.databaseUrl, schema: s.dbOptions.dbSchema, file: s.dbOptions.dbPath });

  test('reopening the database doesn’t duplicate built-ins or touch custom workouts', async () => {
    const s = await startServer();
    try {
      const c = await signedIn(s.base);
      const { slug } = (await c.post('/api/exercises', newWorkout())).json.exercise;
      await (await openDatabase(reopen(s))).close(); // simulates a restart, which re-runs the seed
      const { n } = await s.db.get('SELECT COUNT(*) AS n FROM exercises WHERE owner_id IS NULL');
      assert.equal(n, SEED.length);
      assert.equal((await c.get('/api/exercises/' + slug)).json.exercise.name, 'Hill repeats');
    } finally { await s.close(); }
  });

  test('restarting restores built-ins edited directly in the database', async () => {
    const s = await startServer();
    try {
      await s.db.run("UPDATE exercises SET name = 'Changed' WHERE slug = 'tempo-run'");
      await (await openDatabase(reopen(s))).close();
      const c = await signedIn(s.base);
      assert.equal((await c.get('/api/exercises/tempo-run')).json.exercise.name, 'Tempo run');
    } finally { await s.close(); }
  });
});

describe('PDF exports', () => {
  const { pdfText, checkPdfStructure } = require('./helpers');
  async function rawGet(c, url) {
    const res = await fetch(srv.base + url, { headers: { cookie: c.cookie } });
    return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
  }
  const savedPlan = (over = {}) => ({
    settings: { start: '2026-12-07', units: 'km', baseVol: 30, peakVol: 60, days: 5, longDay: 6 },
    races: [{ id: 'r', name: 'Seville Marathon', date: '2027-02-21', dist: 'Marathon', priority: 'A' }],
    weeks: {},
    ...over,
  });

  test('exports need a session', async () => {
    assert.equal((await client(srv.base).get('/api/export/plan.pdf')).status, 401);
    assert.equal((await client(srv.base).get('/api/export/week/2026-12-07.pdf')).status, 401);
  });

  test('explains that the plan must be saved first', async () => {
    const c = await signedIn(srv.base);
    const r = await c.get('/api/export/plan.pdf');
    assert.equal(r.status, 404);
    assert.match(r.json.error, /Save your plan/);
  });

  test('downloads the overall plan as a PDF attachment', async () => {
    const c = await signedIn(srv.base);
    await c.put('/api/plan', { data: savedPlan() });
    const r = await rawGet(c, '/api/export/plan.pdf?locale=en-GB');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.equal(r.headers.get('content-disposition'), 'attachment; filename="training-plan.pdf"');
    assert.equal(Number(r.headers.get('content-length')), r.buf.length);
    checkPdfStructure(r.buf);
    const text = pdfText(r.buf).join('\n');
    assert.match(text, /Seville Marathon/);
    assert.ok(!text.includes(c.user.email), 'PDFs are for sharing, so they leave out your email');
  });

  test('downloads a week with the user’s own workouts', async () => {
    const c = await signedIn(srv.base);
    const { slug } = (await c.post('/api/exercises', newWorkout({ name: 'Retiro park loops' }))).json.exercise;
    await c.put('/api/plan', { data: savedPlan({ weeks: { 2: { swaps: { 1: slug }, notes: 'private note' } } }) });
    const r = await rawGet(c, '/api/export/week/2026-12-21.pdf');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-disposition'), 'attachment; filename="training-week-2026-12-21.pdf"');
    const text = pdfText(r.buf).join('\n');
    assert.match(text, /Week of 21 December 2026/);
    assert.match(text, /Retiro park loops/);
    assert.match(text, /6 × 90 s uphill/);
    assert.ok(!text.includes('private note'));
    const withNotes = pdfText((await rawGet(c, '/api/export/week/2026-12-21.pdf?notes=1')).buf).join('\n');
    assert.match(withNotes, /private note/);
  });

  test('another user’s workout can’t be pulled into your PDF', async () => {
    const a = await signedIn(srv.base);
    const b = await signedIn(srv.base);
    const { slug } = (await a.post('/api/exercises', newWorkout({ name: 'Secret session' }))).json.exercise;
    await b.put('/api/plan', { data: savedPlan({ weeks: { 0: { swaps: { 1: slug } } } }) });
    const text = pdfText((await rawGet(b, '/api/export/week/1.pdf')).buf).join('\n');
    assert.ok(!text.includes('Secret session'));
  });

  test('weeks are found by date; dates outside the plan are 404', async () => {
    const c = await signedIn(srv.base);
    await c.put('/api/plan', { data: savedPlan() });
    assert.equal((await rawGet(c, '/api/export/week/2026-12-07.pdf')).status, 200, 'the first week');
    assert.equal((await rawGet(c, '/api/export/week/2026-12-10.pdf')).status, 200, 'any day of a week finds it');
    assert.equal((await rawGet(c, '/api/export/week/2027-11-29.pdf')).status, 200);
    for (const w of ['2026-11-30', '2045-01-01', '2026-13-40', 'x', '3']) {
      assert.equal((await c.get(`/api/export/week/${w}.pdf`)).status, 404, w);
    }
  });

  test('an odd locale doesn’t break the export', async () => {
    const c = await signedIn(srv.base);
    await c.put('/api/plan', { data: savedPlan() });
    const r = await rawGet(c, '/api/export/week/2026-12-07.pdf?locale=%3Cscript%3E');
    assert.equal(r.status, 200);
    assert.match(pdfText(r.buf).join('\n'), /Monday/);
  });
});

describe('deleting your account', () => {
  async function userWithData() {
    const c = await signedIn(srv.base);
    await c.put('/api/plan', { data: { settings: { units: 'km' }, races: [], weeks: { 1: { notes: 'mine' } } } });
    const { slug } = (await c.post('/api/exercises', newWorkout())).json.exercise;
    await client(srv.base).post('/api/password/forgot', { email: c.user.email }); // leaves a reset token
    return Object.assign(c, { slug });
  }

  test('needs your password', async () => {
    const c = await userWithData();
    for (const password of [undefined, '', 'wrong password']) {
      const r = await c.request('DELETE', '/api/account', { body: { password } });
      assert.equal(r.status, 400, String(password));
      assert.match(r.json.error, /password/);
    }
    assert.equal((await c.get('/api/plan')).status, 200, 'still there');
  });

  test('needs a session', async () => {
    assert.equal((await client(srv.base).request('DELETE', '/api/account', { body: { password: 'x' } })).status, 401);
  });

  test('removes the account and everything in it, and signs you out everywhere', async () => {
    const c = await userWithData();
    const other = client(srv.base);
    await other.post('/api/login', { email: c.user.email, password: 'correct horse' });
    const r = await c.request('DELETE', '/api/account', { body: { password: 'correct horse' } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /sid=;.*Max-Age=0/);
    assert.equal((await c.get('/api/plan')).status, 401);
    assert.equal((await other.get('/api/plan')).status, 401, 'other devices signed out');
    for (const [table, col] of [['users', 'id'], ['sessions', 'user_id'], ['plans', 'user_id'], ['tokens', 'user_id'], ['exercises', 'owner_id']]) {
      const { n } = await srv.db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?`, [c.user.id]);
      assert.equal(n, 0, `${table} still has rows`);
    }
    assert.equal((await client(srv.base).post('/api/login', { email: c.user.email, password: 'correct horse' })).status, 401);
    const mail = await srv.lastMailTo(c.user.email);
    assert.equal(mail.subject, 'Your account was deleted');
  });

  test('leaves other people’s accounts alone', async () => {
    const a = await userWithData();
    const b = await userWithData();
    await a.request('DELETE', '/api/account', { body: { password: 'correct horse' } });
    assert.deepEqual((await b.get('/api/plan')).json.data.weeks, { 1: { notes: 'mine' } });
    assert.equal((await b.get('/api/exercises/' + b.slug)).status, 200);
  });

  test('the email can sign up again afterwards, starting fresh', async () => {
    const c = await userWithData();
    await c.request('DELETE', '/api/account', { body: { password: 'correct horse' } });
    const again = client(srv.base);
    assert.equal((await again.post('/api/register', { email: c.user.email, password: 'a new password' })).status, 201);
    assert.equal((await again.get('/api/plan')).json.data, null);
    assert.ok(!(await again.get('/api/exercises')).json.exercises.some((e) => e.custom));
  });

  test('built-in workouts are untouched', async () => {
    const c = await userWithData();
    await c.request('DELETE', '/api/account', { body: { password: 'correct horse' } });
    const { n } = await srv.db.get('SELECT COUNT(*) AS n FROM exercises WHERE owner_id IS NULL');
    assert.equal(n, SEED.length);
  });
});

describe('downloading and importing your data', () => {
  async function userWithStuff() {
    const c = await signedIn(srv.base);
    const { slug } = (await c.post('/api/exercises', newWorkout({ name: 'Track 400s' }))).json.exercise;
    const data = {
      settings: { start: '2026-12-07', units: 'km', baseVol: 25, longRun: 9, days: 4, longDay: 6 },
      races: [{ id: 'r', name: 'Ibiza', date: '2027-04-10', dist: 'Half marathon', priority: 'A' }],
      weeks: { 3: { notes: 'felt strong', swaps: { 1: slug }, extras: { 2: [{ slug }, { slug: 'strength' }] }, actual: 22 } },
    };
    await c.put('/api/plan', { data });
    return Object.assign(c, { slug, data });
  }
  async function download(c) {
    const res = await fetch(srv.base + '/api/account/export', { headers: { cookie: c.cookie } });
    return { res, text: await res.text() };
  }

  test('downloads everything as a JSON file, without secrets', async () => {
    const c = await userWithStuff();
    const { res, text } = await download(c);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /attachment; filename="running-planner-data-\d{4}-\d{2}-\d{2}\.json"/);
    const file = JSON.parse(text);
    assert.equal(file.format, 'running-planner-export');
    assert.equal(file.account.email, c.user.email);
    assert.deepEqual(file.plan, c.data);
    assert.deepEqual(file.customWorkouts.map((w) => [w.slug, w.name]), [[c.slug, 'Track 400s']]);
    for (const secret of ['pass_hash', 'salt', 'token', 'session']) assert.ok(!text.includes(secret), secret);
    const row = await srv.db.get('SELECT pass_hash FROM users WHERE id = ?', [c.user.id]);
    assert.ok(!text.includes(row.pass_hash));
  });

  test('needs a session', async () => {
    assert.equal((await client(srv.base).get('/api/account/export')).status, 401);
    assert.equal((await client(srv.base).post('/api/account/import', {})).status, 401);
  });

  test('imports into a new account: plan restored, workouts recreated and the plan pointed at them', async () => {
    const a = await userWithStuff();
    const file = JSON.parse((await download(a)).text);
    const b = await signedIn(srv.base);
    const r = await b.post('/api/account/import', file);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { plan: true, workoutsAdded: 1, workoutsMatched: 0 });
    const mine = (await b.get('/api/exercises')).json.exercises.filter((e) => e.custom);
    assert.equal(mine.length, 1);
    assert.notEqual(mine[0].slug, a.slug, 'a copy of its own, not the other account’s');
    const plan = (await b.get('/api/plan')).json.data;
    assert.equal(plan.weeks[3].swaps[1], mine[0].slug);
    assert.deepEqual(plan.weeks[3].extras[2].map((x) => x.slug), [mine[0].slug, 'strength']);
    assert.equal(plan.weeks[3].notes, 'felt strong');
  });

  test('importing the same file again doesn’t duplicate workouts', async () => {
    const a = await userWithStuff();
    const file = JSON.parse((await download(a)).text);
    const r = await a.post('/api/account/import', file);
    assert.deepEqual(r.json, { plan: true, workoutsAdded: 0, workoutsMatched: 1 });
    assert.equal((await a.get('/api/exercises')).json.exercises.filter((e) => e.custom).length, 1);
  });

  test('a file with no plan keeps the current plan', async () => {
    const a = await userWithStuff();
    const r = await a.post('/api/account/import', { format: 'running-planner-export', version: 1, plan: null, customWorkouts: [] });
    assert.equal(r.json.plan, false);
    assert.equal((await a.get('/api/plan')).json.data.weeks[3].notes, 'felt strong');
  });

  test('rejects files that aren’t downloads from this app, or are damaged', async () => {
    const c = await signedIn(srv.base);
    for (const [body, msg] of [
      [{ hello: 'world' }, /isn’t a Running planner/],
      [{ format: 'running-planner-export', version: 2 }, /newer version/],
      [{ format: 'running-planner-export', version: 1, plan: [] }, /damaged/],
      [{ format: 'running-planner-export', version: 1, customWorkouts: 'x' }, /damaged/],
      [{ format: 'running-planner-export', version: 1, customWorkouts: [{ name: '', category: 'workout' }] }, /Workout 1.*Name is required/],
      [{ format: 'running-planner-export', version: 1, customWorkouts: [{ name: 'X', category: 'nap' }] }, /Unknown category/],
    ]) {
      const r = await c.post('/api/account/import', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.json.error, msg);
    }
  });
});

describe('per-account limit on wrong passwords', () => {
  const login = (c, email, password, headers) => c.post('/api/login', { email, password }, { headers });

  test('after too many wrong passwords, even the right one is refused for a while', async () => {
    const s = await startServer({ accountLimit: 3 });
    try {
      const u = await signedIn(s.base);
      const c = client(s.base);
      for (let i = 0; i < 3; i++) assert.equal((await login(c, u.user.email, 'wrong password')).status, 401);
      const r = await login(c, u.user.email, 'correct horse');
      assert.equal(r.status, 429);
      assert.match(r.json.error, /Forgot your password/);
    } finally { await s.close(); }
  });

  test('changing the address the attempts come from doesn’t help', async () => {
    const s = await startServer({ accountLimit: 3 });
    try {
      const u = await signedIn(s.base);
      const c = client(s.base);
      for (let i = 0; i < 3; i++) await login(c, u.user.email, 'wrong password', { 'x-forwarded-for': `10.0.0.${i}` });
      assert.equal((await login(c, u.user.email.toUpperCase(), 'wrong password', { 'x-forwarded-for': '10.9.9.9' })).status, 429, 'any letter case, any address');
    } finally { await s.close(); }
  });

  test('other accounts aren’t affected', async () => {
    const s = await startServer({ accountLimit: 3 });
    try {
      const a = await signedIn(s.base), b = await signedIn(s.base);
      for (let i = 0; i < 3; i++) await login(client(s.base), a.user.email, 'wrong password');
      assert.equal((await login(client(s.base), b.user.email, 'correct horse')).status, 200);
    } finally { await s.close(); }
  });

  test('unknown emails are limited the same way, so it doesn’t reveal who has an account', async () => {
    const s = await startServer({ accountLimit: 3 });
    try {
      for (let i = 0; i < 3; i++) await login(client(s.base), 'nobody@example.com', 'x');
      assert.equal((await login(client(s.base), 'nobody@example.com', 'x')).status, 429);
    } finally { await s.close(); }
  });

  test('a correct password before the limit clears the count', async () => {
    const s = await startServer({ accountLimit: 3 });
    try {
      const u = await signedIn(s.base);
      for (let i = 0; i < 2; i++) await login(client(s.base), u.user.email, 'wrong password');
      assert.equal((await login(client(s.base), u.user.email, 'correct horse')).status, 200);
      for (let i = 0; i < 2; i++) assert.equal((await login(client(s.base), u.user.email, 'wrong password')).status, 401);
    } finally { await s.close(); }
  });

  test('resetting the password by email lifts a lock-out', async () => {
    const s = await startServer({ accountLimit: 3 });
    try {
      const u = await signedIn(s.base);
      for (let i = 0; i < 3; i++) await login(client(s.base), u.user.email, 'wrong password');
      assert.equal((await client(s.base).post('/api/password/forgot', { email: u.user.email })).status, 200, 'forgot password still works');
      const mail = await s.lastMailTo(u.user.email);
      const token = /#reset=([0-9a-f]{64})/.exec(mail.text)[1];
      assert.equal((await client(s.base).post('/api/password/reset', { token, password: 'brand new pass' })).status, 200);
      assert.equal((await login(client(s.base), u.user.email, 'brand new pass')).status, 200);
    } finally { await s.close(); }
  });

  test('the password checks on the Account page are limited too', async () => {
    const s = await startServer({ accountLimit: 2 });
    try {
      const u = await signedIn(s.base);
      for (let i = 0; i < 2; i++) assert.equal((await u.post('/api/password/change', { current: 'nope', password: 'long enough now' })).status, 400);
      assert.equal((await u.post('/api/password/change', { current: 'correct horse', password: 'long enough now' })).status, 429);
      assert.equal((await u.request('DELETE', '/api/account', { body: { password: 'correct horse' } })).status, 429, 'deleting the account is blocked too');
      assert.equal((await u.get('/api/plan')).status, 200, 'still signed in');
    } finally { await s.close(); }
  });
});

describe('PDFs for a plan longer than a year', () => {
  test('a week more than a year ahead can be exported; one beyond the plan can’t', async () => {
    const c = await signedIn(srv.base);
    const start = '2026-12-07';
    await c.put('/api/plan', { data: { settings: { start, baseVol: 30 }, races: [{ id: 'm', name: 'Far marathon', date: '2028-06-04', dist: 'Marathon', priority: 'A' }], weeks: {} } });
    const ok = await fetch(srv.base + '/api/export/week/2028-05-22.pdf', { headers: { cookie: c.cookie } });
    assert.equal(ok.status, 200);
    assert.equal((await c.get('/api/export/week/2040-01-02.pdf')).status, 404);
  });

  test('the overall PDF takes a starting week', async () => {
    const c = await signedIn(srv.base);
    // A race in 2029 makes the plan long enough for a window starting in March 2027.
    await c.put('/api/plan', { data: { settings: { start: '2026-12-07', baseVol: 30 }, races: [{ id: 'f', name: 'Far', date: '2029-05-06', dist: '10K', priority: 'C' }], weeks: {} } });
    const r = await fetch(srv.base + '/api/export/plan.pdf?from=2027-03-01', { headers: { cookie: c.cookie } });
    assert.equal(r.status, 200);
    const { pdfText } = require('./helpers');
    assert.match(pdfText(Buffer.from(await r.arrayBuffer())).join('\n'), /March 2027/);
  });
});

describe('installing the app (home screen)', () => {
  test('the manifest is served, names the app and lists icons that exist', async () => {
    const r = await fetch(srv.base + '/manifest.webmanifest');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/manifest\+json/);
    const m = await r.json();
    assert.equal(m.display, 'standalone');
    assert.equal(m.start_url, '/');
    assert.ok(m.icons.some((i) => i.sizes === '192x192') && m.icons.some((i) => i.sizes === '512x512') && m.icons.some((i) => i.purpose === 'maskable'));
    for (const icon of m.icons) {
      const ir = await fetch(srv.base + icon.src);
      assert.equal(ir.status, 200, icon.src);
      assert.equal(ir.headers.get('content-type'), 'image/png');
      const buf = Buffer.from(await ir.arrayBuffer());
      const [w, h] = [buf.readUInt32BE(16), buf.readUInt32BE(20)]; // PNG width and height
      assert.equal(`${w}x${h}`, icon.sizes, icon.src);
    }
  });

  test('the service worker is served fresh, with the app version filled in', async () => {
    const r = await fetch(srv.base + '/sw.js');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /javascript/);
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    const text = await r.text();
    assert.ok(!text.includes('__VERSION__'));
    assert.match(text, /const VERSION = '[0-9a-f]{12}'/);
  });

  test('the offline page and its icon are there for the service worker to keep', async () => {
    const r = await fetch(srv.base + '/offline.html');
    assert.equal(r.status, 200);
    assert.match(await r.text(), /You’re offline/);
    assert.equal((await fetch(srv.base + '/icons/apple-touch-icon.png')).status, 200);
  });

  test('the security policy allows the service worker and manifest', async () => {
    const csp = (await fetch(srv.base + '/')).headers.get('content-security-policy');
    assert.match(csp, /worker-src 'self'/);
    assert.match(csp, /manifest-src 'self'/);
  });
});
