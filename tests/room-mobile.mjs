// The visitor app ported from eyeconic360-mobile-prototype.html, at 390x844 (and 844x390 landscape):
// details -> start -> choose a room -> size + theme -> room (versions, pins, Your designs, category bar) -> editor
// (breadcrumb, tiles, Save) -> undo toast -> compare (version pickers) -> describe a change -> your designs -> back popup
// -> finish (QR, WhatsApp, copy). Screenshots in screenshots/room-mobile/.
//   node tests/room-mobile.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../screenshots/room-mobile/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); };
const browser = await chromium.launch();
const shot = (p, n) => p.screenshot({ path: `${OUT}${n}.png` });
const visible = (p, sel) => p.locator(sel).first().isVisible().catch(() => false);
const text = (p, sel) => p.locator(sel).first().textContent();

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
const leads = await stubLeads(ctx);
const p = await ctx.newPage();
p.on('pageerror', (e) => fails.push(`page error: ${e.message}`));
await p.goto(BASE + '/');
await p.waitForSelector('[data-testid=details-form]');
await shot(p, '01-details');
// validation: one message line
await p.click('[data-testid=lead-continue]');
check((await text(p, '[data-testid=lead-error]'))?.includes('name'), 'no name error');
await details(p);
await shot(p, '02-start');
check(!(await p.locator('text=brochure').count()), 'brochure still offered');
check(await visible(p, '[data-testid=custom-card]'), 'no upload card');
await p.click('[data-testid=how-demo]');
await p.waitForSelector('.rooms .rc img');
check((await p.locator('.rooms .rc').count()) === 6, `rooms: ${await p.locator('.rooms .rc').count()} cards`);
const cols = await p.$$eval('.rooms .rc', (els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))).size);
check(cols === 2, `room columns ${cols}`);
await shot(p, '03-rooms');
await p.click('[data-testid=welcome-room-living-01]');
await p.waitForSelector('[data-testid=theme-royal]');
await p.click('[data-testid=size-large]');
await p.click('[data-testid=theme-royal]');
check((await text(p, '.note'))?.includes('Large size · Royal theme'), 'size/theme note');
await shot(p, '04-setup');
await p.click('[data-testid=open-room]');
await p.waitForSelector('[data-testid=composite]'); await p.waitForSelector('.pin'); await p.waitForTimeout(1200);

// room screen
check(await visible(p, '[data-testid=ver-2]'), 'no V2 (theme)');
check((await p.getAttribute('[data-testid=ver-2]', 'title')) === 'Royal', 'V2 is not Royal');
check((await p.getAttribute('[data-testid=ver-2]', 'class'))?.includes('on'), 'V2 not current');
check(Number(await text(p, '[data-testid=strip-count]')) > 0, 'theme changed nothing');
check((await p.locator('.pin.done').count()) > 0, 'no green pins after the theme');
check(!(await p.locator('text=More').count()), '"More" still in the category bar');
const catN = await p.locator('.catbar .cat').count();
check(catN >= 5, `only ${catN} categories`);
check(await p.$eval('.catbar', (e) => e.scrollWidth > e.clientWidth), 'category bar does not scroll');
check((await p.locator('.catbar .cat b').count()) > 0, 'no count badges');
const ph = await p.locator('.photo').boundingBox();
check(ph && ph.width >= 389, `photo not full width (${ph?.width})`);
await shot(p, '05-room');

// 44 px touch areas: the middle of a pin's or version button's edge + 8 px still hits it
const miss = await p.evaluate(() => [...document.querySelectorAll('.pin:not(.off), .vers button')].filter((e) => {
  const r = e.getBoundingClientRect(), cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const pts = e.classList.contains('pin') ? [[cx, cy - 21], [cx, cy + 21], [cx - 21, cy], [cx + 21, cy]] : [[cx, cy - 21], [cx, cy + 21], [r.x - 1.5, cy], [r.right + 1.5, cy]]; // version buttons: 44 tall, plus half the gap each side
  return !pts.every(([x, y]) => { const h = document.elementFromPoint(x, y); return h && (h === e || e.contains(h)); });
}).map((e) => `${e.className || 'button'} ${e.textContent} ${e.style.left || ''},${e.style.top || ''}`));
check(!miss.length, `touch area under 44 px: ${miss}`);
// editor: sofa
await p.click('[data-testid=hotspot-sofa-1]');
await p.waitForSelector('.editor');
check(await visible(p, '[data-testid=step-undo]'), 'no undo in editor');
check(await p.locator('.crumbs').count() === 1, 'no breadcrumb');
const tiles = await p.$$eval('.grid .tile', (els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))).size);
check(tiles === 2, `tile columns ${tiles}`);
const nmH = await p.$eval('.grid .tile .nm', (e) => e.getBoundingClientRect().height);
check(nmH < 24, `tile label not one line (${nmH})`);
await shot(p, '06-editor-type');
// walk every step: pick the first tile not already on, then next
for (let i = 0; i < 6; i++) {
  const step = await p.getAttribute('.grid', 'data-step');
  await p.locator('.grid .tile:not(.on)').first().click();
  await p.waitForTimeout(150);
  const next = p.locator('[data-testid=step-next]');
  if (await next.isEnabled()) { check(true, ''); await next.click(); await p.waitForTimeout(200); }
  else break;
  if (step === 'colour') break;
}
check((await p.getAttribute('.crumbs', 'class'))?.includes('ok'), 'breadcrumb not complete (no red ring)');
await shot(p, '07-editor-done');
const before = await p.$eval('[data-testid=composite]', (c) => c.toDataURL().length);
await p.click('[data-testid=panel-done]');
await p.waitForSelector('.editor', { state: 'detached' });
await p.waitForTimeout(800);
check(await visible(p, '[data-testid=undo-toast-btn]'), 'no undo toast after save');
check((await text(p, '[data-testid=undo-toast]'))?.includes('→'), 'toast text');
check(await visible(p, '[data-testid=ver-now]'), 'no "Now" after a change');
check(await visible(p, '[data-testid=ver-save]'), 'no "+ Save" after a change');
const after = await p.$eval('[data-testid=composite]', (c) => c.toDataURL().length);
check(before !== after, 'photo did not change after Save');
await shot(p, '08-saved');
// undo, then redo by saving again through the chip
await p.click('[data-testid=undo-toast-btn]'); await p.waitForTimeout(600);
check(!(await visible(p, '[data-testid=ver-now]')), 'undo did not go back to V2');
// close throws the draft away
await p.click('[data-testid=cat-floor]'); await p.waitForSelector('.editor');
await p.locator('.grid .tile:not(.on)').first().click();
await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' });
check(!(await visible(p, '[data-testid=ver-now]')), 'closing the editor kept the draft');
// a real change for compare: floor
await p.click('[data-testid=cat-floor]'); await p.waitForSelector('.editor');
for (let i = 0; i < 6; i++) {
  await p.locator('.grid .tile:not(.on)').first().click(); await p.waitForTimeout(120);
  if (await p.locator('[data-testid=panel-done]').isEnabled() && !(await p.locator('[data-testid=step-next]').isEnabled())) break;
  if (await p.locator('[data-testid=step-next]').isEnabled()) await p.click('[data-testid=step-next]');
}
await p.click('[data-testid=panel-done]'); await p.waitForSelector('.editor', { state: 'detached' }); await p.waitForTimeout(700);
// save as V3
await p.click('[data-testid=ver-save]'); await p.waitForTimeout(300);
check(await visible(p, '[data-testid=ver-3]'), 'no V3 after save');

// compare: V2 vs V3, never the same on both sides
await p.click('[data-testid=tool-compare]'); await p.waitForSelector('.cmpfull'); await p.waitForTimeout(1200);
const b = await p.inputValue('[data-testid=cmp-b]'), a = await p.inputValue('[data-testid=cmp-a]');
check(a !== b, 'same version both sides');
const disabledSame = await p.$eval('[data-testid=cmp-b]', (s, av) => [...s.options].find((o) => o.value === av)?.disabled, a);
check(disabledSame, 'after-version not disabled in before picker');
check((await p.locator('.cmpbox img').count()) === 2, 'compare images missing');
await shot(p, '09-compare');
await p.click('[data-testid=compare-close]'); await p.waitForTimeout(300);

// describe a change
await p.click('[data-testid=prompt-open]'); await p.waitForSelector('[data-testid=prompt-text]');
await p.fill('[data-testid=prompt-text]', 'Add a brass floor lamp');
await shot(p, '10-prompt');
await p.click('[data-testid=prompt-generate]'); await p.waitForTimeout(400);
check((await text(p, '.edits .row'))?.includes('brass'), 'request chip missing');

// your designs list: edit and remove
await p.click('[data-testid=design-all]'); await p.waitForSelector('[data-testid=design-sheet]');
await shot(p, '11-designs');
const rows = await p.locator('[data-testid^=dr-edit-]').count();
check(rows > 1, `designs list rows ${rows}`);
await p.locator('[data-testid^=dr-x-]').first().click(); await p.waitForTimeout(300);
check((await p.locator('[data-testid^=dr-edit-]').count()) === rows - 1, 'remove did not remove');
await p.locator('[data-testid^=dr-edit-]').first().click(); await p.waitForSelector('.editor');
await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' });

// back with changes: save / discard / keep editing
await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=leave-card]');
await shot(p, '12-back');
await p.click('[data-testid=leave-keep]'); await p.waitForTimeout(300);
check(await visible(p, '.vers'), 'keep editing left the room');

// finish
await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome]'); await p.waitForTimeout(500);
check(await p.locator('.qr svg').count() === 1, 'no QR');
check((await text(p, '[data-testid=design-link]'))?.startsWith('http'), 'no link');
const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-testid=share]')]);
check(pop.url().includes('919876543210'), `WhatsApp not to the client: ${pop.url().slice(0, 60)}`);
await pop.close();
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=save-image]')]);
const { statSync } = await import('node:fs');
check(dl.suggestedFilename().endsWith('.jpg') && statSync(await dl.path()).size > 50000, `save image: ${dl.suggestedFilename()}`);
await shot(p, '13-finish');
await p.waitForTimeout(1800);
check(leads.length > 0 && leads.at(-1).choices?.length > 0, 'lead not saved with choices');
await p.click('[data-testid=finish-close]'); await p.waitForTimeout(400);

// landscape keeps the room
await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(600);
const lp = await p.locator('.photo').boundingBox(), lc = await p.locator('.catbar').boundingBox();
check(lp && lc && lc.x > lp.x + lp.width - 2, 'landscape: categories not beside the photo');
await shot(p, '14-landscape');

// solid glass: no blur on the photo buttons
const p2 = await ctx.newPage();
await p2.goto(BASE + '/?glass=solid'); await p2.waitForTimeout(400);
check(await p2.evaluate(() => document.documentElement.dataset.glass) === 'solid', 'solid glass not set');
await p2.close();

await browser.close();
const real = fails.filter(Boolean);
if (real.length) { console.log('Problems:\n- ' + real.join('\n- ')); process.exit(1); }
console.log('room-mobile ok');
