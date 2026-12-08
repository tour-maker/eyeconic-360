// Screenshots of the room screen at 5 sizes, light and dark: idle, editor open. Usage: node tests/ui-shots.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, toRooms } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/ui/', import.meta.url).pathname;
import { mkdirSync } from 'node:fs'; mkdirSync(OUT, { recursive: true });
const sizes = [[390, 844, true], [844, 390, true], [768, 1024, true], [1024, 768, true], [1440, 900, false]];
const browser = await chromium.launch();
const problems = [];
for (const theme of ['light', 'dark']) for (const [w, h, touch] of sizes) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && w < 900, deviceScaleFactor: 2, colorScheme: theme, serviceWorkers: 'block' });
  await stubLeads(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${w}x${h}: ${e.message}`));
  await p.goto(BASE + '/'); await toRooms(p);
  await p.goto(BASE + '/bedroom?bed=beige-upholstered&wall=sage~matt');
  await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1200);
  await p.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  const tag = `${w}x${h}-${theme}`;
  await p.screenshot({ path: `${OUT}${tag}-1-room.png` });
  const r = await p.evaluate(() => { const img = document.querySelector('[data-testid=composite]'); const f = img?.getBoundingClientRect(); return f && { fw: f.width, fh: f.height, nw: img.naturalWidth || img.width, nh: img.naturalHeight || img.height, sw: document.documentElement.scrollWidth, ww: innerWidth }; });
  if (r && Math.abs(r.fw / r.fh - r.nw / r.nh) > 0.02) problems.push(`${tag}: photo stretched ${JSON.stringify(r)}`);
  if (r && r.sw > r.ww + 1) problems.push(`${tag}: page scrolls sideways`);
  await p.locator('.catbar .cat').first().click();
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}${tag}-2-panel.png` });
  await ctx.close();
}
await browser.close();
console.log(problems.length ? 'PROBLEMS\n' + problems.join('\n') : 'shots ok');

// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP ui-shots: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }