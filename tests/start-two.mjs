// Start shows exactly 2 options: "Upload your photo" (custom-card) and "History" (how-earlier; disabled "No earlier work yet"
// for a new visitor, enabled for a returning one). Nothing cut off (no sideways scroll, both cards fully in view) at
// 390x844, 768x1024, 1024x768, 1440x900. Then upload -> name the room (chip highlighted) -> the room opens, no budget step
// (DISABLED: Budget step), budget High = every option. No AI call.
//   node tests/start-two.mjs [port|baseUrl]      SHOTS=<dir> saves start-WxH.png and naming-WxH.png
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4301';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const RED = 'rgb(232, 73, 51)';
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const earlierRoom = { id: '11111111-1111-4111-8111-111111111111', clientId: 'x', source: 'upload', demoRoom: null, roomType: 'bedroom', width: 1024, height: 768, createdAt: new Date().toISOString(), workUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, originalUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, zones: [], token: 't', generations: [] };

const b = await chromium.launch();
for (const [W, H] of [[390, 844], [768, 1024], [1024, 768], [1440, 900]]) {
  for (const returning of [false, true]) {
    const tag = `${W}x${H}${returning ? ' returning' : ''}`, touch = W < 900;
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
    await stubLeads(ctx);
    if (returning) await ctx.route('**/api/history', (r) => r.fulfill({ json: { rooms: [earlierRoom] } }));
    await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers')
      ? r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } })
      : r.fulfill({ json: { generations: [] } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
    await p.goto(BASE + '/'); await details(p);
    await p.waitForSelector('[data-testid=how-earlier]');
    if (returning) await p.waitForSelector('[data-testid=how-earlier]:not([disabled])', { timeout: 5000 }).catch(() => null);
    await p.waitForTimeout(400);

    const cards = await p.$$eval('[data-screen=how] .choice', (e) => e.map((x) => x.dataset.testid));
    check(JSON.stringify(cards) === JSON.stringify(['custom-card', 'how-earlier']), `${tag}: start options ${cards.join(', ')}`);
    check(!(await p.locator('[data-testid=showroom-demo-card], [data-testid=how-demo]').count()), `${tag}: Showroom demo / demo card still on Start`);
    const hist = await p.$eval('[data-testid=how-earlier]', (e) => ({ text: e.textContent, disabled: e.disabled }));
    check(/History/.test(hist.text), `${tag}: History label "${hist.text}"`);
    if (returning) check(!hist.disabled && /1 room/.test(hist.text), `${tag}: History not enabled for a returning visitor (${JSON.stringify(hist)})`);
    else check(hist.disabled && /No earlier work yet/.test(hist.text), `${tag}: History empty state wrong (${JSON.stringify(hist)})`);
    check(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `${tag}: Start scrolls sideways`);
    for (const id of ['custom-card', 'how-earlier']) {
      const r = await p.$eval(`[data-testid=${id}]`, (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: innerWidth, h: innerHeight }; });
      check(r.l >= 0 && r.r <= r.w + 1 && r.t >= 0 && r.b <= r.h + 1, `${tag}: ${id} not fully in view ${JSON.stringify(r)}`);
    }
    if (SHOTS && !returning) await p.screenshot({ path: `${SHOTS}/start-${W}x${H}.png` });
    if (returning) {
      await p.click('[data-testid=how-earlier]');
      check(await p.waitForSelector('[data-testid=earlier-sheet]', { timeout: 3000 }).catch(() => null), `${tag}: History does not open`);
      await ctx.close(); continue;
    }

    // upload -> name -> room (no budget step)
    await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
    await p.waitForSelector('[data-testid=names-continue]');
    await p.click('[data-testid=name-0-bedroom]'); await p.waitForTimeout(250);
    check(!(await p.locator('[data-testid=name-rooms] [data-testid^=budget-]').count()), `${tag}: budget step still on the naming sheet`);
    const chip = await p.$eval('[data-testid=name-0-bedroom]', (e) => ({ bg: getComputedStyle(e).backgroundColor, tick: getComputedStyle(e, '::before').content, on: e.classList.contains('on') }));
    check(chip.on && chip.bg === RED && /✓/.test(chip.tick), `${tag}: room chip not highlighted (${JSON.stringify(chip)})`);
    const cont = await p.$eval('[data-testid=names-continue]', (e) => { const b = e.getBoundingClientRect(); return b.bottom <= innerHeight + 1 && b.top >= 0; });
    check(cont, `${tag}: Continue on the naming sheet is cut off`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/naming-${W}x${H}.png` });
    await p.click('[data-testid=names-continue]');
    check(await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }).catch(() => null), `${tag}: the room did not open`);
    check(!(await p.locator('[data-testid=budget-sheet]').count()), `${tag}: a budget sheet opened`);
    check(await p.evaluate(() => window.__agneya.store.getState().budget) === 'luxury', `${tag}: budget is not High (every option)`);
    await ctx.close();
  }
}
await b.close();
if (problems.length) { console.log('FAIL start-two:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('start-two: all passed (Start = Upload + History at 4 sizes, nothing cut off; upload -> name -> room, no budget step)');
