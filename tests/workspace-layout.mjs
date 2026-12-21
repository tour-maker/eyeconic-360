// A workspace owner edit and its own category layout (which categories visitors see, Primary / Secondary).
// without temples, or a room that hides them, keeps the plain bar. Also the divider between photo and panel (screenshots).
//   cd web && npm run build && npm run build:server
//   node tests/workspace-layout.mjs          (ports 4401 + PGlite 5501 must be free; SHOTDIR=<folder> saves screenshots)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { createRequire } from 'node:module';
import { stubLeads, details } from './flow-util.mjs';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = '4401', PGPORT = '5501', BASE = `http://127.0.0.1:${PORT}`;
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
  const mk = await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Temple Co', branding: { skin: 'neu', logoUrl: '/brand/360eye-logo.svg' }, owner: { name: 'Old Owner', email: 'old@test.local', password: 'owner-pass-12345' } } });
  check(mk.status === 200, 'create workspace');
  const owner = (await call('/api/admin/login', { body: { email: 'old@test.local', password: 'owner-pass-12345' } })).cookie;
  const ds = (await call('/api/admin/dataset', { cookie: owner })).j;
  ds.categories.unshift({ id: 'temples', name: 'Temple', icon: 'all', types: [{ id: 'marble-mandir', name: 'Marble Mandir', optionGroup: 'none', fields: [], roomPrompt: 'a mandir', variants: [{ id: 'ganesh', name: 'Ganesh', spec: '', preview: '', palette: [], libraries: [], options: {}, fields: {} }] }] });
  check((await call('/api/admin/dataset', { cookie: owner, method: 'PUT', body: { dataset: ds } })).status === 200, 'owner saves a catalogue with temples');
  const served = async () => (await call('/api/showroom/temple-co/dataset.json')).j.categories.map((c) => `${c.id}${c.group ? ':' + c.group : ''}`);
  const all = await served();
  check(all.length > 3 && all.every((x) => !x.includes(':')), 'before a layout every category is served: ' + all);
  // --- layout: Temple primary, Wall secondary, everything else hidden
  const info = (await call('/api/admin/showrooms', { cookie: sup })).j.showrooms.find((s) => s.id === 'temple-co');
  const upd = (branding) => call('/api/admin/showroom-update', { cookie: sup, body: { id: 'temple-co', branding } });
  check((await upd({ ...info.branding, layout: { primary: ['temples'], secondary: ['wall', 'nope!', 'wall'] } })).status === 200, 'set layout');
  check(JSON.stringify(await served()) === JSON.stringify(['temples:primary', 'wall:secondary']), 'layout not applied: ' + await served());
  check((await upd({ colours: { primary: '#D86B19' } })).status === 200, 'branding save without layout');
  check(JSON.stringify(await served()) === JSON.stringify(['temples:primary', 'wall:secondary']), 'a branding save dropped the layout');
  const row = (await call('/api/admin/showrooms', { cookie: sup })).j.showrooms.find((s) => s.id === 'temple-co');
  check(row.branding.skin === 'neu', 'a branding save without a skin must keep the skin');
  // the workspace owner can set it too, and the admin's own catalogue still has every category
  check((await call('/api/admin/dataset', { cookie: owner })).j.categories.length > 3, 'the owner still edits the full catalogue');
  // --- owner edit
  check((await call('/api/admin/showroom-owner', { cookie: owner, body: { id: 'temple-co', email: 'x@test.local' } })).status === 403, 'owner must not edit owners');
  const ed = await call('/api/admin/showroom-owner', { cookie: sup, body: { id: 'temple-co', name: 'New Owner', phone: '9876543210', email: 'new@test.local' } });
  check(ed.status === 200 && ed.j.showroom.owner.email === 'new@test.local' && ed.j.showroom.owner.name === 'New Owner', 'owner edit: ' + JSON.stringify(ed.j));
  check((await call('/api/admin/login', { body: { email: 'old@test.local', password: 'owner-pass-12345' } })).status !== 200, 'old email still logs in');
  check((await call('/api/admin/login', { body: { email: 'new@test.local', password: 'owner-pass-12345' } })).status === 200, 'new email cannot log in with the same password');
  check((await call('/api/admin/session', { cookie: owner })).j.ok !== true, 'old session survived an email change');
  check((await call('/api/admin/showroom-owner', { cookie: sup, body: { id: 'temple-co', email: 'bad' } })).status === 400, 'bad email accepted');
  check((await call('/api/admin/showroom-update', { cookie: sup, body: { id: 'temple-co', name: 'Temple Co 2' } })).j.showroom.name === 'Temple Co 2', 'rename');
  // --- visitor sees two tabs: Temple (primary) and Wall (secondary)
  b = await chromium.launch({ channel: 'chrome' });
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
  await stubLeads(ctx, [], { staff: true });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(e.message));
  const g = await call('/api/auth/google', { body: { credential: jwt('new@test.local') } });
  const [gn, gv] = g.cookie.split('='); await ctx.addCookies([{ name: gn, value: gv, url: BASE }]);
  await ctx.addInitScript((u) => { localStorage.setItem('eye_staff_user', u); localStorage.setItem('eye_gate', '1'); }, JSON.stringify(g.j.user));
  await p.goto(BASE + '/s/temple-co/'); await details(p);
  await p.setInputFiles('[data-testid=file-photo]', { name: 'Room 1.jpg', mimeType: 'image/jpeg', buffer: photo });
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1500);
  const cats = (q) => q.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)).filter((x) => x !== 'groups'));
  check(await p.getByTestId('cat-groups').isVisible(), 'no Primary / Secondary tabs');
  check(JSON.stringify(await cats(p)) === JSON.stringify(['temples']), 'Primary: ' + await cats(p));
  await p.getByTestId('group-secondary').click(); await p.waitForTimeout(300);
  check(JSON.stringify(await cats(p)) === JSON.stringify(['wall']), 'Secondary: ' + await cats(p));
  await ctx.close();
  // --- the admin page: edit the owner and choose categories by hand
  const actx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 1000 } });
  const [sn, sv] = sup.split('='); await actx.addCookies([{ name: sn, value: sv, url: BASE }]);
  const ap = await actx.newPage(); ap.on('pageerror', (e) => problems.push('admin: ' + e.message));
  await ap.goto(BASE + '/admin?view=canvas'); await ap.click('[data-testid=tab-showrooms]'); await ap.waitForSelector('[data-testid=showroom-card][data-id=temple-co]');
  const card = ap.locator('[data-testid=showroom-card][data-id=temple-co]');
  await card.locator('summary').click();
  check((await card.getByTestId('owner-email').inputValue()) === 'new@test.local', 'owner email not shown in the form');
  await card.getByTestId('owner-name').fill('Third Owner'); await card.getByTestId('owner-email').fill('third@test.local'); await card.getByTestId('owner-save').click();
  await ap.waitForTimeout(1200);
  check(/Third Owner · third@test.local/.test(await card.getByTestId('showroom-owner').textContent()), 'header did not show the new owner');
  check((await call('/api/admin/login', { body: { email: 'third@test.local', password: 'owner-pass-12345' } })).status === 200, 'login with the email typed in the form');
  await card.getByTestId('layout-open').click(); await card.getByTestId('layout-row').first().waitFor();
  check((await card.getByTestId('layout-row').count()) > 3, 'category list missing');
  for (const r of await card.getByTestId('layout-row').all()) { const id = await r.getAttribute('data-id'); await r.getByTestId('layout-where').selectOption(id === 'temples' ? 'primary' : id === 'floor' ? 'secondary' : 'off'); }
  if (process.env.SHOTDIR) await ap.screenshot({ path: process.env.SHOTDIR + '/admin-layout.png' });
  await card.getByTestId('layout-save').click(); await ap.waitForTimeout(1200);
  check(JSON.stringify(await served()) === JSON.stringify(['temples:primary', 'floor:secondary']), 'layout from the form: ' + await served());
  // one People screen: workspace people and the 360Eye (Google) team together, no separate Staff tab
  check(!(await ap.getByTestId('tab-staff').count()), 'a separate Staff tab is still there');
  check(/People/.test(await ap.getByTestId('tab-users').textContent()), 'the Users tab is not called People');
  await ap.getByTestId('tab-users').click(); await ap.waitForSelector('[data-testid=user-row]');
  check(await ap.locator('[data-testid=users-view] [data-testid=staff-view]').count() === 1, 'the 360Eye team is not on the People screen');
  await ap.getByTestId('tab-showrooms').click(); await ap.waitForSelector('[data-testid=showroom-card][data-id=temple-co]');
  await card.locator('summary').click();
  await card.getByTestId('limit-hour').fill('4'); await card.getByTestId('limit-day').fill('30'); await card.getByTestId('limits-save').click(); await ap.waitForTimeout(1200);
  const lim = (await call('/api/admin/showrooms', { cookie: sup })).j.showrooms.find((x) => x.id === 'temple-co').branding;
  check(lim.ai?.perVisitorHour === 4 && lim.ai?.perDay === 30, 'limits from the form: ' + JSON.stringify(lim.ai));
  check(JSON.stringify(lim.layout?.primary) === JSON.stringify(['temples']), 'saving limits dropped the category layout');
  await actx.close();
  const third = (await call('/api/admin/login', { body: { email: 'third@test.local', password: 'owner-pass-12345' } })).cookie;
  const cur = (await call('/api/admin/showrooms', { cookie: sup })).j.showrooms.find((x) => x.id === 'temple-co').branding;
  await call('/api/admin/showroom-update', { cookie: third, body: { id: 'temple-co', branding: { ...cur, ai: { perVisitorHour: 999, perDay: 99999 } } } });
  check((await call('/api/admin/showrooms', { cookie: sup })).j.showrooms.find((x) => x.id === 'temple-co').branding.ai?.perVisitorHour === 4, 'a workspace admin changed the AI limits');
  // --- reset
  check((await upd({ ...row.branding, layout: null })).status === 200, 'reset layout');
  check((await served()).length === all.length, 'reset did not bring every category back');
} catch (e) { problems.push(e.stack ?? String(e)); }
await b?.close();
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS workspace-layout');
process.exit(0);
