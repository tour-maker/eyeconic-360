// The category editor (tap a category tile -> .editor) at full size:
//   phones (390x844 upright, 844x390 on its side): covers the whole screen, its header (close / back) at the top, the content
//   scrolls inside it while the header stays put. No half-height bottom sheet, no half-width drawer.
//   tablet on its side / computers (1024x768, 1440x900): fills the right column exactly, top to bottom.
//   node tests/editor-fullsize.mjs [port]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';

const arg = process.argv[2] ?? '4413';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const ED = '.editor:not(.out)';
const fails = [];
const near = (a, b) => Math.abs(a - b) <= 1;

const b = await chromium.launch();
try {
  for (const [W, H] of [[390, 844], [844, 390], [1024, 768], [1440, 900], [800, 600]]) {
    const tag = `${W}x${H}`, phone = Math.min(W, H) < 561;
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: W <= 1024, isMobile: W <= 1024 });
    await stubLeads(ctx);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => fails.push(`${tag}: page error ${e.message}`));
    await p.goto(BASE + '/');
    await details(p);
    await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
    await p.waitForSelector('[data-testid=names-continue]');
    await p.click('[data-testid=name-0-living-room]').catch(() => {});
    await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
    await p.waitForTimeout(600);
    // the right column, measured before the editor opens (its header block spans the column)
    const col = phone ? null : await p.evaluate(() => {
      const app = document.querySelector('#app').getBoundingClientRect(), t = document.querySelector('#app.room>.top').getBoundingClientRect();
      const ph = document.querySelector('#app.room>.photo').getBoundingClientRect();
      return { left: Math.max(t.left, ph.right), right: app.right, top: app.top, bottom: app.bottom };
    });
    const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    for (const c of cats) {
      const lbl = `${tag} ${c}`;
      await p.click(`[data-testid=cat-${c}]`);
      if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
      await p.waitForSelector(`${ED} [data-testid=panel-close]`, { timeout: 5000 });
      await p.waitForTimeout(500);   // the slide-in is over
      const m = await p.evaluate((sel) => {
        const e = document.querySelector(sel), r = e.getBoundingClientRect();
        const top = e.querySelector(':scope>.top').getBoundingClientRect();
        const close = e.querySelector('[data-testid=panel-close]').getBoundingClientRect();
        // the part that scrolls: the editor itself or a box inside it
        const boxes = [e, ...e.querySelectorAll('*')].filter((x) => /(auto|scroll)/.test(getComputedStyle(x).overflowY) && x.clientHeight > 40);
        const sc = boxes.find((x) => x.scrollHeight > x.clientHeight + 1) ?? boxes[0] ?? null;
        let headerAfter = null;
        if (sc) { sc.scrollTop = sc.scrollHeight; headerAfter = e.querySelector(':scope>.top').getBoundingClientRect().top; sc.scrollTop = 0; }
        return { r: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, top: { top: top.top, bottom: top.bottom }, close: { top: close.top, bottom: close.bottom, left: close.left, right: close.right },
          scroller: !!sc, scrolls: !!sc && sc.scrollHeight > sc.clientHeight + 1, headerAfter, vw: innerWidth, vh: innerHeight };
      }, ED);
      const bad = [];
      if (phone) {
        if (!near(m.r.left, 0) || !near(m.r.top, 0) || !near(m.r.right, m.vw) || !near(m.r.bottom, m.vh)) bad.push(`not full screen: ${JSON.stringify(m.r)} (screen ${m.vw}x${m.vh})`);
      } else if (!near(m.r.left, col.left) || !near(m.r.right, col.right) || !near(m.r.top, col.top) || !near(m.r.bottom, col.bottom)) {
        bad.push(`not the right column: ${JSON.stringify(m.r)} vs column ${JSON.stringify(col)}`);
      }
      if (!near(m.top.top, m.r.top) && m.top.top > m.r.top + 1) bad.push(`header not at the top (${m.top.top} vs ${m.r.top})`);
      if (m.close.top < 0 || m.close.bottom > m.vh || m.close.right > m.vw) bad.push('close button off screen');
      if (!m.scroller) bad.push('no scrolling content box');
      if (m.headerAfter != null && !near(m.headerAfter, m.top.top)) bad.push(`header moved when the content scrolled (${m.top.top} -> ${m.headerAfter})`);
      if (bad.length) fails.push(`${lbl}: ${bad.join('; ')}`);
      console.log(`${bad.length ? 'FAIL' : 'ok  '} ${lbl} ${Math.round(m.r.left)},${Math.round(m.r.top)} -> ${Math.round(m.r.right)},${Math.round(m.r.bottom)}${m.scrolls ? ' (scrolls)' : ''}`);
      await p.click(`${ED} [data-testid=panel-close]`);
      await p.waitForSelector(ED, { state: 'detached' }).catch(() => {});
    }
    await ctx.close();
  }
} catch (e) {
  fails.push(`flow: ${e.message.split('\n')[0]}`);
} finally {
  await b.close();
}
if (fails.length) { console.log(`\n${fails.length} failed:\n` + fails.map((f) => ' - ' + f).join('\n')); process.exit(1); }
console.log('\nPASS editor-fullsize');
