// "Generate missing" safety check at 1440 px. Run the dev server in mock AI mode (free, no key):
//   cd web && AI_IMAGE_MOCK=1 npm run dev      then   node tests/admin-bulk.mjs
// Checks: one category/type at a time, count + cost shown before starting, progress bar, Stop,
// one save (one commit) per run, approved previews never regenerated.
// Writes real files: reset studio/catalogue/dataset.json and studio/catalogue/previews/ afterwards.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';

const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'screenshots/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const notes = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 400) => p.waitForTimeout(ms);
const dataset = () => JSON.parse(readFileSync(ROOT + 'studio/catalogue/dataset.json', 'utf8'));
const marbleOf = (d) => d.categories.find((c) => c.id === 'floor').types.find((t) => t.id === 'marble');

const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
const calls = [];
p.on('request', (r) => { const m = /\/api\/admin\/([a-z-]+)/.exec(r.url()); if (m && r.method() === 'POST') calls.push(m[1]); });

await p.goto(BASE + '/admin');
await p.fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=node-type]');
await settle(p, 800);
check(await p.evaluate(async () => (await (await fetch('/api/admin/session')).json()).ai), 'mock AI is not on (start the dev server with AI_IMAGE_MOCK=1)');

// dialog: one scope at a time, count and cost before anything runs
await p.click('[data-testid=generate-all]');
await p.waitForSelector('[data-testid=bulk-dialog]');
const floorCount = Number(await p.textContent('[data-testid=bulk-count]'));
await p.selectOption('[data-testid=bulk-scope]', 'type:marble');
const count = Number(await p.textContent('[data-testid=bulk-count]'));
const cost = await p.textContent('[data-testid=bulk-cost]');
check(count === 16, `Marble should need 16 previews (1 type, 3 variants, 12 colours), dialog says ${count}`);
check(cost === '$0.64', `cost for 16: ${cost}`);
check(calls.filter((c) => c === 'ai-preview').length === 0, 'AI called before confirming');
notes.push(`dialog: All of Floor = ${floorCount} images; Floor › Marble = ${count} images, ${cost}`);
await p.screenshot({ path: OUT + 'admin-8-bulk-dialog.png' });

// run 1: start, watch the progress bar, Stop part way
await p.click('[data-testid=bulk-start]');
await p.waitForSelector('[data-testid=bulk-progress]');
await p.waitForFunction(() => /([4-9]|1[0-5]) of 16/.test(document.querySelector('[data-testid=bulk-progress]')?.textContent ?? ''), null, { timeout: 30000 });
const barW = await p.$eval('.bulk-bar span', (e) => e.style.width);
await p.screenshot({ path: OUT + 'admin-9-bulk-progress.png' });
await p.click('[data-testid=bulk-stop]');
await p.waitForSelector('[data-testid=bulk-progress]', { state: 'detached', timeout: 30000 });
await settle(p, 500);
const toast1 = await p.textContent('.admin-toast');
const d1 = dataset();
const m1 = marbleOf(d1);
const all1 = [m1, ...m1.variants, ...m1.variants.flatMap((v) => v.palette)];
const saved1 = all1.filter((x) => x.preview && !x.previewPlaceholder).length;
check(saved1 > 0 && saved1 < 16, `stopped run saved ${saved1} of 16`);
check(calls.filter((c) => c === 'preview-commit').length === 1, `run 1 saved with ${calls.filter((c) => c === 'preview-commit').length} commits`);
check(calls.filter((c) => c === 'preview').length === 0, 'a bulk run saved images one by one');
check(all1.every((x) => !x.previewApproved), 'AI images must wait for approval');
notes.push(`run 1: progress bar at ${barW} when stopped; ${saved1} previews saved in 1 save; toast "${toast1}"`);

// approve the Italian variant preview (run 1 made it first: type, then Italian)
await p.locator('[data-testid=node-type][data-title="Marble"] [data-testid=node-toggle]').click();
await settle(p, 900);
await p.locator('[data-testid=node-variant][data-title="Italian"]').click();
await settle(p);
check(await p.textContent('[data-testid=preview-status]') === 'Not approved', 'Italian should be "Not approved" before approving');
await p.click('[data-testid=drawer-approve]');
check(await p.textContent('[data-testid=preview-status]') === 'Approved', 'Approve did not mark it Approved');
await p.click('[data-testid=save-dataset]');
await p.waitForFunction(() => document.querySelector('.admin-toast.ok')?.textContent.includes('Saved'), null, { timeout: 30000 });
check(marbleOf(dataset()).variants.find((v) => v.id === 'italian').previewApproved === true, 'approval not saved');
const italianFile = ROOT + 'studio/catalogue/previews/marble/italian.webp';
const italianTime = statSync(italianFile).mtimeMs;
await p.screenshot({ path: OUT + 'admin-10-approved.png' });

// run 2 for the same type: only what is still missing; the approved preview is untouched
calls.length = 0;
await p.click('[data-testid=generate-all]');
await p.selectOption('[data-testid=bulk-scope]', 'type:marble');
const count2 = Number(await p.textContent('[data-testid=bulk-count]'));
check(count2 === 16 - saved1, `run 2 should offer ${16 - saved1}, offers ${count2}`);
await p.click('[data-testid=bulk-start]');
await p.waitForSelector('[data-testid=bulk-progress]', { state: 'detached', timeout: 60000 });
await settle(p, 500);
const m2 = marbleOf(dataset());
const all2 = [m2, ...m2.variants, ...m2.variants.flatMap((v) => v.palette)];
check(all2.every((x) => x.preview && !x.previewPlaceholder), 'run 2 left previews missing');
check(statSync(italianFile).mtimeMs === italianTime, 'the approved Italian preview was regenerated');
check(m2.variants.find((v) => v.id === 'italian').previewApproved === true, 'approval lost in run 2');
check(calls.filter((c) => c === 'preview-commit').length === 1 && calls.filter((c) => c === 'ai-preview').length === count2, `run 2 calls: ${calls.join(',')}`);
notes.push(`run 2: ${count2} made, 1 save, approved Italian untouched`);

// nothing left: the dialog says so and cannot start
await p.click('[data-testid=generate-all]');
await p.selectOption('[data-testid=bulk-scope]', 'type:marble');
check(await p.textContent('[data-testid=bulk-count]') === '0' && await p.locator('[data-testid=bulk-start]').isDisabled(), 'Marble still offers images after run 2');
await p.keyboard.press('Escape');

await browser.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; }
else console.log('\nAll bulk checks passed');
void existsSync;
