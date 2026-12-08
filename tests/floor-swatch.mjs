// Floor swatches: the small places (editor tiles, breadcrumb) show the close-up swatch,
// the room photo keeps the full image. At 390x844 and 1440x900.   node tests/floor-swatch.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP floor-swatch: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173', OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const sw = (s) => /\.swatch\./.test(s ?? '');
const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${w}`, ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h } });
  await stubLeads(ctx); const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]');
  await p.evaluate(() => window.__agneya.store.getState().select('floor-1')); await p.waitForSelector('.editor .grid .tile');
  await p.click('[data-testid=step-type]'); await p.waitForSelector('[data-testid=type-marble]'); await p.waitForTimeout(1200);
  for (const t of ['marble', 'vitrified-tile', 'wooden-flooring', 'granite']) check(sw(await p.getAttribute(`[data-testid=type-${t}] img`, 'src')), `${n}: type tile ${t} not a swatch`);
  await p.screenshot({ path: `${OUT}floor-swatch-type-${n}.png` });
  await p.click('[data-testid=type-marble]'); await p.waitForSelector('[data-testid=variant-italian]'); await p.waitForTimeout(1200);
  for (const v of ['italian', 'indian', 'european', 'book-matched']) check(sw(await p.getAttribute(`[data-testid=variant-${v}] img`, 'src')), `${n}: variant tile ${v} not a swatch`);
  check(sw(await p.getAttribute('[data-testid=step-type] .ci img', 'src')), `${n}: breadcrumb not a swatch`);
  await p.screenshot({ path: `${OUT}floor-swatch-variant-${n}.png` });
  await p.click('[data-testid=variant-italian]'); await p.waitForTimeout(800);
  check(sw(await p.getAttribute('[data-testid=step-variant] .ci img', 'src')), `${n}: variant breadcrumb not a swatch`);
  // finish/colour steps: take the first tile until the editor closes
  for (let i = 0; i < 4 && await p.locator('.editor[data-state=object]:not(.out)').count(); i++) { await p.locator('.editor .grid .tile').first().click().catch(() => {}); await p.waitForTimeout(700); }
  await p.waitForTimeout(1200);
  // Your designs: a chosen colour shows its own image (colours have no swatches yet)
  await p.screenshot({ path: `${OUT}floor-swatch-saved-${n}.png` });
  await ctx.close();
}
await b.close();
console.log(problems.length ? `PROBLEMS:\n${problems.join('\n')}` : 'floor-swatch: all good');
process.exit(problems.length ? 1 : 0);
