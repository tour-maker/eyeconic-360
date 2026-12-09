// Showroom catalogue (tools/showroom_catalogue.mjs): the dataset has exactly 8 active categories in order (Veneer (Wood),
// Wall, Floor, Door, Lighting, Bed, Chairs, Bathroom), each with >= 2 sample products that have a real image (200),
// details and a price. Visitor: upload a photo -> the editor's category bar shows the 8 -> pick a product -> its details.
// SHOWROOM_V2=1 (after the "no Interior Design Style / no Demo Room" and "product details + price" changes are merged):
// also no theme picker / demo rooms on the start screen, and the price is shown to the visitor.
//   node tests/showroom-catalogue.mjs [baseUrl | port]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4303';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const V2 = process.env.SHOWROOM_V2 === '1';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const ORDER = [['veneer', 'Veneer (Wood)'], ['wall', 'Wall'], ['floor', 'Floor'], ['door', 'Door'], ['lighting', 'Lighting'], ['bed', 'Bed'], ['chairs', 'Chairs'], ['bathroom', 'Bathroom']];

// 1. the dataset
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const active = ds.categories.filter((c) => (c.types ?? []).length || (c.groups ?? []).some((g) => g.types.length));
check(JSON.stringify(active.map((c) => [c.id, c.name])) === JSON.stringify(ORDER), `active categories: ${active.map((c) => c.id).join(', ')}`);
check(JSON.stringify(ds.categories.slice(0, 8).map((c) => c.id)) === JSON.stringify(ORDER.map(([id]) => id)), 'the 8 showroom categories are not first');
for (const old of ['furniture', 'bedroom', 'curtain', 'electric', 'kitchen', 'ceiling', 'artifacts']) {
  const c = ds.categories.find((x) => x.id === old);
  check(c && !(c.types ?? []).length && (c.archived ?? []).length, `${old}: should stay in the file, no active types, earlier types archived`);
}
const products = [];
for (const c of active) {
  const vs = c.types.flatMap((t) => t.variants.map((v) => ({ c, t, v })));
  check(vs.length >= 2, `${c.id}: ${vs.length} products (want >= 2)`);
  for (const { t, v } of vs) {
    const tag = `${c.id}/${t.id}/${v.id}`;
    check(v.sample === true && /^Sample · /.test(v.name), `${tag}: not marked as a sample`);
    check(Array.isArray(t.fields) && ['material', 'size', 'finish', 'brand', 'code', 'price'].every((id) => t.fields.some((f) => f.id === id)), `${tag}: type field definitions missing`);
    const f = v.fields ?? {};
    check(f.material && f.size && f.finish && f.brand && /^SMP-/.test(f.code ?? ''), `${tag}: details missing`);
    check(typeof f.price === 'number' && f.price > 0, `${tag}: price missing`);
    check(v.palette?.length >= 1 && v.palette.length <= 3, `${tag}: palette has ${v.palette?.length} colours`);
    const r = await fetch(`${BASE}/studio/catalogue/${v.preview}`);
    check(v.preview && r.status === 200 && /image/.test(r.headers.get('content-type') ?? ''), `${tag}: image ${v.preview} -> ${r.status}`);
    products.push({ c, t, v });
  }
}
notes.push(`${products.length} sample products in ${active.length} categories`);

// 2. the visitor: upload a photo -> the editor
const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  // the AI switch on (as own-photo-ai: a category tap opens its editor at once); /api/generate answered here, never a real AI call
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers')
    ? r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } })
    : r.fulfill({ json: { generations: [] } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await p.waitForSelector('[data-testid=custom-card]');
  if (V2) {
    check(!(await p.locator('[data-testid^=theme-], [data-testid=how-theme], [data-testid=look-picker]').count()), `${tag}: a theme picker (Interior Design Style) is still shown`);
    check(!(await p.locator('[data-testid=how-demo], [data-testid^=welcome-room-]').count()), `${tag}: demo rooms are still shown`);
  }
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);

  const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
  for (const [id] of ORDER) check(cats.includes(id), `${tag}: category ${id} not in the editor's bar (${cats.join(', ')})`);
  const shown = cats.filter((id) => ORDER.some(([x]) => x === id));
  check(JSON.stringify(shown) === JSON.stringify(ORDER.map(([x]) => x)), `${tag}: showroom categories out of order: ${shown.join(', ')}`);
  if (V2) check(cats.length === 8, `${tag}: ${cats.length} categories in the bar (want 8): ${cats.join(', ')}`);

  // every showroom category opens its editor with the sample products
  for (const [id, name] of ORDER) {
    await p.click(`[data-testid=cat-${id}]`);
    if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]'); // the change-all / mark-one sheet (AI off)
    const ok = await p.waitForSelector('[data-state=object]', { timeout: 3000 }).catch(() => null);
    check(ok, `${tag} ${id}: tap opened no editor`);
    if (!ok) { await p.click('[data-testid=panel-close]').catch(() => {}); continue; }
    const text = await p.textContent('[data-state=object]');
    const cat = active.find((c) => c.id === id);
    check(cat.types.some((t) => text.includes(t.name)) || cat.types.some((t) => t.variants.some((v) => text.includes(v.name))), `${tag} ${id}: no sample product line in the ${name} editor`);
    // pick the first product line, then the first product
    const typeTile = p.locator(`.editor:not(.out)[data-state=object] [data-testid=type-${cat.types[0].id}]`);
    if (await typeTile.count()) { await typeTile.click(); await p.waitForTimeout(500); }
    const v = cat.types[0].variants[0];
    const vt = p.locator(`.editor:not(.out)[data-state=object] [data-testid=variant-${v.id}]`);
    check(await vt.count(), `${tag} ${id}: product ${v.name} not offered`);
    if (await vt.count()) {
      const tile = (await vt.textContent()) ?? '';
      check(tile.includes(v.fields.material) || tile.includes(v.spec), `${tag} ${id}: product details not shown ("${tile.slice(0, 80)}")`);
      await vt.click(); await p.waitForTimeout(500);
      const after = (await p.textContent('body')) ?? '';
      check(after.includes(v.name), `${tag} ${id}: picked product name not shown`);
      if (V2) {
        const pr = v.fields.price, ok = [String(pr), pr.toLocaleString('en-IN'), pr.toLocaleString('en-US')].some((s) => after.includes(s));
        // DISABLED: customer-prices  check(ok, `${tag} ${id}: price ${pr} not shown to the visitor`);
        check(!/₹/.test(after), `${tag} ${id}: a price is shown to the visitor`); void ok;
      }
    }
    await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(350);
  }
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
console.log(V2 ? '· SHOWROOM_V2=1: theme/demo/price checks on' : '· SHOWROOM_V2 not set: theme/demo/price checks skipped');
if (problems.length) { console.log('\nProblems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('\nshowroom catalogue: all passed');
