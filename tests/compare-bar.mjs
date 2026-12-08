// Compare (the before/after slider of the room screen): the Before / After version pickers sit in a bar ABOVE the picture,
// never on it or under it; both readable (font >= 11 px, fully in view) at 390x844 and 1440x900. No AI call.
//   node tests/compare-bar.mjs [port|baseUrl]        SHOTS=<dir> saves compare-bar-WxH.png
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4322';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers') ? r.fulfill({ json: { providers: [], ready: false, on: false } }) : r.fulfill({ json: { generations: [] } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=name-0-bedroom]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
  // two quick-preview versions (as Generate preview saves them)
  await p.evaluate(() => {
    const st = window.__agneya.store, rid = st.getState().roomId;
    st.setState((s) => ({ choices: { ...s.choices, [rid]: { 'area-x': { colour: 'a' } } } })); st.getState().saveVersion('Version 1');
    st.setState((s) => ({ choices: { ...s.choices, [rid]: { 'area-x': { colour: 'b' } } } })); st.getState().saveVersion('Version 2');
  });
  await p.waitForTimeout(400);
  const btn = p.locator('[data-testid=tool-compare]:visible, [data-testid=design-compare]:visible').first();
  if (!check(await btn.count(), `${tag}: no Compare button`)) { await ctx.close(); continue; }
  await btn.click(); await p.waitForSelector('[data-testid=compare-ui]'); await p.waitForTimeout(700);
  const g = await p.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
    const fs = (s) => parseFloat(getComputedStyle(document.querySelector(s)).fontSize);
    return { bar: r('[data-testid=cmp-bar]'), box: r('[data-testid=compare-ui] .cmpbox'), b: r('[data-testid=cmp-b]'), a: r('[data-testid=cmp-a]'),
      bLab: r('.cmpbar .vsel.b small'), fsPill: fs('[data-testid=cmp-b]'), fsLab: fs('.cmpbar .vsel.b small'), inBox: !!document.querySelector('.cmpbox [data-testid=cmp-b], .cmpbox [data-testid=cmp-a]'),
      textB: document.querySelector('.cmpbar .vsel.b')?.textContent, textA: document.querySelector('.cmpbar .vsel.a')?.textContent, vw: innerWidth, vh: innerHeight };
  });
  check(g.bar && g.box, `${tag}: bar or picture missing ${JSON.stringify(g)}`);
  if (g.bar && g.box) {
    check(!g.inBox, `${tag}: a version picker is still inside the picture`);
    check(g.bar.b <= g.box.t + 1, `${tag}: the bar is not above the picture (bar bottom ${g.bar.b}, picture top ${g.box.t})`);
    check(g.box.t - g.bar.b < 24, `${tag}: a big gap between the bar and the picture (${g.box.t - g.bar.b}px)`);
    for (const [k, r] of [['Before', g.b], ['After', g.a]]) check(r && r.l >= 0 && r.r <= g.vw + 1 && r.t >= 0 && r.b <= g.vh + 1 && r.b <= g.box.t + 1, `${tag}: ${k} picker not fully in view above the picture ${JSON.stringify(r)}`);
    check(g.b && g.a && g.b.r <= g.a.l, `${tag}: Before and After overlap`);
    check(g.fsPill >= 14 && g.fsLab >= 10.5, `${tag}: text too small (pill ${g.fsPill}px, label ${g.fsLab}px)`);
    check(/Before/.test(g.textB) && /After/.test(g.textA) && /V\d|Original|Now/.test(g.textB + g.textA), `${tag}: bar text "${g.textB}" / "${g.textA}"`);
    check(g.box.b <= g.vh + 1 && g.box.h > g.vh * 0.3, `${tag}: picture cut off or too small ${JSON.stringify(g.box)}`);
  }
  // the version menu still opens from the bar and picks
  await p.click('[data-testid=cmp-b]'); check(await p.waitForSelector('[data-testid=cmp-menu]', { timeout: 3000 }).catch(() => null), `${tag}: the version menu does not open`);
  await p.click('[data-testid=cmp-opt-0]').catch(() => problems.push(`${tag}: could not pick the Original`)); await p.waitForTimeout(300);
  check(await p.getAttribute('[data-testid=cmp-b]', 'data-value') === '0', `${tag}: picking a version from the bar failed`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/compare-bar-${W}x${H}.png` });
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL compare-bar:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('compare-bar: all passed (Before / After pickers in a bar above the picture at 390x844 and 1440x900)');
