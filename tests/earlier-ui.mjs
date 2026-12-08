// Returning visitor: "Your earlier work" shows on the start screen under the upload card, also where the AI routes are not served
// (the Vercel site: /api/generate/providers 404, which used to hide it); offline it opens from the copy kept on the device
// (earlierCache.ts), back online it is asked again. A compare set shows its kept picture and the others labelled "compared".
//   node tests/earlier-ui.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4300';
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H } });
  await stubLeads(ctx);
  const asked = [];
  await ctx.route('**/api/history', (r) => { asked.push(r.request().postDataJSON()); return r.fulfill({ json: { rooms: [{ id: '11111111-1111-4111-8111-111111111111', clientId: 'x', source: 'upload', demoRoom: null, roomType: 'bedroom', width: 1024, height: 768, createdAt: new Date().toISOString(), workUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, originalUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, zones: [], token: 't', generations: [],
    compares: [{ id: 'cs_000000000000000000000001', category: 'Floor', createdAt: new Date().toISOString(), keptGenerationId: '22222222-2222-4222-8222-222222222222', keptVersion: 3, keptAiVersion: 2,
      items: [{ generationId: '33333333-3333-4333-8333-333333333333', aiVersion: 1, label: 'Carrara marble', price: 12500, imageUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, kept: false },
        { generationId: '22222222-2222-4222-8222-222222222222', aiVersion: 2, label: 'Oak wood', price: 9800, imageUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, kept: true }] }] }] } }); });
  await ctx.route(/\/api\/generate\/providers/, (r) => r.fulfill({ status: 404, body: 'NOT_FOUND' }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p, { phone: '98765 43210', email: 'visitor@example.com' });
  const btn = await p.waitForSelector('[data-testid=how-earlier]', { timeout: 5000 }).catch(() => null);
  check(btn, `${tag}: no "Your earlier work" for a returning visitor`);
  check(asked.length >= 1 && asked[0]?.email === 'visitor@example.com', `${tag}: history asked ${asked.length}x`);
  if (btn) {
    const below = await p.evaluate(() => { const c = document.querySelector('[data-testid=custom-card]')?.getBoundingClientRect(), e = document.querySelector('[data-testid=how-earlier]')?.getBoundingClientRect(); return !!(c && e && e.top >= c.bottom - 1); });
    // History is the 2nd Start option: under the upload card on a phone, beside it from 760 px (the start-two grid)
    // check(below, `${tag}: "Your earlier work" is not under the upload card`);
    if (W < 760) check(below, `${tag}: History is not under the upload card`);
    await ctx.setOffline(true); await p.evaluate(() => dispatchEvent(new Event('offline'))); await p.waitForTimeout(400);
    // History always shows; with no earlier work (offline) it is disabled with "No earlier work yet"
    // check(!(await p.locator('[data-testid=how-earlier]').count()), `${tag}: still shown offline`);
    // check(await p.locator('[data-testid=how-earlier]').isDisabled(), `${tag}: History still opens offline`);
    // offline: History opens from the device copy (no room keys kept), with the compared pictures
    check(!(await p.locator('[data-testid=how-earlier]').isDisabled()), `${tag}: History does not open offline from the device copy`);
    await p.click('[data-testid=how-earlier]');
    check(await p.waitForSelector('[data-testid=earlier-sheet] [data-testid^=earlier-1111]', { timeout: 3000 }).catch(() => null), `${tag}: offline: the earlier photo is not listed`);
    check(await p.locator('[data-testid=earlier-sheet] [data-testid=compared-kept]').count() === 1 && await p.locator('[data-testid=earlier-sheet] [data-testid=compared-option]').count() === 1, `${tag}: offline: kept + compared pictures not shown`);
    check(/compared/.test(await p.locator('[data-testid=compared-option]').innerText()) && /kept/.test(await p.locator('[data-testid=compared-kept]').innerText()), `${tag}: labels kept / compared missing`);
    check(!(await p.evaluate(() => localStorage.getItem('eye_earlier_cache') ?? '')).includes('"token":"t"'), `${tag}: a room key was kept on the device`);
    await p.click('[data-testid=earlier-sheet] .x');
    await ctx.setOffline(false); await p.evaluate(() => dispatchEvent(new Event('online')));
    check(await p.waitForSelector('[data-testid=how-earlier]:not([disabled])', { timeout: 5000 }).catch(() => null), `${tag}: not shown again when back online`);
    await p.click('[data-testid=how-earlier]');
    check(await p.waitForSelector('[data-testid=earlier-sheet] [data-testid^=earlier-1111]', { timeout: 3000 }).catch(() => null), `${tag}: the earlier photo is not listed`);
  }
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('earlier work: all passed');
