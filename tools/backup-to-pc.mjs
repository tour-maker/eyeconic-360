// Copy the live database and every stored image to a folder on this PC. READ-ONLY on the live system.
//   node --env-file=web/.env tools/backup-to-pc.mjs <folder outside the project>
// db/<table>.jsonl (one row per line, one consistent snapshot) + images/<key>. The backup holds visitors' personal data: keep it private.
import { createRequire } from 'node:module';
import { createWriteStream, mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { connect } from '../web/db/client.mjs';
const require = createRequire(new URL('../web/package.json', import.meta.url));
const { S3Client, ListObjectsV2Command, GetObjectCommand } = require('@aws-sdk/client-s3');

const OUT = resolve(process.argv[2] ?? '');
if (!process.argv[2]) { console.error('Give a folder for the backup.'); process.exit(1); }
mkdirSync(join(OUT, 'db'), { recursive: true });

// ---- database ----
const sql = connect(), counts = {};
await sql.begin('isolation level repeatable read read only', async (t) => {
  const tables = await t`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  for (const { table_name: name } of tables) {
    const out = createWriteStream(join(OUT, 'db', `${name}.jsonl`));
    let n = 0;
    await t`select row_to_json(x)::text as j from ${t(name)} x`.cursor(1000, async (rows) => { for (const r of rows) out.write(r.j + '\n'); n += rows.length; });
    await new Promise((ok) => out.end(ok));
    counts[name] = n;
  }
  // the launch checklist's look-before-changing questions
  const [c] = await t`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'admin_users_role_check'`;
  const bound = await t`select count(*)::int as n from admin_users where role = 'admin' and disabled_at is null and showroom_id is not null and showroom_id <> 'agneya'`.catch(() => [{ n: null }]);
  console.log('role check:', c?.def);
  console.log('workspace admins (not 360Eye):', bound[0].n);
});
await sql.end();
console.log('tables:', JSON.stringify(counts));

// ---- images ----
const s3 = new S3Client({ endpoint: process.env.S3_ENDPOINT, region: process.env.S3_REGION || 'garage', forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY } });
const Bucket = process.env.S3_BUCKET, keys = [];
for (let token; ;) {
  const r = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken: token }));
  keys.push(...(r.Contents ?? []).map((o) => ({ key: o.Key, size: o.Size })));
  if (!r.IsTruncated) break;
  token = r.NextContinuationToken;
}
console.log(`images to copy: ${keys.length}, ${(keys.reduce((a, k) => a + k.size, 0) / 1e6).toFixed(0)} MB`);
const failed = [];
let next = 0, done = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (next < keys.length) {
    const { key, size } = keys[next++];
    const file = resolve(OUT, 'images', ...key.split('/').map((p) => p.replace(/[<>:"\\|?*\x00-\x1f]/g, '_')));
    try {
      if (!file.startsWith(join(OUT, 'images') + sep)) throw new Error('key leaves the folder');
      if (!(existsSync(file) && statSync(file).size === size)) {
        const body = await (await s3.send(new GetObjectCommand({ Bucket, Key: key }))).Body.transformToByteArray();
        if (body.length !== size) throw new Error(`short read ${body.length}/${size}`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
      }
      done++;
    } catch (e) { failed.push({ key, error: e.message }); }
  }
}));
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ taken: new Date().toISOString(), tables: counts, images: keys.length, imagesCopied: done, failed, keys }, null, 1));
console.log(`images copied: ${done}/${keys.length}, failed: ${failed.length}`);
process.exit(failed.length ? 1 : 0);
