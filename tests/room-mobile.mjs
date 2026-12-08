// The visitor app ported from eyeconic360-mobile-prototype.html, at 390x844 (and 844x390 landscape):
// details -> start -> choose a room -> size + theme -> room (versions, clean photo with no pins, Your designs, category bar) -> editor
// (breadcrumb, tiles, Save) -> undo toast -> compare (version pickers) -> describe a change -> your designs -> back popup
// -> finish (QR, WhatsApp, copy). Screenshots in test-output/room-mobile/.
//   node tests/room-mobile.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';
import { stubLeads, details, saved } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP room-mobile: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/room-mobile/', import.meta.url).pathname;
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
await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1200);

// room screen
// the starting look (photo + theme) is V1, and only V1; Compare waits for the first change
check(await p.locator('[data-testid^=ver-]').count() === 1, 'more than V1 on open');
check((await p.getAttribute('[data-testid=ver-1]', 'title')) === 'Royal', 'V1 is not the Royal theme');
check((await p.getAttribute('[data-testid=ver-1]', 'class'))?.includes('on'), 'V1 not current');
check(await p.locator('[data-testid=tool-compare]').count() === 0, 'Compare shows before any change');
check(Number(await text(p, '[data-testid=strip-count]')) > 0, 'theme changed nothing');
check(await p.locator('.pin, [data-testid^=hotspot-]').count() === 0, 'pins still on the photo');
check(!(await p.locator('text=More').count()), '"More" still in the category bar');
const catN = await p.locator('.catbar .cat').count();
check(catN >= 5, `only ${catN} categories`);
check(await p.$eval('.catbar', (e) => e.scrollWidth > e.clientWidth), 'category bar does not scroll');
check((await p.locator('.catbar .cat b').count()) > 0, 'no count badges');
const ph = await p.locator('.photo').boundingBox();
check(ph && ph.width >= 389, `photo not full width (${ph?.width})`);
await shot(p, '05-room');

// 44 px touch areas: the middle of a version button's edge + 8 px still hits it
const miss = await p.evaluate(() => [...document.querySelectorAll('.vers button')].filter((e) => {
  const r = e.getBoundingClientRect(), cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const pts = [[cx, cy - 21], [cx, cy + 21], [r.x - 1.5, cy], [r.right + 1.5, cy]]; // version buttons: 44 tall, plus half the gap each side
  return !pts.every(([x, y]) => { const h = document.elementFromPoint(x, y); return h && (h === e || e.contains(h)); });
}).map((e) => `${e.className || 'button'} ${e.textContent} ${e.style.left || ''},${e.style.top || ''}`));
check(!miss.length, `touch area under 44 px: ${miss}`);
// editor: sofa
await p.evaluate((id) => window.__agneya.store.getState().select(id), 'sofa-1');
await p.waitForSelector('.editor');
check(await visible(p, '[data-testid=step-undo]'), 'no undo in editor');
check(await p.locator('.crumbs').count() === 1, 'no breadcrumb');
const tiles = await p.$$eval('.grid .tile', (els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))).size);
check(tiles === 3, `tile columns ${tiles}`);   // 3 across on the full-screen editor
const nmH = await p.$eval('.grid .tile .nm', (e) => e.getBoundingClientRect().height);
check(nmH < 40, `tile label more than two lines (${nmH})`);
await shot(p, '06-editor-type');
// auto-advance: no Next or Save buttons; each pick moves on, the last one saves and closes
check(!(await p.locator('[data-testid=step-next], [data-testid=panel-done]').count()), 'Next / Save buttons still shown');
const before = await p.$eval('[data-testid=composite]', (c) => c.toDataURL().length);
await p.click('[data-testid=step-type]'); await p.waitForTimeout(300); // from the first step
const steps = [];
for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]:not(.out)').count(); i++) {
  steps.push(await p.getAttribute('.grid', 'data-step'));
  const free = p.locator('.grid .tile:not(.on):not([data-testid^=option-])');
  await ((await free.count()) ? free.first() : p.locator('.grid .tile.on').first()).click();
  await p.waitForTimeout(150); if (await p.locator('.grid .tile.on').count()) check(true, '');
  await p.waitForTimeout(350);
}
check(steps.length >= 2 && new Set(steps).size === steps.length, `steps did not advance: ${steps}`);
await p.waitForSelector('.editor', { state: 'detached' });
await p.waitForTimeout(800);
check(await visible(p, '[data-testid=undo-toast-btn]'), 'no undo toast after save');
check((await text(p, '[data-testid=undo-toast]'))?.includes('→'), 'toast text');
const vers = () => p.$$eval('.vers button', (e) => e.map((x) => x.textContent + (x.classList.contains('on') ? '*' : '')).join(' '));
// an edit is a pending change: no new version, the floating Generate preview shows the count
check(await vers() === 'V1*', `an edit made a version: ${await vers()}`);
check((await text(p, '[data-testid=generate]'))?.replace(/\s+/g, ' ').includes('· 1'), 'no "Generate preview · 1 change"');
check(await visible(p, '[data-testid=discard]'), 'no Discard next to Generate preview');
check(!(await p.locator('[data-testid=ver-now], [data-testid=ver-save]').count()), '"Now" or "+ Save" still shown');
const after = await p.$eval('[data-testid=composite]', (c) => c.toDataURL().length);
check(before !== after, 'photo did not change after Save');
await shot(p, '08-saved');
// undo takes back the pending change; nothing pending, nothing floating
await p.click('[data-testid=undo-toast-btn]'); await p.waitForTimeout(600);
check(await vers() === 'V1*' && !(await p.locator('[data-testid=generate]').count()), `undo: ${await vers()}, generate still shown`);
// an existing design opens at its last step with the choice ticked; tapping it again just closes
await p.click('[data-testid=cat-floor]'); await p.waitForSelector('.editor .grid .tile.on'); await p.waitForTimeout(300);
const lastStep = await p.getAttribute('.grid', 'data-step');
await p.locator('.grid .tile.on').first().click(); await p.waitForSelector('.editor', { state: 'detached' }); await p.waitForTimeout(400);
check(lastStep === 'colour' && await vers() === 'V1*', `same option: step ${lastStep}, ${await vers()}`);
// a change on an earlier step (breadcrumb), then close: thrown away
await p.click('[data-testid=cat-floor]'); await p.waitForSelector('.editor .grid .tile');
await p.click('[data-testid=step-type]'); await p.waitForTimeout(300);
await p.locator('.grid .tile:not(.on):not([data-testid^=option-])').first().click(); await p.waitForTimeout(500);
check(await p.getAttribute('.grid', 'data-step') !== 'type', 'did not move on after a pick');
await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' });
check(await vers() === 'V1*' && !(await p.locator('[data-testid=generate]').count()), `closing the editor left a change: ${await vers()}`);
// a real change for compare: floor
await p.click('[data-testid=cat-floor]'); await p.waitForSelector('.editor');
await p.locator('.grid .tile:not(.on)').first().click(); await saved(p); await p.waitForTimeout(300);
// Generate preview: the pending change becomes V2; undo can no longer delete it
check(await vers() === 'V1*', `Save made a version: ${await vers()}`);
await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached' }); await p.waitForTimeout(400);
check(await vers() === 'V1 V2*', `Generate preview did not make V2: ${await vers()}`);
await p.evaluate(() => window.__agneya.store.getState().undoStep()); await p.waitForTimeout(300);
check(await vers() === 'V1 V2*' && !(await p.locator('[data-testid=generate]').count()), `undo after Generate changed versions: ${await vers()}`);

// compare: V1 vs V2, never the same on both sides
await p.click('[data-testid=tool-compare]'); await p.waitForSelector('.cmpfull'); await p.waitForTimeout(1200);
const b = await p.getAttribute('[data-testid=cmp-b]', 'data-value'), a = await p.getAttribute('[data-testid=cmp-a]', 'data-value');
check(a !== b, 'same version both sides');
await p.click('[data-testid=cmp-b]'); await p.waitForSelector('[data-testid=cmp-menu]'); const disabledSame = await p.locator(`[data-testid=cmp-opt-${a}]`).isDisabled(); await p.keyboard.press('Escape'); await p.waitForTimeout(250);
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
check(await vers() === 'V1 V2*', `a request made a version: ${await vers()}`);

// your designs list: edit and remove
await p.click('[data-testid=design-all]'); await p.waitForSelector('[data-testid=design-sheet]');
await shot(p, '11-designs');
const rows = await p.locator('[data-testid^=dr-edit-]').count();
check(rows > 1, `designs list rows ${rows}`);
await p.locator('[data-testid^=dr-x-]').first().click(); await p.waitForTimeout(300);
check((await p.locator('[data-testid^=dr-edit-]').count()) === rows - 1, 'remove did not remove');
await p.locator('[data-testid^=dr-edit-]').first().click(); await p.waitForSelector('.editor');
await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' });

// the remove above is pending: Back asks Generate preview / Discard / Keep editing
check((await text(p, '[data-testid=generate]'))?.replace(/\s+/g, ' ').includes('· 1'), 'remove is not a pending change');
await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=leave]');
await shot(p, '12-leave');
await p.click('[data-testid=leave-keep]'); await p.waitForTimeout(400);
check(await p.getAttribute('#app', 'data-screen') === 'room', 'Keep editing left the room');
await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=leave]');
await p.click('[data-testid=leave-generate]'); await p.waitForTimeout(800);
check(await p.getAttribute('#app', 'data-screen') === 'setup', 'Generate preview did not then leave');
await p.evaluate(() => window.__agneya.store.setState({ screen: 'room' })); await p.waitForSelector('.vers'); await p.waitForTimeout(600);
check(await vers() === 'V1 V2 V3*', `versions after leaving with Generate: ${await vers()}`);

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
