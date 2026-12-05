// What a visitor may pick for one part of a room: the catalogue types that fit it, with variants and colours (ids are the
// system UUIDs the generate call needs). Public data (the catalogue is public already); prices are never included.
//   zone "floor" / "wall" / "ceiling"  -> every type of that category (tiles, paint, wallpaper ...)
//   any other zone                      -> the type(s) with that slug (sofa -> sofa; curtains -> curtains + blinds)
const ALIASES = { curtains: ['curtains', 'blinds'], chandelier: ['chandelier', 'pendant'], bed: ['bed'], 'bedside-table': ['bedside-table'] };
export const SURFACES = ['floor', 'wall', 'ceiling'];

/** "coffee_table" -> "coffee-table" */
export const slugOf = (zone) => String(zone ?? '').toLowerCase().trim().replace(/_/g, '-').replace(/[^a-z0-9-]/g, '');

/** { category } for a surface, { types: [slugs] } for anything else. */
export function matchFor(zone) {
  const z = slugOf(zone);
  if (!z) return null;
  return SURFACES.includes(z) ? { category: z } : { types: ALIASES[z] ?? [z] };
}

/** Flat rows -> types > variants > colours, keeping the database order, skipping rejected pictures and empty variants. */
export function groupOptions(rows, url) {
  const img = (key, ver, status) => (key && status !== 'rejected' ? url(key) + (ver ? `?v=${ver}` : '') : null);
  const types = new Map();
  for (const r of rows) {
    let t = types.get(r.type_slug);
    if (!t) types.set(r.type_slug, (t = { slug: r.type_slug, name: r.type_name, variants: new Map() }));
    let v = t.variants.get(r.variant_id);
    if (!v) t.variants.set(r.variant_id, (v = { id: r.variant_id, name: r.variant_name, subName: r.sub_name ?? null, image: img(r.variant_img, r.variant_ver, r.variant_status), colours: [] }));
    if (r.colour_id) v.colours.push({ id: r.colour_id, name: r.colour_name, hex: r.colour_hex, image: img(r.colour_img, r.colour_ver, r.colour_status) });
  }
  return [...types.values()].map((t) => ({ ...t, variants: [...t.variants.values()].filter((v) => v.colours.length || v.image) })).filter((t) => t.variants.length);
}

export async function optionsFor(sql, store, zone) {
  const m = matchFor(zone);
  if (!m) return [];
  const where = m.category ? sql`cat.slug = ${m.category}` : sql`t.slug in ${sql(m.types)}`;
  const rows = await sql`
    select t.slug as type_slug, t.name as type_name, v.id as variant_id, v.name as variant_name, v.sub_name,
           vi.storage_key as variant_img, vi.version as variant_ver, vi.status as variant_status,
           c.id as colour_id, c.name as colour_name, c.hex as colour_hex,
           ci.storage_key as colour_img, ci.version as colour_ver, ci.status as colour_status
    from types t
    join categories cat on cat.id = t.category_id
    join variants v on v.type_id = t.id
    left join images vi on vi.id = v.image_id
    left join colours c on c.variant_id = v.id and c.status = 'active'
    left join images ci on ci.id = c.image_id
    where t.status = 'active' and ${where}
    order by cat.sort_order, t.sort_order, v.sort_order, c.sort_order`;
  return groupOptions(rows, store.url);
}
