// Generations: queue a job, run it in the background with the chosen model (falling back to the next one), paste the result
// back onto the original inside the chosen zones, save it as version N of the room. Runs inside the server process:
// a restart loses running jobs, so recoverStuck() marks them failed at startup (the visitor can press Generate again).
import { resolveSelections } from './selections.mjs';
import { buildPrompt, cleanCustom } from './prompt.mjs';
import { composite, markArea, cleanMask } from './composite.mjs';
import { addImage, addClientZone } from './rooms.mjs';
import { PROVIDERS, available } from './providers/index.mjs';

const MAX_PARALLEL = () => Number(process.env.GEN_PARALLEL || 3);   // calls to models at the same time
const PER_DAY = () => Number(process.env.GEN_PER_DAY || 20);        // per visitor per 24 h: protects the model bill
const fail = (status, message) => Object.assign(new Error(message), { status });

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
export async function startGeneration(sql, store, room, { selections, customText, provider }, deps = {}) {
  const providers = deps.providers ?? PROVIDERS;
  const avail = await available(sql, providers);
  if (!avail.length) throw fail(503, 'No model is available right now. Please try again later.');
  const chosen = provider || avail[0].id;
  if (!avail.some((a) => a.id === chosen)) throw fail(400, 'That model is not available.');

  const edits = await resolveSelections(sql, room, selections);

  const [{ n }] = await sql`select count(*)::int as n from generations where client_id = ${room.clientId} and created_at > now() - interval '1 day'`;
  if (n >= PER_DAY()) throw fail(429, 'Daily limit reached. Please come back tomorrow.');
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
  const job = runJob(sql, store, { id: g.id, version: g.version, room, built, chosen }, deps).catch((e) => console.error('generation', g.id, e?.message));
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

/** What the visitor may see (never the prompt, model errors or drift). */
export const view = (store, g) => ({
  id: g.id, roomId: g.room_id, version: g.version, status: g.status,
  provider: g.provider, providerUsed: g.provider_used, fellBack: !!g.provider_used && g.provider_used !== g.provider,
  changes: (Array.isArray(g.selections) ? g.selections : []).filter((s) => s?.label || s?.line).map((s) => ({ label: s.label ?? '', line: s.line ?? '', hex: s.hex ?? null })),
  resultUrl: g.result_key ? store.url(g.result_key) : null, pastedBack: g.pasted_back, createdAt: g.created_at,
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
