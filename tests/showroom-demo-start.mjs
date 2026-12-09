// Start screen with exactly 2 options: "Upload your photo" (custom-card) and "Showroom demo" (showroom-demo-card).
// The showroom demo is a visit: sample ROOM cards (no product lists) -> room size (L x W) -> budget (highlighted) -> the
// room screen (the photo opened through the upload flow, no demo room) with only that room's categories; a category opens
// the editor with its products (image, details, ₹ price). No theme / demo-room UI. AI answered here (no real call).
//   node tests/showroom-demo-start.mjs [baseUrl | port]      sizes 390x844 and 1440x900
//   SHOTS=<dir> saves screenshots (start, rooms, size, budget, room, editor)
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, showroomDemoDisabled } from './flow-util.mjs';
// DISABLED: Showroom demo — Start now offers Upload + History only (tests/start-two.mjs); restore: delete this line
showroomDemoDisabled();
const arg = process.argv[2] ?? '4301';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();

const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900, shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}-${W < 900 ? 'phone' : 'desktop'}.png`, fullPage: false });
  const demoCalls = [];
  const setup = async () => {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
    await stubLeads(ctx);
    await ctx.route(/\/api\/rooms\/demo/, (r) => { demoCalls.push(r.request().url()); return r.fulfill({ status: 404, json: {} }); });
    await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers')
      ? r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } })
      : r.fulfill({ json: { generations: [] } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
    await p.goto(BASE + '/'); await details(p);
    await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
    return { ctx, p };
  };
  let { ctx, p } = await setup();

  // Start: exactly the 2 cards (plus "Your earlier work" only for a returning visitor)
  await p.waitForSelector('[data-testid=showroom-demo-card]');
  const cards = await p.$$eval('[data-screen=how] .choice', (e) => e.map((x) => x.dataset.testid));
  check(JSON.stringify(cards.filter((c) => c !== 'how-earlier')) === JSON.stringify(['custom-card', 'showroom-demo-card']), `${tag}: start cards ${cards.join(', ')}`);
  check(!(await p.locator('[data-testid^=theme-], [data-testid=how-theme], [data-testid=look-picker], [data-testid=how-demo], [data-testid^=welcome-room-]').count()), `${tag}: theme / demo room UI on Start`);
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(!overflow, `${tag}: Start scrolls sideways`);
  await p.waitForTimeout(700); await shot('1-start');

  // Showroom demo, step 1: only sample ROOM cards (no product lists)
  await p.click('[data-testid=showroom-demo-card]');
  await p.waitForSelector('[data-testid=showroom-demo]');
  const rooms = await p.$$eval('[data-testid^=demo-room-]', (e) => e.map((x) => x.dataset.testid.slice(10)));
  check(JSON.stringify(rooms) === JSON.stringify(['living-01', 'bedroom-01', 'kitchen-01', 'bathroom-01', 'office-01']), `${tag}: sample rooms ${rooms.join(', ')}`);
  check(!(await p.locator('[data-testid^=demo-prod-], [data-testid^=demo-cat-], [data-testid^=try-]').count()), `${tag}: product lists still on the room cards page`);
  const imgs = await p.locator('.demo-room img').evaluateAll((im) => Promise.all(im.map((i) => { i.loading = 'eager'; return i.decode().then(() => i.naturalWidth > 0, () => false); })));
  check(imgs.length === 5 && imgs.every(Boolean), `${tag}: a sample room photo did not load`);
  check(!(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `${tag}: Showroom demo scrolls sideways`);
  await p.waitForTimeout(300); await shot('2-showroom-demo');

  for (const [room, name, want, no] of [['living-01', 'Living room', ['veneer', 'wall', 'floor', 'door', 'lighting', 'chairs'], 'bathroom'], ['bathroom-01', 'Bathroom', ['wall', 'floor', 'door', 'lighting', 'bathroom'], 'bed']]) {
    if (room !== 'living-01') {   // a new visitor for the next room: Start -> Showroom demo
      await ctx.close(); ({ ctx, p } = await setup());
      await p.waitForSelector('[data-testid=showroom-demo-card]'); await p.click('[data-testid=showroom-demo-card]'); await p.waitForSelector('[data-testid=showroom-demo]');
    }
    // step 2: room size with L x W
    await p.click(`[data-testid=demo-room-${room}]`);
    await p.waitForSelector('[data-testid=showroom-demo-size]');
    const sizes = await p.$$eval('[data-testid=showroom-demo-size] .size-seg button', (e) => e.map((x) => x.textContent));
    check(sizes.length === 3 && sizes.every((t) => /\d+' x \d+'/.test(t)), `${tag} ${room}: sizes without L x W (${sizes.join(' | ')})`);
    await p.click('[data-testid=size-large]');
    check(await p.$eval('[data-testid=size-large]', (e) => e.classList.contains('on')), `${tag} ${room}: Large not selected`);
    if (room === 'living-01') await shot('3-size');
    await p.click('[data-testid=demo-size-next]');
    // step 3: budget, the chosen button highlighted (brand colour)
    await p.waitForSelector('[data-testid=showroom-demo-budget]');
    await p.click('[data-testid=budget-premium]');
    const bg = await p.$eval('[data-testid=budget-premium]', (e) => getComputedStyle(e).backgroundColor);
    check(bg === 'rgb(232, 73, 51)', `${tag} ${room}: chosen budget not highlighted (${bg})`);
    if (room === 'living-01') await shot('4-budget');
    await p.click('[data-testid=demo-open]');
    // step 4: the room screen with only this room's categories
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
    const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    check(JSON.stringify(cats) === JSON.stringify(want), `${tag} ${room}: categories ${cats.join(', ')} (want ${want.join(', ')})`);
    check(!cats.includes(no), `${tag} ${room}: ${no} shows`);
    const st = await p.evaluate(() => { const s = window.__agneya.store.getState(); return { size: s.roomSizes?.custom, budget: s.budget }; });
    check(st.size === 'Large' && st.budget === 'premium', `${tag} ${room}: size/budget not kept (${JSON.stringify(st)})`);
    if (room === 'living-01') await shot('5-room');
    // a category opens the editor with its products (images, details, price)
    const catId = want[2], cat = ds.categories.find((c) => c.id === catId);
    await p.click(`[data-testid=cat-${catId}]`);
    if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
    const ed = await p.waitForSelector('.editor:not(.out)[data-state=object]', { timeout: 8000 }).catch(() => null);
    check(ed, `${tag} ${room}: ${catId} opened no editor`);
    if (ed) {
      const typeTile = p.locator('.editor:not(.out)[data-state=object] [data-testid^=type-]:not([data-testid=type-upload])').filter({ hasText: 'Sample' }).first();
      if (await typeTile.count()) { await typeTile.click(); await p.waitForTimeout(500); }
      // the budget may hide the dearest options inside a category (never the category): take the first product shown
      const vt = p.locator('.editor:not(.out)[data-state=object] [data-testid^=variant-]').filter({ hasText: 'Sample' }).first();
      check(await vt.count(), `${tag} ${room}: no sample product offered in ${catId}`);
      if (await vt.count()) {
        const vid = (await vt.getAttribute('data-testid')).slice(8), v = cat.types.flatMap((t) => t.variants).find((x) => x.id === vid);
        const tile = (await vt.textContent()) ?? '';
        // DISABLED: customer-prices  check(/₹[\d,]+/.test(tile), `${tag} ${room}: no price on the product tile`);
        check(!/₹/.test(tile), `${tag} ${room}: a price on the product tile`);
        check(!v || tile.includes(v.fields.material) || tile.includes(v.spec), `${tag} ${room}: no details on the product tile`);
        if (room === 'living-01') await shot('6-editor');
        await vt.click(); await p.waitForTimeout(500);
        check(!v || ((await p.textContent('body')) ?? '').includes(v.name), `${tag} ${room}: picked product not shown`);
      }
    }
  }
  const body = (await p.textContent('body')) ?? '';
  check(body.includes('Sample · '), `${tag}: the room is not named "Sample · …"`);
  check(!demoCalls.length, `${tag}: the old demo room was used (${demoCalls.join(', ')})`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('\nProblems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('\nshowroom demo start: all passed');
