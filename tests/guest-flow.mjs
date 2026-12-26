// GUEST ACCESS in the studio (auth.ts isGuest, Flow GuestDetails + guest home, CustomStart DemoRoomCard, Studio + GuestOut) at
// 390x844 and 1440x900 (412x915 with SIZES=all). /api/auth/*, /api/lead and the AI are mocked (no database, no AI cost):
//   A. sign-in screen: "Sign in with Google to try 20 free AI designs", Privacy + Terms links
//   B. a guest opened through the QR (/?src=qr): name + mobile, email = their Google email (read-only); the lead carries ref qr
//   C. guest home: "Try the demo room" (16:9, shown whole) + "Upload your room"; no staff home / Start a new visitor
//   D. the demo room opens in the studio; "2 free designs left" by Generate; after the AI picture the server says 0 left ->
//      Generate becomes "You've used your 3 free designs" with Call + WhatsApp (pre-filled with their name); History stays
//   E. a staff member's "Start a new visitor" starts EMPTY (name, phone, email), never the previous visitor / their own email
//   node tests/guest-flow.mjs [port|baseUrl]
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { signedIn, TEST_STAFF, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4300';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const SHOTS = process.env.SHOTS ?? '/private/tmp/claude-501/s/119319966649/scratchpad/guest-flow'; mkdirSync(SHOTS, { recursive: true });
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const GUEST = { id: 77, email: 'riya.guest@gmail.com', name: 'Riya Sharma', role: 'guest', picture: null };
const SIZES = process.env.SIZES === 'all' ? [[390, 844], [412, 915], [1440, 900]] : [[390, 844], [1440, 900]];

async function fakeAi(ctx, onPost) {
  let polls = 0;
  const gen = (status) => ({ id: 'g1', roomId: 'test-room', version: 1, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}/demo/living-wide.jpg` : null, pastedBack: false, error: null, progress: { done: status === 'done' ? 1 : 0, total: 1, current: '' }, notes: [] });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (m === 'POST') { onPost(); return r.fulfill({ status: 202, json: { generation: gen('running') } }); }
    if (u.pathname.endsWith('/g1')) { polls++; return r.fulfill({ json: { generation: polls >= 3 ? gen('done') : gen('running') } }); }
    return r.fulfill({ json: { generations: polls >= 3 ? [gen('done')] : [] } });
  });
  // the photo copy for the AI (saveOriginal): accepted
  await ctx.route(/\/api\/rooms(\/|\?|$)/, (r) => r.fulfill({ json: { room: { id: '11111111-1111-4111-8111-111111111111', token: 't', width: 1600, height: 900, workUrl: `${BASE}/demo/living-wide.jpg` } } }));
}

const b = await chromium.launch();
for (const [W, H] of SIZES) {
  const tag = `${W}x${H}`, touch = W < 900;
  // ---- A. sign-in ----
  {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  if (process.env.LIVE) await ctx.route(/\/api\//, (r) => r.fulfill({ status: 200, json: {} }));   // live site: no request reaches the real API (registered first = used last)
    await ctx.route('https://accounts.google.com/gsi/client**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.google={accounts:{id:{initialize(){},renderButton(el){el.innerHTML="<button>Sign in with Google</button>"},disableAutoSelect(){}}}}' }));
    const p = await ctx.newPage();
    await p.goto(BASE + '/?src=qr');
    await p.waitForSelector('[data-testid=signin-screen]');
    check(/Sign in with Google to try 20 free AI designs/.test(await p.locator('[data-testid=signin-pitch]').innerText()), `${tag} A: pitch text`);
    check(await p.locator('[data-testid=signin-legal] a[href="/privacy"]').count() === 1 && await p.locator('[data-testid=signin-legal] a[href="/terms"]').count() === 1, `${tag} A: privacy/terms links`);
    check(await p.evaluate(() => localStorage.getItem('eye_src')) === 'qr', `${tag} A: ?src=qr not remembered`);
    await ctx.close();
  }
  // ---- B-D. a guest ----
  {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  if (process.env.LIVE) await ctx.route(/\/api\//, (r) => r.fulfill({ status: 200, json: {} }));   // live site: no request reaches the real API (registered first = used last)
    await signedIn(ctx, GUEST);
    // the first-time tour opens once per guest and covers the screen: mark it as already seen
    await ctx.addInitScript((e) => ['details', 'home', 'start', 'room', 'generate'].forEach((k) => localStorage.setItem(`eye_guide_${k}_${e}`, '1')), GUEST.email);
    let left = 3, posts = 0;
    const leads = [];
    await ctx.route(/\/api\/auth\/quota/, (r) => r.fulfill({ json: { limited: true, limit: 3, used: 3 - left, left } }));
    await ctx.route('**/api/lead', (r) => { leads.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, stored: true } }); });
    await ctx.route('**/api/history', (r) => { problems.push(`${tag}: guest used the phone + email lookup`); return r.fulfill({ status: 403, json: {} }); });
    await fakeAi(ctx, () => { posts++; left = Math.max(0, left - 1); });
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
    await p.goto(BASE + '/?src=qr');
    await p.waitForSelector('[data-testid=guest-details]', { timeout: 15000 });
    const email = p.locator('[data-testid=lead-email]');
    check(await email.inputValue() === GUEST.email, `${tag} B: email not their Google email`);
    check(await email.getAttribute('readonly') !== null, `${tag} B: email editable`);
    check(await p.locator('[data-testid=lead-name]').inputValue() === GUEST.name, `${tag} B: name not filled from Google`);
    await p.click('[data-testid=lead-continue]');
    check(/10-digit/.test(await p.locator('[data-testid=lead-error]').innerText()), `${tag} B: no mobile accepted`);
    await p.fill('[data-testid=lead-phone]', '98765 00011');
    await p.check('[data-testid=lead-consent]');
    await p.screenshot({ path: `${SHOTS}/guest-details-${tag}.png` });
    await p.click('[data-testid=lead-continue]');
    // ---- C. guest home ----
    await p.waitForSelector('[data-testid=guest-home]', { timeout: 10000 });
    await p.waitForTimeout(400);
    const l = leads.at(-1);
    check(l && l.email === GUEST.email && l.phone === '9876500011' && l.ref === 'qr' && l.consent === true, `${tag} B: lead ${JSON.stringify(l)}`);
    check(await p.locator('[data-testid=guest-demo]').isVisible() && await p.locator('[data-testid=custom-card]').isVisible(), `${tag} C: two choices`);
    check(/Upload your room/.test(await p.locator('[data-testid=custom-card]').innerText()), `${tag} C: upload label`);
    check(await p.locator('[data-testid=new-visitor], [data-testid=staff-home]').count() === 0, `${tag} C: staff home / new visitor shown`);
    const img = await p.locator('[data-testid=guest-demo] img').evaluate((i) => ({ r: i.getBoundingClientRect(), nw: i.naturalWidth, nh: i.naturalHeight }));
    check(img.nw === 1600 && img.nh === 900, `${tag} C: demo image ${img.nw}x${img.nh}`);
    check(Math.abs(img.r.width / img.r.height - 16 / 9) < 0.03, `${tag} C: demo shown at ${(img.r.width / img.r.height).toFixed(2)} (want 16:9, whole picture)`);
    check(img.r.width >= Math.min(W - 40, 340), `${tag} C: demo not big (${Math.round(img.r.width)}px)`);
    await p.screenshot({ path: `${SHOTS}/guest-home-${tag}.png` });
    // the menu: their name + Sign out, no staff items
    await p.locator('[data-testid=staff-menu-button]').click().catch(() => {});
    if (await p.locator('[data-testid=staff-sheet]').isVisible().catch(() => false)) {
      check(await p.locator('[data-testid=finish-visit], [data-testid=staff-home-link], [data-testid=admin-link]').count() === 0, `${tag} C: staff items in the guest menu`);
      await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    }
    // ---- D. demo room -> studio, free designs left, out of designs ----
    await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
    await p.click('[data-testid=guest-demo]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
    const c = await p.$eval('[data-testid=composite]', (x) => x.width / x.height);
    check(Math.abs(c - 16 / 9) < 0.03, `${tag} D: the demo room opened at ${c.toFixed(2)}, not 16:9`);
    const pick = async () => {
      await p.click('[data-testid=cat-floor]'); await p.waitForSelector('.editor:not(.out) .grid .tile', { timeout: 8000 });
      const open = () => p.locator('.editor:not(.out)').count().then((n) => n > 0);
      for (let i = 0; i < 6 && await open(); i++) { await p.locator('.editor:not(.out) .grid .tile:not(.on)').first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(600); }
    };
    await pick();
    await p.waitForSelector('[data-testid=generate]', { timeout: 8000 });
    await p.waitForFunction(() => /3 free designs left/.test(document.querySelector('[data-testid=guest-left]')?.textContent ?? ''), null, { timeout: 8000 }).catch(() => {});
    check(/3 free designs left/.test(await p.locator('[data-testid=guest-left]').innerText().catch(() => '')), `${tag} D: "3 free designs left" by Generate`);
    left = 2;   // the server's count after earlier pictures
    await p.click('[data-testid=generate]');
    await p.waitForSelector('[data-testid=ai-progress]', { timeout: 5000 }).catch(() => {});
    await p.waitForSelector('[data-testid=ai-progress]', { state: 'detached', timeout: 30000 }).catch(() => problems.push(`${tag} D: AI picture never finished`));
    await p.waitForTimeout(800);
    await pick();
    await p.waitForFunction(() => /free design/.test(document.querySelector('[data-testid=guest-left]')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
    const line = await p.locator('[data-testid=guest-left]').innerText().catch(() => '');
    check(/1 free design left/.test(line), `${tag} D: after 1 picture: "${line}" (posts ${posts})`);
    await p.screenshot({ path: `${SHOTS}/guest-left-${tag}.png` });
    left = 0;   // e.g. a 2nd device used the last one: the server says none left
    await p.click('[data-testid=generate]');
    await p.waitForSelector('[data-testid=ai-progress]', { timeout: 5000 }).catch(() => {});
    await p.waitForSelector('[data-testid=ai-progress]', { state: 'detached', timeout: 30000 }).catch(() => problems.push(`${tag} D: AI picture never finished`));
    await p.waitForTimeout(800);
    await pick();
    await p.waitForSelector('[data-testid=guest-out]', { timeout: 12000 }).catch(() => {});
    check(await p.locator('[data-testid=guest-out]').isVisible(), `${tag} D: out-of-designs card not shown`);
    check(await p.locator('[data-testid=generate]').count() === 0, `${tag} D: Generate still shown with 0 left`);
    check(/You've used your 3 free designs\.[\s\S]*Contact us for more plans\./.test(await p.locator('[data-testid=guest-out]').innerText().catch(() => '')), `${tag} D: card text`);
    check(/Call \+91 95378 08176/.test(await p.locator('[data-testid=guest-call]').innerText().catch(() => '')), `${tag} D: Call button number`);
    check(await p.locator('[data-testid=guest-call]').getAttribute('href', { timeout: 2000 }).catch(() => '') === 'tel:+919537808176', `${tag} D: Call link`);
    const wa = await p.locator('[data-testid=guest-whatsapp]').getAttribute('href', { timeout: 2000 }).catch(() => '') ?? '';
    check(wa.startsWith('https://wa.me/919537808176?text=') && decodeURIComponent(wa.split('text=')[1]) === "Hi 360Eye, I tried the AI studio. My name is Riya Sharma. I'd like to know more plans.", `${tag} D: WhatsApp link ${wa}`);
    const box = await p.locator('[data-testid=guest-out]').boundingBox({ timeout: 2000 }).catch(() => null);
    check(box && box.x >= 0 && box.x + box.width <= W + 1, `${tag} D: card off screen`);
    check(await p.locator('[data-testid=history-open]').isVisible(), `${tag} D: History not available`);
    await p.screenshot({ path: `${SHOTS}/guest-out-${tag}.png` });
    check(posts === 2, `${tag} D: ${posts} AI posts (want 2; none once out of designs)`);
    await ctx.close();
  }
  // ---- E. staff: a new visitor starts empty ----
  {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  if (process.env.LIVE) await ctx.route(/\/api\//, (r) => r.fulfill({ status: 200, json: {} }));   // live site: no request reaches the real API (registered first = used last)
    await signedIn(ctx, TEST_STAFF);
    await ctx.addInitScript((e) => ['details', 'home', 'start', 'room', 'generate'].forEach((k) => localStorage.setItem(`eye_guide_${k}_${e}`, '1')), TEST_STAFF.email);
    await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ json: { salt: null, hashes: [] } }));
    await ctx.route('**/api/lead', (r) => r.fulfill({ json: { ok: true, stored: true } }));
    await ctx.route('**/api/history', (r) => r.fulfill({ json: { rooms: [], designs: [] } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag} E: ${e.message}`));
    await p.goto(BASE + '/');
    await p.click('[data-testid=new-visitor]');
    // a visitor whose details are the staff member's own email (e.g. a test by the staff member)
    await details(p, { name: 'Previous Person', phone: '98765 12345', email: TEST_STAFF.email });
    await p.waitForSelector('[data-testid=custom-card]');
    // back to the staff home, then Start a new visitor again
    await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=details-form]');
    await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=staff-home]');
    await p.click('[data-testid=new-visitor]'); await p.waitForSelector('[data-testid=details-form]');
    const vals = await p.$$eval('[data-testid=lead-name], [data-testid=lead-phone], [data-testid=lead-email]', (els) => els.map((e) => e.value));
    check(vals.every((v) => v === ''), `${tag} E: new visitor not empty: ${JSON.stringify(vals)}`);
    const ac = await p.$$eval('[data-testid=lead-name], [data-testid=lead-phone], [data-testid=lead-email]', (els) => els.map((e) => e.getAttribute('autocomplete')));
    check(ac.every((v) => v === 'off'), `${tag} E: browser autofill on for a staff device: ${JSON.stringify(ac)}`);
    check(await p.locator('[data-testid=lead-email]').getAttribute('readonly') === null, `${tag} E: staff email field read-only`);
    await ctx.close();
  }
}
await b.close();
if (problems.length) { console.log('✗ ' + problems.join('\n✗ ')); process.exit(1); }
console.log(`guest-flow: all passed at ${SIZES.map((s) => s.join('x')).join(', ')} (sign-in text, QR ref, guest details, 2-choice home, 16:9 demo room, free designs left, out-of-designs card, staff new visitor empty). Shots: ${SHOTS}`);
