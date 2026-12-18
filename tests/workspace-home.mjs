// A workspace's own person, signed in with Google, is taken from the plain studio address to their workspace's studio (its
// look and catalogue) with a link to Add temple; guests and 360Eye's team stay where they are. Throwaway PGlite, Google mocked.
//   cd web && npm run build && npm run build:server
//   node tests/workspace-home.mjs          (ports 4393 + PGlite 5493 must be free; SHOTDIR=<folder> saves screenshots)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = '4393', PGPORT = '5493', BASE = `http://127.0.0.1:${PORT}`;
const CLIENT = 'test-client.apps.googleusercontent.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ENV = { DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0',
  ADMIN_PASSWORD: 'ws-' + randomBytes(9).toString('hex'), SUPER_ADMINS: 'boss@test.local', STAFF_SESSION_SECRET: randomBytes(12).toString('hex'),
  GOOGLE_CLIENT_ID: CLIENT, GOOGLE_TEST_JWKS: JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] }),
  S3_ENDPOINT: '', S3_BUCKET: '', S3_ACCESS_KEY_ID: '' };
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
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
const call = async (path, { body, cookie, method = body === undefined ? 'GET' : 'POST' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie()[0]?.split(';')[0] };
};
let b;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', ...ENV }, /studio on http/);
  const sup = (await call('/api/admin/login', { body: { password: ENV.ADMIN_PASSWORD } })).cookie;
  check((await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Temple Co', branding: { skin: 'neu', logoUrl: '/brand/360eye-logo.svg', colours: { primary: '#D86B19', accent: '#CF4E0E' } }, owner: { name: 'Temple Owner', email: 'owner@test.local', password: 'owner-pass-12345' } } })).status === 200, 'create temple');
  b = await chromium.launch({ channel: 'chrome' });
  // signed in with Google already, with the person saved on the device as before this change (no workspace field)
  const open = async (email, path = '/') => {
    const g = await call('/api/auth/google', { body: { credential: jwt(email) } });
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const [name, value] = g.cookie.split('=');
    await ctx.addCookies([{ name, value, url: BASE }]);
    const { workspace, manages, ...old } = g.j.user;
    await ctx.addInitScript((u) => { if (!localStorage.getItem('eye_staff_user')) { localStorage.setItem('eye_staff_user', u); localStorage.setItem('eye_gate', '1'); } }, JSON.stringify(old));
    const p = await ctx.newPage(); await p.goto(BASE + path, { waitUntil: 'load' }); await p.waitForTimeout(5000);
    return { ctx, p, user: g.j.user };
  };
  const o = await open('owner@test.local');
  check(o.user.workspace === 'temple-co' && o.user.manages === true, 'owner user: ' + JSON.stringify(o.user));
  check(await o.p.evaluate(() => document.documentElement.dataset.skin) === 'neu', 'owner at / does not get the workspace look, at ' + o.p.url());
  check(await o.p.getByTestId('staff-home').isVisible(), 'owner has no staff home');
  if (process.env.SHOTDIR) await o.p.screenshot({ path: process.env.SHOTDIR + '/owner-home.png' });
  await o.p.getByTestId('staff-menu-button').click();
  check(await o.p.getByTestId('workspace-admin-link').isVisible(), 'owner has no Add temple link');
  check(!(await o.p.getByTestId('admin-link').count()), 'owner has the 360Eye admin link');
  await o.p.getByTestId('workspace-admin-link').click(); await o.p.waitForTimeout(2500);
  check(await o.p.getByTestId('tab-temple').isVisible(), 'Add temple link does not open their admin');
  if (process.env.SHOTDIR) await o.p.screenshot({ path: process.env.SHOTDIR + '/owner-admin.png' });
  await o.ctx.close();
  const s = await open('guest@test.local');
  check(!s.user.workspace && !(await s.p.evaluate(() => document.documentElement.dataset.skin)) && new URL(s.p.url()).pathname === '/', 'a guest was moved: ' + s.p.url());
  await s.ctx.close();
  const t = await open('boss@test.local');
  check(!t.user.workspace && new URL(t.p.url()).pathname === '/' && !(await t.p.evaluate(() => document.documentElement.dataset.skin)), '360Eye super admin was moved');
  await t.ctx.close();
} catch (e) { problems.push(e.stack ?? String(e)); }
await b?.close();
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS workspace-home');
process.exit(0);
