// A used-up AI limit (429) shows one plain toast; the quick preview stays. The AI routes are answered in the browser.
//   cd web && npm run build && npm run build:server
//   node tests/limit-toast.mjs          (ports 4403 + PGlite 5503 must be free; SHOTDIR=<folder> saves screenshots)
//   node tests/dock-groups.mjs          (ports 4403 + PGlite 5503 must be free; SHOTDIR=<folder> saves screenshots)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { createRequire } from 'node:module';
import { stubLeads, details } from './flow-util.mjs';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = '4403', PGPORT = '5503', BASE = `http://127.0.0.1:${PORT}`;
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
  check((await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Temple Co', branding: { skin: 'neu', logoUrl: '/brand/360eye-logo.svg', colours: { primary: '#D86B19', accent: '#CF4E0E' } }, owner: { name: 'Temple Owner', email: 'owner@test.local', password: 'owner-pass-12345' } } })).status === 200, 'create workspace');
  const MSG = 'All AI pictures for this studio are used up. Please ask the studio team for more.';
  b = await chromium.launch({ channel: 'chrome' });
  for (const [vp, tag] of [[{ width: 1280, height: 800 }, 'wide'], [{ width: 390, height: 844 }, 'phone']]) {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: vp });
    await stubLeads(ctx, [], { staff: true });
    let asked = 0;
    await ctx.route('**/api/rooms', (r) => r.fulfill({ status: 201, json: { token: 't', room: { id: 'srv-room' } } }));
    await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
      if (r.request().url().endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
      if (r.request().method() === 'POST') { asked++; return r.fulfill({ status: 429, json: { error: MSG, code: 'cap' } }); }
      return r.fulfill({ json: { generations: [] } });
    });
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(tag + ': ' + e.message));
    const g = await call('/api/auth/google', { body: { credential: jwt('owner@test.local') } });
    const [n, v] = g.cookie.split('='); await ctx.addCookies([{ name: n, value: v, url: BASE }]);
    await ctx.addInitScript((u) => { localStorage.setItem('eye_staff_user', u); localStorage.setItem('eye_gate', '1'); }, JSON.stringify(g.j.user));
    await p.goto(BASE + '/s/temple-co/'); await details(p);
    await p.setInputFiles('[data-testid=file-photo]', { name: 'Room 1.jpg', mimeType: 'image/jpeg', buffer: photo });
    await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1500);
    await p.click('[data-testid=prompt-open]'); await p.fill('[data-testid=prompt-text]', 'Add a marble temple'); await p.click('[data-testid=prompt-generate]');
    const shown = await p.waitForFunction((m) => document.querySelector('.toast')?.textContent?.includes(m), MSG, { timeout: 15000 }).then(() => true, () => false);
    check(asked === 1, tag + ': the server was asked ' + asked + ' times');
    check(shown, tag + ': no limit message; toast = ' + await p.textContent('.toast', { timeout: 1000 }).catch(() => ''));
    if (SHOT) { await p.waitForTimeout(400); await p.screenshot({ path: SHOT + '/limit-toast-' + tag + '.png' }); }
    await ctx.close();
  }
} catch (e) { problems.push(e.stack ?? String(e)); }
await b?.close();
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS limit-toast');
process.exit(0);
