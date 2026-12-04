// ARCHIVED: written for the old UI (before the prototype port); kept for reference, not run.
// Frame rate while the glass sheet opens and the photo is dragged, with the CPU slowed 4x (a mid-range phone).
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { stubLeads, toRooms } from '../flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, serviceWorkers: 'block' });
await stubLeads(ctx); const p = await ctx.newPage();
await p.goto(BASE + '/'); await toRooms(p); await p.click('[data-testid=welcome-room-living-01]'); await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1500);
const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const measure = (ms) => p.evaluate((ms) => new Promise((res) => { const t = []; const s = performance.now(); const f = (n) => { t.push(n); if (n - s < ms) requestAnimationFrame(f); else { const d = t.slice(1).map((x, i) => x - t[i]); res({ fps: Math.round(1000 * d.length / (t.at(-1) - t[0])), worst: Math.round(Math.max(...d)), long: d.filter((x) => x > 34).length }); } }; requestAnimationFrame(f); }), ms);
const m1 = measure(900); await p.evaluate(() => window.__agneya.store.getState().select('sofa-1')); const open = await m1;
const m2 = measure(900); await p.click('[data-testid=sheet-handle]'); const snap = await m2;
const m3 = measure(900); await p.click('[data-testid=panel-done]'); const close = await m3;
console.log(JSON.stringify({ open, snap, close }));
await b.close();
