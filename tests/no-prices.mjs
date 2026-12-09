// No prices anywhere customer-facing (DISABLED: customer-prices). The served catalogue is given a price (₹47,321, a
// shown price field) on EVERY variant, so any price the customer screens still render would show up. Checks the visible
// text of: the editor tiles of every category (types, variants, the chosen product's facts), Your designs, compare
// (pick 3 -> results -> keep), the Finish sheet (its text, Copy link, the WhatsApp message), the shared view-only page (?s=1&n=…) and the start screen's earlier work (compares with prices). No AI call.
//   node tests/no-prices.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4412';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const PRICE = 47321;
const PRICE_RE = /₹|\bRs\.?\s?\d|\bINR\b|47,321|47321/;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
// DISABLED: budget-labels — the budget levels (Low / Mid / High budget) are not shown to customers either
const BUDGET_RE = /\b(Low|Mid|High) budget\b|Your budget/;
const noBudget = (text, where) => { const m = String(text ?? '').match(BUDGET_RE); check(!m, `${where}: budget label "${m?.[0]}"`); };
const noPrice = (text, where) => { noBudget(text, where); const m = String(text ?? '').match(PRICE_RE); check(!m, `${where}: price-like text "${m?.[0]}" in "${String(text).slice(Math.max(0, (m?.index ?? 0) - 40), (m?.index ?? 0) + 40)}"`); };

// the catalogue, with a shown price field and a price on every variant
const d = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
let priced = 0;
for (const c of d.categories ?? []) {
  for (const t of [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types ?? [])]) {
    t.fields = [...(t.fields ?? []).filter((f) => f.id !== 'price'), { id: 'price', label: 'Price', kind: 'price', show: true }];
    for (const v of t.variants ?? []) { v.fields = { ...(v.fields ?? {}), price: PRICE }; priced++; }
  }
}
check(priced > 0, 'no variants to price in the catalogue');
const PICS = ['living-01', 'kitchen-01', 'bedroom-01'].map((r) => `/studio/rooms/${r}/thumb.webp`);
/** /api/generate + /api/compare answered here (as tests/multi-compare.mjs): each compare run is a new done picture. */
async function fakeAi(ctx) {
  const gens = [];
  const gen = (n, status) => ({ id: `g${n}`, roomId: 'test-room', version: n, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}${PICS[(n - 1) % PICS.length]}?n=${n}` : null, pastedBack: false, error: null, progress: { done: status === 'done' ? 1 : 0, total: 1, current: '' }, notes: [] });
  let kept = null;
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (m === 'POST') return r.fulfill({ status: 409, json: { error: 'busy' } });
    const id = u.pathname.match(/\/g(\d+)$/);
    if (id) return r.fulfill({ json: { generation: gen(Number(id[1]), 'done') } });
    return r.fulfill({ json: { generations: kept ? [{ ...gen(kept, 'done'), id: 'k7', version: 7 }] : [] } });
  });
  await ctx.route(/\/api\/compare(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), body = r.request().postDataJSON() ?? {};
    if (u.searchParams.get('action') === 'run') { gens.push(1); return r.fulfill({ status: 202, json: { generation: gen(gens.length, 'running') } }); }
    if (u.searchParams.get('action') === 'keep') { kept = Number(String(body.generationId).slice(1)); return r.fulfill({ json: { ok: true, version: 7, generationId: 'k7' } }); }
    return r.fulfill({ json: { ok: true, id: 'cs_' + '0'.repeat(24) } });
  });
}

const b = await chromium.launch();
let link = '';
for (const [W, H] of [[1440, 900], [390, 844]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch, permissions: ['clipboard-read', 'clipboard-write'] });
  await stubLeads(ctx); await fakeAi(ctx);
  await ctx.route('**/studio/catalogue/dataset.json*', (r) => r.fulfill({ json: d }));
  await ctx.addInitScript(() => { window.open = (u) => { window.__opened = String(u); return null; }; });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  const body = (where) => p.innerText('body').then((t) => noPrice(t, `${tag} ${where}`));
  await p.goto(BASE + '/'); await details(p, { name: 'Riya Shah' });
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await body('start screen');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=name-0-other]'); await p.keyboard.type('Studio flat');
  await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
  await p.evaluate(() => window.__agneya.store.getState().setBudget('premium'));   // a budget is set: its label must not show
  check(await p.evaluate(() => window.__agneya.store.getState().budget) === 'premium', 'budget was not set');
  const ed = '.editor:not(.out)[data-state=object]';
  const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
  check(cats.length >= 4, `${tag}: only ${cats.length} categories`);
  // every category: its type tiles, then the variant tiles of up to 3 types, picking a product (the chosen facts show)
  let tilesSeen = 0, factsSeen = 0;
  for (const id of cats) {
    await p.click(`[data-testid=cat-${id}]`);
    if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
    if (!check(await p.waitForSelector('[data-state=object]', { timeout: 3000 }).catch(() => null), `${tag} ${id}: no editor`)) continue;
    await p.waitForTimeout(300);
    if (await p.locator(`${ed} [data-testid=step-brand].now`).count()) { await body(`${id} brands`); await p.locator(`${ed} [data-testid^=brand-]`).first().click(); await p.waitForTimeout(400); }
    await body(`${id} types`);
    const types = Math.min(3, await p.locator(`${ed} .grid .tile`).count());
    for (let t = 0; t < types; t++) {
      if (t) { if (!(await p.locator(`${ed} [data-testid=step-type]`).count())) break; await p.click(`${ed} [data-testid=step-type]`); await p.waitForTimeout(300); }
      const tile = p.locator(`${ed} .grid .tile`).nth(t);
      if (!(await tile.count())) break;
      await tile.click(); await p.waitForTimeout(500);
      const vt = p.locator(`${ed} .grid [data-testid^=variant-]`);
      const nv = await vt.count();
      tilesSeen += nv;
      check(await p.locator(`${ed} [data-testid=price], ${ed} .tile-price`).count() === 0, `${tag} ${id}: a price tag on a product tile`);
      await body(`${id} type ${t + 1} products`);
      if (nv) { await vt.first().click(); await p.waitForTimeout(400); }
      if (await p.locator(`${ed} [data-testid=chosen-facts]`).count()) factsSeen++;
      check(await p.locator('[data-testid=chosen-price]').count() === 0, `${tag} ${id}: the chosen product shows a price`);
      await body(`${id} type ${t + 1} chosen`);
    }
    await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(300);
  }
  check(tilesSeen > 0, `${tag}: no product tiles seen`);
  notes.push(`${tag}: ${cats.length} categories, ${tilesSeen} product tiles, ${factsSeen} chosen-facts panels`);
  await body('room screen with picks');

  // Your designs (the sheet)
  if (await p.locator('[data-testid=design-all]:visible').count()) {
    await p.click('[data-testid=design-all]'); await p.waitForSelector('[data-testid=design-sheet]');
    const sheet = await p.innerText('[data-testid=design-sheet]');
    check(/Studio flat|designs/i.test(sheet), `${tag}: Your designs sheet empty`);
    noPrice(sheet, `${tag} Your designs`);
    await p.locator('[data-testid=design-sheet] .x, [data-testid=design-sheet] [aria-label=Close]').first().click().catch(() => p.keyboard.press('Escape'));
    await p.waitForTimeout(300);
  } else notes.push(`${tag}: no "View all" button (Your designs strip checked in the room text)`);

  // compare: 3 options of one category -> results -> keep #2
  if (W === 1440) {
    const cmpCat = cats.find((c) => c === 'veneer') ?? cats[0];
    await p.click(`[data-testid=cat-${cmpCat}]`); await p.waitForSelector(`${ed} .grid .tile`);
    if (await p.locator(`${ed} [data-testid=step-brand].now`).count()) { await p.locator(`${ed} .grid [data-testid^=brand-]`).first().click(); await p.waitForTimeout(400); }
    let ok = false;
    const types = await p.locator(`${ed} .grid .tile`).count();
    for (let t = 0; t < types && !ok; t++) {
      if (await p.locator(`${ed} [data-testid=step-type]`).count()) { await p.click(`${ed} [data-testid=step-type]`); await p.waitForTimeout(300); }
      await p.locator(`${ed} .grid .tile`).nth(t).click(); await p.waitForTimeout(500);
      ok = await p.locator(`${ed} .grid [data-testid^=variant-]`).count() >= 3;
    }
    if (check(ok, `${tag}: ${cmpCat} has no type with 3 products`)) {
      await p.click(`${ed} [data-testid=compare-toggle]`);
      for (let i = 0; i < 3; i++) { await p.locator(`${ed} .grid [data-testid^=variant-]`).nth(i).click(); await p.waitForTimeout(150); }
      await body('compare picks');
      await p.click(`${ed} [data-testid=compare-done]`); await p.waitForTimeout(400);
      await p.click(`${ed} [data-testid=panel-close]`).catch(() => {}); await p.waitForTimeout(400);
      await body('compare ready (Generate)');
      await p.click('[data-testid=generate]');
      await p.waitForSelector('[data-testid=compare-results]', { timeout: 5000 });
      await p.waitForFunction(() => document.querySelectorAll('[data-testid=compare-results] [data-status=done]').length === 3, null, { timeout: 40000 }).catch(() => problems.push(`${tag}: compare pictures not done`));
      await p.waitForTimeout(400);
      check(await p.locator('[data-testid=compare-price]').count() === 0, `${tag}: compare results show a price tag`);
      const res = await p.innerText('[data-testid=compare-results]');
      check(/›/.test(res), `${tag}: compare labels missing`);
      noPrice(res, `${tag} compare results`);
      // DISABLED: compare-keep-one — was: await p.click('[data-testid=compare-keep-2]'); await p.waitForTimeout(1200);
      await p.waitForSelector('[data-testid=compare-results]', { state: 'detached', timeout: 8000 }).catch(() => problems.push(`${tag}: compare results did not close after saving`)); await p.waitForTimeout(500);
      await body('after compare saved all (versions)');
    }
  }

  // Finish sheet: its text, Copy link, WhatsApp
  await p.locator('[data-testid=finish-share]:visible, [data-testid=finish-share-bar]:visible, [data-testid=top-share]:visible').first().click();
  await p.waitForSelector('[data-testid=takehome]'); await p.waitForTimeout(400);
  noPrice(await p.innerText('[data-testid=takehome]'), `${tag} Finish sheet`);
  link = (await p.textContent('[data-testid=design-link]').catch(() => '') ?? '').trim() || link;
  noPrice(link, `${tag} design link`);
  if (await p.locator('[data-testid=copy-link]').count()) { await p.click('[data-testid=copy-link]'); await p.waitForTimeout(300); noPrice(await p.evaluate(() => navigator.clipboard.readText()).catch(() => ''), `${tag} copied link`); }
  if (await p.locator('[data-testid=share]').count()) {
    await p.click('[data-testid=share]'); await p.waitForTimeout(200);
    const wa = await p.evaluate(() => window.__opened ?? '');
    const text = wa ? new URL(wa).searchParams.get('text') ?? '' : '';
    check(text, `${tag}: no WhatsApp message`); noPrice(text, `${tag} WhatsApp text`);
  }
  // the saved design image's product bar: checked by its own owner (not here)
  await ctx.close();
}

// the shared view-only page, signed out (the link from the Finish sheet, else the shared-viewonly link)
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await ctx.route('**/studio/catalogue/dataset.json*', (r) => r.fulfill({ json: d }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`shared: ${e.message}`));
  for (const u of [link, BASE + '/living?wall=sage-paint&floor=oak-planks&sofa=emerald-velvet&s=1&n=Riya'].filter(Boolean)) {
    await p.goto(u);
    if (!check(await p.waitForSelector('[data-testid=shared-page]', { timeout: 20000 }).catch(() => null), `shared: no shared page for ${u}`)) continue;
    await p.waitForTimeout(1500);
    if (u !== link) check(await p.locator('[data-testid^=shared-item-]').count() > 0, `shared: no products listed (${u})`);
    noPrice(await p.innerText('body'), `shared page ${new URL(u).search.slice(0, 60)}`);
    await p.evaluate(() => { window.open = (x) => { window.__opened = String(x); return null; }; });
    if (await p.locator('[data-testid=shared-wa]').count()) { await p.click('[data-testid=shared-wa]'); const wa = await p.evaluate(() => window.__opened ?? ''); noPrice(wa ? new URL(wa).searchParams.get('text') : '', 'shared WhatsApp text'); }
  }
  await ctx.close();
}

// the start screen's earlier work: a compare set whose options carry prices (server data) shows none
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await stubLeads(ctx);
  const img = `${BASE}/studio/rooms/bedroom-01/thumb.webp`;
  await ctx.route('**/api/history', (r) => r.fulfill({ json: { rooms: [{ id: '11111111-1111-4111-8111-111111111111', clientId: 'x', source: 'upload', demoRoom: null, roomType: 'bedroom', width: 1024, height: 768, createdAt: new Date().toISOString(), workUrl: img, originalUrl: img, zones: [], token: 't', generations: [],
    compares: [{ id: 'cs_000000000000000000000001', category: 'Floor', createdAt: new Date().toISOString(), keptGenerationId: '22222222-2222-4222-8222-222222222222', keptVersion: 3, keptAiVersion: 2,
      items: [{ generationId: '33333333-3333-4333-8333-333333333333', aiVersion: 1, label: 'Carrara marble', price: PRICE, imageUrl: img, kept: false },
        { generationId: '22222222-2222-4222-8222-222222222222', aiVersion: 2, label: 'Oak wood', price: PRICE, imageUrl: img, kept: true }] }] }] } }));
  await ctx.route(/\/api\/generate\/providers/, (r) => r.fulfill({ status: 404, body: 'NOT_FOUND' }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`earlier: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  noPrice(await p.innerText('body'), 'start screen (staff/client home)');
  if (check(await p.waitForSelector('[data-testid=how-earlier]:not([disabled])', { timeout: 5000 }).catch(() => null), 'earlier: no History button')) {
    await p.click('[data-testid=how-earlier]');
    check(await p.waitForSelector('[data-testid=earlier-sheet] [data-testid=compared-option]', { timeout: 5000 }).catch(() => null), 'earlier: compared options not shown');
    noPrice(await p.innerText('[data-testid=earlier-sheet]'), 'earlier work (compared captions)');
  }
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('FAIL no-prices:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('no-prices: all passed (editor tiles of every category, chosen product, Your designs, compare picks + results, Finish sheet + Copy link + WhatsApp, shared page, earlier work)');
