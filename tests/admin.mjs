// Admin panel check at 1440 px (needs the dev server: npm run dev, which runs the admin API and saves to disk).
// Floor > Marble > Italian, the Colours box and its side panel, Generate preview, Upload preview, Save,
// the 4-type limit, and the visitor panel showing the same previews.
// Usage: node tests/admin.mjs [baseUrl]   (password read from web/.env, never printed)
import { readFileSync, existsSync, statSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { adapt, editorTo } from './flow-util.mjs';

const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'test-output/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const notes = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 400) => p.waitForTimeout(ms);

const browser = await chromium.launch();
const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
p.on('console', (m) => m.type() === 'error' && !/401|Please log in/.test(m.text()) && problems.push(`console: ${m.text()}`));

await p.goto(BASE + '/admin?open=all');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=dataset-canvas] .react-flow__node');
await settle(p, 900);

// no two boxes overlap
const overlaps = async () => p.$$eval('.react-flow__node:not(.react-flow__node-column)', (els) => {
  const r = els.map((e) => e.getBoundingClientRect());
  let n = 0;
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1) n++;
  return n;
});
// every category has at most 4 type boxes
const typeCounts = await p.evaluate(async () => (await (await fetch('/api/admin/dataset')).json()).categories.map((c) => [c.name, (c.types ?? []).length, (c.archived ?? []).length]));
check(typeCounts.every(([, n]) => n <= 4), `a category has more than 4 types: ${JSON.stringify(typeCounts)}`);
notes.push(`types per category (active, archived): ${typeCounts.map(([n, a, b]) => `${n} ${a}+${b}`).join(', ')}`);
check(await overlaps() === 0, 'boxes overlap on first load');
const emptyThumbs = await p.$$eval('.node-thumb img', (els) => els.filter((e) => !e.getAttribute('src')).length);
check(emptyThumbs === 0, `${emptyThumbs} boxes have no preview`);
await p.screenshot({ path: OUT + 'admin-1-overview.png' });

// Floor > Marble: expand
const marble = p.locator('.react-flow__node', { has: p.locator('[data-title="Marble"]') });
// types are expanded by default; collapse + expand zooms the canvas to Marble
await marble.locator('[data-testid=node-toggle]').click();
await settle(p, 400);
await marble.locator('[data-testid=node-toggle]').click();
await settle(p, 900);
const varTitles = await p.$$eval('.react-flow__node[data-id^="var:marble/"] [data-testid=node-variant]', (els) => els.map((e) => e.dataset.title));
check(JSON.stringify(varTitles) === JSON.stringify(['Italian', 'Indian', 'European', 'Book-matched']), `marble variants: ${varTitles}`);
check(await p.locator('[data-testid=node-finish][data-key^="marble/"]').count() === 4 && await p.locator('[data-testid=node-colours][data-key^="marble/"]').count() === 4, 'each Marble variant needs one Finish and one Colours box');
check(await overlaps() === 0, 'boxes overlap after expanding Marble');
const italianSpec = await p.locator('[data-testid=node-variant][data-title="Italian"] .node-sub').textContent();
check(italianSpec === 'Italian · Statuario look', `Italian spec line: ${italianSpec}`);
check(await p.locator('[data-testid=node-colours] .swatch-grid span, [data-testid=node-colours] .swatch').count() === 0, 'colour circles inside the Colours box');
await p.screenshot({ path: OUT + 'admin-2-marble-open.png' });

// Italian variant: side panel
await p.locator('[data-testid=node-variant][data-title="Italian"]').click();
await settle(p);
check((await p.textContent('[data-testid=drawer] h2')) === 'Marble · Italian', 'Italian panel did not open');

// Colours box for Italian -> side panel with the full list
const colourBox = p.locator('[data-testid=node-colours][data-key="marble/italian"]');
check(await colourBox.count() === 1, 'no Colours box for Italian');
const countText = await colourBox.locator('[data-testid=colours-count]').textContent();
await colourBox.click();
await settle(p);
const items = await p.locator('[data-testid=colour-item]').count();
check(countText === `Colours · ${items}`, `Colours box says "${countText}" but the panel lists ${items}`);
const names = await p.$$eval('[data-testid=colour-item] input[aria-label="Colour name"]', (els) => els.map((e) => e.value));
notes.push(`Italian colours (${items}): ${names.join(', ')}`);
// reorder, add, remove (then undo by reloading later without saving these)
const before = names[0];
await p.locator('[data-testid=colour-item]').first().locator('button[aria-label^="Move"][aria-label$="down"]').click();
const after = await p.$$eval('[data-testid=colour-item] input[aria-label="Colour name"]', (els) => els.map((e) => e.value));
check(after[1] === before, 'reorder down did not move the colour');
await p.click('[data-testid=add-colour]');
check(await p.locator('[data-testid=colour-item]').count() === items + 1, 'add colour');
check((await p.textContent('[data-testid=colours-title]')) === `Colours · ${items + 1}`, 'panel title count');
await p.locator('[data-testid=remove-colour]').last().click();
await p.locator('[data-testid=colour-item]').first().locator('button[aria-label$="down"]').click(); // back to the first order? (move the new first down)
await settle(p);
await p.screenshot({ path: OUT + 'admin-3-colours-panel.png' });

// put the order back by reloading the dataset (nothing saved yet)
await p.reload();
await p.waitForSelector('[data-testid=dataset-canvas] .react-flow__node');
await settle(p, 700);
for (let i = 0; i < 2; i++) { await p.locator('.react-flow__node', { has: p.locator('[data-title="Marble"]') }).locator('[data-testid=node-toggle]').click(); await settle(p, 400); }
await settle(p, 900);

// Generate one preview (European variant box, no image yet). No AI key here, so it saves a drawn placeholder.
const ai = await p.evaluate(async () => (await (await fetch('/api/admin/session')).json()).ai);
notes.push(`AI key set: ${ai ? 'yes' : 'no (Generate makes a placeholder swatch)'}`);
check(await p.locator('.node [data-testid^=gen-], .node [data-testid^=up-]').count() === 0, 'Generate / Upload buttons still on boxes');
await p.$eval('[data-testid="edit-marble/european"]', (e) => e.click());
p.once('dialog', (dl) => dl.accept()); // European has an approved image now: "Replace it?" -> yes (in the copy)
await p.click('[data-testid=drawer-generate]');
await p.waitForSelector('.admin-toast', { timeout: 60000 }); await p.waitForSelector('.admin-toast.ok', { timeout: 60000 });
const genFile = ROOT + 'studio/catalogue/previews/marble/european.webp';
check(existsSync(genFile) && existsSync(ROOT + 'web/public/studio/catalogue/previews/marble/european.webp'), 'generated preview file missing');
if (existsSync(genFile)) notes.push(`generated: studio/catalogue/previews/marble/european.webp, ${Math.round(statSync(genFile).size / 1024)} KB`);
const italianTag = await p.locator('[data-testid=node-variant][data-title="European"] .thumb-tag').textContent().catch(() => '');
check(italianTag === (ai ? 'Not approved' : 'Placeholder'), `Italian tag after generate: "${italianTag}"`);
await settle(p, 500);
await p.screenshot({ path: OUT + 'admin-4-generated.png' });

// Upload one preview (European, replacing the generated one), from the side panel
await p.$eval('[data-testid=node-variant][data-title="European"]', (e) => e.click());
await settle(p);
const chooser = p.waitForEvent('filechooser');
await p.click('[data-testid=drawer-upload]');
await (await chooser).setFiles(ROOT + 'tests/fixtures/marble-photo.jpg');
await p.waitForFunction(() => document.querySelector('.admin-toast.ok')?.textContent.includes('uploaded'), null, { timeout: 30000 });
const upFile = ROOT + 'studio/catalogue/previews/marble/european.webp';
check(existsSync(upFile), 'uploaded preview file missing');
if (existsSync(upFile)) {
  const meta = await p.evaluate(async () => {
    for (let i = 0; i < 10; i++) { // the dev server may need a moment to see a new public file
      const img = new Image();
      img.src = '/studio/catalogue/previews/marble/european.webp?' + Date.now();
      try { await img.decode(); return [img.naturalWidth, img.naturalHeight]; } catch { await new Promise((r) => setTimeout(r, 300)); }
    }
    return [0, 0];
  });
  check(meta[0] === 512 && meta[1] === 512, `uploaded preview is ${meta.join('×')}, not 512×512`);
  notes.push(`uploaded: studio/catalogue/previews/marble/european.webp, ${meta.join('×')}, ${Math.round(statSync(upFile).size / 1024)} KB`);
}
check(await p.textContent('[data-testid=preview-status]') === 'Approved', 'an uploaded preview should be Approved');
await settle(p, 600);
const broken = await p.$$eval('.node-thumb img, .preview-box img', (els) => els.filter((e) => e.complete && e.naturalWidth === 0).length);
check(broken === 0, `${broken} preview images failed to load`);
await settle(p, 500);
await p.screenshot({ path: OUT + 'admin-5-uploaded.png' });

// Save: dataset.json now points at both files
await p.click('[data-testid=save-dataset]');
await p.waitForFunction(() => document.querySelector('.admin-toast.ok')?.textContent.includes('Saved'), null, { timeout: 30000 });
const saved = JSON.parse(readFileSync(ROOT + 'studio/catalogue/dataset.json', 'utf8'));
const m = saved.categories.find((c) => c.id === 'floor').types.find((t) => t.id === 'marble');
const bm = m.variants.find((v) => v.id === 'european');
check(bm.preview.startsWith('previews/marble/european.webp') && !bm.previewPlaceholder && bm.previewApproved === true, `dataset Book-matched preview: ${bm.preview}`);
check(readFileSync(ROOT + 'web/public/studio/catalogue/dataset.json', 'utf8') === readFileSync(ROOT + 'studio/catalogue/dataset.json', 'utf8'), 'web copy of dataset.json differs');
notes.push(`dataset.json: european.preview = ${bm.preview} (approved: ${bm.previewApproved})`);

// 4-type limit: Floor has 4, so Add type is disabled
await p.$eval('[data-testid=node-cat][data-title="Floor"]', (e) => e.click());
await settle(p);
check(await p.locator('[data-testid=add-type]').isDisabled(), 'Add type is enabled on a full category');
check(await p.locator('[data-testid=add-type-hint]').count() === 1, 'no hint for the 4-type limit');
// Wall has archived types to restore, also disabled while full
await p.$eval('[data-testid=node-cat][data-title="Wall"]', (e) => e.click());
await settle(p);
check(await p.locator('[data-testid=archived] button:has-text("Restore")').first().isDisabled(), 'Restore enabled on a full category');
await p.screenshot({ path: OUT + 'admin-6-type-limit.png' });

// collapse Floor: its boxes go, nothing overlaps
await p.$eval('[data-testid=node-cat][data-title="Floor"] [data-testid=node-toggle]', (e) => e.click());
await settle(p, 600);
check(await p.locator('[data-testid=node-type][data-title="Marble"]').count() === 0, 'Floor did not collapse');
await settle(p, 600);
check(await overlaps() === 0, 'boxes overlap after collapsing');

// visitor app: living-room floor (carpet & rugs) shows the Type tiles with previews
const v = adapt(await ctx.newPage());
v.on('pageerror', (e) => problems.push(`visitor: ${e.message}`));
await v.goto(BASE + '/living');
await v.waitForSelector('[data-testid=composite]');
await v.waitForFunction(() => window.__agneya?.audit);
await settle(v, 900);
await editorTo(v, 'floor-1', 'type');
check(await v.locator('.grid .tile img').count() >= 4, 'visitor type preview missing');
await editorTo(v, 'floor-1', 'variant'); // the editor shows one step at a time
await v.waitForFunction(() => [...document.querySelectorAll('.grid .tile img')].every((e) => e.complete), null, { timeout: 15000 }).catch(() => {});
const tiles = await v.$$eval('.grid .tile img', (els) => els.map((e) => e.complete && e.naturalWidth > 0));
check(tiles.length === 5 && tiles.every(Boolean), `visitor variant tiles: ${tiles}`);
await v.click('[data-testid=variant-rug]');
await settle(v, 500);
const a = await v.evaluate(() => window.__agneya.audit());
check(a.outsideChanged === 0, `visitor: ${a.outsideChanged} pixels changed outside`);
await settle(v, 300);
await v.screenshot({ path: OUT + 'admin-7-visitor-type-tiles.png' });

await browser.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; }
else console.log('\nAll admin checks passed');
