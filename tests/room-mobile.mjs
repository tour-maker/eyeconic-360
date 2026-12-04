// Mobile room screen at 390x844 (and 844x390): first view, ready looks, undo toast, goes well with, the "Your design"
// strip and sheet (edit / remove), drag-to-compare, no prices for visitors. Screenshots in screenshots/room-mobile/.
//   node tests/room-mobile.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';
import { stubLeads, toRooms } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../screenshots/room-mobile/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); };
const browser = await chromium.launch();

async function room(w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await stubLeads(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => fails.push(`${w}x${h} page error: ${e.message}`));
  await p.goto(BASE + '/'); await toRooms(p);
  await p.click('[data-testid=welcome-room-living-01]');
  await p.waitForSelector('[data-testid=composite]'); await p.waitForSelector('.pin'); await p.waitForTimeout(900);
  return { ctx, p };
}
const box = (p, sel) => p.locator(sel).first().boundingBox();
const visible = (p, sel) => p.locator(sel).first().isVisible().catch(() => false);
const under44 = (p) => p.$$eval('.dock-item, .strip, .dr-btn, .undo-toast button, .goes-item, .tool, .pin, .fab-back button, .island, .design-actions .btn', (els) =>
  els.filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && e.checkVisibility?.() !== false && (r.width < 43.5 || r.height < 43.5); }).map((e) => `${e.className} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));

// ---------- portrait 390x844 ----------
{
  const { ctx, p } = await room(390, 844);
  // 1. first view
  const f = await box(p, '.frame');
  check(f && f.y + f.height >= 844 * 0.5 && f.y + f.height <= 844 * 0.66, `photo bottom at ${f && Math.round(f.y + f.height)} (want ~60% of 844)`);
  check(f && f.width >= 360, `photo width ${f?.width}`);
  check(await visible(p, '.fab-back button'), 'no back button');
  check(await visible(p, '[data-testid=island]'), 'no island');
  check(await visible(p, '[data-testid=tool-compare]'), 'no compare button on the photo');
  check((await p.textContent('[data-testid=side-hint]'))?.includes('Tap a red dot, or pick a category below'), 'hint text');
  check(await visible(p, '[data-testid=prompt]'), 'no prompt box');
  const pins = await p.locator('.pin:not(.off)').count();
  check(pins >= 6, `${pins} pins`);
  const cats = await p.$$eval('.dock [data-testid^=cat-]', (els) => els.filter((e) => e.checkVisibility()).map((e) => e.dataset.testid));
  check(cats.length === 4, `dock shows ${cats.length} categories: ${cats}`);
  check(await visible(p, '[data-testid=dock-more]'), 'no More in the dock');
  const looks = await p.$$eval('.dock [data-testid^=look-]', (els) => els.map((e) => e.textContent));
  check(looks.join() === 'Modern,Royal,Minimal,Warm', `looks ${looks}`);
  const dock = await box(p, '[data-testid=dock]');
  check(dock && dock.y + dock.height > 844 - 40, `dock not at the bottom (${dock && Math.round(dock.y + dock.height)})`);
  check((await under44(p)).length === 0, `under 44 px: ${await under44(p)}`);
  await p.screenshot({ path: OUT + '390x844-1-first.png' });
  // More opens every category
  await p.tap('[data-testid=dock-more]'); await p.waitForTimeout(300);
  check(await p.locator('[data-testid=more-sheet] .dock-item').count() >= 5, 'More sheet lists the categories');
  await p.screenshot({ path: OUT + '390x844-2-more.png' });
  await p.tap('[data-testid=more-sheet] [aria-label=Close]'); await p.waitForTimeout(250);

  // 2. a change: pin green with a tick, island message, strip, dock dot, undo toast
  await p.tap('[data-testid=hotspot-floor-1]'); await p.waitForTimeout(500);
  await p.tap('[data-testid=step-type]'); await p.waitForTimeout(250);
  await p.tap('[data-testid=type-marble]'); await p.waitForTimeout(300);
  await p.tap('[data-testid=variant-italian]'); await p.waitForTimeout(150);
  const msg = await p.textContent('[data-testid=island-msg]');
  check(/Floor → Italian marble/.test(msg), `island says "${msg}"`);
  check(await visible(p, '[data-testid=undo-toast]') && (await p.textContent('[data-testid=undo-toast]')).includes('Floor changed'), 'undo toast after a change');
  check(!(await p.locator('[data-testid=specs]').allTextContents()).join(' ').includes('₹'), 'a price shows on an option card');
  // goes well with (Italian marble has rules)
  check(await visible(p, '[data-testid=goes-with]'), 'no "Goes well with" after choosing Italian marble');
  await p.screenshot({ path: OUT + '390x844-3-panel-goes.png' });
  await p.tap('[data-testid=goes-wall]'); await p.waitForTimeout(400);
  const ch = await p.evaluate(() => window.__agneya.store.getState().choices['living-01']);
  check(ch['wall-1']?.type === undefined && ch['wall-1']?.variant === 'satin' && ch['wall-1']?.colour === 'greige', `goes-with wall: ${JSON.stringify(ch['wall-1'])}`);
  await p.tap('[data-testid=panel-done]'); await p.waitForTimeout(500);
  check(await p.locator('[data-testid=hotspot-floor-1].changed').count() === 1, 'floor pin not marked changed');
  const green = await p.$eval('[data-testid=hotspot-floor-1] .pin-dot', (e) => getComputedStyle(e).backgroundColor);
  check(green === 'rgb(134, 186, 58)', `changed pin colour ${green}`);
  check(await visible(p, '[data-testid=design-strip]'), 'no Your design strip');
  check((await p.textContent('[data-testid=strip-count]')) === '2', `strip count ${await p.textContent('[data-testid=strip-count]')}`);
  check(await p.locator('[data-testid=cat-floor].changed').count() === 1 && await p.locator('[data-testid=cat-wall].changed').count() === 1, 'dock dots on changed categories');
  await p.screenshot({ path: OUT + '390x844-4-changed.png' });
  // undo toast undoes the last change (the wall)
  await p.tap('[data-testid=hotspot-wall-1]'); await p.waitForTimeout(400);
  await p.tap('[data-testid=step-colour]'); await p.waitForTimeout(200);
  await p.tap('[data-testid=colour-charcoal]'); await p.waitForTimeout(150);
  await p.tap('[data-testid=undo-toast-btn]'); await p.waitForTimeout(300);
  check((await p.evaluate(() => window.__agneya.store.getState().choices['living-01']['wall-1']?.colour)) === 'greige', 'undo toast did not undo');
  await p.tap('[data-testid=panel-done]'); await p.waitForTimeout(400);

  // 3. the "Your design" sheet: list, edit, remove, request, buttons
  await p.fill('[data-testid=prompt-text]', 'Add a brass floor lamp'); await p.tap('[data-testid=prompt-generate]'); await p.waitForTimeout(300);
  await p.tap('[data-testid=design-strip]'); await p.waitForTimeout(350);
  check((await p.textContent('#design-title')) === 'Your design (3)', `sheet title ${await p.textContent('#design-title')}`);
  const row = await p.textContent('[data-testid=dr-floor-1]');
  check(row.includes('Floor') && row.includes('Marble · Italian'), `floor row "${row}"`);
  check(await p.locator('[data-testid=dr-floor-1] img, [data-testid=dr-floor-1] i').count() === 1, 'row has no picture');
  check((await p.textContent('[data-testid=dr-req-0]')).includes('brass floor lamp'), 'request not listed');
  check(await visible(p, '[data-testid=design-compare]') && await visible(p, '[data-testid=tool-save]'), 'Compare / Take home buttons');
  check(!(await p.textContent('[data-testid=design-sheet]')).includes('₹'), 'price in Your design');
  check((await under44(p)).length === 0, `under 44 px in the sheet: ${await under44(p)}`);
  await p.screenshot({ path: OUT + '390x844-5-your-design.png' });
  await p.tap('[data-testid=dr-x-wall-1]'); await p.waitForTimeout(300);
  check(!(await p.evaluate(() => window.__agneya.store.getState().choices['living-01']['wall-1'])), 'x did not remove the wall');
  await p.tap('[data-testid=dr-edit-floor-1]'); await p.waitForTimeout(500);
  check(await p.locator('[data-testid=panel][data-open=true]').count() === 1, 'edit did not open the panel');
  check(await p.getAttribute('[data-testid=step-variant]', 'aria-current') === 'step', 'edit did not open at the variant step');
  await p.tap('[data-testid=panel-done]'); await p.waitForTimeout(400);

  // ready looks
  await p.tap('[data-testid=look-royal]'); await p.waitForTimeout(150);
  check((await p.textContent('[data-testid=island-msg]')).includes('Look: Royal'), `island after look: ${await p.textContent('[data-testid=island-msg]')}`);
  await p.waitForTimeout(500);
  const rc = await p.evaluate(() => window.__agneya.store.getState().choices['living-01']);
  check(rc['sofa-1']?.variant === 'chesterfield' && rc['curtains-1']?.variant === 'blackout' && rc['floor-1']?.type === 'marble' && rc['ceiling-1']?.variant === 'coffered' && rc['wall-1']?.type === 'panelling', `Royal look: ${JSON.stringify(rc)}`);
  check(await p.locator('[data-testid=look-royal][aria-pressed=true]').count() === 1, 'Royal not shown as on');
  await p.screenshot({ path: OUT + '390x844-6-look-royal.png' });
  // change a single item: the look is no longer "on", the rest stays
  await p.tap('[data-testid=hotspot-sofa-1]'); await p.waitForTimeout(400);
  await p.tap('[data-testid=step-colour]'); await p.waitForTimeout(200);
  const sofaCol = await p.$$eval('[data-testid^=colour-]:not([aria-pressed=true])', (els) => els.map((e) => e.dataset.testid).find((t) => !/goes|list|prompt|section|title|count/.test(t)));
  await p.tap(`[data-testid=${sofaCol}]`); await p.waitForTimeout(300);
  await p.tap('[data-testid=panel-done]'); await p.waitForTimeout(400);
  check(await p.locator('[data-testid=look-royal][aria-pressed=true]').count() === 0, 'look still on after an edit');
  check((await p.evaluate(() => window.__agneya.store.getState().choices['living-01']['curtains-1']?.variant)) === 'blackout', 'editing one item undid the look');
  // undo the whole look in one step
  await p.tap('[data-testid=look-modern]'); await p.waitForTimeout(150);
  await p.tap('[data-testid=undo-toast-btn]'); await p.waitForTimeout(300);
  check((await p.evaluate(() => window.__agneya.store.getState().choices['living-01']['sofa-1']?.colour)) === sofaCol.slice(7), 'look undo is not one step');

  // 4. drag-to-compare: hold the compare button and slide on the photo
  const cb = await box(p, '[data-testid=tool-compare]');
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', cb.x + 22, cb.y + 22);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', cb.x + 22 - i * 30, cb.y + 22 + i * 10); await p.waitForTimeout(30); }
  check(await visible(p, '[data-testid=compare-ui]'), 'sliding did not show the compare line');
  const line = await p.$eval('.compare-line', (e) => parseFloat(e.style.left));
  const fr = await box(p, '.frame');
  const want = ((cb.x + 22 - 240) - fr.x) / fr.width * 100;
  check(Math.abs(line - want) < 4, `line at ${line}% (finger at ${Math.round(want)}%)`);
  await p.screenshot({ path: OUT + '390x844-7-drag-compare.png' });
  await touch('touchEnd'); await p.waitForTimeout(300);
  check(!(await visible(p, '[data-testid=compare-ui]')), 'compare stays on after letting go');
  // photo swipes sideways at zoom 1
  const before = await p.evaluate(() => document.querySelector('.world').style.transform);
  await touch('touchStart', 200, 300); for (let i = 1; i <= 6; i++) { await touch('touchMove', 200 + i * 20, 300); await p.waitForTimeout(20); } await touch('touchEnd');
  await p.waitForTimeout(200);
  check(before !== await p.evaluate(() => document.querySelector('.world').style.transform), 'photo does not swipe sideways');
  await ctx.close();
}

// ---------- landscape 844x390 ----------
{
  const { ctx, p } = await room(844, 390);
  check(await visible(p, '[data-testid=look-modern]'), 'landscape: no looks');
  const cats = await p.$$eval('.dock [data-testid^=cat-]', (els) => els.filter((e) => e.checkVisibility()).length);
  check(cats >= 5, `landscape shows ${cats} categories`);
  const f = await box(p, '.frame'); const img = await p.evaluate(() => [1600, 1200]);
  check(f && Math.abs(f.width / f.height - img[0] / img[1]) < 0.03, 'landscape photo is not the whole photo');
  await p.screenshot({ path: OUT + '844x390-1-first.png' });
  await p.tap('[data-testid=look-warm]'); await p.waitForTimeout(800);
  await p.tap('[data-testid=design-strip]'); await p.waitForTimeout(400);
  check(await visible(p, '[data-testid=design-sheet]'), 'landscape: no Your design sheet');
  await p.screenshot({ path: OUT + '844x390-2-your-design.png' });
  check((await under44(p)).length === 0, `landscape under 44 px: ${await under44(p)}`);
  await ctx.close();
}
// ---------- slow devices: solid glass (forced here; on a real device it switches on low memory / low frame rate) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await stubLeads(ctx);
  const p = await ctx.newPage();
  await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=details-form]');
  const auto = await p.evaluate(() => window.__agneya.glass?.mode);
  check(auto === 'blur', `fast test browser got ${auto} glass`);
  await p.goto(BASE + '/?glass=solid'); await toRooms(p);
  await p.click('[data-testid=welcome-room-living-01]'); await p.waitForSelector('.pin:not(.off)');
  const bf = await p.$$eval('.glass', (els) => els.map((e) => getComputedStyle(e).backdropFilter || getComputedStyle(e).webkitBackdropFilter));
  check(bf.length > 0 && bf.every((x) => !x || x === 'none'), `solid glass still blurs: ${bf}`);
  await p.screenshot({ path: OUT + '390x844-8-solid-glass.png' });
  await ctx.close();
}
await browser.close();
console.log(fails.length ? `FAIL (${fails.length})\n` + fails.join('\n') : 'room-mobile ok');
process.exit(fails.length ? 1 : 0);
