// Shared by the visitor tests: answer /api/lead without sending anything, and walk past step 1.
/** A fake showroom staff member signed in with Google (src/auth.ts): saved on the device, /api/auth/* answered here. The app
 *  opens on the sign-in screen without one; details() then presses "Start a new visitor" on the staff home. */
export const TEST_STAFF = { id: 7, email: 'staff@example.com', name: 'Test Staff', role: 'staff', picture: null };
export async function signedIn(ctx, user = TEST_STAFF, { history = [] } = {}) {
  await ctx.addInitScript((u) => { try { if (!sessionStorage.getItem('__signedInOnce')) { localStorage.setItem('eye_staff_user', JSON.stringify(u)); sessionStorage.setItem('__signedInOnce', '1'); } } catch {} }, user);
  await ctx.route(/\/api\/auth\/(me|history|score|logout)(\?|$)/, (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/me')) return r.fulfill({ json: { user } });
    if (path.endsWith('/history')) return r.fulfill({ json: { visitors: history } });
    return r.fulfill({ json: { ok: true } });
  });
}
export async function stubLeads(ctx, seen = [], { staff = true } = {}) {
  ctx.on('page', adapt); for (const pg of ctx.pages()) adapt(pg);
  await signedIn(ctx);
  // the existing tests use the staff buttons (Finish visit, new visitor): staff mode on, as after a staff phone/email in the
  // details form (src/staff.ts). staff: false = a visitor; the staff check (api/staff.ts) then answers "not staff".
  if (staff) await ctx.addInitScript(() => { try { localStorage.setItem('eye_staff', JSON.stringify({ until: Date.now() + 3600e3 })); } catch {} });
  await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ status: 200, json: r.request().method() === 'POST' ? { staff: false } : { salt: null, hashes: [] } }));
  await ctx.route('**/api/lead', (r) => { seen.push(r.request().postDataJSON()); return r.fulfill({ status: 200, json: { ok: true, stored: true } }); });
  // returning-visitor history (api/history.ts): none, so the static test server needs no database
  await ctx.route('**/api/history', (r) => r.fulfill({ status: 200, json: { rooms: [] } }));
  // the copy of an uploaded photo for the visitor's history (api/rooms.ts): accepted, nothing stored
  await ctx.route('**/api/rooms', (r) => r.fulfill({ status: 200, json: { token: 'test', room: { id: 'test-room' } } }));
  // the designs synced from the device (api/designs.ts): accepted, nothing stored (tests/sync.mjs records them itself)
  await ctx.route('**/api/designs', (r) => r.fulfill({ status: 200, json: { ok: true, stored: true } }));
  return seen;
}
export async function details(p, { name = 'Test Visitor', phone = '98765 43210', email = 'visitor@example.com' } = {}) {
  // signed-in staff (signedIn above): the staff home first -> "Start a new visitor"
  await p.waitForSelector('[data-testid=details-form], [data-testid=new-visitor]');
  if (await p.locator('[data-testid=new-visitor]').count()) await p.locator('[data-testid=new-visitor]').click();
  await p.waitForSelector('[data-testid=details-form]');
  await p.fill('[data-testid=lead-name]', name);
  await p.fill('[data-testid=lead-phone]', phone);
  await p.fill('[data-testid=lead-email]', email);
  await p.check('[data-testid=lead-consent]');
  await p.click('[data-testid=lead-continue]');
  // the start screen: "Upload your photos" (the demo card is DISABLED: Demo Room)
  await p.waitForSelector('[data-testid=custom-card]');
}
/** DISABLED: Demo Room — demo rooms are switched off for visitors; tests that need them print a SKIP line and exit 0. */
export function demoRoomDisabled(name = process.argv[1]?.split('/').pop() ?? 'this test') {
  console.log(`SKIP ${name}: DISABLED: Demo Room (demo rooms are switched off for visitors; see DISABLED_FEATURES.md)`);
  process.exit(0);
}
/** DISABLED: Interior Design Style — themes / ready looks are switched off; tests that need them print a SKIP line and exit 0. */
export function designStyleDisabled(name = process.argv[1]?.split('/').pop() ?? 'this test') {
  console.log(`SKIP ${name}: DISABLED: Interior Design Style (themes / ready looks are switched off; see DISABLED_FEATURES.md)`);
  process.exit(0);
}
/** DISABLED: Showroom demo — the Start card and its screen are off (Start = Upload + History); tests that need it print a SKIP line and exit 0. */
export function showroomDemoDisabled(name = process.argv[1]?.split('/').pop() ?? 'this test') {
  console.log(`SKIP ${name}: DISABLED: Showroom demo (the Start card and screen are switched off; see DISABLED_FEATURES.md)`);
  process.exit(0);
}
export async function toRooms(p) {
  await details(p);
  // DISABLED: Demo Room — kept for when demo rooms come back
  if (!(await p.locator('[data-testid=how-demo]').count())) demoRoomDisabled();
  await p.click('[data-testid=how-demo]');
  await p.waitForSelector('.rooms .rc img');
}

/** Open a demo room through the size + theme screen (theme: none picked = the first look). */
export async function openRoom(p, id = 'living-01') {
  await p.click(`[data-testid=welcome-room-${id}]`);
  await p.waitForSelector('[data-testid=open-room]');
  await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]');
}
// The editor shows one step at a time (Type, Variant, Finish, Colour); prep() opens the step that holds a control,
// and the "Your designs" list for its rows.
const STEP = [[/^(option-|type-)/, 'type'], [/^variant-/, 'variant'], [/^surface-/, 'finish'], [/^colour-/, 'colour']];
const shown = (p, id) => p.locator(`[data-testid="${id}"]`).first().isVisible().catch(() => false);
export async function prep(p, id) {
  // Compare needs a saved version: pending changes are generated first (only Generate preview makes versions)
  if (id === 'tool-compare' && await shown(p, 'generate')) { await p.locator('[data-testid=generate]').click(); await p.waitForTimeout(600); }
  if (await shown(p, id)) return;
  if (/^(tool-save|design-compare|dr-)/.test(id) && await shown(p, 'design-all')) { await p.locator('[data-testid=design-all]').click(); await p.waitForTimeout(400); return; }
  const s = STEP.find(([re]) => re.test(id));
  const crumb = s && p.locator(`[data-testid=step-${s[1]}]`);
  if (crumb && await crumb.count() && await crumb.isEnabled()) { await crumb.click(); await p.waitForTimeout(250); }
}
/** Make page.click / page.$eval open the editor step that holds a control before using it. */
export function adapt(p) {
  if (p.__adapted) return p; p.__adapted = true;
  const idOf = (sel) => typeof sel === 'string' && sel.match(/^\[data-testid="?([^\]"]+)"?\]$/)?.[1];
  for (const m of ['click', 'tap', 'dblclick', 'hover', 'check']) {
    const orig = p[m].bind(p);
    p[m] = async (sel, ...a) => { const id = idOf(sel); if (id) await prep(p, id); return orig(sel, ...a); };
  }
  return p;
}
/** In the editor: pick each tile in turn (moving to the next step), then Save. Opens the object first. */
export async function choosePath(p, objectId, ids, { save = true } = {}) {
  if (objectId) await p.evaluate((id) => window.__agneya.store.getState().select(id), objectId);
  await p.waitForSelector('.editor .grid .tile');
  // auto-advance: each pick moves to the next step after ~250 ms; the last step saves and closes
  for (const id of ids) {
    await prep(p, id);
    await p.locator(`[data-testid="${id}"]`).first().click(); await p.waitForTimeout(450);
  }
  if (save) await saved(p);
}
/** Generate preview: the pending changes become one new version. */
export async function generate(p) {
  await p.locator('[data-testid=generate]').click(); await p.waitForSelector('[data-testid=generate]', { state: 'detached' }); await p.waitForTimeout(300);
}
/** Wait until the editor has saved and closed; if it is still open, take the ticked (or first) tile on each step. */
export async function saved(p) {
  for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]:not(.out)').count(); i++) {
    await p.waitForTimeout(350);
    if (!(await p.locator('.editor[data-state=object]:not(.out)').count())) break;
    const on = p.locator('.editor .grid .tile.on');
    await ((await on.count()) ? on.first() : p.locator('.editor .grid .tile').first()).click(); await p.waitForTimeout(450);
  }
  await p.waitForSelector('.editor', { state: 'detached' }); await p.waitForTimeout(500);
}
/** Open the editor for an object and move forward (taking the chosen or first tile) until `step` shows. */
export async function editorTo(p, objectId, step) {
  await p.evaluate((id) => window.__agneya.store.getState().select(id), objectId);
  await p.waitForSelector('.editor .grid .tile');
  for (let i = 0; i < 5 && (await p.getAttribute('.grid', 'data-step')) !== step; i++) {
    // on the Type step take a type (a ready-made option has no later steps)
    const on = p.locator('.grid .tile.on:not([data-testid^=option-])');
    await ((await on.count()) ? on.first() : p.locator('.grid .tile:not([data-testid^=option-])').first()).click(); await p.waitForTimeout(450);
  }
}
/** A real catalogue pick for an object (demo rooms have no ready-option tiles): the chosen or first tile on each step and a
 *  different colour on the last, then Save. */
export async function pickCatalogue(p, objectId) {
  await p.evaluate((id) => window.__agneya.store.getState().select(id), objectId);
  await p.waitForSelector('.editor .grid .tile');
  for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]:not(.out)').count(); i++) {
    const st = await p.getAttribute('.editor:not(.out) .grid', 'data-step').catch(() => null);
    if (!st) break;
    const on = p.locator('.editor:not(.out) .grid .tile.on');
    await (st !== 'colour' && await on.count() ? on.first() : p.locator('.editor:not(.out) .grid .tile:not(.on)').first()).click(); await p.waitForTimeout(450);
  }
  await saved(p);
}

/** DISABLED: Demo Room — the visitor can no longer open a demo room; tests that load a SAVED demo-room design (the kit
 * tests) open it straight through the store, as a returning visitor's saved design does. */
export async function openSavedRoom(p, id = 'living-01') {
  if (await p.locator(`[data-testid=welcome-room-${id}]`).count()) return openRoom(p, id);
  await p.waitForFunction(() => !!window.__agneya?.store);
  await p.evaluate((rid) => window.__agneya.store.getState().start(rid), id);
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
}
/** Saved designs may use archived catalogue items (tools/showroom_catalogue.mjs archived the earlier types): answer
 * dataset.json with every archived type active again, so a saved design's products resolve as when it was made. */
export async function withArchived(ctx, base) {
  const ds = await (await fetch(base + '/studio/catalogue/dataset.json')).json();
  for (const c of ds.categories) {
    const ids = new Set((c.types ?? []).map((t) => t.id));
    c.types = [...(c.types ?? []), ...(c.archived ?? []).filter((t) => !ids.has(t.id))];
  }
  await ctx.route('**/studio/catalogue/dataset.json', (r) => r.fulfill({ status: 200, json: ds }));
  return ds;
}
