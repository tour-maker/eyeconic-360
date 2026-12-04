// ARCHIVED: written for the old UI (before the prototype port); kept for reference, not run.
// Speed check on the production build (npx vite preview --port 4173). Two devices:
//   phone   = 390x844, CPU slowed 4x, regular 4G (9 Mbps, 85 ms): a mid-range phone at the expo
//   desktop = 1440x900, no slowdown
// Measures first screen, room open, tap-to-change, panel open, admin open, admin expand, and frame rates while
// scrolling, panning and opening sheets. The admin API is answered from the local dataset (read-only).
//   node tests/perf.mjs [baseUrl] [--json out.json]
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { stubLeads, toRooms } from '../flow-util.mjs';
const BASE = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:4173';
const OUTJSON = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const ROOT = new URL('../../', import.meta.url).pathname;
const DATASET = readFileSync(ROOT + 'web/public/studio/catalogue/dataset.json', 'utf8');
const browser = await chromium.launch();
const out = {};

const fpsOf = (p, ms) => p.evaluate((ms) => new Promise((res) => {
  const t = []; const s = performance.now();
  const f = (n) => { t.push(n); if (n - s < ms) requestAnimationFrame(f); else { const d = t.slice(1).map((x, i) => x - t[i]); res({ fps: Math.round((1000 * d.length) / (t.at(-1) - t[0])), worst: Math.round(Math.max(...d)) }); } };
  requestAnimationFrame(f);
}), ms);
/** run action while counting frames */
async function fps(p, ms, action) { const m = fpsOf(p, ms); await p.waitForTimeout(30); await action(); return m; }

async function device(name, opts, slow) {
  const r = {};
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
  await stubLeads(ctx);
  await ctx.route('**/api/admin/**', (rt) => {
    const a = new URL(rt.request().url()).pathname.split('/').pop();
    if (a === 'dataset') return rt.fulfill({ status: 200, contentType: 'application/json', body: DATASET });
    if (a === 'session' || a === 'login') return rt.fulfill({ status: 200, json: { ok: true, storage: 'readonly' } });
    if (a === 'leads') return rt.fulfill({ status: 200, json: { store: 'none', leads: [] } });
    return rt.fulfill({ status: 200, json: { ok: true } });
  });
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (slow) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 85, downloadThroughput: (9e6) / 8, uploadThroughput: 750e3 / 8 });
  }
  // 1. first screen (cold)
  let t = Date.now();
  await p.goto(BASE + '/');
  await p.waitForSelector('[data-testid=details-form] input');
  r.firstScreen = Date.now() - t;
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  await toRooms(p);
  // 2. room open: tap a room card until the photo is drawn (first visit to this room)
  t = Date.now();
  await p.click('[data-testid=welcome-room-bedroom-01]');
  await p.waitForSelector('[data-testid=composite]');
  await p.waitForFunction(() => window.__agneya?.lastRenderMs != null);
  r.roomOpen = Date.now() - t;
  await p.waitForTimeout(800);
  // 3. panel open: open the editor until the panel has finished sliding in
  const pin = 'bed-1';
  t = Date.now();
  const openFps = fps(p, 700, () => p.evaluate((id) => window.__agneya.store.getState().select(id), pin));
  await p.waitForSelector('[data-testid=panel][data-open=true]');
  await p.waitForFunction(() => { const e = document.querySelector('[data-testid=panel]'); return e && e.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'); });
  r.panelOpen = Date.now() - t;
  r.fpsPanelOpen = await openFps;
  // 4. tap-to-change: tap a different option until the photo is redrawn
  const taps = [];
  for (let i = 0; i < 3; i++) {
    const list = await p.$$eval('[data-testid=panel] [data-testid^=option-][aria-pressed=false]', (els) => els.filter((e) => e.offsetParent).map((e) => e.dataset.testid));
    const id = list[0];
    await p.evaluate(() => { window.__agneya.lastRenderMs = null; });
    const s = await p.evaluate(() => performance.now());
    await p.click(`[data-testid=${id}]`);
    await p.waitForFunction(() => window.__agneya.lastRenderMs != null, null, { timeout: 15000 });
    taps.push(Math.round((await p.evaluate(() => performance.now())) - s));
    await p.waitForTimeout(400);
  }
  r.tapToChange = Math.round(taps.reduce((a, b) => a + b, 0) / taps.length);
  r.tapToChangeEach = taps;
  // scroll the panel
  r.fpsPanelScroll = await fps(p, 900, async () => { for (let i = 0; i < 6; i++) { await p.mouse.wheel(0, 120); await p.waitForTimeout(60); } }).catch(() => null);
  await p.click('[data-testid=panel-done]'); await p.waitForTimeout(700);
  // pan the photo (zoomed in so it can move)
  const fr = await p.locator('.frame').boundingBox();
  await p.evaluate(() => { const s = window.__agneya.store.getState(); s.setZoom?.(2); });
  await p.mouse.move(fr.x + fr.width / 2, fr.y + fr.height / 2);
  r.fpsPan = await fps(p, 900, async () => { await p.mouse.down(); for (let i = 1; i <= 12; i++) { await p.mouse.move(fr.x + fr.width / 2 - i * 12, fr.y + fr.height / 2 - i * 4); await p.waitForTimeout(40); } await p.mouse.up(); });
  // open the Your design sheet
  if (await p.locator('[data-testid=design-strip]').isVisible().catch(() => false)) {
    t = Date.now();
    const m = fps(p, 700, () => p.click('[data-testid=design-strip]'));
    await p.waitForSelector('[data-testid=design-sheet]');
    r.sheetOpen = Date.now() - t;
    r.fpsSheet = await m;
    await p.keyboard.press('Escape');
  }
  // 5. admin open (login form already passed by the stubbed session) and expand
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  t = Date.now();
  await p.goto(BASE + '/admin');
  await p.waitForSelector('[data-testid=node-variant], [data-testid=node-toggle], .react-flow__node', { timeout: 30000 });
  r.adminOpen = Date.now() - t;
  r.adminNodes = await p.locator('.react-flow__node').count();
  await p.waitForTimeout(800);
  // a collapsed category box that is on screen
  const at = await p.evaluate(() => {
    const c = document.querySelector('.react-flow').getBoundingClientRect();
    for (const e of document.querySelectorAll('[data-testid=node-toggle][aria-expanded=false]')) {
      const r = e.getBoundingClientRect();
      if (r.left > c.left + 10 && r.right < c.right - 10 && r.top > c.top + 80 && r.bottom < c.bottom - 10) return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }
    return null;
  });
  const tog = { click: () => p.mouse.click(at.x, at.y) };
  if (at) {
    const n0 = await p.locator('.react-flow__node').count();
    const s = await p.evaluate(() => performance.now());
    await tog.click();
    await p.waitForFunction((n0) => document.querySelectorAll('.react-flow__node').length !== n0, n0, { timeout: 10000 }).catch(() => {});
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    r.adminExpand = Math.round((await p.evaluate(() => performance.now())) - s);
    r.adminNodesAfter = await p.locator('.react-flow__node').count();
  }
  const pane = await p.locator('.react-flow__pane').boundingBox().catch(() => null);
  if (pane) {
    await p.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
    r.fpsAdminPan = await fps(p, 900, async () => { await p.mouse.down(); for (let i = 1; i <= 12; i++) { await p.mouse.move(pane.x + pane.width / 2 - i * 20, pane.y + pane.height / 2 - i * 6); await p.waitForTimeout(40); } await p.mouse.up(); });
  }
  await ctx.close();
  return r;
}

out.phone = await device('phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }, true);
out.desktop = await device('desktop', { viewport: { width: 1440, height: 900 } }, false);
await browser.close();
console.log(JSON.stringify(out, null, 1));
if (OUTJSON) writeFileSync(OUTJSON, JSON.stringify(out, null, 1));
