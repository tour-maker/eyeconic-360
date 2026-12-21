// The category bar of a workspace with a Temple category: Primary (temples only) / Secondary (everything else); a catalogue
// without temples, or a room that hides them, keeps the plain bar. Also the divider between photo and panel (screenshots).
//   cd web && npm run build && npm run build:server
//   node tests/dock-groups.mjs          (ports 4397 + PGlite 5497 must be free; SHOTDIR=<folder> saves screenshots)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { createRequire } from 'node:module';
import { stubLeads, details } from './flow-util.mjs';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = '4397', PGPORT = '5497', BASE = `http://127.0.0.1:${PORT}`;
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
const sharp = createRequire(new URL('../web/package.json', import.meta.url))('sharp');
const photo = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#b9a58c' } }).jpeg().toBuffer();
const SHOT = process.env.SHOTDIR;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', ...ENV }, /studio on http/);
  const sup = (await call('/api/admin/login', { body: { password: ENV.ADMIN_PASSWORD } })).cookie;
  const mkWs = (name, email, branding) => call('/api/admin/showroom-create', { cookie: sup, body: { name, branding, owner: { name: name + ' Owner', email, password: 'owner-pass-12345' } } });
  check((await mkWs('Temple Co', 'owner@test.local', { skin: 'neu', logoUrl: '/brand/360eye-logo.svg', colours: { primary: '#D86B19', accent: '#CF4E0E' } })).status === 200, 'create temple workspace');
  check((await mkWs('Plain Co', 'plain@test.local', {})).status === 200, 'create plain workspace');
  const owner = (await call('/api/admin/login', { body: { email: 'owner@test.local', password: 'owner-pass-12345' } })).cookie;
  const ds = (await call('/api/admin/dataset', { cookie: owner })).j;
  ds.categories.unshift({ id: 'temples', name: 'Temple', icon: 'all', types: [{ id: 'marble-mandir', name: 'Marble Mandir', optionGroup: 'none', fields: [], roomPrompt: 'a mandir', variants: [{ id: 'ganesh', name: 'Ganesh', spec: '', preview: '', palette: [], libraries: [], options: {}, fields: {} }] }] });
  check((await call('/api/admin/dataset', { cookie: owner, method: 'PUT', body: { dataset: ds } })).status === 200, 'owner saves a catalogue with a Temple category');
  b = await chromium.launch({ channel: 'chrome' });
  const visit = async (slug, vp, tag) => {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: vp });
    await stubLeads(ctx, [], { staff: true });
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(tag + ': ' + e.message));
    const g = await call('/api/auth/google', { body: { credential: jwt(slug === 'temple-co' ? 'owner@test.local' : 'plain@test.local') } });
    const [n, v] = g.cookie.split('='); await ctx.addCookies([{ name: n, value: v, url: BASE }]);
    await ctx.addInitScript((u) => { localStorage.setItem('eye_staff_user', u); localStorage.setItem('eye_gate', '1'); }, JSON.stringify(g.j.user));
    await p.goto(BASE + '/s/' + slug + '/'); await details(p);
    await p.setInputFiles('[data-testid=file-photo]', { name: 'Room 1.jpg', mimeType: 'image/jpeg', buffer: photo });
    await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1500);
    return { ctx, p };
  };
  const cats = (p) => p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)).filter((x) => x !== 'groups'));
  for (const [vp, tag] of [[{ width: 1280, height: 800 }, 'wide'], [{ width: 390, height: 844 }, 'phone']]) {
    const { ctx, p } = await visit('temple-co', vp, tag);
    check(await p.getByTestId('cat-groups').isVisible(), tag + ': no Primary / Secondary tabs');
    check((await p.getByTestId('group-primary').getAttribute('aria-selected')) === 'true', tag + ': Primary is not the first tab');
    let list = await cats(p);
    check(list.length === 1 && list[0] === 'temples', tag + ': Primary should hold only the temples: ' + list);
    if (SHOT) await p.screenshot({ path: SHOT + '/groups-' + tag + '-primary.png' });
    await p.getByTestId('group-secondary').click(); await p.waitForTimeout(400);
    list = await cats(p);
    check(list.length > 3 && !list.includes('temples'), tag + ': Secondary should hold the other categories: ' + list);
    if (SHOT) await p.screenshot({ path: SHOT + '/groups-' + tag + '-secondary.png' });
    await p.getByTestId('group-primary').click(); await p.waitForTimeout(300);
    await p.getByTestId('cat-temples').click(); await p.waitForTimeout(500);
    if (await p.getByTestId('mark-all').count()) { await p.getByTestId('mark-all').click(); await p.waitForTimeout(800); }
    check(await p.locator('.editor:not(.out)').count() > 0, tag + ': the Temple category did not open');
    if (SHOT) await p.screenshot({ path: SHOT + '/groups-' + tag + '-temple-open.png' });
    await ctx.close();
  }
  const pl = await visit('plain-co', { width: 1280, height: 800 }, 'plain');
  check(!(await pl.p.getByTestId('cat-groups').count()), 'a catalogue without temples shows the tabs');
  check((await cats(pl.p)).length > 3, 'plain bar lost its categories');
  await pl.ctx.close();
} catch (e) { problems.push(e.stack ?? String(e)); }
await b?.close();
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS dock-groups');
process.exit(0);
