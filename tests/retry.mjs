// Slow and stuck connections: requests that never answer are dropped and retried (up to 3 times) with a friendly message.
//   node tests/retry.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, toRooms } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP retry: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173'; const OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], notes = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [size, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined }]]) {
  for (const [file, stuck, how] of [['photo.webp', 1, 'hang'], ['photo.webp', 3, 'hang'], ['room.json', 2, 'hang'], ['masks/', 1, 'hang'], ['dataset.json', 1, 'hang'], ['photo.webp', 2, 'abort'], ['photo.webp', 2, '503'], ['photo.webp', 9, 'hang'], ['dataset.json', 9, 'hang']]) {
    const name = `${size} ${file} ${how} x${stuck}`;
    const ctx = await b.newContext({ ...opts, serviceWorkers: 'block', colorScheme: 'light' }); await stubLeads(ctx);
    await ctx.addInitScript(() => { window.__eyeStallMs = 1500; });
    const n = {}; let block = true;
    await ctx.route((u) => u.pathname.startsWith('/studio/') && u.pathname.includes(file), (r) => { const u = r.request().url(); n[u] = (n[u] ?? 0) + 1; if (block && n[u] <= stuck) { if (how === 'abort') return r.abort(); if (how === '503') return r.fulfill({ status: 503, body: '' }); return; } return r.continue(); });
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    p.goto(BASE + '/living?sofa=emerald-velvet', { waitUntil: 'commit' }).catch(() => {});
    if (stuck < 9) {
      const msg = p.waitForFunction(() => Number(document.querySelector('[data-testid=loading]')?.dataset.retry) > 0, null, { timeout: 15000 }).then(() => true, () => false);
      check(await msg, `${name}: no friendly message`);
      const text = await p.textContent('[data-testid=loading]').catch(() => ''); if (text) check(/Loading…/.test(text) && /of 3/.test(text), `${name}: text "${text}"`);
      if (file === 'photo.webp' && stuck === 3) await p.screenshot({ path: OUT + `retry-${size}-loading.png`, timeout: 8000 }).catch(() => {});
      await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); check(Math.max(0, ...Object.values(n)) > stuck, `${name}: block had no effect`); await p.waitForFunction(() => window.__agneya?.audit); await p.waitForTimeout(900);
      const a = await p.evaluate(() => window.__agneya.audit()); check(a.outsideChanged === 0 && a.insideChanged > 0, `${name}: ${JSON.stringify(a)}`);
      check(await p.locator('[data-testid=loading]').count() === 0, `${name}: message still there`);
    } else {
      await p.waitForSelector('[data-testid=load-failed]', { timeout: 40000 });
      const c = Math.max(...Object.values(n)); check(c >= 4 && c <= 5, `${name}: asked ${c} times (1 + 3 retries, plus the early preload)`);
      await p.waitForTimeout(700); await p.screenshot({ path: OUT + `retry-${size}-failed.png`, timeout: 8000 }).catch(() => notes.push(`${name}: no screenshot`));
      block = false; await p.click('[data-testid=try-again]'); await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
      check(await p.evaluate(() => window.__agneya.store.getState().choices['living-01']?.['sofa-1']?.product) === 'sofa-emerald-velvet', `${name}: design lost after Try again`);
      notes.push(`${name}: gave up after ${c} requests, Try again worked`);
    }
    await ctx.close();
  }
  // a slow but moving download is never cut off
  const ctx = await b.newContext({ ...opts, serviceWorkers: 'block' }); await stubLeads(ctx); await ctx.addInitScript(() => { window.__eyeStallMs = 3000; });
  const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p); await p.goto(BASE + '/'); await toRooms(p); await p.waitForTimeout(500);
  await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 600, downloadThroughput: 25e3, uploadThroughput: 10e3 });
  const t = Date.now(); let asked = 0; p.on('request', (r) => { if (/bedroom-01\/photo/.test(r.url())) asked++; });
  await p.click('[data-testid=welcome-room-bedroom-01]'); await p.click('[data-testid=open-room]'); check(await p.textContent('[data-testid=loading]').then((x) => /Loading…/.test(x)), `${size}: no Loading… on slow`);
  await p.waitForSelector('[data-testid=composite]', { timeout: 90000 }); check(asked === 1, `${size}: slow photo asked ${asked} times`); notes.push(`${size}: 200 kbit/s room opened in ${((Date.now() - t) / 1000).toFixed(0)} s, not cut off`); await ctx.close();
}
await b.close(); for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('\nAll retry checks passed');
