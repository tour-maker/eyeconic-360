// Showroom catalogue: 8 active categories (Veneer, Wall, Floor, Door, Lighting, Bed, Chairs, Bathroom) with sample products.
// Every earlier active type is moved to its category's `archived` list (kept, restorable, still valid for saved designs).
// Old categories (furniture, bedroom, curtain, ...) stay in the file with no active types. Pure and idempotent.
// Sample previews reuse photos already in the catalogue (no AI images).
//   node tools/showroom_catalogue.mjs <in.json> [out.json]     (out defaults to in)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FIELDS = [
  { id: 'material', label: 'Material', kind: 'text', show: true },
  { id: 'size', label: 'Size', kind: 'text', show: true },
  { id: 'finish', label: 'Finish', kind: 'text', show: true },
  { id: 'brand', label: 'Brand', kind: 'text', show: true },
  { id: 'code', label: 'Code', kind: 'text', show: true },
  { id: 'price', label: 'Price', kind: 'price', show: true },
];

// [id, name, icon, [[typeId, typeName, noun, [[variantId, name, preview, material, size, finish, price, [[colour, hex]...]]...]]...]]
const P = (p) => `previews/${p}.webp`;
const SHOWROOM = [
  ['veneer', 'Veneer (Wood)', 'wall', [
    ['sample-veneer', 'Sample · Wood veneer', 'wood veneer panel', [
      ['walnut', 'Sample · Walnut veneer', 'wooden-flooring/engineered', 'Natural walnut veneer on MDF', '2440 × 1220 mm', 'Matt lacquer', 185, [['Walnut', '#6B4A2F'], ['Dark walnut', '#4A3220']]],
      ['teak', 'Sample · Teak veneer', 'wooden-ceiling/planks', 'Burma teak veneer on plywood', '2440 × 1220 mm', 'Natural oil', 240, [['Teak', '#A0703F'], ['Honey teak', '#B98A52']]],
      ['oak-fluted', 'Sample · Fluted oak veneer', 'panelling/slatted', 'European oak veneer, fluted', '2700 × 600 mm', 'Satin PU', 320, [['Natural oak', '#C29A6B'], ['Smoked oak', '#7A5A3E']]],
    ]],
  ]],
  ['wall', 'Wall', 'wall', [
    ['sample-wall-paint', 'Sample · Wall paint', 'wall paint', [
      ['emulsion', 'Sample · Premium emulsion', 'paint/emulsion', 'Acrylic emulsion', '20 L', 'Matt', 6800, [['Ivory', '#EFE7D6'], ['Sage', '#A8B5A0'], ['Terracotta', '#B8664A']]],
      ['limewash', 'Sample · Limewash', 'paint/limewash', 'Mineral limewash', '10 L', 'Chalky', 5400, [['Sand', '#D8C7A8'], ['Stone grey', '#A9A59C']]],
    ]],
    ['sample-wall-panel', 'Sample · Wall panelling', 'wall panelling', [
      ['fluted', 'Sample · Fluted panel', 'panelling/fluted', 'WPC fluted panel', '2900 × 160 mm', 'Wood grain', 950, [['Oak', '#B58F62'], ['Charcoal', '#3E3D3B']]],
      ['moulded', 'Sample · Moulded panel', 'panelling/moulded', 'MDF moulding, painted', '2400 × 1200 mm', 'Satin paint', 2600, [['White', '#F2F0EA'], ['Grey green', '#8C9A8A']]],
    ]],
  ]],
  ['floor', 'Floor', 'floor', [
    ['sample-floor-marble', 'Sample · Marble', 'marble floor', [
      ['statuario', 'Sample · Statuario marble', 'marble/italian', 'Italian marble', '18 mm slab', 'Polished', 650, [['White', '#EEEDE9'], ['Grey vein', '#C9C7C2']]],
      ['makrana', 'Sample · Makrana marble', 'marble/indian', 'Indian marble', '16 mm slab', 'Honed', 320, [['Makrana white', '#E8E4DA']]],
    ]],
    ['sample-floor-wood', 'Sample · Wooden flooring', 'wooden floor', [
      ['laminate', 'Sample · Oak laminate', 'wooden-flooring/laminate', 'HDF laminate, AC4', '1215 × 195 × 8 mm', 'Embossed matt', 110, [['Natural oak', '#C09A6B'], ['Grey oak', '#9C948A']]],
      ['herringbone', 'Sample · Herringbone oak', 'wooden-flooring/herringbone', 'Engineered oak', '600 × 120 × 14 mm', 'Brushed oil', 420, [['Honey oak', '#B88A55'], ['Smoked oak', '#6F543B']]],
    ]],
  ]],
  ['door', 'Door', 'furniture', [
    ['sample-door', 'Sample · Doors', 'wooden door', [
      ['panel', 'Sample · Panel door', 'wardrobe/hinged', 'Teak veneer flush door', '2100 × 900 × 35 mm', 'Matt PU', 18500, [['Teak', '#9A6B3D'], ['White', '#F1EEE7']]],
      ['sliding', 'Sample · Sliding door', 'wardrobe/sliding', 'Laminated sliding shutter', '2400 × 1200 mm', 'Suede laminate', 26000, [['Walnut', '#5E4330'], ['Grey', '#8D8A85']]],
      ['jaali', 'Sample · Jaali door', 'mandir-unit/jaali-door', 'CNC-cut jaali, solid wood', '2100 × 800 mm', 'Melamine polish', 32000, [['Natural', '#B07D4F']]],
    ]],
  ]],
  ['lighting', 'Lighting', 'electric', [
    ['sample-light-chandelier', 'Sample · Chandeliers', 'chandelier', [
      ['crystal', 'Sample · Crystal chandelier', 'chandelier/crystal', 'K9 crystal, chrome frame', '800 mm dia', 'Chrome', 48000, [['Chrome', '#C9CCCF'], ['Gold', '#C7A55A']]],
      ['modern', 'Sample · Modern chandelier', 'chandelier/modern', 'Aluminium with LED', '1000 mm', 'Powder coat', 36000, [['Black', '#2B2B2B'], ['Brass', '#B08D57']]],
    ]],
    ['sample-light-pendant', 'Sample · Pendants', 'pendant light', [
      ['dome', 'Sample · Dome pendant', 'pendant/dome', 'Spun metal shade', '400 mm dia', 'Matt', 7800, [['Black', '#262626'], ['Brass', '#B08D57']]],
      ['cluster', 'Sample · Cluster pendant', 'pendant/cluster', 'Glass globes, brass rod', '5 lights', 'Brushed', 14500, [['Smoke glass', '#6D6A66'], ['Clear', '#E6E8E8']]],
    ]],
  ]],
  ['bed', 'Bed', 'furniture', [
    ['sample-bed', 'Sample · Beds', 'bed', [
      ['upholstered', 'Sample · Upholstered bed', 'bed/upholstered', 'Fabric headboard, solid wood frame', 'King 1830 × 1980 mm', 'Velvet', 68000, [['Beige', '#CDBFA8'], ['Teal', '#2F5D62'], ['Grey', '#8A8A88']]],
      ['wooden', 'Sample · Wooden bed', 'bed/wooden', 'Sheesham wood', 'Queen 1525 × 1980 mm', 'Natural polish', 54000, [['Walnut', '#5E4330'], ['Honey', '#B5834E']]],
      ['storage', 'Sample · Storage bed', 'bed/storage', 'Engineered wood with hydraulic storage', 'King 1830 × 1980 mm', 'Laminate', 46000, [['Oak', '#B58F62'], ['Wenge', '#3F2E25']]],
    ]],
  ]],
  ['chairs', 'Chairs', 'furniture', [
    ['sample-chair', 'Sample · Chairs', 'chair', [
      ['lounge', 'Sample · Lounge chair', 'armchair/lounge', 'Fabric on solid wood', '780 × 820 × 760 mm', 'Boucle', 28000, [['Cream', '#E6DED0'], ['Olive', '#6E7448']]],
      ['wingback', 'Sample · Wingback chair', 'armchair/wingback', 'Velvet on beech frame', '820 × 860 × 1050 mm', 'Velvet', 34000, [['Emerald', '#245845'], ['Navy', '#22304A']]],
      ['cane', 'Sample · Cane chair', 'armchair/cane', 'Rattan cane, teak frame', '650 × 700 × 800 mm', 'Natural', 19500, [['Natural cane', '#C9A46C']]],
    ]],
  ]],
  ['bathroom', 'Bathroom', 'bathroom', [
    ['sample-basin', 'Sample · Wash basins', 'wash basin', [
      ['counter-top', 'Sample · Counter-top basin', 'wash-basin/counter-top', 'Vitreous china', '500 × 380 mm', 'Gloss', 8900, [['White', '#F4F4F2'], ['Matt black', '#2A2A2A']]],
      ['wall-hung', 'Sample · Wall-hung basin', 'wash-basin/wall-hung', 'Vitreous china', '550 × 420 mm', 'Gloss', 6500, [['White', '#F4F4F2']]],
    ]],
    ['sample-wc-shower', 'Sample · WC & shower', 'bathroom fitting', [
      ['wall-hung-wc', 'Sample · Wall-hung WC', 'wc/wall-hung', 'Vitreous china, soft-close seat', '540 × 360 mm', 'Gloss', 21000, [['White', '#F4F4F2']]],
      ['rain-shower', 'Sample · Rain shower', 'shower/rain-shower', 'Stainless steel', '300 × 300 mm', 'Chrome', 12500, [['Chrome', '#C9CCCF'], ['Gunmetal', '#4A4C4F']]],
    ]],
  ]],
];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** the cache-busting suffix the catalogue already uses for this preview path (keeps browsers in step) */
function previewIndex(dataset) {
  const m = new Map();
  const add = (p) => { if (typeof p === 'string' && p) { const base = p.split('?')[0]; if (!m.has(base)) m.set(base, p); } };
  for (const c of dataset.categories) for (const t of [...(c.types ?? []), ...(c.archived ?? []), ...(c.groups ?? []).flatMap((g) => g.types)]) {
    add(t.preview);
    for (const v of t.variants ?? []) add(v.preview);
  }
  return m;
}

function sampleTypes(catId, types, idx) {
  let n = 0;
  return types.map(([typeId, typeName, noun, variants]) => {
    const vs = variants.map(([vid, name, prev, material, size, finish, price, colours]) => {
      n++;
      const preview = idx.get(P(prev)) ?? P(prev);
      return {
        id: vid, name, spec: `${material} · ${size} · ${finish}`, preview,
        palette: colours.map(([cn, hex]) => ({ id: `smp-${catId}-${vid}-${slug(cn)}`, name: cn, hex, preview: '' })),
        libraries: [], options: {},
        fields: { material, size, finish, brand: 'Sample brand', code: `SMP-${catId.toUpperCase()}-${n}`, price },
        previewApproved: true, sample: true,
      };
    });
    return {
      id: typeId, name: typeName, variants: vs, preview: vs[0].preview, previewApproved: true, optionGroup: 'none',
      roomPrompt: `a {variant} ${noun}, {colour}, photorealistic, same camera angle, same lighting`,
      fields: FIELDS.map((f) => ({ ...f })), sample: true,
    };
  });
}

/** Returns a new dataset with the showroom catalogue (the input is not changed). Running it twice gives the same result. */
export function showroomCatalogue(dataset) {
  const d = structuredClone(dataset);
  const idx = previewIndex(d);
  const archiveAll = (c) => {
    const archived = [...(c.archived ?? [])];
    for (const t of c.types ?? []) {
      if (t.sample) continue; // our own samples: replaced below, never archived
      if (!archived.some((a) => a.id === t.id)) archived.push(t);
    }
    return { ...c, types: [], archived };
  };
  const byId = new Map(d.categories.map((c) => [c.id, c]));
  const first = SHOWROOM.map(([id, name, icon, types]) => {
    const old = byId.get(id);
    const base = old ? archiveAll(old) : { id, name, icon, types: [], archived: [] };
    return { ...base, name, icon: old?.icon ?? icon, types: sampleTypes(id, types, idx) };
  });
  const ids = new Set(SHOWROOM.map(([id]) => id));
  const rest = d.categories.filter((c) => !ids.has(c.id)).map(archiveAll);
  d.categories = [...first, ...rest];
  return d;
}

/** JSON text that keeps the original text of every unchanged top-level section (e.g. `1.0` numbers stay `1.0`). */
export function stringifyKeeping(next, originalText) {
  const out = JSON.stringify(next, null, 2) + '\n';
  if (!originalText) return out;
  let orig; try { orig = JSON.parse(originalText); } catch { return out; }
  const sections = (text) => {
    const m = new Map(), re = /^ {2}"([^"]+)": /gm, hits = [...text.matchAll(re)];
    hits.forEach((h, i) => m.set(h[1], [h.index, i + 1 < hits.length ? hits[i + 1].index : text.lastIndexOf('\n}')]));
    return m;
  };
  const so = sections(originalText), sn = sections(out);
  let res = '', at = 0;
  for (const [k, [s, e]] of sn) {
    res += out.slice(at, s); at = e;
    const o = so.get(k);
    const same = o && JSON.stringify(orig[k]) === JSON.stringify(next[k]);
    let piece = same ? originalText.slice(o[0], o[1]) : out.slice(s, e);
    // keep the trailing comma state of the new position
    const wantComma = out.slice(s, e).trimEnd().endsWith(',');
    piece = piece.trimEnd().replace(/,$/, '') + (wantComma ? ',' : '') + '\n';
    res += piece;
  }
  return res + out.slice(at);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [inp, outp = inp] = process.argv.slice(2);
  if (!inp) { console.error('usage: node tools/showroom_catalogue.mjs <in.json> [out.json]'); process.exit(2); }
  const text = readFileSync(inp, 'utf8');
  const next = showroomCatalogue(JSON.parse(text));
  writeFileSync(outp, stringifyKeeping(next, text));
  const act = next.categories.filter((c) => c.types?.length);
  console.log(`showroom catalogue: ${act.map((c) => `${c.id}(${c.types.reduce((n, t) => n + t.variants.length, 0)})`).join(' ')} -> ${outp}`);
}
