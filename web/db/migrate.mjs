// Run one migration file from db/migrations against DATABASE_URL.
//   node db/migrate.mjs 001_storage_key.sql
import { readFileSync } from 'node:fs';
import { connect } from './client.mjs';

const name = process.argv[2];
if (!name) { console.error('Usage: node db/migrate.mjs <file in db/migrations>'); process.exit(1); }
const sql = connect();
try {
  await sql.unsafe(readFileSync(new URL(`./migrations/${name}`, import.meta.url), 'utf8'));
  console.log(`Applied ${name}.`);
} finally {
  await sql.end();
}
