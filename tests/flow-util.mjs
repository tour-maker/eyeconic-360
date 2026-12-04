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
  await p.waitForSelector('[data-testid=welcome] .room-card img');
}

// The room screen keeps rooms, compare, take home, theme and new visitor in the island menu, and the panel
// shows one step at a time (Type, Variant, Finish, Colour). prep() opens whatever holds a control first.
const MENU = /^(room-|menu-|top-share$|theme$|tool-new$)/;
const STEP = [[/^(option-|type-)/, 'type'], [/^variant-/, 'variant'], [/^surface-/, 'finish'], [/^colour-/, 'colour']];
const shown = (p, id) => p.locator(`[data-testid="${id}"]`).first().isVisible().catch(() => false);
export async function prep(p, id) {
  if (await shown(p, id)) return;
  if (/^(tool-save|design-compare|dr-)/.test(id) && await shown(p, 'design-strip')) { await p.locator('[data-testid=design-strip]').click(); await p.waitForTimeout(350); return; }
  if (MENU.test(id) && await shown(p, 'island')) { await p.locator('[data-testid=island]').click(); await p.waitForTimeout(350); return; }
  const s = STEP.find(([re]) => re.test(id));
  if (s && await p.locator(`[data-testid=step-${s[1]}]`).count()) {
    await p.locator(`[data-testid=step-${s[1]}]`).click(); await p.waitForTimeout(250);
  }
}
/** Make page.click / page.$eval open the menu or panel step that holds a control before using it. */
export function adapt(p) {
  if (p.__adapted) return p; p.__adapted = true;
  const idOf = (sel) => typeof sel === 'string' && sel.match(/^\[data-testid="?([^\]"]+)"?\]$/)?.[1];
  for (const m of ['click', 'tap', 'dblclick', 'hover', 'check']) {
    const orig = p[m].bind(p);
    p[m] = async (sel, ...a) => { const id = idOf(sel); if (id) await prep(p, id); return orig(sel, ...a); };
  }
  return p;
}
