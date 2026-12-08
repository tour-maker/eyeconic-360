// Rotate mid-flow (phone and tablet): choices, the open editor, its step and scroll must survive. Usage: node tests/rotate.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, toRooms, openRoom } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP rotate: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const b = await chromium.launch(); const problems = []; const notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
for (const [w, h] of [[390, 844], [768, 1024]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, serviceWorkers: 'block' });
  await stubLeads(ctx); const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${w}: ${e.message}`));
  await p.goto(BASE + '/'); await toRooms(p);
  await openRoom(p); await p.waitForTimeout(900);
  await p.evaluate(() => window.__agneya.store.getState().select('floor-1')); await p.waitForSelector('.editor .grid .tile');
  await p.click('[data-testid=type-marble]'); await p.waitForTimeout(300);
  await p.waitForTimeout(300);
  await p.$eval('.grid', (e) => e.scrollTo(0, 120)); await p.waitForTimeout(200);
  const before = await p.evaluate(() => { const s = window.__agneya.store.getState(); return { sel: s.selectedId, step: document.querySelector('.crumbs .now')?.dataset.testid, top: document.querySelector('.grid').scrollTop, ch: JSON.stringify(s.choices), mounts: window.__eyeMounts ?? null }; });
  const marker = await p.evaluate(() => { document.querySelector('[data-testid=panel]').__keep = 1; document.querySelector('[data-testid=composite]').__keep = 1; return 1; });
  for (const [vw, vh] of [[h, w], [w, h]]) {
    await p.setViewportSize({ width: vw, height: vh }); await p.waitForTimeout(700);
    const after = await p.evaluate(() => { const s = window.__agneya.store.getState(); const pn = document.querySelector('[data-testid=panel]'); return { sel: s.selectedId, step: document.querySelector('.crumbs .now')?.dataset.testid, top: document.querySelector('.grid').scrollTop, ch: JSON.stringify(s.choices), same: pn.__keep === 1 && document.querySelector('[data-testid=composite]').__keep === 1, open: String(!!pn), sw: document.documentElement.scrollWidth, iw: innerWidth };});
    const tag = `${w}x${h} -> ${vw}x${vh}`;
    check(after.sel === before.sel && after.open === 'true', `${tag}: panel closed or other object`);
    check(after.step === before.step, `${tag}: step ${before.step} -> ${after.step}`);
    check(after.ch === before.ch, `${tag}: choices changed`);
    check(after.same, `${tag}: panel or photo was rebuilt`);
    // the tiles keep their place where the new size still scrolls that far (a taller grid can show them all)
    const room = await p.$eval('.grid', (g) => g.scrollHeight - g.clientHeight);
    check(Math.abs(after.top - Math.min(before.top, room)) < 2, `${tag}: scroll ${before.top} -> ${after.top} (room ${room})`);
    check(after.sw <= after.iw + 1, `${tag}: page wider than screen`);
    const fit = await p.evaluate(() => { const i = document.querySelector('[data-testid=composite]'); const f = i.getBoundingClientRect(); /* the photo itself (phones crop it in the frame on purpose) */ return Math.abs(f.width / f.height - (i.naturalWidth || i.width) / (i.naturalHeight || i.height)); });
    check(fit < 0.02, `${tag}: photo shape off by ${fit.toFixed(3)}`);
    notes.push(`${tag}: kept ${after.step}, scroll ${after.top}, editor open`);
  }
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
console.log(problems.length ? 'Problems:\n- ' + problems.join('\n- ') : 'All rotation checks passed'); if (problems.length) process.exitCode = 1;
