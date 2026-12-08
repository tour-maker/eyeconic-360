// The 4 layouts: phone 390x844, tablet upright 768x1024, tablet on its side 1024x768, computer 1440x900.
// Rooms, setup, room, editor and compare at each size; no pins; editor beside the photo on wide screens.
//   node tests/layouts.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, saved } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP layouts: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/layouts/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [w, h] of [[390, 844], [768, 1024], [1024, 768], [1440, 900]]) {
  const n = `${w}x${h}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 1180, colorScheme: 'light' });
  await stubLeads(ctx); const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  const s = (ms) => p.waitForTimeout(ms), shot = (k) => p.screenshot({ path: `${OUT}${n}-${k}.png` });
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]'); await p.waitForSelector('.rooms .rc img'); await s(800); await shot('1-rooms');
  const app = await p.locator('#app').boundingBox();
  check(w < 760 ? app.width <= 431 : app.width === w, `${n}: app ${app.width} wide`);
  if (w >= 760) { const xs = new Set(await p.$$eval('.rooms .rc', (e) => e.map((x) => Math.round(x.getBoundingClientRect().left)))); check(xs.size === 3, `${n}: ${xs.size} room cards per row`); }
  await p.click('[data-testid=welcome-room-living-01]'); await p.waitForSelector('[data-testid=open-room]'); await s(700); await shot('2-setup');
  await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(1800); await shot('3-room');
  check(await p.locator('.pin, [data-testid^=hotspot-]').count() === 0, `${n}: pins on the photo`);
  const ph = await p.locator('.photo').boundingBox();
  if (w === 768) check(ph.width >= 760 && ph.height > 500, `${n}: photo ${JSON.stringify(ph)}`);
  if (w === 1024) check(Math.abs(ph.width - (w - Math.min(460, Math.max(340, w * .4)))) < 4, `${n}: photo ${ph.width}`); // right column: 40 % (340–460 px) on tablets
  if (w === 1440) check(Math.abs(ph.width - (w - 420)) < 4, `${n}: photo ${ph.width}`);
  if (w >= 760 && w > h) check(await p.locator('[data-testid=design-list]').isVisible(), `${n}: no full designs list`);
  await p.click('.catbar [data-testid^=cat-]'); await s(500);
  if (await p.locator('[data-testid^=choose-]').count()) { await p.locator('[data-testid^=choose-]').first().click(); }
  await p.waitForSelector('.editor .grid .tile'); await s(900); await shot('4-editor');
  const ed = await p.locator('.editor').boundingBox(), cols = new Set(await p.$$eval('.editor .grid .tile', (e) => e.map((x) => Math.round(x.getBoundingClientRect().left)))).size;
  // upright tablet: the editor covers the screen (the photo is back when it closes)
  if (w === 768) { check(Math.abs(ed.y) < 2 && Math.abs(ed.height - h) < 2 && cols === 3, `${n}: editor ${JSON.stringify(ed)}, ${cols} per row`); }
  if (w >= 1024) { check(Math.abs(ed.width - (w >= 1180 ? 420 : Math.min(460, Math.max(340, w * .4)))) < 2 && Math.round(ed.x + ed.width) === w, `${n}: editor ${JSON.stringify(ed)}`); check(cols >= 2 && cols <= 3, `${n}: ${cols} tiles per row`); }
  if (w === 1440) { const v = await p.locator('.photo').boundingBox(); check(v.width > 900 && ed.x >= v.x + v.width - 1, `${n}: photo hidden by the editor`); }
  // a real change (Compare needs a generated version: tool-compare generates the pending change first)
  await p.locator('.editor .grid .tile:not(.on)').first().click(); await saved(p); await s(400);
  await p.click('[data-testid=tool-compare]'); await p.waitForSelector('[data-testid=compare-ui]'); await s(1200); await shot('5-compare');
  if (w === 1440) { const c = await p.locator('.cmpbox').boundingBox(); check(c.width <= 900 && c.x > 200, `${n}: compare ${JSON.stringify(c)}`); }
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('layouts ok');
