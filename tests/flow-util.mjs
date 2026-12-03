// Shared by the visitor tests: answer /api/lead without sending anything, and walk past step 1.
export async function stubLeads(ctx, seen = []) {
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
