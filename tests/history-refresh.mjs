// HISTORY AFTER REFRESH: a person with earlier work must see it on Start -> History after every page reload, also on a slow
// network, when the server says "too many tries" (429) or fails (500), and offline after one good load. "No earlier work yet"
// must never show for them, not even for a moment while the answer is on its way (a loading line shows instead).
//   cd web && npm run build && npm run build:server
//   cd web && ADMIN_PASSWORD=super-test-pass-1 PORT=4417 node dist-server/server.mjs      (then)
//   node tests/history-refresh.mjs [port|baseUrl]          (default 4417)
// /api/history and /api/auth/* are answered here (no database). Two people:
//   visitor: a signed-in staff member enters a returning visitor (phone + email) -> /api/history has 1 room + 1 design
//   client:  role 'client' (clientHome.ts)                                       -> /api/auth/history has their own room
// Each: first load, reload x5 normal, x5 slow (1.5 s on /api/auth/me and the history call), x2 with 429 / 500, then
// offline (context.setOffline after a good load) and a reload with no connection at all.
// Also: a stale slow answer for the visitor before never lands on the next visitor's Start screen, and a cached list is
// never shown for another person.
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { signedIn, TEST_STAFF, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4417';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const room = (id, clientId) => ({ id, clientId, source: 'upload', demoRoom: null, roomType: 'bedroom', width: 1024, height: 768, createdAt: '2026-12-01T10:00:00Z',
  workUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, originalUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, zones: [], token: 't', generations: [], compares: [] });
const VROOM = '33333333-3333-4333-8333-333333333333', CROOM = '11111111-1111-4111-8111-111111111111', OTHER = '44444444-4444-4444-8444-444444444444';
const design = (clientId) => ({ clientId, roomKey: 'custom', roomName: 'Bedroom', updatedAt: '2026-12-01T10:00:00Z',
  data: { choices: {}, versions: [{ label: 'Original', choices: {} }, { label: 'Version 1', choices: {} }, { label: 'Version 2', choices: {} }], current: 2 } });
const VISITOR = { name: 'Rita Returning', phone: '98765 11122', email: 'rita@example.com' };
const CLIENT = { id: 42, email: 'client@example.com', name: 'Cara Client', role: 'client', picture: null };
const clientHistory = [{ lead: { id: 's_20261201_abc', name: 'Cara Client', phone: '', email: CLIENT.email, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' },
  rooms: [room(CROOM, 's_20261201_abc')], designs: [] }];

// records, per page load, whether the History card ever said "No earlier work yet" (window.__sawEmpty)
const WATCH = () => {
  window.__sawEmpty = false;
  const look = () => { const t = document.querySelector('[data-testid=how-earlier]')?.textContent || ''; if (/No earlier work yet/.test(t)) window.__sawEmpty = true; };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
};

/** net: 'normal' | 'slow' | '429' | '500' | 'down' (every /api call fails, as with no connection) */
async function routes(ctx, user, { visitorRooms }) {
  const st = { net: 'normal', historyCalls: 0, meCalls: 0 };
  const delay = () => (st.net === 'slow' ? sleep(1500) : null);
  await ctx.route(/\/api\/auth\/(me|history|score|logout)(\?|$)/, async (r) => {
    if (st.net === 'down') return r.abort('internetdisconnected');
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/me')) { st.meCalls++; await delay(); return r.fulfill({ json: { user } }).catch(() => {}); }
    if (path.endsWith('/history')) {
      st.historyCalls++; await delay();
      if (st.net === '429') return r.fulfill({ status: 429, json: { error: 'Too many tries. Please wait a while.' } }).catch(() => {});
      if (st.net === '500') return r.fulfill({ status: 500, json: { error: 'Something went wrong.' } }).catch(() => {});
      return r.fulfill({ json: { visitors: user.role === 'client' ? clientHistory : [] } }).catch(() => {});
    }
    return r.fulfill({ json: { ok: true } }).catch(() => {});
  });
  await ctx.route('**/api/history', async (r) => {
    if (st.net === 'down') return r.abort('internetdisconnected');
    st.historyCalls++;
    await delay();
    if (user.role === 'client') return r.fulfill({ json: { rooms: [room(OTHER, 's_x')], designs: [] } }).catch(() => {});
    if (st.net === '429') return r.fulfill({ status: 429, json: { error: 'Too many tries. Please wait a while.' } }).catch(() => {});
    if (st.net === '500') return r.fulfill({ status: 500, json: { error: 'Something went wrong.' } }).catch(() => {});
    const b = r.request().postDataJSON();
    const mine = String(b?.phone).replace(/\D/g, '').endsWith(VISITOR.phone.replace(/\D/g, '')) && b?.email === VISITOR.email;
    return r.fulfill({ json: mine ? { rooms: visitorRooms(), designs: visitorRooms().length ? [design('s_20261201_old')] : [] } : { rooms: [], designs: [] } }).catch(() => {});
  });
  await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ json: r.request().method() === 'POST' ? { staff: false } : { salt: null, hashes: [] } }));
  await ctx.route('**/api/lead', (r) => r.fulfill({ json: { ok: true, stored: true } }));
  await ctx.route('**/api/designs', (r) => r.fulfill({ json: { ok: true, stored: true } }));
  return st;
}

/** After a load: History shows the work (enabled, mentions it), the sheet lists the room, and the card never said "No earlier work yet". */
async function expectHistory(p, tag, { roomId, text }) {
  await p.waitForSelector('[data-testid=custom-card]', { timeout: 20000 });
  const card = p.locator('[data-testid=how-earlier]');
  const ok = await p.waitForFunction((re) => { const c = document.querySelector('[data-testid=how-earlier]'); return c && !c.hasAttribute('disabled') && new RegExp(re).test(c.textContent || ''); }, text.source, { timeout: 8000 }).then(() => true, () => false);
  check(ok, `${tag}: History card not showing the work ("${(await card.innerText().catch(() => '?')).replace(/\s+/g, ' ')}")`);
  if (ok) {
    await card.click();
    const row = await p.waitForSelector(`[data-testid=earlier-sheet] [data-testid=earlier-${roomId}]`, { timeout: 5000 }).catch(() => null);
    check(row, `${tag}: the History sheet does not list the room`);
    check(await p.locator(`[data-testid=earlier-${OTHER}]`).count() === 0, `${tag}: someone else's room in History`);
    if (await p.locator('[data-testid=earlier-sheet] .x').count()) await p.locator('[data-testid=earlier-sheet] .x').click();
  }
  // let any late answer land, then make sure the card did not empty out afterwards
  await sleep(300);
  check(!(await p.evaluate(() => window.__sawEmpty)), `${tag}: the card said "No earlier work yet" at some point`);
  check(!/No earlier work yet/.test(await card.innerText().catch(() => '')), `${tag}: the card says "No earlier work yet" at the end`);
}

async function cycle(ctx, p, st, tag, want) {
  st.net = 'normal';
  for (let i = 1; i <= 5; i++) { await p.reload(); await expectHistory(p, `${tag} reload ${i}`, want); }
  st.net = 'slow';
  for (let i = 1; i <= 5; i++) { await p.reload(); await expectHistory(p, `${tag} slow reload ${i}`, want); }
  st.net = '429'; await p.reload(); await expectHistory(p, `${tag} reload with 429`, want);
  st.net = '500'; await p.reload(); await expectHistory(p, `${tag} reload with 500`, want);
  // offline after a good load: the page stays, the connection goes
  st.net = 'normal'; await p.reload(); await expectHistory(p, `${tag} good load before offline`, want);
  await ctx.setOffline(true);
  await sleep(400);
  await expectHistory(p, `${tag} offline (no reload)`, want);
  await ctx.setOffline(false);
  // a reload with no connection (the app shell is served, as the offline worker does; every /api call fails, navigator.onLine false)
  st.net = 'down';
  await p.evaluate(() => sessionStorage.setItem('__fakeOffline', '1'));
  await p.reload(); await expectHistory(p, `${tag} reload offline`, want);
  await p.evaluate(() => sessionStorage.removeItem('__fakeOffline'));
  st.net = 'normal';
}

const FAKE_OFFLINE = () => { try { if (sessionStorage.getItem('__fakeOffline')) Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }); } catch {} };

const b = await chromium.launch();
try {
  // ---------------- a returning visitor entered by signed-in staff ----------------
  {
    const tag = 'visitor';
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await signedIn(ctx, TEST_STAFF);
    await ctx.addInitScript(FAKE_OFFLINE); await ctx.addInitScript(WATCH);
    let visitorRooms = () => [room(VROOM, 's_20261201_old')];
    const st = await routes(ctx, TEST_STAFF, { visitorRooms: () => visitorRooms() });
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: page error ${e.message}`));
    await p.goto(BASE + '/');
    await details(p, VISITOR);
    const want = { roomId: VROOM, text: /room|version/ };
    await expectHistory(p, `${tag} first load`, want);
    await cycle(ctx, p, st, tag, want);
    check(st.historyCalls < 40, `${tag}: ${st.historyCalls} history calls (too many)`);

    // an empty answer (a server without a database, a hiccup) never replaces the work already on this device
    visitorRooms = () => [];
    await p.reload(); await expectHistory(p, `${tag} reload with an empty answer`, want);
    visitorRooms = () => [room(VROOM, 's_20261201_old')];

    // the next visitor on this device: a slow answer for Rita (still on its way) must not land on their screen
    st.net = 'slow';
    await p.reload();
    await p.waitForSelector('[data-testid=custom-card]');
    await p.evaluate(() => window.__agneya.store.getState().newVisitor());
    await details(p, { name: 'New Person', phone: '91234 56780', email: 'new.person@example.com' });
    await sleep(3500);   // Rita's slow answer (if any) and the new person's have landed by now
    const t = await p.locator('[data-testid=how-earlier]').innerText();
    st.net = 'normal';
    check(/No earlier work yet/.test(t), `${tag}: the next visitor sees someone's work ("${t.replace(/\s+/g, ' ')}")`);
    await ctx.close();
  }

  // ---------------- a Client (role 'client') ----------------
  {
    const tag = 'client';
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
    await signedIn(ctx, CLIENT, { history: clientHistory });
    await ctx.addInitScript(FAKE_OFFLINE); await ctx.addInitScript(WATCH);
    const st = await routes(ctx, CLIENT, { visitorRooms: () => [] });
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: page error ${e.message}`));
    await p.goto(BASE + '/');
    const want = { roomId: CROOM, text: /1 room/ };
    await expectHistory(p, `${tag} first load`, want);
    await cycle(ctx, p, st, tag, want);
    await ctx.close();
  }
} catch (e) {
  problems.push('crashed: ' + (e?.stack ?? e));
} finally {
  await b.close();
}
if (problems.length) { console.log(`FAIL history-refresh (${problems.length}):\n - ` + problems.join('\n - ')); process.exit(1); }
console.log('PASS history-refresh: visitor + client see their History after 5 normal, 5 slow, 429, 500 and offline reloads; never "No earlier work yet"; no other person\'s work');
process.exit(0);
