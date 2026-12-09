// CLIENT PHONE (migration 019 admin_users.phone): a Client's phone set in admin > Staff is used for their own lead and the
// WhatsApp share.
//   A. server + throwaway PGlite (all migrations): super adds a Client with a phone, bad phone refused, edit / clear it,
//      the staff list shows it, the Client's sign-in and /api/auth/me carry it; Staff / Admin keep working.
//   B. browser (server given): a signed-in Client with a phone -> their lead has that phone, Finish -> WhatsApp opens
//      wa.me/91<phone>; admin Staff tab: phone field when adding a Client, editable phone on a Client row (mocked API).
//   cd web && npm run build && npm run build:server
//   node tests/client-phone.mjs [baseUrl]        (part A uses ports 4309 + PGlite 5459)
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { signedIn, adapt } from './flow-util.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const FIX = ROOT + 'tests/fixtures/';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4300';
const PW = process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const problems = [];
const check = (c, m) => { if (!c) problems.push(m); };

// ---------------- A. server + PGlite ----------------
{
  const PORT = '4309', PGPORT = '5459', SB = `http://127.0.0.1:${PORT}`;
  const CLIENT_ID = 'test-client.apps.googleusercontent.com';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const JWKS = JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] });
  const ENV = { DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`, ROOM_TOKEN_SECRET: 'phone-' + randomBytes(6).toString('hex'),
    S3_ENDPOINT: 'http://127.0.0.1:9', S3_ACCESS_KEY_ID: 'x', S3_SECRET_ACCESS_KEY: 'x', S3_BUCKET: 'test', IMAGES_PUBLIC_URL: 'https://img.test.local',
    GOOGLE_TEST_JWKS: JWKS, GOOGLE_CLIENT_ID: CLIENT_ID, SUPER_ADMINS: 'boss@test.local', STAFF_SESSION_SECRET: 'phone-secret-' + randomBytes(6).toString('hex'), ADMIN_PASSWORD: 'admin-test-pass-1' };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (claims) => { const now = Math.floor(Date.now() / 1000); const h = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
    const p = b64({ iss: 'https://accounts.google.com', aud: CLIENT_ID, iat: now, exp: now + 3600, email_verified: true, sub: 'g-' + claims.email, ...claims });
    return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`; };
  const kids = [];
  const start = (args, env, ready) => new Promise((ok, fail) => {
    const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); kids.push(k);
    let log = ''; const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 30000);
    k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
    k.stderr.on('data', (b) => { log += b; });
    k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
  });
  const call = async (path, { body, cookie } = {}) => {
    const r = await fetch(SB + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, j: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie().find((c) => c.startsWith('eye_staff='))?.split(';')[0] };
  };
  const signIn = (claims) => call('/api/auth/google', { body: { credential: jwt(claims) } });
  try {
    await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
    await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', ...ENV }, /studio on http/);
    const SUP = (await signIn({ email: 'boss@test.local', name: 'Boss' })).cookie;
    check(!!SUP, 'A: super sign-in failed');
    const add = await call('/api/auth/staff', { cookie: SUP, body: { name: 'Cara Client', email: 'cara@test.local', role: 'client', imageLimit: 5, phone: '+91 98765 00077' } });
    check(add.status === 200 && add.j.person?.phone === '9876500077', `A: add client with phone ${add.status} ${JSON.stringify(add.j)}`);
    const bad = await call('/api/auth/staff', { cookie: SUP, body: { name: 'Bad Phone', email: 'bad@test.local', role: 'client', phone: '12345' } });
    check(bad.status === 400 && /10-digit/.test(bad.j.error ?? ''), `A: bad phone not refused ${bad.status} ${JSON.stringify(bad.j)}`);
    const staffAdd = await call('/api/auth/staff', { cookie: SUP, body: { name: 'Sam Staff', email: 'sam@test.local', role: 'staff' } });
    check(staffAdd.status === 200 && staffAdd.j.person?.phone == null, `A: staff add ${staffAdd.status} ${JSON.stringify(staffAdd.j)}`);
    const list = await call('/api/auth/staff', { cookie: SUP });
    check(list.j.staff?.find((s) => s.email === 'cara@test.local')?.phone === '9876500077', `A: list phone ${JSON.stringify(list.j)}`);
    check(list.j.staff?.find((s) => s.email === 'cara@test.local')?.imageLimit === 5, 'A: Meet\'s picture limit changed by the phone');
    const cara = await signIn({ email: 'cara@test.local', name: 'Cara G' });
    check(cara.status === 200 && cara.j.user?.role === 'client' && cara.j.user?.phone === '9876500077', `A: client sign-in ${JSON.stringify(cara.j)}`);
    check((await call('/api/auth/me', { cookie: cara.cookie })).j.user?.phone === '9876500077', 'A: /me has no phone');
    const id = add.j.person.id;
    const upd = await call('/api/auth/staff?action=update', { cookie: SUP, body: { id, phone: '9123456780' } });
    check(upd.status === 200 && upd.j.person?.phone === '9123456780' && upd.j.person?.imageLimit === 5, `A: update phone ${JSON.stringify(upd.j)}`);
    check((await call('/api/auth/me', { cookie: cara.cookie })).j.user?.phone === '9123456780', 'A: /me phone not updated');
    const clr = await call('/api/auth/staff?action=update', { cookie: SUP, body: { id, phone: null } });
    check(clr.status === 200 && clr.j.person?.phone === null, `A: clear phone ${JSON.stringify(clr.j)}`);
    const keep = await call('/api/auth/staff?action=update', { cookie: SUP, body: { id, name: 'Cara C' } });
    check(keep.status === 200 && keep.j.person?.phone === null && keep.j.person?.name === 'Cara C', 'A: a name change touched the phone');
    check((await call('/api/auth/staff?action=update', { cookie: cara.cookie, body: { id, phone: '9876500077' } })).status === 403, 'A: a client could change a phone');
  } catch (e) { problems.push('A: ' + (e.stack ?? e)); }
  finally { kids.forEach((k) => k.kill('SIGTERM')); }
}

// ---------------- B. browser ----------------
const b = await chromium.launch();
const CLIENT = { id: 42, email: 'client@example.com', name: 'Cara Client', role: 'client', picture: null, phone: '9876500077' };
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  ctx.on('page', adapt);
  const leads = [];
  await signedIn(ctx, CLIENT);
  await ctx.addInitScript(() => { window.open = (u) => { window.__opened = String(u); return null; }; });
  await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ json: { salt: null, hashes: [] } }));
  await ctx.route('**/api/lead', (r) => { leads.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, stored: true } }); });
  await ctx.route('**/api/history', (r) => r.fulfill({ json: { rooms: [] } }));
  await ctx.route('**/api/rooms', (r) => r.fulfill({ json: { token: 'test', room: { id: 'test-room' } } }));
  await ctx.route('**/api/designs', (r) => r.fulfill({ json: { ok: true, stored: true } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  try {
    await p.goto(BASE + '/');
    await p.waitForSelector('[data-testid=custom-card]', { timeout: 15000 });
    await p.waitForTimeout(600);
    const l = leads.at(-1);
    check(l && l.email === CLIENT.email && l.phone === CLIENT.phone, `B ${tag}: client lead phone ${JSON.stringify(l)}`);
    await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
    await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
    await p.locator('[data-testid=finish-share]').first().click();
    await p.waitForSelector('[data-testid=takehome]');
    await p.click('[data-testid=share]'); await p.waitForTimeout(300);
    const wa = await p.evaluate(() => window.__opened ?? '');
    check(wa.startsWith('https://wa.me/919876500077?'), `B ${tag}: WhatsApp not to the client's phone: ${wa.slice(0, 80)}`);
  } catch (e) { problems.push(`B ${tag}: ${e.message}`); }
  await ctx.close();
}
// admin Staff tab (mocked staff API): phone when adding a Client, editable phone on a Client row
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const r = await ctx.request.post(BASE + '/api/admin/login', { data: { password: PW } });
  check(r.ok(), `admin login failed (${r.status()})`);
  const staff = [
    { id: 1, name: 'Super Sam', email: 'sam@example.com', role: 'super', disabled: false, createdAt: null, lastSeenAt: null },
    { id: 2, name: 'Cara Client', email: 'cara@example.com', role: 'client', disabled: false, createdAt: null, lastSeenAt: null, imageLimit: 5, imageUsed: 1, phone: '9876500077' },
  ];
  const posts = [];
  await ctx.route('**/api/auth/me', (rt) => rt.fulfill({ json: { user: { id: 1, email: 'sam@example.com', name: 'Super Sam', role: 'super', picture: null } } }));
  await ctx.route('**/api/auth/staff**', async (rt) => {
    const req = rt.request();
    if (req.method() === 'GET') return rt.fulfill({ json: { staff } });
    const body = req.postDataJSON(); posts.push({ url: req.url(), body });
    if (req.url().includes('action=update')) { const s = staff.find((x) => x.id === body.id); Object.assign(s, body); return rt.fulfill({ json: { person: s } }); }
    const s = { id: staff.length + 1, ...body, disabled: false, createdAt: null, lastSeenAt: null }; staff.push(s); return rt.fulfill({ json: { person: s } });
  });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`admin: ${e.message}`));
  try {
    await p.goto(BASE + '/admin#staff');
    await p.waitForSelector('[data-testid=staff-row]', { timeout: 15000 });
    const phoneIn = p.locator('[data-testid=staff-row][data-role=client] [data-testid=staff-phone]');
    check(await phoneIn.inputValue() === '9876500077', 'admin: client row phone not shown');
    check(await p.locator('[data-testid=staff-row][data-role=super] [data-testid=staff-phone]').count() === 0, 'admin: phone input on a non-client row');
    await phoneIn.fill('91234 56780'); await phoneIn.press('Enter'); await p.waitForTimeout(500);
    const up = posts.find((x) => x.url.includes('action=update'));
    check(up && up.body.id === 2 && up.body.phone === '9123456780', `admin: phone update sent ${JSON.stringify(up)}`);
    check(await p.locator('[data-testid=staff-new-phone]').count() === 0, 'admin: phone field shown for a Staff role');
    await p.selectOption('[data-testid=staff-new-role]', 'client');
    check(await p.locator('[data-testid=staff-new-phone]').isVisible(), 'admin: no phone field when adding a Client');
    await p.fill('[data-testid=staff-new-name]', 'Neel Client'); await p.fill('[data-testid=staff-new-email]', 'neel@example.com');
    await p.fill('[data-testid=staff-new-phone]', '12');
    check(await p.locator('[data-testid=staff-new-add]').isDisabled(), 'admin: Add allowed with a bad phone');
    await p.fill('[data-testid=staff-new-phone]', '98765 00011'); await p.click('[data-testid=staff-new-add]'); await p.waitForTimeout(500);
    const ad = posts.find((x) => !x.url.includes('action=update'));
    check(ad && ad.body.role === 'client' && ad.body.phone === '98765 00011', `admin: add sent ${JSON.stringify(ad)}`);
    await p.screenshot({ path: `${process.env.HOME}/Downloads/test-photos/ui-check/admin-client-phone.png` });
  } catch (e) { problems.push(`admin: ${e.message}`); }
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL client-phone\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('PASS client-phone: phone saved/edited/cleared on a Client (server + PGlite), on their sign-in and /me; their lead + WhatsApp use it (390x844, 1440x900); admin Staff tab add + edit');
