// Admin: Dataset LIST view (default; List | Canvas kept in localStorage) and the Leads mobile redesign.
// Dataset: search narrows rows, category filter, price sort toggles, inline name edit turns Save on (never saved here),
// page 2, Canvas and back; 390x844: stacked cards, no sideways scroll. Leads at 390x844 (list mocked): cards, Filters
// sheet, per-lead "⋯" menu, no sideways scroll.
// Run: ADMIN_PASSWORD=super-test-pass-1 PORT=4325 node dist-server/server.mjs (in web/), then node tests/admin-data.mjs http://127.0.0.1:4325
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4325';
const PW = process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const SHOTS = process.argv[3] ?? '/private/tmp/claude-501/s/350086888454/scratchpad/ui-admin-data/';
mkdirSync(SHOTS, { recursive: true });
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

const L = (n, o = {}) => ({ id: `s_20261207_ad${n}`, name: `Client ${n} with a rather long name`, phone: `98765400${String(n).padStart(2, '0')}`, email: `client.number.${n}@a-very-long-domain-example.com`, consent: true,
  createdAt: `2026-12-07T10:0${n}:00Z`, updatedAt: `2026-12-07T10:0${n}:00Z`, room: n % 2 ? 'Living room' : 'Bedroom', choices: [`Sofa ${n}`], ...o });
const LEADS = [
  L(1, { score: 'cold', staffName: 'Zara Staff', staffEmail: 'zara@example.com' }),
  L(2, { score: 'hot', staffName: 'Amit Staff', staffEmail: 'amit@example.com' }),
  L(3, { score: null }),
  L(4, { score: 'warm', staffName: 'Zara Staff', staffEmail: 'zara@example.com' }),
];

async function login(b, [w, h], storage) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, acceptDownloads: true });
  await ctx.route('**/api/admin/leads', (rt) => rt.request().method() === 'GET' ? rt.fulfill({ json: { store: 'database', leads: LEADS, deleted: [], restoreDays: 30 } }) : rt.continue());
  // never save the dataset from this test
  await ctx.route('**/api/admin/dataset', (rt) => rt.request().method() === 'GET' ? rt.continue() : rt.fulfill({ status: 500, json: { error: 'test: no saving' } }));
  if (storage) await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, storage);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${w}: ${e.message}`));
  await p.goto(BASE + '/admin');
  await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {});
  await p.fill('[data-testid=password]', PW);
  await p.click('[data-testid=login]');
  await p.waitForSelector('[data-testid=tab-dataset]');
  return { ctx, p };
}
const names = (p) => p.$$eval('[data-testid=pt-row] [data-testid=pt-name]', (e) => e.map((x) => x.value));
const prices = (p) => p.$$eval('[data-testid=pt-row] [data-testid=pt-price]', (e) => e.map((x) => x.value));
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth);
const cutOff = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).map((e) => e.className || e.tagName).slice(0, 5), sel);

const b = await chromium.launch();
// ---- desktop: list view ----
{
  const { ctx, p } = await login(b, [1440, 900]);
  await p.click('[data-testid=tab-dataset]');
  await p.waitForSelector('[data-testid=product-table]', { timeout: 8000 }).catch(() => check(false, 'Dataset did not open in List view'));
  check(!(await p.locator('[data-testid=dataset-canvas]').count()), 'canvas shown in list view');
  check((await p.getAttribute('[data-testid=mode-list]', 'aria-pressed')) === 'true', 'List not pressed');
  const total = (await p.$$('[data-testid=pt-row]')).length;
  check(total === 50, `first page should have 50 rows, has ${total}`);
  check((await p.textContent('[data-testid=pt-page]')).startsWith('Page 1 of '), 'pager text');
  // search
  const first = (await names(p))[3];
  await p.fill('[data-testid=pt-search]', first);
  await p.waitForFunction((n) => document.querySelectorAll('[data-testid=pt-row]').length < n, total);
  const found = await names(p);
  check(found.length >= 1 && found.length < total && found.every((n) => n.toLowerCase().includes(first.toLowerCase())), `search "${first}": ${found.length} rows`);
  await p.fill('[data-testid=pt-search]', '');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=pt-row]').length === 50);
  // category filter
  await p.selectOption('[data-testid=pt-category]', 'floor');
  await p.waitForTimeout(150);
  const cats = await p.$$eval('[data-testid=pt-row] [data-testid=pt-cat]', (e) => e.map((x) => x.textContent));
  check(cats.length > 0 && cats.length < 50 && new Set(cats).size === 1, `category filter: ${cats.length} rows, ${[...new Set(cats)]}`);
  // sort by price, both ways
  await p.click('[data-testid=pt-sort-price]');
  const up = (await prices(p)).filter(Boolean).map(Number);
  await p.click('[data-testid=pt-sort-price]');
  const down = (await prices(p)).filter(Boolean).map(Number);
  const asc = (l) => l.every((x, i) => !i || l[i - 1] <= x);
  check(up.length > 1 && asc(up), `price ascending: ${up}`);
  check(down.length > 1 && asc([...down].reverse()) && down[0] > down[down.length - 1], `price descending: ${down}`);
  check((await p.getAttribute('th:has([data-testid=pt-sort-price])', 'aria-sort')) === 'descending', 'aria-sort');
  // inline edit a name -> row shows it, Save on
  check(await p.isDisabled('[data-testid=save-dataset]'), 'Save enabled before any edit');
  const row = p.locator('[data-testid=pt-row]').first();
  const key = await row.getAttribute('data-key');
  await row.locator('[data-testid=pt-name]').fill('Renamed by test');
  await row.locator('[data-testid=pt-name]').press('Enter');
  await p.waitForTimeout(150);
  check((await p.locator(`[data-testid=pt-row][data-key="${key}"] [data-testid=pt-name]`).inputValue()) === 'Renamed by test', 'renamed row does not show the new name');
  check(await p.isEnabled('[data-testid=save-dataset]'), 'Save not enabled after an inline edit');
  check((await p.textContent('[data-testid=save-status]')).includes('Unsaved'), 'header save chip not dirty');
  // the edit is in the shared dataset: the variant side panel shows it
  await p.locator(`[data-testid=pt-row][data-key="${key}"] [data-testid=pt-open]`).click();
  await p.waitForSelector('[data-testid=drawer]');
  check((await p.inputValue('[data-testid=drawer] [data-testid=field-name]')) === 'Renamed by test', 'side panel does not show the inline edit');
  await p.click('.drawer-close');
  // show / hide
  await p.locator(`[data-testid=pt-row][data-key="${key}"] [data-testid=pt-shown]`).uncheck();
  check(await p.locator(`[data-testid=pt-row][data-key="${key}"].is-hidden`).count() === 1, 'hide did not mark the row hidden');
  await p.locator(`[data-testid=pt-row][data-key="${key}"] [data-testid=pt-shown]`).check();
  // pagination
  await p.selectOption('[data-testid=pt-category]', 'all');
  await p.click('[data-testid=pt-sort-price]'); // third click: dataset order
  const page1 = await names(p);
  await p.click('[data-testid=pt-next]');
  check((await p.textContent('[data-testid=pt-page]')).startsWith('Page 2 of '), 'page 2 not shown');
  const page2 = await names(p);
  check(page2.length > 0 && page2[0] !== page1[0], 'page 2 has the same rows');
  await p.screenshot({ path: SHOTS + 'dataset-list-1440x900.png' });
  // Canvas and back; the choice is remembered
  await p.click('[data-testid=mode-canvas]');
  await p.waitForSelector('[data-testid=dataset-canvas]');
  check(!(await p.locator('[data-testid=product-table]').count()), 'list still shown in canvas view');
  check(await p.evaluate(() => localStorage.getItem('admin.datasetView')) === 'canvas', 'canvas choice not stored');
  check(await p.isEnabled('[data-testid=save-dataset]'), 'Save lost its dirty state in Canvas');
  await p.click('[data-testid=mode-list]');
  await p.waitForSelector('[data-testid=product-table]');
  check(await p.evaluate(() => localStorage.getItem('admin.datasetView')) === 'list', 'list choice not stored');
  await ctx.close();
}
// ---- stored choice: Canvas opens as Canvas ----
{
  const { ctx, p } = await login(b, [1280, 800], { 'admin.datasetView': 'canvas' });
  await p.click('[data-testid=tab-dataset]');
  check(await p.waitForSelector('[data-testid=dataset-canvas]', { timeout: 8000 }).then(() => true, () => false), 'stored Canvas choice not used');
  await ctx.close();
}
// ---- phone: stacked cards; leads ----
{
  const { ctx, p } = await login(b, [390, 844]);
  await p.click('[data-testid=tab-dataset]');
  await p.waitForSelector('[data-testid=pt-row]');
  const disp = await p.$eval('[data-testid=pt-row]', (e) => getComputedStyle(e).display);
  check(disp === 'grid', `rows are not stacked cards at 390 (display ${disp})`);
  check(!(await p.isVisible('.pt-table thead')), 'table header visible at 390');
  check(await noOverflow(p), 'dataset list scrolls sideways at 390');
  const wide = await cutOff(p, '.ds-bar *, .pt-tools *, [data-testid=pt-row], [data-testid=pt-row] *, .pt-pager *');
  check(!wide.length, `dataset 390: cut off on the right: ${wide}`);
  const r0 = p.locator('[data-testid=pt-row]').first();
  await r0.locator('[data-testid=pt-name]').fill('Phone rename');
  await r0.locator('[data-testid=pt-name]').blur();
  check(await p.isEnabled('[data-testid=save-dataset]'), '390: Save not enabled after edit');
  await p.screenshot({ path: SHOTS + 'dataset-list-390x844.png' });
  await p.click('[data-testid=pt-next]');
  check((await p.textContent('[data-testid=pt-page]')).startsWith('Page 2'), '390: page 2');

  {
    p.on('dialog', (d) => d.accept()); // "leave without saving?"
    await p.click('[data-testid=tab-leads]');
    await p.waitForSelector('[data-testid=lead-row]');
    check((await p.$$('[data-testid=lead-cards] [data-testid=lead-row]')).length === 4, 'leads 390: 4 cards');
    const card = await p.textContent('[data-testid=lead-row]:has-text("Client 2")');
    check(card.includes('9876540002') && card.includes('Hot') && card.includes('Staff: Amit Staff') && /1 room/.test(card), `card content: ${card}`);
    check(await noOverflow(p), 'leads scroll sideways at 390');
    let wideL = await cutOff(p, '.admin-top *, .leads-bar *, .leads-filters *, [data-testid=lead-row], [data-testid=lead-row] *');
    check(!wideL.length, `leads 390: cut off on the right: ${wideL}`);
    // filters reachable: score chips visible, staff / sort in the Filters sheet
    check(await p.isVisible('[data-testid=score-filter-hot]'), 'score chips not visible');
    check(!(await p.isVisible('[data-testid=staff-filter]')), 'staff filter should sit in the Filters sheet');
    await p.click('[data-testid=leads-filters-toggle]');
    check(await p.isVisible('[data-testid=staff-filter]') && await p.isVisible('[data-testid=leads-sort]'), 'Filters sheet does not show staff / sort');
    await p.selectOption('[data-testid=staff-filter]', 'Zara Staff');
    check((await p.$$('[data-testid=lead-row]')).length === 2, 'staff filter in sheet');
    check((await p.textContent('[data-testid=leads-filters-toggle]')).includes('1'), 'Filters button does not count active filters');
    wideL = await cutOff(p, '.leads-filters *');
    check(!wideL.length, `leads 390 sheet cut off: ${wideL}`);
    await p.screenshot({ path: SHOTS + 'leads-filters-390x844.png' });
    await p.selectOption('[data-testid=staff-filter]', 'all');
    await p.click('[data-testid=leads-filters-done]');
    await p.click('[data-testid=score-filter-hot]');
    check((await p.$$('[data-testid=lead-row]')).length === 1, 'hot filter at 390');
    await p.click('[data-testid=score-filter-all]');
    // per-lead actions in the ⋯ menu
    await p.click('[data-testid=lead-row]:has-text("Client 2") [data-testid=lead-menu]');
    await p.waitForSelector('[data-testid=lead-menu-panel]');
    for (const id of ['lead-act-open', 'lead-act-call', 'lead-act-whatsapp', 'lead-act-email', 'lead-act-csv', 'lead-act-delete']) check(await p.isVisible(`[data-testid=${id}]`), `⋯ menu misses ${id}`);
    check((await p.getAttribute('[data-testid=lead-act-whatsapp]', 'href')) === 'https://wa.me/919876540002', 'WhatsApp link');
    const pb = await p.locator('[data-testid=lead-menu-panel]').boundingBox();
    check(pb && pb.x >= 0 && pb.x + pb.width <= 390 && pb.y + pb.height <= 844, `menu off screen ${JSON.stringify(pb)}`);
    check(!(await p.locator('[data-testid=client-panel]').count()), 'opening the ⋯ menu opened the client');
    await p.screenshot({ path: SHOTS + 'leads-menu-390x844.png' });
    await p.click('[data-testid=lead-act-open]');
    await p.waitForSelector('[data-testid=client-panel]');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    // delete from the menu: the confirm opens (cancelled)
    await p.click('[data-testid=lead-row]:has-text("Client 3") [data-testid=lead-menu]');
    await p.click('[data-testid=lead-act-delete]');
    check(await p.isVisible('[data-testid=confirm]'), 'delete from the menu does not ask');
    await p.click('[data-testid=confirm-cancel]');
    // toolbar ⋯: recently deleted
    await p.click('[data-testid=leads-more]');
    check(await p.isVisible('[data-testid=leads-bin-menu]'), 'Recently deleted not in the toolbar menu');
    await p.keyboard.press('Escape');
    await p.screenshot({ path: SHOTS + 'leads-390x844.png' });
  }
  await ctx.close();
}
// ---- desktop leads: table + ⋯ column, no overflow ----
for (const size of [[1440, 900], [1024, 768], [768, 1024]]) {
  const { ctx, p } = await login(b, size);
  await p.click('[data-testid=tab-leads]');
  await p.waitForSelector('[data-testid=lead-row]');
  check(await noOverflow(p), `leads ${size[0]}: scrolls sideways`);
  const sc = await p.$eval('.leads-scroll', (e) => e.scrollWidth <= e.clientWidth + 1);
  check(sc, `leads ${size[0]}: the table is wider than its box`);
  await p.click('[data-testid=lead-row]:has-text("Client 4") [data-testid=lead-menu]');
  check(await p.isVisible('[data-testid=lead-act-csv]'), `leads ${size[0]}: ⋯ menu`);
  check(!(await p.locator('[data-testid=client-panel]').count()), `leads ${size[0]}: ⋯ opened the client`);
  await p.screenshot({ path: SHOTS + `leads-${size.join('x')}.png` });
  await ctx.close();
}
await b.close();
console.log(problems.length ? `${problems.length} problems:\n✗ ${problems.join('\n✗ ')}` : 'admin-data: all passed');
if (problems.length) process.exitCode = 1;
