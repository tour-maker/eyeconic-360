// Each category keeps to itself: finishing the last step saves (toast with Undo) and closes to the room screen;
// a picker category (Furniture, Decor...) too: its picker opens only from the category bar; opening a category from the bar,
// a tap on the photo, a "Your designs" chip, Undo, X or Escape never shows another category's picker or editor.
// Demo rooms (living-01: Floor, Furniture x3; bedroom-01: Floor, Decor x2) and one uploaded photo, at 3 sizes.
//   node tests/categories-independent.mjs [baseUrl]      (uploads need tests/fixtures: see tests/make_fixtures.py)
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP categories-independent: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [], notes = [];
const b = await chromium.launch();
const SIZES = [['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
  ['tablet-768', { viewport: { width: 768, height: 1024 }, hasTouch: true }],
  ['desktop-1440', { viewport: { width: 1440, height: 900 } }]];

for (const [vp, opts] of SIZES) {
  let ctx, p, where = vp;
  // each part in a fresh browser context (a new visitor)
  const fresh = async () => {
    if (ctx) await ctx.close();
    ctx = await b.newContext({ serviceWorkers: 'block', ...opts });
    await stubLeads(ctx);
    p = await ctx.newPage();
    p.on('pageerror', (e) => problems.push(`${where}: page error ${e.message}`));
    await p.goto(BASE + '/'); await details(p);
  };
  const check = (ok, m) => { if (!ok) problems.push(`${where}: ${m}`); return ok; };
  const s = (ms) => p.waitForTimeout(ms);
  const st = () => p.evaluate(() => { const x = window.__agneya.store.getState(); return { sel: x.selectedId, chooser: x.chooser, choices: x.choices[x.roomId] ?? {}, toast: x.toast }; });
  const title = () => p.locator('.editor:not(.out) .top .title span').last().textContent({ timeout: 2000 }).catch(() => null);
  const state = () => p.getAttribute('.editor:not(.out)', 'data-state', { timeout: 500 }).catch(() => null);
  const pickerIds = () => p.$$eval('.editor [data-testid^=choose-]', (e) => e.map((x) => x.dataset.testid.slice(7)));
  const reachable = (sel) => p.evaluate((q) => { const el = document.querySelector(q); if (!el) return false; const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!at && el.contains(at); }, sel);
  // take a tile not chosen yet on every step (never a ready-made option) until the object editor is gone: a real change
  const complete = async () => {
    for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]:not(.out)').count(); i++) {
      const fresh = p.locator('.editor[data-state=object] .grid .tile:not(.on):not([data-testid^=option-])');
      await ((await fresh.count()) ? fresh : p.locator('.editor[data-state=object] .grid .tile')).first().click(); await s(600);
    }
    await s(700);
  };
  const atRoom = async (m) => {
    const x = await st();
    check(!(await p.locator('.editor').count()) && !x.sel && !x.chooser, `${m}: an editor is still open (${await title()}, sel=${x.sel}, chooser=${x.chooser})`);
  };
  const atPicker = async (cat, name, m) => {
    const x = await st();
    check((await state()) === 'chooser' && x.chooser === cat && !x.sel, `${m}: expected the ${name} picker, got ${await state()} "${await title()}" (chooser=${x.chooser}, sel=${x.sel})`);
    check((await title()) === name, `${m}: picker title "${await title()}"`);
  };
  const atEditor = async (oid, m) => {
    const x = await st();
    check((await state()) === 'object' && x.sel === oid, `${m}: expected the ${oid} editor, got ${await state()} "${await title()}" (sel=${x.sel})`);
  };
  const close = async () => { if (await p.locator('.editor:not(.out)').count()) { await p.click('.editor:not(.out) [data-testid=panel-close]'); await s(500); } };
  const openDemo = async (id) => {
    await fresh(); await p.click('[data-testid=how-demo]'); await p.waitForSelector('.rooms .rc img');
    await p.click(`[data-testid=welcome-room-${id}]`); await p.waitForSelector('[data-testid=open-room]'); await p.click('[data-testid=open-room]');
    await p.waitForSelector('[data-testid=composite]'); await s(1200);
  };
  // a point of the photo (fractions) that the stage reads as `oid`, tapped only when it is not covered
  const tapPhoto = async (fx, fy) => {
    const r = await p.$eval('.frame', (f) => { const b = f.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
    const x = r.x + fx * r.w, y = r.y + fy * r.h;
    const free = await p.evaluate(([x, y]) => { const at = document.elementFromPoint(x, y); return !!at && !at.closest('.editor') && !!at.closest('.frame'); }, [x, y]);
    if (free) await p.mouse.click(x, y);
    return free;
  };

  // ---- living-01: Floor (one object), Furniture (a picker of 3, with the sofa) ----
  where = `${vp} living-01`;
  await openDemo('living-01');
  await p.click('[data-testid=cat-floor]'); await s(600);
  await atEditor('floor-1', 'Floor opens its editor');
  await complete();
  await atRoom('after finishing Floor');
  check(!!(await st()).choices['floor-1'], 'Floor choice not saved');
  check(await p.locator('[data-testid=undo-toast-btn]').count() === 1, 'no toast with Undo after finishing Floor');
  await p.click('[data-testid=cat-furniture]'); await s(600);
  await atPicker('furniture', 'Furniture', 'Furniture opens');
  const furn = await pickerIds();
  check(furn.length >= 2 && !furn.includes('floor-1'), `Furniture picker shows ${furn.join(',')}`);
  const sofa = furn.find((o) => /sofa/.test(o)) ?? furn[0];
  await p.click(`[data-testid=choose-${sofa}]`); await s(600);
  await atEditor(sofa, 'a Furniture tile opens its object');
  await complete();
  await atRoom(`after finishing ${sofa}`);
  check(!!(await st()).choices[sofa], `${sofa} choice not saved`);
  check(await p.locator('[data-testid=undo-toast-btn]').count() === 1, `no toast with Undo after finishing ${sofa}`);
  await p.click('[data-testid=cat-furniture]'); await s(600);
  await atPicker('furniture', 'Furniture', 'Furniture re-opened from the bar');
  await close(); await atRoom('X on the Furniture picker');
  // Undo on the toast: takes the change back, opens nothing
  if (await p.locator('[data-testid=undo-toast-btn]').count()) { await p.click('[data-testid=undo-toast-btn]'); await s(500); await atRoom('Undo on the toast'); }
  // another category from the bar while the Furniture picker / a Furniture editor is open (where the bar can be reached)
  await p.click('[data-testid=cat-furniture]'); await s(600);
  if (await reachable('[data-testid=cat-floor]')) {
    await p.click('[data-testid=cat-floor]'); await s(600);
    await atEditor('floor-1', 'Floor from the bar over the Furniture picker');
    await complete();
    await atRoom('finishing Floor opened from the bar over the Furniture picker');
    await p.click('[data-testid=cat-furniture]'); await s(600);
    await p.click(`[data-testid=choose-${furn[furn.length - 1]}]`); await s(600);
    await p.click('[data-testid=cat-floor]'); await s(600);
    await atEditor('floor-1', 'Floor from the bar over a Furniture editor');
    await complete();
    await atRoom('finishing Floor opened from the bar over a Furniture editor');
  } else notes.push(`${vp}: the bar is covered while a picker is open`);
  // a tap on the floor in the photo while the Furniture picker is open
  if (!(await p.locator('.editor:not(.out)').count())) { await p.click('[data-testid=cat-furniture]'); await s(600); }
  if (await tapPhoto(0.04, 0.97)) {
    await s(600);
    if ((await st()).sel === 'floor-1') { await complete(); await atRoom('finishing Floor tapped on the photo over the Furniture picker'); }
    else notes.push(`${vp}: the photo tap selected ${(await st()).sel}`);
  } else notes.push(`${vp}: the photo is covered while a picker is open`);
  await close();
  // Escape on a picker: closes, opens nothing
  await p.click('[data-testid=cat-furniture]'); await s(600);
  await p.keyboard.press('Escape'); await s(500); await atRoom('Escape on the Furniture picker');
  // re-open Floor: its saved choice, crumbs filled; closing changes nothing
  const before = JSON.stringify((await st()).choices);
  await p.click('[data-testid=cat-floor]'); await s(600);
  await atEditor('floor-1', 'Floor re-opened');
  check((await p.getAttribute('[data-testid=current-choice]', 'data-complete')) === 'true', 'Floor re-opened without its choice (crumbs not filled)');
  const empty = await p.$$eval('[data-testid=current-choice] button .ct', (e) => e.filter((x) => /Choose$/.test(x.textContent)).length);
  check(empty === 0, `Floor re-opened with ${empty} empty crumbs`);
  await close(); await atRoom('X on the re-opened Floor');
  check(JSON.stringify((await st()).choices) === before, 're-opening Floor changed the design');
  // a chip / "Your designs" edit button for a Furniture object while the Furniture picker is open: back to the room
  const chip = await p.locator(`[data-testid=chip-floor-1]:visible, [data-testid=el-edit-floor-1]:visible`).count();
  if (chip) {
    await p.click('[data-testid=cat-furniture]'); await s(600);
    const sel = (await p.locator('[data-testid=el-edit-floor-1]:visible').count()) ? '[data-testid=el-edit-floor-1]' : '[data-testid=chip-floor-1]';
    if (await reachable(sel)) { await p.click(sel); await s(600); await atEditor('floor-1', 'Floor from Your designs over the Furniture picker'); await complete(); await atRoom('finishing Floor opened from Your designs over the Furniture picker'); }
    await close();
  }

  // ---- bedroom-01: Decor (a picker of 2), Floor ----
  where = `${vp} bedroom-01`;
  await openDemo('bedroom-01');
  await p.click('[data-testid=cat-artifacts]'); await s(600);
  await atPicker('artifacts', 'Decor', 'Decor opens');
  const decor = await pickerIds();
  check(decor.length >= 2 && !decor.includes('floor-1'), `Decor picker shows ${decor.join(',')}`);
  await p.click(`[data-testid=choose-${decor[0]}]`); await s(600);
  await complete();
  await atRoom(`after finishing ${decor[0]}`);
  await p.click('[data-testid=cat-artifacts]'); await s(600);
  await atPicker('artifacts', 'Decor', 'Decor re-opened from the bar');
  if (await reachable('[data-testid=cat-floor]')) {
    await p.click('[data-testid=cat-floor]'); await s(600);
    await atEditor('floor-1', 'Floor from the bar over the Decor picker');
    await complete();
    await atRoom('finishing Floor opened from the bar over the Decor picker (Decor must not come back)');
  } else { await close(); await p.click('[data-testid=cat-floor]'); await s(600); await complete(); await atRoom('after finishing Floor'); }
  await p.click('[data-testid=cat-floor]'); await s(600);
  await atEditor('floor-1', 'Floor re-opened');
  check((await p.getAttribute('[data-testid=current-choice]', 'data-complete')) === 'true', 'Floor re-opened without its choice');
  await close(); await atRoom('X on the re-opened Floor');

  // ---- an uploaded photo: whole-room choices per category ----
  where = `${vp} own photo`;
  await fresh(); await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]'); await s(900);
  const whole = async (cat) => {
    await p.click(`[data-testid=cat-${cat}]`); await p.waitForSelector('[data-testid=mark-sheet]'); await s(300);
    await p.click('[data-testid=mark-all]'); await s(600);
  };
  await whole('floor');
  const floorArea = (await st()).sel;
  check((await state()) === 'object' && /floor/i.test((await title()) ?? ''), `Floor area editor: "${await title()}"`);
  await complete();
  await atRoom('after finishing the whole floor');
  check(await p.locator('[data-testid=undo-toast-btn]').count() === 1, 'no toast with Undo after finishing the floor');
  await whole('wall');
  check(/wall/i.test((await title()) ?? '') && (await st()).sel !== floorArea, `Wall opened "${await title()}"`);
  await complete();
  await atRoom('after finishing the whole wall');
  await whole('floor');
  check((await st()).sel === floorArea, `Floor re-opened another area ${(await st()).sel}`);
  check((await p.getAttribute('[data-testid=current-choice]', 'data-complete')) === 'true', 'Floor re-opened without its choice');
  await close(); await atRoom('X on the re-opened floor');
  await p.keyboard.press('Escape'); await s(300); await atRoom('Escape on the room screen');
  await ctx.close();
}
await b.close();
for (const m of notes) console.log('·', m);
if (problems.length) { console.log(`\n${problems.length} problems:`); for (const m of problems) console.log('✗', m); process.exitCode = 1; } else console.log('\ncategories-independent: all passed');
