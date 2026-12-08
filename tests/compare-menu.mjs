// Compare version menu at 390x844 (bottom sheet) and 1440x900 (menu under the pill): rows newest first with labels,
// the other side's version disabled, pick, tap outside, Escape, arrow keys + Enter.   node tests/compare-menu.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, saved } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP compare-menu: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173', OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${w}x${h}`, ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
  await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(1500);
  // V2 and V3: two wall changes, each saved with Generate preview (V1 is the photo with the theme)
  for (let i = 0; i < 2; i++) {
    await p.evaluate(() => window.__agneya.store.getState().select('wall-1')); await p.waitForSelector('[data-state=object] .grid .tile');
    await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await s(200);
    await saved(p); await s(400);
    await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached' }); await s(300);
  }
  await p.click('[data-testid=tool-compare]'); await p.waitForSelector('[data-testid=compare-ui]'); await s(800);
  check(await p.getAttribute('[data-testid=cmp-b]', 'data-value') === '1' && await p.getAttribute('[data-testid=cmp-a]', 'data-value') === '2', `${n}: start pair`);
  await p.click('[data-testid=cmp-b]'); await p.waitForSelector('[data-testid=cmp-menu]'); await s(500);
  const rows = await p.$$eval('[data-testid=cmp-menu] .vrow', (e) => e.map((x) => x.textContent));
  check(rows.length === 3 && rows[0].startsWith('V3') && rows[0].includes('Wall · ') && rows[2].startsWith('V1'), `${n}: rows ${JSON.stringify(rows)}`);
  check(await p.locator('[data-testid=cmp-opt-2]').isDisabled() && (await p.textContent('[data-testid=cmp-opt-2]')).includes('On After'), `${n}: other side not disabled`);
  check(await p.locator('[data-testid=cmp-opt-1] .ck').count() === 1, `${n}: no check on the selected one`);
  const m = await p.locator('[data-testid=cmp-menu]').boundingBox(), pill = await p.locator('[data-testid=cmp-b]').boundingBox();
  if (w < 760) check(Math.round(m.y + m.height) === h && Math.round(m.width) === w, `${n}: not a bottom sheet ${JSON.stringify(m)}`);
  else check(m.y >= pill.y + pill.height && m.y < pill.y + pill.height + 20 && Math.abs(m.x + m.width / 2 - (pill.x + pill.width / 2)) < 2, `${n}: not under the pill ${JSON.stringify(m)}`);
  await p.screenshot({ path: `${OUT}compare-menu-${n}.png` });
  await p.click('[data-testid=cmp-opt-0]'); await s(300);
  check(await p.locator('[data-testid=cmp-menu]').count() === 0 && await p.getAttribute('[data-testid=cmp-b]', 'data-value') === '0', `${n}: pick failed`);
  // tap outside closes
  await p.click('[data-testid=cmp-a]'); await p.waitForSelector('[data-testid=cmp-menu]'); await p.mouse.click(5, h / 2); await s(300);
  check(await p.locator('[data-testid=cmp-menu]').count() === 0, `${n}: tap outside did not close`);
  // Escape closes the menu, not Compare
  await p.click('[data-testid=cmp-a]'); await p.waitForSelector('[data-testid=cmp-menu]'); await p.keyboard.press('Escape'); await s(300);
  check(await p.locator('[data-testid=cmp-menu]').count() === 0 && await p.locator('[data-testid=compare-ui]').count() === 1, `${n}: Escape`);
  // keys: After menu opens on V3 (top); ArrowDown skips V2? no: V2 is free, V1 is on Before -> Down goes to V2, Enter picks it
  await p.click('[data-testid=cmp-a]'); await p.waitForSelector('[data-testid=cmp-menu]'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await s(300);
  check(await p.getAttribute('[data-testid=cmp-a]', 'data-value') === '1', `${n}: keyboard pick ${await p.getAttribute('[data-testid=cmp-a]', 'data-value')}`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('compare menu ok');
