// Reset the LOCAL test database: drop + create the public schema, apply web/db/schema.sql and every file in
// web/db/migrations (sorted). URL from TEST_DATABASE_URL; refuses any host but 127.0.0.1 / localhost.
//   TEST_DATABASE_URL=postgres://user:pw@127.0.0.1:5432/eye_test node tests/live/testdb-reset.mjs
import { readFileSync, readdirSync } from 'node:fs';
import postgres from '../../web/node_modules/postgres/src/index.js';
const url = process.env.TEST_DATABASE_URL;
if (!url) { console.error('TEST_DATABASE_URL is not set.'); process.exit(2); }
let h; try { h = new URL(url).hostname; } catch { console.error('TEST_DATABASE_URL is not a URL.'); process.exit(2); }
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(h)) { console.error(`Refusing to reset a database on "${h}": only 127.0.0.1/localhost.`); process.exit(2); }
const DB = new URL('../../web/db/', import.meta.url).pathname;
const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await sql.unsafe(readFileSync(DB + 'schema.sql', 'utf8'));
  const migs = readdirSync(DB + 'migrations').filter((f) => f.endsWith('.sql')).sort();
  for (const f of migs) await sql.unsafe(readFileSync(DB + 'migrations/' + f, 'utf8'));
  console.log(`test db reset: schema.sql + ${migs.length} migrations`);
} catch (e) { console.error('reset failed:', e.message); process.exitCode = 1; } finally { await sql.end(); }
