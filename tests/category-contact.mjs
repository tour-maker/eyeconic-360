// Contact sheets for one category (dev server: npm run dev). Changes no data.
//   node tests/category-contact.mjs [baseUrl] [categoryId: floor | wall | curtain | furniture]
//  - admin: the Colours side panel of every variant that has approved colour previews
//  - visitor: the colour swatches of each such variant. The served objectMap is patched in the browser only, so the
//    living-room floor / wall uses each type in turn.
// Captures go to test-output/<category>-contact/, then tools/contact_sheet.py <category> joins them.
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { adapt, prep } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const CAT = process.argv[3] ?? 'floor';
const OBJECT = { floor: 'floor-1', wall: 'wall-1', curtain: 'curtains-1', furniture: 'sofa-1' }[CAT];
if (!OBJECT) throw new Error(`No demo-room object for category ${CAT}`);
const OUT = ROOT + `test-output/${CAT}-contact/`;
mkdirSync(OUT + 'admin', { recursive: true });
mkdirSync(OUT + 'visitor', { recursive: true });
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const notes = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 500) => p.waitForTimeout(ms);
const d = JSON.parse(readFileSync(ROOT + 'studio/catalogue/dataset.json', 'utf8'));
const cat = d.categories.find((c) => c.id === CAT);
const withImages = cat.types.flatMap((t) => t.variants.filter((v) => v.palette.some((c) => c.previewApproved)).map((v) => ({ t, v })));

const browser = await chromium.launch();
const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

// ---- admin
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(`admin: ${e.message}`));
await p.goto(BASE + '/admin?view=canvas');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=node-variant]');
await settle(p, 1200);
let n = 0;
for (const { t, v } of withImages) {
  await p.$eval(`[data-testid=node-colours][data-key="${t.id}/${v.id}"]`, (e) => e.click());
  await settle(p, 700);
  await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=colour-item] .colour-thumb img')].every((i) => i.complete), null, { timeout: 20000 });
  const thumbs = await p.$$eval('[data-testid=colour-item] .colour-thumb', (els) => els.map((e) => ({ src: e.querySelector('img').getAttribute('src'), ok: e.querySelector('img').naturalWidth > 0, tag: e.querySelector('.thumb-dot')?.title })));
  const approved = v.palette.filter((c) => c.previewApproved);
  for (const c of approved) {
    const i = v.palette.indexOf(c);
    check(thumbs[i]?.ok && thumbs[i].src.includes(`${c.id}.webp`) && thumbs[i].tag === 'Approved', `admin ${t.name} › ${v.name} › ${c.name}: ${JSON.stringify(thumbs[i])}`);
  }
  // only the rows with images (scrolled into view), so the sheet stays readable
  const rows = await p.locator('[data-testid=colour-item]').all();
  const i0 = v.palette.indexOf(approved[0]), i1 = v.palette.indexOf(approved[approved.length - 1]);
  await rows[i0].evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await settle(p, 300);
  const a0 = await rows[i0].boundingBox(), a1 = await rows[i1].boundingBox();
  await p.screenshot({ path: `${OUT}admin/${String(++n).padStart(2, '0')}-${t.id}--${v.id}.png`, clip: { x: a0.x - 8, y: a0.y - 8, width: a0.width + 16, height: a1.y + a1.height - a0.y + 16 } });
}
notes.push(`admin: ${n} Colours panels`);

// ---- visitor
let m = 0;
for (const t of cat.types) {
  const vs = t.variants.filter((v) => v.palette.some((c) => c.previewApproved));
  if (!vs.length) continue;
  const v1 = adapt(await ctx.newPage());
  await v1.setViewportSize({ width: 1440, height: 2800 }); // tall enough for the longest colour list
  v1.on('pageerror', (e) => problems.push(`visitor: ${e.message}`));
  await v1.route('**/studio/catalogue/dataset.json*', async (route) => {
    const res = await route.fetch();
    const ds = await res.json();
    ds.objectMap['living-01'][OBJECT] = t.id;
    await route.fulfill({ response: res, json: ds });
  });
  await v1.goto(BASE + '/living');
  await v1.waitForSelector('[data-testid=composite]');
  await settle(v1, 900);
  await v1.evaluate((id) => window.__agneya.store.getState().select(id), OBJECT);
  await settle(v1, 600);
  await v1.click(`[data-testid=type-${t.id}]`); await settle(v1, 300);
  if (await v1.getAttribute('.grid', 'data-step') === 'type') await v1.locator('.grid .tile.on').first().click().catch(() => {});
  for (const v of vs) {
    await v1.click('[data-testid=step-variant]'); await settle(v1, 300);
    await v1.click(`[data-testid=variant-${v.id}]`);
    await settle(v1, 400);
    if (await v1.getAttribute('.grid', 'data-step') === 'variant') await v1.locator('.grid .tile.on').first().click().catch(() => {});
    await settle(v1, 300);
    if (await v1.getAttribute('.grid', 'data-step') === 'finish') { await v1.locator('.grid .tile').first().click(); await settle(v1, 200); await v1.locator('.grid .tile.on').first().click().catch(() => {}); await settle(v1, 300); }
    const chips = await v1.$$eval('.grid .tile', (els) => els.map((e) => ({ name: e.querySelector('.nm').firstChild.textContent, style: e.querySelector('.flat')?.getAttribute('style') ?? '' })));
    for (const c of v.palette.filter((x) => x.previewApproved)) {
      const chip = chips.find((x) => x.name === c.name);
      check(chip && chip.style.includes(`${c.id}.webp`), `visitor ${t.name} › ${v.name} › ${c.name}: ${chip?.style}`);
    }
    await settle(v1, 300);
    await v1.locator('.grid').screenshot({ path: `${OUT}visitor/${String(++m).padStart(2, '0')}-${t.id}--${v.id}.png` });
  }
  await v1.close();
}
check(n > 0 && m === n, `${n} admin panels, ${m} visitor sections`);
notes.push(`visitor: ${m} swatch sections`);
await browser.close();
for (const x of notes) console.log('·', x);
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log(`All ${cat.name} contact checks passed`);
