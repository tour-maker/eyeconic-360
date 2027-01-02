// "Import PDF" screen (super admin), against a throwaway PGlite; starts both servers itself:
//   cd web && npm run build && npm run build:server
//   node tests/import-pdf.mjs http://localhost:4372        (ports 4372 + PGlite 5482 must be free)
// Uploads tests/samples/catalogue-sample.pdf (3 text pages, 2 pictures each): the screen must find the 6 products with their names and
// sizes, let one be unticked, and "Add" must put 5 products (one group) into the chosen category of the MAIN catalogue with their
// pictures served, without changing or removing anything that was there. SHOTDIR=<folder> also saves screenshots.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4372';
const PORT = new URL(BASE).port || '80', PGPORT = '5482';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PW = process.env.ADMIN_PASSWORD || 'ip-' + randomBytes(9).toString('hex');
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const kids = [];
// the server writes pictures and dataset.json into the repo folders: put them back when the test ends
const KEEP = ['studio/catalogue/dataset.json', 'web/public/studio/catalogue/dataset.json'].map((f) => [ROOT + f, readFileSync(ROOT + f)]);
const clean = () => { for (const [f, d] of KEEP) writeFileSync(f, d); for (const r of ['studio/catalogue', 'web/public/studio/catalogue']) rmSync(ROOT + r + '/previews/test-brand', { recursive: true, force: true }); };
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k); let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 40000);
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
process.on('exit', () => { kids.forEach((k) => k.kill('SIGTERM')); clean(); });
let b;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: PW, DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres` }, /studio on http/);
  const login = await fetch(BASE + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const cookies = { Cookie: cookie };
  const dataset = async () => (await fetch(BASE + '/api/admin/dataset', { headers: cookies })).json();
  const before = await dataset();
  const catId = before.categories.find((c) => c.id === 'chairs')?.id ?? before.categories[0].id;
  const idsOf = (d) => JSON.stringify(d.categories.flatMap((c) => c.types.flatMap((t) => [t.id, ...t.variants.map((v) => v.id)])).sort());

  b = await chromium.launch({ channel: 'chrome' });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(e.message));
  p.on('dialog', (d) => d.accept()); p.on('response', (r) => { if (r.url().includes('/api/admin/') && r.status() >= 400) r.text().then((t) => problems.push(r.status() + ' ' + r.url().split('/').pop() + ' ' + t.slice(0, 200))); });
  await p.goto(BASE + '/admin/'); await p.waitForSelector('[data-testid=tab-import]', { timeout: 15000 });
  await p.waitForTimeout(1200); if (await p.locator('[data-testid=guide]').count()) { await p.keyboard.press('Escape'); await p.waitForTimeout(300); }
  await p.click('[data-testid=tab-import]'); await p.waitForSelector('[data-testid=pdf-import-view]');
  await p.selectOption('[data-testid=imp-category]', catId);
  await p.setInputFiles('[data-testid=imp-file]', ROOT + 'tests/samples/catalogue-sample.pdf');
  await p.waitForSelector('[data-testid=imp-card]', { timeout: 60000 });
  await p.waitForFunction(() => /products found/.test(document.querySelector('[data-testid=imp-info]')?.textContent ?? ''), null, { timeout: 30000 });
  const cards = await p.$$eval('[data-testid=imp-card]', (e) => e.map((c) => ({ name: c.querySelector('input[aria-label=Name]').value, size: c.querySelector('input[aria-label=Size]').value })));
  check(cards.length === 6, `found ${cards.length} products, want 6`);
  check(JSON.stringify(cards.map((c) => c.name)) === JSON.stringify(['Oak Table', 'Teak Chair', 'Cane Stool', 'Walnut Bed', 'Ash Sofa', 'Pine Shelf']), `names: ${JSON.stringify(cards.map((c) => c.name))}`);
  check(cards.every((c) => /\d+ x 45 x 80 cm/.test(c.size)), `sizes: ${JSON.stringify(cards.map((c) => c.size))}`);
  if (process.env.SHOTDIR) await p.screenshot({ path: process.env.SHOTDIR + '/import-1-review.png', fullPage: true });
  await p.click('[data-testid=imp-add]');
  await p.waitForSelector('.admin-toast', { timeout: 10000 });
  check((await p.textContent('.admin-toast')).includes('brand'), 'no "enter the brand" message');
  await p.fill('[data-testid=imp-brand]', 'Test Brand'); await p.fill('[data-testid=imp-group]', 'Wood series');
  await p.locator('[data-testid=imp-card] input[type=checkbox]').nth(5).uncheck();
  await p.click('[data-testid=imp-add]');
  await p.waitForSelector('.admin-toast.ok', { timeout: 30000 }).catch(async () => { throw new Error('add failed, toast: ' + (await p.textContent('.admin-toast').catch(() => 'none'))); });
  check((await p.textContent('.admin-toast')).includes('5 products added'), `toast: ${await p.textContent('.admin-toast')}`);
  const after = await dataset();
  const cat = after.categories.find((c) => c.id === catId);
  const ty = cat.types.find((t) => t.brand === 'Test Brand');
  // the page heading of the PDF (SAMPLE COLLECTION) is the group, not the default typed above
  check(ty && ty.name === 'Sample Collection' && ty.variants.length === 5, `type: ${JSON.stringify(ty)?.slice(0, 300)}`);
  check(ty?.variants[0].name === 'Oak Table' && ty.variants[0].fields.brand === 'Test Brand' && /60 x 45 x 80 cm/.test(ty.variants[0].fields.size), `variant: ${JSON.stringify(ty?.variants[0])?.slice(0, 300)}`);
  const img = await fetch(BASE + '/studio/catalogue/' + ty.variants[0].preview);
  check(img.status === 200 && (img.headers.get('content-type') ?? '').includes('webp'), `picture: ${img.status} ${img.headers.get('content-type')}`);
  const oldIds = JSON.parse(idsOf(before)); const newIds = new Set(JSON.parse(idsOf(after)));
  check(oldIds.every((i) => newIds.has(i)), 'something that was there is gone');
  // the same import again must not clash (ids are made unique)
  const post = (body, h = cookies) => fetch(BASE + '/api/admin/catalogue-import', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
  const again = await (await post({ brand: 'Test Brand', categoryId: catId, types: [{ name: ty.name, variants: [{ name: 'Oak Table', preview: ty.variants[0].preview }] }] })).json();
  check(again.ok && again.added === 1, `second import: ${JSON.stringify(again)}`);
  check((await post({ brand: 'X', categoryId: catId, types: [{ name: 'Bad', variants: [{ name: 'a', preview: '../../etc/passwd' }] }] })).status === 400, 'bad path not refused');
  check((await post({}, {})).status === 401, 'import without login not refused');
  // a page whose product pictures and labels are all pictures (no text in the PDF): pictures found, labels read by OCR in the browser,
  // and NO AI request of any kind may be made
  const reqs = []; p.on('request', (r) => reqs.push(r.url()));
  await p.setInputFiles('[data-testid=imp-file]', ROOT + 'tests/samples/labels-as-pictures.pdf');
  await p.waitForFunction(() => /products found/.test(document.querySelector('[data-testid=imp-info]')?.textContent ?? ''), null, { timeout: 120000 });
  const scanned = await p.$$eval('[data-testid=imp-card]', (e) => e.map((c) => ({ name: c.querySelector('input[aria-label=Name]').value, code: c.querySelector('input[aria-label=Code]').value })));
  check(JSON.stringify(scanned) === JSON.stringify([{ name: 'Golden Oak (WT)', code: '3055' }, { name: 'Chocolate Oak (WT)', code: '3056' }, { name: 'Oak Cherry (WT)', code: '3058' }, { name: 'Antique Oak (DD)', code: '3066' }]), `labels read by OCR: ${JSON.stringify(scanned)}`);
  check(!reqs.some((u) => /pdf-read|muse-clean|generativelanguage|meta\.ai/.test(u)), `an AI request was made: ${reqs.filter((u) => /pdf-read|muse|generativelanguage|meta\.ai/.test(u)).join(', ')}`);
} catch (e) { problems.push(String(e.stack ?? e)); }
await b?.close();
if (problems.length) { console.log('FAILED\n' + problems.map((x) => ' - ' + x).join('\n')); process.exit(1); }
console.log('import-pdf: all checks passed'); process.exit(0);
