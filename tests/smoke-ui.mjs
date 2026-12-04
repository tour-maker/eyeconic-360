// Quick check at 390x844 and 1440x900: Preview button, icon-only photo buttons, the object picker window, 2-line tile
// names, and several uploaded photos with names.   node tests/smoke-ui.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../screenshots/', import.meta.url).pathname, FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${w}x${h}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
  await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-bedroom-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(1500);
  // photo buttons: icons only, 40 px, labelled
  for (const id of ['tool-compare', 'prompt-open']) {
    const bb = await p.locator(`[data-testid=${id}]`).boundingBox(), t = (await p.textContent(`[data-testid=${id}]`)).trim();
    check(Math.round(bb.width) === 40 && Math.round(bb.height) === 40 && !t && await p.getAttribute(`[data-testid=${id}]`, 'title'), `${n}: ${id} ${JSON.stringify(bb)} "${t}"`);
  }
  // Preview
  await p.click('[data-testid=ai-preview]'); await s(300);
  check((await p.textContent('.toast')).includes('AI preview is coming soon'), `${n}: no preview message`);
  // auto versions: Save makes the next version, Undo removes it, a change from an older version goes on top
  const vers = () => p.$$eval('.vers button', (e) => e.map((x) => x.textContent + (x.classList.contains('on') ? '*' : '')).join(' '));
  check(await vers() === 'V1 V2*' && !(await p.locator('[data-testid=ver-now], [data-testid=ver-save]').count()), `${n}: start ${await vers()}`);
  const pick = async () => { await p.evaluate(() => window.__agneya.store.getState().select('wall-1')); await p.waitForSelector('[data-state=object] .grid .tile'); await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await s(250); for (let k = 0; k < 6 && await p.locator('[data-testid=panel-done]').isDisabled(); k++) { await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await s(250); } await p.click('[data-testid=panel-done]'); await s(700); };
  await pick(); check(await vers() === 'V1 V2 V3*', `${n}: after save ${await vers()}`);
  await p.click('[data-testid=undo-toast-btn]'); await s(500); check(await vers() === 'V1 V2*', `${n}: after undo ${await vers()}`);
  await p.click('[data-testid=ver-1]'); await s(500); await pick(); check(await vers() === 'V1 V2 V3*', `${n}: change from V1 ${await vers()}`);
  await p.click('[data-testid=prompt-open]'); await p.fill('[data-testid=prompt-text]', 'Brass lamp'); await p.click('[data-testid=prompt-generate]'); await s(400);
  check(await vers() === 'V1 V2 V3 V4*', `${n}: after request ${await vers()}`);
  // a category with several objects: the picker window, then an object's editor, Back (close) returns
  const cats = await p.$$eval('.catbar [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid));
  let found = false;
  for (const c of cats) {
    await p.click(`[data-testid=${c}]`); await s(500);
    if (await p.locator('[data-state=chooser]').count()) { found = true; break; }
    if (await p.locator('[data-testid=panel-close]').count()) { await p.click('[data-testid=panel-close]'); await s(400); }
  }
  check(found, `${n}: no category with several objects`);
  if (found) {
    const tiles = await p.locator('[data-state=chooser] .tile').count();
    check(tiles >= 2 && await p.locator('[data-state=chooser].editor').count() === 1, `${n}: picker ${tiles} tiles`);
    if (w === 1440) { const e = await p.locator('.editor').boundingBox(); check(Math.round(e.width) === 420 && Math.round(e.x + e.width) === 1440, `${n}: picker not in the right column`); }
    await s(400); await p.screenshot({ path: `${OUT}ui-${n}-picker.png` });
    await p.locator('[data-state=chooser] .tile').first().click(); await p.waitForSelector('[data-state=object]');
    await p.click('[data-testid=panel-close]'); await s(500);
    check(await p.locator('[data-state=chooser]').count() === 1, `${n}: closing the editor did not return to the picker`);
    await p.click('[data-testid=panel-close]'); await s(400);
  }
  // tile names: full width, wrap instead of "…"
  await p.locator('.catbar [data-testid^=cat-]').first().click(); await s(300);
  if (await p.locator('[data-state=chooser]').count()) { await p.locator('[data-state=chooser] .tile').first().click(); }
  await p.waitForSelector('[data-state=object] .tile .nm');
  const nm = await p.$eval('[data-state=object] .tile', (t) => { const l = t.querySelector('.nm'), a = t.getBoundingClientRect(), c = l.getBoundingClientRect(); return { full: Math.abs(a.width - c.width) < 1, ws: getComputedStyle(l).whiteSpace }; });
  check(nm.full && nm.ws === 'normal', `${n}: tile name ${JSON.stringify(nm)}`);
  await p.click('[data-testid=panel-close]'); await s(400);
  // several photos, named, then switch
  await p.click('[data-testid=back]'); await s(300); check(!(await p.locator('[data-testid=leave-card]').count()) && await p.getAttribute('#app', 'data-screen') === 'setup', `${n}: Back did not just go back`);
  await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=how-demo]').catch(async () => { await details(p); });
  await p.setInputFiles('[data-testid=file-photo]', [FIX + 'phone-photo.jpg', FIX + 'marble-photo.jpg', FIX + 'phone-photo.jpg']);
  await p.waitForSelector('[data-testid=name-rooms]');
  check(await p.inputValue('[data-testid=name-0]') === 'Room 1' && await p.inputValue('[data-testid=name-2]') === 'Room 3', `${n}: default names`);
  await p.click('[data-testid=name-0-bedroom]'); await p.click('[data-testid=name-1-bedroom]'); await p.fill('[data-testid=name-2]', 'Guest bedroom');
  await s(300); if (w === 390) await p.screenshot({ path: `${OUT}ui-${n}-names.png` });
  await p.click('[data-testid=names-continue]'); await p.waitForSelector('[data-testid=tool-draw]'); await s(800);
  check((await p.textContent('.top .title')).includes('Bedroom'), `${n}: header ${await p.textContent('.top .title')}`);
  await p.click('[data-testid=room-switch]'); await p.waitForSelector('[data-testid=rooms-sheet]');
  const names = await p.$$eval('[data-testid=rooms-sheet] .lr b', (e) => e.map((x) => x.textContent));
  check(names.join('|') === 'Bedroom|Bedroom 2|Guest bedroom', `${n}: rooms ${names}`);
  await p.click('[data-testid=room-custom-3]'); await s(1200);
  check((await p.textContent('.top .title')).includes('Guest bedroom') && await p.evaluate(() => window.__agneya.store.getState().roomId) === 'custom-3', `${n}: switch failed`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('smoke ok');
