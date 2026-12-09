// Visitor v2 at 390x844 and 1440x900: Finish & share for every visitor (opens the take-home sheet from V1), no arrow
// buttons on the editor breadcrumb, the budget is how many options a list shows (Low 3 / Mid 6 / High all, no tier
// tags), a reopened furniture object starts at Type with its choice ticked, "demo area" wording, and each demo area's
// own categories in the bar. Rooms open with no catalogue choice made, so the Type is picked before the variants. The sofa type gets 12 variants in the test (dataset.json answered by the test).
//   node tests/visitor-v2.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP visitor-v2: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://127.0.0.1:4331';
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const sofa = ds.categories.flatMap((c) => c.types).find((t) => t.id === 'sofa');
const base = sofa.variants.length;
for (let i = base; i < 12; i++) sofa.variants.push({ ...structuredClone(sofa.variants[i % base]), id: `test-sofa-${i}`, name: `Test sofa ${i}` });

const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${w}x${h}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
  await stubLeads(ctx, [], { staff: false });
  await ctx.route('**/studio/catalogue/dataset.json', (r) => r.fulfill({ status: 200, json: ds }));
  const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  const how = (await p.textContent('body')).toLowerCase();
  check(how.includes('demo area') && !how.includes('demo room'), `${n}: "demo area" wording on the start screen`);
  await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]'); await p.waitForSelector('[data-testid=open-room]');
  await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(800);

  // categories of the living room
  const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (l) => l.map((e) => e.dataset.testid.slice(4)));
  check(!cats.some((c) => ['bathroom', 'kitchen', 'bedroom'].includes(c)), `${n}: living room bar has ${cats}`);
  check(cats.includes('furniture'), `${n}: living room bar lacks furniture: ${cats}`);

  // Finish & share from V1, no staff
  // was: phones used the bottom-bar tile (finish-share-bar); now one button in the top bar at every size
  const fs = '[data-testid=finish-share]';
  check(await p.locator(fs).isVisible(), `${n}: Finish & share not visible`);
  check(await p.locator('[data-testid=finish-share-bar]').count() === 0 && await p.locator('[data-testid=finish-share]:visible').count() === 1, `${n}: more than one Finish & share button`);
  await p.click(fs); await p.waitForSelector('[data-testid=takehome]', { timeout: 4000 }).catch(() => check(false, `${n}: takehome did not open`));
  check(await p.locator('[data-testid=tool-new]').count() === 0, `${n}: Start a new visitor shown to a visitor`);
  check(await p.locator('[data-testid=takehome] [data-testid=copy-link]').count() === 1, `${n}: no Copy link`);
  await p.click('[data-testid=finish-close]'); await s(400);

  // budget: number of options (sofa has 12 variants here)
  const variantsAt = async (tier) => {
    await p.evaluate((t) => window.__agneya.store.getState().setBudget(t), tier); await s(150);
    await p.click('[data-testid=cat-furniture]'); await p.waitForSelector('[data-testid=choose-sofa-1]');
    await p.click('[data-testid=choose-sofa-1]'); await p.waitForSelector('[data-testid=current-choice]');
    check(await p.locator('[data-testid=crumbs-left], [data-testid=crumbs-right], .hs-arrow').count() === 0, `${n}: breadcrumb arrows`);
    // rooms open with the AI theme picture and no catalogue choice made (commit 6ebd913), so the sofa has no Type yet:
    // pick the sofa type first, then the variants list is reachable
    if (await p.locator('[data-testid=step-variant]').isDisabled()) { await p.click('[data-testid=type-sofa]'); await s(500); }
    if (await p.getAttribute('.grid.stepin', 'data-step') !== 'variant') { await p.click('[data-testid=step-variant]'); await s(350); }
    const k = await p.locator('[data-step=variant] .tile:not(.on)').count();   // the current choice is always added
    check(await p.locator('[data-testid=tier-tag], .tile .tier').count() === 0, `${n}: tier tags shown`);
    await p.click('[data-testid=panel-close]'); await s(400);
    return k;
  };
  const low = await variantsAt('value'), mid = await variantsAt('premium'), high = await variantsAt('luxury');
  check(low <= 3 && low >= 1, `${n}: Low shows ${low}`); check(mid <= 6 && mid > low, `${n}: Mid shows ${mid}`); check(high >= 11, `${n}: High shows ${high}`);
  const chip = (await p.textContent('[data-testid=budget-chip]')).trim();
  check(chip === 'High', `${n}: budget chip "${chip}"`);

  // furniture object: pick through to the end, then reopen -> starts at Type with the tick
  await p.click('[data-testid=cat-furniture]'); await p.waitForSelector('[data-testid=choose-sofa-1]');
  await p.click('[data-testid=choose-sofa-1]'); await p.waitForSelector('[data-step=type]');
  for (let i = 0; i < 6 && await p.locator('[data-testid=panel][data-state=object]').count(); i++) {
    const tiles = p.locator('.grid .tile:not(.on)');
    if (!(await tiles.count())) { await p.locator('.grid .tile').first().click(); } else await tiles.first().click();
    await s(700);
  }
  check(await p.locator('[data-testid=panel][data-state=object]').count() === 0, `${n}: the editor did not close after the last step`);
  await s(300);
  if (await p.locator('[data-testid=panel]').count()) { await p.click('[data-testid=panel-close]'); await s(400); }
  await p.click('[data-testid=cat-furniture]'); await p.waitForSelector('[data-testid=choose-sofa-1]');
  await p.click('[data-testid=choose-sofa-1]'); await p.waitForSelector('[data-testid=panel][data-state=object]'); await s(300);
  check(await p.getAttribute('.grid.stepin', 'data-step') === 'type', `${n}: reopened sofa starts at ${await p.getAttribute('.grid.stepin', 'data-step')}`);
  check(await p.locator('.grid .tile.on').count() === 1, `${n}: no tick on the reopened Type`);
  await p.click('[data-testid=panel-close]'); await s(400);

  // bathroom bar (a fresh visit)
  await ctx.close();
  const c2 = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
  await stubLeads(c2, [], { staff: false });
  const p2 = await c2.newPage();
  await p2.goto(BASE + '/'); await details(p2); await p2.click('[data-testid=how-demo]');
  await p2.click('[data-testid=welcome-room-bathroom-01]'); await p2.waitForSelector('[data-testid=open-room]');
  await p2.click('[data-testid=open-room]'); await p2.waitForSelector('[data-testid=composite]'); await p2.waitForTimeout(600);
  const bcats = await p2.$$eval('[data-testid=dock] [data-testid^=cat-]', (l) => l.map((e) => e.dataset.testid.slice(4)));
  check(bcats.includes('bathroom') && !bcats.includes('furniture'), `${n}: bathroom bar ${bcats}`);
  await c2.close();
}
await b.close();
console.log(problems.length ? `FAIL\n- ${problems.join('\n- ')}` : 'visitor-v2: all OK');
process.exit(problems.length ? 1 : 0);
