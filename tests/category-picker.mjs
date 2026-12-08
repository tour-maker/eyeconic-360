// Object categories (Furniture, Curtains & rugs, Electric, Decor, Bedroom, Kitchen, Bathroom): a tap on the category ALWAYS
// opens only its picker ("Choose what to change"), even after an object was finished and even with one object; never an
// object's editor directly, never two sheets at once. Sofa done -> tap Furniture -> picker -> Armchair opens at Type.
//   node tests/category-picker.mjs [baseUrl]      390x844 and 1440x900
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, openRoom } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP category-picker: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4300';
const SURFACE = new Set(['floor', 'wall', 'ceiling']);
const problems = [], rows = [];
const b = await chromium.launch();
for (const [w, h, m] of [[390, 844, true], [1440, 900, false]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: m, hasTouch: m, serviceWorkers: 'block' }); await stubLeads(ctx, [], { staff: false });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${w}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  const tap = (sel) => (m ? p.tap(sel) : p.click(sel));
  const vis = () => p.evaluate(() => [...document.querySelectorAll('[data-state]')].filter((e) => e.offsetParent).map((e) => e.dataset.state));
  const areas = w === 390 ? ['living-01'] : ['living-01', 'bedroom-01', 'kitchen-01', 'bathroom-01', 'office-01'];
  for (const room of areas) {
    if (room === areas[0]) await openRoom(p, room);
    else { await p.evaluate((r) => { const s = window.__agneya.store.getState(); window.__agneya.store.setState({ roomId: r }); s.start(r); }, room); await p.waitForSelector('[data-testid=composite]', { timeout: 20000 }); }
    await p.waitForTimeout(700);
    const cats = await p.$$eval('[data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    for (const cat of cats.filter((c) => !SURFACE.has(c))) {
      const tag = `${w} ${room} ${cat}`;
      const once = async (pickIndex) => {
        await tap(`[data-testid=cat-${cat}]`); await p.waitForTimeout(450);
        const v = await vis();
        if (v.join() !== 'chooser') return `tap shows [${v}] (want the picker only)`;
        const tiles = await p.$$eval('[data-testid^=choose-]', (e) => e.map((x) => x.dataset.testid));
        if (!tiles.length) return 'empty picker';
        const t = tiles[Math.min(pickIndex, tiles.length - 1)];
        await tap(`[data-testid=${t}]`); await p.waitForTimeout(450);
        const step = await p.getAttribute('[data-state=object] .grid', 'data-step').catch(() => null);
        if (step !== 'type') return `${t} opened at ${step} (want type)`;
        for (let i = 0; i < 6; i++) {
          const r = await p.evaluate(() => { const ed = document.querySelector('[data-state=object]'); if (!ed) return 'closed'; const ts = [...ed.querySelectorAll('.grid .tile')]; const n = ts.find((x) => !x.classList.contains('on')) ?? ts[0]; if (!n) return 'none'; n.click(); return 'ok'; });
          if (r !== 'ok') break; await p.waitForTimeout(450);
        }
        const after = await vis();
        return after.length ? `finishing left [${after}] open` : '';
      };
      const e1 = await once(0), e2 = e1 ? '' : await once(1);
      // a category tap while another sheet is open (View all) still shows one sheet only
      let e3 = '';
      if (!e1 && !e2 && await p.locator('[data-testid=design-all]').count()) {
        await tap('[data-testid=design-all]'); await p.waitForTimeout(350);
        const reachable = await p.$eval(`[data-testid=cat-${cat}]`, (e) => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-testid]') === e; }).catch(() => false);
        if (reachable) { await tap(`[data-testid=cat-${cat}]`); await p.waitForTimeout(400); const v = await vis(); if (v.join() !== 'chooser') e3 = `View all + tap shows [${v}]`; }
        await p.keyboard.press('Escape'); await p.waitForTimeout(300);
        if (await p.locator('[data-testid=design-close]').isVisible().catch(() => false)) { await p.click('[data-testid=design-close]'); await p.waitForTimeout(300); }
      }
      const err = e1 || (e2 && `second pick: ${e2}`) || e3;
      rows.push(`${tag.padEnd(28)} ${err ? 'FAIL ' + err : 'PASS'}`);
      console.log(rows.at(-1)); if (err) problems.push(`${tag}: ${err}`);
      if (err) { await p.keyboard.press('Escape'); await p.waitForTimeout(300); }
    }
  }
  await ctx.close();
}
await b.close();
console.log(rows.join('\n'));
if (problems.length) { console.log('Problems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('category picker: all passed');
