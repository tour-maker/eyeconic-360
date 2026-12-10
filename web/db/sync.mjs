// Save a whole dataset (what the admin sends) into the tables as the few records that changed.
//   loadRows(sql)                    all rows (what Publish and the admin's GET read)
//   readDataset(sql)                 { dataset, rev }
//   saveDataset(sql, dataset, rev)   inserts, updates and deletes only what differs, in one transaction;
//                                    throws {status: 409} if `rev` is not the current revision (someone saved meanwhile)
// Revision: settings row "_rev", +1 on every save that changes something.
import { isDeepStrictEqual } from 'node:util';
import { toRows, fromRows, keyIndex } from './mapping.mjs';

export const ORDER = ['images', 'brands', 'categories', 'types', 'variants', 'colours', 'variant_options', 'settings'];
const PK = (t) => (t === 'settings' ? 'key' : 'id');
const JSONB = { categories: ['additional_info'], types: ['additional_info'], variants: ['additional_info'],
  colours: ['additional_info'], variant_options: ['additional_info'], settings: ['value'] };
const NUMERIC = { variants: ['size_l', 'size_b', 'size_h', 'thickness_mm', 'price'], images: ['cost'] };

export async function loadRows(sql) {
  const rows = {};
  for (const t of ORDER) rows[t] = await sql`select * from ${sql(t)}`;
  return rows;
}

const revOf = (rows) => Number(rows.settings.find((s) => s.key === '_rev')?.value ?? 0);

export async function readDataset(sql) {
  const rows = await loadRows(sql);
  return { dataset: fromRows(rows), rev: revOf(rows) };
}

const same = (table, want, have) => Object.keys(want).every((k) => {
  let a = want[k], b = have[k];
  if (NUMERIC[table]?.includes(k)) { a = a === null ? null : Number(a); b = b === null || b === undefined ? null : Number(b); }
  return isDeepStrictEqual(a ?? null, b ?? null);
});

// A save that removes this many products at once is refused: it nearly always means the dataset it was given is old or
// partial (that is how most of the catalogue was lost once). A script that really means it passes allowBulkDelete.
export const MAX_REMOVED_PRODUCTS = 100;

export async function saveDataset(sql, dataset, rev, { allowBulkDelete = false } = {}) {
  return sql.begin(async (tx) => {
    await tx`insert into settings (key, value) values ('_rev', '0'::jsonb) on conflict (key) do nothing`;
    await tx`select 1 from settings where key = '_rev' for update`;
    const have = await loadRows(tx);
    const current = revOf(have);
    if (rev !== undefined && rev !== null && Number(rev) !== current)
      throw Object.assign(new Error('Someone else saved the catalogue after you opened it. Reload the page, then make your change again.'), { status: 409 });

    const next = toRows(dataset, keyIndex(have));
    const stats = { inserted: 0, updated: 0, deleted: 0 };
    const enc = (t, r) => { const o = { ...r }; for (const k of JSONB[t] ?? []) if (k in o) o[k] = tx.json(o[k]); return o; };

    // owned images that no item points to any more
    const ownedBefore = new Set([...keyIndex(have)].filter(([k]) => k.endsWith('#img')).map(([, id]) => id));
    const imagesNow = new Set(next.images.map((i) => i.id));

    for (const t of ORDER) {
      const pk = PK(t);
      const old = new Map(have[t].map((r) => [r[pk], r]));
      const add = [];
      for (const r of next[t]) {
        const o = old.get(r[pk]);
        if (!o) add.push(r);
        else if (!same(t, r, o)) {
          const changed = Object.fromEntries(Object.entries(r).filter(([k]) => k !== pk && !same(t, { [k]: r[k] }, o)));
          await tx`update ${tx(t)} set ${tx(enc(t, changed))} where ${tx(pk)} = ${r[pk]}`;
          stats.updated++;
        }
      }
      for (let i = 0; i < add.length; i += 500) await tx`insert into ${tx(t)} ${tx(add.slice(i, i + 500).map((r) => enc(t, r)))}`;
      stats.inserted += add.length;
    }
    for (const t of [...ORDER].reverse()) {
      if (t === 'brands') continue;              // brands made by hand stay
      const pk = PK(t);
      const keep = new Set(next[t].map((r) => r[pk]));
      let gone = have[t].filter((r) => !keep.has(r[pk])).map((r) => r[pk]);
      if (t === 'images') gone = gone.filter((id) => ownedBefore.has(id) && !imagesNow.has(id));
      if (t === 'settings') gone = gone.filter((k) => !k.startsWith('_'));
      if (t === 'variants' && gone.length > MAX_REMOVED_PRODUCTS && !allowBulkDelete)   // throwing undoes the whole save
        throw Object.assign(new Error(`This save would remove ${gone.length} products, so nothing was saved. Reload the page and try again. To really remove that many, do it in smaller steps (up to ${MAX_REMOVED_PRODUCTS} at a time).`), { status: 422 });
      if (gone.length) { await tx`delete from ${tx(t)} where ${tx(pk)} in ${tx(gone)}`; stats.deleted += gone.length; }
    }
    const changed = stats.inserted + stats.updated + stats.deleted > 0;
    const newRev = changed ? current + 1 : current;
    if (changed) await tx`update settings set value = ${tx.json(newRev)} where key = '_rev'`;
    return { rev: newRev, ...stats };
  });
}
