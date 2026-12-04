// Creates server/.env, the database and its tables, and upgrades older data. Safe to run again at any time.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');

if (!fs.existsSync(envFile)) {
  fs.writeFileSync(envFile, example.replace('JWT_SECRET=change-me', `JWT_SECRET=${crypto.randomBytes(48).toString('hex')}`));
  console.log('Created server/.env');
}
let envText = fs.readFileSync(envFile, 'utf8');
if (!/^ENCRYPTION_KEY=[0-9a-f]{64}\s*$/im.test(envText)) {
  const line = `ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`;
  envText = /^ENCRYPTION_KEY=.*$/m.test(envText)
    ? envText.replace(/^ENCRYPTION_KEY=.*$/m, line)
    : `${envText.trimEnd()}\n\n# Keep a safe copy: if this key is lost, encrypted content can't be read again.\n${line}\n`;
  fs.writeFileSync(envFile, envText);
  console.log('Added an encryption key to server/.env');
}
dotenv.config({ path: envFile, quiet: true });

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME = 'flowpost' } = process.env;
const connection = { host: DB_HOST, port: Number(DB_PORT || 5432), user: DB_USER, password: DB_PASSWORD };

function fail(err) {
  console.error(`\nCould not set up the database: ${err.message}`);
  if (err.code === '28P01') {
    console.error('The password is wrong. Open server/.env, set DB_PASSWORD to your PostgreSQL password, and run "npm run setup" again.\n');
  } else if (err.code === 'ECONNREFUSED') {
    console.error('PostgreSQL is not running, or it is on a different port. Start it, check DB_PORT in server/.env, and run "npm run setup" again.\n');
  }
  process.exit(1);
}

try {
  const admin = new pg.Client({ ...connection, database: 'postgres' });
  await admin.connect();
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
  if (!rowCount) {
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(DB_NAME)}`);
    console.log(`Created database "${DB_NAME}"`);
  }
  await admin.end();

  const db = new pg.Client({ ...connection, database: DB_NAME });
  await db.connect();
  await db.query(fs.readFileSync(path.join(root, 'src', 'schema.sql'), 'utf8'));
  await db.end();

  const { encryptExisting } = await import('../src/migrate.js');
  const { pool } = await import('../src/db.js');
  const changed = await encryptExisting();
  if (changed) console.log(`Encrypted ${changed} existing posts and replies.`);
  await pool.end();
  console.log('Database is ready.');
} catch (err) {
  fail(err);
}
