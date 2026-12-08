// Start screen with exactly 2 options: "Upload your photo" (custom-card) and "Showroom demo" (showroom-demo-card).
// The showroom demo lists the 8 showroom categories in order, each with its sample products (image, name, details, ₹ price,
// "Sample" badge) and one "Sample photo"; "Try it on this photo" opens that photo through the upload flow (no demo room) and
// the category's editor, where a sample product can be picked. No theme / demo-room UI. AI answered here (no real call).
//   node tests/showroom-demo-start.mjs [baseUrl | port]      sizes 390x844 and 1440x900
//   SHOTS=<dir> saves screenshots (start, showroom demo, editor after Try)
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4301';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORDER = ['veneer', 'wall', 'floor', 'door', 'lighting', 'bed', 'chairs', 'bathroom'];
const TRY = process.env.TRY_CAT ?? 'floor';
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();

const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900, shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}-${W < 900 ? 'phone' : 'desktop'}.png`, fullPage: false });
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  const demoCalls = [];
  await ctx.route(/\/api\/rooms\/demo/, (r) => { demoCalls.push(r.request().url()); return r.fulfill({ status: 404, json: {} }); });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers')
    ? r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } })
    : r.fulfill({ json: { generations: [] } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));

  // Start: exactly the 2 cards (plus "Your earlier work" only for a returning visitor)
  await p.waitForSelector('[data-testid=showroom-demo-card]');
  const cards = await p.$$eval('[data-screen=how] .choice', (e) => e.map((x) => x.dataset.testid));
  check(JSON.stringify(cards.filter((c) => c !== 'how-earlier')) === JSON.stringify(['custom-card', 'showroom-demo-card']), `${tag}: start cards ${cards.join(', ')}`);
  check(!(await p.locator('[data-testid^=theme-], [data-testid=how-theme], [data-testid=look-picker], [data-testid=how-demo], [data-testid^=welcome-room-]').count()), `${tag}: theme / demo room UI on Start`);
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(!overflow, `${tag}: Start scrolls sideways`);
  await p.waitForTimeout(700); await shot('1-start');

  // Showroom demo
  await p.click('[data-testid=showroom-demo-card]');
  await p.waitForSelector('[data-testid=showroom-demo]');
  const secs = await p.$$eval('[data-testid^=demo-cat-]', (e) => e.map((x) => x.dataset.testid.slice(9)));
  check(JSON.stringify(secs) === JSON.stringify(ORDER), `${tag}: demo categories ${secs.join(', ')}`);
  for (const id of ORDER) {
    const sec = p.locator(`[data-testid=demo-cat-${id}]`);
    const cat = ds.categories.find((c) => c.id === id);
    const n = cat.types.reduce((a, t) => a + t.variants.length, 0);
    check(await sec.locator(`[data-testid=demo-prod-${id}]`).count() === n, `${tag} ${id}: products shown != ${n}`);
    check(await sec.locator('[data-testid=demo-price]').count() === n, `${tag} ${id}: prices missing`);
    check(await sec.locator('[data-testid=demo-sample]').count() === n, `${tag} ${id}: Sample badges missing`);
    const text = (await sec.textContent()) ?? '';
    check(/₹[\d,]+/.test(text), `${tag} ${id}: no ₹ price`);
    check(text.includes(cat.types[0].variants[0].name) && text.includes(cat.types[0].variants[0].fields.material), `${tag} ${id}: product name/details missing`);
    check(await sec.locator('.demo-photo img').count() === 1 && /Sample photo/.test(text), `${tag} ${id}: no single "Sample photo"`);
    const ok = await sec.locator('.demo-photo img, .demo-prod img').evaluateAll((im) => Promise.all(im.map((i) => { i.loading = 'eager'; return i.decode().then(() => i.naturalWidth > 0, () => false); })));
    check(ok.every(Boolean), `${tag} ${id}: an image did not load`);
    check(await sec.locator(`[data-testid=try-${id}]`).count() === 1, `${tag} ${id}: no Try it button`);
  }
  check(!(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `${tag}: Showroom demo scrolls sideways`);
  await p.waitForTimeout(300); await shot('2-showroom-demo');

  // Try it -> the upload flow's room (named "Sample · …") with the category's editor -> pick a sample product
  await p.click(`[data-testid=try-${TRY}]`);
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
  const ed = await p.waitForSelector('.editor:not(.out)[data-state=object]', { timeout: 8000 }).catch(() => null);
  check(ed, `${tag}: Try it opened no editor`);
  const cat = ds.categories.find((c) => c.id === TRY);
  if (ed) {
    const head = (await ed.textContent()) ?? '';
    check(head.includes(cat.name), `${tag}: the editor is not ${cat.name}'s ("${head.slice(0, 60)}")`);
    const typeTile = p.locator(`.editor:not(.out)[data-state=object] [data-testid=type-${cat.types[0].id}]`);
    if (await typeTile.count()) { await typeTile.click(); await p.waitForTimeout(500); }
    const v = cat.types[0].variants[0];
    const vt = p.locator(`.editor:not(.out)[data-state=object] [data-testid=variant-${v.id}]`);
    check(await vt.count(), `${tag}: sample product ${v.name} not offered in the editor`);
    await shot('3-editor-after-try');
    if (await vt.count()) { await vt.click(); await p.waitForTimeout(500); check(((await p.textContent('body')) ?? '').includes(v.name), `${tag}: picked product not shown`); }
  }
  const body = (await p.textContent('body')) ?? '';
  check(body.includes('Sample · '), `${tag}: the room is not named "Sample · …"`);
  check(!demoCalls.length, `${tag}: the old demo room was used (${demoCalls.join(', ')})`);
  // finish the remaining steps (as own-photo-ai) -> Generate preview is offered
  for (let i = 0; i < 4 && await p.locator('.editor:not(.out)[data-state=object]').count(); i++) { await p.locator('.editor:not(.out)[data-state=object] .grid .tile:not(.on)').first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(600); }
  await p.waitForTimeout(400);
  check(await p.locator('[data-testid=generate]').count(), `${tag}: no Generate preview button`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('\nProblems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('\nshowroom demo start: all passed');
