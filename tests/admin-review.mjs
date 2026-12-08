// Admin Review mode, Ready looks editor and the locked price field. Writes data: run only in a copy:
//   zsh tests/in-copy.sh admin-review
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5181';
const ROOT = new URL('../', import.meta.url).pathname;
if (!ROOT.includes('eye-copy')) { console.log('Run this through tests/in-copy.sh (it saves the dataset).'); process.exit(1); }
// the catalogue is fully reviewed now: in this copy, send 4 Floor pictures back to "waiting" so Review mode has work
{
  const f = ROOT + 'studio/catalogue/dataset.json', d = JSON.parse(readFileSync(f, 'utf8'));  // the admin reads this copy
  const vs = d.categories.find((c) => c.id === 'floor').types.flatMap((t) => t.variants).filter((v) => v.preview && !v.previewPlaceholder).slice(0, 4);
  for (const v of vs) v.previewApproved = false;
  writeFileSync(f, JSON.stringify(d, null, 2) + '\n');
}
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const browser = await chromium.launch();
const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(e.message));
p.on('dialog', (d) => d.accept());
await p.goto(BASE + '/admin?view=canvas');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=tools]');
// one column open at a time: Floor first; a chip opens that column and closes the others
await p.waitForTimeout(800);
const openCols = () => p.$$eval('[data-testid=node-cat] [data-testid=node-toggle][aria-expanded=true]', (els) => els.map((e) => e.closest('[data-testid=node-cat]').dataset.title));
check(JSON.stringify(await openCols()) === '["Floor"]', `open at start: ${await openCols()}`);
check(await p.locator('.react-flow__node').count() < 150, `${await p.locator('.react-flow__node').count()} boxes drawn at start`);
await p.click('[data-testid=chip-wall]'); await p.waitForTimeout(900);
check(JSON.stringify(await openCols()) === '["Wall"]', `open after the Wall chip: ${await openCols()}`);
check(await p.locator('[data-testid=node-type][data-title="Paint"]').count() === 1 && await p.locator('[data-testid=node-type][data-title="Marble"]').count() === 0, 'Wall types not shown / Floor types still shown');
await p.screenshot({ path: ROOT + 'test-output/admin-33-one-column.png' });
const ds = () => p.evaluate(async () => (await (await fetch('/api/admin/dataset')).json()));
const nodes = (d) => d.categories.flatMap((c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)].flatMap((t) => [[c.id, t.id, t], ...t.variants.flatMap((v) => [[c.id, `${t.id}/${v.id}`, v], ...v.palette.map((k) => [c.id, `${t.id}/${v.id}/${k.id}`, k])])]));
const waiting = (n) => n.preview && !n.previewPlaceholder && !n.previewApproved;

// Review mode
await p.click('[data-testid=tools]'); await p.click('[data-testid=review-open]'); await p.waitForSelector('[data-testid=review]');
const before = await ds();
const cat = await p.$eval('[data-testid=review-cat]', (e) => e.value);
const tiles = await p.$$eval('.review-tile', (els) => els.map((e) => e.dataset.testid.slice(7)));
const want = nodes(before).filter(([c, , n]) => c === cat && waiting(n)).map(([, k]) => k);
check(tiles.length > 1 && tiles.length === want.length, `${cat}: ${tiles.length} tiles, ${want.length} waiting`);
check(await p.locator('.review-tile .review-name').count() === tiles.length, 'tiles without names');
const bad = tiles.slice(0, 2);
for (const k of bad) await p.click(`[data-testid="review-${k}"]`);
check(await p.locator('.review-tile.bad').count() === 2, 'tapping did not mark bad');
await p.screenshot({ path: ROOT + 'test-output/admin-30-review.png' });
check((await p.textContent('[data-testid=review-approve]')).includes(`(${tiles.length - 2})`), `approve label ${await p.textContent('[data-testid=review-approve]')}`);
 await p.click('[data-testid=review-approve]'); await p.waitForTimeout(1500);
const after = await ds();
const byKey = Object.fromEntries(nodes(after).filter(([c]) => c === cat).map(([, k, n]) => [k, n]));
for (const k of tiles) {
  if (bad.includes(k)) check(byKey[k].previewBad === true && !byKey[k].previewApproved, `${k} should be bad`);
  else check(byKey[k].previewApproved === true && !byKey[k].previewBad, `${k} should be approved`);
}
const other = nodes(after).filter(([c, , n]) => c !== cat && n.previewApproved).length === nodes(before).filter(([c, , n]) => c !== cat && n.previewApproved).length;
check(other, 'other categories changed');
check(await p.locator('[data-testid=review-bad] li').count() === 2, 'bad list for ChatGPT');
check(await p.locator('[data-testid=review-empty]').count() === 1, 'grid not empty after approving');
const paths = await p.$$eval('[data-testid=review-bad] code', (els) => els.map((e) => e.textContent));
check(paths.every((x) => /\.jpg$/.test(x) && x.split('/').length >= 3), `ChatGPT paths ${paths}`);
await p.screenshot({ path: ROOT + 'test-output/admin-31-review-bad.png' });
// both dataset copies stay identical
const a = readFileSync(ROOT + 'studio/catalogue/dataset.json', 'utf8'), b = readFileSync(ROOT + 'web/public/studio/catalogue/dataset.json', 'utf8');
check(a === b, 'dataset copies differ');
// missing_images treats bad as missing
await p.click('[data-testid=review-close]');

// DISABLED: Interior Design Style — the admin Ready looks menu is switched off (LOOKS_ON=1 runs this part)
if (process.env.LOOKS_ON !== '1') console.log('SKIP admin-review Ready looks: DISABLED: Interior Design Style');
else {
// Ready looks
await p.click('[data-testid=tools]'); await p.click('[data-testid=looks-open]'); await p.waitForSelector('[data-testid=look-edit-modern]');
check(await p.locator('.look-edit').count() === 4, 'four looks in admin');
await p.fill('[data-testid=look-edit-modern] input[aria-label="Look name"]', 'Modern luxe');
await p.click('[data-testid=add-look]');
await p.screenshot({ path: ROOT + 'test-output/admin-32-looks.png' });
await p.click('[data-testid=save-dataset]'); await p.waitForTimeout(1500);
const l = (await ds()).looks;
check(l.length === 5 && l[0].name === 'Modern luxe' && l[0].items.length === 5, `looks after save: ${l.map((x) => x.name)}`);
}

// showroom catalogue: a price field keeps the admin's show switch (the old server rule forcing it off is DISABLED)
const d2 = await ds();
const t = d2.categories[0].types[0];
(t.fields ??= []).push({ id: 'price_test', label: 'Price', kind: 'price', show: true });
const r = await p.evaluate(async (d) => (await fetch('/api/admin/dataset', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dataset: d }) })).status, d2);
const f = (await ds()).categories[0].types[0].fields.find((x) => x.id === 'price_test');
check(r === 200 && f && f.show === true, `price field show=${f?.show} (status ${r})`);

await browser.close();
console.log(problems.length ? `PROBLEMS:\n${problems.join('\n')}` : 'admin-review ok');
process.exit(problems.length ? 1 : 0);
