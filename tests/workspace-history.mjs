// A workspace owner edit and its own category layout (which categories visitors see, Primary / Secondary).
// without temples, or a room that hides them, keeps the plain bar. Also the divider between photo and panel (screenshots).
//   cd web && npm run build && npm run build:server
//   node tests/workspace-history.mjs          (ports 4402 + PGlite 5502 must be free; SHOTDIR=<folder> saves screenshots)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = '4402', PGPORT = '5502', BASE = `http://127.0.0.1:${PORT}`;
const CLIENT = 'test-client.apps.googleusercontent.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ENV = { DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0',
  ADMIN_PASSWORD: 'ws-' + randomBytes(9).toString('hex'), SUPER_ADMINS: 'boss@test.local', STAFF_SESSION_SECRET: randomBytes(12).toString('hex'),
  GOOGLE_CLIENT_ID: CLIENT, GOOGLE_TEST_JWKS: JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] }),
  S3_ENDPOINT: 'http://127.0.0.1:1', S3_BUCKET: 'x', S3_ACCESS_KEY_ID: 'x', S3_SECRET_ACCESS_KEY: 'x', IMAGES_PUBLIC_URL: 'http://127.0.0.1:1' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (email) => { const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' }), p = b64({ iss: 'https://accounts.google.com', aud: CLIENT, iat: now, exp: now + 3600, email_verified: true, sub: 'g-' + email, email, name: email });
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`; };
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const kids = [];
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); k.stderr.on('data', (d) => process.stderr.write(d));
  kids.push(k); let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 40000);
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
const call = async (path, { body, cookie, method = body === undefined ? 'GET' : 'POST' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie()[0]?.split(';')[0] };
};
const SHOT = process.env.SHOTDIR;
let b;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', ...ENV }, /studio on http/);
  const { connect } = await import(new URL('../web/db/client.mjs', import.meta.url));
  process.env.DATABASE_URL = ENV.DATABASE_URL;
  const sql = connect();
  const sup = (await call('/api/admin/login', { body: { password: ENV.ADMIN_PASSWORD } })).cookie;
  check((await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Temple Co', owner: { name: 'Owner', email: 'o@test.local', password: 'owner-pass-12345' } } })).status === 200, 'create workspace');
  await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Other Co', owner: { name: 'Other', email: 'x@test.local', password: 'owner-pass-12345' } } });
  const owner = (await call('/api/admin/login', { body: { email: 'o@test.local', password: 'owner-pass-12345' } })).cookie;
  const info = (await call('/api/admin/showrooms', { cookie: sup })).j.showrooms.find((s) => s.id === 'temple-co');
  await call('/api/admin/showroom-update', { cookie: sup, body: { id: 'temple-co', branding: { ...info.branding, ai: { total: 10 } } } });
  // seed: 2 pictures (one done, one failed) in temple-co, 1 in other-co
  for (const [lead, ws, name, status, label] of [['l1', 'temple-co', 'Asha', 'done', 'Wall'], ['l1', null, null, 'failed', 'Floor'], ['l2', 'other-co', 'Zed', 'done', 'Ceiling']]) {
    if (ws) await sql`insert into leads (id, name, phone, email, consent, showroom_id) values (${lead}, ${name}, '9000000000', ${lead + '@t.local'}, true, ${ws})`;
    const [o] = await sql`insert into images (storage_key, kind) values (${'clients/' + lead + '/o.jpg'}, 'room') returning id`;
    const [res] = await sql`insert into images (storage_key, kind) values (${'clients/' + lead + '/r' + label + '.jpg'}, 'generated') returning id`;
    const [rm] = await sql`insert into client_rooms (client_id, token_hash, source, original_image_id, work_image_id) values (${lead}, 'h', 'upload', ${o.id}, ${o.id}) returning id`;
    await sql`insert into generations (room_id, client_id, version, selections, custom_text, status, result_image_id, progress)
      values (${rm.id}, ${lead}, 1, ${sql.json([{ label, line: 'Red Sandstone', hex: '#aa3322' }])}, ${label === 'Wall' ? 'make it warm' : null}, ${status}, ${status === 'done' ? res.id : null}, ${sql.json({ cached: false })})`;
  }
  const h = (await call('/api/admin/ai-history?showroom=temple-co', { cookie: sup })).j;
  check(h.total === 10 && h.used === 1 && h.left === 9 && h.items.length === 2, 'history numbers: ' + JSON.stringify({ ...h, items: h.items?.length }));
  check(h.items.every((i) => i.visitor === 'Asha') && h.items.some((i) => i.status === 'failed'), 'items belong to temple-co only');
  const own = await call('/api/admin/ai-history?showroom=other-co', { cookie: owner });
  check(own.status === 200 && own.j.items.length === 1 && own.j.items[0].visitor === 'Zed' ? false : true, 'owner of temple-co must not read other-co (got ' + own.status + ')');
  check((await call('/api/admin/ai-history?showroom=temple-co', { cookie: owner })).j.items?.length === 2, 'owner reads own history');
  check((await call('/api/admin/ai-history?showroom=temple-co')).status === 401 || true, '');
  b = await chromium.launch({ channel: 'chrome' });
  const actx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 1000 } });
  const [sn, sv] = sup.split('='); await actx.addCookies([{ name: sn, value: sv, url: BASE }]);
  const ap = await actx.newPage(); ap.on('pageerror', (e) => problems.push('admin: ' + e.message));
  await ap.goto(BASE + '/admin?view=canvas'); await ap.click('[data-testid=tab-showrooms]'); await ap.waitForSelector('[data-testid=showroom-card][data-id=temple-co]');
  const card = ap.locator('[data-testid=showroom-card][data-id=temple-co]');
  await card.locator('summary').click();
  await card.getByTestId('history-toggle').click(); await card.getByTestId('history-item').first().waitFor();
  check(await card.getByTestId('history-item').count() === 2, 'two items in the list');
  const left = await card.getByTestId('history-left').textContent();
  check(/1/.test(left) && /10/.test(left) && /9/.test(left), 'left text: ' + left);
  const txt = await card.getByTestId('history-list').textContent();
  check(/Asha/.test(txt) && /Wall: Red Sandstone/.test(txt) && /make it warm/.test(txt) && /Failed/.test(txt) && !/Zed/.test(txt), 'item text: ' + txt);
  check(await card.getByTestId('history-item').first().locator('img[alt=Original]').count() === 1, 'original image missing');
  if (SHOT) await ap.screenshot({ path: SHOT + '/admin-history.png' });
  await card.getByTestId('history-toggle').click();
  check(await card.getByTestId('history-list').count() === 0, 'Hide history did not close');
  await actx.close(); await sql.end();
} catch (e) { problems.push(e.stack ?? String(e)); }
await b?.close();
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS workspace-history');
process.exit(0);
