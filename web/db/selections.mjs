// Turns the visitor's picks into the edits the prompt builder needs, checking every id against the room and the catalogue.
//   selections: [{ zoneId, variantId, colourId? }]   (one per zone, at most MAX_EDITS)
import { SURFACE_CATEGORIES, MAX_EDITS, MAX_REFS } from './prompt.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const bad = (m) => Object.assign(new Error(m), { status: 400 });

export async function resolveSelections(sql, room, selections) {
  if (!Array.isArray(selections) || !selections.length) throw bad('Choose at least one item.');
  if (selections.length > MAX_EDITS) throw bad(`Choose at most ${MAX_EDITS} changes at a time.`);
  const zones = new Map((room.zones ?? []).map((z) => [z.id, z]));
  const seen = new Set();
  for (const s of selections) {
    if (!UUID.test(String(s?.zoneId)) || !UUID.test(String(s?.variantId)) || (s.colourId && !UUID.test(String(s.colourId)))) throw bad('A selection is not valid.');
    if (!zones.has(s.zoneId)) throw bad('That part does not belong to this room.');
    if (seen.has(s.zoneId)) throw bad('Each part of the room can have only one choice.');
    seen.add(s.zoneId);
  }
  const variantIds = selections.map((s) => s.variantId);
  const rows = await sql`
    select v.id as variant_id, v.name as variant_name, v.size_l, v.size_b, v.size_h,
           t.slug as type_slug, t.name as type_name, t.status as type_status, t.additional_info as type_info,
           c.slug as category,
           vi.storage_key as variant_img, vi.status as variant_img_status
    from variants v join types t on t.id = v.type_id join categories c on c.id = t.category_id
    left join images vi on vi.id = v.image_id
    where v.id in ${sql(variantIds)}`;
  const colourIds = selections.map((s) => s.colourId).filter(Boolean);
  const cols = colourIds.length ? await sql`
    select col.id, col.variant_id, col.name, col.hex, col.status, ci.storage_key as img, ci.status as img_status
    from colours col left join images ci on ci.id = col.image_id where col.id in ${sql(colourIds)}` : [];
  const V = new Map(rows.map((r) => [r.variant_id, r])), C = new Map(cols.map((r) => [r.id, r]));

  let refCount = 0;
  const edits = selections.map((s) => {
    const v = V.get(s.variantId);
    if (!v || v.type_status !== 'active') throw bad('That product is not available.');
    const col = s.colourId ? C.get(s.colourId) : null;
    if (s.colourId && (!col || col.variant_id !== v.variant_id || col.status !== 'active')) throw bad('That colour does not belong to the product.');
    const z = zones.get(s.zoneId);
    const surface = SURFACE_CATEGORIES.includes(v.category);
    const usable = (key, status) => (key && status !== 'rejected' ? key : null);
    const refKey = usable(col?.img, col?.img_status) ?? usable(v.variant_img, v.variant_img_status);
    const mode = surface ? 'surface' : refKey ? 'product' : 'recolour';
    if (mode === 'recolour' && !col) throw bad(`"${v.variant_name}" has no picture yet; pick a colour for it.`);
    const e = {
      zoneId: z.id, label: z.label || z.zone, category: v.category, typeSlug: v.type_slug, typeName: v.type_name, variantName: v.variant_name,
      colourName: col?.name, hex: col?.hex, sizeL: v.size_l, sizeB: v.size_b, sizeH: v.size_h,
      template: typeof v.type_info?.prompt === 'string' && v.type_info.prompt.trim() ? v.type_info.prompt.trim().slice(0, 600) : null,
      mode, refKey,
    };
    if (e.refKey && ++refCount > MAX_REFS) throw bad('Too many pictures in one go; choose fewer items.');
    return e;
  });
  return edits;
}
