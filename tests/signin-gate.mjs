// The sign-in gate: with no Google staff session the app ALWAYS opens on "Sign in with Google".
//   A. fresh browser -> sign-in (no details form, no Staff pill)
//   B. old data: old staff mode keys (eye_staff, eye_staff_hashes), an old visitor session and the admin-password cookie
//      -> still sign-in; the old staff keys are cleared (eye_gate = 1)
//   C. a direct room link (/living) -> sign-in
//   D. a shared design link (/living?s=1&n=Riya) -> the design page, no sign-in
//   E. real service worker: a device with an OLDER cached app gets reloaded once into the new version (and only once)
//   node tests/signin-gate.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4300';
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const b = await chromium.launch();
const SIGNIN = '[data-testid=signin-screen]';
const noVisitorUi = async (p, tag) => {
  check(!(await p.locator('[data-testid=details-form]').count()), `${tag}: details form shows`);
  check(!(await p.locator('text=/^Staff$/').count()), `${tag}: a Staff pill shows`);
};

// A. fresh
{
  const ctx = await b.newContext({ serviceWorkers: 'block' }); const p = await ctx.newPage();
  await p.goto(BASE + '/');
  check(await p.waitForSelector(SIGNIN, { timeout: 15000 }).catch(() => null), 'A fresh: no sign-in screen');
  await noVisitorUi(p, 'A fresh');
  await ctx.close();
}
// B. old data + admin-password cookie
{
  const ctx = await b.newContext({ serviceWorkers: 'block' });
  const login = await ctx.request.post(BASE + '/api/admin/login', { data: { password: process.env.ADMIN_PW ?? 'super-test-pass-1' } });
  check(login.ok(), `B: admin password login failed (${login.status()})`);
  await ctx.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('eye_staff', JSON.stringify({ until: Date.now() + 864e5, name: 'Old Staff' }));
    localStorage.setItem('eye_staff_hashes', JSON.stringify({ salt: 'x', hashes: ['y'] }));
    localStorage.removeItem('eye_gate');
  });
  const p = await ctx.newPage();
  await p.goto(BASE + '/');
  check(await p.waitForSelector(SIGNIN, { timeout: 15000 }).catch(() => null), 'B old data: no sign-in screen');
  await noVisitorUi(p, 'B old data');
  const keys = await p.evaluate(() => ({ staff: localStorage.getItem('eye_staff'), hashes: localStorage.getItem('eye_staff_hashes'), gate: localStorage.getItem('eye_gate') }));
  check(!keys.staff && !keys.hashes && keys.gate === '1', `B: old staff keys not cleared ${JSON.stringify(keys)}`);
  await p.reload(); check(await p.waitForSelector(SIGNIN, { timeout: 15000 }).catch(() => null), 'B reload: no sign-in screen');
  // C. direct room link
  await p.goto(BASE + '/living');
  check(await p.waitForSelector(SIGNIN, { timeout: 15000 }).catch(() => null), 'C room link: no sign-in screen');
  // D. shared design link
  await p.goto(BASE + '/living?s=1&n=Riya');
  await p.waitForTimeout(4000);
  check(!(await p.locator(SIGNIN).count()), 'D shared link: sign-in screen shows');
  check(await p.locator('[data-screen=shared], [data-testid=shared-page]').count() > 0 || /Riya/.test(await p.textContent('body')), 'D shared link: no design page');
  await ctx.close();
}
// E. service worker: older cached app -> one reload into the new version
{
  const ctx = await b.newContext(); const p = await ctx.newPage();
  let navs = 0; p.on('framenavigated', (f) => { if (f === p.mainFrame()) navs++; });
  await p.goto(BASE + '/');
  // the "older" worker = the same file under another address; registering /sw.js later is then an update
  const reg = await p.evaluate(async () => { const r = await navigator.serviceWorker.register('/sw.js?older=1'); await navigator.serviceWorker.ready; return !!r; });
  check(reg, 'E: worker did not register');
  await p.waitForFunction(() => caches.has('eye-gate-v1'), null, { timeout: 15000 }).catch(() => problems.push('E: gate marker not stored'));
  // pretend this device had an older app: drop the marker, keep an old app cache, and serve a changed worker
  await p.evaluate(async () => { await caches.delete('eye-gate-v1'); const c = await caches.open('eye-app-older'); await c.put('/old', new Response('old')); });
  await p.evaluate(() => { window.__before = 1; });
  const before = navs;
  await p.evaluate(() => { navigator.serviceWorker.register('/sw.js'); });
  await p.waitForFunction(() => !window.__before, null, { timeout: 20000 }).catch(() => problems.push('E: the page was not reloaded into the new version'));
  check(navs > before, 'E: no navigation');
  check(await p.waitForSelector(SIGNIN, { timeout: 15000 }).catch(() => null), 'E: after the update no sign-in screen');
  // a later update does not force another reload
  await p.evaluate(() => { window.__again = 1; });
  await p.evaluate(() => { navigator.serviceWorker.register('/sw.js?later=1'); });
  await p.waitForTimeout(4000);
  check(await p.evaluate(() => window.__again === 1), 'E: a later update reloaded the page again');
  await ctx.close();
}
await b.close();
if (problems.length) { console.log(problems.map((x) => '✗ ' + x).join('\n')); process.exit(1); }
console.log('signin-gate: all passed (fresh, old data + admin cookie, room link -> sign-in; shared link open; old cached app reloaded once)');
