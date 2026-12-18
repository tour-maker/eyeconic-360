// Workspace skin "neu" (FEATURE_SHOWROOMS=1), against a throwaway PGlite; starts both servers itself:
//   cd web && npm run build && npm run build:server
//   node tests/skin-neu.mjs http://localhost:4361        (ports 4361 + PGlite 5471 must be free)
// Server: skin is saved and served on GET /api/showroom/<slug>, an unknown skin is refused, saving branding without a skin keeps it.
// Browser: the neu workspace link gets data-skin="neu" + light theme + its logo + accent colour; a plain workspace and the
// master link look exactly as before (no data-skin).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4361';
const PORT = new URL(BASE).port || '80', PGPORT = '5471';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PW = process.env.ADMIN_PASSWORD || 'sk-' + randomBytes(9).toString('hex');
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
const call = async (path, { body, cookie } = {}) => {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})), r };
};
let b;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: PW, DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres` }, /studio on http/);
  const sup = (await call('/api/admin/login', { body: { password: PW } })).r.headers.getSetCookie()[0].split(';')[0];
  const mk = (name, email, branding) => call('/api/admin/showroom-create', { cookie: sup, body: { name, branding, owner: { name: name + ' Owner', email, password: 'owner-pass-12345' } } });
  check((await mk('Designo Temple', 'o1@test.local', { logoUrl: '/brand/360eye-logo.svg', skin: 'neu', colours: { primary: '#D86B19', accent: '#CF4E0E' } })).status === 200, 'create neu workspace');
  check((await mk('Plain Studio', 'o2@test.local', {})).status === 200, 'create plain workspace');
  check((await mk('Bad Skin', 'o3@test.local', { skin: 'glitter' })).status === 400, 'an unknown skin was accepted');

  const pub = await call('/api/showroom/designo-temple');
  check(pub.j.branding?.skin === 'neu' && pub.j.branding?.colours?.primary === '#D86B19', `public branding: ${JSON.stringify(pub.j)}`);
  check((await call('/api/showroom/plain-studio')).j.branding?.skin == null, 'plain workspace has a skin');
  // saving branding without a skin (an older admin page) keeps the skin
  await call('/api/admin/showroom-update', { cookie: sup, body: { id: 'designo-temple', branding: { logoUrl: '/brand/360eye-logo.svg', colours: { primary: '#D86B19', accent: '#CF4E0E' } } } });
  check((await call('/api/showroom/designo-temple')).j.branding?.skin === 'neu', 'saving without skin dropped it');
  // switching it off
  await call('/api/admin/showroom-update', { cookie: sup, body: { id: 'plain-studio', branding: { skin: 'neu' } } });
  check((await call('/api/showroom/plain-studio')).j.branding?.skin === 'neu', 'could not turn a skin on');
  await call('/api/admin/showroom-update', { cookie: sup, body: { id: 'plain-studio', branding: { skin: '' } } });
  check((await call('/api/showroom/plain-studio')).j.branding?.skin == null, 'could not turn a skin off');

  // browser
  b = await chromium.launch({ channel: 'chrome' });
  const look = async (path, shot) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' }); // an OS in dark mode must not leak into the skin
    const p = await ctx.newPage(); await p.goto(BASE + path, { waitUntil: 'networkidle' }); await p.waitForTimeout(800);
    const r = await p.evaluate(() => { const h = document.documentElement; return { skin: h.dataset.skin ?? null, theme: h.dataset.theme, logo: h.dataset.skinLogo ?? null, accent: h.style.getPropertyValue('--skin-accent'), bg: getComputedStyle(document.body).backgroundColor }; });
    if (shot) await p.screenshot({ path: shot });
    await ctx.close(); return r;
  };
  const neu = await look('/s/designo-temple/', process.env.SHOT);
  check(neu.skin === 'neu' && neu.theme === 'light' && neu.logo === '1' && neu.accent === '#D86B19', `neu link: ${JSON.stringify(neu)}`);
  check(neu.bg === 'rgb(241, 230, 219)', `neu page background: ${neu.bg}`);
  const plain = await look('/s/plain-studio/');
  check(plain.skin === null, `plain link got a skin: ${JSON.stringify(plain)}`);
  const master = await look('/');
  check(master.skin === null, `master link got a skin: ${JSON.stringify(master)}`);
  // SHOTDIR=<folder>: also walk a signed-in staff member through the real studio on the neu link and save screenshots
  if (process.env.SHOTDIR) {
    const FIX = new URL('./fixtures/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await stubLeads(ctx);
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`studio: ${e.message}`));
    await p.goto(BASE + '/s/designo-temple/'); await details(p); await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
    await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
    await p.waitForSelector('[data-testid=names-continue]'); await p.screenshot({ path: process.env.SHOTDIR + '/skin-2-names.png' });
    await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1000);
    await p.screenshot({ path: process.env.SHOTDIR + '/skin-3-studio.png' });
    await p.click('[data-testid=cat-floor]'); await p.waitForSelector('[data-testid=panel]', { timeout: 4000 }).catch(() => {}); await p.waitForTimeout(900);
    await p.screenshot({ path: process.env.SHOTDIR + '/skin-4-editor.png' });
    check(await p.evaluate(() => document.documentElement.dataset.skin === 'neu'), 'studio lost the skin');
    await ctx.close();
  }
} catch (e) { problems.push(e.stack ?? String(e)); } finally { await b?.close(); }
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS skin-neu');
process.exit(0);
