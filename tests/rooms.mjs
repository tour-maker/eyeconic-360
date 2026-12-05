// Room upload logic without a database or image server (fake sql and store). Run: node tests/rooms.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const web = new URL('../web/', import.meta.url);
const sharp = createRequire(new URL('package.json', web))('sharp');
const { prepare, createRoom, getRoom, setTag, hashToken } = await import(new URL('db/rooms.mjs', web));

const img = (w, h, fmt = 'jpeg', exif) => { let s = sharp({ create: { width: w, height: h, channels: 3, background: '#a33' } }); if (exif) s = s.withMetadata({ orientation: exif }); return s[fmt]().toBuffer(); };

// 1. big photo is reduced to 2048 px; original bytes are untouched
const big = await img(4000, 3000);
const p = await prepare(big);
assert.equal(Math.max(p.width, p.height), 2048);
assert.equal(p.ext, 'jpg');
// 2. EXIF rotation is applied to the work copy (sideways phone photo becomes upright)
const rot = await prepare(await img(1200, 800, 'jpeg', 6));
assert.deepEqual([rot.width, rot.height], [800, 1200]);
assert.equal((await sharp(rot.work).metadata()).exif, undefined);
// 3. bad files are refused
await assert.rejects(prepare(Buffer.from('not an image')), /not a readable image/);
await assert.rejects(prepare(await img(100, 100)), /too small/);
await assert.rejects(prepare(await img(800, 600, 'gif')), /JPG, PNG or WebP|readable/);
await assert.rejects(prepare(Buffer.alloc(21 * 1024 * 1024)), /20 MB/);

// 4. createRoom stores files under the client's folder, saves hash not token, and a wrong token reads nothing
const files = {}, rows = [];
const store = { put: async (k, b) => { files[k] = b; }, url: (k) => 'https://img.test/' + k };
let n = 0;
const sql = Object.assign(async (strings, ...v) => {
  const q = strings.join('?').replace(/\s+/g, ' ').trim();
  rows.push({ q, v });
  if (q.startsWith('select id from leads')) return v[0] === 's_20261205_abc123' ? [{ id: v[0] }] : [];
  if (q.startsWith('select gen_random_uuid')) return [{ id: '11111111-1111-1111-1111-111111111111' }];
  if (q.startsWith('insert into images')) return [{ id: 'img' + ++n }];
  return [];
}, {});
const clientId = 's_20261205_abc123';
const { id, token } = await createRoom(sql, store, { clientId, source: 'upload', tagSource: 'none', original: big, originalExt: 'jpg', work: p.work, width: p.width, height: p.height,
  zones: [{ id: 'wall-1', zone: 'wall', mask: Buffer.from('m'), bbox: [0, 0, 10, 10] }] });
assert.ok(files[`clients/${clientId}/rooms/${id}/original.jpg`].equals(big), 'original saved byte for byte');
assert.ok(files[`clients/${clientId}/rooms/${id}/work.jpg`]);
assert.ok(files[`clients/${clientId}/rooms/${id}/masks/wall-1.png`]);
const ins = rows.find((r) => r.q.startsWith('insert into client_rooms'));
assert.ok(ins.v.includes(hashToken(token)) && !ins.v.includes(token), 'only the token hash is stored');
assert.ok(ins.v.includes(clientId));
await assert.rejects(createRoom(sql, store, { clientId: 's_20261205_nope00', source: 'upload', tagSource: 'none', original: big, originalExt: 'jpg', work: p.work, width: 1, height: 1 }), /Unknown visitor/);
assert.equal(await getRoom(sql, store, 'not-a-uuid', token), null);
assert.equal(await getRoom(sql, store, id, ''), null);
await assert.rejects(setTag(sql, store, id, token, 'garage'), /Unknown room type/);
console.log('rooms: all checks passed');
