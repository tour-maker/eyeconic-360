// Upload the catalogue images listed in the `images` table to the image server (Garage on the VPS).
// The local file for storage_key "previews/a/b.webp" is studio/catalogue/previews/a/b.webp.
//   node db/upload-images.mjs           dry run: what would be uploaded, which local files are missing
//   node db/upload-images.mjs --apply   uploads; skips files already there with the same size; resumable
// After each upload the size on the server is checked, the `bytes` column is filled in,
// and one image is fetched from the public URL to check the whole path.
import { readFile, stat } from 'node:fs/promises';
import { connect } from './client.mjs';
import { storage } from './storage.mjs';

const apply = process.argv.includes('--apply');
const root = new URL('../../studio/catalogue/', import.meta.url);
const local = (key) => new URL(key.split('/').map(encodeURIComponent).join('/'), root);

const sql = connect();
try {
  const rows = await sql`select distinct storage_key from images order by storage_key`;
  const keys = rows.map((r) => r.storage_key).filter((k) => !/^(https?:|data:|blob:)/.test(k));
  const files = [];
  const missing = [];
  for (const key of keys) {
    try { files.push({ key, bytes: (await stat(local(key))).size }); } catch { missing.push(key); }
  }
  const total = files.reduce((s, f) => s + f.bytes, 0);
  console.log(`${keys.length} image files in the database; ${files.length} found locally (${(total / 1e6).toFixed(1)} MB).`);
  if (missing.length) console.log(`Missing locally (${missing.length}):\n  ${missing.join('\n  ')}`);

  if (!apply) {
    try { const t = storage(); console.log(`Target: bucket ${t.bucket}, public ${t.publicUrl}`); }
    catch (e) { console.log(`Target not set yet: ${e.message}`); }
    console.log('\nDry run: nothing uploaded. Add --apply to upload.');
    process.exit(0);
  }
  const s3 = storage();
  console.log(`Target: bucket ${s3.bucket}, public ${s3.publicUrl}`);

  let uploaded = 0, skipped = 0, failed = 0;
  for (const [i, f] of files.entries()) {
    try {
      if ((await s3.size(f.key)) === f.bytes) { skipped++; }
      else {
        await s3.put(f.key, await readFile(local(f.key)));
        const got = await s3.size(f.key);
        if (got !== f.bytes) throw new Error(`size on server ${got}, local ${f.bytes}`);
        uploaded++;
      }
      await sql`update images set bytes = ${f.bytes} where storage_key = ${f.key} and bytes is distinct from ${f.bytes}`;
    } catch (e) {
      failed++;
      console.log(`  FAILED ${f.key}: ${e.message}`);
    }
    if ((i + 1) % 25 === 0 || i === files.length - 1) console.log(`  ${i + 1}/${files.length}`);
  }
  console.log(`Uploaded ${uploaded}, already there ${skipped}, failed ${failed}.`);

  if (files.length) {
    const url = s3.url(files[0].key);
    const res = await fetch(url);
    const ok = res.ok && (await res.arrayBuffer()).byteLength === files[0].bytes;
    console.log(`Public check ${url}: ${ok ? 'OK' : `FAILED (HTTP ${res.status})`}`);
    if (!ok) process.exitCode = 1;
  }
  if (failed) process.exitCode = 1;
} finally {
  await sql.end();
}
