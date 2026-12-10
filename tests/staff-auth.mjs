// Google sign-in for showroom staff (api/auth.ts, migration 017) against a throwaway PGlite. Google's keys are replaced by
// a fresh RSA key (env GOOGLE_TEST_JWKS); the test signs its own ID tokens.
//   cd web && npm run build && npm run build:server
//   node tests/staff-auth.mjs            (ports 4305 + PGlite 5454 must be free)
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const ROOT = new URL('../', import.meta.url).pathname;
const PORT = '4305', PGPORT = '5454', BASE = `http://127.0.0.1:${PORT}`;
const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`;
const CLIENT = 'test-client.apps.googleusercontent.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const KID = 'k1';
const JWKS = JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] });
const ENV = { DATABASE_URL, ROOM_TOKEN_SECRET: 'staff-test-' + randomBytes(6).toString('hex'), S3_ENDPOINT: 'http://127.0.0.1:9', S3_ACCESS_KEY_ID: 'x',
  S3_SECRET_ACCESS_KEY: 'x', S3_BUCKET: 'test', IMAGES_PUBLIC_URL: 'https://img.test.local', GOOGLE_TEST_JWKS: JWKS, GOOGLE_CLIENT_ID: CLIENT,
  SUPER_ADMINS: 'boss@test.local', STAFF_SESSION_SECRET: 'staff-secret-' + randomBytes(6).toString('hex'), ADMIN_PASSWORD: 'admin-test-pass-1' };
Object.assign(process.env, ENV);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(claims, { key = privateKey, kid = KID } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const p = b64({ iss: 'https://accounts.google.com', aud: CLIENT, iat: now, exp: now + 3600, email_verified: true, sub: 'g-' + claims.email, ...claims });
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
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
const call = async (path, { body, cookie, method = body === undefined ? 'GET' : 'POST' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) });
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie().find((c) => c.startsWith('eye_staff='))?.split(';')[0] };
};
const signIn = (claims, opts) => call('/api/auth/google', { body: { credential: jwt(claims, opts) } });

let sql;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', ...ENV }, /studio on http/);
  const { connect } = await import(ROOT + 'web/db/client.mjs');
  sql = connect();

  // ---- super admin, unknown, bad tokens ----
  const sup = await signIn({ email: 'Boss@test.local', name: 'Boss' });
  assert.equal(sup.status, 200, JSON.stringify(sup.j));
  assert.equal(sup.j.user.role, 'super');
  assert.ok(sup.cookie, 'cookie set');
  const [srow] = await sql`select id, role, pass_hash, google_sub from admin_users where email = 'boss@test.local'`;
  assert.equal(srow.role, 'super'); assert.equal(srow.pass_hash, '!'); assert.equal(srow.google_sub, 'g-Boss@test.local');
  assert.equal(sup.j.user.id, Number(srow.id));
  const SUP = sup.cookie;
  const unk = await signIn({ email: 'nobody@test.local' });
  // was (before GUEST ACCESS): assert.equal(unk.status, 403); assert.equal(unk.j.code, 'not_allowed');
  assert.equal(unk.status, 200, 'an unknown Google account becomes a guest'); assert.equal(unk.j.user.role, 'guest');
  assert.equal((await signIn({ email: 'boss@test.local', aud: 'other' })).status, 401, 'wrong aud');
  assert.equal((await signIn({ email: 'boss@test.local', exp: Math.floor(Date.now() / 1000) - 120 })).j.code, 'bad_token', 'expired');
  assert.equal((await signIn({ email: 'boss@test.local' }, { key: other })).status, 401, 'bad signature');
  assert.equal((await signIn({ email: 'boss@test.local', email_verified: false })).status, 401, 'unverified email');
  assert.equal((await call('/api/auth/me')).j.code, 'signed_out');
  assert.equal((await call('/api/auth/me', { cookie: SUP })).j.user.email, 'boss@test.local');

  // ---- super adds staff + admin ----
  const add = await call('/api/auth/staff', { cookie: SUP, body: { name: 'Asha Staff', email: 'asha@test.local', role: 'staff' } });
  assert.equal(add.status, 200, JSON.stringify(add.j));
  const ASHA_ID = add.j.person.id;
  assert.equal((await call('/api/auth/staff', { cookie: SUP, body: { name: 'Asha', email: 'ASHA@test.local', role: 'staff' } })).status, 409, 'duplicate email');
  await call('/api/auth/staff', { cookie: SUP, body: { name: 'Ravi Staff', email: 'ravi@test.local', role: 'staff' } });
  await call('/api/auth/staff', { cookie: SUP, body: { name: 'Mina Admin', email: 'mina@test.local', role: 'admin' } });
  const asha = await signIn({ email: 'asha@test.local', name: 'Asha G' });
  assert.equal(asha.status, 200); assert.equal(asha.j.user.role, 'staff'); assert.equal(asha.j.user.id, ASHA_ID);
  const ASHA = asha.cookie, RAVI = (await signIn({ email: 'ravi@test.local' })).cookie, MINA = (await signIn({ email: 'mina@test.local' })).cookie;
  const no = await call('/api/auth/staff', { cookie: ASHA, body: { name: 'X Y', email: 'x@test.local', role: 'staff' } });
  assert.equal(no.status, 403); assert.equal(no.j.error, 'Only a super admin can do that.');
  assert.equal((await call('/api/auth/staff', { cookie: MINA, body: { name: 'X Y', email: 'x@test.local' } })).status, 403, 'admin cannot add');
  const team = await call('/api/auth/staff', { cookie: MINA });
  assert.equal(team.status, 200); assert.ok(team.j.staff.some((p) => p.email === 'asha@test.local' && p.disabled === false));
  assert.equal((await call('/api/auth/staff?action=update', { cookie: SUP, body: { id: sup.j.user.id, disabled: true } })).status, 400, 'super cannot disable self');

  // ---- a lead saved with the staff cookie is hers ----
  const LEAD = 's_20261208_stf01';
  const lr = await call('/api/lead', { cookie: ASHA, body: { id: LEAD, name: 'Visitor One', phone: '9876543210', email: 'v1@example.com', consent: true,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), room: 'Living room', choices: [] } });
  assert.equal(lr.j.stored, true, JSON.stringify(lr.j));
  const [lead] = await sql`select staff_user_id from leads where id = ${LEAD}`;
  assert.equal(Number(lead.staff_user_id), ASHA_ID, 'lead tagged');
  // a room of hers (straight into the database) + a generation: the trigger tags it
  const [{ id: RID }] = await sql`select gen_random_uuid() as id`;
  const [img] = await sql`insert into images (storage_key, kind, status) values (${`clients/${LEAD}/rooms/${RID}/work.jpg`}, 'room', 'approved') returning id`;
  await sql`insert into client_rooms (id, client_id, token_hash, source, room_type, tag_source, work_image_id, original_image_id, width, height, staff_user_id)
    values (${RID}, ${LEAD}, ${createHash('sha256').update('t').digest('hex')}, 'upload', 'living_room', 'client', ${img.id}, ${img.id}, 100, 100, ${ASHA_ID})`;
  const [gen] = await sql`insert into generations (room_id, client_id, version, selections, status) values (${RID}, ${LEAD}, 1, '[]'::jsonb, 'done') returning staff_user_id`;
  assert.equal(Number(gen.staff_user_id), ASHA_ID, 'generation tagged by the trigger');

  // ---- history: hers only; admin all ----
  const h = await call('/api/auth/history', { cookie: ASHA });
  assert.equal(h.status, 200);
  assert.deepEqual(h.j.visitors.map((v) => v.lead.id), [LEAD]);
  assert.deepEqual(h.j.visitors[0].rooms.map((r) => r.id), [RID]);
  assert.ok(h.j.visitors[0].rooms[0].token && h.j.visitors[0].rooms[0].generations.length === 1, 'room with key + version');
  assert.equal((await call('/api/auth/history', { cookie: RAVI })).j.visitors.length, 0, 'another staff sees none');
  assert.equal((await call('/api/auth/history?all=1', { cookie: RAVI })).j.visitors.length, 0, 'staff cannot ask for all');
  const all = await call('/api/auth/history?all=1', { cookie: MINA });
  assert.equal(all.j.visitors[0].staffName, 'Asha Staff');

  // ---- score ----
  assert.equal((await call('/api/auth/score', { cookie: RAVI, body: { leadId: LEAD, score: 'hot' } })).status, 403, 'not his lead');
  assert.equal((await call('/api/auth/score', { cookie: ASHA, body: { leadId: LEAD, score: 'boiling' } })).status, 400);
  assert.equal((await call('/api/auth/score', { cookie: ASHA, body: { leadId: LEAD, score: 'x'.repeat(1), note: 'y'.repeat(501) } })).status, 400);
  const sc = await call('/api/auth/score', { cookie: ASHA, body: { leadId: LEAD, score: 'hot', note: 'Wants it this month', suggested: 'warm', signals: { versions: 1 } } });
  assert.deepEqual(sc.j, { ok: true });

  // ---- admin API with the admin's Google session ----
  assert.equal((await call('/api/admin/session', { cookie: ASHA })).j.ok, false, 'staff gets no admin');
  assert.equal((await call('/api/admin/leads', { cookie: ASHA })).status, 401);
  const ses = await call('/api/admin/session', { cookie: MINA });
  assert.equal(ses.j.ok, true); assert.equal(ses.j.person.role, 'admin');
  const leads = await call('/api/admin/leads', { cookie: MINA });
  assert.equal(leads.status, 200, JSON.stringify(leads.j));
  const L = leads.j.leads.find((l) => l.id === LEAD);
  assert.equal(L.score, 'hot'); assert.equal(L.scoreNote, 'Wants it this month'); assert.equal(L.scoreSuggested, 'warm');
  assert.equal(L.staffName, 'Asha Staff'); assert.equal(L.staffEmail, 'asha@test.local'); assert.equal(L.staffUserId, ASHA_ID); assert.ok(L.scoredAt);

  // ---- disable -> /me 401; logout ----
  const dis = await call('/api/auth/staff?action=update', { cookie: SUP, body: { id: ASHA_ID, disabled: true } });
  assert.equal(dis.j.person.disabled, true);
  assert.equal((await call('/api/auth/me', { cookie: ASHA })).status, 401, 'disabled staff signed out');
  assert.equal((await signIn({ email: 'asha@test.local' })).status, 403, 'disabled staff cannot sign in');
  assert.equal((await sql`select count(*)::int as n from admin_users where id = ${ASHA_ID}`)[0].n, 1, 'row kept');
  const out = await call('/api/auth/logout', { cookie: SUP, body: {} });
  assert.deepEqual(out.j, { ok: true });
  console.log('staff-auth: all checks passed');
} catch (e) {
  console.error('staff-auth FAILED:', e.stack || e.message);
  process.exitCode = 1;
} finally {
  await sql?.end().catch(() => {});
  kids.forEach((k) => k.kill('SIGTERM'));
}
