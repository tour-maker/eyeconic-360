// Rotate mid-flow (phone and tablet): choices, open panel, step and scroll must survive. Usage: node tests/rotate.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, toRooms, prep } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const b = await chromium.launch(); const problems = []; const notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
for (const [w, h] of [[390, 844], [768, 1024]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, serviceWorkers: 'block' });
  await stubLeads(ctx); const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${w}: ${e.message}`));
  await p.goto(BASE + '/'); await toRooms(p);
  await p.click('[data-testid=welcome-room-living-01]'); await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(900);
  await p.click('[data-testid=hotspot-floor-1]'); await p.waitForTimeout(600);
  await p.click('[data-testid=type-marble]'); await p.waitForTimeout(400);
  await prep(p, 'variant-?'); await p.waitForTimeout(300);
  await p.$eval('.panel-body', (e) => e.scrollTo(0, 120)); await p.waitForTimeout(200);
  const before = await p.evaluate(() => { const s = window.__agneya.store.getState(); return { sel: s.selectedId, step: document.querySelector('.stepbar .now')?.dataset.testid, top: document.querySelector('.panel-body').scrollTop, ch: JSON.stringify(s.choices), mounts: window.__eyeMounts ?? null }; });
  const marker = await p.evaluate(() => { document.querySelector('[data-testid=panel]').__keep = 1; document.querySelector('[data-testid=composite]').__keep = 1; return 1; });
  for (const [vw, vh] of [[h, w], [w, h]]) {
    await p.setViewportSize({ width: vw, height: vh }); await p.waitForTimeout(700);
    const after = await p.evaluate(() => { const s = window.__agneya.store.getState(); const pn = document.querySelector('[data-testid=panel]'); return { sel: s.selectedId, step: document.querySelector('.stepbar .now')?.dataset.testid, top: document.querySelector('.panel-body').scrollTop, ch: JSON.stringify(s.choices), same: pn.__keep === 1 && document.querySelector('[data-testid=composite]').__keep === 1, open: pn.dataset.open, sw: document.documentElement.scrollWidth, iw: innerWidth };});
    const tag = `${w}x${h} -> ${vw}x${vh}`;
    check(after.sel === before.sel && after.open === 'true', `${tag}: panel closed or other object`);
    check(after.step === before.step, `${tag}: step ${before.step} -> ${after.step}`);
    check(after.ch === before.ch, `${tag}: choices changed`);
    check(after.same, `${tag}: panel or photo was rebuilt`);
    check(Math.abs(after.top - before.top) < 2, `${tag}: scroll ${before.top} -> ${after.top}`);
    check(after.sw <= after.iw + 1, `${tag}: page wider than screen`);
    const fit = await p.evaluate(() => { const i = document.querySelector('[data-testid=composite]'); const f = i.getBoundingClientRect(); /* the photo itself (phones crop it in the frame on purpose) */ return Math.abs(f.width / f.height - (i.naturalWidth || i.width) / (i.naturalHeight || i.height)); });
    check(fit < 0.02, `${tag}: photo shape off by ${fit.toFixed(3)}`);
    notes.push(`${tag}: kept ${after.step}, scroll ${after.top}, panel open`);
  }
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
console.log(problems.length ? 'Problems:\n- ' + problems.join('\n- ') : 'All rotation checks passed'); if (problems.length) process.exitCode = 1;
