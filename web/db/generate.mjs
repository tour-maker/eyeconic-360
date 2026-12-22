// Generations: queue a job, run it in the background with the chosen model (falling back to the next one), paste the result
// back onto the original inside the chosen zones, save it as version N of the room. Runs inside the server process:
// a restart loses running jobs, so recoverStuck() marks them failed at startup (the visitor can press Generate again).
import { resolveSelections } from './selections.mjs';
import { showroomDataset, showroomsOn, aiLimits } from './showrooms.mjs';
import { buildPrompt, cleanCustom } from './prompt.mjs';
import { restyleOf, restylePrompt, BUDGET_NAMES } from './restyle.mjs';
import { composite, markArea, cleanMask, composeLayers, rgbOf, maskOf, changeInside, headroom, scaleBox } from './composite.mjs';
import { addImage, addClientZone, saveAutoZones } from './rooms.mjs';
import { PROVIDERS, available, aiSettings, costOf } from './providers/index.mjs';
import { detect } from './zones.mjs';
import { checkChanges, stressPrompt } from './verify.mjs';
import { themeSlot, findTheme, saveTheme, sizeOf } from './themeCache.mjs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

export const TEMPLE_GROW = 2;   // a temple's red area = the drawn outline x this (see scaleBox)
export const MAX_PARALLEL = () => Number(process.env.GEN_PARALLEL || 3);   // calls to models at the same time
const PER_HOUR = (s) => Number(process.env.GEN_PER_HOUR || s.perVisitorHour);   // AI previews per visitor per hour (admin: perVisitorHour, default 10): protects the model bill
export const MIN_CHANGE = () => Number(process.env.AI_MIN_CHANGE || 6);    // an AI edit must change its area by at least this much (mean RGB difference, 0-255)
export const MAX_QUICK = 3 * 1024 * 1024;                           // the visitor's quick preview, sent along as the fallback picture
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

let running = 0;
const waiting = [];
async function slot(fn) {
  if (running >= MAX_PARALLEL()) await new Promise((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; waiting.shift()?.(); }
}

const defaultFetch = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`could not read ${url} (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
};

const line = (e) => (e.mode === 'custom' ? [e.request || 'Your own product', e.colourName] : e.mode === 'area' ? [e.colourName, e.finishName] : [e.typeName, e.variantName, e.finishName, e.colourName]).filter(Boolean).join(' · ').slice(0, 120);
export const restyleBuild = (room, restyle, edits) => ({ prompt: restylePrompt({ roomType: room.roomType, ...restyle, products: edits }), refs: edits.map((e) => e.refKey).filter(Boolean) });
const restylePicks = (restyle, edits) => [{ label: 'Whole room', line: `${restyle.theme.name} · ${BUDGET_NAMES[restyle.budget]} budget`, hex: null },
  ...edits.map((e) => ({ variantId: e.variantId, colourId: e.colourId, label: e.typeName, line: line(e), hex: e.hex ?? null }))];

/** Check everything, save a queued row, start the job, return at once. */
export async function startGeneration(sql, store, room, { selections, customText, provider, quick, base, showroom }, deps = {}) {
  const providers = deps.providers ?? PROVIDERS;
  const settings = await aiSettings(sql);
  // ABSOLUTE RULE: nothing AI runs unless the admin switched "AI previews" on (default off). deps.together = the earlier one-call path (tests).
  if (!settings.pipeline && !deps.together) throw fail(403, 'AI previews are off. Your quick preview is saved.', 'off');
  const avail = await available(sql, providers);
  if (!avail.length) throw fail(503, 'No model is available right now. Please try again later.');
  const chosen = provider || avail[0].id;
  if (!avail.some((a) => a.id === chosen)) throw fail(400, 'That model is not available.');

  // base = change an earlier picture of this room: it becomes the photo the model edits
  const editing = base !== undefined && base !== null;
  if (editing) {
    const [from] = Number.isInteger(base) ? await sql`select i.storage_key from generations g join images i on i.id = g.result_image_id
      where g.room_id = ${room.id} and g.version = ${base} and g.status = 'done'` : [];
    if (!from) throw fail(400, 'That picture is not available any more.');
    room = { ...room, workUrl: store.url(from.storage_key) };
  }

  // a theme picture: the whole room redesigned (db/restyle.mjs), no catalogue items
  // The rest of the selections are the catalogue products it must use: their pictures are the references.
  const wanted = Array.isArray(selections) ? selections[0]?.restyle : undefined;
  const restyle = wanted ? restyleOf(wanted) : null;
  if (wanted && !restyle) throw fail(400, 'That theme is not available.');
  const items = restyle ? selections.slice(1) : selections;
  const edits = restyle && !items.length ? [] : await resolveSelections(sql, room, items, {
    // a workspace link (/s/<slug>/): its own products too. Its catalogue is public (the link serves it), so the slug is enough.
    catalogue: showroomsOn() && typeof showroom === 'string' && showroom ? () => showroomDataset(sql, showroom, async () => null) : null,
  });
  // an earlier picture may hold several of a kind (two sofas): a new product replaces each one
  if (editing) for (const e of edits) if (e.mode === 'product' && !e.areaMask) e.label = `${e.label} (every ${String(e.typeName).toLowerCase()} in the picture)`;

  // A demo room's theme picture is shared (db/themeCache.mjs): one made before is used again, with no model call and
  // outside both limits.
  const shared = restyle && room.demoRoom && !editing
    ? await themeSlot(room, { size: sizeOf(wanted.size), ...restyle }, restyleBuild(room, restyle, edits), edits, deps) : null;
  const hit = shared && await findTheme(sql, shared);
  if (hit) {
    const [done] = await sql`insert into generations (room_id, client_id, version, selections, prompt, provider, provider_used, model, status, result_image_id, cost, progress)
      values (${room.id}, ${room.clientId}, (select coalesce(max(version), 0) + 1 from generations where room_id = ${room.id}),
              ${sql.json(restylePicks(restyle, edits))}, ${restyleBuild(room, restyle, edits).prompt}, ${chosen}, ${chosen}, ${hit.model ?? null}, 'done', ${hit.imageId}, 0,
              ${sql.json({ done: 1, total: 1, current: '', calls: 0, cached: true })})
      returning id`;
    const [row] = await select(sql, sql`g.id = ${done.id}`);
    return { ...view(store, row), _job: Promise.resolve() };
  }

  // both limits are quiet for the visitor (BUG-REPORT #20): the studio keeps its quick preview and shows no error
  const [{ n }] = await sql`select count(*)::int as n from generations where client_id = ${room.clientId} and created_at > now() - interval '1 hour' and (progress->>'cached') is distinct from 'true'`;
  // a workspace may have its own total (admin > Workspaces > AI picture limit): how many AI pictures all its visitors may make in all
  const wl = showroomsOn() ? await aiLimits(sql, room.clientId, showroom).catch(() => null) : null;
  if (n >= PER_HOUR(settings)) throw fail(429, 'You have made a lot of AI pictures just now. Please try again in an hour. Your quick preview is saved.', 'visitor');
  if (wl?.total != null && wl.totalUsed >= wl.total) throw fail(429, 'All AI pictures for this studio are used up. Please ask the studio team for more.', 'cap');
  if (!deps.together && (await usageToday(sql)).cost + Math.min(...avail.map((a) => costOf(a.id))) > settings.dailyBudgetUsd) throw fail(429, 'AI pictures are resting for today. Please try again tomorrow. Your quick preview is saved.', 'cap');
  const quickBuf = deps.together ? null : await readQuick(quick);
  if ((await sql`select 1 from generations where room_id = ${room.id} and status in ('queued','running')`).length) throw fail(409, 'A picture for this room is already being made.');

  // drawn areas (visitor's own photo): save each as a zone and make its red-marked helper picture
  if (!restyle && edits.some((e) => e.areaMask)) {
    const base = await (deps.fetchBuf ?? defaultFetch)(room.workUrl);
    for (const e of edits.filter((x) => x.areaMask)) {
      let m = await cleanMask(e.areaMask, room.width, room.height);
      // a temple (mandir) is shown at its real size, usually bigger than the outline round the old one: the red area the model sees
      // (and the area pasted back) is a box twice the size of the drawn outline
      if (m.bbox && m.share >= 0.002 && e.category === 'temples' && e.mode === 'product') m = await scaleBox(m.png, room.width, room.height, TEMPLE_GROW);
      if (!m.bbox || m.share < 0.002) throw fail(400, 'The area you drew is too small. Draw a bigger area.');
      e.zoneId = await addClientZone(sql, store, room, { label: e.label, png: m.png, bbox: m.bbox });
      const markKey = `clients/${room.clientId}/rooms/${room.id}/masks/${e.zoneId}-marked.jpg`;
      await store.put(markKey, await markArea(base, m.png));
      if (e.mode === 'area') e.refKey = markKey; else e.markKey = markKey;   // colour only: the marked picture is its one image; with an item: it comes before the item's picture
      e.maskPng = m.png; e.maskHash = createHash('sha256').update(m.png).digest('hex').slice(0, 32);
      delete e.areaMask;
    }
  }
  // the visitor's own product picture: kept with the room, sent to the model like a catalogue picture
  for (const e of edits.filter((x) => x.image)) {
    e.imageHash = createHash('sha256').update(e.image).digest('hex').slice(0, 32);
    e.refKey = `clients/${room.clientId}/rooms/${room.id}/refs/${e.imageHash}.jpg`;
    await store.put(e.refKey, e.image);
    delete e.image;
  }
  const built = restyle ? restyleBuild(room, restyle, edits) : buildPrompt({ roomType: room.roomType, edits, customText });
  built.grow = edits.some((e) => (e.mode === 'product' || e.mode === 'custom') && e.markKey);   // an item swapped inside a drawn outline: the new item may be a little wider, so let it blend past the outline

  // what the visitor sees later on the right of the picture: which part, and what it became (kept next to the ids)
  const picks = restyle ? restylePicks(restyle, edits) : edits.map((e) => ({ zoneId: e.zoneId, variantId: e.variantId, colourId: e.colourId, label: String(e.shown || e.label || '').slice(0, 60), line: line(e), hex: e.hex ?? null }));
  const [g] = await sql`insert into generations (room_id, client_id, version, selections, custom_text, prompt, provider, status)
    values (${room.id}, ${room.clientId}, (select coalesce(max(version), 0) + 1 from generations where room_id = ${room.id}),
            ${sql.json(picks)}, ${cleanCustom(customText) || null}, ${built.prompt}, ${chosen}, 'queued')
    returning id, version`;
  // the engine (BUG-REPORT #22): ONE model call with every change, as in the teammate's working version (c4c064d): drawn parts are
  // red-marked and pasted back inside their outline only; "change all" keeps the model's picture. AI_ENGINE=layers = one call per change.
  // the room outlines belong to the original photo: on an earlier picture they would cut the new item off
  // a temple (mandir) at its real size: the model's whole picture is the result (pasting only a box of it back left a soft haze
  // round the temple and could cut it); the red box in the helper picture is still what tells it where and how big
  const templeFull = edits.some((e) => e.mode === 'product' && e.category === 'temples' && e.markKey);
  const noPaste = (editing && !edits.some((e) => e.maskPng)) || templeFull;
  const job = (editing || restyle || deps.together || process.env.AI_ENGINE !== 'layers' ? runJob(sql, store, { id: g.id, version: g.version, room, built, chosen, check: !restyle, noPaste, shared, total: picks.length, budget: deps.together ? null : settings.dailyBudgetUsd }, deps)
    : runLayers(sql, store, { id: g.id, version: g.version, room, edits, chosen, quick: quickBuf, budget: settings.dailyBudgetUsd }, deps)).catch((e) => console.error('generation', g.id, e?.message));
  return { id: g.id, version: g.version, status: 'queued', _job: job };
}

async function runJob(sql, store, { id, version, room, built, chosen, total = 1, budget = null, check: verify = true, noPaste = false, shared = null }, deps) {
  const providers = deps.providers ?? PROVIDERS;
  const get = deps.fetchBuf ?? defaultFetch;
  await slot(async () => {
    const t0 = Date.now();
    await sql`update generations set status = 'running', progress = ${sql.json({ done: 0, total, current: '' })} where id = ${id}`;
    const spent = { calls: 0, cost: 0 };
    try {
      const [base, ...refs] = await Promise.all([get(room.workUrl), ...built.refs.map((k) => get(store.url(k)))]);
      const sels = (await sql`select selections from generations where id = ${id}`)[0].selections;
      const zoneIds = sels.map((s) => s.zoneId).filter(Boolean);
      // demo rooms have no outlines: their picture is kept as the model made it, like a "change all"
      const hasWhole = noPaste || !!room.demoRoom || zoneIds.length < sels.length;
      const maskRows = hasWhole || !zoneIds.length ? [] : await sql`select i.storage_key from room_zones z join images i on i.id = z.mask_image_id where z.room_id = ${room.id} and z.id in ${sql(zoneIds)}`;
      const masks = await Promise.all(maskRows.map((m) => get(store.url(m.storage_key))));

      const order = [chosen, ...(await available(sql, providers)).map((a) => a.id).filter((x) => x !== chosen)];
      const errors = [];
      const book = async (pid) => {                          // each call is booked against today's budget first (quiet when over)
        if (budget === null) return true;
        if (!(await takeCall(sql, costOf(pid), budget))) { errors.push(`${pid}: daily budget reached`); return false; }
        spent.calls++; spent.cost += costOf(pid); return true;
      };
      const make = async (prompt) => {
        for (const pid of order) {
          if (!(await book(pid))) continue;
          try { return { ...(await providers[pid].edit({ room: base, refs, prompt, width: room.width, height: room.height })), pid }; }
          catch (e) { errors.push(`${pid}: ${String(e?.message).slice(0, 300)}`); console.error('generation', id, pid, e?.message); }
        }
        return null;
      };
      let made = await make(built.prompt);
      if (!made) throw new Error(errors.join(' | '));
      let done = await composite({ base, out: made.image, masks, grow: built.grow });

      // did every change really happen? (Gemini yes/no per change). One missed: redo once with it stressed (BUG-REPORT #24)
      const notes = [];
      const items = sels.map((x, i) => ({ i, text: [x.label, x.line].filter(Boolean).join(': ') })).filter((x) => x.text);
      if (verify && budget !== null && !deps.noVerify && process.env.AI_VERIFY !== 'off' && items.length && await book('verify')) {
        const check = await (deps.checkChanges ?? checkChanges)(base, done.final, items);
        const missed = (check ?? []).filter((c) => !c.done).map((c) => items.find((x) => x.i === c.i)?.text).filter(Boolean);
        if (missed.length) {
          notes.push(`Checked: missed ${missed.join('; ')}. Made again once.`);
          await sql`update generations set progress = ${sql.json({ done: 0, total, current: 'again', retry: true })} where id = ${id}`;
          const again = await make(stressPrompt(built.prompt, missed));
          if (again) { made = again; done = await composite({ base, out: made.image, masks, grow: built.grow }); }
          else notes.push('The second try could not be made; the first picture is kept.');
        } else if (check) notes.push('Checked: every change is there.');
      }

      const dir = `clients/${room.clientId}/rooms/${room.id}/gen`;
      const rawId = await addImage(sql, store, `${dir}/v${version}-raw.png`, made.image, 'generated', { width: room.width, height: room.height, model: made.model, prompt: built.prompt });
      const finId = await addImage(sql, store, `${dir}/v${version}.jpg`, done.final, 'generated', { width: room.width, height: room.height, model: made.model, prompt: built.prompt });
      await sql`update generations set status = 'done', provider_used = ${made.pid}, model = ${made.model}, result_image_id = ${finId}, raw_image_id = ${rawId},
        secs = ${Math.round((Date.now() - t0) / 100) / 10}, drift = ${done.drift}, pasted_back = ${done.pastedBack}, error = ${errors.length ? errors.join(' | ').slice(0, 1000) : null},
        notes = ${sql.json(notes)}, progress = ${sql.json({ done: total, total, current: '', calls: spent.calls })}${budget !== null ? sql`, cost = ${Math.round(spent.cost * 10000) / 10000}` : sql``} where id = ${id}`;
      if (shared) await saveTheme(sql, store, shared, { image: done.final, width: room.width, height: room.height, provider: made.pid, model: made.model })
        .catch((e) => console.error('theme cache:', e?.message));   // the visitor's picture is already saved
    } catch (e) {
      await sql`update generations set status = 'failed', error = ${String(e?.message).slice(0, 1000)}, secs = ${Math.round((Date.now() - t0) / 100) / 10}${budget !== null ? sql`, cost = ${Math.round(spent.cost * 10000) / 10000}` : sql``} where id = ${id}`;
      throw e;
    }
  });
}

// ---- one AI edit per change (BUG-REPORT #18) ----

/** The quick preview the studio sends along (data URL or base64 JPEG/PNG/WebP), or null. */
async function readQuick(q) {
  if (typeof q !== 'string' || !q) return null;
  const b64 = q.replace(/^data:image\/(jpeg|png|webp);base64,/, '');
  if (b64.length > MAX_QUICK * 1.4 || !/^[A-Za-z0-9+/=]+$/.test(b64)) throw fail(400, 'The preview picture is too large.');
  const buf = Buffer.from(b64, 'base64');
  try { const m = await sharp(buf).metadata(); if (!['jpeg', 'png', 'webp'].includes(m.format ?? '')) throw 0; } catch { throw fail(400, 'The preview picture could not be read.'); }
  return buf;
}

/** Model calls and their cost (US$) today, whole site. No table / no database: zeros. */
export async function usageToday(sql) {
  try { const r = (await sql`select calls, cost from ai_usage where day = current_date`)[0]; return { calls: Number(r?.calls ?? 0), cost: Number(r?.cost ?? 0) }; } catch { return { calls: 0, cost: 0 }; }
}
/** Book one call of `cost` US$ against today's budget; false when it would go over (then the call must not be made). */
export async function takeCall(sql, cost, budget) {
  if (!(budget > 0) || cost > budget) return false;
  const r = await sql`insert into ai_usage (day, calls, cost) values (current_date, 1, ${cost})
    on conflict (day) do update set calls = ai_usage.calls + 1, cost = ai_usage.cost + ${cost} where ai_usage.cost + ${cost} <= ${budget} returning calls`;
  return r.length > 0;
}

const roomRef = (room) => (room.demoRoom ? `demo:${room.demoRoom}` : `img:${room.workImageId ?? room.id}`);
/** The cache key of one layer: same photo + same part + same pick + same prompt = same patch, no model call. */
export function layerKey(room, e, prompt) {
  const part = e.maskHash ? `mask:${e.maskHash}` : e.objectKey ? `obj:${e.objectKey}` : e.zoneId ? `zone:${e.zoneId}` : `whole:${e.label}`;
  return createHash('sha256').update(JSON.stringify([roomRef(room), part, e.variantId ?? null, e.colourId ?? null, e.colourName ?? null, e.hex ?? null, e.finishName ?? null, e.mode, prompt, ...(e.imageHash ? [e.imageHash] : [])])).digest('hex').slice(0, 40);
}

/** Try the chosen model, then the others; each call is booked against today's budget first (spent.cost adds up).
 *  Returns { image, model, pid }, or null with the reasons in `errors`. */
async function callModel(sql, order, providers, args, errors, budget, spent) {
  for (const pid of order) {
    const cost = costOf(pid);
    if (!(await takeCall(sql, cost, budget))) { errors.push(`${pid}: daily budget reached`); continue; }
    spent.calls++; spent.cost += cost;
    try { return { ...(await providers[pid].edit(args)), pid }; }
    catch (e) { errors.push(`${pid}: ${String(e?.message).slice(0, 300)}`); }
  }
  return null;
}

const SURFACE_ZONE = { floor: 'floor', wall: 'wall', ceiling: 'ceiling' };
/**
 * "Change all the floor" on an uploaded photo (BUG-REPORT #20): the area = the room's auto zones of that kind (floor, wall,
 * ceiling, or the item's type, e.g. every sofa). No auto zones yet: the AI finds them once (zones.mjs detect, booked against the
 * budget) and they are saved, so the next time costs nothing. Returns a mask PNG, or null (nothing found: that part is skipped).
 */
async function wholeArea(sql, store, room, e, ctx) {
  const want = SURFACE_ZONE[e.category] ?? e.typeSlug;
  if (!want) return null;
  if (!ctx.auto) {
    const rows = await sql`select z.zone, i.storage_key from room_zones z join images i on i.id = z.mask_image_id where z.room_id = ${room.id} and z.source = 'auto'`;
    ctx.auto = await Promise.all(rows.map(async (r) => ({ zone: r.zone, mask: await ctx.get(store.url(r.storage_key)) })));
  }
  if (!ctx.auto.length && !ctx.detected) {
    ctx.detected = true;
    if (await takeCall(sql, costOf('zones'), ctx.budget)) {
      ctx.spent.calls++; ctx.spent.cost += costOf('zones');
      try {
        const found = await (ctx.detect ?? detect)(ctx.base, ctx.w, ctx.h);
        if (found.length) await saveAutoZones(sql, store, room.id, room.clientId, found, ctx.w, ctx.h);
        ctx.auto = found.map((z) => ({ zone: z.zone, mask: z.mask }));
      } catch (err) { ctx.errors.push(`zones: ${String(err?.message).slice(0, 200)}`); }
    } else ctx.errors.push('zones: daily budget reached');
  }
  const parts = ctx.auto.filter((z) => z.zone === want);
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0].mask;
  const u = new Uint8Array(ctx.w * ctx.h);                 // several of them (two sofas): one area
  for (const p of parts) { const m = await maskOf(p.mask, ctx.w, ctx.h); for (let i = 0; i < u.length; i++) if (m[i]) u[i] = 255; }
  return sharp(Buffer.from(u), { raw: { width: ctx.w, height: ctx.h, channels: 1 } }).png().toBuffer();
}

const partName = (e) => String(e.shown || e.label || 'part').toLowerCase();

/**
 * A version = the ORIGINAL photo + one layer per change (area mask + result patch), applied in order.
 * Each change: its own model call with only that change, checked (did its area really change?), retried once, else the
 * quick preview's pixels for that area and a gentle note. Layers are cached, so a change already made on this photo costs no call.
 */
async function runLayers(sql, store, { id, version, room, edits, chosen, quick, budget }, deps) {
  const providers = deps.providers ?? PROVIDERS;
  const get = deps.fetchBuf ?? defaultFetch;
  await slot(async () => {
    const t0 = Date.now();
    const total = edits.length;
    const progress = (done, current) => sql`update generations set status = 'running', progress = ${sql.json({ done, total, current })} where id = ${id}`;
    try {
      await progress(0, String(edits[0]?.shown || edits[0]?.label || ''));
      const base = await get(room.workUrl);
      const { width: w, height: h } = await sharp(base).metadata();
      const baseRgb = await rgbOf(base, w, h);
      const zoneIds = edits.map((e) => e.zoneId).filter(Boolean);
      const zoneRows = zoneIds.length && !room.demoRoom ? await sql`select z.id, z.object_key, i.storage_key from room_zones z join images i on i.id = z.mask_image_id where z.room_id = ${room.id} and z.id in ${sql(zoneIds)}` : [];
      const zone = new Map(zoneRows.map((r) => [r.id, r]));
      const order = [chosen, ...(await available(sql, providers)).map((a) => a.id).filter((x) => x !== chosen)];
      const layers = [], notes = [], errors = [], used = [];
      const spent = { calls: 0, cost: 0 };
      const ctx = { get, base, w, h, budget, spent, errors, detect: deps.detect };
      let hits = 0;
      for (let i = 0; i < edits.length; i++) {
        const e = edits[i];
        if (i) await progress(i, String(e.shown || e.label || ''));
        const z = e.zoneId ? zone.get(e.zoneId) : null;
        if (z?.object_key) e.objectKey = z.object_key;
        if (e.zoneId && !z && !e.maskPng && !room.demoRoom) { notes.push(`The ${partName(e)} kept the quick preview`); continue; }     // no outline saved for it: never edit outside an area
        let maskBuf = e.maskPng ?? (z ? await get(store.url(z.storage_key)) : null);   // no mask: a "change all" (the whole picture)
        if (!maskBuf && !room.demoRoom && e.mode !== 'custom') {                // "change all" on an uploaded photo: the area the AI found, never the whole picture
          maskBuf = await wholeArea(sql, store, room, e, ctx);
          if (!maskBuf) { notes.push(`The ${partName(e)} kept the quick preview`); continue; }
        }
        const mask = maskBuf ? await maskOf(maskBuf, w, h) : new Uint8Array(w * h).fill(255);
        const pasteMask = e.maskPng && e.mode === 'product' ? await headroom(maskBuf, w, h) : maskBuf;   // a new item may be taller than the old
        const built = buildPrompt({ roomType: room.roomType, edits: [e] });             // only this change (free text has no area: kept on the row, not sent)
        const key = layerKey(room, e, built.prompt);
        const cached = (await sql`select storage_key from ai_layers where key = ${key}`)[0];
        if (cached) {
          try { layers.push({ patch: await get(store.url(cached.storage_key)), mask: pasteMask }); hits++; continue; } catch { /* file gone: make it again */ }
        }
        const refs = await Promise.all(built.refs.map((k) => get(store.url(k))));
        let made = null;
        for (let attempt = 0; attempt < 2 && !made; attempt++) {
          const out = await callModel(sql, order, providers, { room: base, refs, prompt: built.prompt, width: w, height: h }, errors, budget, spent);
          if (!out) { if (errors.at(-1)?.endsWith('daily budget reached')) break; continue; }
          const rgb = await rgbOf(out.image, w, h);
          const change = changeInside(baseRgb, rgb, mask);
          if (change >= MIN_CHANGE()) made = { ...out, rgb, change };
          else errors.push(`${out.pid}: the ${partName(e)} barely changed (${change.toFixed(1)})`);
        }
        if (made) {
          const patch = await sharp(made.rgb, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
          const storageKey = `ai-layers/${key}.jpg`;
          await store.put(storageKey, patch);
          await sql`insert into ai_layers (key, room_ref, object_ref, storage_key, provider, model, change)
            values (${key}, ${roomRef(room)}, ${e.objectKey ?? e.maskHash ?? e.zoneId ?? null}, ${storageKey}, ${made.pid}, ${made.model ?? null}, ${Math.round(made.change * 100) / 100})
            on conflict (key) do nothing`;
          layers.push({ patch, mask: pasteMask });
          used.push(made);
        } else {
          if (quick) layers.push({ patch: quick, mask: maskBuf });   // the quick preview's pixels, for this part only
          notes.push(`The ${partName(e)} kept the quick preview`);
        }
      }
      if (!layers.length) throw new Error(`nothing to change: ${notes.join('; ')}`);   // e.g. no floor found in the photo: the visitor keeps the quick preview
      const done = await composeLayers(base, layers);
      const dir = `clients/${room.clientId}/rooms/${room.id}/gen`;
      const model = used.at(-1)?.model ?? (hits ? 'cache' : 'quick');
      const finId = await addImage(sql, store, `${dir}/v${version}.jpg`, done.final, 'generated', { width: w, height: h, model });
      await sql`update generations set status = 'done', provider_used = ${used.at(-1)?.pid ?? chosen}, model = ${model}, result_image_id = ${finId},
        secs = ${Math.round((Date.now() - t0) / 100) / 10}, pasted_back = ${true}, notes = ${sql.json(notes)}, cost = ${Math.round(spent.cost * 10000) / 10000},
        progress = ${sql.json({ done: total, total, current: '', calls: spent.calls, cached: hits })},
        error = ${errors.length ? errors.join(' | ').slice(0, 1000) : null} where id = ${id}`;
    } catch (e) {
      await sql`update generations set status = 'failed', error = ${String(e?.message).slice(0, 1000)}, secs = ${Math.round((Date.now() - t0) / 100) / 10} where id = ${id}`;
      throw e;
    }
  });
}

/** What the visitor may see (never the prompt, model errors or drift). */
export const view = (store, g) => ({
  id: g.id, roomId: g.room_id, version: g.version, status: g.status,
  provider: g.provider, providerUsed: g.provider_used, fellBack: !!g.provider_used && g.provider_used !== g.provider,
  changes: (Array.isArray(g.selections) ? g.selections : []).filter((s) => s?.label || s?.line).map((s) => ({ label: s.label ?? '', line: s.line ?? '', hex: s.hex ?? null })),
  resultUrl: g.result_key ? store.url(g.result_key) : null, pastedBack: g.pasted_back, createdAt: g.created_at,
  progress: g.progress ? { done: g.progress.done ?? 0, total: g.progress.total ?? 0, current: String(g.progress.current ?? '') } : null,
  notes: Array.isArray(g.notes) ? g.notes.map(String).slice(0, 10) : [],
  error: g.status === 'failed' ? 'We could not make this picture. Please try again or choose another model.' : null,
});
const select = (sql, where) => sql`
  select g.*, i.storage_key as result_key from generations g
  join client_rooms r on r.id = g.room_id left join images i on i.id = g.result_image_id
  where ${where} order by g.version desc`;

export async function getGeneration(sql, store, id, token, hash) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !token) return null;
  const [g] = await select(sql, sql`g.id = ${id} and r.token_hash = ${hash(token)}`);
  return g ? view(store, g) : null;
}
export async function listGenerations(sql, store, roomId, token, hash) {
  if (!/^[0-9a-f-]{36}$/.test(roomId) || !token) return [];
  return (await select(sql, sql`g.room_id = ${roomId} and r.token_hash = ${hash(token)}`)).map((g) => view(store, g));
}

export const recoverStuck = (sql) => sql`update generations set status = 'failed', error = 'Server restarted' where status in ('queued','running')`;
