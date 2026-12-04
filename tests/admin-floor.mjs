// Floor with the real (imported) previews at 1440 px: every Floor type and imported variant shows its
// image tagged Approved, Kota stone and Terrazzo are archived in Floor, the visitor shows the same images.
// Needs the dev server (npm run dev). Usage: node tests/admin-floor.mjs [baseUrl]
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { adapt, prep } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'screenshots/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 500) => p.waitForTimeout(ms);
const browser = await chromium.launch();
const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(e.message));
await p.goto(BASE + '/admin?open=all');
await p.fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=node-type]');
await settle(p, 1200);
const broken = async () => p.$$eval('.node-thumb img, .preview-box img', (els) => els.filter((e) => e.complete && e.naturalWidth === 0).length);
const tags = await p.$$eval('[data-testid=node-cat][data-title=Floor] ~ *, [data-testid=node-type]', () => null);
void tags;
const floorTypes = ['Vitrified tile', 'Marble', 'Wooden flooring', 'Granite'];
for (const t of floorTypes) {
  const tag = await p.locator(`[data-testid=node-type][data-title="${t}"] .thumb-tag`).textContent();
  check(tag === 'Approved', `${t} type tag: ${tag}`);
}
check(await broken() === 0, 'broken images on first load');
await p.screenshot({ path: OUT + 'admin-11-floor-previews.png' });
for (const t of ['Marble', 'Granite']) {
  // expanded by default: collapse + expand zooms to the type
  for (let i = 0; i < 2; i++) { await p.locator(`[data-testid=node-type][data-title="${t}"] [data-testid=node-toggle]`).click(); await settle(p, 500); }
  await settle(p, 500);
  if (t === 'Marble') await p.screenshot({ path: OUT + 'admin-12-floor-marble.png' });
}
const vars = await p.$$eval('[data-testid=node-variant]', (els) => els.map((e) => `${e.dataset.title}: ${e.querySelector('.thumb-tag')?.textContent}`));
console.log('variants:', vars.join(' | '));
check(vars.includes('Polished: Approved'), 'Granite Polished has its own approved image now');
for (const v of ['Italian', 'Indian', 'Book-matched'])
  check(vars.includes(`${v}: Approved`), `${v} not Approved`);
check(await broken() === 0, 'broken images after expanding');
await p.screenshot({ path: OUT + 'admin-12b-floor-granite.png' });
// the Floor box is off screen after zooming into Granite: click it directly
await p.$eval('[data-testid=node-cat][data-title=Floor]', (e) => e.click());
await settle(p);
const archived = await p.locator("[data-testid=archived]").textContent({ timeout: 4000 });
check(/Kota stone/.test(archived) && /Terrazzo/.test(archived), `Floor archive: ${archived}`);
check(await p.locator('[data-testid=add-type]').isDisabled(), 'Add type enabled on Floor');
await p.screenshot({ path: OUT + 'admin-13-floor-archive.png' });
// dataset rules (the server check runs on save)
const d = await p.evaluate(async () => (await (await fetch('/api/admin/dataset')).json()));
const r = await p.evaluate(async (ds) => (await fetch('/api/admin/preview-commit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [], dataset: ds, message: 'check' }) })).status, d);
check(r === 200 || r === 503, `dataset failed the server check (${r})`); // 503 = read-only live site
// visitor: the bedroom/living floors are carpet; check the kitchen tile previews through the panel
const v = adapt(await ctx.newPage());
await v.goto(BASE + '/living');
await v.waitForSelector('[data-testid=composite]');
await settle(v, 1000);
await v.click('[data-testid=hotspot-floor-1]');
await settle(v, 700);
await prep(v, 'variant-?');
const tiles = await v.$$eval('.variant-tile', (els) => els.map((e) => `${e.querySelector('.card-name').textContent}:${e.querySelector('.preview').classList.contains('placeholder') ? 'placeholder' : 'image'}`));
console.log('visitor carpet tiles:', tiles.join(' | '));
check(tiles.filter((t) => t.endsWith(':image')).length === 5, 'visitor should show all 5 carpet images (Runner has one now)');
await v.$eval('.variant-tiles', (e) => e.closest('.step').scrollIntoView({ block: 'start' }));
await settle(v, 400);
await v.screenshot({ path: OUT + 'admin-14-visitor-carpet-previews.png' });
await browser.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('All floor preview checks passed');
