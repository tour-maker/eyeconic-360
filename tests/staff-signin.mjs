// Showroom staff Google sign-in (src/auth.ts, components/StaffHome.tsx) at 390x844, 768x1024, 1440x900. /api/auth/* is
// mocked here and Google Identity Services is stubbed (a fake button that calls the callback with window.__TEST_CREDENTIAL).
// No user -> sign-in screen; 403 -> "Not allowed, ask your admin."; approved -> staff home with the name in the menu;
// reload with the server unreachable (and offline) keeps the staff home + cached history; My history newest first, tap =
// reopen into History; Start a new visitor -> details -> Upload image / History; Finish visit -> score sheet with a
// suggestion, Warm + note -> POST /api/auth/score body; sign out -> sign-in screen.
//   node tests/staff-signin.mjs [port|baseUrl]      SHOTS=<dir> (default the scratchpad ui-staff folder)
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4310';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const SHOTS = process.env.SHOTS ?? '/private/tmp/claude-501/s/350086888454/scratchpad/ui-staff'; mkdirSync(SHOTS, { recursive: true });
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const USER = { id: 3, email: 'asha@showroom.example', name: 'Asha Staff', role: 'admin', picture: null };
const pic = `${BASE}/studio/rooms/bedroom-01/thumb.webp`;
const room = (id, at) => ({ id, clientId: 'x', source: 'upload', demoRoom: null, roomType: 'bedroom', width: 1024, height: 768, createdAt: at, workUrl: pic, originalUrl: pic, zones: [], token: 't', compares: [],
  generations: [{ id: id + 'g', roomId: id, version: 1, status: 'done', provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: pic, pastedBack: null, error: null }] });
const day = (n) => new Date(Date.now() - n * 86400e3).toISOString();
// given oldest first: the screen must list newest first
const VISITORS = [
  { lead: { id: 's_old', name: 'Older Visitor', phone: '9876500001', email: 'old@example.com', createdAt: day(5), updatedAt: day(5), score: 'cold', scoreNote: null, scoredAt: day(5) }, rooms: [room('11111111-1111-4111-8111-111111111111', day(5))], designs: [] },
  { lead: { id: 's_new', name: 'Newer Visitor', phone: '9876500002', email: 'new@example.com', createdAt: day(1), updatedAt: day(1), score: null, scoreNote: null, scoredAt: null }, rooms: [room('22222222-2222-4222-8222-222222222222', day(1)), room('33333333-3333-4333-8333-333333333333', day(1))], designs: [] },
];
const GSI = `window.google={accounts:{id:{initialize:function(o){window.__gsiCb=o.callback},disableAutoSelect:function(){},
  renderButton:function(el){var b=document.createElement('button');b.textContent='Sign in with Google';b.setAttribute('data-testid','gsi-fake');
  b.style.cssText='height:44px;padding:0 22px;border-radius:22px;background:#202124;color:#fff;border:1px solid #555';
  b.onclick=function(){window.__gsiCb({credential:window.__TEST_CREDENTIAL||'good'})};el.innerHTML='';el.appendChild(b)}}}};`;

const b = await chromium.launch();
for (const [W, H] of [[390, 844], [768, 1024], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  let session = null, net = true;
  const scores = [];
  await ctx.route('https://accounts.google.com/gsi/client**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: GSI }));
  await ctx.route(/\/api\/auth\//, async (r) => {
    if (!net) return r.abort('internetdisconnected');
    const path = new URL(r.request().url()).pathname, body = r.request().postDataJSON?.() ?? null;
    if (path.endsWith('/google')) {
      if (body?.credential === 'good') { session = USER; return r.fulfill({ json: { user: USER } }); }
      if (body?.credential === 'stranger') return r.fulfill({ status: 403, json: { error: 'Not allowed, ask your admin.', code: 'not_allowed' } });
      return r.fulfill({ status: 401, json: { code: 'bad_token' } });
    }
    if (path.endsWith('/me')) return session ? r.fulfill({ json: { user: session } }) : r.fulfill({ status: 401, json: { code: 'signed_out' } });
    if (path.endsWith('/logout')) { session = null; return r.fulfill({ json: { ok: true } }); }
    if (path.endsWith('/history')) return r.fulfill({ json: { visitors: VISITORS } });
    if (path.endsWith('/score')) { scores.push(body); return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ status: 404, json: {} });
  });
  await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ json: r.request().method() === 'POST' ? { staff: false } : { salt: null, hashes: [] } }));
  await ctx.route('**/api/lead', (r) => r.fulfill({ json: { ok: true, stored: true } }));
  await ctx.route('**/api/history', (r) => r.fulfill({ json: { rooms: [] } }));
  await ctx.route('**/api/designs', (r) => r.fulfill({ json: { ok: true, stored: true } }));
  await ctx.route('**/api/admin/session', (r) => r.fulfill({ status: 401, json: {} }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  const noSideways = async (where) => check(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `${tag}: ${where} scrolls sideways`);
  const inView = async (sel, where) => { const r = await p.$eval(sel, (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: innerWidth, h: innerHeight, hh: b.height }; });
    check(r.l >= 0 && r.r <= r.w + 1 && r.t >= 0 && r.b <= r.h + 1, `${tag}: ${where} ${sel} cut off ${JSON.stringify(r)}`); check(r.hh >= 44, `${tag}: ${where} ${sel} under 44px (${r.hh})`); };

  // 1. nobody signed in -> sign-in screen; 403 -> error line
  await p.goto(BASE + '/');
  check(await p.waitForSelector('[data-testid=signin-screen]', { timeout: 15000 }).catch(() => null), `${tag}: no sign-in screen`);
  await p.waitForSelector('[data-testid=gsi-fake]');
  await noSideways('sign-in');
  await p.screenshot({ path: `${SHOTS}/signin-${tag}.png` });
  await p.evaluate(() => { window.__TEST_CREDENTIAL = 'stranger'; }); await p.click('[data-testid=gsi-fake]');
  await p.waitForFunction(() => document.querySelector('[data-testid=signin-error]')?.textContent?.length, null, { timeout: 5000 }).catch(() => null);
  check((await p.textContent('[data-testid=signin-error]')) === 'Not allowed, ask your admin.', `${tag}: 403 error line "${await p.textContent('[data-testid=signin-error]')}"`);
  await p.screenshot({ path: `${SHOTS}/signin-403-${tag}.png` });

  // 2. approved -> staff home, name in the menu; My history newest first
  await p.evaluate(() => { window.__TEST_CREDENTIAL = 'good'; }); await p.click('[data-testid=gsi-fake]');
  check(await p.waitForSelector('[data-testid=staff-home]', { timeout: 5000 }).catch(() => null), `${tag}: no staff home after sign-in`);
  check((await p.textContent('[data-testid=staff-menu]'))?.includes('Asha'), `${tag}: staff name not in the menu`);
  await p.waitForSelector('[data-testid=history-item]', { timeout: 5000 }).catch(() => null);
  const order = await p.$$eval('[data-testid=history-item]', (e) => e.map((x) => x.dataset.lead));
  check(JSON.stringify(order) === '["s_new","s_old"]', `${tag}: history order ${order}`);
  check((await p.textContent('[data-testid=my-history]')).includes('2 rooms'), `${tag}: history row lacks the room count`);
  await inView('[data-testid=new-visitor]', 'home'); await inView('[data-testid=staff-menu-button]', 'home'); await noSideways('staff home');
  await p.screenshot({ path: `${SHOTS}/home-${tag}.png` });
  await p.click('[data-testid=staff-menu-button]');
  const menu = await p.textContent('[data-testid=staff-sheet]');
  check(/asha@showroom\.example/.test(menu) && /Admin/.test(menu) && !(await p.locator('[data-testid=staff-list-link]').count()), `${tag}: menu content "${menu}"`);
  await inView('[data-testid=sign-out]', 'menu');
  await p.screenshot({ path: `${SHOTS}/menu-${tag}.png` });
  await p.click('[data-testid=staff-menu-button]');

  // 3. reload with the server unreachable, then offline: still signed in, history from the device
  net = false; await p.reload();
  check(await p.waitForSelector('[data-testid=staff-home]', { timeout: 15000 }).catch(() => null), `${tag}: signed out after an offline reload`);
  check(await p.locator('[data-testid=history-item]').count() === 2, `${tag}: cached history not shown offline`);
  await ctx.setOffline(true); await p.evaluate(() => window.dispatchEvent(new Event('online'))); await p.waitForTimeout(300);
  check(await p.locator('[data-testid=staff-home]').count(), `${tag}: signed out while offline`);
  await ctx.setOffline(false); net = true;

  // 4. tap a history visitor -> their earlier work; Finish visit -> score sheet -> Skip -> staff home
  await p.click('[data-testid=history-item][data-lead=s_new]');
  check(await p.waitForSelector('[data-testid=earlier-sheet]', { timeout: 5000 }).catch(() => null), `${tag}: reopening did not open History`);
  check(await p.evaluate(() => window.__agneya.store.getState().lead?.id) === 's_new', `${tag}: reopened lead not current`);
  await p.click('[data-testid=earlier-sheet] .x');
  await p.click('[data-testid=staff-menu-button]'); await p.click('[data-testid=finish-visit]');
  await p.waitForSelector('[data-testid=score-sheet]');
  check(/returning visitor/.test(await p.textContent('[data-testid=score-suggested]')), `${tag}: returning visitor not in the suggestion`);
  await p.click('[data-testid=score-skip]');
  check(await p.waitForSelector('[data-testid=staff-home]', { timeout: 5000 }).catch(() => null), `${tag}: Skip did not go back to the staff home`);
  check(scores.length === 0, `${tag}: Skip sent a score`);

  // 5. new visitor -> details -> Upload image / History -> Finish visit -> Warm + note
  await details(p, { name: 'Ravi Kumar', phone: '98765 43210', email: 'ravi@example.com' });
  const start = await p.$$eval('[data-screen=how] .choice', (e) => e.map((x) => x.querySelector('b')?.textContent));
  check(JSON.stringify(start) === '["Upload image","History"]', `${tag}: start cards ${start}`);
  await p.click('[data-testid=staff-menu-button]'); await p.click('[data-testid=finish-visit]');
  await p.waitForSelector('[data-testid=score-sheet]');
  const sug = await p.getAttribute('[data-testid=score-suggested]', 'data-score');
  check(sug === 'cold' && await p.getAttribute(`[data-testid=score-${sug}]`, 'aria-pressed') === 'true', `${tag}: suggested ${sug} not pre-selected`);
  await p.click('[data-testid=score-warm]');
  check(await p.getAttribute('[data-testid=score-warm]', 'aria-pressed') === 'true' && await p.getAttribute('[data-testid=score-cold]', 'aria-pressed') === 'false', `${tag}: Warm not selected`);
  const chip = await p.$eval('[data-testid=score-warm]', (e) => ({ bg: getComputedStyle(e).backgroundColor, t: e.textContent }));
  check(chip.bg === 'rgb(232, 73, 51)' && chip.t.includes('✓'), `${tag}: selected chip look ${JSON.stringify(chip)}`);
  await p.fill('[data-testid=score-note]', 'Wants teak floor, call Sunday');
  for (const s of ['score-hot', 'score-warm', 'score-cold', 'score-skip', 'score-save']) await inView(`[data-testid=${s}]`, 'score sheet');
  await p.screenshot({ path: `${SHOTS}/score-${tag}.png` });
  const leadId = await p.evaluate(() => window.__agneya.store.getState().lead?.id);
  await p.click('[data-testid=score-save]');
  check(await p.waitForSelector('[data-testid=staff-home]', { timeout: 5000 }).catch(() => null), `${tag}: Save did not go back to the staff home`);
  await p.waitForTimeout(300);
  const sc = scores[0];
  check(sc && sc.leadId === leadId && sc.score === 'warm' && sc.note === 'Wants teak floor, call Sunday' && sc.suggested === 'cold' && typeof sc.signals === 'object', `${tag}: score body ${JSON.stringify(sc)}`);
  check(await p.evaluate(() => window.__agneya.store.getState().lead) === null, `${tag}: visitor not cleared`);

  // 6. sign out -> sign-in screen (and stays there after a reload)
  await p.click('[data-testid=staff-menu-button]'); await p.click('[data-testid=sign-out]');
  check(await p.waitForSelector('[data-testid=signin-screen]', { timeout: 5000 }).catch(() => null), `${tag}: sign out did not show the sign-in screen`);
  check(await p.evaluate(() => localStorage.getItem('eye_staff_user')) === null, `${tag}: saved user not cleared`);
  await p.reload(); check(await p.waitForSelector('[data-testid=signin-screen]', { timeout: 15000 }).catch(() => null), `${tag}: signed in again after reload`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL staff-signin:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`staff-signin: all passed at 3 sizes (sign-in, 403, staff home + menu, offline reload, history newest first + reopen, new visitor -> Upload image / History, score Warm + note posted, sign out). Shots: ${SHOTS}`);
