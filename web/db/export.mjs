// Build dataset.json from the database (what Publish will do).
//   node db/export.mjs              prints a summary and compares with studio/catalogue/dataset.json
//   node db/export.mjs <out.json>   also writes the result to that file
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fromRows, TABLES } from './mapping.mjs';
import { connect } from './client.mjs';

export async function readRows(sql) {
  const rows = {};
  for (const t of TABLES) rows[t] = await sql`select * from ${sql(t)}`;
  return rows;
}

const sql = connect();
try {
  const dataset = fromRows(await readRows(sql));
  const out = process.argv[2];
  if (out) { writeFileSync(out, JSON.stringify(dataset, null, 2) + '\n'); console.log(`Wrote ${out}`); }
  const norm = (x) => Array.isArray(x) ? x.map(norm)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort()
      .filter((k) => x[k] !== undefined && x[k] !== false && !(k === 'archivedColours' && x[k].length === 0)).map((k) => [k, norm(x[k])]))
    : x;
  const current = JSON.parse(readFileSync(new URL('../../studio/catalogue/dataset.json', import.meta.url), 'utf8'));
  console.log(`${dataset.categories.length} categories.`,
    isDeepStrictEqual(norm(dataset), norm(current)) ? 'Same as studio/catalogue/dataset.json.' : 'Differs from studio/catalogue/dataset.json (edited in the database since the import).');
} finally {
  await sql.end();
}
