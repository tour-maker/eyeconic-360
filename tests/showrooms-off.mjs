// Showrooms switch OFF (FEATURE_SHOWROOMS unset): the admin login, session, dataset and leads behave as before,
// the new showroom actions and the /api/showroom/<slug> links are not active, and the admin login has no email field.
//   cd web && ADMIN_PASSWORD=... PORT=4303 node dist-server/server.mjs
//   ADMIN_PASSWORD=... node tests/showrooms-off.mjs http://localhost:4303      (or the password from web/.env; never printed)
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';

const BASE = process.argv[2] ?? 'http://localhost:4303';
const ROOT = new URL('../', import.meta.url).pathname;
const PW = process.env.ADMIN_PASSWORD ?? (existsSync(ROOT + 'web/.env') ? /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))?.[1].trim().replace(/^["']|["']$/g, '') : '');
if (!PW) { console.error('Set ADMIN_PASSWORD.'); process.exit(2); }
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const call = (path, { method = 'GET', body, cookie } = {}) => fetch(BASE + path, { method, redirect: 'manual',
  headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
const j = async (r) => r.json().catch(() => null);

// not logged in
check(JSON.stringify(await j(await call('/api/admin/session'))) === '{"ok":false}', 'session without login changed');
const leads0 = await call('/api/admin/leads');
check(leads0.status === 401 && (await j(leads0)).error === 'Please log in.', 'leads readable without login');
check((await call('/api/admin/showrooms')).status === 401, 'showrooms answered without login');
const bad = await call('/api/admin/login', { method: 'POST', body: { password: 'wrong-password' } });
check(bad.status === 401 && (await j(bad)).error === 'Wrong password.', 'wrong password reply changed');
check(JSON.stringify(await j(await call('/api/admin/config'))) === '{"showrooms":false}', 'config should say showrooms: false');

// the ADMIN_PASSWORD login, exactly as before (an email, if sent, is ignored)
const ok = await call('/api/admin/login', { method: 'POST', body: { password: PW, email: 'someone@example.com' } });
const set = ok.headers.getSetCookie();
check(ok.status === 200 && (await j(ok)).ok === true, 'login failed');
check(set.length === 1 && /^eye_admin=[^;]+; Path=\/api\/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=43200$/.test(set[0]), `login cookie changed: ${set.map((c) => c.split('=')[0])}`);
const cookie = set[0]?.split(';')[0];
const s = await j(await call('/api/admin/session', { cookie }));
check(s?.ok === true && !('showrooms' in s) && !('user' in s) && Object.keys(s).join() === 'ok,storage,repo,ai', `session reply changed: ${Object.keys(s ?? {})}`);
const d = await call('/api/admin/dataset', { cookie });
check(d.status === 200 && Array.isArray((await j(d))?.categories), 'dataset not readable after login');
const l = await call('/api/admin/leads', { cookie });
check(l.status === 200 && Array.isArray((await j(l))?.leads), 'leads not readable after login');
for (const a of ['showrooms', 'branding']) check((await call(`/api/admin/${a}`, { cookie })).status === 404, `${a} should be 404 with the switch off`);
for (const a of ['showroom-create', 'user-create', 'config-create', 'config-activate']) check((await call(`/api/admin/${a}`, { method: 'POST', body: {}, cookie })).status === 404, `${a} should be 404 with the switch off`);
check((await call('/api/admin/dataset?config=1', { cookie })).status === 200, 'dataset?config should be ignored with the switch off');
const out = await call('/api/admin/logout', { method: 'POST', body: {}, cookie });
check(out.headers.getSetCookie().length === 1 && out.headers.getSetCookie()[0].startsWith('eye_admin=;'), 'logout cookies changed');

// visitor side: no showroom links
check((await call('/api/showroom/agneya/dataset.json')).status === 404, '/api/showroom/agneya/dataset.json should be 404');
check((await call('/api/showroom/agneya')).status === 404, '/api/showroom/agneya should be 404');
const sp = await call('/s/agneya/');
check(sp.status === 200 && /<div id="root">/.test(await sp.text()), '/s/agneya/ should still be the plain studio page');

// admin page: password only
const b = await chromium.launch();
const p = await (await b.newContext({ serviceWorkers: 'block' })).newPage();
p.on('pageerror', (e) => problems.push(e.message));
await p.goto(BASE + '/admin?view=canvas'); await p.waitForSelector('[data-testid=use-password], [data-testid=password]');
await p.waitForTimeout(500);
check(await p.locator('[data-testid=email]').count() === 0, 'email field shown with the switch off');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PW); await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=tab-dataset]');
check(await p.locator('[data-testid=tab-showrooms]').count() === 0 && await p.locator('[data-testid=save-as-config]').count() === 0, 'showroom controls shown with the switch off');
// DISABLED: Admin clean-up — the Room pipeline tab is switched off (showroom flow only). Was:
// check(await p.locator('[data-testid=tab-pipeline]').count() === 1, 'room pipeline tab missing');
check(await p.locator('[data-testid=tab-pipeline]').count() === 0, 'room pipeline tab still shows');
// the visitor studio on a showroom link loads the normal catalogue
const v = await (await b.newContext({ serviceWorkers: 'block' })).newPage();
v.on('pageerror', (e) => problems.push('visitor: ' + e.message));
await v.goto(BASE + '/s/agneya/'); await v.waitForTimeout(2500);
check((await v.content()).length > 2000, 'visitor page empty on /s/agneya/');
await b.close();

console.log(problems.length ? `FAIL\n- ${problems.join('\n- ')}` : 'PASS showrooms-off');
process.exit(problems.length ? 1 : 0);
