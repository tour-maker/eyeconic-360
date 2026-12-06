// The catalogue publisher (web/db/publish.mjs) keeps both dataset.json files equal to the database.
// Needs an EMPTY test database with web/db/schema.sql applied (never the real one):
//   DATABASE_URL=postgres://... node tests/catalogue-publish.mjs
// Files are written in a temp folder, never in the repo.
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, statSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { connect } from '../web/db/client.mjs';
import { saveDataset, readDataset } from '../web/db/sync.mjs';
import { publishOnce, startPublisher, catalogueFiles, currentRev } from '../web/db/publish.mjs';

const original = JSON.parse(readFileSync(new URL('../studio/catalogue/dataset.json', import.meta.url), 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'eye-publish-'));
const root = join(tmp, 'web');
mkdirSync(root);
const files = catalogueFiles(root);
const sql = connect();
const textOf = async () => JSON.stringify((await readDataset(sql)).dataset, null, 2) + '\n';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// the files contain `re` within a few ticks (reading the catalogue over a remote test database takes a moment)
const until = async (re) => { for (let i = 0; i < 100 && !files.every((f) => existsSync(f) && re.test(readFileSync(f, 'utf8'))); i++) await wait(150); for (const f of files) assert.match(readFileSync(f, 'utf8'), re); };
let pub;
try {
  assert.equal((await sql`select count(*)::int c from categories`)[0].c, 0, 'test database must be empty');

  // empty database: nothing is ever written
  const state = {};
  assert.equal(await publishOnce(sql, state, root), 'empty');
  assert.ok(files.every((f) => !existsSync(f)), 'empty catalogue must not be written');
  console.log('ok  empty database: no file written');

  // a save is published (both files, same text as the database gives back)
  await saveDataset(sql, original, null);
  assert.equal(await publishOnce(sql, state, root), 'written');
  const want = await textOf();
  for (const f of files) assert.equal(readFileSync(f, 'utf8'), want);
  console.log('ok  save -> both files written');

  // same revision: no work; forced re-check with identical content: no write
  const mtimes = files.map((f) => statSync(f).mtimeMs);
  assert.equal(await publishOnce(sql, state, root), 'unchanged');
  delete state.rev;
  assert.equal(await publishOnce(sql, state, root), 'same');
  assert.deepEqual(files.map((f) => statSync(f).mtimeMs), mtimes, 'identical content must not be rewritten');
  console.log('ok  identical content -> no write');

  // the running publisher picks up an admin save within one tick
  pub = startPublisher(sql, { root, everyMs: 150 });
  await wait(300);
  const d = structuredClone(original);
  d.categories[0].types[0].variants[0].name = 'Published by the tick';
  const { rev } = await readDataset(sql);
  await saveDataset(sql, d, rev);
  await until(/Published by the tick/);
  console.log('ok  saveDataset -> files rewritten within one tick');

  // db/import.mjs --apply bumps the revision (also with --replace), so the publisher rewrites the files
  const before = await currentRev(sql);
  const d2 = structuredClone(original);
  d2.categories[0].types[0].variants[0].name = 'Imported by hand';
  const file = join(tmp, 'import.json');
  writeFileSync(file, JSON.stringify(d2));
  execFileSync('node', [new URL('../web/db/import.mjs', import.meta.url).pathname, file, '--apply', '--replace'], { env: process.env, stdio: 'pipe' });
  const after = await currentRev(sql);
  assert.ok(after > before, `import must bump _rev (${before} -> ${after})`);
  await until(/Imported by hand/);
  console.log(`ok  import --apply --replace bumps rev ${before} -> ${after}, files rewritten`);

  // a database emptied by mistake is never published
  pub.stop();
  await wait(3000); // let a tick still running finish
  const kept = readFileSync(files[0], 'utf8');
  await sql`truncate variant_options, colours, variants, types, categories restart identity cascade`;
  await sql`update settings set value = ${sql.json(after + 1)} where key = '_rev'`;
  const s2 = {};
  assert.equal(await publishOnce(sql, s2, root), 'empty');
  assert.equal(readFileSync(files[0], 'utf8'), kept);
  console.log('ok  emptied database -> files kept');
  console.log('catalogue-publish: all passed');
} finally {
  pub?.stop();
  await sql.end();
  rmSync(tmp, { recursive: true, force: true });
}
