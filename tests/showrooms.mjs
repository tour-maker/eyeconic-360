// Showrooms switch ON, against a throwaway in-memory Postgres (PGlite, tests/pglite-server.mjs). Starts both itself:
//   cd web && npm run build && npm run build:server
//   node tests/showrooms.mjs http://localhost:4303        (the port must be free; PGlite uses 5439)
// Super admin (ADMIN_PASSWORD) creates showrooms + an admin, copies the master; the admin edits a price, hides an item,
// saves as a named config, duplicates, switches the active config; the visitor link serves it; scopes are enforced.
// Then the admin UI: email login, "My showroom", and the super admin's Showrooms page.
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright/index.mjs';

const BASE = process.argv[2] ?? 'http://localhost:4303';
const PORT = new URL(BASE).port || '80', PGPORT = '5439';
const ROOT = new URL('../', import.meta.url).pathname;
const PW = 'super-test-password-1';
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const kids = [];
let lastPage = null;
const pending = new Set();
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k);
  let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 30000);
  const on = (b) => { log += b; if (process.env.VERBOSE) process.stdout.write(b); if (ready.test(log)) { clearTimeout(t); ok(k); } };
  k.stdout.on('data', on); k.stderr.on('data', (b) => { log += b; process.env.VERBOSE && process.stderr.write(b); });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
const stop = () => kids.forEach((k) => k.kill('SIGTERM'));
process.on('exit', stop);

try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], {
    PORT, FEATURE_SHOWROOMS: '1', ADMIN_PASSWORD: PW, DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`,
  }, /studio on http/);

  const call = (path, { method = 'GET', body, cookie, headers = {} } = {}) => fetch(BASE + path, { method, redirect: 'manual',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
  const ok = async (path, opts, what) => { const r = await call(path, opts); const b = await j(r); check(r.ok, `${what ?? path}: ${r.status} ${JSON.stringify(b).slice(0, 200)}`); return b; };
  const status = async (path, opts) => (await call(path, opts)).status;

  // ----- super admin: the old ADMIN_PASSWORD login -----
  check((await j(await call('/api/admin/config'))).showrooms === true, 'config should say showrooms: true');
  const sl = await call('/api/admin/login', { method: 'POST', body: { password: PW } });
  const sup = sl.headers.getSetCookie()[0]?.split(';')[0];
  check(sl.status === 200 && sup?.startsWith('eye_admin='), 'super login (ADMIN_PASSWORD) failed');
  const ss = await ok('/api/admin/session', { cookie: sup });
  check(ss.ok && ss.showrooms && ss.user?.role === 'super', `super session ${JSON.stringify(ss)}`);
  const master = await ok('/api/admin/dataset', { cookie: sup }, 'master dataset');

  const pune = await ok('/api/admin/showroom-create', { method: 'POST', cookie: sup, body: { id: 'pune', name: 'Pune Studio' } });
  check(pune.showroom?.activeConfigId === pune.config?.id, 'new showroom should get an active "Catalogue" config');
  await ok('/api/admin/showroom-create', { method: 'POST', cookie: sup, body: { id: 'delhi', name: 'Delhi Studio' } });
  check(await status('/api/admin/showroom-create', { method: 'POST', cookie: sup, body: { id: 'pune', name: 'Again' } }) === 409, 'duplicate showroom allowed');
  check(await status('/api/admin/showroom-create', { method: 'POST', cookie: sup, body: { id: '../x', name: 'Bad' } }) === 400, 'bad slug allowed');
  await ok('/api/admin/user-create', { method: 'POST', cookie: sup, body: { email: 'owner@pune.test', password: 'pune-password-1', showroomId: 'pune' } });
  await ok('/api/admin/user-create', { method: 'POST', cookie: sup, body: { email: 'owner@delhi.test', password: 'delhi-password-1', showroomId: 'delhi' } });
  check(await status('/api/admin/user-create', { method: 'POST', cookie: sup, body: { email: 'x@y.test', password: 'short', showroomId: 'pune' } }) === 400, 'short password allowed');
  check(await status('/api/admin/user-create', { method: 'POST', cookie: sup, body: { email: 'x@y.test', password: 'long-enough-1', showroomId: 'agneya' } }) === 400, 'admin for the master allowed');
  const copy = await ok('/api/admin/config-create', { method: 'POST', cookie: sup, body: { showroomId: 'pune', name: 'Master copy', from: 'master' } });
  check(copy.config?.name === 'Master copy', 'copy master failed');

  // ----- showroom admin: email login -----
  check(await status('/api/admin/login', { method: 'POST', body: { email: 'owner@pune.test', password: 'wrong-password' } }) === 401, 'wrong admin password accepted');
  const al = await call('/api/admin/login', { method: 'POST', body: { email: 'Owner@Pune.test', password: 'pune-password-1' } });
  const setc = al.headers.getSetCookie()[0] ?? '';
  check(al.status === 200 && /^eye_user=[^;]+; Path=\/api\/admin; HttpOnly; SameSite=Lax; Max-Age=43200$/.test(setc), `admin cookie over http: ${setc.replace(/=[^;]+/, '=…')}`);
  const httpsLogin = await call('/api/admin/login', { method: 'POST', headers: { 'X-Forwarded-Proto': 'https' }, body: { email: 'owner@pune.test', password: 'pune-password-1' } });
  check(/; Secure;/.test(httpsLogin.headers.getSetCookie()[0] ?? ''), 'cookie over https should be Secure');
  const adm = setc.split(';')[0];
  const as = await ok('/api/admin/session', { cookie: adm });
  check(as.user?.role === 'admin' && as.user?.showroomId === 'pune' && as.user?.email === 'owner@pune.test', `admin session ${JSON.stringify(as.user)}`);

  // edit: a price and a hidden item, in the active config
  const r0 = await call('/api/admin/dataset', { cookie: adm });
  const active = Number(r0.headers.get('X-Config'));
  const d = await j(r0);
  check(active === pune.config.id && d.categories?.length === master.categories.length, 'admin should get their active config');
  const floor = d.categories.find((c) => c.id === 'floor');
  const tile = floor.types.find((t) => t.id === 'vitrified-tile');
  tile.variants[0].fields = { ...(tile.variants[0].fields ?? {}), price: 4321 };
  const granite = floor.types.find((t) => t.id === 'granite');
  floor.types = floor.types.filter((t) => t !== granite); floor.archived = [...(floor.archived ?? []), granite];
  await ok(`/api/admin/dataset?config=${active}`, { method: 'PUT', cookie: adm, body: { dataset: d } }, 'admin save');
  const saved = await ok('/api/admin/config-save-as', { method: 'POST', cookie: adm, body: { showroomId: 'pune', name: 'Pune Diwali', dataset: d } });
  const dup = await ok('/api/admin/config-create', { method: 'POST', cookie: adm, body: { showroomId: 'pune', name: 'Pune Diwali copy', from: saved.config.id } });
  check(dup.config?.id > saved.config.id, 'duplicate failed');
  await ok('/api/admin/config-rename', { method: 'POST', cookie: adm, body: { configId: dup.config.id, name: 'Pune spare' } });
  await ok('/api/admin/config-activate', { method: 'POST', cookie: adm, body: { showroomId: 'pune', configId: saved.config.id } });
  const mine = await ok('/api/admin/showrooms', { cookie: adm });
  check(mine.showrooms.length === 1 && mine.showrooms[0].id === 'pune' && mine.showrooms[0].activeConfigId === saved.config.id, 'admin showroom list');
  check(mine.configs.map((c) => c.name).sort().join() === 'Catalogue,Master copy,Pune Diwali,Pune spare' , `admin configs ${mine.configs.map((c) => c.name)}`);
  await ok('/api/admin/showroom-update', { method: 'POST', cookie: adm, body: { id: 'pune', branding: { logoUrl: 'https://example.com/pune.png', colours: { primary: '#123456', accent: '#ABCDEF' } } } });
  check(await status('/api/admin/showroom-update', { method: 'POST', cookie: adm, body: { id: 'pune', branding: { colours: { primary: 'red' } } } }) === 400, 'bad colour allowed');
  const br = await ok('/api/admin/branding?showroom=pune', { cookie: sup });
  check(br.name === 'Pune Studio' && br.logoUrl === 'https://example.com/pune.png' && br.colours.primary === '#123456', `branding ${JSON.stringify(br)}`);

  // ----- visitor links -----
  const vp = await ok('/api/showroom/pune/dataset.json');
  const vf = vp.categories.find((c) => c.id === 'floor');
  check(vf.types.find((t) => t.id === 'vitrified-tile').variants[0].fields.price === 4321, 'visitor link: price not changed');
  check(!vf.types.some((t) => t.id === 'granite') && vf.archived.some((t) => t.id === 'granite'), 'visitor link: hidden item still shown');
  const vd = await ok('/api/showroom/delhi/dataset.json');
  check(vd.categories.find((c) => c.id === 'floor').types.some((t) => t.id === 'granite'), 'delhi should keep the master copy');
  check(JSON.stringify(await ok('/api/showroom/agneya/dataset.json')) === JSON.stringify(master), 'agneya link should serve the master');
  check(await status('/api/showroom/nowhere/dataset.json') === 404, 'unknown showroom should be 404');
  check((await ok('/api/showroom/pune')).branding.colours.accent === '#ABCDEF', 'showroom info');
  const sp = await call('/s/pune/');
  check(sp.status === 200 && /<div id="root">/.test(await sp.text()), '/s/pune/ should serve the studio');

  // ----- leads tagged with the showroom -----
  const lead = (id, phone, showroom) => ({ id, name: 'Test ' + id.slice(-3), phone, email: `${id.slice(-3)}@x.test`, consent: true, createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:00:00Z', room: 'Living room', choices: ['Sofa: Velvet'], ...(showroom ? { showroom } : {}) });
  for (const l of [lead('s_20261207_pun', '9876500001', 'pune'), lead('s_20261207_del', '9876500002', 'delhi'), lead('s_20261207_mas', '9876500003', null)])
    check((await j(await call('/api/lead', { method: 'POST', body: l }))).stored === true, 'lead not stored');
  const pl = await ok('/api/admin/leads', { cookie: adm });
  check(pl.leads.map((l) => l.id).join() === 's_20261207_pun', `pune admin leads ${pl.leads.map((l) => l.id)}`);
  const all = await ok('/api/admin/leads', { cookie: sup });
  check(all.leads.length === 3 && all.showroomOf.s_20261207_del === 'delhi' && all.showroomOf.s_20261207_mas === 'agneya', 'super admin leads');

  // ----- scope: the pune admin can't touch delhi or the master -----
  const delhi = (await ok('/api/admin/showrooms', { cookie: sup })).configs.find((c) => c.showroomId === 'delhi');
  check(await status(`/api/admin/dataset?config=${delhi.id}`, { cookie: adm }) === 403, 'admin read another showroom config');
  check(await status(`/api/admin/dataset?config=${delhi.id}`, { method: 'PUT', cookie: adm, body: { dataset: d } }) === 403, 'admin wrote another showroom config');
  check(await status('/api/admin/config-activate', { method: 'POST', cookie: adm, body: { showroomId: 'delhi', configId: delhi.id } }) === 403, 'admin switched delhi');
  check(await status('/api/admin/config-activate', { method: 'POST', cookie: adm, body: { showroomId: 'pune', configId: delhi.id } }) === 400, 'admin activated a delhi config for pune');
  check(await status('/api/admin/config-create', { method: 'POST', cookie: adm, body: { showroomId: 'pune', name: 'steal', from: delhi.id } }) === 403, 'admin copied a delhi config');
  check(await status('/api/admin/showroom-update', { method: 'POST', cookie: adm, body: { id: 'delhi', name: 'Mine now' } }) === 403, 'admin renamed delhi');
  check(await status('/api/admin/user-create', { method: 'POST', cookie: adm, body: { email: 'z@z.test', password: 'long-enough-1', showroomId: 'pune', role: 'admin' } }) === 403, 'admin created an admin (admins may add staff only)');
  check(await status('/api/admin/showroom-create', { method: 'POST', cookie: adm, body: { id: 'mine', name: 'Mine' } }) === 403, 'admin created a showroom');
  check(await status('/api/admin/preview', { method: 'POST', cookie: adm, body: {} }) === 403, 'admin wrote a master preview');
  check(await status('/api/admin/rooms', { cookie: adm }) === 403, 'admin read the room pipeline');
  const pd = await call('/api/admin/leads-delete', { method: 'POST', cookie: adm, body: { ids: ['s_20261207_del'] } });
  check(pd.status === 400, 'admin deleted a delhi lead');
  const ch = await ok('/api/admin/client-history', { method: 'POST', cookie: adm, body: { phone: '9876500002', email: '', ids: ['s_20261207_del'] } });
  check(!ch.rooms?.length && !ch.designs?.length, 'admin read a delhi client history');
  check((await j(await call('/api/admin/leads', { cookie: (await call('/api/admin/login', { method: 'POST', body: { email: 'owner@delhi.test', password: 'delhi-password-1' } })).headers.getSetCookie()[0].split(';')[0] }))).leads.map((l) => l.id).join() === 's_20261207_del', 'delhi admin leads');

  // ----- password reset ends sessions; logout -----
  const users = (await ok('/api/admin/showrooms', { cookie: sup })).users;
  const pu = users.find((u) => u.email === 'owner@pune.test');
  await ok('/api/admin/user-reset', { method: 'POST', cookie: sup, body: { userId: pu.id, password: 'pune-password-2' } });
  check(await status('/api/admin/showrooms', { cookie: adm }) === 401, 'old session should end after a reset');
  check(await status('/api/admin/login', { method: 'POST', body: { email: 'owner@pune.test', password: 'pune-password-1' } }) === 401, 'old password still works');
  const a2 = (await call('/api/admin/login', { method: 'POST', body: { email: 'owner@pune.test', password: 'pune-password-2' } })).headers.getSetCookie()[0].split(';')[0];
  const lo = await call('/api/admin/logout', { method: 'POST', cookie: a2, body: {} });
  check(lo.headers.getSetCookie().length === 2, 'logout should clear both cookies');
  check(await status('/api/admin/showrooms', { cookie: a2 }) === 401, 'session should end at logout');
  check(await status('/api/admin/leads', {}) === 401, 'leads without login');

  // ----- UI -----
  const b = await chromium.launch();
  const ui = async () => { const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })).newPage(); p.on('pageerror', (e) => problems.push('ui: ' + e.message)); lastPage = p; p.on('response', (r) => { if (r.status() >= 400 && process.env.VERBOSE) console.error('ui', r.status(), r.url()); }); p.on('request', (r) => r.url().includes('/api/') && pending.add(r.url())); p.on('requestfinished', (r) => pending.delete(r.url())); p.on('requestfailed', (r) => process.env.VERBOSE && console.error('ui failed', r.url())); return p; };
  const p = await ui();
  await p.goto(BASE + '/admin?open=all'); await p.waitForSelector('[data-testid=email]');
  await p.fill('[data-testid=email]', 'owner@pune.test'); await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', 'pune-password-2'); await p.click('[data-testid=login]');
  await p.waitForSelector('[data-testid=tab-showrooms]');
  check(await p.locator('[data-testid=tab-pipeline]').count() === 0, 'showroom admin sees the room pipeline');
  check((await p.textContent('[data-testid=tab-showrooms]')) === 'My workspace', 'tab name for a workspace admin');
  await p.waitForSelector('[data-testid=node-variant]', { timeout: 20000 });
  await p.click('[data-testid=tab-showrooms]'); await p.waitForSelector('[data-testid=showroom-card]');
  check(await p.locator('[data-testid=showroom-card]').count() === 1, 'showroom admin sees other showrooms');
  const activeRow = p.locator('[data-testid=config-row]', { has: p.locator('[data-testid=config-active]') });
  check((await activeRow.getAttribute('data-name')) === 'Pune Diwali', 'active config row');
  // in-app dialogs (Copy config: pick the source + name; Set active: confirm)
  const dialog = async (fill) => {
    await p.waitForSelector('[data-testid=dialog]');
    if (fill?.select) await p.selectOption('[data-testid=dialog-select]', { label: fill.select });
    if (fill?.name != null) await p.fill('[data-testid=dialog-input]', fill.name);
    await p.click('[data-testid=dialog-ok]'); await p.waitForSelector('[data-testid=dialog]', { state: 'detached' });
  };
  await p.click('[data-testid=config-copy]'); await dialog({ select: 'Pune spare', name: 'From UI' });
  await p.waitForSelector('[data-testid=config-row][data-name="From UI"]');
  await p.locator('[data-testid=config-row][data-name="From UI"] [data-testid=config-activate]').click(); await dialog();
  await p.waitForSelector('[data-testid=config-row][data-name="From UI"] [data-testid=config-active]');
  await p.locator('[data-testid=config-row][data-name="From UI"] [data-testid=config-edit]').click();
  await p.waitForSelector('[data-testid=node-variant]');
  check(/Pune Studio · From UI/.test(await p.textContent('[data-testid=editing]')), 'editing chip');
  await p.screenshot({ path: ROOT + 'test-output/showrooms-admin.png' });

  const q = await ui();
  await q.goto(BASE + '/admin?view=canvas'); await q.waitForSelector('[data-testid=email]');
  await (await q.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), q).fill('[data-testid=password]', PW); await q.click('[data-testid=login]');
  await q.click('[data-testid=tab-showrooms]'); await q.waitForSelector('[data-testid=showroom-card]');
  check(await q.locator('[data-testid=showroom-card]').count() === 3, 'super admin should see 3 showrooms');
  await q.fill('[data-testid=new-showroom-name]', 'Goa Studio'); await q.fill('[data-testid=new-owner-name]', 'Goa Owner'); await q.fill('[data-testid=new-owner-email]', 'owner@goa.test');
  await q.click('[data-testid=new-showroom]');
  await q.waitForSelector('[data-testid=dialog-text]'); check(/Temporary password: \S{10,}/.test(await q.textContent('[data-testid=dialog-text]')), 'temporary password shown'); await q.click('[data-testid=dialog-ok]');
  await q.waitForSelector('[data-testid=showroom-card][data-id=goa-studio]');
  await q.click('[data-testid=tab-users]'); await q.waitForSelector('[data-testid=user-row]');
  check(await q.locator('[data-testid=user-row]').count() === 3, 'users list');
  await q.screenshot({ path: ROOT + 'test-output/showrooms-super.png', fullPage: true });
  await b.close();
} catch (e) {
  problems.push(e.stack ?? String(e));
  if (process.env.VERBOSE) console.error('pending', [...pending]);
  await lastPage?.screenshot({ path: ROOT + 'test-output/showrooms-fail.png' }).catch(() => {});
} finally {
  stop();
}
console.log(problems.length ? `FAIL\n- ${problems.join('\n- ')}` : 'PASS showrooms');
process.exit(problems.length ? 1 : 0);
