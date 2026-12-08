// Admin top bar and Dataset toolbar at 1024, 1280, 1440 and 1920 px wide, then every moved control at 1440.
// Top bar: brand + tabs left; AI pill, save status chip and "⋯ More" right, one row, nothing overlapping or off-screen,
// Log out (inside More) within the viewport. Toolbar: "Tools ▾" left, Save right, one row.
// Writes data (adds a category and saves): run only in a copy:  zsh tests/in-copy.sh admin-bars
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'test-output/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(e.message));
p.on('dialog', (d) => d.accept());
await p.goto(BASE + '/admin?view=canvas');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=admin-ai-pill]', { timeout: 20000 });
await p.waitForSelector('[data-testid=node-cat]');

const rect = (sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; });
const hit = (a, c) => a.x < c.r - 0.5 && c.x < a.r - 0.5 && a.y < c.b - 0.5 && c.y < a.b - 0.5;

// ---- sizes
const shots = { 1440: 'admin-38-bars-1440.png', 1024: 'admin-39-bars-1024.png' };
for (const w of [1024, 1280, 1440, 1920]) {
  await p.setViewportSize({ width: w, height: w === 1024 ? 768 : 900 });
  await p.waitForTimeout(400);
  const top = await rect('.admin-top');
  check(Math.round(top.h) === 56, `${w}: top bar is ${Math.round(top.h)} px high`);
  check(await p.$eval('.admin-top', (e) => e.scrollWidth <= e.clientWidth), `${w}: top bar overflows sideways`);
  const parts = { brand: '.admin-brand', tabs: '.admin-tabs', pill: '[data-testid=admin-ai-pill]', status: '[data-testid=save-status]', more: '[data-testid=admin-more]' };
  const boxes = {};
  for (const [k, sel] of Object.entries(parts)) boxes[k] = await rect(sel);
  for (const [k, r] of Object.entries(boxes)) {
    check(r.x >= 0 && r.r <= w && r.y >= top.y && r.b <= top.b, `${w}: ${k} is outside the top bar (${Math.round(r.x)}..${Math.round(r.r)}, ${Math.round(r.y)}..${Math.round(r.b)})`);
    check(Math.abs((r.y + r.b) / 2 - (top.y + top.b) / 2) < 3, `${w}: ${k} is not on the bar's one row`);
  }
  const keys = Object.keys(boxes);
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) check(!hit(boxes[keys[i]], boxes[keys[j]]), `${w}: ${keys[i]} overlaps ${keys[j]}`);
  check(await p.$eval('[data-testid=admin-ai-pill]', (e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1), `${w}: AI pill text wraps or is cut`);
  // toolbar: Tools left, Save right, one row, under the top bar, clear of the chips
  const tools = await rect('[data-testid=tools]'), save = await rect('[data-testid=save-dataset]'), chips = await rect('[data-testid=column-chips]');
  check(Math.abs(tools.y - save.y) < 2 && tools.r < save.x && save.r <= w && tools.y >= top.b, `${w}: toolbar not one row (tools ${Math.round(tools.y)}, save ${Math.round(save.y)})`);
  check(chips.y >= Math.max(tools.b, save.b), `${w}: category chips overlap the toolbar`);
  if (await p.locator('[data-testid=no-ai-key]').count()) { const k = await rect('[data-testid=no-ai-key]'); check(!hit(k, tools) && !hit(k, save) && Math.abs(k.y + k.h / 2 - (tools.y + tools.h / 2)) < 3, `${w}: AI key warning collides with the toolbar`); }
  // More: Log out within the viewport
  await p.click('[data-testid=admin-more]');
  const out = await rect('[data-testid=logout]');
  check(out.x >= 0 && out.r <= w && out.y >= 0 && out.b <= (w === 1024 ? 768 : 900), `${w}: Log out is off-screen (${Math.round(out.x)}..${Math.round(out.r)})`);
  for (const id of ['prepare-offline', 'download-json']) { const r = await rect(`[data-testid=${id}]`); check(r.x >= 0 && r.r <= w, `${w}: ${id} is off-screen`); }
  await p.keyboard.press('Escape');
  check(!(await p.locator('[data-testid=logout]').isVisible()), `${w}: Escape did not close More`);
  // AI dropdown and Tools stay on screen
  for (const [trigger, inner] of [['admin-ai-pill', 'admin-ai-model'], ['tools', 'review-open']]) {
    await p.click(`[data-testid=${trigger}]`);
    const pr = await rect(`[data-testid=${trigger}-panel]`);
    check(pr.x >= 0 && pr.r <= w && pr.b <= (w === 1024 ? 768 : 900), `${w}: ${trigger} dropdown is off-screen`);
    check(await p.locator(`[data-testid=${inner}]`).isVisible(), `${w}: ${inner} not in the ${trigger} dropdown`);
    await p.keyboard.press('Escape');
  }
  await p.evaluate(() => (document.activeElement)?.blur?.());
  if (shots[w]) await p.screenshot({ path: OUT + shots[w] });
  notes.push(`${w}: one row, ${keys.length} parts, no overlaps; Log out at x ${Math.round(out.x)}..${Math.round(out.r)}`);
}
await p.setViewportSize({ width: 1440, height: 900 });
await p.waitForTimeout(300);

// ---- the AI key warning follows the server's own check (AI_IMAGE_KEY, or mock mode)
const ai = await p.evaluate(async () => (await (await fetch('/api/admin/session')).json()).ai);
check(!!(await p.locator('[data-testid=no-ai-key]').count()) === !ai, `AI key warning shown=${!!(await p.locator('[data-testid=no-ai-key]').count())} but server ai=${ai}`);
check(!(await p.locator('text=No AI key yet').count()), 'the old "No AI key yet" text is still there');
check(!(await p.locator('text=Saving to the database').count()), 'the old "Saving to the database" box is still there');

// ---- status chip and Save
const status = () => p.textContent('[data-testid=save-status]');
check((await status()) === 'Saved ✓', `status at start: ${await status()}`);
check(await p.locator('[data-testid=save-dataset]').isDisabled() && !(await p.getAttribute('[data-testid=save-dataset]', 'class')).includes('primary'), 'Save is highlighted without changes');

// ---- every Tools item, each closing the menu
const tool = async (id) => { await p.click('[data-testid=tools]'); await p.click(`[data-testid=${id}]`); check(!(await p.locator(`[data-testid=${id}]`).isVisible()), `Tools stayed open after ${id}`); };
await tool('studio-prompt-open'); check(await p.locator('[data-testid=drawer]').isVisible(), 'AI prompt did not open the panel');
// DISABLED: Interior Design Style — the admin Ready looks menu is switched off (LOOKS_ON=1 runs this check)
if (process.env.LOOKS_ON === '1') { await tool('looks-open'); check(await p.locator('[data-testid=drawer]').isVisible(), 'Ready looks did not open the panel'); } else console.log('SKIP admin-bars Ready looks: DISABLED: Interior Design Style');
await tool('generate-all'); check(await p.locator('[data-testid=bulk-dialog]').isVisible(), 'Generate missing did not open its dialog');
await p.click('[data-testid=bulk-dialog] button:has-text("Cancel")');
await tool('review-open'); check(await p.locator('[data-testid=review]').isVisible(), 'Review images did not open');
await p.click('[data-testid=review-close]').catch(() => p.keyboard.press('Escape')); await p.waitForTimeout(300);
await p.click('[data-testid=tools]'); await p.mouse.click(900, 600);
check(!(await p.locator('[data-testid=add-category]').isVisible()), 'a click outside did not close Tools');
const cats0 = await p.locator('[data-testid=node-cat]').count();
await tool('add-category'); await p.waitForTimeout(500);
check(await p.locator('[data-testid=node-cat]').count() === cats0 + 1, 'Add category did not add a category');
check((await status()) === 'Unsaved changes', `status after a change: ${await status()}`);
check((await p.getAttribute('[data-testid=save-dataset]', 'class')).includes('primary') && !(await p.locator('[data-testid=save-dataset]').isDisabled()), 'Save is not highlighted with unsaved changes');
await p.click('[data-testid=save-dataset]');
await p.waitForFunction(() => document.querySelector('[data-testid=save-status]')?.textContent === 'Saved ✓', null, { timeout: 20000 }).catch(() => problems.push('status did not go back to "Saved ✓" after Save'));
check(!(await p.getAttribute('[data-testid=save-dataset]', 'class')).includes('primary'), 'Save still highlighted after saving');

// ---- AI pill dropdown screenshot, More: Download JSON, Prepare for offline, Log out
await p.click('[data-testid=admin-ai-pill]'); await p.screenshot({ path: OUT + 'admin-38-ai-panel.png' }); await p.keyboard.press('Escape');
await p.click('[data-testid=admin-more]');
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 5000 }).catch(() => null), p.click('[data-testid=download-json]')]);
check(dl?.suggestedFilename() === 'dataset.json', 'Download JSON did not download dataset.json');
await p.click('[data-testid=admin-more]');
const off = p.locator('[data-testid=prepare-offline]');
check(await off.isVisible() && /Prepare for offline|Offline ready ✓/.test((await off.textContent()) ?? ''), `offline item: ${await off.textContent()}`);
notes.push(`offline item: "${await off.textContent()}"${(await off.isDisabled()) ? ' (disabled in dev; works on the built site, see tests/offline.mjs)' : ''}`);
await p.click('[data-testid=logout]');
check(await p.waitForSelector('[data-testid=use-password], [data-testid=password]', { timeout: 8000 }).then(() => true, () => false), 'Log out did not return to the login');

await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('\nadmin bars ok');
