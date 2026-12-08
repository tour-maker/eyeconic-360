// /admin Google sign-in against a real server + PGlite, Google mocked (test RSA key in GOOGLE_TEST_JWKS).
//   node tests/admin-google.mjs   (ports 4306 + 5455)
// a fresh RSA key (env GOOGLE_TEST_JWKS); the test signs its own ID tokens.
//   cd web && npm run build && npm run build:server
//   node tests/staff-auth.mjs            (ports 4305 + PGlite 5454 must be free)
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const ROOT = new URL('../', import.meta.url).pathname;
const PORT = '4306', PGPORT = '5455', BASE = `http://127.0.0.1:${PORT}`;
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

import { chromium } from '../web/node_modules/playwright/index.mjs';
const signIn = (claims) => call('/api/auth/google', { body: { credential: jwt(claims) } });
// fake Google button: calls the callback with window.__CRED (a token signed with the test key)
const GSI = `window.google={accounts:{id:{initialize:function(o){window.__cb=o.callback},renderButton:function(el){var b=document.createElement('button');b.textContent='Sign in with Google';b.setAttribute('data-testid','gsi-fake');b.onclick=function(){window.__cb({credential:window.__CRED})};el.innerHTML='';el.appendChild(b)}}}};`;
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
let br;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', ...ENV }, /studio on http/);
  const SUP = (await signIn({ email: 'boss@test.local', name: 'Boss' })).cookie;
  await call('/api/auth/staff', { cookie: SUP, body: { name: 'Asha Staff', email: 'asha@test.local', role: 'staff' } });
  await call('/api/auth/staff', { cookie: SUP, body: { name: 'Mina Admin', email: 'mina@test.local', role: 'admin' } });
  br = await chromium.launch();
  const tryAs = async (email) => {
    const ctx = await br.newContext({ serviceWorkers: 'block' });
    await ctx.route('https://accounts.google.com/gsi/client**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: GSI }));
    const p = await ctx.newPage();
    await p.goto(BASE + '/admin/'); await p.waitForSelector('[data-testid=gsi-fake]', { timeout: 15000 });
    check(await p.locator('[data-testid=use-password]').count() === 1, `${email}: no "Use password instead"`);
    await p.evaluate((c) => { window.__CRED = c; }, jwt({ email, name: email.split('@')[0] }));
    await p.click('[data-testid=gsi-fake]');
    await p.waitForTimeout(2500);
    const out = { inPanel: await p.locator('[data-testid=logout], [data-testid=menu]').count() > 0 && !(await p.locator('[data-testid=gsi-fake]').count()),
      err: await p.locator('[data-testid=admin-google-error]').textContent().catch(() => null), back: await p.locator('[data-testid=admin-back-studio]').count() };
    await ctx.close(); return out;
  };
  for (const e of ['boss@test.local', 'mina@test.local']) { const r = await tryAs(e); check(r.inPanel, `${e}: not in the admin panel (${r.err})`); }
  const st = await tryAs('asha@test.local'); check(!st.inPanel && /Staff can't open the admin panel/.test(st.err ?? '') && st.back === 1, `staff not refused properly: ${JSON.stringify(st)}`);
  const un = await tryAs('nobody@test.local'); check(!un.inPanel && /Not allowed, ask your admin/.test(un.err ?? ''), `unknown not refused: ${JSON.stringify(un)}`);
  // password fallback
  const ctx = await br.newContext({ serviceWorkers: 'block' }); const p = await ctx.newPage();
  await ctx.route('https://accounts.google.com/gsi/client**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: GSI }));
  await p.goto(BASE + '/admin/'); await p.click('[data-testid=use-password]');
  await p.fill('[data-testid=password]', ENV.ADMIN_PASSWORD); await p.click('[data-testid=login]');
  check(await p.waitForSelector('[data-testid=logout], [data-testid=menu]', { timeout: 10000, state: 'attached' }).then(() => true, () => false), 'password fallback did not log in');
  await ctx.close();
  if (problems.length) { console.log(problems.map((x) => '✗ ' + x).join('\n')); process.exitCode = 1; }
  else console.log('admin-google: all passed (super + admin in, staff refused with link back, unknown refused, password fallback works)');
} catch (e) { console.error('admin-google FAILED:', e.stack || e.message); process.exitCode = 1; }
finally { await br?.close(); kids.forEach((k) => k.kill('SIGTERM')); }
