'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');
const { createMailer } = require('../mail/mailer');

/**
 * Where tests keep their data. By default each test server gets a fresh
 * SQLite file. Set TEST_DATABASE_URL to a Postgres database to run the
 * whole suite against Postgres instead; each test server then gets its own
 * schema, dropped afterwards. (CI does both.)
 */
const PG_URL = process.env.TEST_DATABASE_URL || '';
const usingPostgres = !!PG_URL;

/** Settings for a fresh, isolated test database, plus env vars for child processes. */
function freshDatabase() {
  if (usingPostgres) {
    const schema = 'test_' + require('node:crypto').randomBytes(6).toString('hex');
    return {
      options: { databaseUrl: PG_URL, dbSchema: schema },
      env: { DATABASE_URL: PG_URL, DB_SCHEMA: schema },
      async cleanup() {
        const { Client } = require('pg');
        const c = new Client({ connectionString: PG_URL });
        await c.connect();
        try { await c.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } finally { await c.end(); }
      },
    };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-test-'));
  const dbPath = path.join(dir, 'test.db');
  return {
    options: { dbPath },
    env: { DB_PATH: dbPath },
    dbPath,
    async cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

/** Start the app on a random port with a fresh database. */
async function startServer(options = {}) {
  const store = freshDatabase();
  // Emails are kept in memory so tests can read them.
  const mailer = createMailer({ transport: 'memory', from: 'Planner <no-reply@planner.example>' });
  const app = await createApp({ ...store.options, loginLimit: 1000, mailer, appUrl: 'https://planner.example', ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    db: app.db,
    /** Database settings to pass to child processes (e.g. admin scripts). */
    dbEnv: store.env,
    dbOptions: store.options,
    /** Emails sent so far (waits for the background queue first). */
    async mail() { await app.mailIdle(); return mailer.sent; },
    async lastMailTo(to) { await app.mailIdle(); return [...mailer.sent].reverse().find((m) => m.to === to); },
    async close() {
      await app.close();
      await store.cleanup();
    },
  };
}

/** A tiny HTTP client that remembers its session cookie, like a browser. */
function client(base) {
  let cookie = '';
  async function request(method, url, { body, raw, headers = {} } = {}) {
    const init = { method, headers: { ...headers } };
    if (cookie) init.headers.cookie = cookie;
    if (raw !== undefined) init.body = raw;
    else if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetch(base + url, init);
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      cookie = pair.endsWith('=') ? '' : pair;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, headers: res.headers, json, text };
  }
  return {
    get: (u, o) => request('GET', u, o),
    post: (u, body, o) => request('POST', u, { body, ...o }),
    put: (u, body, o) => request('PUT', u, { body, ...o }),
    del: (u, o) => request('DELETE', u, o),
    request,
    get cookie() { return cookie; },
  };
}

/** Register a fresh user and return a signed-in client. */
async function signedIn(base, email = `runner-${Math.random().toString(36).slice(2, 10)}@example.com`) {
  const c = client(base);
  const r = await c.post('/api/register', { email, password: 'correct horse' });
  if (r.status !== 201) throw new Error('register failed: ' + r.text);
  return Object.assign(c, { user: r.json.user });
}

module.exports = { startServer, client, signedIn, usingPostgres, freshDatabase };

/**
 * Pull the visible text out of a PDF made by our writer: inflate each
 * content stream and collect the strings passed to Tj. Returns one string
 * per page, with each text run on its own line.
 */
function pdfText(buf) {
  const zlib = require('node:zlib');
  const pages = [];
  const src = buf.toString('latin1');
  const re = /<< \/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/g;
  let m;
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length;
    let data = buf.subarray(start, start + Number(m[1]));
    if (m[2]) data = zlib.inflateSync(data);
    const ops = data.toString('latin1');
    const runs = [];
    for (const t of ops.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)) {
      runs.push(t[1].replace(/\\(.)/g, '$1'));
    }
    pages.push(runs.join('\n'));
  }
  return pages;
}

/** Check a PDF's cross-reference table points at the right objects. */
function checkPdfStructure(buf) {
  const src = buf.toString('latin1');
  if (!src.startsWith('%PDF-1.4')) throw new Error('missing PDF header');
  if (!src.trimEnd().endsWith('%%EOF')) throw new Error('missing EOF marker');
  const startxref = Number(/startxref\n(\d+)\n%%EOF\s*$/.exec(src)[1]);
  if (src.slice(startxref, startxref + 4) !== 'xref') throw new Error('startxref is wrong');
  const lines = src.slice(startxref).split('\n');
  const count = Number(lines[1].split(' ')[1]);
  for (let i = 1; i < count; i++) {
    const offset = Number(lines[2 + i].slice(0, 10));
    if (!src.startsWith(`${i} 0 obj`, offset)) throw new Error(`xref entry ${i} is wrong`);
  }
  const pageCount = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(src)[1]);
  return { objects: count - 1, pages: pageCount };
}

module.exports.pdfText = pdfText;
module.exports.checkPdfStructure = checkPdfStructure;
