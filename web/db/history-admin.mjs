// Admin: one visitor's timeline. Each room (own photo or sample room) with its versions V1, V2, V3… in order:
// the AI pictures (image, changes, the exact prompt, model, time, cost, auto-check notes) and the versions that only exist
// on the visitor's device (designs table, no AI picture: "quick preview"). Read only. Deleted leads are left out
// (roomsForVisitor and listDesigns both skip them).
import { roomsForVisitor, roomsForLeads } from './rooms.mjs';
import { listDesigns } from './designs.mjs';
import { cleanPhone, phoneOk, emailOk } from './history.mjs';
import { comparesForRooms } from './compare.mjs';

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const iso = (d) => (d ? new Date(d).toISOString() : null);
const pretty = (k) => String(k).replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Device choices {objectId: {type, product, variant, surface, colour, note}} -> [{label, line, hex}] like the AI selections. */
export const choiceChanges = (choices) => Object.entries(choices && typeof choices === 'object' ? choices : {}).slice(0, 60).map(([k, c]) => ({
  label: pretty(k),
  line: [c?.type, c?.product, c?.variant, c?.surface, c?.colour].filter((x) => typeof x === 'string' && x).map((x) => pretty(x)).join(' · ') + (c?.note ? `${c?.type || c?.variant ? ' · ' : ''}“${String(c.note).slice(0, 200)}”` : ''),
  hex: null,
}));

const aiVersion = (g, store) => ({
  kind: 'ai', id: g.id, aiVersion: g.version, status: g.status, createdAt: iso(g.created_at),
  imageUrl: g.result_key ? store.url(g.result_key) : null,
  changes: (Array.isArray(g.selections) ? g.selections : []).filter((s) => s?.label || s?.line).map((s) => ({ label: String(s.label ?? ''), line: String(s.line ?? ''), hex: s.hex ?? null })),
  customText: g.custom_text ?? null, prompt: g.prompt ?? null, model: g.model ?? null, provider: g.provider ?? null, providerUsed: g.provider_used ?? null,
  secs: num(g.secs), cost: num(g.cost), notes: Array.isArray(g.notes) ? g.notes.map(String).slice(0, 10) : [], error: g.status === 'failed' ? (g.error ?? null) : null,
});

/** V1 · original shows the room's own photo and when it was added. */
const withPhoto = (vs, url, at) => vs.map((v) => (v.kind === 'original' ? { ...v, imageUrl: url, createdAt: at ? iso(at) : null } : v));

/** Merge one room's AI pictures with its device versions (if known), in order, labelled V1, V2, V3… */
export function timeline(gens, design, store) {
  const ai = gens.slice().sort((a, b) => a.version - b.version).map((g) => aiVersion(g, store));
  const byNo = new Map(ai.map((v) => [v.aiVersion, v]));
  const used = new Set(), out = [];
  const same = (a, b) => a.length > 0 && a.length === b.length && a.every((x) => b.some((y) => y.line === x.line));
  // V1 is always the photo as it was: "V1 · original", no changes (the room's photo is its picture)
  out.push({ kind: 'original', id: `${design?.roomKey ?? 'room'}#original`, aiVersion: null, status: 'original', createdAt: null, imageUrl: null, changes: [], deviceLabel: 'original',
    customText: null, prompt: null, model: null, provider: null, providerUsed: null, secs: null, cost: null, notes: [], error: null });
  for (const [i, dv] of (Array.isArray(design?.data?.versions) ? design.data.versions : []).entries()) {
    if (i === 0) continue;                                     // the device's first version is the original (above)
    const n = /^ai(\d+)$/.exec(String(dv?.ai ?? ''))?.[1];
    const g = n && byNo.get(Number(n));
    if (g && !used.has(g.aiVersion)) { used.add(g.aiVersion); out.push({ ...g, deviceLabel: String(dv.label ?? '') }); continue; }
    const changes = choiceChanges(dv?.choices);
    // a device version whose AI link was not synced yet: the AI picture with the same changes is that version
    const twin = ai.find((v) => !used.has(v.aiVersion) && same(v.changes, changes));
    if (twin) { used.add(twin.aiVersion); out.push({ ...twin, deviceLabel: String(dv?.label ?? '') }); continue; }
    out.push({ kind: 'quick', id: `${design.roomKey}#${i}`, aiVersion: null, status: 'quick', createdAt: null, imageUrl: null, changes, deviceLabel: String(dv?.label ?? ''),
      customText: null, prompt: null, model: null, provider: null, providerUsed: null, secs: null, cost: null, notes: [], error: null });
  }
  for (const g of ai) if (!used.has(g.aiVersion)) out.push(g);  // AI pictures the device has not told us about: after, in order
  return out.map((v, i) => ({ ...v, label: i === 0 ? 'V1 · original' : `V${i + 1}` }));
}

/** Each compare set's kept option gets the timeline label of its picture ("V3"), so the admin can say "Kept → V3". */
const withLabels = (sets, versions) => sets.map((s) => {
  const at = (gid) => versions.find((v) => v.kind === 'ai' && v.id === gid)?.label ?? null;
  return { ...s, keptLabel: s.keptGenerationId ? at(s.keptGenerationId) ?? (s.keptVersion != null ? `V${s.keptVersion}` : null) : null,
    items: s.items.map((i) => ({ ...i, versionLabel: i.generationId ? at(i.generationId) : null })) };
});

/** { rooms: [{ id, source, demoRoom, roomType, name, createdAt, originalUrl, workUrl, roomKey, versions: [...], compares: [...] }], designs } */
export async function adminTimeline(sql, store, phoneIn, emailIn, leadIds = []) {
  const phone = cleanPhone(phoneIn), email = String(emailIn ?? '').trim();
  const designs = await listDesigns(sql, leadIds);
  // a visitor who gave no email: their rooms are found by their own visit ids (the caller has already scoped those ids)
  const rooms = phoneOk(phone) && emailOk(email) ? (await roomsForVisitor(sql, store, phone, email)).slice().reverse()
    : phoneOk(phone) && !email ? (await roomsForLeads(sql, store, leadIds)).slice().reverse() : [];   // oldest first
  const gens = rooms.length ? await sql`
    select g.id, g.room_id, g.version, g.status, g.selections, g.custom_text, g.prompt, g.provider, g.provider_used, g.model,
      g.secs, g.cost, g.notes, g.error, g.created_at, i.storage_key as result_key
    from generations g left join images i on i.id = g.result_image_id
    where g.room_id in ${sql(rooms.map((r) => r.id))} order by g.version` : [];
  // pair rooms with device designs: a sample room by its id; own photos (the server never learns the device key) in order
  const left = designs.slice().sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const take = (fn) => { const i = left.findIndex(fn); return i < 0 ? null : left.splice(i, 1)[0]; };
  const paired = rooms.map((r) => [r, r.source === 'demo' ? take((d) => d.roomKey === r.demoRoom) : null]);
  const ownRooms = paired.filter(([r]) => r.source === 'upload'), ownDesigns = left.filter((d) => /^custom/.test(d.roomKey));
  if (ownRooms.length === ownDesigns.length) ownRooms.forEach((p, i) => { p[1] = take((d) => d === ownDesigns[i]); });
  // compare sets per room (db/compare.mjs): candidates and the one kept; [] before migration 015 or on a read error
  const sets = rooms.length ? await comparesForRooms(sql, store, rooms.map((r) => r.id)).catch((e) => { console.error('timeline compares:', e?.message); return new Map(); }) : new Map();
  const out = paired.map(([r, d]) => ({
    id: r.id, source: r.source, demoRoom: r.demoRoom ?? null, roomType: r.roomType ?? null,
    name: d?.roomName || (r.source === 'upload' ? 'Own photo' : pretty(r.demoRoom ?? 'Sample room')),
    createdAt: iso(r.createdAt), originalUrl: r.originalUrl ?? null, workUrl: r.workUrl ?? null, roomKey: d?.roomKey ?? null,
    versions: withPhoto(timeline(gens.filter((g) => g.room_id === r.id), d, store), r.workUrl ?? r.originalUrl ?? null, r.createdAt),
    compares: withLabels(sets.get(r.id) ?? [], timeline(gens.filter((g) => g.room_id === r.id), d, store)),
  }));
  // designs with no room on the server (offline, or never sent to the AI): quick previews only
  for (const d of left) out.push({ id: `device:${d.clientId}:${d.roomKey}`, source: /^custom/.test(d.roomKey) ? 'upload' : 'demo', demoRoom: /^custom/.test(d.roomKey) ? null : d.roomKey,
    roomType: null, name: d.roomName || pretty(d.roomKey), createdAt: d.updatedAt, originalUrl: null, workUrl: null, roomKey: d.roomKey, deviceOnly: true, versions: timeline([], d, store) });
  return { rooms: out.filter((r) => r.versions.length || !r.deviceOnly), designs };
}
