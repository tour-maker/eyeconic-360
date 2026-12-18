// Does a NEW category (e.g. "Mandir") reach visitors? (FEATURE_SHOWROOMS=1, throwaway PGlite; starts both servers itself)
//   cd web && npm run build && npm run build:server
//   node tests/new-category.mjs            (ports 4391 + PGlite 5492 must be free)
// The rule it checks: a photo whose name matches no room type ("Room 1", "Pooja room") shows every category; a photo named
// after a room type ("Living room") shows the new one only once it is ticked under Catalogue > Room categories.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = '4391', PGPORT = '5492', BASE = `http://localhost:${PORT}`, PW = 'nc-' + randomBytes(9).toString('hex');
const problems = []; const check = (ok, m) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); if (!ok) problems.push(m); };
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
const call = async (path, { body, cookie, method = body ? 'POST' : 'GET' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})), r };
};
const cookieOf = (x) => x.r.headers.getSetCookie()[0].split(';')[0];
let b;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: PW, DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`, S3_ENDPOINT: '' }, /studio on http/);
  const sup = cookieOf(await call('/api/admin/login', { body: { password: PW } }));
  await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Temple Co', owner: { name: 'Tara Owner', email: 'owner@test.local', password: 'owner-pass-12345' } } });
  const owner = cookieOf(await call('/api/admin/login', { body: { email: 'owner@test.local', password: 'owner-pass-12345' } }));
  // the same shape the Catalogue tab's "Add category" makes, saved the way the tab saves it
  const d = (await call('/api/admin/dataset', { cookie: owner })).j;
  d.categories.push({ id: 'mandir', name: 'Mandir', icon: 'all', types: [], archived: [] });
  check((await call('/api/admin/dataset', { cookie: owner, method: 'PUT', body: { dataset: d } })).status === 200, 'owner saves a new category');
  check((await call('/api/admin/temple-add', { cookie: owner, body: { categoryId: 'mandir', name: 'Marble Ganesh Mandir' } })).status === 200, 'a temple is added to the new category');

  b = await chromium.launch({ channel: 'chrome' });
  const visit = async (photoName) => {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
    await stubLeads(ctx);
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${photoName}: ${e.message}`));
    await p.goto(BASE + '/s/temple-co/'); await details(p);
    await p.setInputFiles('[data-testid=file-photo]', ROOT + 'tests/fixtures/phone-photo.jpg');
    await p.waitForSelector('[data-testid=names-continue]');
    if (photoName) await p.fill('[data-testid=name-0]', photoName);
    await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
    const cats = await p.$$eval('[data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    let offered = false;
    if (cats.includes('mandir')) {
      await p.click('[data-testid=cat-mandir]');
      await p.click('[data-testid=mark-all]', { timeout: 4000 }); await p.waitForTimeout(1500);
      if (process.env.VERBOSE) console.log('panel:', await p.locator('[data-testid=panel]').allInnerTexts(), 'editor states:', await p.locator('.editor').count());
      offered = await p.getByText('Marble Ganesh Mandir').first().waitFor({ timeout: 5000 }).then(() => true, () => false);
      if (process.env.SHOTDIR) await p.screenshot({ path: `${process.env.SHOTDIR}/new-category.png` });
    }
    await ctx.close();
    return { shown: cats.includes('mandir'), offered, cats };
  };
  for (const name of ['', 'Pooja room']) { const r = await visit(name); check(r.shown && r.offered, `photo "${name || 'Room 1'}": Mandir shown=${r.shown}, temple offered=${r.offered}`); }
  const before = await visit('Living room');
  check(!before.shown, `photo "Living room" before ticking: Mandir shown=${before.shown} (expected hidden)`);
  const d2 = (await call('/api/admin/dataset', { cookie: owner })).j;
  d2.roomKinds.find((k) => k.id === 'living').categories.push('mandir');
  check((await call('/api/admin/dataset', { cookie: owner, method: 'PUT', body: { dataset: d2 } })).status === 200, 'owner ticks Mandir for Living room');
  const after = await visit('Living room');
  check(after.shown && after.offered, `photo "Living room" after ticking: Mandir shown=${after.shown}, temple offered=${after.offered}`);
} catch (e) { problems.push(e.stack ?? String(e)); console.log(e.message); } finally { await b?.close(); }
console.log(problems.length ? `FAIL (${problems.length})` : 'PASS new-category');
process.exit(problems.length ? 1 : 0);
