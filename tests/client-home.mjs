// CLIENT HOME (web/src/clientHome.ts): a person signed in with the role 'client' never sees the staff home, "Start a new
// visitor" or the visitor details form. They land on Start (Upload image + History); History lists only their own earlier
// work (GET /api/auth/history, mocked here with the client's own visitor), the lead is the client themself (their name +
// email, no phone). The staff menu shows their name and Sign out, no Finish visit / Staff home. A staff user keeps the
// staff home. No AI call, no database.
//   node tests/client-home.mjs [port|baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { signedIn, TEST_STAFF } from './flow-util.mjs';
const arg = process.argv[2] ?? '4411';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

const CLIENT = { id: 42, email: 'client@example.com', name: 'Cara Client', role: 'client', picture: null };
const room = (id, clientId) => ({ id, clientId, source: 'upload', demoRoom: null, roomType: 'bedroom', width: 1024, height: 768, createdAt: new Date().toISOString(),
  workUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, originalUrl: `${BASE}/studio/rooms/bedroom-01/thumb.webp`, zones: [], token: 't', generations: [], compares: [] });
const OWN = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
// the server answers only the signed-in person's own visitors; the test checks the screen shows exactly what it is given
const clientHistory = [{ lead: { id: 's_20261201_abc', name: 'Cara Client', phone: '', email: 'client@example.com', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' },
  rooms: [room(OWN, 's_20261201_abc')], designs: [] }];

const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const touch = W < 900;
  // ---- a Client ----
  {
    const tag = `client ${W}x${H}`;
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
    const leads = [], phoneLookups = [];
    await signedIn(ctx, CLIENT, { history: clientHistory });
    await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ json: { salt: null, hashes: [] } }));
    await ctx.route('**/api/lead', (r) => { leads.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, stored: true } }); });
    // the phone + email lookup is for visitors; a Client's history must not depend on it (it would list OTHER)
    await ctx.route('**/api/history', (r) => { phoneLookups.push(1); return r.fulfill({ json: { rooms: [room(OTHER, 's_20261111_zzz')], designs: [] } }); });
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
    await p.goto(BASE + '/');
    await p.waitForSelector('[data-testid=custom-card]', { timeout: 15000 });
    check(await p.locator('[data-testid=new-visitor]').count() === 0, `${tag}: "Start a new visitor" shown`);
    check(await p.locator('[data-testid=staff-home]').count() === 0, `${tag}: staff home shown`);
    check(await p.locator('[data-testid=details-form]').count() === 0, `${tag}: details form shown`);
    check(await p.locator('[data-testid=custom-card]').isVisible(), `${tag}: Upload card not visible`);
    check(await p.locator('[data-testid=back]').count() === 0, `${tag}: Back shown on the client's Start`);
    const hist = p.locator('[data-testid=how-earlier]');
    check(await hist.isVisible(), `${tag}: History card not visible`);
    await p.waitForFunction(() => !document.querySelector('[data-testid=how-earlier]')?.hasAttribute('disabled'), null, { timeout: 8000 }).catch(() => {});
    check(!(await hist.isDisabled()), `${tag}: History disabled (own earlier work not loaded)`);
    check(/1 room/.test(await hist.innerText()), `${tag}: History card text: ${await hist.innerText()}`);
    await hist.click();
    await p.waitForSelector('[data-testid=earlier-sheet]');
    check(await p.locator(`[data-testid=earlier-${OWN}]`).count() === 1, `${tag}: own room missing from History`);
    check(await p.locator(`[data-testid=earlier-${OTHER}]`).count() === 0, `${tag}: someone else's room in History`);
    check(phoneLookups.length === 0, `${tag}: the visitor phone lookup (/api/history) was called`);
    await p.locator('[data-testid=earlier-sheet] .x').click();
    // the lead = the client themself, sent silently
    await p.waitForTimeout(500);
    const l = leads.at(-1);
    check(l && l.email === CLIENT.email && l.name === CLIENT.name && l.phone === '' && l.consent === true, `${tag}: client lead ${JSON.stringify(l)}`);
    // the menu: name + Sign out only
    await p.locator('[data-testid=staff-menu-button]').click();
    await p.waitForSelector('[data-testid=staff-sheet]');
    check(await p.locator('[data-testid=finish-visit]').count() === 0, `${tag}: Finish visit in the menu`);
    check(await p.locator('[data-testid=staff-home-link]').count() === 0, `${tag}: Staff home in the menu`);
    check(await p.locator('[data-testid=admin-link], [data-testid=staff-list-link]').count() === 0, `${tag}: Admin / Staff list in the menu`);
    check(await p.locator('[data-testid=sign-out]').isVisible(), `${tag}: Sign out missing`);
    check(/Client/.test(await p.locator('.um-role').innerText()), `${tag}: role label`);
    check(!/₹/.test(await p.locator('body').innerText()), `${tag}: a price on screen`);
    // a reload keeps them on Start (same lead), never the details form
    await p.keyboard.press('Escape');
    await p.reload();
    await p.waitForSelector('[data-testid=custom-card]', { timeout: 15000 });
    check(await p.locator('[data-testid=details-form], [data-testid=new-visitor]').count() === 0, `${tag}: after reload a staff screen`);
    check(new Set(leads.map((x) => x.id)).size === 1, `${tag}: reload made a new lead (${new Set(leads.map((x) => x.id)).size})`);
    // Sign out -> the sign-in screen
    await p.locator('[data-testid=staff-menu-button]').click();
    await p.locator('[data-testid=sign-out]').click();
    await p.waitForSelector('[data-testid=signin-screen]', { timeout: 8000 }).catch(() => problems.push(`${tag}: sign out did not reach the sign-in screen`));
    await ctx.close();
  }
  // ---- a staff member: the staff home exactly as before ----
  {
    const tag = `staff ${W}x${H}`;
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
    await signedIn(ctx, TEST_STAFF);
    await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ json: { salt: null, hashes: [] } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
    await p.goto(BASE + '/');
    await p.waitForSelector('[data-testid=new-visitor]', { timeout: 15000 }).catch(() => problems.push(`${tag}: no staff home`));
    if (await p.locator('[data-testid=new-visitor]').count()) {
      await p.locator('[data-testid=new-visitor]').click();
      check(await p.waitForSelector('[data-testid=details-form]', { timeout: 5000 }).then(() => true, () => false), `${tag}: no details form after Start a new visitor`);
    }
    await ctx.close();
  }
}
await b.close();
if (problems.length) { console.log('FAIL client-home\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('PASS client-home: client lands on Start (Upload + own History), no staff home/details/Finish visit; staff home unchanged (390x844, 1440x900)');
