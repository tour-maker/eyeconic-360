// Layout quality of the whole app at 6 sizes (phone portrait + landscape, tablet portrait + landscape, laptop, desktop).
// Visits every studio screen (sign-in, staff home + menu, new-visitor details, start + History, upload naming sheet, room,
// the editor of every category in the dock, multi-compare results, Before/After compare, History sheet, Finish sheet,
// score sheet, shared view-only link) and the admin (Dataset list + canvas, Leads, Staff), and fails on:
//   - horizontal page scroll (documentElement.scrollWidth > innerWidth)
//   - elements outside the screen (a visible control or text sticking out left/right, or below the screen with nothing
//     that scrolls to it)
//   - overlapping controls (two buttons / links / inputs whose boxes intersect, neither inside the other)
//   - cut text (overflow hidden/clip, no text-overflow: ellipsis / line-clamp, and the text is wider/taller than its box)
//   - tap targets under 44 px on touch sizes (widths 390, 844, 768, 1024)
// Intentional horizontal scrollers (tab rows, chip strips, step crumbs) are in SCROLLERS below; things inside them may sit
// off screen. A short ALLOW list holds known, documented exceptions.
// Screenshots: ~/Downloads/test-photos/ui-check/<size>/<screen>.png, one contact sheet per size: contact-<size>.png.
//   node tests/layout-check.mjs [port|baseUrl]          ONLY=390x844,1440x900  SCREENS=room,finish  (optional filters)
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import sharp from '../web/node_modules/sharp/dist/index.mjs';
import { stubLeads, details } from './flow-util.mjs';

const arg = process.argv[2] ?? '4331';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const PW = process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const OUT = `${homedir()}/Downloads/test-photos/ui-check`;
// SIZES=390x844,1440x900 runs only those
const SIZES = process.env.SIZES ? process.env.SIZES.split(',').map((x) => x.split('x').map(Number)) : [[390, 844], [412, 915], [844, 390], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080]]
  .filter(([w, h]) => !process.env.ONLY || process.env.ONLY.split(',').includes(`${w}x${h}`));
const ONLY_SCREENS = process.env.SCREENS?.split(',');
const TOUCH_W = new Set([390, 844, 768, 1024]);

/** Intentional horizontal scrollers: children may sit outside the screen (scrolled), they are not "cut". */
const SCROLLERS = [
  '.crumbs',            // editor step crumbs (Type > Variant > Finish > Colour)
  '.cs-row',            // multi-compare results on a phone: one picture per screen, swipe (scroll-snap)
  '[data-testid=dock]', // the category dock (a chip strip)
  '.chips', '[data-testid=column-chips]', // chip rows (admin Dataset category chips)
  '.tabs', '.admin-tabs', '[role=tablist]', // tab rows
  '.vers',              // the room's version strip (V1 V2 … History)
  '.strip', '.vstrip',  // chip strips
];
/** Known exceptions (selector + why). Elements matching these are not checked. */
const ALLOW = [
  // the slider's range input covers the whole Before/After picture on purpose (drag anywhere)
  ['.cmpbox input[type=range]', 'Before/After slider: a full-picture drag area under the version pickers by design'],
  // a canvas (react-flow style) pans: its boxes may be anywhere, outside the screen too
  ['.canvas .node, .canvas [data-node], .canvas .rf-node', 'Dataset canvas boxes pan with the canvas'],
  // visually hidden file inputs / skip links
  ['input[type=file], input[hidden], .sr-only, .visually-hidden, .sr', 'hidden inputs and screen-reader-only labels'],
  // the admin Dataset canvas: the category column heads pan with the canvas (React Flow), so most sit off screen
  // Leads table pick boxes: 22 px boxes in a 44 px cell (a tap on the row opens the lead; a bigger native box looks broken)
  ['[data-testid=lead-pick], [data-testid=leads-all]', 'Admin Leads checkboxes (22 px box, 44 px cell)'],
  ['.column-heads, .react-flow__attribution', 'Admin canvas column heads pan with the canvas; React Flow attribution link'],
];

const problems = [];
const shots = new Map();   // size -> [{ name, path }]
const b = await chromium.launch();

/** The checks, run in the page. scope = a selector for the screen's root (default: the whole page). */
async function audit(p, scope, touch) {
  return p.evaluate(({ scope, touch, SCROLLERS, ALLOW }) => {
    const W = innerWidth, H = innerHeight, out = [];
    const root = (scope && document.querySelector(scope)) || document.body;
    const allowSel = ALLOW.map((a) => a[0]).join(',');
    const scrollSel = SCROLLERS.join(',');
    const name = (e) => {
      const id = e.dataset?.testid; if (id) return `[${id}]`;
      const t = (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
      return `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}${t ? ` "${t}"` : ''}`;
    };
    const visible = (e) => {
      if (!e.isConnected) return false;
      const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false;
      for (let a = e; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false;
        if (a.classList?.contains('out')) return false;   // leaving (animating out)
      }
      return true;
    };
    const scrollsY = (a) => { const s = getComputedStyle(a); return /(auto|scroll)/.test(s.overflowY) && a.scrollHeight > a.clientHeight + 1; };
    const scrollsX = (a) => { const s = getComputedStyle(a); return /(auto|scroll)/.test(s.overflowX) && a.scrollWidth > a.clientWidth + 1; };
    const inScroller = (e) => !!e.closest(scrollSel);
    const yScrollAncestor = (e) => { for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) if (scrollsY(a)) return a; return null; };
    const docScrolls = document.documentElement.scrollHeight > H + 1 && getComputedStyle(document.body).overflowY !== 'hidden' && getComputedStyle(document.documentElement).overflowY !== 'hidden';
    const allowed = (e) => allowSel && e.closest(allowSel);

    // 1. horizontal page scroll
    if (document.documentElement.scrollWidth > W + 1) out.push(`horizontal scroll: page is ${document.documentElement.scrollWidth}px wide (screen ${W})`);

    const PHOTOS = '.photo>img, .cmpbox img, [data-testid=compare-img], [data-testid=history-view] img, [data-testid=shared-page] .cmpbox img';
    // 1b. a sideways scroller that is not on the list: content cut off at the side of a box
    for (const e of root.querySelectorAll('*')) {
      if (/^(TEXTAREA|INPUT|SELECT)$/.test(e.tagName) || e.matches(scrollSel) || e.closest(allowSel || 'nope') || !scrollsX(e) || !visible(e)) continue;
      out.push(`unexpected sideways scroller: ${name(e)} (${e.scrollWidth}px in ${e.clientWidth})`);
    }
    const CTRL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=option], [role=menuitem]';
    const ctrls = [...root.querySelectorAll(CTRL)].filter((e) => visible(e) && !allowed(e));
    // 2. outside the screen (controls + text blocks)
    const TEXT = 'h1, h2, h3, h4, p, label, li, td, th, small, b, strong, em, span';
    const texts = [...root.querySelectorAll(TEXT)].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && visible(e) && !allowed(e));
    for (const e of [...ctrls, ...texts]) {
      if (inScroller(e)) continue;
      const r = e.getBoundingClientRect();
      if (r.left < -1 || r.right > W + 1) out.push(`outside screen (x): ${name(e)} ${Math.round(r.left)}..${Math.round(r.right)} of ${W}`);
      else if (r.top < -1 && !docScrolls && !yScrollAncestor(e) && getComputedStyle(e).position !== 'sticky') out.push(`outside screen (top): ${name(e)} top ${Math.round(r.top)}`);
      else if (r.bottom > H + 1 && !docScrolls && !yScrollAncestor(e)) out.push(`outside screen (bottom): ${name(e)} bottom ${Math.round(r.bottom)} of ${H}, nothing scrolls`);
    }
    // 2b. covered: a control or text cut off by an ancestor that hides overflow (not a scroller)
    for (const e of [...ctrls, ...texts]) {
      if (inScroller(e)) continue;
      const r = e.getBoundingClientRect();
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (/(auto|scroll)/.test(s.overflowX + s.overflowY)) break;
        if (!/(hidden|clip)/.test(s.overflowX + s.overflowY)) continue;
        if ((s.webkitLineClamp && s.webkitLineClamp !== 'none') || s.textOverflow === 'ellipsis') break;   // clamped on purpose
        const q = a.getBoundingClientRect();
        const cutX = /(hidden|clip)/.test(s.overflowX) && (r.left < q.left - 1 || r.right > q.right + 1);
        const cutY = /(hidden|clip)/.test(s.overflowY) && (r.top < q.top - 1 || r.bottom > q.bottom + 1);
        if ((cutX || cutY) && r.right > q.left && r.left < q.right && r.bottom > q.top && r.top < q.bottom) { out.push(`cut off by ${name(a)}: ${name(e)}`); break; }
      }
    }
    // 3. overlapping controls (only the ones in view; inside the same y-scroller both move together)
    const onScreen = ctrls.filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < H && r.right > 0 && r.left < W; });
    const isTop = (e) => { // reachable: the point in the middle hits it (not under a sheet)
      const r = e.getBoundingClientRect(); const x = Math.min(Math.max(r.left + r.width / 2, 0), W - 1), y = Math.min(Math.max(r.top + r.height / 2, 0), H - 1);
      const hit = document.elementFromPoint(x, y); return !!hit && (e.contains(hit) || hit.contains(e) || (e.labels && [...e.labels].some((l) => l.contains(hit))));
    };
    const live = onScreen.filter(isTop);
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], c = live[j]; if (a.contains(c) || c.contains(a)) continue;
      // a label wrapping an input counts as one control
      if (a.closest('label') && a.closest('label') === c.closest('label')) continue;
      // an open menu / listbox lies over the page on purpose
      const pop = (e) => e.closest('[role=menu], [role=listbox]');
      if (pop(a) !== pop(c)) continue;
      // a sticky control pinned over its own scroller (the dock's "Finish & share") slides over the chips by design
      const sticky = (e) => { for (let x = e; x && x !== document.body; x = x.parentElement) if (getComputedStyle(x).position === 'sticky') return x; return null; };
      const sa = sticky(a), sc = sticky(c);
      if ((sa && !sa.contains(c) && sa.parentElement?.contains(c)) || (sc && !sc.contains(a) && sc.parentElement?.contains(a))) continue;
      // only the part that can be seen: clip each box by its scrolling / overflow-hidden ancestors (a row half-scrolled
      // under a list's pager is hidden there, not overlapping it)
      const seen = (e) => { const b = e.getBoundingClientRect(); let L = b.left, T = b.top, R = b.right, B = b.bottom;
        for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) { const cs = getComputedStyle(x);
          if (/(auto|scroll|hidden|clip)/.test(cs.overflowY + cs.overflowX)) { const q = x.getBoundingClientRect(); L = Math.max(L, q.left); T = Math.max(T, q.top); R = Math.min(R, q.right); B = Math.min(B, q.bottom); } }
        return { left: L, top: T, right: R, bottom: B }; };
      const r = seen(a), s = seen(c);
      const ix = Math.min(r.right, s.right) - Math.max(r.left, s.left), iy = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
      if (ix > 2 && iy > 2) out.push(`overlap: ${name(a)} and ${name(c)} (${Math.round(ix)}x${Math.round(iy)})`);
    }
    // 4. cut text
    for (const e of root.querySelectorAll('*')) {
      if (!e.childNodes.length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (!visible(e) || allowed(e) || /^(INPUT|TEXTAREA|SELECT|OPTION|SCRIPT|STYLE|SVG)$/i.test(e.tagName)) continue;
      const s = getComputedStyle(e);
      const clampX = /(hidden|clip)/.test(s.overflowX), clampY = /(hidden|clip)/.test(s.overflowY);
      if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) continue;
      if (clampX && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) out.push(`cut text (x): ${name(e)} needs ${e.scrollWidth}px, has ${e.clientWidth}`);
      else if (clampY && e.scrollHeight > e.clientHeight + 2 && e.clientHeight > 0 && s.overflowY !== 'auto') out.push(`cut text (y): ${name(e)} needs ${e.scrollHeight}px, has ${e.clientHeight}`);
    }
    // 4b. room photos fully visible: no object-fit: cover cropping of the room picture (thumbnails may crop)
    for (const e of root.querySelectorAll(PHOTOS)) {
      if (!visible(e) || !e.naturalWidth) continue;
      const s = getComputedStyle(e); if (s.objectFit !== 'cover') continue;
      const r = e.getBoundingClientRect(), a = e.naturalWidth / e.naturalHeight, bx = r.width / r.height;
      if (Math.abs(a / bx - 1) > 0.03) out.push(`photo cropped (object-fit: cover, picture ${a.toFixed(2)} in a ${bx.toFixed(2)} box): ${name(e)}`);
    }
    // the touch area: the box, grown by an absolutely positioned ::before / ::after with negative insets
    function hit(e) {
      const r = e.getBoundingClientRect(); let { left, top, right, bottom } = r;
      for (const ps of ['::before', '::after']) {
        const s = getComputedStyle(e, ps);
        if (s.content === 'none' || s.content === 'normal' || s.position !== 'absolute' || s.pointerEvents === 'none') continue;
        const px = (v) => (/px$/.test(v) ? parseFloat(v) : null);
        const t = px(s.top), l = px(s.left), rr = px(s.right), bb = px(s.bottom);
        if ([t, l, rr, bb].some((v) => v == null)) continue;
        left = Math.min(left, r.left + l); top = Math.min(top, r.top + t); right = Math.max(right, r.right - rr); bottom = Math.max(bottom, r.bottom - bb);
      }
      return { width: right - left, height: bottom - top };
    }
    // 5. tap targets on touch sizes (a checkbox / radio inside a label: the label is the target)
    if (touch) for (const e of live) {
      let t = e;
      if (e.matches('input[type=checkbox], input[type=radio]')) t = e.closest('label') ?? (e.labels?.[0]) ?? e;
      const r = hit(t);
      if (r.width < 44 - 0.5 || r.height < 44 - 0.5) out.push(`tap target ${Math.round(r.width)}x${Math.round(r.height)}: ${name(t)}`);
    }
    return [...new Set(out)];
  }, { scope, touch, SCROLLERS, ALLOW });
}

async function snap(p, tag, screen, { scope, touch } = {}) {
  if (ONLY_SCREENS && !ONLY_SCREENS.includes(screen)) return;
  await p.waitForTimeout(450);   // let sheets finish sliding in
  const found = await audit(p, scope, touch).catch((e) => [`audit failed: ${e.message}`]);
  for (const f of found) problems.push(`${tag} ${screen}: ${f}`);
  mkdirSync(`${OUT}/${tag}`, { recursive: true });
  const path = `${OUT}/${tag}/${screen}.png`;
  await p.screenshot({ path }).catch(() => {});
  if (!shots.has(tag)) shots.set(tag, []);
  shots.get(tag).push({ name: screen, path, n: found.length });
}
const step = async (tag, what, fn) => { try { await fn(); } catch (e) { problems.push(`${tag}: could not reach ${what}: ${e.message.split('\n').filter((l) => /Timeout|intercepts|waiting for|not visible|outside/.test(l)).slice(0, 4).join(' | ')}`); } };

// --- mocked AI: each compare picture is a different demo-room thumbnail, done after one poll (as tests/multi-compare.mjs)
const PICS = ['living-01', 'kitchen-01', 'bedroom-01', 'living-01'].map((r) => `/studio/rooms/${r}/thumb.webp`);
async function fakeAi(ctx) {
  let open; const st = { n: 0, kept: null, keepGate: new Promise((res) => { open = res; }) };   // keepGate: compare keeps all (held until opened)
  const gen = (n, status) => ({ id: `g${n}`, roomId: 'test-room', version: n, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}${PICS[(n - 1) % PICS.length]}?n=${n}` : null, pastedBack: false, error: null, progress: { done: 1, total: 1, current: '' }, notes: [] });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (r.request().method() === 'POST') return r.fulfill({ status: 409, json: { error: 'busy' } });
    const id = u.pathname.match(/\/g(\d+)$/); if (id) return r.fulfill({ json: { generation: gen(Number(id[1]), 'done') } });
    // was: return r.fulfill({ json: { generations: st.kept ? [{ ...gen(st.kept, 'done'), id: 'k7', version: 7 }] : [] } });   (DISABLED: compare-keep-one)
    return r.fulfill({ json: { generations: (st.keeps ?? []).map((g, j) => ({ ...gen(g, 'done'), id: `k${7 + j}`, version: 7 + j })) } });
  });
  await ctx.route(/\/api\/compare(\/|\?|$)/, async (r) => {
    const u = new URL(r.request().url()), body = r.request().postDataJSON() ?? {};
    if (u.searchParams.get('action') === 'run') { st.n++; return r.fulfill({ status: 202, json: { generation: gen(st.n, 'running') } }); }
    // DISABLED: compare-keep-one — was: if (u.searchParams.get('action') === 'keep') { st.kept = Number(String(body.generationId).slice(1)); return r.fulfill({ json: { ok: true, version: 7, generationId: 'k7' } }); }
    // compare keeps all: one keep per picture (V7, V8, V9), held until the results screen was checked
    if (u.searchParams.get('action') === 'keep') { await st.keepGate; (st.keeps ??= []).push(Number(String(body.generationId).slice(1))); const v = 6 + st.keeps.length; return r.fulfill({ json: { ok: true, version: v, generationId: `k${v}` } }); }
    return r.fulfill({ json: { ok: true, id: 'cs_' + '0'.repeat(24) } });
  });
  return () => open();
}
const GSI = `window.google={accounts:{id:{initialize:function(o){window.__gsiCb=o.callback},disableAutoSelect:function(){},prompt:function(){},
  renderButton:function(el){var b=document.createElement('button');b.textContent='Sign in with Google';b.setAttribute('data-testid','gsi-fake');
  b.style.cssText='height:44px;padding:0 22px;border-radius:22px;background:#202124;color:#fff;border:1px solid #555';el.innerHTML='';el.appendChild(b)}}}};`;
const pic = `${BASE}/studio/rooms/bedroom-01/thumb.webp`;
const room = (id, at) => ({ id, clientId: 'x', source: 'upload', demoRoom: null, roomType: 'bedroom', width: 1024, height: 768, createdAt: at, workUrl: pic, originalUrl: pic, zones: [], token: 't', compares: [],
  generations: [{ id: id + 'g', roomId: id, version: 1, status: 'done', provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: pic, pastedBack: null, error: null }] });
const day = (n) => new Date(Date.now() - n * 86400e3).toISOString();
const VISITORS = [
  { lead: { id: 's_old', name: 'Older Visitor', phone: '9876500001', email: 'old@example.com', createdAt: day(5), updatedAt: day(5), score: 'cold', scoreNote: null, scoredAt: day(5) }, rooms: [room('11111111-1111-4111-8111-111111111111', day(5))], designs: [] },
  { lead: { id: 's_new', name: 'Newer Visitor With A Longer Name', phone: '9876500002', email: 'new.visitor.long@example.com', createdAt: day(1), updatedAt: day(1), score: 'hot', scoreNote: null, scoredAt: null }, rooms: [room('22222222-2222-4222-8222-222222222222', day(1))], designs: [] },
];
const LEADS = [1, 2, 3, 4].map((n) => ({ id: `s_20261207_lc${n}`, name: `Client Number ${n}`, phone: `98765400${n}0`, email: `client${n}@example.com`, consent: true,
  createdAt: `2026-12-07T10:0${n}:00Z`, updatedAt: `2026-12-07T10:0${n}:00Z`, room: 'Living room', choices: [`Sofa ${n}`, 'Teak floor'],
  score: ['hot', 'warm', 'cold', null][n - 1], scoreNote: n === 1 ? 'Wants to order this week' : null, staffUserId: 2, staffName: 'Zara Staff', staffEmail: 'zara@example.com' }));
const STAFF = [
  { id: 1, name: 'Super Sam', email: 'sam@example.com', role: 'super', disabled: false, createdAt: '2026-12-01T09:00:00Z', lastSeenAt: '2026-12-08T09:00:00Z' },
  { id: 2, name: 'Zara Staff', email: 'zara@example.com', role: 'staff', disabled: false, createdAt: '2026-12-02T09:00:00Z', lastSeenAt: null },
];

for (const [W, H] of SIZES) {
  const tag = `${W}x${H}`, touch = TOUCH_W.has(W);
  const opts = { serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch };
  const o = { touch };
  console.log(`· ${tag}`);

  // ---------- signed out: sign-in + shared view-only link ----------
  {
    const ctx = await b.newContext(opts);
    await ctx.route('https://accounts.google.com/gsi/client**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: GSI }));
    await ctx.route(/\/api\/auth\//, (r) => r.fulfill({ status: 401, json: { code: 'signed_out' } }));
    const p = await ctx.newPage();
    await step(tag, 'sign-in', async () => { await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=signin-screen]'); await p.waitForTimeout(500); await snap(p, tag, 'signin', o); });
    await step(tag, 'shared link', async () => { await p.goto(BASE + '/living?s=1&n=Riya'); await p.waitForSelector('[data-testid=shared-page]', { timeout: 20000 }); await p.waitForTimeout(1200); await snap(p, tag, 'shared', o); });
    await ctx.close();
  }

  // ---------- staff: home, menu, details, start, upload, room, editors, compare, sheets ----------
  {
    const ctx = await b.newContext(opts);
    await stubLeads(ctx);
    await ctx.route(/\/api\/auth\/history(\?|$)/, (r) => r.fulfill({ json: { visitors: VISITORS } }));
    // returning-visitor history: one earlier room, so the Start screen's History card opens its sheet
    await ctx.route('**/api/history', (r) => r.fulfill({ json: { rooms: [room('44444444-4444-4444-8444-444444444444', day(2))] } }));
    const openKeep = await fakeAi(ctx);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => problems.push(`${tag}: page error ${e.message}`));
    await step(tag, 'staff home', async () => {
      await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=new-visitor]'); await p.waitForTimeout(600);
      await snap(p, tag, 'staff-home', o);
      await p.click('[data-testid=staff-menu-button]'); await p.waitForSelector('[data-testid=staff-sheet]');
      await snap(p, tag, 'staff-menu', o);
      await p.click('[data-testid=staff-menu-button]');
    });
    await step(tag, 'details', async () => {
      await p.click('[data-testid=new-visitor]'); await p.waitForSelector('[data-testid=details-form]');
      await snap(p, tag, 'details', o);
      await details(p);
      await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
      await snap(p, tag, 'start', o);
    });
    await step(tag, 'start History', async () => {
      await p.click('[data-testid=how-earlier]'); await p.waitForSelector('[data-testid=earlier-sheet]');
      await snap(p, tag, 'start-history', { ...o, scope: '[data-testid=earlier-sheet]' });
      await p.click('[data-testid=earlier-sheet] .x'); await p.waitForTimeout(400);
    });
    await step(tag, 'upload naming sheet', async () => {
      await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
      await p.waitForSelector('[data-testid=names-continue]'); await p.waitForTimeout(400);
      await p.click('[data-testid=name-0-living-room]').catch(() => {});
      await snap(p, tag, 'upload-names', o);
      await p.click('[data-testid=names-continue]');
      await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1000);
      await snap(p, tag, 'room', o);
      await p.click('[data-testid=staff-menu-button]'); await p.waitForSelector('[data-testid=staff-sheet]');
      await snap(p, tag, 'room-menu', o);
      await p.click('[data-testid=staff-menu-button]'); await p.waitForTimeout(200);
    });
    const ed = '.editor:not(.out)[data-state=object]';
    await step(tag, 'category editors', async () => {
      const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
      for (const c of cats) {
        await step(tag, `editor ${c}`, async () => {
          await p.click(`[data-testid=cat-${c}]`);
          if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
          await p.waitForSelector(`${ed} .grid .tile`, { timeout: 5000 });
          if (await p.locator(`${ed} [data-testid=step-brand].now`).count()) { await p.locator(`${ed} .grid [data-testid^=brand-]`).first().click(); await p.waitForTimeout(500); }
          await snap(p, tag, `editor-${c}`, o);
          await p.click('[data-testid=panel-close]'); await p.waitForTimeout(400);
        });
      }
    });
    await step(tag, 'multi-compare results', async () => {
      const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
      const cat = cats.includes('veneer') ? 'veneer' : cats[0];
      await p.click(`[data-testid=cat-${cat}]`); await p.waitForSelector(`${ed} .grid .tile`);
      if (await p.locator(`${ed} [data-testid=step-brand].now`).count()) { await p.locator(`${ed} .grid [data-testid^=brand-]`).first().click(); await p.waitForTimeout(500); }
      const types = await p.locator(`${ed} .grid .tile`).count(); let ok = false;
      for (let t = 0; t < types && !ok; t++) {
        if (t) { await p.click(`${ed} [data-testid=step-type]`); await p.waitForTimeout(300); }
        await p.locator(`${ed} .grid .tile`).nth(t).click(); await p.waitForTimeout(600);
        ok = await p.locator(`${ed} [data-testid=step-variant].now`).count() && await p.locator(`${ed} .grid [data-testid^=variant-]`).count() >= 3;
      }
      if (!ok) throw new Error(`${cat}: no type with 3 variants`);
      await p.click(`${ed} [data-testid=compare-toggle]`);
      for (let i = 0; i < 3; i++) { await p.locator(`${ed} .grid [data-testid^=variant-]`).nth(i).click(); await p.waitForTimeout(150); }
      await snap(p, tag, 'compare-pick', o);
      await p.click(`${ed} [data-testid=compare-done]`); await p.waitForTimeout(500);
      if (await p.locator(`${ed} [data-testid=panel-close]`).count()) { await p.click(`${ed} [data-testid=panel-close]`); await p.waitForTimeout(400); }
      await p.click('[data-testid=generate]');
      await p.waitForSelector('[data-testid=compare-results]');
      await p.waitForFunction(() => document.querySelectorAll('[data-testid=compare-results] [data-status=done]').length === 3, null, { timeout: 30000 });
      await p.waitForTimeout(800);
      await snap(p, tag, 'compare-results', { ...o, scope: '[data-testid=compare-results]' });
      if (W < 700 && await p.locator('[data-testid=compare-dot-2]').count()) { await p.click('[data-testid=compare-dot-2]'); await p.waitForTimeout(700); }
      // DISABLED: compare-keep-one — was: await p.click('[data-testid=compare-keep-2]'); await p.waitForTimeout(1500);
      openKeep?.(); await p.waitForSelector('[data-testid=compare-results]', { state: 'detached', timeout: 8000 }); await p.waitForTimeout(500);
    });
    await step(tag, 'Before/After compare', async () => {
      await p.click('[data-testid=tool-compare]'); await p.waitForSelector('[data-testid=compare-ui]'); await p.waitForTimeout(800);
      await snap(p, tag, 'before-after', { ...o, scope: '[data-testid=compare-ui]' });
      await p.click('[data-testid=compare-close]'); await p.waitForTimeout(500);
    });
    await step(tag, 'History sheet', async () => {
      await p.click('[data-testid=history-open]'); await p.waitForSelector('[data-testid=history]'); await p.waitForTimeout(500);
      await snap(p, tag, 'history', { ...o, scope: '[data-testid=history]' });
      await p.click('[data-testid=history-close]'); await p.waitForTimeout(500);
    });
    await step(tag, 'Finish sheet', async () => {
      await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=share]'); await p.waitForTimeout(600);
      await snap(p, tag, 'finish', o);
      await p.click('[data-testid=finish-close]'); await p.waitForTimeout(500);
    });
    await step(tag, 'score sheet', async () => {
      await p.click('[data-testid=staff-menu-button]'); await p.click('[data-testid=finish-visit]');
      await p.waitForSelector('[data-testid=score-sheet]'); await p.waitForTimeout(400);
      await snap(p, tag, 'score', { ...o, scope: '[data-testid=score-sheet]' });
    });
    await ctx.close();
  }

  // ---------- admin ----------
  {
    const ctx = await b.newContext({ ...opts });
    await ctx.route('**/api/auth/staff**', (rt) => rt.request().method() === 'GET' ? rt.fulfill({ json: { staff: STAFF } }) : rt.fulfill({ status: 403, json: {} }));
    await ctx.route('**/api/admin/leads', async (rt) => {
      if (rt.request().method() !== 'GET') return rt.continue();
      const real = await rt.fetch().then((x) => x.json()).catch(() => null);
      return rt.fulfill({ json: real?.leads?.length ? real : { store: 'database', leads: LEADS, deleted: [], restoreDays: 30 } });
    });
    const p = await ctx.newPage();
    await step(tag, 'admin login', async () => {
      await p.goto(BASE + '/admin/');
      await p.waitForSelector('[data-testid=use-password], [data-testid=password], [data-testid=tab-dataset]');
      if (await p.locator('[data-testid=use-password]').count()) await p.click('[data-testid=use-password]');
      if (await p.locator('[data-testid=password]').count()) { await p.fill('[data-testid=password]', PW); await p.click('[data-testid=login]'); }
      await p.waitForSelector('[data-testid=tab-dataset]', { timeout: 15000 }); await p.waitForTimeout(1500);
      await snap(p, tag, 'admin-dataset', o);
    });
    await step(tag, 'admin canvas', async () => {
      await p.goto(BASE + '/admin/?view=canvas'); await p.waitForSelector('[data-testid=tab-dataset]', { timeout: 15000 }); await p.waitForTimeout(1500);
      await snap(p, tag, 'admin-canvas', o);
    });
    await step(tag, 'admin leads', async () => {
      await p.goto(BASE + '/admin/#leads'); await p.waitForSelector('[data-testid=tab-leads]'); await p.waitForTimeout(1500);
      await snap(p, tag, 'admin-leads', o);
    });
    await step(tag, 'admin staff', async () => {
      await p.goto(BASE + '/admin/#staff'); await p.waitForSelector('[data-testid=staff-row]', { timeout: 10000 }); await p.waitForTimeout(800);
      await snap(p, tag, 'admin-staff', o);
    });
    await ctx.close();
  }
}
await b.close();

// ---------- contact sheets: a labelled grid per size ----------
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
for (const [tag, list] of shots) {
  const [w, h] = tag.split('x').map(Number);
  const cw = 360, ch = Math.round(cw * h / w), lab = 30, cols = w < h ? 6 : 4, pad = 12;
  const rows = Math.ceil(list.length / cols);
  const comps = [];
  for (const [i, s] of list.entries()) {
    let img; try { img = await sharp(readFileSync(s.path)).resize(cw, ch, { fit: 'contain', background: '#222' }).png().toBuffer(); } catch { continue; }
    const x = pad + (i % cols) * (cw + pad), y = pad + Math.floor(i / cols) * (ch + lab + pad);
    comps.push({ input: img, left: x, top: y + lab });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${lab}"><text x="2" y="21" font-family="Helvetica, Arial" font-size="17" fill="${s.n ? '#ff7a6a' : '#e8e8e8'}">${esc(s.name)}${s.n ? ` (${s.n})` : ''}</text></svg>`;
    comps.push({ input: Buffer.from(svg), left: x, top: y });
  }
  const W2 = pad + cols * (cw + pad), H2 = pad + rows * (ch + lab + pad);
  await sharp({ create: { width: W2, height: H2, channels: 3, background: '#111' } }).composite(comps).png().toFile(`${OUT}/contact-${tag}.png`);
}

if (problems.length) { console.log(`\nFAIL layout-check (${problems.length}):\n- ` + problems.join('\n- ')); process.exit(1); }
console.log(`\nlayout-check: all passed (${SIZES.length} sizes, ${[...shots.values()].reduce((n, l) => n + l.length, 0)} screens). Shots + contact sheets: ${OUT}`);
