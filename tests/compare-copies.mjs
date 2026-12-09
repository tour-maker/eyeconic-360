// Compare copies (migration 016, db/compare.mjs makeCopy / keepCompare, api/compare.ts run) against a throwaway PGlite,
// with the UNCHANGED engine (db/generate.mjs startGeneration) and a fake model (no paid calls).
//   cd web && npm run build && npm run build:server
//   node tests/compare-copies.mjs            (ports 4304 + PGlite 5453 must be free)
// 1. 3 options -> 3 hidden copies -> 3 engine runs AT THE SAME TIME (the engine refuses 2 on one room: checked too)
// 2. each picture is polled with the real room's key (GET /api/generate/<id>); hourly limit + cost counted per picture
// 3. copies are hidden: History, admin client-history (Leads timeline), the room's version list show only the real room
// 4. compare keeps all -> each copy's picture becomes the next version of the real room (V1, V2, V3, kept_from), once
//    (DISABLED: compare-keep-one — was: Keep this -> one picture becomes V1; the compare set says which was kept)
import { spawn } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const ROOT = new URL('../', import.meta.url).pathname;
const sharp = createRequire(ROOT + 'web/package.json')('sharp');
const PORT = '4304', PGPORT = '5453', BASE = `http://127.0.0.1:${PORT}`;
const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`;
const PW = 'super-test-pass-1';
const ENV = { DATABASE_URL, ROOM_TOKEN_SECRET: 'copies-test-' + randomBytes(6).toString('hex'), S3_ENDPOINT: 'http://127.0.0.1:9', S3_ACCESS_KEY_ID: 'x', S3_SECRET_ACCESS_KEY: 'x',
  S3_BUCKET: 'test', IMAGES_PUBLIC_URL: 'https://img.test.local', STAFF_SESSION_SECRET: 'copies-staff-' + randomBytes(6).toString('hex'), T_FAKE: 'x' };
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
const call = async (path, { body, token, cookie, method = 'POST' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { 'x-room-token': token } : {}), Cookie: cookie ?? STAFF }, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) });
  return { status: r.status, j: await r.json().catch(() => ({})), r };
};

let sql;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: PW, ...ENV }, /studio on http/);
  const { connect } = await import(ROOT + 'web/db/client.mjs');
  const { roomToken, getRoom, roomsForVisitor } = await import(ROOT + 'web/db/rooms.mjs');
  const { startGeneration } = await import(ROOT + 'web/db/generate.mjs');
  const { makeCopy, onCopy, keepCompare, saveCompare, comparesForRooms } = await import(ROOT + 'web/db/compare.mjs');
  sql = connect();

  // ---- a visitor with one uploaded room (straight into the test database) ----
  const LEAD = 's_20261208_cpy01', PHONE = '9876543219', EMAIL = 'copy@example.com';
  const lr = await call('/api/lead', { body: { id: LEAD, name: 'Copy Test', phone: PHONE, email: EMAIL, consent: true, createdAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T10:00:00.000Z', room: 'Living room', choices: [] } });
  assert.equal(lr.j.stored, true, `lead: ${JSON.stringify(lr.j)}`);
  const W = 1024, H = 768;
  const [{ id: RID }] = await sql`select gen_random_uuid() as id`;
  const TOKEN = roomToken(RID);
  const [img] = await sql`insert into images (storage_key, kind, status) values (${`clients/${LEAD}/rooms/${RID}/work.jpg`}, 'room', 'approved') returning id`;
  await sql`insert into client_rooms (id, client_id, token_hash, source, room_type, tag_source, work_image_id, original_image_id, width, height)
    values (${RID}, ${LEAD}, ${createHash('sha256').update(TOKEN).digest('hex')}, 'upload', 'living_room', 'client', ${img.id}, ${img.id}, ${W}, ${H})`;
  const [mimg] = await sql`insert into images (storage_key, kind, status) values (${`clients/${LEAD}/rooms/${RID}/masks/wall.png`}, 'mask', 'approved') returning id`;
  const [z] = await sql`insert into room_zones (room_id, zone, label, mask_image_id, bbox, source, object_key) values (${RID}, 'wall', 'Wall', ${mimg.id}, ${[0, 0, 512, 768]}, 'auto', 'wall') returning id`;
  await sql`insert into settings (key, value) values ('ai', ${sql.json({ default: 'fake', enabled: ['fake'], pipeline: true, dailyBudgetUsd: 5, perVisitorHour: 10 })})
    on conflict (key) do update set value = excluded.value`;

  // ---- fake model + images: tracks how many run at the same time ----
  const solid = (c) => sharp({ create: { width: W, height: H, channels: 3, background: c } }).jpeg({ quality: 95 }).toBuffer();
  const base = await solid('#dddddd');
  const files = {};
  const store = { put: async (k, b) => { files[k] = b; }, url: (k) => 'https://img.test.local/' + k };
  let now = 0, most = 0;
  const providers = { fake: { name: 'Fake', keyEnv: 'T_FAKE', ready: true, edit: async () => {
    now++; most = Math.max(most, now);
    await new Promise((r) => setTimeout(r, 400));
    now--;
    return { image: await solid('#7a2020'), model: 'fake-1' };
  } } };
  const deps = { providers, fetchBuf: async (u) => (/work\.jpg$/.test(u) ? base : files[u.replace('https://img.test.local/', '')] ?? (() => { throw new Error('no ' + u); })()) };
  const mask = 'data:image/png;base64,' + (await sharp({ create: { width: W, height: H, channels: 3, background: '#000' } })
    .composite([{ input: await sharp({ create: { width: 400, height: H, channels: 3, background: '#fff' } }).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer()).toString('base64');
  const option = (name, hex) => [{ area: { mask, label: 'Wall' }, colourName: name, hex, surfaceName: 'Matt' }];
  const options = [option('Rust', '#7a2020'), option('Sage', '#8a9a5b'), option('Navy', '#1f2a44')];

  // ---- 0. why copies: the engine makes one picture per room at a time ----
  const room = await getRoom(sql, store, RID, TOKEN);
  assert.ok(room, 'room opens with its key');
  const first = await startGeneration(sql, store, room, { selections: options[0] }, deps);
  await assert.rejects(startGeneration(sql, store, room, { selections: options[1] }, deps), /already being made/, 'engine: one at a time per room');
  await first._job;
  // that test picture is the room's own: remove it from the count below by moving it to the side (test data only)
  await sql`delete from generations where id = ${first.id}`;
  now = 0; most = 0;

  // ---- 1. 3 hidden copies, 3 engine runs at the same time ----
  const realZones = (await getRoom(sql, store, RID, TOKEN)).zones.length;   // the wall + the area drawn in step 0
  const copies = await Promise.all(options.map(() => makeCopy(sql, store, room, TOKEN, getRoom)));
  assert.ok(copies.every((c) => c.room && c.room.id !== RID), 'each copy opens with the real room key');
  assert.ok(copies.every((c) => c.zoneMap[z.id] && c.zoneMap[z.id] !== z.id && c.room.zones.length === realZones), 'each copy has its own outline');
  assert.deepEqual(onCopy([{ zoneId: z.id, variantId: 'v' }, { area: { label: 'x' } }], copies[0].zoneMap), [{ zoneId: copies[0].zoneMap[z.id], variantId: 'v' }, { area: { label: 'x' } }], 'selections move to the copy outline');
  const rows = await sql`select compare_of, token_hash, client_id from client_rooms where compare_of = ${RID}`;
  assert.equal(rows.length, 3, 'copies are marked compare_of = the real room');
  const t0 = Date.now();
  const gens = await Promise.all(copies.map((c, i) => startGeneration(sql, store, c.room, { selections: onCopy(options[i], c.zoneMap) }, deps)));
  await Promise.all(gens.map((g) => g._job));
  const secs = (Date.now() - t0) / 1000;
  assert.equal(most, 3, `3 pictures at the same time (most at once: ${most})`);
  assert.ok(secs < 3 * 0.4 + 1.0, `parallel, not one after another (${secs}s)`);
  const done = await sql`select id, status, cost, room_id from generations where id in ${sql(gens.map((g) => g.id))}`;
  assert.ok(done.every((g) => g.status === 'done'), `all 3 done: ${JSON.stringify(done.map((g) => g.status))}`);
  // ---- 2. limits and cost per picture; polling with the real key ----
  const [{ n }] = await sql`select count(*)::int as n from generations where client_id = ${LEAD} and created_at > now() - interval '1 hour' and (progress->>'cached') is distinct from 'true'`;
  assert.equal(n, 3, 'hourly limit counts each picture');
  const [{ calls }] = await sql`select coalesce(sum(calls), 0)::int as calls from ai_usage`;
  assert.ok(calls >= 3, `daily budget books each call (${calls})`);
  for (const g of gens) {
    const p = await call(`/api/generate/${g.id}`, { token: TOKEN, method: 'GET' });
    assert.equal(p.status, 200, `poll copy picture with the room key: ${p.status}`);
    assert.equal(p.j.generation.status, 'done');
  }
  assert.equal((await call(`/api/generate/${gens[0].id}`, { token: 'wrong', method: 'GET' })).status, 404, 'a wrong key cannot poll');
  // the run route: needs the room key; another visitor's key = 404
  assert.equal((await call('/api/compare?action=run', { token: 'wrong', body: { roomId: RID, selections: options[0] } })).status, 404, 'run: wrong key');

  // ---- 3. hidden everywhere ----
  assert.equal((await roomsForVisitor(sql, store, PHONE, EMAIL)).length, 1, 'room list: only the real room');
  const h = await call('/api/history', { body: { phone: PHONE, email: EMAIL } });
  assert.equal(h.status, 200);
  assert.deepEqual(h.j.rooms.map((r) => r.id), [RID], 'History: only the real room');
  assert.equal(h.j.rooms[0].generations.length, 0, 'History: compare pictures are not versions before Keep');
  const own = await call(`/api/generate?roomId=${RID}`, { token: TOKEN, method: 'GET' });
  assert.equal(own.j.generations.length, 0, 'the room version list has no copy pictures');

  // DISABLED: compare-keep-one — Keep #2 only became a version. Was:
  // // ---- 4. save the set, Keep #2 ----
  // const items = gens.map((g, i) => ({ generationId: g.id, label: ['Rust', 'Sage', 'Navy'][i], price: 100 * (i + 1), choice: { colour: i } }));
  // const s = await call('/api/compare', { token: TOKEN, body: { roomId: RID, category: 'Wall', items } });
  // assert.equal(s.status, 200, `save set with copy pictures: ${JSON.stringify(s.j)}`);
  // const k = await call('/api/compare?action=keep', { token: TOKEN, body: { id: s.j.id, roomId: RID, generationId: gens[1].id, version: 2 } });
  // assert.equal(k.status, 200, `keep: ${JSON.stringify(k.j)}`);
  // assert.equal(k.j.version, 1, 'the kept picture is V1 of the real room');
  // const again = await call('/api/compare?action=keep', { token: TOKEN, body: { roomId: RID, generationId: gens[1].id } });
  // assert.equal(again.j.version, 1, 'keep twice = the same version (no duplicate)');
  // const [kept] = await sql`select * from generations where room_id = ${RID}`;
  // assert.equal(kept.kept_from, gens[1].id);
  // assert.equal(Number(kept.cost), 0, 'the kept version costs nothing more (the copy already counted)');
  // const [cimg] = await sql`select result_image_id from generations where id = ${gens[1].id}`;
  // assert.equal(kept.result_image_id, cimg.result_image_id, 'same picture');
  // assert.equal((await sql`select count(*)::int as n from generations where room_id = ${RID}`)[0].n, 1, 'only the kept one became a version');
  // // another visitor's copy picture cannot be kept here
  // assert.equal((await call('/api/compare?action=keep', { token: TOKEN, body: { roomId: RID, generationId: '00000000-0000-4000-8000-000000000001' } })).status, 404);
  // const sets = (await comparesForRooms(sql, store, [RID])).get(RID);
  // assert.equal(sets.length, 1);
  // assert.equal(sets[0].keptAiVersion, 1, 'the set says V1 was kept');
  // assert.deepEqual(sets[0].items.map((i) => i.kept), [false, true, false]);
  // assert.ok(sets[0].items.every((i) => i.aiVersion === null && i.imageUrl), 'compared candidates keep their pictures, no room version');
  // const h2 = await call('/api/history', { body: { phone: PHONE, email: EMAIL } });
  // assert.deepEqual(h2.j.rooms.map((r) => r.id), [RID]);
  // assert.deepEqual(h2.j.rooms[0].generations.map((g) => g.version), [1], 'History: V1 = the kept picture');
  // assert.equal(h2.j.rooms[0].compares[0].items.filter((i) => !i.kept).length, 2, 'History: the other 2 show as compared');
  // ---- 4. save the set; compare keeps all: each picture in order -> V1, V2, V3 of the real room (kept_from) ----
  const items = gens.map((g, i) => ({ generationId: g.id, label: ['Rust', 'Sage', 'Navy'][i], price: 100 * (i + 1), choice: { colour: i } }));
  const s = await call('/api/compare', { token: TOKEN, body: { roomId: RID, category: 'Wall', items } });
  assert.equal(s.status, 200, `save set with copy pictures: ${JSON.stringify(s.j)}`);
  for (const [i, g] of gens.entries()) {
    const k = await call('/api/compare?action=keep', { token: TOKEN, body: { id: s.j.id, roomId: RID, generationId: g.id, version: i + 1 } });
    assert.equal(k.status, 200, `keep ${i + 1}: ${JSON.stringify(k.j)}`);
    assert.equal(k.j.version, i + 1, `picture ${i + 1} is V${i + 1} of the real room`);
  }
  const again = await call('/api/compare?action=keep', { token: TOKEN, body: { roomId: RID, generationId: gens[1].id } });
  assert.equal(again.j.version, 2, 'keep twice = the same version (no duplicate)');
  const keptRows = await sql`select * from generations where room_id = ${RID} order by version`;
  assert.deepEqual(keptRows.map((r) => r.kept_from), gens.map((g) => g.id), 'each version kept from its own copy picture, in order');
  assert.ok(keptRows.every((r) => Number(r.cost) === 0), 'the kept versions cost nothing more (the copies already counted)');
  const cimgs = await sql`select id, result_image_id from generations where id = any(${gens.map((g) => g.id)})`;
  assert.ok(keptRows.every((r) => cimgs.find((c) => c.id === r.kept_from)?.result_image_id === r.result_image_id), 'same pictures');
  assert.equal(keptRows.length, 3, 'all 3 became versions');
  // another visitor's copy picture cannot be kept here
  assert.equal((await call('/api/compare?action=keep', { token: TOKEN, body: { roomId: RID, generationId: '00000000-0000-4000-8000-000000000001' } })).status, 404);
  const sets = (await comparesForRooms(sql, store, [RID])).get(RID);
  assert.equal(sets.length, 1);
  assert.equal(sets[0].keptAiVersion, 3, 'the set says the last one (V3) was kept last');
  assert.ok(sets[0].items.every((i) => i.imageUrl), 'compared candidates keep their pictures');
  const h2 = await call('/api/history', { body: { phone: PHONE, email: EMAIL } });
  assert.deepEqual(h2.j.rooms.map((r) => r.id), [RID]);
  assert.deepEqual(h2.j.rooms[0].generations.map((g) => g.version).sort(), [1, 2, 3], 'History: V1, V2, V3 = the 3 compare pictures');
  // admin Leads timeline
  const login = await call('/api/admin/login', { body: { password: PW } });
  const cookie = login.r.headers.getSetCookie()[0]?.split(';')[0];
  const t = await call('/api/admin/client-history', { cookie, body: { phone: PHONE, email: EMAIL, ids: [LEAD] } });
  assert.equal(t.status, 200, `client-history ${t.status}`);
  assert.deepEqual(t.j.rooms.filter((r) => !String(r.id).startsWith('device:')).map((r) => r.id), [RID], 'admin: only the real room');
  const ar = t.j.rooms.find((r) => r.id === RID);
  assert.equal(ar.compares[0].items.length, 3, 'admin: 3 candidates');
  assert.ok(ar.compares[0].keptLabel, 'admin: which one was kept');
  assert.deepEqual((ar.versions ?? []).filter((v) => v.aiVersion != null).map((v) => v.aiVersion), [1, 2, 3], 'admin timeline: the 3 compare pictures are versions V1-V3, in order');
  // the leads list counts nothing extra (copies have the same lead)
  const leads = await fetch(BASE + '/api/admin/leads', { headers: { Cookie: cookie } }).then((r) => r.json()).catch(() => null);
  if (leads && Array.isArray(leads.leads)) assert.equal(leads.leads.filter((l) => l.id === LEAD).length, 1, 'one lead');

  // compare set ownership still holds with copies: saving needs the pictures to be this room's (or its copies')
  assert.ok(await saveCompare(sql, room, { category: 'Wall', items: items.slice(0, 1) }));
  assert.equal(await keepCompare(sql, room, { generationId: null }), null, 'keep without a picture or set = nothing');
  console.log(`compare-copies: all checks passed (3 pictures in ${secs.toFixed(1)}s, ${most} at once)`);
} catch (e) {
  console.error('compare-copies FAILED:', e.stack || e.message);
  process.exitCode = 1;
} finally {
  await sql?.end().catch(() => {});
  kids.forEach((k) => k.kill('SIGTERM'));
}
