// Uploaded photo, named by a room chip (DISABLED: Budget step — no budget on the naming sheet any more) -> the room type's showroom categories (dataset.roomKinds, edited in
// Admin > Room categories; "Other" = all 8), each opening with its products. The budget never hides a category. Also: the selected
// room chip and budget button are clearly highlighted (filled brand colour + tick). Phone and desktop. No AI call.
//   node tests/upload-categories.mjs [port|baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';

const arg = process.argv[2] ?? '4300';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const ORDER = ['veneer', 'wall', 'floor', 'door', 'lighting', 'bed', 'chairs', 'bathroom'];
const WANT = {
  'living-room': ['veneer', 'wall', 'floor', 'door', 'lighting', 'chairs'],
  bedroom: ['veneer', 'wall', 'floor', 'door', 'lighting', 'bed', 'chairs'],
  'master-bedroom': ['veneer', 'wall', 'floor', 'door', 'lighting', 'bed', 'chairs'],
  kitchen: ['veneer', 'wall', 'floor', 'door', 'lighting', 'chairs'],
  bathroom: ['wall', 'floor', 'door', 'lighting', 'bathroom'],
  office: ['veneer', 'wall', 'floor', 'door', 'lighting', 'chairs'],
  balcony: ['wall', 'floor', 'lighting', 'chairs'],
  other: ORDER,
};
// the admin edits the room categories (Admin > Room categories): the expected lists come from the served catalogue when
// it has them (e.g. Laminate added there), else the defaults above
{
  const ds = await fetch(BASE + '/studio/catalogue/dataset.json').then((r) => r.json()).catch(() => null);
  const kinds = new Map((ds?.roomKinds ?? []).map((k) => [k.id, k.categories]));
  const live = (ds?.categories ?? []).filter((c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types ?? [])].length).map((c) => c.id);
  const map = { 'living-room': 'living', bedroom: 'bedroom', 'master-bedroom': 'bedroom', kitchen: 'kitchen', bathroom: 'bathroom', office: 'office', balcony: 'balcony' };
  for (const [name, kid] of Object.entries(map)) if (kinds.get(kid)) WANT[name] = kinds.get(kid);
  if (live.length) WANT.other = live;
}
const RUNS = { 390: ['living-room', 'kitchen', 'other'], 1440: Object.keys(WANT) };
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const RED = 'rgb(232, 73, 51)';   // --red, the brand colour

const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  for (const name of RUNS[W]) {
    const tag = `${W}x${H} ${name}`, touch = W < 900;
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
    await stubLeads(ctx);
    await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers')
      ? r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } })
      : r.fulfill({ json: { generations: [] } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
    await p.goto(BASE + '/'); await details(p);
    await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
    await p.waitForSelector('[data-testid=custom-card]');
    await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
    await p.waitForSelector('[data-testid=names-continue]');
    await p.click(`[data-testid=name-0-${name}]`);
    if (name === 'other') await p.keyboard.type('Studio flat');
    // DISABLED: Budget step — the naming sheet no longer asks for a budget (restore with the step)
    // await p.click('[data-testid=budget-premium]');
    check(!(await p.locator('[data-testid^=budget-]').count()), `${tag}: the naming sheet still shows a budget`);
    await p.waitForTimeout(250);
    // highlight: filled brand colour + tick on the chosen chip and the chosen budget
    const chip = await p.$eval(`[data-testid=name-0-${name}]`, (e) => ({ bg: getComputedStyle(e).backgroundColor, tick: getComputedStyle(e, '::before').content, on: e.classList.contains('on') }));
    check(chip.on && chip.bg === RED && /✓/.test(chip.tick), `${tag}: room chip not highlighted (${JSON.stringify(chip)})`);
    // DISABLED: Budget step — budget highlight checks (restore with the step)
    // const bud = await p.$eval('[data-testid=budget-premium]', (e) => ({ bg: getComputedStyle(e).backgroundColor, tick: getComputedStyle(e, '::before').content }));
    // check(bud.bg === RED && /✓/.test(bud.tick), `${tag}: budget Mid not highlighted (${JSON.stringify(bud)})`);
    // const other = await p.$eval('[data-testid=budget-value]', (e) => getComputedStyle(e).backgroundColor);
    // check(other !== RED, `${tag}: an unselected budget looks selected`);
    await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
    check(await p.evaluate(() => window.__agneya?.store?.getState().budget) == null, `${tag}: a budget is set after naming (none = every option)`);

    const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    check(JSON.stringify(cats) === JSON.stringify(WANT[name]), `${tag}: categories ${cats.join(', ')} (want ${WANT[name].join(', ')})`);
    if (name === 'living-room') check(!cats.includes('bathroom'), `${tag}: Bathroom shows in the living room`);
    if (name === 'kitchen') check(!cats.includes('bed'), `${tag}: Bed shows in the kitchen`);
    for (const id of cats) {
      await p.click(`[data-testid=cat-${id}]`);
      if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
      const ok = await p.waitForSelector('[data-state=object]', { timeout: 3000 }).catch(() => null);
      if (!check(ok, `${tag} ${id}: no editor`)) continue;
      // Meet's Brand step (types with a brand): pick the first brand, then the products show
      if (await p.locator('.editor:not(.out)[data-state=object] [data-testid=step-brand].now').count()) { await p.locator('.editor:not(.out)[data-state=object] [data-testid^=brand-]').first().click(); await p.waitForTimeout(500); }
      const tiles = await p.locator('.editor:not(.out)[data-state=object] [data-testid^=type-], .editor:not(.out)[data-state=object] [data-testid^=variant-]').count();
      check(tiles > 0, `${tag} ${id}: the editor shows no products`);
      await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(300);
    }
    if (W === 390 && name === 'living-room') await p.screenshot({ path: '/private/tmp/claude-501/s/350086888454/scratchpad/upload-cats-phone.png' });
    await ctx.close();
  }
}
await b.close();
if (problems.length) { console.log('FAIL upload-categories:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('upload-categories: all passed (each room name shows its categories, Other all 8; every category opens with products; highlights clear; phone + desktop)');
