// Every category button in every demo room, on a phone and a computer:
// the editor (or the object picker) opens with the right title, real pictures and no stuck loading; each object of a
// picker opens its own editor and closing it returns to the picker; type -> variant -> finish -> colour auto-advances
// with breadcrumbs, the back arrow and undo; the choice shows in Your designs with its picture and text; edit and
// remove work; the category badge counts the changed objects. Bugs found by this sweep: BUG-REPORT.md.
//   node tests/category-sweep.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP category-sweep: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/sweep/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const ORDER = ['type', 'variant', 'finish', 'colour'];
const b = await chromium.launch();
const rooms = ['living-01', 'kitchen-01', 'bedroom-01', 'bathroom-01'];

const SIZES = [['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
  ['phone-844x390', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }],
  ['tablet-768', { viewport: { width: 768, height: 1024 }, hasTouch: true }],
  ['tablet-1024', { viewport: { width: 1024, height: 768 }, hasTouch: true }],
  ['desktop-1440', { viewport: { width: 1440, height: 900 } }]];
const only = process.argv[3]?.split(',');   // optional: a few sizes, e.g. phone-390,desktop-1440
for (const [vp, opts] of SIZES.filter(([n]) => !only || only.includes(n))) {
  for (const roomId of rooms) {
    const n = `${vp} ${roomId}`;
    const ctx = await b.newContext({ serviceWorkers: 'block', ...opts });
    await stubLeads(ctx);
    const p = await ctx.newPage();
    const s = (ms) => p.waitForTimeout(ms);
    p.on('pageerror', (e) => problems.push(`${n}: page error ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 400 && /\.(webp|jpe?g|png|svg)(\?|$)/.test(r.url())) problems.push(`${n}: image ${r.status()} ${r.url().replace(BASE, '')}`); });
    await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]'); await p.waitForSelector('.rooms .rc img');
    await p.click(`[data-testid=welcome-room-${roomId}]`); await p.waitForSelector('[data-testid=open-room]'); await p.click('[data-testid=open-room]');
    await p.waitForSelector('[data-testid=composite]'); await s(1500);
    const st = () => p.evaluate(() => { const x = window.__agneya.store.getState(); return { choices: x.choices[x.roomId] ?? {}, sel: x.selectedId, chooser: x.chooser }; });
    // the room's objects per category, from the app's own data
    const map = await p.evaluate((rid) => {
      const x = window.__agneya.store.getState(), d = x.data; const out = {};
      for (const c of d.dataset.categories) out[c.id] = { name: c.name, objects: [] };
      const room = window.__agneya.room ?? null;
      return { out, room: !!room };
    }, roomId);
    const cats = await p.$$eval('.catbar [data-testid^=cat-]', (e) => e.map((x) => ({ id: x.dataset.testid.slice(4), name: x.textContent.replace(/\d+$/, '').trim() })));
    check(cats.length >= 3, `${n}: only ${cats.length} category buttons`);   // a demo room shows what its photo has (kitchen: floor, wall, ceiling, kitchen)
    for (const cat of cats) {
      const c = `${n} › ${cat.name}`;
      const btn = `[data-testid=cat-${cat.id}]`;
      await p.click(btn); await s(150);
      // the title right away and after the pictures arrive: the same (no flicker to another title)
      const t0 = await p.locator('.editor .top .title span').last().textContent().catch(() => null);
      await s(900);
      const toast = (await p.locator('.toast').allTextContents()).join(' | '); // an Undo message can show at the same time
      if (!(await p.locator('.editor').count())) { notes.push(`${c}: nothing to change here (${(toast ?? '').trim()})`); check(/No .* to change/.test(toast ?? ''), `${c}: button did nothing and said nothing`); continue; }
      const state = await p.getAttribute('.editor', 'data-state');
      const t1 = await p.locator('.editor .top .title span').last().textContent();
      check(t0 === null || t0 === t1, `${c}: title changed while opening ("${t0}" -> "${t1}")`);
      const objects = [];
      if (state === 'chooser') {
        check(t1 === cat.name, `${c}: picker title "${t1}"`);
        const ids = await p.$$eval('.editor [data-testid^=choose-]', (e) => e.map((x) => ({ id: x.dataset.testid.slice(7), label: x.querySelector('.nm')?.firstChild?.textContent ?? '' })));
        check(ids.length > 1, `${c}: picker with ${ids.length} objects`);
        const blank = await p.$$eval('.editor [data-testid^=choose-] img', (e) => e.filter((i) => !i.getAttribute('src') || !i.complete || !i.naturalWidth).length);
        check(blank === 0, `${c}: ${blank} blank picture(s) in the picker`);
        await p.screenshot({ path: `${OUT}${vp}-${roomId}-${cat.id}-picker.png` });
        for (const o of ids) {
          await p.click(`[data-testid=choose-${o.id}]`); await s(700);
          check(await p.getAttribute('.editor', 'data-state') === 'object', `${c} › ${o.label}: no editor`);
          const t = (await p.locator('.editor .top .title span').last().textContent())?.trim();
          check(t === o.label.trim(), `${c} › ${o.label}: editor title "${t}"`);
          // X closes to the room screen (the picker opens only from the category bar)
          await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' }).catch(() => problems.push(`${c} › ${o.label}: closing did not go back to the room`)); await s(300);
          objects.push(o);
          if (o !== ids[ids.length - 1]) { await p.click(btn); await s(600); }
        }
      } else {
        const oid = (await st()).sel;
        objects.push({ id: oid, label: t1 });
        await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' }); await s(300);
      }
      // walk the steps on each object: tiles have pictures, auto-advance, breadcrumbs, back arrow, undo
      for (const o of objects) {
        const co = `${c}${objects.length > 1 ? ` › ${o.label}` : ''}`;
        const before = (await st()).choices[o.id];
        await p.evaluate((id) => window.__agneya.store.getState().select(id), o.id); await p.waitForSelector('.editor .grid .tile'); await s(500);
        if (await p.locator('[data-testid=step-type]').count() && await p.locator('[data-testid=step-type]').isEnabled()) { await p.click('[data-testid=step-type]'); await s(300); }
        const steps = [];
        for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]:not(.out)').count(); i++) {
          const stp = await p.getAttribute('.editor .grid', 'data-step');
          steps.push(stp);
          await s(600);
          const bad = await p.$$eval('.editor .grid .tile', (e) => e.filter((t) => { const i = t.querySelector('img'); const sw = t.querySelector('.hexpic, .sw, [style*=background]'); const cv = t.querySelector('canvas'); // ready-made looks are drawn on a canvas
            const drawn = cv && cv.width > 0 && cv.getContext('2d').getImageData(cv.width / 2 | 0, cv.height / 2 | 0, 1, 1).data[3] > 0;
            return !(i ? i.complete && i.naturalWidth > 0 : sw || drawn); }).length);
          check(bad === 0, `${co}: ${bad} tile(s) without a picture on step ${stp}`);
          const names = await p.$$eval('.editor .grid .tile .nm', (e) => e.filter((x) => !x.textContent.trim()).length);
          check(names === 0, `${co}: ${names} tile(s) without a name on step ${stp}`);
          // each step shows its own pictures (BUG-REPORT.md #7): colours never mix pictures of different variants,
          // finishes are pictures of the chosen variant, not plain colour boxes
          if (stp === 'colour') {
            const vs = await p.$$eval('.editor .grid .tile .flat', (e) => [...new Set(e.map((x) => /previews\/[^/]+\/([^/]+)\/[^/"]+\.webp/.exec(x.getAttribute('style') ?? '')?.[1]).filter(Boolean))]);
            check(vs.length <= 1, `${co}: colour pictures from different variants: ${vs.join(', ')}`);
          }
          if (stp === 'finish') {
            const plain = await p.$$eval('.editor .grid .tile .flat', (e) => e.filter((x) => !/url\(/.test(x.getAttribute('style') ?? '')).length);
            check(plain === 0, `${co}: ${plain} finish tile(s) are a plain colour box`);
          }
          check(!(await p.locator('.editor .spin, .editor [aria-busy=true]').count()), `${co}: still loading on step ${stp}`);
          // the breadcrumb of this step is shown and current
          if (await p.locator(`[data-testid=step-${stp}]`).count()) check(/\bnow\b/.test(await p.getAttribute(`[data-testid=step-${stp}]`, 'class') ?? ''), `${co}: breadcrumb ${stp} not marked current`);
          // back arrow once, on the second step: goes back one step, then forward again
          if (i === 1 && await p.locator('[data-testid=step-back]').count()) {
            await p.click('[data-testid=step-back]'); await s(400);
            check(await p.getAttribute('.editor .grid', 'data-step') === steps[0], `${co}: back arrow did not go back to ${steps[0]}`);
            const on = p.locator('.editor .grid .tile.on');
            await ((await on.count()) ? on.first() : p.locator('.editor .grid .tile').first()).click(); await s(500);
            check(await p.getAttribute('.editor .grid', 'data-step') === stp, `${co}: picking again did not move on to ${stp}`);
          }
          const free = p.locator('.editor .grid .tile:not(.on):not([data-testid^=option-])');
          await ((await free.count()) ? free.first() : p.locator('.editor .grid .tile').first()).click(); await s(500);
        }
        check(steps.every((x, i) => i === 0 || ORDER.indexOf(x) > ORDER.indexOf(steps[i - 1])), `${co}: steps out of order ${steps.join('>')}`);
        await p.waitForSelector('.editor', { state: 'detached', timeout: 4000 }).catch(() => problems.push(`${co}: editor did not save and close after ${steps.join('>')}`));
        await s(500);
        const after = (await st()).choices[o.id];
        if (!check(after && JSON.stringify(after) !== JSON.stringify(before), `${co}: nothing saved after ${steps.join('>')}`)) continue;
        // Your designs: a row/chip with a picture and the category name; the badge counts this category's changed objects
        const row = vp.startsWith('phone') ? `[data-testid=chip-${o.id}]` : `[data-testid=el-edit-${o.id}]`;
        check(await p.locator(row).count() === 1, `${co}: not in Your designs`);
        const line = vp.startsWith('phone') ? await p.textContent(row) : await p.locator(row).locator('xpath=..').textContent();
        check(line?.includes(cat.name) || line?.includes(o.label), `${co}: Your designs line "${line?.trim()}" names neither ${cat.name} nor ${o.label}`);
        const pic = await p.locator(row).locator(vp.startsWith('phone') ? 'img, .hexpic' : 'xpath=..//img | ..//*[contains(@class,"hexpic")]').first().evaluate((e) => e.tagName === 'IMG' ? !!(e.complete && e.naturalWidth) : !!getComputedStyle(e).backgroundColor).catch(() => false);
        check(pic, `${co}: Your designs picture missing`);
        const changed = Object.keys((await st()).choices).filter((k) => objects.some((x) => x.id === k)).length;
        const badge = Number((await p.locator(`${btn} b`).textContent().catch(() => '0')) || 0);
        // objects of this category that the theme changed also count: the badge must be at least ours and match the app's own count
        check(badge >= 1 && badge >= Math.min(changed, objects.length), `${co}: badge ${badge}, changed ${changed}`);
        // undo puts back exactly what was there
        if (await p.locator('[data-testid=undo-toast-btn]').count()) {
          await p.click('[data-testid=undo-toast-btn]'); await s(500);
          check(JSON.stringify((await st()).choices[o.id]) === JSON.stringify(before), `${co}: undo did not restore the earlier choice`);
          await p.evaluate(() => window.__agneya.store.getState().redoStep()); await s(400);
        } else problems.push(`${co}: no Undo after saving`);
        // edit opens this object's editor at its last step; remove sends it back to the original
        await p.locator(row).first().click(); await s(600);
        check((await st()).sel === o.id && await p.locator('.editor[data-state=object]').count() === 1, `${co}: edit did not open its editor`);
        await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' }); await s(300);
        if (!vp.startsWith('phone')) {
          await p.click(`[data-testid=el-x-${o.id}]`); await s(500);
          check(!(await st()).choices[o.id], `${co}: remove did not remove`);
        }
      }
      // pending edits stay pending until Generate preview; drop them so each category starts clean
      if (await p.locator('[data-testid=discard]').count()) { await p.click('[data-testid=discard]'); await s(300); }
    }
    await p.screenshot({ path: `${OUT}${vp}-${roomId}-end.png` });
    await ctx.close();
  }
}
await b.close();
for (const m of notes) console.log('·', m);
if (problems.length) { console.log(`\n${problems.length} problems:`); for (const m of [...new Set(problems)]) console.log('✗', m); process.exitCode = 1; } else console.log('\nCategory sweep: all checks passed');
