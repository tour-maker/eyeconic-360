// Layout rules on every screen size (390x844, 844x390, 768x1024, 1024x768, 1440x900), demo room and own photo:
// no sideways scroll, no button cut off by the screen, no two buttons on top of each other, touch targets at least
// 44 px on touch screens, the photo stays in view while the editor is open, the draw tools fit. BUG-REPORT.md #8-#11.
//   node tests/layout-rules.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP layout-rules: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const OUT = new URL('../test-output/layout/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const VPS = [['390x844', 390, 844, true], ['844x390', 844, 390, true], ['768x1024', 768, 1024, true], ['1024x768', 1024, 768, true], ['1440x900', 1440, 900, false]];
const b = await chromium.launch();

/** Visible buttons: their boxes, the hit area (a ::before that reaches past the button counts), cut-offs and overlaps. */
async function rules(p, where, touch) {
  const r = await p.evaluate(() => {
    const vw = innerWidth, vh = innerHeight, out = { wide: document.documentElement.scrollWidth > vw + 1, small: [], cut: [], overlap: [] };
    const scrollerOf = (e) => { for (let x = e.parentElement; x; x = x.parentElement) { const s = getComputedStyle(x); if (/(auto|scroll)/.test(s.overflowX + s.overflowY) && (x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 1)) return x; } return null; };
    const visible = (e) => { const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return false; const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const t = document.elementFromPoint(Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), Math.min(vh - 1, Math.max(0, r.top + r.height / 2))); return !!t && (e === t || e.contains(t) || t.contains(e)); };
    const name = (e) => e.dataset.testid || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 24) || e.className;
    const btns = [...document.querySelectorAll('button, a[href], input[type=range], [role=button]')].filter(visible);
    const boxes = btns.map((e) => {
      const r = e.getBoundingClientRect(), bs = getComputedStyle(e, '::before');
      let hw = r.width, hh = r.height;   // a transparent ::before that sticks out makes the tap area bigger
      if (bs.content !== 'none' && bs.position === 'absolute') { const i = (v) => -parseFloat(v) || 0; hw = Math.max(hw, r.width + i(bs.left) + i(bs.right)); hh = Math.max(hh, r.height + i(bs.top) + i(bs.bottom)); }
      return { e, r, hw, hh, n: name(e), sc: scrollerOf(e) };
    });
    for (const x of boxes) {
      if (Math.min(x.hw, x.hh) < 44) out.small.push(`${x.n} ${Math.round(x.hw)}x${Math.round(x.hh)}`);
      // cut off by the screen (a button in a scrolling strip may be partly out: you scroll to it)
      if (!x.sc && (x.r.left < -1 || x.r.top < -1 || x.r.right > vw + 1 || x.r.bottom > vh + 1)) out.cut.push(`${x.n} [${Math.round(x.r.left)},${Math.round(x.r.top)},${Math.round(x.r.right)},${Math.round(x.r.bottom)}]`);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], c = boxes[j];
      if (a.e.contains(c.e) || c.e.contains(a.e)) continue;
      const w = Math.min(a.r.right, c.r.right) - Math.max(a.r.left, c.r.left), h = Math.min(a.r.bottom, c.r.bottom) - Math.max(a.r.top, c.r.top);
      if (w > 4 && h > 4) out.overlap.push(`${a.n} / ${c.n}`);
    }
    return out;
  });
  check(!r.wide, `${where}: the page scrolls sideways`);
  check(!r.cut.length, `${where}: cut off: ${r.cut.join(', ')}`);
  check(!r.overlap.length, `${where}: buttons on top of each other: ${r.overlap.join(', ')}`);
  if (touch) check(!r.small.length, `${where}: touch targets under 44 px: ${r.small.join(', ')}`);
}
/** With the editor open: upright phones and tablets show it full screen (the photo is back when it closes); elsewhere the
 *  photo still shows beside it. */
async function photoInView(p, where) {
  const vw = p.viewportSize();
  if (vw.height > vw.width && vw.width < 1180) {
    const ed = await p.$eval('.editor', (e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right]; });
    check(Math.abs(ed[0]) <= 1 && Math.abs(ed[1] - vw.height) <= 1 && Math.abs(ed[2]) <= 1 && Math.abs(ed[3] - vw.width) <= 1, `${where}: the editor is not full screen (${ed.map(Math.round)})`);
    return;
  }
  const v = await p.evaluate(() => {
    const ph = document.querySelector('.photo').getBoundingClientRect(), ed = document.querySelector('.editor').getBoundingClientRect();
    const w = Math.max(0, Math.min(ph.right, ed.right) - Math.max(ph.left, ed.left)), h = Math.max(0, Math.min(ph.bottom, ed.bottom) - Math.max(ph.top, ed.top));
    const area = ph.width * ph.height; return { free: area ? 1 - (w * h) / area : 0, ph: Math.round(ph.height) };
  });
  check(v.free > 0.9 && v.ph >= 140, `${where}: the editor hides the photo (${Math.round(v.free * 100)} % free, photo ${v.ph} px high)`);
}

async function main() { for (const [n, w, h, touch] of VPS) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && w < 900 });
  await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await s(500);
  await rules(p, `${n} start`, touch);
  await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]'); await s(1200);
  await rules(p, `${n} room`, touch); await p.screenshot({ path: `${OUT}${n}-room.png` });
  await p.click('[data-testid=cat-wall]'); await p.waitForSelector('.editor .grid .tile'); await s(700);
  await rules(p, `${n} editor`, touch); await photoInView(p, `${n} editor`); await p.screenshot({ path: `${OUT}${n}-editor.png` });
  await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' }); await s(300);
  // the chooser of a category with several objects
  await p.click('[data-testid=cat-furniture]'); await p.waitForSelector('.editor'); await s(600);
  await rules(p, `${n} picker`, touch); await photoInView(p, `${n} picker`);
  await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' }); await s(300);
  await p.click('[data-testid=top-share]'); await p.waitForSelector('.qr svg'); await s(500);
  await rules(p, `${n} finish`, touch); await p.screenshot({ path: `${OUT}${n}-finish.png` });
  await p.click('[data-testid=finish-close]'); await s(400);
  // own photo: the draw tools fit and say what to draw around
  await ctx.close();
  const ctx2 = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && w < 900 });
  await stubLeads(ctx2); const q = await ctx2.newPage(); q.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await own(q, n, touch); await ctx2.close();
} }
async function own(p, n, touch) {
  const s = (ms) => p.waitForTimeout(ms);
  await p.goto(BASE + '/'); await details(p); await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]'); await s(900);
  await rules(p, `${n} own photo`, touch);
  await p.click('[data-testid=cat-floor]'); await p.waitForSelector('[data-testid=mark-sheet]');
  // AI off: the studio cannot find "all the floor" in an uploaded photo, so drawing is the main button and the sheet says the photo stays as it is (BUG-REPORT #19)
  check(/Draw around the floor/.test(await p.textContent('[data-testid=mark-one]')) && (await p.getAttribute('[data-testid=mark-one]', 'class')).includes('pri') && /photo stays as it is/.test(await p.textContent('[data-testid=mark-note]').catch(() => '')), `${n}: the floor sheet does not lead with drawing / explain "the whole room"`);
  await p.click('[data-testid=mark-one]'); await s(500);
  check(/Draw around the floor/.test(await p.textContent('[data-testid=draw-tip]').catch(() => '')), `${n}: the drawing hint does not say "Draw around the floor"`);
  check(!(await p.locator('[data-testid=prompt-open], [data-testid=tool-draw]').count()), `${n}: photo buttons still there while drawing`);
  await rules(p, `${n} drawing`, touch); await p.screenshot({ path: `${OUT}${n}-drawing.png` });
  notes.push(`${n}: checked start, room, editor, picker, finish, own photo, drawing`);
}
await main();
await b.close();
for (const m of notes) console.log('·', m);
if (problems.length) { console.log(`\n${problems.length} problems:`); for (const m of problems) console.log('✗', m); process.exitCode = 1; } else console.log('\nlayout rules: all passed');
