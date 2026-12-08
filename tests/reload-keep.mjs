// A page reload keeps the visitor's work: demo room with 2 made versions -> reload -> V1 V2 V3 back, same room, History lists them;
// own photo with a change -> reload -> the photo room and its version are back. "New visitor" clears what was kept.
//   node tests/reload-keep.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, openRoom, saved, generate } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP reload-keep: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4300';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const stubAi = (ctx) => ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers')
  ? r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: false } }) : r.fulfill({ json: { generations: [] } }));
const vers = (p) => p.$$eval('.vers button:not([data-testid=history-open])', (e) => e.map((x) => x.textContent.replace(/\s+/g, '')).join(' ')).catch(() => '');
const pick = async (p, oid) => {
  await p.evaluate((id) => window.__agneya.store.getState().select(id), oid); await p.waitForSelector('[data-state=object] .grid .tile');
  await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await saved(p); await p.waitForTimeout(300);
};
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H } });
  await stubLeads(ctx); await stubAi(ctx);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  // demo room: 2 versions
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]'); await openRoom(p); await p.waitForTimeout(800);
  await pick(p, 'floor-1'); await generate(p);
  await pick(p, 'wall-1'); await generate(p);
  const before = await vers(p), room = await p.evaluate(() => window.__agneya.store.getState().roomId);
  await p.waitForTimeout(700);                                   // kept a moment after the last change
  await p.reload(); await p.waitForSelector('[data-testid=composite]', { timeout: 15000 }).catch(() => problems.push(`${tag}: the room did not come back after reload`));
  await p.waitForTimeout(800);
  const after = await vers(p);
  check(after === before && /V3/.test(after), `${tag}: versions after reload "${after}" (before "${before}")`);
  check(await p.evaluate(() => window.__agneya.store.getState().roomId) === room, `${tag}: a different room after reload`);
  await p.click('[data-testid=history-open]'); await p.waitForSelector('[data-testid=history]');
  const rows = await p.$$eval('[data-testid=history-list] > [data-testid^=history-]', (e) => e.length);
  check(rows >= 3, `${tag}: History lists ${rows} versions after reload`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  // own photo: a change + a version, reload -> back
  await p.evaluate(() => window.__agneya.store.getState().go('how')); await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
  await p.evaluate(() => { const s = window.__agneya.store.getState(); s.addDrawn({ id: 'area-1', label: 'All Wall', cat: 'wall', whole: true }); });
  await p.waitForSelector('[data-state=object] .grid .tile'); await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await saved(p);
  await generate(p); const ownBefore = await vers(p); await p.waitForTimeout(700);
  await p.reload(); await p.waitForSelector('[data-testid=composite]', { timeout: 15000 }).catch(() => problems.push(`${tag}: own photo did not come back after reload`));
  await p.waitForTimeout(800);
  check(await p.evaluate(() => window.__agneya.store.getState().roomId) === 'custom', `${tag}: own photo room not restored`);
  check(await vers(p) === ownBefore, `${tag}: own photo versions after reload "${await vers(p)}" (before "${ownBefore}")`);
  // New visitor clears what was kept
  await p.evaluate(() => window.__agneya.store.getState().newVisitor()); await p.waitForTimeout(300);
  check(!(await p.evaluate(() => localStorage.getItem('eye_session'))), `${tag}: kept work not cleared by New visitor`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('reload keeps the work: all passed');
