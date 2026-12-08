// Compare sets backend (migration 015, api/compare.ts, db/compare.mjs) against a throwaway PGlite. Starts both servers itself:
//   cd web && npm run build && npm run build:server
//   node tests/compare-backend.mjs            (ports 4303 + PGlite 5452 must be free)
// No AI calls: rooms and generations are written straight into the test database; images use a fake S3 address (only
// their URLs are made, nothing is uploaded).
// 1. POST /api/compare -> id; the same again -> the same id (no duplicate); POST /api/compare/keep marks the kept one
// 2. ownership: another visitor's room key -> 404; a picture of another room -> 404; a keep through another room -> 404
// 3. /api/history lists the room's compare set (kept + compared); the admin client-history shows it with "Kept → V…"
// 4. the visitor-side helpers' validation (too many options, bad ids)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const ROOT = new URL('../', import.meta.url).pathname;
const PORT = '4303', PGPORT = '5452', BASE = `http://127.0.0.1:${PORT}`;
const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`;
const PW = 'super-test-pass-1';
const ENV = { DATABASE_URL, ROOM_TOKEN_SECRET: 'compare-test-' + randomBytes(6).toString('hex'), S3_ENDPOINT: 'http://127.0.0.1:9', S3_ACCESS_KEY_ID: 'x', S3_SECRET_ACCESS_KEY: 'x',
  S3_BUCKET: 'test', IMAGES_PUBLIC_URL: 'https://img.test.local', STAFF_SESSION_SECRET: 'compare-staff-' + randomBytes(6).toString('hex') };
Object.assign(process.env, ENV);
// POST /api/compare (and /api/generate) need a signed-in showroom staff member: the same signed eye_staff cookie the server makes
const { signStaff } = await import(ROOT + 'web/db/staffSession.mjs');
const STAFF = `eye_staff=${signStaff({ uid: null, email: 'staff@test.local', name: 'Test Staff', role: 'staff' })}`;
const kids = [];
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k);
  let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 30000);
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; if (process.env.VERBOSE) process.stderr.write(b); });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
const call = async (path, { body, token, cookie } = {}) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'x-room-token': token } : {}), Cookie: cookie ?? STAFF }, body: JSON.stringify(body ?? {}) });
  return { status: r.status, j: await r.json().catch(() => ({})), r };
};

let sql;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: PW, ...ENV }, /studio on http/);
  const { connect } = await import(ROOT + 'web/db/client.mjs');
  const { roomToken } = await import(ROOT + 'web/db/rooms.mjs');
  sql = connect();

  // ---- visitors, rooms, pictures (straight into the test database) ----
  const lead = (id, name, phone, email) => ({ id, name, phone, email, consent: true, createdAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T10:00:00.000Z', room: 'Living room', choices: [] });
  for (const l of [lead('s_20261208_cmp01', 'Asha Rao', '9876543211', 'asha@example.com'), lead('s_20261208_cmp02', 'Other One', '9876543212', 'other@example.com')]) {
    const r = await call('/api/lead', { body: l });
    assert.equal(r.j.stored, true, `lead not stored: ${JSON.stringify(r.j)}`);
  }
  const room = async (clientId) => {
    const [{ id }] = await sql`select gen_random_uuid() as id`;
    const [img] = await sql`insert into images (storage_key, kind, status) values (${`clients/${clientId}/rooms/${id}/work.jpg`}, 'room', 'approved') returning id`;
    const { createHash } = await import('node:crypto');
    await sql`insert into client_rooms (id, client_id, token_hash, source, room_type, tag_source, work_image_id, original_image_id, width, height)
      values (${id}, ${clientId}, ${createHash('sha256').update(roomToken(id)).digest('hex')}, 'upload', 'living_room', 'client', ${img.id}, ${img.id}, 1024, 768)`;
    return { id, token: roomToken(id) };
  };
  const gen = async (r, clientId, version, label) => {
    const [img] = await sql`insert into images (storage_key, kind, status) values (${`clients/${clientId}/rooms/${r.id}/gen-${version}.jpg`}, 'generated', 'approved') returning id`;
    const [g] = await sql`insert into generations (room_id, client_id, version, selections, status, result_image_id, provider)
      values (${r.id}, ${clientId}, ${version}, ${sql.json([{ label: 'Floor', line: label }])}, 'done', ${img.id}, 'muse') returning id`;
    return g.id;
  };
  const A = await room('s_20261208_cmp01'), B = await room('s_20261208_cmp02');
  const g1 = await gen(A, 's_20261208_cmp01', 1, 'Marble · Carrara'), g2 = await gen(A, 's_20261208_cmp01', 2, 'Wood · Oak'), g3 = await gen(A, 's_20261208_cmp01', 3, 'Tile · Slate');
  const gB = await gen(B, 's_20261208_cmp02', 1, 'Wood · Walnut');
  const items = [
    { generationId: g1, label: 'Carrara marble', price: 12500, choice: { type: 'marble', variant: 'carrara' }, imageUrl: 'data:image/jpeg;base64,AAAA' },
    { generationId: g2, label: 'Oak wood', price: 9800, choice: { type: 'wood', variant: 'oak' } },
    { generationId: g3, label: 'Slate tile', price: null, choice: { type: 'tile', variant: 'slate' } },
  ];

  // ---- 1. save + keep round trip ----
  const s1 = await call('/api/compare', { token: A.token, body: { roomId: A.id, category: 'Floor', items } });
  assert.equal(s1.status, 200, `save: ${s1.status} ${JSON.stringify(s1.j)}`);
  assert.match(s1.j.id, /^cs_[0-9a-f]{24}$/);
  const s2 = await call('/api/compare', { token: A.token, body: { roomId: A.id, category: 'Floor', items: [items[2], items[0], items[1]] } });
  assert.equal(s2.j.id, s1.j.id, 'same room + same pictures = same set');
  const viaBody = await call('/api/compare', { body: { roomId: A.id, roomToken: A.token, category: 'Floor', items } });
  assert.equal(viaBody.j.id, s1.j.id, 'roomToken in the body works too');
  assert.equal((await sql`select count(*)::int c from compare_sets`)[0].c, 1, 'no duplicate rows');
  const [row] = await sql`select items from compare_sets where id = ${s1.j.id}`;
  assert.equal(row.items[0].imageUrl, null, 'a data: URL is never stored');
  const k = await call('/api/compare/keep', { token: A.token, body: { id: s1.j.id, roomId: A.id, generationId: g2, version: 3 } });
  assert.equal(k.status, 200, `keep: ${k.status} ${JSON.stringify(k.j)}`);
  const [kept] = await sql`select kept_generation_id, kept_version from compare_sets where id = ${s1.j.id}`;
  assert.deepEqual([kept.kept_generation_id, kept.kept_version], [g2, 3]);
  const kq = await call('/api/compare?action=keep', { token: A.token, body: { id: s1.j.id, roomId: A.id, generationId: g2, version: 3 } });
  assert.equal(kq.status, 200, '?action=keep works (hosts that route the file path only)');

  // ---- 2. ownership ----
  const wrongKey = await call('/api/compare', { token: B.token, body: { roomId: A.id, category: 'Floor', items } });
  assert.equal(wrongKey.status, 404, `another visitor's key on room A: ${wrongKey.status}`);
  const noKey = await call('/api/compare', { body: { roomId: A.id, category: 'Floor', items } });
  assert.equal(noKey.status, 404, 'no key');
  // no staff session (a shared design link, a stranger): refused before anything else
  for (const path of ['/api/compare', '/api/compare/keep', '/api/compare?action=keep', '/api/compare?action=run']) {
    const r = await call(path, { cookie: '', token: A.token, body: { roomId: A.id, category: 'Floor', items } });
    assert.equal(r.status, 401, `${path} without staff: ${r.status}`);
    assert.equal(r.j.error, 'Please sign in.');
  }
  assert.equal((await call('/api/compare', { cookie: 'eye_staff=forged.sig', token: A.token, body: { roomId: A.id, category: 'Floor', items } })).status, 401, 'forged staff cookie');
  const foreignPic = await call('/api/compare', { token: B.token, body: { roomId: B.id, category: 'Floor', items: [{ generationId: g1, label: 'Not mine' }, { generationId: gB, label: 'Mine' }] } });
  assert.equal(foreignPic.status, 404, `a picture of another room: ${foreignPic.status}`);
  const keepOther = await call('/api/compare/keep', { token: B.token, body: { id: s1.j.id, roomId: B.id, generationId: g2, version: 3 } });
  assert.equal(keepOther.status, 404, `keep of room A's set through room B: ${keepOther.status}`);
  const keepWrongKey = await call('/api/compare/keep', { token: B.token, body: { id: s1.j.id, roomId: A.id, generationId: g1, version: 2 } });
  assert.equal(keepWrongKey.status, 404, 'keep with the wrong key');
  assert.equal((await sql`select kept_generation_id from compare_sets where id = ${s1.j.id}`)[0].kept_generation_id, g2, 'refused keeps changed nothing');
  const notOption = await call('/api/compare/keep', { token: A.token, body: { id: s1.j.id, roomId: A.id, generationId: gB, version: 2 } });
  assert.equal(notOption.status, 400, 'a picture that was not one of the options');

  // ---- 4. validation ----
  const four = await call('/api/compare', { token: A.token, body: { roomId: A.id, category: 'Floor', items: [...items, { generationId: null, label: 'Fourth' }] } });
  assert.equal(four.status, 400, 'more than 3 options');
  const badId = await call('/api/compare', { token: A.token, body: { roomId: A.id, category: 'Floor', items: [{ generationId: 'nope', label: 'x' }] } });
  assert.equal(badId.status, 400, 'bad picture id');
  const pending = await call('/api/compare', { token: A.token, body: { roomId: A.id, category: 'Walls', items: [{ generationId: null, label: 'Sage' }, { generationId: null, label: 'Ivory' }] } });
  assert.equal(pending.status, 200, 'options without a picture yet are accepted');

  // ---- 3. visitor History + admin timeline ----
  const h = await call('/api/history', { body: { phone: '9876543211', email: 'Asha@Example.com' } });
  assert.equal(h.status, 200);
  const hr = h.j.rooms.find((r) => r.id === A.id);
  assert.ok(hr && Array.isArray(hr.compares), 'history room has compares');
  const hs = hr.compares.find((c) => c.id === s1.j.id);
  assert.ok(hs, 'history lists the set');
  assert.equal(hs.category, 'Floor'); assert.equal(hs.keptGenerationId, g2); assert.equal(hs.keptVersion, 3); assert.equal(hs.keptAiVersion, 2);
  assert.deepEqual(hs.items.map((i) => [i.label, i.kept, i.aiVersion]), [['Carrara marble', false, 1], ['Oak wood', true, 2], ['Slate tile', false, 3]]);
  assert.equal(hs.items[0].imageUrl, `https://img.test.local/clients/s_20261208_cmp01/rooms/${A.id}/gen-1.jpg`, 'picture address from the generation');
  assert.equal(hs.items[0].price, 12500);
  const hB = await call('/api/history', { body: { phone: '9876543212', email: 'other@example.com' } });
  assert.ok(hB.j.rooms.every((r) => !r.compares.some((c) => c.id === s1.j.id)), 'the other visitor does not see it');

  const login = await call('/api/admin/login', { body: { password: PW } });
  const cookie = login.r.headers.getSetCookie()[0]?.split(';')[0];
  assert.ok(cookie, `admin login: ${login.status}`);
  const t = await call('/api/admin/client-history', { cookie, body: { phone: '9876543211', email: 'asha@example.com', ids: ['s_20261208_cmp01'] } });
  assert.equal(t.status, 200, `client-history ${t.status}`);
  const ar = t.j.rooms.find((r) => r.id === A.id);
  const as = ar?.compares?.find((c) => c.id === s1.j.id);
  assert.ok(as, 'admin lead detail includes the set');
  assert.equal(as.keptLabel, ar.versions.find((v) => v.id === g2).label, 'Kept → the timeline label of the kept picture');
  assert.equal(as.items.find((i) => i.kept).label, 'Oak wood');
  assert.equal(as.items.length, 3);

  // ---- without the table (migration not run): quiet answers, history still works ----
  await sql`alter table compare_sets rename to compare_sets_off`;
  const off = await call('/api/compare', { token: A.token, body: { roomId: A.id, category: 'Floor', items } });
  assert.deepEqual([off.status, off.j.ok, off.j.id], [200, true, null], `no table: ${off.status} ${JSON.stringify(off.j)}`);
  const hOff = await call('/api/history', { body: { phone: '9876543211', email: 'asha@example.com' } });
  assert.ok(hOff.status === 200 && hOff.j.rooms.find((r) => r.id === A.id)?.compares.length === 0, 'history without the table');
  await sql`alter table compare_sets_off rename to compare_sets`;

  console.log('compare-backend: all checks passed');
} catch (e) {
  console.error('compare-backend FAILED:', e.message);
  process.exitCode = 1;
} finally {
  await sql?.end().catch(() => {});
  kids.forEach((k) => k.kill('SIGTERM'));
}
