// Copy dataset.json into the Supabase tables (web/db/schema.sql must have been run first).
//   node db/import.mjs                    dry run: checks the conversion, prints what would be saved
//   node db/import.mjs --apply            saves; refuses if the catalogue tables already hold data
//   node db/import.mjs --apply --replace  empties the catalogue tables first (leads are never touched)
//   node db/import.mjs <file> ...         another dataset.json (default: studio/catalogue/dataset.json)
// Everything is saved in one transaction: either all of it or nothing.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { toRows, fromRows, TABLES } from './mapping.mjs';
import { connect } from './client.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const replace = args.includes('--replace');
const file = args.find((a) => !a.startsWith('--')) ?? new URL('../../studio/catalogue/dataset.json', import.meta.url);

const dataset = JSON.parse(readFileSync(file, 'utf8'));
const rows = toRows(dataset);

// the same check as tests/db-roundtrip.mjs: refuse to save a conversion that loses anything
const norm = (x) => Array.isArray(x) ? x.map(norm)
  : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort()
    .filter((k) => x[k] !== undefined && x[k] !== false && !(k === 'archivedColours' && x[k].length === 0)).map((k) => [k, norm(x[k])]))
  : x;
if (!isDeepStrictEqual(norm(fromRows(JSON.parse(JSON.stringify(rows)))), norm(dataset))) {
  console.error('The conversion does not give back the same dataset. Nothing saved. Run: node ../tests/db-roundtrip.mjs');
  process.exit(1);
}

console.log('Rows to save:');
for (const t of TABLES) console.log(`  ${t.padEnd(16)} ${rows[t].length}`);
if (!apply) { console.log('\nDry run: nothing saved. Add --apply to save.'); process.exit(0); }

const JSONB = { categories: ['additional_info'], types: ['additional_info'], variants: ['additional_info'],
  colours: ['additional_info'], variant_options: ['additional_info'], settings: ['value'] };

const sql = connect();
try {
  await sql.begin(async (tx) => {
    const counts = await tx`select (select count(*) from categories)::int as c, (select count(*) from images)::int as i`;
    if ((counts[0].c || counts[0].i) && !replace) throw new Error('The catalogue tables already hold data. Add --replace to empty them first.');
    const oldRev = Number((await tx`select value from settings where key = '_rev'`)[0]?.value ?? 0);
    if (replace) await tx.unsafe(`truncate ${TABLES.join(', ')} restart identity cascade`);
    for (const t of TABLES) {
      const list = rows[t].map((r) => {
        const out = { ...r };
        for (const k of JSONB[t] ?? []) out[k] = tx.json(r[k]);
        return out;
      });
      for (let i = 0; i < list.length; i += 1000) await tx`insert into ${tx(t)} ${tx(list.slice(i, i + 1000))}`;
      console.log(`  saved ${t}`);
    }
    // a new revision (always above the old one, even after --replace emptied settings): the VPS server's
    // catalogue publisher sees it within 30 s and rewrites the visitor files from the database
    await tx`insert into settings (key, value) values ('_rev', ${tx.json(oldRev + 1)})
             on conflict (key) do update set value = excluded.value, updated_at = now()`;
    console.log(`  revision ${oldRev + 1}`);
  });
  console.log('Done.');
} catch (e) {
  console.error('Nothing saved:', e.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
