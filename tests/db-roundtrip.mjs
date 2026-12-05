// dataset.json -> database rows -> dataset.json must give back the same catalogue.
// No database needed: the rows go through JSON (as Postgres returns them; numeric columns as strings).
// Also checks that size / thickness / price / brand land in their own columns and the sub-name rule.
// Run: node tests/db-roundtrip.mjs [path/to/dataset.json]
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { toRows, fromRows, TABLES } from '../web/db/mapping.mjs';

const file = process.argv[2] ?? new URL('../studio/catalogue/dataset.json', import.meta.url);
const original = JSON.parse(readFileSync(file, 'utf8'));

// The visitor app reads a missing flag as false and a missing archivedColours as none.
const norm = (x) => {
  if (Array.isArray(x)) return x.map(norm);
  if (x && typeof x === 'object')
    return Object.fromEntries(Object.keys(x).sort()
      .filter((k) => x[k] !== undefined && x[k] !== false && !(k === 'archivedColours' && x[k].length === 0))
      .map((k) => [k, norm(x[k])]));
  return x;
};
const NUMERIC = ['size_l', 'size_b', 'size_h', 'thickness_mm', 'price'];
const asFromPostgres = (rows) => {
  const r = JSON.parse(JSON.stringify(rows));
  for (const v of r.variants) for (const k of NUMERIC) if (v[k] !== null) v[k] = String(v[k]);
  return r;
};
// what the schema's generated sub_name column computes
const subName = (v) => {
  const n = (x) => String(Number(x));
  if (v.size_l !== null && v.size_b !== null && v.size_h !== null) return `${n(v.size_l)} x ${n(v.size_b)} x ${n(v.size_h)}`;
  if (v.size_l !== null && v.size_b !== null) return `${n(v.size_l)} x ${n(v.size_b)}`;
  if (v.size_l !== null) return `${n(v.size_l)} mm`;
  return null;
};

// 1. the real dataset
const rows = toRows(original);
assert.deepEqual(norm(fromRows(asFromPostgres(rows))), norm(original), 'round trip changed the dataset');
console.log('Real dataset: round trip identical.');
console.log(Object.fromEntries(TABLES.map((t) => [t, rows[t].length])));

// 2. a copy with field values filled in, to check the columns
const d = structuredClone(original);
const find = (typeId) => d.categories.flatMap((c) => [...c.types, ...c.archived]).find((t) => t.id === typeId);
const tile = find('vitrified-tile').variants[0];
tile.fields = { size: { L: 600, W: 600 }, thickness: 9, price: 450, brand: 'Test brand', notes: 'kept in additional_info' };
const sofa = find('sofa').variants[0];
sofa.fields = { size: { L: 210, D: 90, H: 85 }, brand: 'test BRAND' }; // sofa sizes are in cm
const r2 = toRows(d);
const vt = r2.variants.find((v) => v.slug === tile.id && r2.types.find((t) => t.id === v.type_id).slug === 'vitrified-tile');
const vs = r2.variants.find((v) => v.slug === sofa.id && r2.types.find((t) => t.id === v.type_id).slug === 'sofa');
assert.deepEqual([vt.size_l, vt.size_b, vt.size_h, vt.thickness_mm, vt.price], [600, 600, null, 9, 450]);
assert.equal(subName(vt), '600 x 600');
assert.deepEqual([vs.size_l, vs.size_b, vs.size_h], [2100, 900, 850], 'cm must be stored as mm');
assert.equal(subName(vs), '2100 x 900 x 850');
assert.equal(r2.brands.length, 1, 'brand names that differ only in case are one brand');
assert.equal(vt.brand_id, vs.brand_id);
assert.deepEqual(vt.additional_info.fields, { notes: 'kept in additional_info' });
sofa.fields.brand = 'Test brand'; // merged into the first spelling
assert.deepEqual(norm(fromRows(asFromPostgres(r2))), norm(d),'round trip with field values changed the dataset');
console.log('Size, thickness, price and brand columns: correct; round trip identical.');
