// The editor (markup and classes from eyeconic360-mobile-prototype.html): full screen over the room, one step at a
// time (Type -> Variant -> Finish / Fabric / Material -> Colour). Picks are a draft until Save, which changes the photo
// as one undo step; close throws the draft away. Also the "which one?" sheet for a category with several objects.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SmallImg } from './SmallImg';
import { ColourWheel } from './ColourWheel';
import { customColourHex, customColourId, choiceThumb, fullLine, groupName, isEmpty, isMultiCategory, optionsFor, previewSrc, shortChoice, slotChanges, suggestionsFor, swatchSrc, optionSample, typePreview, fieldsOf, fieldText, typesOf, variantPreview, type StudioData } from '../data';
import type { RoomAssets } from '../loader';
import { useStore, verKey, type Step4 } from '../store';
import type { Choice, Colour, DataType, RoomObject, SlotChoice, Variant, VariantOption } from '../types';
import { cropBackground, cropImgStyle } from '../crop';
import { Ic } from './Flow';
import { nameOf } from './Studio';
import { affordKey, budgetVisible, typeAffordKey } from '../tier';
import { installHScroll } from '../hscroll';
installHScroll();

interface Props { assets: RoomAssets; data: StudioData }

export function Panel({ assets, data }: Props) {
  const selectedId = useStore((s) => s.selectedId);
  const chooser = useStore((s) => s.chooser);
  const drawn = useStore((s) => s.drawn[assets.room.id]);
  const objects = data.objectsOf(assets.room);
  const obj = objects.find((o) => o.id === selectedId);
  const area = drawn?.find((d) => d.id === selectedId);
  // a part outlined without a category: first ask what goes there, then that category's editor opens on it (BUG-REPORT #22)
  const aiOn = (() => { try { return localStorage.getItem('eye_ai_on') === '1'; } catch { return false; } })();   // AI off: the colour editor (what the photo can show)
  if (area && !area.cat && !area.whole && aiOn) return <WhatPicker key={`what-${area.id}`} assets={assets} data={data} areaId={area.id} />;
  if (obj || area) return <Editor key={selectedId!} assets={assets} data={data} obj={obj} areaId={area?.id} areaLabel={area?.label} areaCat={area?.cat} />;
  if (chooser) return <Chooser assets={assets} data={data} catId={chooser} />;
  return null;
}

/** A drawn part's tools: move / resize it, or build something of the visitor's own there. */
function AreaTools({ areaId, whole, custom, onCustom }: { areaId: string; whole?: boolean; custom: boolean; onCustom(): void }) {
  return (
    <div className="area-tools">
      {!whole && <button className="btn sec" onClick={() => useStore.getState().editDrawn(areaId)} data-testid="area-adjust">Move / resize</button>}
      <button className={`btn sec${custom ? ' active' : ''}`} aria-pressed={custom} onClick={onCustom} data-testid="area-custom">Custom build</button>
    </div>
  );
}

/** Custom build: the visitor's own words and / or a picture of their own product, for the AI to put in the drawn part. */
function CustomBuild({ start, onSave }: { start?: Choice; onSave(c: Choice): void }) {
  const [note, setNote] = useState(start?.note ?? '');
  const [pic, setPic] = useState(start?.uploads?.type);
  const [err, setErr] = useState('');
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="custom-build" data-testid="custom-build">
      <label className="lbl" htmlFor="custom-note">Describe what you want here</label>
      <textarea id="custom-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. A walnut TV unit with open shelves and warm strip lights" data-testid="custom-note" />
      <input ref={file} type="file" accept="image/*" hidden data-testid="custom-file" onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        if (f.size > 20 * 1024 * 1024) { setErr('That picture is over 20 MB. Please pick a smaller one.'); return; }
        try { setErr(''); setPic({ name: f.name.slice(0, 60), src: await shrinkPhoto(f, 768) }); }
        catch { setErr('We could not open that picture. Please try a JPG or PNG.'); }
      }} />
      {pic ? (
        <div className="own-pic" data-testid="custom-pic">
          <img src={pic.src} alt="Your product" /><span>{pic.name}</span>
          <button className="ib" onClick={() => setPic(undefined)} aria-label="Remove your product picture"><Ic n="x" s={16} /></button>
        </div>
      ) : (
        <button className="btn sec" onClick={() => file.current?.click()} data-testid="custom-add-product">+ Add your own product photo</button>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      <p className="note">The AI uses this when you generate the preview.</p>
      <button className="btn pri" disabled={!note.trim() && !pic} data-testid="custom-save"
        onClick={() => onSave({ ...(note.trim() ? { note: note.trim() } : {}), ...(pic ? { uploads: { type: pic } } : {}) })}>Save</button>
    </div>
  );
}

/** The outlined part's question: which category (Floor, Electric for "add an AC here", …). */
function WhatPicker({ assets, data, areaId }: Props & { areaId: string }) {
  const s = useStore.getState;
  const drawn = useStore((st) => st.drawn[assets.room.id]) ?? [];
  const kind = data.kindOf(assets.room.id);
  const cats = data.dataset.categories.filter((c) => typesOf(c).length > 0).filter((c) => !kind || kind.categories.includes(c.id));
  const [out, setOut] = useState(false);
  const area = drawn.find((d) => d.id === areaId);
  const start = useStore((st) => st.choices[assets.room.id]?.[areaId]);
  const [custom, setCustom] = useState(!!(start?.note || start?.uploads));
  const close = (then?: () => void) => { setOut(true); window.setTimeout(() => { if (s().selectedId === areaId) s().select(null); then?.(); }, 230); };
  const saveCustom = (c: Choice) => close(() => { s().setChoice(areaId, c, `${areaId}:custom`); s().notify(`${area?.label ?? 'Drawn area'}: saved`, true); });
  return (
    <div className={`editor${out ? ' out' : ''}`} role="dialog" aria-label="What do you want here?" data-testid="panel" data-state="what">
      <div className="top">
        <button className="ib" onClick={() => close()} aria-label="Close" data-testid="panel-close"><Ic n="x" /></button>
        <span className="title"><span>What do you want here?</span></span>
        <span style={{ width: 38 }} />
      </div>
      <AreaTools areaId={areaId} whole={area?.whole} custom={custom} onCustom={() => setCustom((v) => !v)} />
      {custom ? <CustomBuild start={start} onSave={saveCustom} /> : <>
      <p className="lbl pad" style={{ padding: '0 12px' }}>Pick what to change or add in the part you marked</p>
      <div className="what-grid" style={{ padding: '0 12px 12px' }} data-testid="what-sheet">
        {cats.map((c) => (
          <button key={c.id} className="btn sec" data-testid={`what-${c.id}`} onClick={() => {
            const n = drawn.filter((d) => d.cat === c.id && !d.whole).length + 1;
            s().setDrawnCat(areaId, c.id, `${c.name} ${n}`);
          }}>{c.name}</button>
        ))}
      </div>
      </>}
    </div>
  );
}

/** Crop of the photo around an object as it looks now (the drawn composite), or the original photo. */
function cropOf(assets: RoomAssets, o: RoomObject): string {
  const src = (document.querySelector('[data-testid=composite]') as HTMLCanvasElement | null) ?? assets.base;
  const [x, y, w, h] = o.bbox, [RW, RH] = assets.room.size;
  const cw = Math.min(RW, RH, Math.max(w, h) * 1.15), sx = Math.min(RW - cw, Math.max(0, x + w / 2 - cw / 2)), sy = Math.min(RH - cw, Math.max(0, y + h / 2 - cw / 2));
  const c = document.createElement('canvas'); c.width = c.height = 360;
  try { c.getContext('2d')!.drawImage(src, sx, sy, cw, cw, 0, 0, 360, 360); return c.toDataURL('image/jpeg', 0.82); } catch { return ''; }
}

/** A category with more than one object: the editor window with one tile per object; a tile opens its editor. */
function Chooser({ assets, data, catId }: Props & { catId: string }) {
  const room = assets.room;
  const choices = useStore((s) => s.choices[room.id]) ?? {};
  const s = useStore.getState;
  const [out, setOut] = useState(false);
  const cat = data.dataset.categories.find((c) => c.id === catId);
  const objects = data.objectsOf(room).filter((o) => data.categoryOf(room.id, o.id)?.id === catId);
  const [pics, setPics] = useState<Record<string, string>>({});
  useEffect(() => { setPics(Object.fromEntries(objects.map((o) => [o.id, cropOf(assets, o)]))); }, [assets, catId, JSON.stringify(choices)]); // eslint-disable-line react-hooks/exhaustive-deps
  // closes only if this picker is still the one open (a category opened meanwhile stays open)
  const close = () => { setOut(true); window.setTimeout(() => { if (s().chooser === catId && !s().selectedId) s().select(null); }, 230); };
  const head = objects[0] && pics[objects[0].id];
  return (
    <div className={`editor${out ? ' out' : ''}`} role="dialog" aria-label={cat?.name} data-testid="panel" data-state="chooser">
      <div className="top">
        <button className="ib" onClick={close} aria-label="Close" data-testid="panel-close"><Ic n="x" /></button>
        <span className="title">{head && <img src={head} alt="" />}<span>{cat?.name ?? 'Choose'}</span></span>
        <span style={{ width: 38 }} />
      </div>
      <p className="lbl pad" style={{ padding: '0 12px' }}>Choose what to change</p>
      <div className="grid" data-step="object">
        {objects.map((o) => {
          const own = data.typeOf(room.id, o.id)?.id;
          // a changed object shows what was chosen (its catalogue swatch), an unchanged one the crop of the photo
          const sw = choices[o.id] ? choiceThumb(choices[o.id], data, own) : {};
          return (
            <button key={o.id} className="tile" onClick={() => s().selectInChooser(o.id)} aria-label={`Change ${o.label}`} data-testid={`choose-${o.id}`} data-changed={choices[o.id] ? 'true' : undefined}>
              {sw.src ? <img src={sw.src} alt="" /> : sw.hex ? <span className="flat hexpic" style={{ background: sw.hex }} /> : pics[o.id] ? <img src={pics[o.id]} alt="" /> : <img alt="" />}
              {sw.src && sw.chip && <i className="cchip" style={{ background: sw.hex }} data-testid={`chip-colour-${o.id}`} />}
              <span className="nm">{o.label}<em>{choices[o.id] ? shortChoice(choices[o.id], data, own) : 'Original'}</em></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Showroom catalogue facts of a product (variant): material, size, finish, brand, code in one line, the price (₹) and
 *  the sample flag. Uses the type's field definitions when there are any, else the plain values. Empty when absent. */
const DETAIL_IDS = ['material', 'size', 'finish', 'brand', 'code'];
export function productFacts(t: DataType, v: Variant): { details?: string; price?: string; sample?: boolean } {
  const defs = fieldsOf(t, v);
  const val = v.fields ?? {};
  // a field the admin marked "not shown to visitors" stays hidden; a value without a field definition is shown as it is
  const text = (id: string) => { const f = defs.find((x) => x.id === id); return f ? (f.show ? fieldText(f, val[id]) : '') : val[id] === undefined || val[id] === null || typeof val[id] === 'object' ? '' : String(val[id]); };
  const details = DETAIL_IDS.map((id) => (id === 'code' && text(id) ? `Code ${text(id)}` : text(id))).filter(Boolean).join(' · ');
  const pf = defs.find((x) => x.id === 'price') ?? { id: 'price', label: 'Price', kind: 'price' as const, show: true };
  const n = Number(val.price);
  const price = pf.show && val.price !== undefined && val.price !== '' && Number.isFinite(n) && n > 0 ? fieldText(pf, n) : undefined;
  return { ...(details ? { details } : {}), ...(price ? { price } : {}), ...(v.sample ? { sample: true } : {}) };
}

/** Compare: at most this many options of one category. */
export const CMP_MAX = 3;
/** "walls", "veneers", "lighting", "chairs": a category name for the "Compare walls instead of veneers?" question. */
export const catPlural = (name: string) => { const n = name.replace(/\s*\(.*?\)\s*/g, ' ').trim().toLowerCase(); return /(s|ing)$/.test(n) ? n : `${n}s`; };

const KEY: Record<Step4, keyof Choice> = { type: 'type', variant: 'variant', finish: 'surface', colour: 'colour' };
const ORDER: Step4[] = ['type', 'variant', 'finish', 'colour'];
// A type may name its brand: the editor then asks Brand first (types without one are listed under "Other").
type Step = Step4 | 'brand';
const brandOf = (t: { brand?: string }) => t.brand?.trim() || 'Other';
// veneer and laminate are chosen sheet first, polish last: type, variant, colour, finish
const SHEET_CATEGORIES = new Set(['veneer', 'laminate']);
const VENEER_ORDER: Step4[] = ['type', 'variant', 'colour', 'finish'];
type Uploads = NonNullable<Choice['uploads']>;
/** the uploads of the steps before this one (a new pick on a step drops its own and the later steps' uploads) */
const uploadsBefore = (c: Choice, st: Step4, order: Step4[] = ORDER): Uploads | undefined => {
  const kept = Object.fromEntries(Object.entries(c.uploads ?? {}).filter(([k, u]) => u && order.indexOf(k as Step4) < order.indexOf(st)));
  return Object.keys(kept).length ? kept : undefined;
};
/** the visitor's picture, made small (longest side 360 px, JPEG) so it fits in the saved session */
function shrinkPhoto(file: File, max = 360): Promise<string> {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      ok(c.toDataURL('image/jpeg', 0.82));
    };
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error('not an image')); };
    im.src = url;
  });
}
interface Opt { id: string; name: string; spec: string; img: ReactNode; /** the line is the variant spec (tests: [data-testid=specs]) */ specs?: boolean; src?: string; ph?: boolean; /** close-up swatch for small places */ sw?: string;
  /** showroom catalogue: the product's price ("₹12,500") and its sample flag */ price?: string; sample?: boolean; details?: string }

function Editor({ assets, data, obj, areaId, areaLabel, areaCat }: Props & { obj?: RoomObject; areaId?: string; areaLabel?: string; areaCat?: string }) {
  const room = assets.room;
  const id = (obj?.id ?? areaId)!;
  const start = useStore((s) => s.choices[room.id]?.[id]);
  const roomChoices = useStore((s) => s.choices[room.id]) ?? {};
  const s = useStore.getState;
  const budget = useStore((st) => st.budget);
  const own = obj ? data.typeOf(room.id, obj.id) : undefined;
  // demo rooms use the real catalogue only: an old recoloured "ready option" (product) from a link starts a fresh pick
  const [sel, setSel] = useState<Choice>(() => (start && !start.product ? { ...start, type: start.type ?? own?.id } : {}));
  const [hist, setHist] = useState<Choice[]>([]);
  const [out, setOut] = useState(false);
  const [wheel, setWheel] = useState(false);       // the colour wheel open in place of the colour tiles
  const [upErr, setUpErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const crumbs = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // Compare (several options of this category): on when this object already holds the compare set
  const cmpStart = useStore.getState().compareSet;
  const mine = cmpStart && cmpStart.roomId === room.id && cmpStart.objectId === id ? cmpStart.options : null;
  const [cmpOn, setCmpOn] = useState(!!mine);
  const [cmpOpts, setCmpOpts] = useState<Choice[]>(mine ?? []);
  const [ask, setAsk] = useState<{ choice: Choice; other: string } | null>(null);   // "Compare walls instead of veneers?"
  const [cmpMsg, setCmpMsg] = useState('');
  // where the visitor scrolled the tiles: kept through a rotation, even via a size where all tiles fit (BUG-REPORT.md #12)
  const scrolled = useRef(0);

  const types = obj ? data.typesFor(room.id, obj.id) : areaCat ? typesOf(data.dataset.categories.find((c) => c.id === areaCat) ?? { types: [] } as never) : [];
  const [brandPick, setBrandPick] = useState<string>();
  const picked = data.types.get(sel.type ?? '') ?? own;
  // another brand was chosen: the object's current type no longer applies
  const type = brandPick && picked && brandOf(picked) !== brandPick ? undefined : picked;
  const brands = types.some((t) => t.brand) ? [...new Set(types.map(brandOf))] : [];
  const brand = brandPick ?? (type ? brandOf(type) : undefined);
  const brandTypes = brands.length ? types.filter((t) => brandOf(t) === brand) : types;
  const crop = type && data.categoryOfType.get(type.id);
  // a ready look is one variant in one colour (its "finish" is the colour id): its colour step offers that variant's colours only,
  // not every variant's (BUG-REPORT.md #7: L-shape colours under a 3-seater look)
  const lookVariant = sel.product && type ? (() => { const f = data.catalogue.products.find((x) => x.id === sel.product)?.finish; return (type.variants.find((v) => v.palette.some((c) => c.id === f)) ?? type.variants.find((v) => v.archivedColours?.some((c) => c.id === f)))?.id; })() : undefined;   // a current colour first, an archived one only if nothing else has it
  // the visitor's own design as the type: no catalogue variants or finishes, only a colour (the library's, or the wheel)
  const upType = !!sel.uploads?.type;
  const offered = type && !upType ? optionsFor(type, sel.variant ?? lookVariant) : null;
  const libFinish = data.dataset.optionGroups.find((g) => g.id === 'finish')?.options ?? [];
  const surfaces: VariantOption[] = offered ? offered.options : libFinish.map((o) => ({ id: o.id, name: o.name, hex: o.hex }));
  const group = type ? groupName(data.dataset, type.optionGroup) || 'Finish' : 'Finish';
  const colours: Colour[] = offered ? offered.colours : ['paint', 'wood', 'stone', 'fabric', 'metal'].flatMap((p) => data.dataset.palettes.find((x) => x.id === p)?.colours ?? []);
  const variant = type?.variants.find((v) => v.id === (sel.variant ?? lookVariant));

  const finishLast = SHEET_CATEGORIES.has(crop ?? '');
  const order = finishLast ? VENEER_ORDER : ORDER;
  // every sheet is listed: the budget limit would hide most of them
  const listBudget = SHEET_CATEGORIES.has(data.categoryOfType.get(types[0]?.id ?? type?.id ?? '') ?? '') ? undefined : budget;
  /** at most one choice: for the chosen variant, or (before one is chosen) for every variant of the type */
  const oneOnly = (k: 'colours' | 'options') => {
    if (!type || !offered || sel.uploads?.variant) return false;
    if (variant || !type.variants.length) return offered[k].length <= 1;
    return type.variants.every((v) => optionsFor(type, v.id)[k].length <= 1);
  };
  const fill = (c: Choice): Choice => {
    const t = data.types.get(c.type ?? '') ?? own;
    if (!t || c.product || c.uploads?.type || c.uploads?.variant || (t.variants.length && !c.variant)) return c;
    const o = optionsFor(t, c.variant), full = { ...c };
    if (!full.colour && !full.uploads?.colour && o.colours.length === 1) full.colour = o.colours[0].id;
    if (!full.surface && !full.uploads?.finish && t.optionGroup !== 'none' && o.options.length === 1) full.surface = o.options[0].id;
    return full;
  };
  const steps: Step[] = [];
  if (type || types.length) steps.push('type');
  if (sel.product || upType) steps.push('colour');
  else {
    if (type && type.variants.length) steps.push('variant');
    // a finish or colour step with nothing to choose (none, or only one) is not shown; fill() picks the single one
    if (surfaces.length && type?.optionGroup !== 'none' && (!oneOnly('options') || sel.uploads?.finish)) steps.push('finish');
    if (colours.length && (!oneOnly('colours') || sel.uploads?.colour || customColourHex(sel.colour))) steps.push('colour');
    steps.sort((a, b) => order.indexOf(a as Step4) - order.indexOf(b as Step4));
  }
  if (brands.length && !sel.product) steps.unshift('brand');
  const areaWhole = useStore((st) => !!st.drawn[room.id]?.find((d) => d.id === areaId)?.whole);
  // a drawn part: opens on Custom build when that is what it holds
  const [custom, setCustom] = useState(() => !!areaId && !start?.variant && !start?.type && !start?.colour && !start?.surface && !!(start?.note || start?.uploads?.type));
  const has = (st: Step) => st === 'brand' ? !!brand : !!sel.uploads?.[st] || (st === 'type' ? !!(sel.type || sel.product) : !!sel[KEY[st]]);
  const complete = sel.product ? true : steps.every(has);
  // a multi-object category (Furniture, Curtains & rugs, Electric, Decor ...): a reopened object starts at Type, its
  // choice ticked; a single surface (Floor, Wall, Ceiling) opens at its last step as before. Decided by the category,
  // not by how many of it this photo has (one curtain or one chandelier used to open at Colour).
  const [stepAt, setStepAt] = useState(() => {
    if (!start || isEmpty(start)) return 0;
    const cat = obj ? data.categoryOf(room.id, obj.id)?.id : areaCat;
    return isMultiCategory(cat) ? 0 : steps.length - 1;
  });
  const at = Math.min(stepAt, steps.length - 1);
  const step = steps[at];
  const reach = (i: number) => steps.slice(0, i).every(has);
  const stepName = (st: Step) => (st === 'brand' ? 'Brand' : st === 'finish' ? group : st === 'type' ? 'Type' : st === 'variant' ? 'Variant' : 'Colour');

  const pic = (src: string, placeholder?: boolean, category?: string) => <SmallImg src={src} size={200} alt="" loading="lazy" style={placeholder ? undefined : cropImgStyle(category, 1)} />;
  const flat = (preview: string | undefined, placeholder: boolean | undefined, hex: string) =>
    preview && !placeholder ? <span className="flat" style={cropBackground(previewSrc(preview), crop, 1, hex)} /> : <span className="flat" style={{ background: hex }} />;
  // the visitor's own picture for a step, and a colour-wheel colour, are tiles of their own (first, so they show as chosen)
  const optionsOf = (st: Step): Opt[] => {
    if (st === 'brand') return brands.map((b) => {
      const list = types.filter((t) => brandOf(t) === b);
      const pv = typePreview(list[0], data.libraryOf, 240);
      return { id: b, name: b, spec: `${list.length} ${list.length === 1 ? 'type' : 'types'}`, img: pic(pv.src, pv.placeholder, data.categoryOfType.get(list[0].id)), src: pv.src, ph: pv.placeholder };
    });
    const extra: Opt[] = [];
    const up = sel.uploads?.[st];
    if (up) extra.push({ id: `upload:${st}`, name: 'Your design', spec: up.name, img: <img src={up.src} alt="" />, src: up.src });
    const wheelHex = st === 'colour' ? customColourHex(sel.colour) : undefined;
    if (wheelHex) extra.push({ id: sel.colour!, name: wheelHex, spec: 'Colour wheel', img: <span className="flat" style={{ background: wheelHex }} /> });
    return [...extra, ...catalogueOptions(st)];
  };
  const catalogueOptions = (st: Step4): Opt[] => {
    // the visitor's budget is how many options a list shows (Low 3, Mid 6, High all), the most affordable first picked;
    // the current choice always stays. Finishes and colours always show all (they do not change the price level).
    if (st === 'type') return [
      ...(() => { const vis = budgetVisible(brandTypes, (t) => t.id, typeAffordKey, listBudget, sel.type ?? type?.id); return brandTypes.filter((t) => vis.has(t.id)); })().map((t) => { const pv = typePreview(t, data.libraryOf, 240); const sw = swatchSrc(t); return { id: t.id, name: t.name, spec: `${t.variants.length} options`, img: sw ? pic(sw, true) : pic(pv.src, pv.placeholder, data.categoryOfType.get(t.id)), src: pv.src, ph: pv.placeholder, sw }; }),
    ];
    // a variant's line: the admin's fields marked "show to visitors" (size, thickness ...), else its stored spec (BUG-REPORT.md: lost in the 4 Dec rebuild)
    // the price has its own line on the tile (showroom catalogue), so it is not repeated in the details
    const shown = (v: Variant) => fieldsOf(type!, v).filter((f) => f.show && f.kind !== 'price').map((f) => fieldText(f, v.fields?.[f.id])).filter(Boolean).join(' · ');
    if (st === 'variant') {
      const all = type?.variants ?? [];
      const vis = budgetVisible(all, (v) => v.id, (v) => affordKey(type!, v), listBudget, sel.variant ?? lookVariant);
      return all.filter((v) => vis.has(v.id)).map((v) => { const pv = variantPreview(type!, v, data.libraryOf, undefined, 240); const sw = swatchSrc(v); return { id: v.id, name: v.name, specs: true, ...productFacts(type!, v), spec: shown(v) || (v.spec.startsWith(`${v.name} · `) ? v.spec.slice(v.name.length + 3) : v.spec), img: sw ? pic(sw, true) : pic(pv.src, pv.placeholder, crop), src: pv.src, ph: pv.placeholder, sw }; });
    }
    // a finish shows THIS variant (its photo, or its drawn material) with that finish, not a plain colour box (BUG-REPORT.md)
    if (st === 'finish') return surfaces.map((f) => {
      if (f.preview && !f.previewPlaceholder) return { id: f.id, name: f.name, spec: group, img: flat(f.preview, false, f.hex), src: previewSrc(f.preview) };
      if (type?.optionGroup && type.optionGroup !== 'finish') return { id: f.id, name: f.name, spec: group, img: <span className="flat" style={{ background: `url("${optionSample(f)}") center/cover` }} /> };
      const base = type && variant ? variantPreview(type, variant, data.libraryOf, undefined, 240, f.id) : null;
      return { id: f.id, name: f.name, spec: group, img: base ? <span className={`flat fin fin-${f.id}`} style={base.placeholder ? { background: `url("${base.src}") center/cover` } : cropBackground(base.src, crop, 1, f.hex)} /> : flat(undefined, true, f.hex) };
    });
    // a colour this variant borrows from another variant shows THIS variant drawn in that colour, not the other variant's photo
    const own = new Set(variant?.palette.map((c) => c.id) ?? []);
    return colours.map((c) => {
      if (type && variant && !own.has(c.id)) { const d = variantPreview(type, variant, data.libraryOf, { ...c, preview: undefined, previewPlaceholder: true }, 240); return { id: c.id, name: c.name, spec: variant.name, img: <span className="flat" style={{ background: `url("${d.src}") center/cover` }} /> }; }
      return { id: c.id, name: c.name, spec: variant?.name ?? type?.name ?? 'Colour', img: flat(c.preview, c.previewPlaceholder, c.hex), src: c.preview && !c.previewPlaceholder ? previewSrc(c.preview) : undefined };
    });
  };
  const chosenId = (st: Step) => (st === 'brand' ? brand : sel.uploads?.[st] ? `upload:${st}` : st === 'type' ? (sel.product ? `product:${sel.product}` : sel.type) : (sel[KEY[st]] as string | undefined));
  const chosen = (st: Step) => { const v = chosenId(st); return v ? optionsOf(st).find((o) => o.id === v) : undefined; };
  const opts = step ? optionsOf(step) : [];
  const lastSel = [...steps].reverse().find(has);
  const head = lastSel ? chosen(lastSel) : undefined;
  const headSrc = head?.sw ?? head?.src ?? (type ? swatchSrc(type) ?? typePreview(type, data.libraryOf, 120).src : undefined);

  // keep the current step in view in the breadcrumb, and the tiles at the top on a new step
  useEffect(() => {
    const cr = crumbs.current, nw = cr?.querySelector<HTMLElement>('.now');
    if (cr && nw) cr.scrollTo({ left: Math.max(0, nw.offsetLeft - (cr.clientWidth - nw.offsetWidth) / 2), behavior: 'smooth' });
    gridRef.current?.scrollTo({ top: 0 }); scrolled.current = 0;
    setWheel(false); setUpErr('');
  }, [at, step]);

  useEffect(() => {
    const g = gridRef.current;
    if (!g) return;
    let first = true;   // the observer's first call is the start, not a resize
    const ro = new ResizeObserver(() => { if (first) { first = false; return; } g.scrollTop = Math.min(scrolled.current, g.scrollHeight - g.clientHeight); });
    ro.observe(g);
    return () => ro.disconnect();
  }, [step]);

  // a pick shows its tick for a moment, then moves on: the next step, or (on the last step) saves and closes
  const latest = useRef({ steps, sel, complete });
  latest.current = { steps, sel, complete };
  const busy = useRef(false);
  const pick = (oid: string) => {
    if (busy.current) return;
    const last = at >= steps.length - 1;
    if (step === 'brand') {
      if (oid === brand) { setStepAt(at + 1); return; }
      setBrandPick(oid); advance({}); return;
    }
    if (chosenId(step) === oid) {
      if (last) { save(sel); return; } // unchanged: just closes
      setStepAt(at + 1); return;
    }
    let next: Choice;
    if (step === 'type') next = oid.startsWith('product:') ? { product: oid.slice(8) } : { type: oid };
    else if (step === 'variant') next = { ...sel, variant: oid, surface: undefined, colour: undefined };
    else if (step === 'finish') next = finishLast ? { ...sel, surface: oid } : { ...sel, surface: oid, colour: undefined };
    else next = finishLast ? { ...sel, colour: oid, surface: undefined } : { ...sel, colour: oid };
    advance(fill({ ...next, uploads: uploadsBefore(sel, step, order) }));
  };
  /** the visitor's own picture for this step: it takes the step's place, and the later steps start again */
  const takeUpload = (u: { name: string; src: string }) => {
    if (busy.current || step === 'brand') return;
    let next: Choice;
    if (step === 'type') next = {};
    else if (step === 'variant') next = { ...sel, variant: undefined, surface: undefined, colour: undefined };
    else if (step === 'finish') next = finishLast ? { ...sel, surface: undefined } : { ...sel, surface: undefined, colour: undefined };
    else next = finishLast ? { ...sel, colour: undefined, surface: undefined } : { ...sel, colour: undefined };
    advance({ ...next, uploads: { ...uploadsBefore(sel, step, order), [step]: u } });
  };
  const advance = (next: Choice) => {
    setHist((h) => [...h, sel]);
    setSel(next);
    busy.current = true;
    window.setTimeout(() => {
      busy.current = false;
      const L = latest.current;
      if (at < L.steps.length - 1) setStepAt(at + 1);
      else if (L.complete) save(L.sel);
    }, 250);
  };
  const undo = () => {
    if (lastSel === 'brand') { setBrandPick(undefined); setSel({}); setHist([]); setStepAt(0); return; }
    let next: Choice;
    if (hist.length) { next = hist[hist.length - 1]; setHist(hist.slice(0, -1)); }
    else {
      next = { ...sel };
      if (lastSel && next.uploads?.[lastSel]) { next.uploads = uploadsBefore(next, lastSel, order); if (!next.uploads) delete next.uploads; }
      else if (lastSel === 'type') { delete next.type; delete next.product; } else if (lastSel) delete next[KEY[lastSel]];
      // the automatic picks go with the variant they belong to
      if (lastSel === 'variant') { delete next.surface; delete next.colour; }
    }
    setSel(next);
  };
  // always back to the room screen (select(null) also drops the category picker it was opened from): the picker opens
  // only from the category bar. Keeping it here made every finished object re-open "Choose what to change".
  // Only if this editor is still the one open: a category opened during the close animation stays open.
  const close = (then?: () => void) => {
    setOut(true);
    window.setTimeout(() => {
      if (s().selectedId === id) s().select(null);
      then?.();
    }, 230);
  };
  const label = nameOf(data, assets, id, areaLabel);
  const save = (from: Choice = sel) => {
    const c: Choice = { ...from };
    if (c.type === own?.id) delete c.type;
    (Object.keys(c) as (keyof Choice)[]).forEach((k) => c[k] === undefined && delete c[k]);
    const before = JSON.stringify(start ?? {});
    close(() => {
      // a single pick saved here ends this category's compare (one option again)
      const cs = s().compareSet;
      if (cs && cs.roomId === room.id && cs.objectId === id) s().setCompareSet(null);
      if (JSON.stringify(c) === before) return;
      s().setChoice(id, isEmpty(c) ? undefined : c, `${id}:save`);
      s().notify(`${label} → ${fullLine(c, data, own?.id)}`, true);
    });
  };
  const draftForGoes: Choice = { ...sel, type: sel.type === own?.id ? undefined : sel.type };

  // ---- Compare: up to 3 options (a variant, finish or colour each) of this category, one AI picture per option ----
  const catId = obj ? data.categoryOf(room.id, obj.id)?.id : areaCat;
  const catName = (cid?: string) => data.dataset.categories.find((c) => c.id === cid)?.name ?? label;
  /** the saved form of a choice (as save() stores it), so two options can be told apart */
  const norm = (from: Choice): Choice => { const c: Choice = { ...from }; if (c.type === own?.id) delete c.type; (Object.keys(c) as (keyof Choice)[]).forEach((k) => c[k] === undefined && delete c[k]); return c; };
  const same = (a: Choice, b: Choice) => verKey(a as Record<string, unknown>) === verKey(b as Record<string, unknown>);
  /** the whole choice a tile of this step stands for (the same rule as a pick) */
  const choiceFor = (st: Step4, oid: string): Choice | null => {
    if (st === 'type' || oid.startsWith('upload:') || customColourHex(oid)) return null;
    let next: Choice;
    if (st === 'variant') next = { ...sel, variant: oid, surface: undefined, colour: undefined };
    else if (st === 'finish') next = finishLast ? { ...sel, surface: oid } : { ...sel, surface: oid, colour: undefined };
    else next = finishLast ? { ...sel, colour: oid, surface: undefined } : { ...sel, colour: oid };
    delete next.uploads;
    return next.variant && (next.type ?? own?.id) ? norm(fill(next)) : null;   // the AI needs a catalogue product (a variant)
  };
  const canCompare = !!step && step !== 'type' && step !== 'brand' && !!type && !upType && !sel.product && !!type.variants.length;
  const cmpIndex = (c: Choice | null) => (c ? cmpOpts.findIndex((x) => same(x, c)) : -1);
  const addCmp = (c: Choice) => { setCmpOpts((l) => [...l, c]); if (!sel.variant) setSel({ ...c, type: c.type ?? own?.id }); };
  const toggleCmp = (oid: string) => {
    const c = step === 'brand' ? null : choiceFor(step, oid);   // never on the Brand step (merge with the Brand step)
    if (!c) return;
    setCmpMsg('');
    const i = cmpIndex(c);
    if (i >= 0) { setCmpOpts((l) => l.filter((_, j) => j !== i)); return; }
    if (cmpOpts.length >= CMP_MAX) { setCmpMsg(`You can compare up to ${CMP_MAX}. Untick one first.`); return; }
    // only ONE category holds several options: a second option here, while another category compares, asks first
    const other = s().compareSet;
    if (cmpOpts.length >= 1 && other && other.roomId === room.id && other.objectId !== id && other.options.length > 1) { setAsk({ choice: c, other: other.cat }); return; }
    addCmp(c);
  };
  const startCmp = () => {
    setCmpMsg('');
    if (cmpOn) { setCmpOn(false); setCmpOpts([]); return; }
    setCmpOn(true);
    // the choice already made here is option 1
    const c = sel.variant && !sel.uploads ? norm(sel) : null;
    setCmpOpts(c && (c.type ?? own?.id) ? [c] : []);
  };
  /** Done in compare mode: option 1 becomes this category's choice; 2 or 3 options are kept to compare */
  const saveCmp = () => {
    const list = cmpOpts;
    const before = JSON.stringify(start ?? {});
    const first = list[0];
    close(() => {
      const st = s();
      if (list.length > 1) st.setCompareSet({ roomId: room.id, objectId: id, cat: catName(catId), options: list });
      else if (st.compareSet?.objectId === id && st.compareSet.roomId === room.id) st.setCompareSet(null);
      if (first && JSON.stringify(first) !== before) st.setChoice(id, first, `${id}:compare`);
      st.notify(list.length > 1 ? `${label}: ${list.length} options to compare` : first ? `${label} → ${fullLine(first, data, own?.id)}` : `${label}: nothing picked`, list.length <= 1 && !!first);
    });
  };

  return (
    <div className={`editor${out ? ' out' : ''}`} role="dialog" aria-label={`${label} editor`} data-testid="panel" data-state="object">
      <div className="top">
        <button className="ib" onClick={undo} aria-label="Undo" disabled={!lastSel} data-testid="step-undo"><Ic n="undo" /></button>
        <span className="title">{headSrc && <SmallImg src={headSrc} size={0} alt="" />}<span>{label}</span></span>
        <button className="ib" onClick={() => close()} aria-label="Close" data-testid="panel-close"><Ic n="x" /></button>
      </div>
      {areaId && <AreaTools areaId={areaId} whole={areaWhole} custom={custom} onCustom={() => setCustom((v) => !v)} />}
      {custom ? <CustomBuild start={start} onSave={(c) => close(() => { s().setChoice(id, c, `${id}:custom`); s().notify(`${label}: saved`, true); })} /> : <>
      <div className="hs-wrap">
      <div className={`crumbs${complete ? ' ok' : ''}`} ref={crumbs} data-testid="current-choice" data-complete={complete}>
        {steps.map((st, i) => {
          const o = chosen(st);
          return (
            <span key={st} style={{ display: 'contents' }}>
              {i > 0 && <i>›</i>}
              <button className={i === at ? 'now' : o ? 'done' : ''} onClick={() => setStepAt(i)} disabled={!reach(i)} data-testid={`step-${st}`}>
                <span className="ci">{o ? (o.sw ?? o.src ? <SmallImg src={(o.sw ?? o.src)!} size={0} alt="" /> : o.img) : i + 1}</span>
                <span className="ct"><small>{stepName(st)}</small>{o ? o.name : 'Choose'}</span>
              </button>
            </span>
          );
        })}
      </div>
      </div>
      {(() => {
        // the chosen product's details (showroom catalogue: material, size, finish, brand, code), price and sample flag
        const cv = type && sel.variant ? type.variants.find((v) => v.id === sel.variant) : undefined;
        if (!cv || sel.uploads?.variant) return null;
        const f = productFacts(type!, cv);
        // DISABLED: customer-prices (no price on the customer screen; the price stays in the admin)
        // if (!f.details && !f.price && !f.sample) return null;
        if (!f.details && !f.sample) return null;
        return (
          <p className="chosen-facts pad" data-testid="chosen-facts">
            <strong>{cv.name}</strong>{f.sample && <i className="sample-badge inline" data-testid="chosen-sample">Sample</i>}
            {f.details && <span data-testid="chosen-details">{f.details}</span>}
            {/* DISABLED: customer-prices  {f.price && <b className="pprice" data-testid="chosen-price">{f.price}</b>} */}
          </p>
        );
      })()}
      {canCompare && (
        <div className={`cmpbar${cmpOn ? ' on' : ''}`} data-testid="compare-bar">
          <button className="cmp-toggle" onClick={startCmp} aria-pressed={cmpOn} data-testid="compare-toggle">
            <span className="cbox" aria-hidden="true" />{cmpOn ? 'Comparing' : `Compare up to ${CMP_MAX}`}
          </button>
          {cmpOn ? <b className="cmp-count" data-testid="compare-count" aria-live="polite">{cmpOpts.length} of {CMP_MAX}</b> : <span className="cmp-hint">See options side by side</span>}
        </div>
      )}
      {cmpOn && cmpMsg && <p className="err pad" role="alert" style={{ padding: '0 12px' }} data-testid="compare-msg">{cmpMsg}</p>}
      {step && <p className="lbl pad" style={{ padding: '0 12px' }}>{cmpOn && canCompare ? `Tick up to ${CMP_MAX} to compare` : `Choose ${stepName(step).toLowerCase()}`} · step {at + 1} of {steps.length}</p>}
      <input ref={fileRef} type="file" accept="image/*" hidden data-testid="upload-input" onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        if (f.size > 20 * 1024 * 1024) { setUpErr('That picture is over 20 MB. Please pick a smaller one.'); return; }
        try { setUpErr(''); takeUpload({ name: f.name.slice(0, 60), src: await shrinkPhoto(f) }); }
        catch { setUpErr('We could not open that picture. Please try a JPG or PNG.'); }
      }} />
      {upErr && <p className="err pad" role="alert" style={{ padding: '0 12px' }} data-testid="upload-error">{upErr}</p>}
      {step === 'colour' && wheel ? (
        <ColourWheel start={customColourHex(sel.colour) ?? data.colours.get(sel.colour ?? '')?.hex} onCancel={() => setWheel(false)}
          onUse={(hex) => { setWheel(false); pick(customColourId(hex)); }} />
      ) : (
      <div className="grid stepin" key={step} ref={gridRef} data-step={step} onScroll={(e) => { const g = e.currentTarget, max = g.scrollHeight - g.clientHeight; if (!(g.scrollTop >= max - 1 && scrolled.current > g.scrollTop)) scrolled.current = g.scrollTop; /* a smaller size pushed it to the end: keep the wish */ }}>
        {opts.map((o) => {
          const cmpAt = cmpOn && canCompare ? cmpIndex(choiceFor(step, o.id)) : -1;
          const on = cmpOn && canCompare ? cmpAt >= 0 : chosenId(step) === o.id;
          const tid = o.id.startsWith('upload:') ? `uploaded-${step}` : customColourHex(o.id) ? 'colour-custom' : step === 'type' ? (o.id.startsWith('product:') ? `option-${o.id.slice(8)}` : `type-${o.id}`) : step === 'finish' ? `surface-${o.id}` : `${step}-${o.id}`;
          return (
            <button key={o.id} className={`tile${on ? ' on' : ''}${o.ph ? ' ph' : ''}${cmpOn && canCompare ? ' cmp' : ''}`} aria-pressed={on} onClick={() => (cmpOn && canCompare ? toggleCmp(o.id) : pick(o.id))} data-testid={tid} data-cmp={cmpAt >= 0 ? cmpAt + 1 : undefined}>
              {o.img}<span className="nm">{o.name}<em data-testid={o.specs ? 'specs' : undefined}>{o.spec}</em></span>
              {/* DISABLED: customer-prices  {o.price && <b className="tile-price" data-testid="price">{o.price}</b>} */}
              {o.sample && <i className="sample-badge" data-testid="sample-badge">Sample</i>}
              {cmpAt >= 0 && <i className="cmp-n" aria-label={`Option ${cmpAt + 1}`}>{cmpAt + 1}</i>}
            </button>
          );
        })}
        {/* the add buttons: class xtile, not tile (the catalogue's own tiles stay ".tile" for the tests that walk them) */}
        {step === 'colour' && !(cmpOn && canCompare) && (
          <button className="xtile wheel" onClick={() => setWheel(true)} aria-label="Pick any colour on the colour wheel" data-testid="colour-wheel">
            <span className="flat cw-tile" />
            <span className="nm">Colour wheel<em>Any colour</em></span>
          </button>
        )}
        {/* both sides kept: no upload tile while comparing (ours) or on the Brand step (Meet's) */}
        {step && !(cmpOn && canCompare) && step !== 'brand' && (
          <button className="xtile add" onClick={() => fileRef.current?.click()} aria-label={`Upload your own ${stepName(step).toLowerCase()} design`} data-testid={`upload-${step}`}>
            <span className="add-ic"><Ic n="plus" s={26} /></span>
            <span className="nm">Upload your design<em>{stepName(step)}</em></span>
          </button>
        )}
      </div>
      )}
      </>}
      {obj && complete && <GoesWith assets={assets} data={data} objectId={obj.id} current={draftForGoes} roomChoices={roomChoices} />}
      <div className="foot">
        <button className="ib" onClick={() => setStepAt(at - 1)} aria-label="Previous step" disabled={at === 0} data-testid="step-back"><Ic n="prev" /></button>
        {cmpOn && canCompare && <button className="savep cmp-done" onClick={saveCmp} disabled={!cmpOpts.length} data-testid="compare-done">{cmpOpts.length > 1 ? `Done · compare ${cmpOpts.length}` : 'Done'}</button>}
      </div>
      {ask && (
        <div className="cmp-ask-wrap" data-testid="compare-ask-layer">
          <div className="cmp-ask" role="alertdialog" aria-modal="true" aria-labelledby="cmp-ask-q" data-testid="compare-ask">
            <b id="cmp-ask-q">Compare {catPlural(catName(catId))} instead of {catPlural(ask.other)}?</b>
            <p>You can compare one category at a time. {ask.other} keeps its first pick.</p>
            <button className="btn pri" onClick={() => { const c = ask.choice; setAsk(null); s().setCompareSet(null); addCmp(c); }} data-testid="compare-ask-yes">Yes, compare {catPlural(catName(catId))}</button>
            <button className="btn sec" onClick={() => { setAsk(null); setCmpOn(false); setCmpOpts([]); }} data-testid="compare-ask-no">No, keep {catPlural(ask.other)}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Goes well with": up to 2 matching choices for other parts of the room (rules set per variant or colour in the admin). */
function GoesWith({ assets, data, objectId, current, roomChoices }: { assets: RoomAssets; data: StudioData; objectId: string; current: Choice; roomChoices: Record<string, Choice> }) {
  const room = { ...assets.room, objects: data.objectsOf(assets.room) };
  const list = suggestionsFor(data, room, objectId, current, roomChoices);
  if (!list.length) return null;
  const apply = (sc: SlotChoice) => {
    const short = shortChoice({ type: sc.type, variant: sc.variant, surface: sc.surface, colour: sc.colour }, data);
    useStore.getState().applyMany(slotChanges(data, room, [sc]), `goes:${sc.slot}`, `${data.slotName(sc.slot)} → ${short}`);
  };
  return (
    <div className="goes" data-testid="goes-with">
      <span className="lbl">Goes well with</span>
      <div className="row">
        {list.map((sc) => {
          const c: Choice = { type: sc.type, variant: sc.variant, surface: sc.surface, colour: sc.colour };
          const pic = choiceThumb(c, data);
          return (
            <button key={sc.slot} className="chip" onClick={() => apply(sc)} data-testid={`goes-${sc.slot}`}>
              {pic.src ? <SmallImg src={pic.src} size={48} alt="" /> : <span className="hexpic" style={{ background: pic.hex }} />}
              {data.slotName(sc.slot)} · {shortChoice(c, data)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
