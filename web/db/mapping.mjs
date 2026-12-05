// dataset.json (v3)  <->  database rows (web/db/schema.sql).
// toRows(dataset)  -> { settings, images, brands, categories, types, variants, colours, variant_options }
// fromRows(rows)   -> dataset.json, as the visitor app and the offline worker read it (used by Publish).
// Pure functions: no database here, so the conversion can be tested on its own (tests/db-roundtrip.mjs).
import { randomUUID } from 'node:crypto';

const UNIT_TO_MM = { mm: 1, cm: 10, m: 1000 };
const IMAGE_FLAGS = ['preview', 'previewApproved', 'previewPlaceholder', 'previewBad'];
export const TABLES = ['images', 'brands', 'categories', 'types', 'variants', 'colours', 'variant_options', 'settings'];

const omit = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// ---------- images ----------
/** An item's preview fields -> an images row (or null) and whatever could not go in the row. */
function imageOf(item, kind, images, idFor, key) {
  const p = item.preview;
  if (!p) {
    // flags without a picture: keep them so nothing is lost
    const flags = Object.fromEntries(IMAGE_FLAGS.slice(1).filter((k) => k in item).map((k) => [k, item[k]]));
    return { image_id: null, keep: Object.keys(flags).length ? { _previewFlags: flags } : {} };
  }
  const m = /^([^?]*)\?v=([^&]*)$/.exec(p);
  const row = {
    id: idFor(key + '#img'),
    storage_key: m ? m[1] : p,
    version: m ? m[2] : null,
    kind,
    status: item.previewBad ? 'rejected' : item.previewApproved ? 'approved' : 'draft',
    placeholder: !!item.previewPlaceholder,
  };
  images.push(row);
  return { image_id: row.id, keep: {} };
}

/** images row -> the item's preview fields */
function previewOf(image, extra = {}) {
  if (!image) return { preview: '', ...(extra._previewFlags ?? {}) };
  const out = { preview: image.version ? `${image.storage_key}?v=${image.version}` : image.storage_key };
  if (image.status === 'approved') out.previewApproved = true;
  if (image.status === 'rejected') out.previewBad = true;
  if (image.placeholder) out.previewPlaceholder = true;
  return out;
}

// ---------- field values that have their own columns ----------
// Type field templates: size (dimensions), thickness (number), price (price), brand (text).
const template = (templates, id) => templates.find((f) => f.id === id);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function columnsFromFields(values, templates, brandId) {
  const rest = { ...values };
  const cols = { size_l: null, size_b: null, size_h: null, thickness_mm: null, price: null, brand_id: null };
  const size = template(templates, 'size');
  const v = values.size;
  if (size?.kind === 'dimensions' && v && typeof v === 'object' && UNIT_TO_MM[size.unit ?? 'mm']) {
    const axes = size.axes ?? [];
    const f = UNIT_TO_MM[size.unit ?? 'mm'];
    const keysOk = Object.keys(v).every((k) => axes.includes(k)) && axes.length <= 3 && Object.values(v).every(isNum);
    if (keysOk) {
      [cols.size_l, cols.size_b, cols.size_h] = [0, 1, 2].map((i) => (axes[i] in v ? v[axes[i]] * f : null));
      delete rest.size;
    }
  }
  const th = template(templates, 'thickness');
  if (th && isNum(values.thickness) && UNIT_TO_MM[th.unit ?? 'mm']) {
    cols.thickness_mm = values.thickness * UNIT_TO_MM[th.unit ?? 'mm'];
    delete rest.thickness;
  }
  if (template(templates, 'price') && isNum(values.price)) {
    cols.price = values.price;
    delete rest.price;
  }
  if (template(templates, 'brand') && typeof values.brand === 'string' && values.brand.trim()) {
    cols.brand_id = brandId(values.brand.trim());
    delete rest.brand;
  }
  return { cols, rest };
}

function fieldsFromColumns(row, templates, brandName) {
  const fields = { ...(row.additional_info.fields ?? {}) };
  const size = template(templates, 'size');
  if (size && num(row.size_l) !== null) {
    const f = UNIT_TO_MM[size.unit ?? 'mm'];
    const val = {};
    [row.size_l, row.size_b, row.size_h].forEach((x, i) => { if (num(x) !== null && size.axes?.[i]) val[size.axes[i]] = num(x) / f; });
    fields.size = val;
  }
  const th = template(templates, 'thickness');
  if (th && num(row.thickness_mm) !== null) fields.thickness = num(row.thickness_mm) / UNIT_TO_MM[th.unit ?? 'mm'];
  if (num(row.price) !== null) fields.price = num(row.price);
  if (row.brand_id) fields.brand = brandName(row.brand_id);
  return fields;
}

// ---------- dataset -> rows ----------
export function toRows(d, existing = new Map()) {
  const idFor = (key) => existing.get(key) ?? randomUUID();
  if (d.version < 3) throw new Error('dataset.json must be version 3.');
  const rows = Object.fromEntries(TABLES.map((t) => [t, []]));
  const brands = new Map();
  const brandId = (name) => {
    const k = name.toLowerCase();
    if (!brands.has(k)) { const b = { id: idFor('brand:' + k), name }; brands.set(k, b); rows.brands.push(b); }
    return brands.get(k).id;
  };

  for (const [key, value] of Object.entries(d)) if (key !== 'categories') rows.settings.push({ key, value });

  d.categories.forEach((c, ci) => {
    if (c.groups) throw new Error(`Category ${c.id} uses "groups", which the import does not handle.`);
    const catKey = 'cat:' + c.id;
    const cat = { id: idFor(catKey), slug: c.id, name: c.name, icon: c.icon ?? null, sort_order: ci,
      additional_info: omit(c, ['id', 'name', 'icon', 'types', 'archived']) };
    rows.categories.push(cat);

    const lists = [['active', c.types ?? []], ['archived', c.archived ?? []]];
    let ti = 0;
    for (const [status, list] of lists) for (const t of list) {
      const typeKey = `${catKey}/type:${t.id}`;
      const img = imageOf(t, 'product', rows.images, idFor, typeKey);
      const type = { id: idFor(typeKey), category_id: cat.id, slug: t.id, name: t.name, image_id: img.image_id,
        option_group: t.optionGroup ?? null, status, sort_order: ti++,
        additional_info: { ...omit(t, ['id', 'name', 'variants', 'optionGroup', ...IMAGE_FLAGS]), ...img.keep } };
      rows.types.push(type);

      (t.variants ?? []).forEach((v, vi) => {
        const varKey = `${typeKey}/var:${v.id}`;
        const vimg = imageOf(v, 'product', rows.images, idFor, varKey);
        const templates = [...(t.fields ?? []), ...(v.extraFields ?? [])];
        const { cols, rest } = columnsFromFields(v.fields ?? {}, templates, brandId);
        const variant = { id: idFor(varKey), type_id: type.id, slug: v.id, name: v.name, spec: v.spec ?? '',
          ...cols, image_id: vimg.image_id, sort_order: vi, // product_id has no place in dataset.json: never overwritten
          additional_info: {
            ...omit(v, ['id', 'name', 'spec', 'options', 'palette', 'archivedColours', 'fields', ...IMAGE_FLAGS]),
            fields: rest,
            optionGroups: Object.keys(v.options ?? {}), // keeps empty groups and their order
            ...vimg.keep,
          } };
        rows.variants.push(variant);

        let ci2 = 0;
        for (const [cstatus, clist] of [['active', v.palette ?? []], ['hidden', v.archivedColours ?? []]]) for (const col of clist) {
          const colKey = `${varKey}/${cstatus === 'hidden' ? 'hid' : 'col'}:${col.id}`;
          const cimg = imageOf(col, 'product', rows.images, idFor, colKey);
          rows.colours.push({ id: idFor(colKey), variant_id: variant.id, slug: col.id, name: col.name, hex: col.hex,
            image_id: cimg.image_id, status: cstatus, sort_order: ci2++,
            additional_info: { ...omit(col, ['id', 'name', 'hex', ...IMAGE_FLAGS]), ...cimg.keep } });
        }

        let oi = 0;
        for (const [group, opts] of Object.entries(v.options ?? {})) for (const o of opts) {
          const optKey = `${varKey}/opt:${group}:${o.id}`;
          const oimg = imageOf(o, 'product', rows.images, idFor, optKey);
          rows.variant_options.push({ id: idFor(optKey), variant_id: variant.id, option_group: group, slug: o.id,
            name: o.name, hex: o.hex ?? null, image_id: oimg.image_id, sort_order: oi++,
            additional_info: { ...omit(o, ['id', 'name', 'hex', ...IMAGE_FLAGS]), ...oimg.keep } });
        }
      });
    }
  });
  return rows;
}

// ---------- rows -> dataset ----------
export function fromRows(rows) {
  const by = (list, key) => {
    const m = new Map();
    for (const r of list) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); }
    for (const l of m.values()) l.sort((a, b) => a.sort_order - b.sort_order);
    return m;
  };
  const images = new Map(rows.images.map((i) => [i.id, i]));
  const brands = new Map(rows.brands.map((b) => [b.id, b.name]));
  const img = (r) => previewOf(r.image_id ? images.get(r.image_id) : null, r.additional_info);
  const info = (r) => omit(r.additional_info ?? {}, ['_previewFlags', 'fields', 'optionGroups']);
  const typesOf = by(rows.types, 'category_id');
  const variantsOf = by(rows.variants, 'type_id');
  const coloursOf = by(rows.colours, 'variant_id');
  const optionsOf = by(rows.variant_options, 'variant_id');

  const colour = (r) => ({ id: r.slug, name: r.name, hex: r.hex, ...img(r), ...info(r) });

  const variant = (r, templates) => {
    const own = r.additional_info ?? {};
    const options = Object.fromEntries((own.optionGroups ?? []).map((g) => [g, []]));
    for (const o of optionsOf.get(r.id) ?? []) {
      (options[o.option_group] ??= []).push({ id: o.slug, name: o.name, ...(o.hex !== null ? { hex: o.hex } : {}), ...img(o), ...info(o) });
    }
    const cols = coloursOf.get(r.id) ?? [];
    const hidden = cols.filter((c) => c.status === 'hidden').map(colour);
    return {
      id: r.slug, name: r.name, spec: r.spec, ...img(r),
      palette: cols.filter((c) => c.status === 'active').map(colour),
      ...(hidden.length ? { archivedColours: hidden } : {}),
      ...info(r),
      options,
      fields: fieldsFromColumns(r, [...templates,...(own.extraFields ?? [])], (id) => brands.get(id)),
    };
  };

  const type = (r) => {
    const templates = r.additional_info?.fields ?? [];
    return {
      id: r.slug, name: r.name, ...img(r), optionGroup: r.option_group ?? undefined,
      ...omit(r.additional_info ?? {}, ['_previewFlags']),
      variants: (variantsOf.get(r.id) ?? []).map((v) => variant(v, templates)),
    };
  };

  const categories = [...rows.categories].sort((a, b) => a.sort_order - b.sort_order).map((c) => {
    const ts = typesOf.get(c.id) ?? [];
    return {
      id: c.slug, name: c.name, ...(c.icon !== null ? { icon: c.icon } : {}), ...c.additional_info,
      types: ts.filter((t) => t.status === 'active').map(type),
      archived: ts.filter((t) => t.status === 'archived').map(type),
    };
  });

  const settings = Object.fromEntries(rows.settings.filter((s) => !s.key.startsWith('_')).map((s) => [s.key, s.value]));
  const { version, finishes, palettes, ...rest } = settings;
  return { version, finishes, palettes, categories, ...rest };
}

/** natural key -> id for rows already in the database, so a save keeps ids and only changes what changed. */
export function keyIndex(rows) {
  const m = new Map();
  const cat = new Map(), type = new Map(), variant = new Map();
  const img = new Map(rows.images.map((i) => [i.id, i]));
  const own = (key, r) => { m.set(key, r.id); if (r.image_id && img.has(r.image_id)) m.set(key + '#img', r.image_id); };
  for (const r of rows.brands) m.set('brand:' + r.name.toLowerCase(), r.id);
  for (const r of rows.categories) { const k = 'cat:' + r.slug; cat.set(r.id, k); m.set(k, r.id); }
  for (const r of rows.types) { const k = `${cat.get(r.category_id)}/type:${r.slug}`; type.set(r.id, k); own(k, r); }
  for (const r of rows.variants) { const k = `${type.get(r.type_id)}/var:${r.slug}`; variant.set(r.id, k); own(k, r); }
  for (const r of rows.colours) own(`${variant.get(r.variant_id)}/${r.status === 'hidden' ? 'hid' : 'col'}:${r.slug}`, r);
  for (const r of rows.variant_options) own(`${variant.get(r.variant_id)}/opt:${r.option_group}:${r.slug}`, r);
  return m;
}
