// "Generate missing" safety check at 1440 px. Run the dev server in mock AI mode (free, no key):
//   cd web && AI_IMAGE_MOCK=1 npm run dev      then   node tests/admin-bulk.mjs
// Checks: one category/type at a time, count + cost shown before starting, progress bar, Stop,
// one save (one commit) per run, approved previews never regenerated.
// Writes real files: reset studio/catalogue/dataset.json and studio/catalogue/previews/ afterwards.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';

const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'test-output/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const notes = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 400) => p.waitForTimeout(ms);
const dataset = () => JSON.parse(readFileSync(ROOT + 'studio/catalogue/dataset.json', 'utf8'));
const marbleOf = (d) => d.categories.find((c) => c.id === 'floor').types.find((t) => t.id === 'granite');
const needs = (x) => !x.previewApproved && (!x.preview || !!x.previewPlaceholder);
const missingIn = (t) => [t, ...t.variants, ...t.variants.flatMap((v) => v.palette)].filter(needs).length;
// Granite has all its images now: in the throwaway copy only, clear them so there is something to generate
if (ROOT.includes('eye-copy')) {
  const d0 = dataset();
  for (const x of (({ variants }) => [marbleOf(d0), ...variants, ...variants.flatMap((v) => v.palette)])(marbleOf(d0))) { delete x.preview; delete x.previewApproved; delete x.previewPlaceholder; }
  const text = JSON.stringify(d0, null, 2) + '\n';
  for (const f of ['studio/catalogue/dataset.json', 'web/public/studio/catalogue/dataset.json']) writeFileSync(ROOT + f, text);
}
const START = missingIn(marbleOf(dataset()));

const browser = await chromium.launch();
const p = await (await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })).newPage();
p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
const calls = [];
p.on('request', (r) => { const m = /\/api\/admin\/([a-z-]+)/.exec(r.url()); if (m && r.method() === 'POST') calls.push(m[1]); });

await p.goto(BASE + '/admin?open=all');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=node-type]');
await settle(p, 800);
check(await p.evaluate(async () => (await (await fetch('/api/admin/session')).json()).ai), 'mock AI is not on (start the dev server with AI_IMAGE_MOCK=1)');

// dialog: one scope at a time, count and cost before anything runs
await p.click('[data-testid=tools]'); await p.click('[data-testid=generate-all]');
await p.waitForSelector('[data-testid=bulk-dialog]');
const floorCount = Number(await p.textContent('[data-testid=bulk-count]'));
await p.selectOption('[data-testid=bulk-scope]', 'type:granite');
const count = Number(await p.textContent('[data-testid=bulk-count]'));
const cost = await p.textContent('[data-testid=bulk-cost]');
check(count === START, `Granite should need ${START} previews, dialog says ${count}`);
check(cost === `$${(START * 0.04).toFixed(2)}`, `cost for ${START}: ${cost}`);
check(calls.filter((c) => c === 'ai-preview').length === 0, 'AI called before confirming');
notes.push(`dialog: All of Floor = ${floorCount} images; Floor › Granite = ${count} images, ${cost}`);
await p.screenshot({ path: OUT + 'admin-8-bulk-dialog.png' });

// run 1: start, watch the progress bar, Stop part way
await p.click('[data-testid=bulk-start]');
await p.waitForSelector('[data-testid=bulk-progress]');
await p.waitForFunction(() => Number(/(\d+) of \d+/.exec(document.querySelector('[data-testid=bulk-progress]')?.textContent ?? '')?.[1] ?? 0) >= 4, null, { timeout: 30000 });
const barW = await p.$eval('.bulk-bar span', (e) => e.style.width);
await p.screenshot({ path: OUT + 'admin-9-bulk-progress.png' });
await p.click('[data-testid=bulk-stop]');
await p.waitForSelector('[data-testid=bulk-progress]', { state: 'detached', timeout: 30000 });
await settle(p, 500);
const toast1 = await p.textContent('.admin-toast');
const d1 = dataset();
const m1 = marbleOf(d1);
const all1 = [m1, ...m1.variants, ...m1.variants.flatMap((v) => v.palette)];
const saved1 = START - missingIn(m1);
check(saved1 > 0 && saved1 < START, `stopped run saved ${saved1} of ${START}`);
check(calls.filter((c) => c === 'preview-commit').length === 1, `run 1 saved with ${calls.filter((c) => c === 'preview-commit').length} commits`);
check(calls.filter((c) => c === 'preview').length === 0, 'a bulk run saved images one by one');
check(m1.variants.filter((v) => v.id === 'flamed' || v.id === 'tile').every((x) => !x.previewApproved), 'AI images must wait for approval');
notes.push(`run 1: progress bar at ${barW} when stopped; ${saved1} previews saved in 1 save; toast "${toast1}"`);

// approve the Flamed variant preview (run 1 makes variants before colours)
for (let i = 0; i < 2; i++) { await p.locator('[data-testid=node-type][data-title="Granite"] [data-testid=node-toggle]').click(); await settle(p, 500); }
await p.locator('[data-testid=node-variant][data-title="Flamed"]').click();
await settle(p);
check(await p.textContent('[data-testid=preview-status]') === 'Not approved', 'Flamed should be "Not approved" before approving');
await p.click('[data-testid=drawer-approve]');
check(await p.textContent('[data-testid=preview-status]') === 'Approved', 'Approve did not mark it Approved');
await p.click('[data-testid=save-dataset]');
await p.waitForFunction(() => document.querySelector('.admin-toast.ok')?.textContent.includes('Saved'), null, { timeout: 30000 });
check(marbleOf(dataset()).variants.find((v) => v.id === 'flamed').previewApproved === true, 'approval not saved');
const italianFile = ROOT + 'studio/catalogue/previews/granite/flamed.webp';
const italianTime = statSync(italianFile).mtimeMs;
await p.screenshot({ path: OUT + 'admin-10-approved.png' });

// run 2 for the same type: only what is still missing; the approved preview is untouched
calls.length = 0;
await p.click('[data-testid=tools]'); await p.click('[data-testid=generate-all]');
await p.selectOption('[data-testid=bulk-scope]', 'type:granite');
const count2 = Number(await p.textContent('[data-testid=bulk-count]'));
check(count2 === START - saved1, `run 2 should offer ${START - saved1}, offers ${count2}`);
await p.click('[data-testid=bulk-start]');
await p.waitForSelector('[data-testid=bulk-progress]', { state: 'detached', timeout: 60000 });
await settle(p, 500);
const m2 = marbleOf(dataset());
const all2 = [m2, ...m2.variants, ...m2.variants.flatMap((v) => v.palette)];
check(missingIn(m2) === 0, 'run 2 left previews missing');
check(statSync(italianFile).mtimeMs === italianTime, 'the approved Flamed preview was regenerated');
check(m2.variants.find((v) => v.id === 'flamed').previewApproved === true, 'approval lost in run 2');
check(calls.filter((c) => c === 'preview-commit').length === 1 && calls.filter((c) => c === 'ai-preview').length === count2, `run 2 calls: ${calls.join(',')}`);
notes.push(`run 2: ${count2} made, 1 save, approved Flamed untouched`);

// nothing left: the dialog says so and cannot start
await p.click('[data-testid=tools]'); await p.click('[data-testid=generate-all]');
await p.selectOption('[data-testid=bulk-scope]', 'type:granite');
check(await p.textContent('[data-testid=bulk-count]') === '0' && await p.locator('[data-testid=bulk-start]').isDisabled(), 'Marble still offers images after run 2');
await p.keyboard.press('Escape');

await browser.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; }
else console.log('\nAll bulk checks passed');
void existsSync;
