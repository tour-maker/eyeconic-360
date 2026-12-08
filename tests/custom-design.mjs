// "Upload your design" on every editor step and the colour wheel on the Colour step, at 390x844 and 1440x900.
// Floor: marble > italian > own finish picture > wheel colour (saved, the photo changes). Sofa: own design as the type > wheel.
//   node tests/custom-design.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP custom-design: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173', OUT = new URL('../test-output/', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
// a small red-and-white PNG as the visitor's design
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DwHwyBDAYmBgYGBgAk/QP9mhq8ewAAAABJRU5ErkJggg==', 'base64');
const file = { name: 'my-design.png', mimeType: 'image/png', buffer: png };
const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${w}`, ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h } });
  await stubLeads(ctx); const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  const st = () => p.evaluate(() => window.__agneya.store.getState().choices[window.__agneya.store.getState().roomId]);
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]');

  // floor: every step offers the upload tile; the colour step also the wheel
  await p.evaluate(() => window.__agneya.store.getState().select('floor-1')); await p.waitForSelector('.editor .grid .tile');
  await p.click('[data-testid=step-type]'); await p.waitForSelector('[data-testid=type-marble]');
  check(await p.locator('[data-testid=upload-type]').count() === 1, `${n}: no upload tile on Type`);
  await p.click('[data-testid=type-marble]'); await p.waitForSelector('[data-testid=variant-italian]');
  check(await p.locator('[data-testid=upload-variant]').count() === 1, `${n}: no upload tile on Variant`);
  await p.click('[data-testid=variant-italian]'); await p.waitForSelector('.grid[data-step=finish]');
  check(await p.locator('[data-testid=upload-finish]').count() === 1, `${n}: no upload tile on Finish`);
  await p.setInputFiles('[data-testid=upload-input]', file); await p.waitForSelector('.grid[data-step=colour]', { timeout: 4000 }).catch(() => problems.push(`${n}: upload did not move on to Colour`));
  check(await p.locator('[data-testid=step-finish] .ct').innerText().then((t) => /Your design/.test(t)), `${n}: Finish crumb does not say Your design`);
  check(await p.locator('[data-testid=upload-colour]').count() === 1 && await p.locator('[data-testid=colour-wheel]').count() === 1, `${n}: Colour step lacks upload or wheel`);
  await p.screenshot({ path: `${OUT}custom-design-colour-${n}.png` });
  await p.click('[data-testid=colour-wheel]'); await p.waitForSelector('[data-testid=colour-wheel-canvas]');
  const box = await p.locator('[data-testid=colour-wheel-canvas]').boundingBox();
  await p.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5);   // right side of the wheel: red, strong
  const hex = await p.inputValue('[data-testid=colour-wheel-hex]');
  check(/^#[0-9A-F]{6}$/.test(hex) && hex !== '#FFFFFF', `${n}: wheel gave ${hex}`);
  await p.screenshot({ path: `${OUT}custom-design-wheel-${n}.png` }); await p.locator('[data-testid=colour-wheel-panel]').screenshot({ path: `${OUT}custom-design-wheel-close-${n}.png` });
  await p.click('[data-testid=colour-wheel-use]'); await p.waitForTimeout(1200);
  let c = (await st())['floor-1'];
  check(c?.colour === `custom-${hex.slice(1).toLowerCase()}`, `${n}: floor colour ${JSON.stringify(c?.colour)}`);
  check(c?.uploads?.finish?.name === 'my-design.png' && /^data:image\/jpeg/.test(c?.uploads?.finish?.src ?? ''), `${n}: finish upload not kept`);
  check(!await p.locator('.editor[data-state=object]:not(.out)').count(), `${n}: editor did not close after the wheel colour`);
  await p.screenshot({ path: `${OUT}custom-design-saved-${n}.png` });

  // sofa: own design as the type, then the wheel (no variant / finish steps)
  const sofa = 'sofa-1';
  await p.evaluate((id) => window.__agneya.store.getState().select(id), sofa); await p.waitForSelector('.editor .grid .tile');
  if (await p.locator('[data-testid=step-type]').count()) await p.click('[data-testid=step-type]');
  await p.waitForSelector('[data-testid=upload-type]');
  await p.setInputFiles('[data-testid=upload-input]', file); await p.waitForSelector('.grid[data-step=colour]', { timeout: 4000 }).catch(() => problems.push(`${n}: sofa upload did not move on to Colour`));
  check(!await p.locator('[data-testid=step-variant]').count(), `${n}: own type still asks for a variant`);
  await p.click('[data-testid=colour-wheel]'); await p.fill('[data-testid=colour-wheel-hex]', '#2E6B4F'); await p.click('[data-testid=colour-wheel-use]'); await p.waitForTimeout(1000);
  c = (await st())[sofa];
  check(c?.uploads?.type && c?.colour === 'custom-2e6b4f', `${n}: sofa choice ${JSON.stringify({ ...c, uploads: Object.keys(c?.uploads ?? {}) })}`);
  await ctx.close();
}
await b.close();
console.log(problems.length ? `PROBLEMS:\n${problems.join('\n')}` : 'custom-design: all good');
process.exit(problems.length ? 1 : 0);
