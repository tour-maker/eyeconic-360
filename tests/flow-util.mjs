// Shared by the visitor tests: answer /api/lead without sending anything, and walk past step 1.
export async function stubLeads(ctx, seen = []) {
  ctx.on('page', adapt); for (const pg of ctx.pages()) adapt(pg);
  await ctx.route('**/api/lead', (r) => { seen.push(r.request().postDataJSON()); return r.fulfill({ status: 200, json: { ok: true, stored: true } }); });
  return seen;
}
export async function details(p, { name = 'Test Visitor', phone = '98765 43210', email = 'visitor@example.com' } = {}) {
  await p.waitForSelector('[data-testid=details-form]');
  await p.fill('[data-testid=lead-name]', name);
  await p.fill('[data-testid=lead-phone]', phone);
  await p.fill('[data-testid=lead-email]', email);
  await p.check('[data-testid=lead-consent]');
  await p.click('[data-testid=lead-continue]');
  await p.waitForSelector('[data-testid=how-demo]');
}
export async function toRooms(p) {
  await details(p);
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
  for (const id of ids) {
    await prep(p, id);
    const step = await p.getAttribute('.grid', 'data-step');
    await p.locator(`[data-testid="${id}"]`).first().click(); await p.waitForTimeout(150);
    const next = p.locator('[data-testid=step-next]');
    if ((await p.getAttribute('.grid', 'data-step')) === step && await next.isEnabled()) { await next.click(); await p.waitForTimeout(200); }
  }
  if (save) { await p.click('[data-testid=panel-done]'); await p.waitForSelector('.editor', { state: 'detached' }); await p.waitForTimeout(500); }
}
/** Open the editor for an object and move forward (taking the chosen or first tile) until `step` shows. */
export async function editorTo(p, objectId, step) {
  await p.evaluate((id) => window.__agneya.store.getState().select(id), objectId);
  await p.waitForSelector('.editor .grid .tile');
  for (let i = 0; i < 5 && (await p.getAttribute('.grid', 'data-step')) !== step; i++) {
    // on the Type step take a type (a ready-made option has no later steps)
    if (!(await p.locator('.grid .tile.on:not([data-testid^=option-])').count())) { await p.locator('.grid .tile:not([data-testid^=option-])').first().click(); await p.waitForTimeout(150); }
    await p.click('[data-testid=step-next]'); await p.waitForTimeout(250);
  }
}
