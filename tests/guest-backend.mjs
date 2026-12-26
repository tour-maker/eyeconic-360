// GUEST ACCESS backend (migration 020, api/auth.ts, db/staffUsers.mjs, api/generate.ts, api/compare.ts, api/lead.ts) against a
// throwaway PGlite. Google's keys are replaced by a fresh RSA key (env GOOGLE_TEST_JWKS); the test signs its own ID tokens.
//   cd web && npm run build && npm run build:server
//   node tests/guest-backend.mjs            (ports 4341 + PGlite 5481 must be free)
// 1. an unknown Google account becomes a guest (one row, kept on the next sign-in); staff keep their role; disabled stay out
// 2. quota: 3 free for life (server count); the guest's own lead (source 'Live demo QR', ref 'qr'); another email / lead refused
// 3. guests can't see the team, the admin API, a phone + email History lookup, the score sheet or anyone else's History
// 4. the 4th picture is refused by the server (generate AND compare), the lead is marked Hot
// 5. parallel compare pictures with 1 left: exactly 1 passes (the check + a reservation one at a time; starts in parallel)
// 6. guests' daily cap (GUEST_DAILY_USD), admin setting (limit 5), Reset count, per-IP new-guest limit
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const ROOT = new URL('../', import.meta.url).pathname;
const PORT = '4341', PGPORT = '5481', BASE = `http://127.0.0.1:${PORT}`;
const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`;
const CLIENT = 'test-client.apps.googleusercontent.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'k1';
const JWKS = JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] });
const ENV = { DATABASE_URL, ROOM_TOKEN_SECRET: 'guest-test-' + randomBytes(6).toString('hex'), S3_ENDPOINT: 'http://127.0.0.1:9', S3_ACCESS_KEY_ID: 'x',
  S3_SECRET_ACCESS_KEY: 'x', S3_BUCKET: 'test', IMAGES_PUBLIC_URL: 'https://img.test.local', GOOGLE_TEST_JWKS: JWKS, GOOGLE_CLIENT_ID: CLIENT,
  SUPER_ADMINS: 'boss@test.local', STAFF_SESSION_SECRET: 'guest-secret-' + randomBytes(6).toString('hex'), ADMIN_PASSWORD: 'admin-test-pass-1' };
Object.assign(process.env, ENV);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(claims) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid: KID, typ: 'JWT' });
  const p = b64({ iss: 'https://accounts.google.com', aud: CLIENT, iat: now, exp: now + 3600, email_verified: true, sub: 'g-' + claims.email, ...claims });
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
}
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
const call = async (path, { body, cookie, token, ip, method = body === undefined ? 'GET' : 'POST' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(token ? { 'x-room-token': token } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) });
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie().find((c) => c.startsWith('eye_staff='))?.split(';')[0] };
};
const signIn = (claims, ip) => call('/api/auth/google', { body: { credential: jwt(claims) }, ip });

let sql;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', GUESTS_PER_IP_HOUR: '3', ...ENV }, /studio on http/);
  const { connect } = await import(ROOT + 'web/db/client.mjs');
  const { roomToken } = await import(ROOT + 'web/db/rooms.mjs');
  const U = await import(ROOT + 'web/db/staffUsers.mjs');
  sql = connect();

  // ---- 1. sign-in: unknown -> guest; staff keep their role; disabled stay out ----
  const sup = await signIn({ email: 'boss@test.local', name: 'Boss' });
  assert.equal(sup.status, 200); const SUP = sup.cookie;
  const g1 = await signIn({ email: 'Riya.Guest@gmail.com', name: 'Riya Guest' }, '10.0.0.1');
  assert.equal(g1.status, 200, JSON.stringify(g1.j)); assert.equal(g1.j.user.role, 'guest', 'unknown account -> guest');
  const G = g1.cookie, gid = g1.j.user.id;
  const again = await signIn({ email: 'riya.guest@gmail.com', name: 'Riya Guest' }, '10.0.0.1');
  assert.equal(again.j.user.id, gid, 'same row on the next sign-in');
  assert.equal((await sql`select count(*)::int as n from admin_users where lower(email) = 'riya.guest@gmail.com'`)[0].n, 1, 'one row');
  const staffAdd = await call('/api/auth/staff', { cookie: SUP, body: { name: 'Asha Staff', email: 'asha@test.local', role: 'staff' } });
  assert.equal(staffAdd.status, 200, JSON.stringify(staffAdd.j));
  const st = await signIn({ email: 'asha@test.local' }, '10.0.0.2');
  assert.equal(st.j.user.role, 'staff', 'staff keep their role'); const STAFF = st.cookie;
  const g2 = await signIn({ email: 'other.guest@gmail.com', name: 'Other Guest' }, '10.0.0.1');
  assert.equal(g2.j.user.role, 'guest'); const G2 = g2.cookie, gid2 = g2.j.user.id;
  await call('/api/auth/staff?action=update', { cookie: SUP, body: { id: gid2, disabled: true } });
  assert.equal((await signIn({ email: 'other.guest@gmail.com' }, '10.0.0.1')).status, 403, 'a disabled guest stays out');
  await call('/api/auth/staff?action=update', { cookie: SUP, body: { id: gid2, disabled: false } });
  console.log('✓ 1 unknown -> guest (one row), staff keep their role, disabled stay out');

  // ---- 2. quota + the guest's own lead ----
  let q = await call('/api/auth/quota', { cookie: G });
  assert.deepEqual(q.j, { limited: true, limit: 20, used: 0, left: 20 }, 'default: 20 free designs');
  await call('/api/auth/guest-settings', { cookie: SUP, body: { limit: 3 } });   // the rest of this test uses a small limit
  q = await call('/api/auth/quota', { cookie: G });
  assert.deepEqual(q.j, { limited: true, limit: 3, used: 0, left: 3 });
  assert.equal((await call('/api/auth/quota', { cookie: STAFF })).j.limited, false, 'staff unlimited');
  const LEAD = 's_20261210_gst01';
  const lead = (over = {}) => ({ id: LEAD, name: 'Riya Guest', phone: '9876500011', email: 'riya.guest@gmail.com', consent: true, createdAt: '2026-12-10T10:00:00.000Z', updatedAt: new Date().toISOString(), room: '', choices: [], ref: 'qr', ...over });
  const lr = await call('/api/lead', { cookie: G, body: lead() });
  assert.equal(lr.j.stored, true, JSON.stringify(lr.j));
  const [lrow] = await sql`select source, ref, staff_user_id from leads where id = ${LEAD}`;
  assert.equal(lrow.source, 'Live demo QR'); assert.equal(lrow.ref, 'qr'); assert.equal(Number(lrow.staff_user_id), gid);
  assert.equal((await call('/api/lead', { cookie: G, body: lead({ id: 's_20261210_gst02', email: 'someone@else.com' }) })).status, 400, 'only their own email');
  assert.equal((await call('/api/lead', { cookie: G, body: lead({ id: 's_20261210_gst03', phone: '' }) })).status, 400, 'a guest gives a mobile');
  // another person's lead id
  const ol = await call('/api/lead', { cookie: STAFF, body: lead({ id: 's_20261210_stf01', name: 'Walk In', email: 'walkin@example.com', phone: '9876500099', ref: undefined }) });
  assert.equal(ol.j.stored, true);
  assert.equal((await call('/api/lead', { cookie: G, body: lead({ id: 's_20261210_stf01' }) })).status, 403, "never someone else's lead");
  console.log('✓ 2 quota 3/3, own lead saved as "Live demo QR" (ref qr), other email / lead refused');

  // ---- 3. no team, no admin, no phone+email lookup, no score sheet, no one else's History ----
  assert.equal((await call('/api/auth/staff', { cookie: G })).status, 403, 'guest: team list');
  assert.equal((await call('/api/auth/guest-settings', { cookie: G })).status, 403, 'guest: settings');
  const adm = await call('/api/admin/leads', { cookie: G });
  assert.ok(adm.status === 401 || adm.status === 403, `guest: admin API ${adm.status}`);
  assert.equal((await call('/api/history', { cookie: G, body: { phone: '9876500099', email: 'walkin@example.com' } })).status, 403, 'guest: phone + email lookup');
  assert.equal((await call('/api/auth/score', { cookie: G, body: { leadId: LEAD, score: 'hot' } })).status, 403, 'guest: score');
  const hist = await call('/api/auth/history?all=1', { cookie: G });
  assert.equal(hist.status, 200);
  assert.deepEqual(hist.j.visitors.map((v) => String(v.lead.id)), [LEAD], 'History = only their own (all=1 ignored)');
  console.log('✓ 3 guest: no team, admin API, phone+email lookup, score sheet or other people\'s History');

  // ---- 4. the 4th picture is refused (generate + compare), lead -> Hot ----
  const [{ id: roomId }] = await sql`select gen_random_uuid() as id`;
  const [img] = await sql`insert into images (storage_key, kind, status) values (${`clients/${LEAD}/rooms/${roomId}/work.jpg`}, 'room', 'approved') returning id`;
  await sql`insert into client_rooms (id, client_id, token_hash, source, room_type, tag_source, work_image_id, original_image_id, width, height)
    values (${roomId}, ${LEAD}, ${createHash('sha256').update(roomToken(roomId)).digest('hex')}, 'upload', 'living_room', 'client', ${img.id}, ${img.id}, 1600, 900)`;
  const pic = async (v, status = 'done') => sql`insert into generations (room_id, client_id, version, selections, status, provider, generated_by) values (${roomId}, ${LEAD}, ${v}, ${sql.json([])}, ${status}, 'muse', ${gid})`;
  await pic(1); await pic(2); await pic(3, 'failed');   // a failed picture does not count
  q = await call('/api/auth/quota', { cookie: G }); assert.equal(q.j.left, 1, 'failed pictures do not count');
  await pic(4);
  q = await call('/api/auth/quota', { cookie: G }); assert.deepEqual([q.j.used, q.j.left], [3, 0]);
  const gen4 = await call('/api/generate', { cookie: G, token: roomToken(roomId), body: { roomId, selections: [] } });
  assert.equal(gen4.status, 429, JSON.stringify(gen4.j)); assert.equal(gen4.j.code, 'quota'); assert.match(gen4.j.error, /used your 3 free designs/);
  const cmp4 = await call('/api/compare?action=run', { cookie: G, token: roomToken(roomId), body: { roomId, selections: [] } });
  assert.equal(cmp4.status, 429, JSON.stringify(cmp4.j)); assert.equal(cmp4.j.code, 'quota');
  assert.equal((await sql`select lead_score from leads where id = ${LEAD}`)[0].lead_score, 'hot', 'lead marked Hot');
  assert.notEqual((await sql`select lead_score from leads where id = 's_20261210_stf01'`)[0].lead_score, 'hot', "someone else's lead untouched");
  console.log('✓ 4 4th picture refused by the server (generate + compare), lead marked Hot');

  // ---- 6a. Reset count + admin setting ----
  const list = await call('/api/auth/staff', { cookie: SUP });
  assert.equal(list.j.staff.find((p) => p.id === gid).imageUsed, 3);
  const rs = await call('/api/auth/staff?action=update', { cookie: SUP, body: { id: gid, resetCount: true } });
  assert.equal(rs.status, 200, JSON.stringify(rs.j)); assert.equal(rs.j.person.imageUsed, 0);
  assert.equal((await call('/api/auth/staff?action=update', { cookie: STAFF, body: { id: gid, resetCount: true } })).status, 403, 'staff cannot reset');
  assert.equal((await call('/api/auth/guest-settings', { cookie: SUP, body: { limit: 5 } })).j.limit, 5);
  q = await call('/api/auth/quota', { cookie: G }); assert.deepEqual([q.j.limit, q.j.used, q.j.left], [5, 0, 5]);
  await call('/api/auth/guest-settings', { cookie: SUP, body: { limit: 3 } });
  console.log('✓ 6a Reset count (super only) and the admin setting (limit 5, back to 3)');

  // ---- 5. a compare of 3 with 1 left: exactly 1 passes (module level: check + start + tag in one lane) ----
  await new Promise((r) => setTimeout(r, 20));
  await pic(5); await pic(6);   // 2 of 3 used since the reset
  const me = { uid: gid, email: 'riya.guest@gmail.com', role: 'guest' };
  // withPicture = what api/generate.ts and api/compare.ts use: the slow start (300 ms here) runs in parallel, the limit holds
  const one = (v) => U.withPicture(sql, me, async () => { await new Promise((r) => setTimeout(r, 300)); await pic(v, 'queued'); return 'ok'; });
  const t0 = Date.now();
  const res = await Promise.allSettled([one(7), one(8), one(9)]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1, 'only 1 of 3 parallel pictures passes: ' + res.map((r) => r.reason?.message ?? r.value).join(' / '));
  assert.ok(res.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'quota'));
  // a staff member's 3 pictures start in parallel (never one after another)
  const asha = { uid: Number((await sql`select id from admin_users where email = 'asha@test.local'`)[0].id), email: 'asha@test.local', role: 'staff' };
  const t1 = Date.now(); await Promise.all([1, 2, 3].map(() => U.withPicture(sql, asha, () => new Promise((r) => setTimeout(r, 300)))));
  assert.ok(Date.now() - t1 < 800, `staff pictures ran one after another (${Date.now() - t1} ms)`);
  // and the client-side message for a compare that asks for more than is left
  await sql`update admin_users set quota_reset_at = now() where id = ${gid}`;
  await assert.rejects(U.checkImageQuota(sql, me, 4), (e) => e.code === 'quota' && /3 free designs left/.test(e.message));
  console.log('✓ 5 parallel compare with 1 left: exactly 1 picture, the others refused');

  // ---- 6b. guests' daily cap ----
  process.env.GUEST_DAILY_USD = '0.12';   // 1 picture still queued today = 0.05 estimated; 2 more = 0.15 (over), 1 more = 0.10 (fits)
  await assert.rejects(U.checkImageQuota(sql, me, 2), (e) => e.code === 'guest_busy' && /\+91 95378 08176/.test(e.message));
  await U.checkImageQuota(sql, me, 1);   // 0.10 fits
  delete process.env.GUEST_DAILY_USD;
  await U.checkImageQuota(sql, { uid: (await sql`select id from admin_users where email = 'asha@test.local'`)[0].id, email: 'asha@test.local', role: 'staff' }, 50);   // staff: never limited
  console.log('✓ 6b guests\' daily cap ("Free designs are busy right now…"), staff never limited');

  // ---- 6c. per-IP new-guest limit (GUESTS_PER_IP_HOUR=3: 10.0.0.1 made 2 already) ----
  assert.equal((await signIn({ email: 'third@gmail.com' }, '10.0.0.1')).status, 200);
  const fourth = await signIn({ email: 'fourth@gmail.com' }, '10.0.0.1');
  assert.equal(fourth.status, 429, JSON.stringify(fourth.j));
  assert.equal((await signIn({ email: 'fourth@gmail.com' }, '10.0.0.9')).status, 200, 'another network is fine');
  assert.equal((await signIn({ email: 'riya.guest@gmail.com' }, '10.0.0.1')).status, 200, 'an existing guest still signs in');
  console.log('✓ 6c per-IP new-guest limit');

  // leads list carries the role / source for the admin Guest filter
  console.log('\nguest-backend: all passed');
} catch (e) {
  console.error('✗', e?.stack ?? e);
  process.exitCode = 1;
} finally {
  await sql?.end?.({ timeout: 1 }).catch(() => {});
  kids.forEach((k) => k.kill('SIGTERM'));
  setTimeout(() => process.exit(process.exitCode ?? 0), 200);
}
