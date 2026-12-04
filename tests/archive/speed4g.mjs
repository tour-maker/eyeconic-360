// ARCHIVED: written for the old UI (before the prototype port); kept for reference, not run.
// Time from navigation until the first room is drawn and tappable, on throttled 4G (Lighthouse "slow 4G": 1.6 Mbps, 150 ms RTT).
import { chromium } from '../../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const browser = await chromium.launch();
for (const [name, down, rtt] of [['slow 4G', 1.6, 150], ['regular 4G', 9, 85]]) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: (down * 1e6) / 8, uploadThroughput: 750e3 / 8 });
  let bytes = 0;
  page.on('response', async (r) => { try { bytes += (await r.body()).length; } catch {} });
  let t0 = Date.now();
  await page.goto(BASE + '/');
  await page.waitForFunction(() => document.querySelector('[data-testid=details-form]'));
  console.log(`${name}: welcome screen ready in ${((Date.now() - t0) / 1000).toFixed(2)} s, ${(bytes / 1024).toFixed(0)} KB`);
  // a design link opens straight into its room (cold cache, new page)
  const room = await ctx.newPage();
  const cdp2 = await ctx.newCDPSession(room);
  await cdp2.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp2.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: (down * 1e6) / 8, uploadThroughput: 750e3 / 8 });
  bytes = 0;
  room.on('response', async (r) => { try { bytes += (await r.body()).length; } catch {} });
  t0 = Date.now();
  await room.goto(BASE + '/living');
  await room.waitForFunction(() => window.__agneya?.audit && document.querySelector('[data-testid=composite]'));
  const ms = Date.now() - t0;
  console.log(`${name}: first room ready in ${(ms / 1000).toFixed(2)} s, ${(bytes / 1024).toFixed(0)} KB loaded so far`);
  await ctx.close();
}
await browser.close();
