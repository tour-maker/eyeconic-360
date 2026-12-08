// 360Eye logo on details, start, loading, Finish (above the QR), the saved image band, and the admin; light + dark.
//   node tests/logo.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP logo: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173', OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const scheme of ['light', 'dark']) for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${scheme}-${w}`, ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, colorScheme: scheme, acceptDownloads: true });
  await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  // slow the room photo so the loading screen shows
  await p.route('**/rooms/living-01/photo.webp', async (r) => { await new Promise((x) => setTimeout(x, 1500)); r.continue(); });
  const logo = async (where, sel) => { const bb = await p.locator(`${sel} .logo`).first().boundingBox(); const fill = await p.$eval(`${sel} .logo path`, (e) => getComputedStyle(e).fill).catch(() => null);
    check(bb && bb.height > 20, `${n}: no logo on ${where}`); return fill; };
  await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=details-form]'); await s(400);
  const f1 = await logo('details', '[data-testid=details-form]');
  check(f1 !== 'rgb(232, 73, 51)', `${n}: details logo should be one colour (dark only) ${f1}`);
  const lb = await p.locator('[data-testid=details-form] .logo').boundingBox(); check(Math.abs(lb.x + lb.width / 2 - (w < 760 ? w / 2 : w / 2)) < 3, `${n}: details logo not centred`);
  await p.screenshot({ path: `${OUT}logo-${n}-1-details.png` });
  await details(p); await s(300); await logo('start', '[data-screen=how]');
  await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=loading] .logo', { timeout: 5000 }).then(() => true, () => problems.push(`${n}: no logo on loading`));
  await p.waitForSelector('[data-testid=composite]'); await s(1200);
  check((await p.locator('.top .title img').count()) === 1 && !(await p.locator('.top .logo').count()), `${n}: room header changed`);
  await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome]'); await s(600);
  await logo('finish', '[data-testid=takehome]');
  const lq = await p.locator('[data-testid=takehome] .logo').boundingBox(), qr = await p.locator('[data-testid=takehome] .qr').boundingBox(); check(lq.y + lq.height <= qr.y + 1, `${n}: logo not above the QR`);
  await p.screenshot({ path: `${OUT}logo-${n}-2-finish.png` });
  if (w === 390 && scheme === 'light') {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=save-image]')]);
    const path = OUT + 'logo-saved-image.jpg'; await dl.saveAs(path);
    const dims = await p.evaluate(async (u) => { const r = await fetch(u); const bm = await createImageBitmap(await r.blob()); return [bm.width, bm.height]; }, 'data:image/jpeg;base64,' + (await import('fs')).readFileSync(path).toString('base64'));
    check(dims[0] === 1600 && dims[1] === 1200 + Math.round(1200 * 0.09), `saved image ${dims}`);
  }
  await ctx.close();
}
{ // admin login + top bar: one colour on the dark admin
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
  await p.goto(BASE + '/admin?view=canvas'); await p.waitForTimeout(1200);
  const n = await p.locator('.logo').count(); check(n >= 1, 'admin: no logo');
  const fill = await p.$eval('.logo path', (e) => getComputedStyle(e).fill).catch(() => null); check(fill === 'rgb(243, 239, 232)', `admin logo colour ${fill}`);
  await p.screenshot({ path: `${OUT}logo-admin.png` }); await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('logo ok');
