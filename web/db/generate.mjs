// Generations: queue a job, run it in the background with the chosen model (falling back to the next one), paste the result
// back onto the original inside the chosen zones, save it as version N of the room. Runs inside the server process:
// a restart loses running jobs, so recoverStuck() marks them failed at startup (the visitor can press Generate again).
import { resolveSelections } from './selections.mjs';
import { buildPrompt, cleanCustom } from './prompt.mjs';
import { composite, markArea, cleanMask, composeLayers, rgbOf, maskOf, changeInside } from './composite.mjs';
import { addImage, addClientZone } from './rooms.mjs';
import { PROVIDERS, available, aiSettings } from './providers/index.mjs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const MAX_PARALLEL = () => Number(process.env.GEN_PARALLEL || 3);   // calls to models at the same time
const PER_DAY = (s) => Number(process.env.GEN_PER_DAY || s.perVisitor);   // per visitor per 24 h (admin: perVisitor, default 10): protects the model bill
const MIN_CHANGE = () => Number(process.env.AI_MIN_CHANGE || 6);    // an AI edit must change its area by at least this much (mean RGB difference, 0-255)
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

/** Check everything, save a queued row, start the job, return at once. */
export async function startGeneration(sql, store, room, { selections, customText, provider, quick }, deps = {}) {
  const providers = deps.providers ?? PROVIDERS;
  const settings = await aiSettings(sql);
  // ABSOLUTE RULE: nothing AI runs unless the admin switched "AI previews" on (default off). deps.together = the earlier one-call path (tests).
  if (!settings.pipeline && !deps.together) throw fail(403, 'AI previews are off. Your quick preview is saved.', 'off');
  const avail = await available(sql, providers);
  if (!avail.length) throw fail(503, 'No model is available right now. Please try again later.');
  const chosen = provider || avail[0].id;
  if (!avail.some((a) => a.id === chosen)) throw fail(400, 'That model is not available.');

  const edits = await resolveSelections(sql, room, selections);

  const [{ n }] = await sql`select count(*)::int as n from generations where client_id = ${room.clientId} and created_at > now() - interval '1 day'`;
  if (n >= PER_DAY(settings)) throw fail(429, 'Daily limit reached. Please come back tomorrow.', 'visitor');
  if (!deps.together && settings.dailyCap - await callsToday(sql) <= 0) throw fail(429, 'AI previews are resting for today. Your quick preview is saved.', 'cap');
  const quickBuf = deps.together ? null : await readQuick(quick);
  if ((await sql`select 1 from generations where room_id = ${room.id} and status in ('queued','running')`).length) throw fail(409, 'A picture for this room is already being made.');

  // drawn areas (visitor's own photo): save each as a zone and make its red-marked helper picture
  if (edits.some((e) => e.areaMask)) {
    const base = await (deps.fetchBuf ?? defaultFetch)(room.workUrl);
    for (const e of edits.filter((x) => x.areaMask)) {
      const m = await cleanMask(e.areaMask, room.width, room.height);
      if (!m.bbox || m.share < 0.002) throw fail(400, 'The area you drew is too small. Draw a bigger area.');
      e.zoneId = await addClientZone(sql, store, room, { label: e.label, png: m.png, bbox: m.bbox });
      const markKey = `clients/${room.clientId}/rooms/${room.id}/masks/${e.zoneId}-marked.jpg`;
      await store.put(markKey, await markArea(base, m.png));
      if (e.mode === 'area') e.refKey = markKey; else e.markKey = markKey;   // colour only: the marked picture is its one image; with an item: it comes before the item's picture
      e.maskPng = m.png; e.maskHash = createHash('sha256').update(m.png).digest('hex').slice(0, 32);
      delete e.areaMask;
    }
  }
  const built = buildPrompt({ roomType: room.roomType, edits, customText });
  built.grow = edits.some((e) => e.mode === 'product' && e.markKey);   // an item swapped inside a drawn outline: the new item may be a little wider, so let it blend past the outline

  // what the visitor sees later on the right of the picture: which part, and what it became (kept next to the ids)
  const line = (e) => (e.mode === 'area' ? [e.colourName, e.finishName] : [e.typeName, e.variantName, e.finishName, e.colourName]).filter(Boolean).join(' · ').slice(0, 120);
  const picks = edits.map((e) => ({ zoneId: e.zoneId, variantId: e.variantId, colourId: e.colourId, label: String(e.shown || e.label || '').slice(0, 60), line: line(e), hex: e.hex ?? null }));
  const [g] = await sql`insert into generations (room_id, client_id, version, selections, custom_text, prompt, provider, status)
    values (${room.id}, ${room.clientId}, (select coalesce(max(version), 0) + 1 from generations where room_id = ${room.id}),
            ${sql.json(picks)}, ${cleanCustom(customText) || null}, ${built.prompt}, ${chosen}, 'queued')
    returning id, version`;
  const job = (deps.together ? runJob(sql, store, { id: g.id, version: g.version, room, built, chosen }, deps)
    : runLayers(sql, store, { id: g.id, version: g.version, room, edits, chosen, quick: quickBuf, cap: settings.dailyCap }, deps)).catch((e) => console.error('generation', g.id, e?.message));
  return { id: g.id, version: g.version, status: 'queued', _job: job };
}

async function runJob(sql, store, { id, version, room, built, chosen }, deps) {
  const providers = deps.providers ?? PROVIDERS;
  const get = deps.fetchBuf ?? defaultFetch;
  await slot(async () => {
    const t0 = Date.now();
    await sql`update generations set status = 'running' where id = ${id}`;
    try {
      const [base, ...refs] = await Promise.all([get(room.workUrl), ...built.refs.map((k) => get(store.url(k)))]);
      const sels = (await sql`select selections from generations where id = ${id}`)[0].selections;
      const zoneIds = sels.map((s) => s.zoneId).filter(Boolean);
      const hasWhole = zoneIds.length < sels.length;       // a "change all" has no outline to paste back into: the model's picture is kept as it is
      const maskRows = hasWhole || !zoneIds.length ? [] : await sql`select i.storage_key from room_zones z join images i on i.id = z.mask_image_id where z.room_id = ${room.id} and z.id in ${sql(zoneIds)}`;
      const masks = await Promise.all(maskRows.map((m) => get(store.url(m.storage_key))));

      const order = [chosen, ...(await available(sql, providers)).map((a) => a.id).filter((x) => x !== chosen)];
      const errors = [];
      let made = null;
      for (const pid of order) {
        try { made = { ...(await providers[pid].edit({ room: base, refs, prompt: built.prompt, width: room.width, height: room.height })), pid }; break; }
        catch (e) { errors.push(`${pid}: ${String(e?.message).slice(0, 300)}`); console.error('generation', id, pid, e?.message); }
      }
      if (!made) throw new Error(errors.join(' | '));

      const done = await composite({ base, out: made.image, masks, grow: built.grow });
      const dir = `clients/${room.clientId}/rooms/${room.id}/gen`;
      const rawId = await addImage(sql, store, `${dir}/v${version}-raw.png`, made.image, 'generated', { width: room.width, height: room.height, model: made.model, prompt: built.prompt });
      const finId = await addImage(sql, store, `${dir}/v${version}.jpg`, done.final, 'generated', { width: room.width, height: room.height, model: made.model, prompt: built.prompt });
      await sql`update generations set status = 'done', provider_used = ${made.pid}, model = ${made.model}, result_image_id = ${finId}, raw_image_id = ${rawId},
        secs = ${Math.round((Date.now() - t0) / 100) / 10}, drift = ${done.drift}, pasted_back = ${done.pastedBack}, error = ${errors.length ? errors.join(' | ').slice(0, 1000) : null} where id = ${id}`;
    } catch (e) {
      await sql`update generations set status = 'failed', error = ${String(e?.message).slice(0, 1000)}, secs = ${Math.round((Date.now() - t0) / 100) / 10} where id = ${id}`;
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

/** Model calls made today (whole site). */
export async function callsToday(sql) {
  try { return (await sql`select calls from ai_usage where day = current_date`)[0]?.calls ?? 0; } catch { return 0; }
}
/** Count one model call against today's cap; false when the cap is reached (then the call must not be made). */
export async function takeCall(sql, cap) {
  if (!(cap > 0)) return false;
  const r = await sql`insert into ai_usage (day, calls) values (current_date, 1)
    on conflict (day) do update set calls = ai_usage.calls + 1 where ai_usage.calls < ${cap} returning calls`;
  return r.length > 0;
}

const roomRef = (room) => (room.demoRoom ? `demo:${room.demoRoom}` : `img:${room.workImageId ?? room.id}`);
/** The cache key of one layer: same photo + same part + same pick + same prompt = same patch, no model call. */
export function layerKey(room, e, prompt) {
  const part = e.maskHash ? `mask:${e.maskHash}` : e.objectKey ? `obj:${e.objectKey}` : e.zoneId ? `zone:${e.zoneId}` : `whole:${e.label}`;
  return createHash('sha256').update(JSON.stringify([roomRef(room), part, e.variantId ?? null, e.colourId ?? null, e.colourName ?? null, e.hex ?? null, e.finishName ?? null, e.mode, prompt])).digest('hex').slice(0, 40);
}

/** Try the chosen model, then the others. Returns { image, model, pid }, or null with the reasons in `errors`. */
async function callModel(order, providers, args, errors) {
  for (const pid of order) {
    try { return { ...(await providers[pid].edit(args)), pid }; }
    catch (e) { errors.push(`${pid}: ${String(e?.message).slice(0, 300)}`); }
  }
  return null;
}

const partName = (e) => String(e.shown || e.label || 'part').toLowerCase();

/**
 * A version = the ORIGINAL photo + one layer per change (area mask + result patch), applied in order.
 * Each change: its own model call with only that change, checked (did its area really change?), retried once, else the
 * quick preview's pixels for that area and a gentle note. Layers are cached, so a change already made on this photo costs no call.
 */
async function runLayers(sql, store, { id, version, room, edits, chosen, quick, cap }, deps) {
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
      const zoneRows = zoneIds.length ? await sql`select z.id, z.object_key, i.storage_key from room_zones z join images i on i.id = z.mask_image_id where z.room_id = ${room.id} and z.id in ${sql(zoneIds)}` : [];
      const zone = new Map(zoneRows.map((r) => [r.id, r]));
      const order = [chosen, ...(await available(sql, providers)).map((a) => a.id).filter((x) => x !== chosen)];
      const layers = [], notes = [], errors = [], used = [];
      let calls = 0, hits = 0;
      for (let i = 0; i < edits.length; i++) {
        const e = edits[i];
        if (i) await progress(i, String(e.shown || e.label || ''));
        const z = e.zoneId ? zone.get(e.zoneId) : null;
        if (z?.object_key) e.objectKey = z.object_key;
        if (e.zoneId && !z && !e.maskPng) { notes.push(`The ${partName(e)} kept the quick preview`); continue; }     // no outline saved for it: never edit outside an area
        const maskBuf = e.maskPng ?? (z ? await get(store.url(z.storage_key)) : null);   // no mask: a "change all" (the whole picture)
        const mask = maskBuf ? await maskOf(maskBuf, w, h) : new Uint8Array(w * h).fill(255);
        const built = buildPrompt({ roomType: room.roomType, edits: [e] });             // only this change (free text has no area: kept on the row, not sent)
        const key = layerKey(room, e, built.prompt);
        const cached = (await sql`select storage_key from ai_layers where key = ${key}`)[0];
        if (cached) {
          try { layers.push({ patch: await get(store.url(cached.storage_key)), mask: maskBuf }); hits++; continue; } catch { /* file gone: make it again */ }
        }
        const refs = await Promise.all(built.refs.map((k) => get(store.url(k))));
        let made = null;
        for (let attempt = 0; attempt < 2 && !made; attempt++) {
          if (!(await takeCall(sql, cap))) { errors.push('daily cap reached'); break; }
          calls++;
          const out = await callModel(order, providers, { room: base, refs, prompt: built.prompt, width: w, height: h }, errors);
          if (!out) continue;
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
          layers.push({ patch, mask: maskBuf });
          used.push(made);
        } else {
          if (quick) layers.push({ patch: quick, mask: maskBuf });   // the quick preview's pixels, for this part only
          notes.push(`The ${partName(e)} kept the quick preview`);
        }
      }
      const done = await composeLayers(base, layers);
      const dir = `clients/${room.clientId}/rooms/${room.id}/gen`;
      const model = used.at(-1)?.model ?? (hits ? 'cache' : 'quick');
      const finId = await addImage(sql, store, `${dir}/v${version}.jpg`, done.final, 'generated', { width: w, height: h, model });
      await sql`update generations set status = 'done', provider_used = ${used.at(-1)?.pid ?? chosen}, model = ${model}, result_image_id = ${finId},
        secs = ${Math.round((Date.now() - t0) / 100) / 10}, pasted_back = ${true}, notes = ${sql.json(notes)},
        progress = ${sql.json({ done: total, total, current: '', calls, cached: hits })},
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
