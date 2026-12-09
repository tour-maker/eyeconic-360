// Showroom catalogue product details (no AI, no data change on disk): a copy of dataset.json is served with one floor
// product given material / size / finish / brand / code / price and sample: true, and a category with every type
// archived. Checks: the variant tile shows the details, the ₹ price and a "Sample" badge; the chosen product's panel
// shows them too; the all-archived category is not offered to the visitor.
//   node tests/showroom-fields.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, demoRoomDisabled } from './flow-util.mjs';
// DISABLED: Demo Room: this test opens the /living demo room; tests/showroom-catalogue.mjs checks the same tiles, price,
// badge and details through an uploaded photo. DEMO_ROOMS=1 runs it.
if (!process.env.DEMO_ROOMS) demoRoomDisabled('showroom-fields');

const BASE = process.argv[2] ?? 'http://localhost:4173';
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

const d = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const floor = d.categories.find((c) => c.id === 'floor');
const t = floor.types[0], v = t.variants[0];
const IDS = ['material', 'size', 'finish', 'brand', 'code', 'price'];
t.fields = [...t.fields.filter((f) => !IDS.includes(f.id)), ...IDS.map((id) => ({ id, label: id, kind: id === 'price' ? 'price' : 'text', show: true }))];
v.fields = { material: 'Porcelain', size: '600 x 600 mm', finish: 'Matt', brand: 'Kajaria', code: 'KJ-6060', price: 12500 };
v.sample = true;
// a category with no active types: hidden from the visitor
const gone = d.categories.find((c) => c.id === 'artifacts');
gone.archived = [...(gone.archived ?? []), ...gone.types]; gone.types = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await stubLeads(ctx);
await ctx.route('**/studio/catalogue/dataset.json*', (r) => r.fulfill({ json: d }));
const p = await ctx.newPage();
await p.goto(BASE + '/living'); await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(900);
await p.evaluate(() => window.__agneya.store.getState().select('floor-1')); await p.waitForTimeout(600);
await p.$eval(`[data-testid=type-${t.id}]`, (e) => e.click()); await p.waitForTimeout(600);
const tile = p.locator(`[data-testid=variant-${v.id}]`);
const spec = await tile.locator('[data-testid=specs]').textContent();
check(/Porcelain/.test(spec) && /600 x 600 mm/.test(spec) && /Matt/.test(spec) && /Kajaria/.test(spec) && /KJ-6060/.test(spec), `tile details: ${spec}`);
// DISABLED: customer-prices  check((await tile.locator('[data-testid=price]').textContent()) === '₹12,500', 'tile price');
check(await tile.locator('[data-testid=price]').count() === 0 && !/₹/.test(await tile.textContent()), 'no price on the tile');
check(await tile.locator('[data-testid=sample-badge]').count() === 1, 'tile sample badge');
const other = t.variants[1] && p.locator(`[data-testid=variant-${t.variants[1].id}]`);
if (other) check(await other.locator('[data-testid=sample-badge]').count() === 0, 'no badge on a non-sample product');
await tile.click(); await p.waitForTimeout(600);
const facts = await p.locator('[data-testid=chosen-facts]').textContent().catch(() => '');
// DISABLED: customer-prices  check(/KJ-6060/.test(facts) && /₹12,500/.test(facts) && /Sample/.test(facts), `chosen panel: ${facts}`);
check(/KJ-6060/.test(facts) && !/₹/.test(facts) && /Sample/.test(facts), `chosen panel: ${facts}`);
await p.screenshot({ path: new URL('../test-output/showroom-fields.png', import.meta.url).pathname });
// the all-archived category: no category button for it
const html = await p.content();
check(!/data-testid="cat-artifacts"/.test(html), 'archived-only category hidden');
await browser.close();
if (problems.length) { console.log('FAIL showroom-fields\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`PASS showroom-fields: tile "${spec}", price, sample badge, chosen panel "${facts}"`);
