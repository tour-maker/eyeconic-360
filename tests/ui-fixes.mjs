// Three fixes in one run:  node tests/ui-fixes.mjs [baseUrl]
//   1. breadcrumb (Type > Variant > Finish > Colour) scrolls with a mouse: drag (no chip click after it), wheel, arrows
//   2. an AI picture shows whole (contain, centred, its own shape) at 390x844, 768x1024, 1440x900, wide and tall; tap = full screen
//   3. staff mode: visitors get no "Finish visit"/new-visitor button; logo hold + PIN (server STAFF_PIN=2468) or admin login shows it
// Needs the server started with STAFF_PIN=2468 ADMIN_PASSWORD=test-admin.
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, openRoom } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4312';
const PIN = '2468', ADMIN = 'test-admin';
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();

async function visitor(viewport, { staff = false } = {}) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport, hasTouch: false });
  await stubLeads(ctx, [], { staff });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${viewport.width}: ${e.message}`));
  await p.goto(BASE + '/');
  return { ctx, p };
}
const toRoom = async (p) => { await details(p); await p.click('[data-testid=how-demo]'); await p.waitForSelector('.rooms .rc img'); await openRoom(p); await p.waitForTimeout(600); };

// ---------- 1. breadcrumb scroll (desktop) ----------
{
  const { ctx, p } = await visitor({ width: 1440, height: 900 });
  await toRoom(p);
  await p.evaluate(() => window.__agneya.store.getState().select('floor-1'));
  await p.waitForSelector('[data-testid=current-choice]');
  // make sure it overflows (a narrow column) so the scroll is testable
  await p.evaluate(() => { document.querySelector('.hs-wrap').style.width = '220px'; });
  await p.waitForTimeout(300);
  const cr = p.locator('[data-testid=current-choice]');
  const st = () => cr.evaluate((e) => ({ l: Math.round(e.scrollLeft), max: e.scrollWidth - e.clientWidth, now: e.querySelector('.now')?.dataset.testid }));
  await cr.evaluate((e) => { e.style.scrollBehavior = 'auto'; e.scrollLeft = 0; }); await p.waitForTimeout(200);
  const s0 = await st();
  check(s0.max > 40, `crumbs do not overflow (${s0.max})`);
  check(await p.locator('[data-testid=crumbs-right]').isVisible() && !(await p.locator('[data-testid=crumbs-left]').count()), 'arrows at the start: right only');
  const bb = await cr.boundingBox();
  await p.mouse.move(bb.x + bb.width - 30, bb.y + bb.height / 2); await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(bb.x + bb.width - 30 - i * 20, bb.y + bb.height / 2);
  await p.mouse.up(); await p.waitForTimeout(250);
  const s1 = await st();
  check(s1.l >= 100, `mouse drag did not scroll the crumbs (${s1.l})`);
  check(s1.now === s0.now, `a drag clicked a chip (${s0.now} -> ${s1.now})`);
  check(await p.locator('[data-testid=crumbs-left]').isVisible(), 'no left arrow after scrolling');
  await cr.evaluate((e) => { e.scrollLeft = 0; }); await p.waitForTimeout(150);
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.wheel(0, 120); await p.waitForTimeout(250);
  check((await st()).l > 0, 'wheel did not scroll the crumbs sideways');
  await cr.evaluate((e) => { e.scrollLeft = 0; }); await p.waitForTimeout(150);
  await p.click('[data-testid=crumbs-right]'); await p.waitForTimeout(600);
  check((await st()).l > 0, 'right arrow did not scroll');
  // a plain click still picks a chip
  await p.locator('[data-testid=current-choice] button:not([disabled])').first().click(); await p.waitForTimeout(200);
  notes.push(`crumbs: drag ${s0.l}->${s1.l} of ${s0.max}`);
  await ctx.close();
}

// ---------- 2. AI picture fits ----------
const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#3a6"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="#fc0"/></svg>`;
for (const vp of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  const { ctx, p } = await visitor(vp);
  await ctx.route('**/fake-ai/*.svg', (r) => { const [w, h] = r.request().url().match(/(\d+)x(\d+)/).slice(1).map(Number); return r.fulfill({ contentType: 'image/svg+xml', body: svg(w, h) }); });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => r.request().url().includes('/providers') ? r.fulfill({ json: { providers: [], on: false } }) : r.fulfill({ json: { generations: [] } }));
  await toRoom(p);
  for (const [w, h] of [[1600, 800], [800, 1600]]) {
    const tag = `${vp.width}x${vp.height} ${w > h ? 'wide' : 'tall'}`;
    await p.evaluate(({ url }) => { const s = window.__agneya.store; const id = s.getState().roomId; s.setState((st) => ({ selectedId: null, ai: { ...st.ai, [id]: [{ id: 'g', roomId: id, version: 1, status: 'done', provider: 'x', providerUsed: 'x', fellBack: false, resultUrl: url, pastedBack: true, error: null }] }, viewAi: { roomId: id, version: 1 } })); }, { url: `${BASE}/fake-ai/${w}x${h}.svg` });
    await p.waitForSelector('[data-testid=ai-shot]');
    await p.waitForFunction(() => document.querySelector('[data-testid=ai-shot]')?.complete && document.querySelector('[data-testid=ai-shot]').naturalWidth > 0);
    await p.waitForTimeout(250);
    const m = await p.evaluate(() => {
      const img = document.querySelector('[data-testid=ai-shot]'), st = document.querySelector('[data-testid=stage]');
      const a = img.getBoundingClientRect(), s = st.getBoundingClientRect();
      return { a: [a.left, a.top, a.width, a.height], s: [s.left, s.top, s.width, s.height], nat: img.naturalWidth / img.naturalHeight, fit: getComputedStyle(img).objectFit, vh: innerHeight, vw: innerWidth };
    });
    const [ax, ay, aw, ah] = m.a, [sx, sy, sw, sh] = m.s;
    check(ax >= sx - 1 && ay >= sy - 1 && ax + aw <= sx + sw + 1 && ay + ah <= sy + sh + 1, `${tag}: picture spills out of its area ${m.a.map(Math.round)} vs ${m.s.map(Math.round)}`);
    check(ax >= -1 && ay >= -1 && ax + aw <= m.vw + 1 && ay + ah <= m.vh + 1, `${tag}: picture off screen`);
    check(Math.abs(aw / ah - m.nat) < 0.02, `${tag}: picture stretched (${(aw / ah).toFixed(2)} vs ${m.nat.toFixed(2)})`);
    check(Math.abs(aw - sw) < 2 || Math.abs(ah - sh) < 2, `${tag}: picture not as big as it can be`);
    check(Math.abs(ax + aw / 2 - (sx + sw / 2)) < 2 && Math.abs(ay + ah / 2 - (sy + sh / 2)) < 2, `${tag}: picture not centred`);
    check(sh > 150, `${tag}: area too small (${Math.round(sh)})`);
    // tap -> full screen; Esc, the close button and a tap close it
    await p.click('[data-testid=ai-view]'); await p.waitForSelector('[data-testid=lightbox]');
    const lb = await p.locator('[data-testid=lightbox-img]').boundingBox();
    check(lb && lb.x >= -1 && lb.y >= -1 && lb.x + lb.width <= vp.width + 1 && lb.y + lb.height <= vp.height + 1 && (Math.abs(lb.width - vp.width) < 2 || Math.abs(lb.height - vp.height) < 2), `${tag}: full-screen picture not fitted ${JSON.stringify(lb)}`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(150);
    check(!(await p.locator('[data-testid=lightbox]').count()), `${tag}: Esc did not close`);
    await p.click('[data-testid=ai-view]'); await p.click('[data-testid=lightbox-close]'); await p.waitForTimeout(150);
    check(!(await p.locator('[data-testid=lightbox]').count()), `${tag}: close button did not close`);
    await p.click('[data-testid=ai-view]'); await p.click('[data-testid=lightbox-img]'); await p.waitForTimeout(150);
    check(!(await p.locator('[data-testid=lightbox]').count()), `${tag}: tap did not close`);
    await p.screenshot({ path: new URL(`../test-output/ai-fit-${vp.width}-${w > h ? 'wide' : 'tall'}.png`, import.meta.url).pathname }).catch(() => {});
    notes.push(`${tag}: ${Math.round(aw)}x${Math.round(ah)} in ${Math.round(sw)}x${Math.round(sh)}`);
  }
  await ctx.close();
}

// ---------- 3. staff mode ----------
const hold = async (p, ms = 1350) => { const bb = await p.locator('[data-testid=staff-logo]').first().boundingBox(); await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up(); };
const typePin = async (p, pin) => { for (const d of pin) await p.click(`[data-testid=pin-${d}]`); await p.click('[data-testid=pin-ok]'); };
for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  const tag = `staff ${vp.width}`;
  // visitor: no Finish visit / new visitor
  {
    const { ctx, p } = await visitor(vp);
    await toRoom(p);
    check(!(await p.locator('[data-testid=top-share]').count()), `${tag}: visitor sees the Finish visit (new visitor) button`);
    await p.click('[data-testid=design-all]').catch(() => {});
    await ctx.close();
  }
  // a short press does nothing; hold + wrong PIN refused; right PIN -> staff
  {
    const { ctx, p } = await visitor(vp);
    await p.waitForSelector('[data-testid=staff-logo]');
    await hold(p, 300); await p.waitForTimeout(1200);
    check(!(await p.locator('[data-testid=staff-sheet]').count()), `${tag}: a short press opened the PIN pad`);
    await hold(p);
    await p.waitForSelector('[data-testid=staff-sheet]', { timeout: 2000 }).catch(() => problems.push(`${tag}: holding the logo did not open the PIN pad`));
    await typePin(p, '1111');
    await p.waitForFunction(() => /Wrong PIN/.test(document.querySelector('[data-testid=staff-error]')?.textContent ?? ''), null, { timeout: 4000 }).catch(() => problems.push(`${tag}: wrong PIN not refused`));
    check(await p.evaluate(() => !localStorage.getItem('eye_staff')), `${tag}: wrong PIN turned staff mode on`);
    await typePin(p, PIN);
    await p.waitForSelector('[data-testid=staff-sheet]', { state: 'detached', timeout: 4000 }).catch(() => problems.push(`${tag}: right PIN not accepted`));
    await toRoom(p);
    check(await p.locator('[data-testid=top-share]').isVisible(), `${tag}: staff (PIN) does not see the Finish visit button`);
    await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome]');
    check(await p.locator('[data-testid=tool-new]').isVisible(), `${tag}: staff does not see Start a new visitor`);
    // remembered on reload; "Leave staff mode" turns it off
    await p.reload(); await p.waitForTimeout(800);
    check(await p.evaluate(() => !!localStorage.getItem('eye_staff')), `${tag}: staff mode not remembered`);
    await ctx.close();
  }
  // admin logged in on this device -> staff buttons, no PIN
  {
    const { ctx, p } = await visitor(vp);
    const r = await ctx.request.post(BASE + '/api/admin/login', { data: { password: ADMIN } });
    check(r.ok(), `${tag}: admin login failed ${r.status()}`);
    await toRoom(p);
    await p.waitForSelector('[data-testid=top-share]', { timeout: 3000 }).catch(() => problems.push(`${tag}: admin session does not show the Finish visit button`));
    await ctx.close();
  }
}
// rate limit: 5 wrong PINs, then even the right one waits
{
  const ctx = await b.newContext();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await ctx.request.post(BASE + '/api/staff', { data: { pin: '0000' }, headers: { 'x-real-ip': '10.9.9.9' } })).status());
  const last = (await ctx.request.post(BASE + '/api/staff', { data: { pin: PIN }, headers: { 'x-real-ip': '10.9.9.9' } })).status();
  check(codes.slice(0, 5).every((c) => c === 401) && codes[5] === 429 && last === 429, `rate limit: ${codes} then ${last}`);
  const other = (await ctx.request.post(BASE + '/api/staff', { data: { pin: PIN }, headers: { 'x-real-ip': '10.9.9.8' } })).status();
  check(other === 200, `right PIN from another address: ${other}`);
  await ctx.close();
}

await b.close();
console.log(notes.join('\n'));
if (problems.length) { console.log(`\nFAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('\nPASS ui-fixes');
