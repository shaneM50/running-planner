'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { toPgParams, pgConnectionString, openDatabase, describeDatabase } = require('../db');
const { freshDatabase, usingPostgres } = require('./helpers');

describe('Postgres helpers', () => {
  test('turns ? placeholders into $1, $2…', () => {
    assert.equal(toPgParams('SELECT * FROM t WHERE a = ? AND b = ?'), 'SELECT * FROM t WHERE a = $1 AND b = $2');
    assert.equal(toPgParams('SELECT 1'), 'SELECT 1');
  });

  test('removes channel_binding from Neon connection strings and keeps everything else', () => {
    const neon = 'postgresql://neondb_owner:p%40ss@ep-cool-name-a1b2c3-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
    const out = pgConnectionString(neon);
    assert.ok(!out.includes('channel_binding'));
    assert.match(out, /sslmode=require/);
    assert.match(out, /^postgresql:\/\/neondb_owner:p%40ss@ep-cool-name-a1b2c3-pooler\.eu-central-1\.aws\.neon\.tech\/neondb\?/);
    assert.equal(pgConnectionString('postgres://u:p@localhost/db'), 'postgres://u:p@localhost/db');
    assert.equal(pgConnectionString('not a url'), 'not a url');
  });
});

describe('the database interface (runs on SQLite, or Postgres when TEST_DATABASE_URL is set)', () => {
  async function withDb(fn) {
    const store = freshDatabase();
    const o = store.options;
    const db = await openDatabase({ url: o.databaseUrl, schema: o.dbSchema, file: o.dbPath });
    try { await fn(db); } finally { await db.close(); await store.cleanup(); }
  }

  test('creates the tables and loads the built-in workouts', () => withDb(async (db) => {
    const { n } = await db.get('SELECT COUNT(*) AS n FROM exercises WHERE owner_id IS NULL');
    assert.equal(n, require('../exercises.seed').length);
    assert.equal(typeof n, 'number', 'counts come back as numbers on both databases');
    assert.equal(db.kind, usingPostgres ? 'postgres' : 'sqlite');
    assert.match(describeDatabase(db), usingPostgres ? /Postgres/ : /SQLite/);
    assert.ok(!describeDatabase(db).includes('@'), 'never prints the connection string');
  }));

  test('INSERT … RETURNING gives back numeric ids, and big timestamps survive', () => withDb(async (db) => {
    const now = Date.now();
    const row = await db.get("INSERT INTO users (email, pass_hash, salt, created_at) VALUES (?, 'h', 's', ?) RETURNING id", ['a@example.com', now]);
    assert.equal(typeof row.id, 'number');
    const back = await db.get('SELECT created_at FROM users WHERE id = ?', [row.id]);
    assert.equal(back.created_at, now);
  }));

  test('email uniqueness ignores letter case, and the error is recognised', () => withDb(async (db) => {
    await db.run("INSERT INTO users (email, pass_hash, salt, created_at) VALUES ('Case@Example.com', 'h', 's', 0)");
    await assert.rejects(
      db.run("INSERT INTO users (email, pass_hash, salt, created_at) VALUES ('case@example.COM', 'h', 's', 0)"),
      (err) => db.isUniqueViolation(err),
    );
  }));

  test('run reports how many rows changed', () => withDb(async (db) => {
    const r = await db.run("UPDATE exercises SET summary = summary WHERE slug = 'tempo-run'");
    assert.equal(r.changes, 1);
    assert.equal((await db.run("DELETE FROM exercises WHERE slug = 'nope'")).changes, 0);
  }));

  test('transactions roll back on error', () => withDb(async (db) => {
    await assert.rejects(db.transaction(async (tx) => {
      await tx.run("UPDATE exercises SET name = 'Temporary' WHERE slug = 'tempo-run'");
      throw new Error('boom');
    }), /boom/);
    assert.equal((await db.get("SELECT name FROM exercises WHERE slug = 'tempo-run'")).name, 'Tempo run');
  }));

  test('deleting a user removes their data (foreign keys cascade)', () => withDb(async (db) => {
    const { id } = await db.get("INSERT INTO users (email, pass_hash, salt, created_at) VALUES ('x@example.com', 'h', 's', 0) RETURNING id");
    await db.run("INSERT INTO plans (user_id, data, updated_at) VALUES (?, '{}', 0)", [id]);
    await db.run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('t', ?, 0)", [id]);
    await db.run('DELETE FROM users WHERE id = ?', [id]);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM plans')).n, 0);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM sessions')).n, 0);
  }));

  test('opening again is harmless: no duplicate workouts, edits to built-ins restored', () => withDb(async (db) => {
    await db.run("UPDATE exercises SET name = 'Changed' WHERE slug = 'tempo-run'");
    const store = { url: db.kind === 'postgres' ? process.env.TEST_DATABASE_URL : undefined, schema: db.schema, file: db.file };
    await (await openDatabase(store)).close();
    assert.equal((await db.get("SELECT name FROM exercises WHERE slug = 'tempo-run'")).name, 'Tempo run');
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM exercises')).n, require('../exercises.seed').length);
  }));
});

describe('Postgres connection problems', { skip: !usingPostgres && 'needs TEST_DATABASE_URL' }, () => {
  test('a wrong password fails clearly instead of hanging', async () => {
    const u = new URL(process.env.TEST_DATABASE_URL);
    u.password = 'definitely-wrong';
    await assert.rejects(openDatabase({ url: u.toString() }));
  });
});

test('a missing pg package gives a helpful message', { skip: usingPostgres && 'pg is installed' }, async () => {
  let installed = true;
  try { require.resolve('pg'); } catch { installed = false; }
  if (installed) return; // can't simulate here
  await assert.rejects(openDatabase({ url: 'postgres://u:p@localhost/db' }), /npm install/);
});
