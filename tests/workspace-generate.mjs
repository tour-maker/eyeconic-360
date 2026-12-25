// AI pictures with a workspace's OWN product (only in its catalogue copy, not in the product tables). Throwaway PGlite,
// Google mocked, no real AI call: the pipeline part uses a fake model, the server part has no reachable image server.
//   cd web && npm run build:server
//   node tests/workspace-generate.mjs          (ports 4395 + PGlite 5495 must be free)
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
const web = new URL('../web/', import.meta.url);
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const sharp = createRequire(new URL('package.json', web))('sharp');
const PORT = '4395', PGPORT = '5495', BASE = `http://127.0.0.1:${PORT}`, CLIENT = 'test-client.apps.googleusercontent.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const DB = `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`;
const ENV = { DATABASE_URL: DB, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: 'wg-' + randomBytes(9).toString('hex'),
  STAFF_SESSION_SECRET: randomBytes(12).toString('hex'), GOOGLE_CLIENT_ID: CLIENT, META_MUSE: 'fake', GEMINI_KEY: '',
  GOOGLE_TEST_JWKS: JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] }),
  S3_ENDPOINT: 'http://127.0.0.1:1', S3_BUCKET: 'x', S3_ACCESS_KEY_ID: 'x', S3_SECRET_ACCESS_KEY: 'x', IMAGES_PUBLIC_URL: 'http://127.0.0.1:1' };
process.env.FEATURE_SHOWROOMS = '1'; process.env.META_MUSE = 'fake';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (email) => { const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' }), p = b64({ iss: 'https://accounts.google.com', aud: CLIENT, iat: now, exp: now + 3600, email_verified: true, sub: 'g-' + email, email, name: email });
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`; };
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const kids = [];
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k); let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 40000);
  k.stdout.on('data', (d) => { log += d; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (d) => { log += d; if (process.env.DEBUG_LOG) process.stderr.write(d); });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
const call = async (path, { body, cookie, headers = {}, method = body === undefined ? 'GET' : 'POST' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...headers, ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie()[0]?.split(';')[0] };
};
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', ...ENV }, /studio on http/);
  const { connect } = await import(new URL('db/client.mjs', web));
  const S = await import(new URL('db/showrooms.mjs', web));
  const { createRoom, getRoom } = await import(new URL('db/rooms.mjs', web));
  const { startGeneration } = await import(new URL('db/generate.mjs', web));
  const { PROVIDERS } = await import(new URL('db/providers/index.mjs', web));
  process.env.DATABASE_URL = DB;
  const sql = connect();
  const sup = (await call('/api/admin/login', { body: { password: ENV.ADMIN_PASSWORD } })).cookie;
  check((await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Temple Co', owner: { name: 'Owner', email: 'owner@test.local', password: 'owner-pass-12345' } } })).status === 200, 'create temple');
  const s = await S.getShowroom(sql, 'temple-co');
  const cfg = await S.getConfig(sql, s.activeConfigId);
  const photo = 'previews/temples/temple-co/om.webp';
  cfg.dataset.categories.push({ id: 'temples', name: 'Temples', types: [{ id: 'own-temples', name: 'Corian temple', variants: [
    { id: 'om-temple', name: 'Om Temple', preview: photo + '?v=1', palette: [{ id: 'om-temple', name: 'As shown', hex: '#8E7249', preview: photo + '?v=1' }] },
    { id: 'sneaky', name: 'Sneaky', preview: 'clients/someone/private.jpg', palette: [] }] }] });
  await S.saveConfig(sql, cfg.id, cfg.dataset);
  const lead = 's_20261218_abc123';
  await sql`insert into leads (id, name, phone, email, consent, created_at, updated_at) values (${lead}, 'V', '9000000000', 'v@test.local', true, now(), now())`;
  const files = {}, store = { put: async (k, v) => { files[k] = v; }, url: (k) => 'https://img.test/' + k };
  const jpg = await sharp({ create: { width: 200, height: 150, channels: 3, background: '#999' } }).jpeg().toBuffer();
  const mk = async () => createRoom(sql, store, { clientId: lead, source: 'upload', roomType: 'living_room', tagSource: 'client', original: jpg, originalExt: 'jpg', work: jpg, width: 200, height: 150 });

  // ---- the pipeline: the temple's picture and name reach the model ----
  const mask = (await sharp({ create: { width: 200, height: 150, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64');
  const pick = { type: 'own-temples', variant: 'om-temple', colour: 'om-temple', colourName: 'As shown', hex: '#8E7249', area: { mask, label: 'Wall' } };
  const room = await mk();
  const view = await getRoom(sql, store, room.id, room.token);
  const got = [], asked = [];
  const providers = { muse: { ...PROVIDERS.muse, edit: async (a) => { asked.push(a); return { image: jpg, model: 'fake' }; } } };
  const deps = { together: true, providers, fetchBuf: async (u) => { got.push(u); return files[u.replace('https://img.test/', '')] ?? jpg; } };
  const { _job, ...gen } = await startGeneration(sql, store, view, { selections: [pick], showroom: 'temple-co' }, deps);
  await _job;
  const [row] = await sql`select status, error, prompt from generations where id = ${gen.id}`;
  check(row.status === 'done', `generation: ${row.status} ${row.error}`);
  const [pb] = await sql`select pasted_back from generations where id = ${gen.id}`;
  check(pb.pasted_back === false, 'a temple must keep the model\'s whole picture (not pasted back into a box)');
  check(got.includes('https://img.test/' + photo), 'the temple photo was not sent: ' + got.join(' '));
  check(/Corian temple \(a home temple, mandir\) shown in the third image/.test(row.prompt) && !/As shown|8E7249|8e7249/.test(row.prompt), 'prompt wording: ' + row.prompt.split('EDIT TO MAKE')[1]?.slice(0, 900));
  const refused = async (p, extra) => startGeneration(sql, store, view, { selections: [p], ...extra }, deps).then(() => 'accepted', (e) => e.message);
  check(/not available/.test(await refused(pick, {})), 'without a workspace link the temple must stay unknown');
  check(/not available/.test(await refused(pick, { showroom: 'agneya' })), 'the master link must not know the temple');
  check(/no picture yet/.test(await refused({ type: 'own-temples', variant: 'sneaky', area: { mask } }, { showroom: 'temple-co' })), 'a stored file outside previews/ must never be read');

  // ---- the workspace's own AI limits (admin > Workspaces > AI picture limits) ----
  await sql`update leads set showroom_id = 'temple-co' where id = ${lead}`;   // what opening the workspace link does
  const limit = (ai) => S.updateShowroom(sql, 'temple-co', { branding: { ...s.branding, ai } });
  const room2 = await mk(); const view2 = await getRoom(sql, store, room2.id, room2.token);
  const tryGen = (extra = {}) => startGeneration(sql, store, view2, { selections: [pick], showroom: 'temple-co', ...extra }, deps).then(async (g) => { await g._job; return 'accepted'; }, (e) => e.message + '|' + e.code);
  await limit({ total: 1 });
  check(/cap$/.test(await tryGen()), 'a total of 1 picture for the workspace did not stop the 2nd picture');
  await limit({ total: 0 });
  check(/cap$/.test(await tryGen()), 'a total of 0 did not stop pictures');
  check((await S.aiUsage(sql))['temple-co']?.total >= 1, 'usage count missing');
  await limit({ total: 100 });
  check((await tryGen()) === 'accepted', 'under the total the picture was refused');
  { const hh = await S.aiHistory(sql, { url: (k) => 'x/' + k }, 'temple-co');
    check(hh.total === 100 && hh.used >= 1 && hh.left === hh.total - hh.used && hh.items.length >= 1 && Array.isArray(hh.items[0].changes), 'AI history (used / left / items) is wrong: ' + JSON.stringify({ ...hh, items: hh.items.length })); }
  await limit(null);
  check((await S.getShowroom(sql, 'temple-co')).branding.ai === undefined, 'limits not cleared');
  check(S.cleanAiLimits({ total: '7', perDay: 5 })?.total === 7 && S.cleanAiLimits({ total: -3 }) === null && S.cleanAiLimits({ perDay: 5 }) === null, 'limits are not cleaned');

  // ---- the server routes pass the workspace on ----
  const staff = (await call('/api/auth/google', { body: { credential: jwt('owner@test.local') } })).cookie;
  await sql`insert into settings (key, value) values ('ai', ${sql.json({ pipeline: true, default: 'muse', enabled: ['muse'] })}) on conflict (key) do update set value = excluded.value`;
  for (const path of ['/api/generate', '/api/compare?action=run']) {
    const r2 = await mk();
    const body = { roomId: r2.id, selections: [{ ...pick, area: { whole: true, label: 'Wall' } }] };   // no drawn outline: nothing to download before answering
    const headers = { 'x-room-token': r2.token };
    const no = await call(path, { cookie: staff, headers, body });
    check(no.status === 400, `${path} without showroom: ${no.status} ${no.j.error}`);
    const yes = await call(path, { cookie: staff, headers, body: { ...body, showroom: 'temple-co' } });
    check(yes.status === 202, `${path} with showroom: ${yes.status} ${yes.j.error}`);
  }
  await sql.end();
} catch (e) { problems.push(e.stack ?? String(e)); }
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS workspace-generate');
process.exit(0);
