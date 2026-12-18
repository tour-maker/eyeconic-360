// "Add temple" screen (FEATURE_SHOWROOMS=1), against a throwaway PGlite; starts both servers itself:
//   cd web && npm run build && npm run build:server
//   node tests/add-temple.mjs http://localhost:4371        (ports 4371 + PGlite 5481 must be free)
// An editor logs in at /admin with email + password: they see ONLY the Add temple screen (no Catalogue / Leads / Staff / Users /
// Workspaces tabs), add a temple with a photo + colour, and it shows in the list and in their catalogue copy. The workspace owner
// sees Add temple first plus the other tabs, and can add a Temple editor on the Users tab. The master catalogue never changes.
//   SHOTDIR=<folder> also saves screenshots.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4371';
const PORT = new URL(BASE).port || '80', PGPORT = '5481';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const FIX = ROOT + 'tests/fixtures/';
const PW = process.env.ADMIN_PASSWORD || 'at-' + randomBytes(9).toString('hex');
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
  await call('/api/admin/showroom-create', { cookie: sup, body: { name: 'Temple Co', branding: { logoUrl: '/brand/360eye-logo.svg', skin: 'neu', colours: { primary: '#D86B19', accent: '#CF4E0E' } }, owner: { name: 'Tara Owner', email: 'owner@test.local', password: 'owner-pass-12345' } } });
  await call('/api/admin/user-create', { cookie: sup, body: { name: 'Ed Editor', email: 'ed@test.local', role: 'editor', showroomId: 'temple-co', password: 'editor-pass-12345' } });

  b = await chromium.launch({ channel: 'chrome' });
  const shot = (p, n) => process.env.SHOTDIR ? p.screenshot({ path: `${process.env.SHOTDIR}/${n}.png` }) : null;
  const login = async (ctx, email, pw) => {
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${email}: ${e.message}`));
    await p.goto(BASE + '/admin/'); await p.waitForSelector('[data-testid=email]');
    await p.fill('[data-testid=email]', email); await p.fill('[data-testid=password]', pw); await p.click('[data-testid=login]');
    await p.waitForSelector('[data-testid=admin-tabs]', { timeout: 15000 });
    return p;
  };
  const tabs = (p) => p.$$eval('[data-testid=admin-tabs] [role=tab]', (e) => e.map((x) => x.dataset.testid));

  // ---- the editor ----
  const ectx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const ep = await login(ectx, 'ed@test.local', 'editor-pass-12345');
  await ep.waitForSelector('[data-testid=add-temple-view]');
  check(JSON.stringify(await tabs(ep)) === '["tab-temple"]', `editor tabs: ${JSON.stringify(await tabs(ep))}`);
  await ep.waitForSelector('[data-testid=temple-category] option', { state: 'attached' }); await ep.waitForTimeout(500);
  { const k = await ep.evaluate(() => ({ skin: document.documentElement.dataset.skin ?? null, logo: document.documentElement.dataset.skinLogo ?? null, bg: getComputedStyle(document.body).backgroundColor, brand: document.querySelector('.admin-brand .brand-long')?.textContent }));
    check(k.skin === 'neu' && k.logo === '1' && k.bg === 'rgb(241, 230, 219)' && k.brand === 'Temple Co', `editor admin skin: ${JSON.stringify(k)}`); }
  check(!(await ep.locator('[data-testid=editing], [data-testid=admin-ai-pill], [data-testid=save-as-config]').count()), 'the editor sees catalogue or AI controls in the header');
  await shot(ep, 'temple-1-editor');
  check(await ep.locator('[data-testid=temple-save]').isDisabled(), 'Add temple is enabled with no name');
  await ep.fill('[data-testid=temple-name]', 'Carved Ram Darbar Mandir');
  await ep.fill('[data-testid=temple-size]', '5 x 3 ft'); await ep.fill('[data-testid=temple-price]', '210000');
  await ep.fill('[data-testid=temple-description]', 'Hand carved Corian, backlit');
  await ep.setInputFiles('[data-testid=temple-photo]', FIX + 'marble-photo.jpg');
  await ep.waitForSelector('[data-testid=temple-photo-preview]');
  await ep.click('[data-testid=temple-add-colour]'); await ep.fill('[data-testid=temple-colour-name]', 'Ivory');
  await shot(ep, 'temple-2-filled');
  await ep.click('[data-testid=temple-save]');
  await ep.waitForSelector('.admin-toast.ok', { timeout: 15000 });
  check((await ep.textContent('.admin-toast')).includes('Carved Ram Darbar Mandir added'), `toast: ${await ep.textContent('.admin-toast')}`);
  await ep.waitForFunction(() => document.querySelector('[data-testid=temple-list]')?.textContent?.includes('Carved Ram Darbar Mandir'), null, { timeout: 8000 }).catch(() => check(false, 'the new temple is not in the list'));
  check(await ep.inputValue('[data-testid=temple-name]') === '', 'the form was not cleared');
  await shot(ep, 'temple-3-added');
  // the editor cannot reach other screens by URL either: the server refuses them
  const ed = cookieHeader(await ectx.cookies());
  check((await call('/api/admin/leads', { cookie: ed })).status === 403, 'editor can read leads');
  const copy = (await call('/api/admin/dataset', { cookie: ed })).j;
  const ty = copy.categories.flatMap((c) => c.types ?? []).find((t) => t.id === 'carved-ram-darbar-mandir');
  check(ty && ty.variants[0].fields.price === 210000 && ty.variants[0].palette[0]?.name === 'Ivory' && /^previews\/temples\/temple-co\//.test(ty.preview), `saved temple: ${JSON.stringify(ty)?.slice(0, 250)}`);
  const img = ty ? await fetch(`${BASE}/studio/catalogue/${ty.preview}`) : null;
  check(img?.status === 200 && (img.headers.get('content-type') || '').includes('image'), `temple photo not served: ${img?.status}`);
  check(!JSON.stringify((await call('/api/admin/dataset', { cookie: sup })).j).includes('carved-ram-darbar'), 'MASTER catalogue got the temple');
  await ectx.close();

  // ---- the owner ----
  const octx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const op = await login(octx, 'owner@test.local', 'owner-pass-12345');
  await op.waitForSelector('[data-testid=add-temple-view]');
  const ot = await tabs(op);
  check(ot[0] === 'tab-temple' && ot.includes('tab-users') && ot.includes('tab-dataset') && ot.includes('tab-leads'), `owner tabs: ${JSON.stringify(ot)}`);
  check(await op.locator('[data-testid=temple-list]').textContent().then((t) => t.includes('Carved Ram Darbar Mandir')), 'owner does not see the editor\'s temple');
  await op.click('[data-testid=tab-users]'); await op.waitForSelector('[data-testid=users-view]');
  check((await op.$$eval('[data-testid=new-user-role] option', (o) => o.map((x) => x.value))).join() === 'staff,editor', 'owner role choices');
  await op.selectOption('[data-testid=new-user-role]', 'editor');
  await op.fill('[data-testid=new-user-name]', 'Eva Editor'); await op.fill('[data-testid=new-user-email]', 'eva@test.local'); await op.fill('[data-testid=new-user-password]', 'eva-pass-1234567');
  await op.click('[data-testid=new-user]');
  await op.waitForFunction(() => [...document.querySelectorAll('[data-testid=user-row]')].some((r) => r.textContent.includes('Eva Editor') && r.textContent.includes('Temple editor')), null, { timeout: 8000 }).catch(() => check(false, 'the new editor is not listed'));
  await shot(op, 'temple-4-owner-users');
  check((await call('/api/admin/login', { body: { email: 'eva@test.local', password: 'eva-pass-1234567' } })).status === 200, 'the new editor cannot log in');
  check(await op.evaluate(() => document.documentElement.dataset.skin === 'neu'), 'owner admin has no skin');
  await octx.close();
  // the 360Eye super admin (password login, no workspace) keeps the dark admin
  const sctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const sp = await sctx.newPage(); await sp.goto(BASE + '/admin/'); await sp.waitForSelector('[data-testid=email]');
  await sp.fill('[data-testid=password]', PW); await sp.click('[data-testid=login]'); await sp.waitForSelector('[data-testid=admin-tabs]');
  await sp.waitForTimeout(800);
  check(await sp.evaluate(() => document.documentElement.dataset.skin === undefined && getComputedStyle(document.body).backgroundColor === 'rgb(14, 15, 18)'), 'the super admin got a skin');
  await sctx.close();
  rmSync(ROOT + 'studio/catalogue/previews/temples/temple-co', { recursive: true, force: true });
  rmSync(ROOT + 'web/public/studio/catalogue/previews/temples/temple-co', { recursive: true, force: true });
} catch (e) { problems.push(e.stack ?? String(e)); } finally { await b?.close(); }
function cookieHeader(cs) { return cs.map((c) => `${c.name}=${c.value}`).join('; '); }
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS add-temple');
process.exit(0);
