// Saving through web/db/sync.mjs changes only what changed, keeps ids, and refuses stale saves.
// Needs an EMPTY test database with web/db/schema.sql applied (never the real one):
//   DATABASE_URL=postgres://... node tests/db-sync.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { connect } from '../web/db/client.mjs';
import { saveDataset, readDataset } from '../web/db/sync.mjs';

const original = JSON.parse(readFileSync(new URL('../studio/catalogue/dataset.json', import.meta.url), 'utf8'));
const sql = connect();
const norm = (x) => Array.isArray(x) ? x.map(norm)
  : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== undefined && x[k] !== false && !(k === 'preview' && x[k] === '') && !(k === 'archivedColours' && x[k].length === 0)).map((k) => [k, norm(x[k])])) : x;
try {
  assert.equal((await sql`select count(*)::int c from categories`)[0].c, 0, 'test database must be empty');
  let r = await saveDataset(sql, original, null);
  console.log('first save', r);
  let { dataset, rev } = await readDataset(sql);
  assert.deepEqual(norm(dataset), norm(original)); assert.equal(rev, r.rev);

  r = await saveDataset(sql, original, rev);
  assert.deepEqual([r.inserted, r.updated, r.deleted, r.rev], [0, 0, 0, rev], 'saving the same data must change nothing');
  console.log('no-op save: nothing written');

  const d = structuredClone(original);
  const tile = d.categories[0].types[0], v0 = tile.variants[0];
  const idBefore = (await sql`select id from variants where slug = ${v0.id}`)[0].id;
  v0.name = 'Renamed variant';                                              // edit
  v0.palette.push({ id: 'new_colour', name: 'New colour', hex: '#112233' }); // add colour
  v0.palette.shift();                                                        // delete colour
  tile.variants.push({ id: 'brand-new', name: 'Brand new', spec: 's', preview: '', palette: [], libraries: [], options: { finish: [] },
    fields: { size: { L: 800, W: 1600 }, price: 99, brand: 'Kajaria' } });   // add variant with size + brand
  const gone = d.categories[1].types.pop();                                  // delete a type (and its variants)
  d.objectMap = Object.fromEntries(Object.entries(d.objectMap).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([, t]) => t !== gone.id))]));
  r = await saveDataset(sql, d, rev);
  console.log('edit save', r);
  assert.ok(r.inserted > 0 && r.updated > 0 && r.deleted > 0 && r.rev === rev + 1);
  const row = (await sql`select id, name, sub_name, price from variants where slug = 'brand-new'`)[0];
  assert.equal(row.sub_name, '800 x 1600'); assert.equal(Number(row.price), 99);
  assert.equal((await sql`select id from variants where slug = ${v0.id} and name = 'Renamed variant'`)[0].id, idBefore, 'id must not change on edit');
  assert.equal((await sql`select count(*)::int c from brands where name = 'Kajaria'`)[0].c, 1);
  ({ dataset, rev } = await readDataset(sql));
  const want = norm(d);
  assert.deepEqual(norm(dataset).categories, want.categories); assert.deepEqual(norm(dataset).objectMap, want.objectMap);

  await assert.rejects(saveDataset(sql, original, rev - 1), (e) => e.status === 409);
  console.log('stale save refused (409)');

  await sql`update variants set product_id = 'SKU-1' where slug = 'brand-new'`;  // set outside the admin
  d.categories[0].types[0].variants.find((v) => v.id === 'brand-new').spec = 'changed';
  await saveDataset(sql, d, rev);
  assert.equal((await sql`select product_id from variants where slug = 'brand-new'`)[0].product_id, 'SKU-1', 'product_id must survive an admin save');
  console.log('All sync checks passed.');
} finally { await sql.end(); }
