// Catalogue publisher: keeps the visitor files equal to the database, so the site and the admin read the same catalogue.
//   startPublisher(sql, { root, everyMs })   checks now and every 30 s (the VPS server starts it when DATABASE_URL is set)
//   publishOnce(sql, state, root)            one check; returns 'unchanged' | 'empty' | 'same' | 'written'
// A check reads only the settings row "_rev" (bumped by every save and by db/import.mjs --apply). When it moved, the
// dataset is built from the database and written to both files (studio/catalogue and web/public/studio/catalogue,
// relative to root = the web/ folder) if their content differs. Writes are atomic (tmp + rename). An empty catalogue
// is never written.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { readDataset } from './sync.mjs';

export const catalogueFiles = (root = process.cwd()) => [
  resolve(root, '..', 'studio', 'catalogue', 'dataset.json'),
  resolve(root, 'public', 'studio', 'catalogue', 'dataset.json'),
];

export async function currentRev(sql) {
  const r = await sql`select value from settings where key = '_rev'`;
  return r.length ? Number(r[0].value) : 0;
}

async function writeAtomic(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, text);
  await rename(tmp, file);
}

export async function publishOnce(sql, state = {}, root = process.cwd()) {
  const rev = await currentRev(sql);
  if (state.rev === rev) return 'unchanged';
  const { dataset } = await readDataset(sql);
  if (!dataset.categories?.length) return 'empty'; // never publish an empty catalogue (state not updated: retry next tick)
  const text = JSON.stringify(dataset, null, 2) + '\n';
  const written = [];
  for (const f of catalogueFiles(root)) {
    let have = null;
    try { have = await readFile(f, 'utf8'); } catch { /* missing: write it */ }
    if (have === text) continue;
    await writeAtomic(f, text);
    written.push(f);
  }
  state.rev = rev;
  if (written.length) console.log(`${new Date().toISOString()} catalogue published: rev ${rev}, ${dataset.categories.length} categories -> ${written.join(', ')}`);
  return written.length ? 'written' : 'same';
}

export function startPublisher(sql, { root = process.cwd(), everyMs = 30_000 } = {}) {
  const state = {};
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await publishOnce(sql, state, root); } catch (e) { console.error('catalogue publish:', e?.message ?? e); } finally { busy = false; }
  };
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return { state, tick, stop: () => clearInterval(timer) };
}
