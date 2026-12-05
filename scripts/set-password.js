'use strict';
/*
 * For administrators: give someone a new temporary password, for example
 * when they can't get reset emails (a mistyped address, or no email set up).
 *
 *   npm run set-password -- <email>
 *
 * Prints a random temporary password, signs the person out everywhere and
 * cancels any reset links. Uses the same database as the server: Postgres
 * if DATABASE_URL is set, otherwise the SQLite file at DB_PATH.
 */
const path = require('node:path');
const crypto = require('node:crypto');
const { openDatabase } = require('../db');

async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error('Usage: npm run set-password -- <email>');
    process.exit(1);
  }
  const db = await openDatabase({
    url: process.env.DATABASE_URL || undefined,
    schema: process.env.DB_SCHEMA || undefined,
    file: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'planner.db'),
  });
  try {
    const user = await db.get('SELECT id, email FROM users WHERE lower(email) = lower(?)', [email]);
    if (!user) {
      console.error(`No account for "${email}"`);
      process.exitCode = 1;
      return;
    }
    const temp = crypto.randomBytes(9).toString('base64url');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(temp, salt, 64).toString('hex');
    await db.run('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?', [hash, salt, user.id]);
    await db.run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    await db.run("DELETE FROM tokens WHERE user_id = ? AND kind = 'reset'", [user.id]);
    console.log(`Temporary password for ${user.email}: ${temp}`);
    console.log('Ask them to sign in and change it on the Account page.');
  } finally {
    await db.close();
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
