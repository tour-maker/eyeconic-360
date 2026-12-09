// Item 5: Finish & share sits at the TOP of the room screen. Phones (390x844, 844x390): in the top bar next to the room
// name; tablet on its side and computers (1024x768, 1440x900): the top of the right column. The bottom category bar has
// no Finish tile. One button (data-testid=finish-share), 44 px tall, the header fits (back, room name, staff menu,
// Finish) without covering the name, and it opens the Finish sheet.
//   node tests/finish-top.mjs [port|baseUrl]        SHOTS=<dir> saves finish-top-WxH.png
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4414';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const SHOTS = process.env.SHOTS ?? '/private/tmp/claude-501/s/350086888454/scratchpad/finish-top/';
mkdirSync(SHOTS, { recursive: true });
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [W, H] of [[390, 844], [844, 390], [1024, 768], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 1180;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);

  const r = await p.evaluate(() => {
    const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
    const vis = [...document.querySelectorAll('[data-testid=finish-share]')].filter((e) => e.offsetParent);
    const fs = vis[0], top = document.querySelector('#app.room>.top'), photo = document.querySelector('#app.room>.photo');
    const title = top?.querySelector('.title span');
    const kids = top ? [...top.children].filter((e) => e.offsetParent).map((e) => ({ t: e.dataset.testid || e.className, ...box(e) })) : [];
    return { n: vis.length, inTop: !!fs?.closest('#app.room>.top'), fs: box(fs), top: box(top), photo: box(photo), title: box(title),
      titleCut: title ? title.scrollWidth > title.clientWidth + 1 : true, titleText: title?.textContent,
      kids, bar: document.querySelectorAll('[data-testid=finish-share-bar]').length,
      dockFinish: [...document.querySelectorAll('[data-testid=dock] button')].filter((e) => e.offsetParent && /finish/i.test(e.textContent)).length,
      name: fs?.getAttribute('aria-label'), staff: !!document.querySelector('[data-testid=top-share]') };
  });
  check(r.n === 1, `${tag}: ${r.n} visible Finish & share buttons (want 1)`);
  check(r.inTop, `${tag}: Finish & share is not in the top bar`);
  check(r.bar === 0 && r.dockFinish === 0, `${tag}: a Finish tile is still in the bottom bar`);
  check(r.fs && r.fs.h >= 44 && r.fs.w >= 44, `${tag}: Finish & share is ${Math.round(r.fs?.w)}x${Math.round(r.fs?.h)} (want 44 px at least)`);
  check(r.name === 'Finish & share', `${tag}: accessible name "${r.name}"`);
  if (r.fs) {
    check(r.fs.x >= 0 && r.fs.r <= W + 0.5 && r.fs.y >= 0 && r.fs.b <= H, `${tag}: Finish & share off screen`);
    // phones: the top band of the screen; side layout: the top of the right column
    const side = W >= 1024;
    if (side) check(r.fs.x >= r.photo.r - 1 && r.fs.y < 140, `${tag}: Finish & share not at the top of the right column (${JSON.stringify(r.fs)})`);
    else check(r.fs.b <= r.top.b + 0.5 && r.fs.y < (H < 500 ? 70 : 90), `${tag}: Finish & share not in the top bar (${JSON.stringify(r.fs)})`);
  }
  // the header fits: nothing out of the bar's column, nothing over the room name, the name not cut across
  for (const k of r.kids) check(k.x >= -0.5 && k.r <= W + 0.5 && k.x >= r.top.x - 0.5 && k.r <= r.top.r + 0.5, `${tag}: header item ${k.t} out of the bar`);
  if (r.title && r.fs) check(r.title.r <= r.fs.x + 0.5 || r.title.b <= r.fs.y + 0.5, `${tag}: Finish & share covers the room name`);
  check(!r.titleCut, `${tag}: room name "${r.titleText}" is cut across`);
  check(r.staff, `${tag}: the staff Finish (top-share) is missing`);
  await p.screenshot({ path: `${SHOTS}finish-top-${tag}.png` });
  await p.click('[data-testid=finish-share]');
  const ok = await p.waitForSelector('[data-testid=takehome]', { timeout: 4000 }).then(() => true, () => false);
  check(ok, `${tag}: Finish & share did not open the Finish sheet`);
  if (ok) await p.screenshot({ path: `${SHOTS}finish-top-${tag}-sheet.png` });
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL finish-top:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('finish-top: all passed (Finish & share at the top at 390x844, 844x390, 1024x768, 1440x900; no bottom-bar tile; opens the Finish sheet)');
