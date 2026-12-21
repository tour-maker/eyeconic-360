// Dataset view: Category -> Type -> Variant -> Finish -> Colours, one box per level, laid out left to right.
// One category column is open at a time (the others show only their category box); types collapse/expand.
// Click a box to edit it in the side panel. The canvas redraws 300 ms after typing stops, and boxes that did not
// change keep their old objects, so only the edited box re-renders.
// At most 4 types per category; extra types live in category.archived and can be restored.
// DISABLED: Interior Design Style (admin Ready looks; restore with the two lines marked below)
// import { LooksForm } from './Looks';
import { ReviewMode } from './Review';
import { Menu } from './Menu';
import type { Edge } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_ICONS, LineIcon } from '../components/CategoryBar';
import { groupName, groupOptions, swatchSrc, typePreview, variantPreview } from '../data';
import { cropImgStyle } from '../crop';
import { SmallImg } from '../components/SmallImg';
import type { DataCategory, DataType, Dataset, Field, Variant } from '../types';
import { api, savedMessage, type Storage } from './api';
import { AreasForm, MaterialForm, StudioForm, TypeForm, VariantForm } from './Forms';
import { Canvas, type Rect } from './Canvas';
import { NODE_W, type CardNode, type ColumnNode } from './Card';
import { ColumnChips, ColumnHeaders, type Col } from './Columns';
import { aiImage, generatePreview, pickImage, previewPath, targetKey, uploadPreview, type Target } from './previews';
import { ProductTable } from './ProductTable';

/** Dataset tab: the product list (default) or the node canvas; the choice is kept in localStorage. ?open=... or ?view=canvas start on the canvas. */
export type DatasetMode = 'list' | 'canvas';
const MODE_KEY = 'admin.datasetView';
function startMode(): DatasetMode {
  const q = new URLSearchParams(location.search);
  if (q.get('view') === 'canvas' || q.get('view') === 'list') return q.get('view') as DatasetMode;
  if (q.get('open')) return 'canvas';
  try { return localStorage.getItem(MODE_KEY) === 'canvas' ? 'canvas' : 'list'; } catch { return 'list'; }
}

export const MAX_TYPES = 4;
/** Veneer has one type per wood family, so it may hold more (the same limit as api/admin checkDataset). */
export const maxTypes = (categoryId: string) => (categoryId === 'temples' ? 200 : ['veneer', 'laminate', 'wall', 'ceiling', 'lighting', 'bathroom', 'floor', 'sofas', 'bed', 'chairs'].includes(categoryId) ? 20 : MAX_TYPES);
const STRIP = { category: '#E84933', brand: '#2BB3A3', type: '#4C8DF6', variant: '#A06CF0', finish: '#F2A541', colours: '#86BA3A' };
const H = { cat: 176, brand: 96, type: 236, var: 236, fin: 88, col: 88 } as const;
/** The top of an area this wide, shaped like the canvas, with room above it for the chips and pinned names. */
const topOf = (x: number, width: number): Rect => {
  const el = document.querySelector('.canvas');
  const ratio = el ? el.clientHeight / el.clientWidth : 0.6;
  return { x, y: -width * 0.1, width, height: width * ratio };
};
/** moodboard layout: one column per category, each flowing top to bottom */
const G = { column: 168, pad: 24, indent: 64, catToType: 56, typeToVar: 56, varToFin: 36, varToCol: 36, varX: 24, section: 72 } as const;

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
export const unique = (base: string, taken: Set<string>) => {
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
};
const activeTypes = (c: DataCategory) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
export const everyType = (d: Dataset) => d.categories.flatMap((c) => [...activeTypes(c), ...(c.archived ?? [])]);
export const usedBy = (d: Dataset, typeId: string) =>
  Object.entries(d.objectMap).flatMap(([room, objs]) => Object.entries(objs).filter(([, t]) => t === typeId).map(([o]) => `${o} in ${room}`));
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Sel =
  | { kind: 'category'; cat: string }
  | { kind: 'brand'; cat: string; brand: string }
  | { kind: 'type'; t: string }
  | { kind: 'variant'; t: string; v: string }
  | { kind: 'studio' }
  | { kind: 'looks' }
  | { kind: 'areas' }
  | { kind: 'finish'; t: string; v: string }
  | { kind: 'colours'; t: string; v: string }
  | null;

const selId = (s: Sel) =>
  !s || s.kind === 'studio' || s.kind === 'looks' || s.kind === 'areas' ? '' : s.kind === 'category' ? `cat:${s.cat}` : s.kind === 'brand' ? `brand:${s.cat}/${s.brand}` : s.kind === 'type' ? `type:${s.t}` : `${s.kind === 'variant' ? 'var' : s.kind === 'finish' ? 'fin' : 'col'}:${s.t}/${s.v}`;

interface ViewProps {
  d: Dataset;
  setD(fn: (d: Dataset) => Dataset): void;
  dirty: boolean;
  setDirty(v: boolean): void;
  saving: boolean;
  setSaving(v: boolean): void;
  storage: Storage;
  ai: boolean;
  notify(m: string, ok?: boolean): void;
}

export type Mutate = (fn: (x: Dataset) => void) => void;

export function findType(x: Dataset, id: string): { t: DataType; c: DataCategory; list: DataType[] } | null {
  for (const c of x.categories)
    for (const list of [c.types ?? [], ...(c.groups ?? []).map((g) => g.types), c.archived ?? []]) {
      const t = list.find((y) => y.id === id);
      if (t) return { t, c, list };
    }
  return null;
}
export const findVariant = (x: Dataset, t: string, v: string) => findType(x, t)?.t.variants.find((y) => y.id === v);

type PreviewItem = { preview?: string; previewPlaceholder?: boolean; previewApproved?: boolean };
type Status = 'approved' | 'placeholder' | 'ai';

function itemOf(x: Dataset, tg: Target): PreviewItem | undefined {
  const t = findType(x, tg.t)?.t;
  if (!t) return undefined;
  if (tg.kind === 'type') return t;
  const v = t.variants.find((y) => y.id === tg.v);
  return tg.kind === 'variant' ? v : tg.kind === 'colour' ? v?.palette.find((c) => c.id === tg.c) : v?.options[tg.g]?.find((o) => o.id === tg.o);
}

/** Point the dataset at a saved preview. Uploads are approved straight away; AI images wait for approval. */
function setPreview(x: Dataset, tg: Target, path: string, status: Status) {
  const item = itemOf(x, tg);
  if (!item) return;
  item.preview = path;
  if (status === 'placeholder') item.previewPlaceholder = true;
  else delete item.previewPlaceholder;
  if (status === 'approved') item.previewApproved = true;
  else delete item.previewApproved;
}

/** Label shown over a preview. */
export const statusTag = (item: PreviewItem | undefined) =>
  !item?.preview || item.previewPlaceholder ? 'Placeholder' : item.previewApproved ? 'Approved' : 'Not approved';

/** What a bulk run may fill: no real image yet, and never an approved one. */
const needsPreview = (item: PreviewItem) => !item.previewApproved && (!item.preview || !!item.previewPlaceholder);

export type Scope = { kind: 'category'; id: string } | { kind: 'type'; id: string };

export function targetsIn(d: Dataset, scope: Scope): Target[] {
  const out: Target[] = [];
  for (const c of d.categories)
    for (const t of activeTypes(c)) {
      if (scope.kind === 'category' ? c.id !== scope.id : t.id !== scope.id) continue;
      if (needsPreview(t)) out.push({ kind: 'type', t: t.id });
      for (const v of t.variants) {
        if (needsPreview(v)) out.push({ kind: 'variant', t: t.id, v: v.id });
        for (const k of v.palette) if (needsPreview(k)) out.push({ kind: 'colour', t: t.id, v: v.id, c: k.id });
      }
    }
  return out;
}

const COST_PER_IMAGE = 0.04; // OpenAI gpt-image-1, 1024 px, medium quality (approximate, USD)
const SECONDS_PER_IMAGE = 8; // with 3 at a time

export function DatasetView({ d, setD, dirty, setDirty, saving, setSaving, storage, ai, notify }: ViewProps) {

  const [sel, setSel] = useState<Sel>(null);
  const [mode, setModeState] = useState<DatasetMode>(startMode);
  const setMode = (m: DatasetMode) => { setModeState(m); try { localStorage.setItem(MODE_KEY, m); } catch { /* private mode */ } };
  /** the one open category column (others are collapsed to their category box) */
  // ?open=all shows every column (slower; for checking the whole dataset), ?open=<category id> starts on that column
  const [allMode] = useState(() => new URLSearchParams(location.search).get('open') === 'all');
  const [openCats, setOpenCats] = useState<Set<string>>(() => {
    const q = new URLSearchParams(location.search).get('open');
    if (q === 'all') return new Set(d.categories.map((c) => c.id));
    const first = q && d.categories.some((c) => c.id === q) ? q : d.categories[0]?.id;
    return new Set(first ? [first] : []);
  });
  /** after opening a column, move to it once the new layout is known */
  const [goCat, setGoCat] = useState<string | null>(null);
  /** the canvas follows the dataset 300 ms after the last change (typing in a form does not redraw on every key) */
  const dc = useDebounced(d, 300);
  /** types are expanded by default; this holds the collapsed ones */
  const [closedTypes, setClosedTypes] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<{ key: number; ids?: string[]; rect?: Rect }>();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: number; label: string; phase: 'making' | 'saving' } | null>(null);
  const [dialog, setDialog] = useState(false);
  const [review, setReview] = useState(false);
  /** images made in a bulk run, shown before they are saved */
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});
  const stopBulk = useRef(false);
  const dRef = useRef(d);
  dRef.current = d;

  const libraryOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of d.palettes) for (const c of p.colours) m.set(c.id, p.id);
    return m;
  }, [d.palettes]);

  const mutate: Mutate = (fn) => {
    setD((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
  };

  const setBusyKey = (k: string, on: boolean) => setBusy((b) => { const n = new Set(b); if (on) n.add(k); else n.delete(k); return n; });

  /** Generate (AI or placeholder) or upload one preview, then point the dataset at it. */
  const runPreview = async (tg: Target, how: 'generate' | 'upload') => {
    const k = targetKey(tg);
    if (how === 'generate' && itemOf(dRef.current, tg)?.previewApproved && !confirm('This preview is approved. Replace it with a new one?')) return;
    let file: File | null = null;
    if (how === 'upload') {
      file = await pickImage();
      if (!file) return;
    }
    setBusyKey(k, true);
    try {
      let path: string, placeholder = false;
      if (file) path = await uploadPreview(tg, file);
      else ({ path, placeholder } = await generatePreview(dRef.current, tg, ai, (id) => libraryOf.get(id)));
      mutate((x) => setPreview(x, tg, path, file ? 'approved' : placeholder ? 'placeholder' : 'ai'));
      notify(
        file ? 'Image uploaded and approved. Press Save to keep it in the dataset.'
          : placeholder ? 'No AI key yet, so a new placeholder swatch was made and saved. Press Save to keep it.'
            : 'AI preview saved. Approve it in the side panel, then press Save.',
        true,
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusyKey(k, false);
    }
  };
  const tryPreview = (tg: Target, how: 'generate' | 'upload') => { void runPreview(tg, how); };
  const approve = (tg: Target, on: boolean) => mutate((x) => { const it = itemOf(x, tg); if (it?.preview && !it.previewPlaceholder) { if (on) it.previewApproved = true; else delete it.previewApproved; } });

  /**
   * Bulk AI run over one category or one type. Images are made 3 at a time, uploaded in batches
   * without committing, then saved with dataset.json in ONE commit (also when stopped part way).
   */
  const runBulk = async (scope: Scope, list: Target[], label: string) => {
    stopBulk.current = false;
    setDialog(false);
    setBulk({ done: 0, total: list.length, failed: 0, label, phase: 'making' });
    const stamp = Date.now().toString(36);
    const made: { tg: Target; path: string; image: string }[] = [];
    let i = 0, failed = 0;
    const worker = async () => {
      while (i < list.length && !stopBulk.current) {
        const tg = list[i++];
        const k = targetKey(tg);
        setBusyKey(k, true);
        try {
          const image = await aiImage(dRef.current, tg);
          made.push({ tg, path: previewPath(tg), image });
          setLocalPreviews((m) => ({ ...m, [k]: image }));
        } catch {
          failed++;
        } finally {
          setBusyKey(k, false);
          setBulk((b) => b && { ...b, done: b.done + 1, failed });
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (!made.length) {
      setBulk(null);
      setSaving(false);
      notify(stopBulk.current ? 'Stopped before any image was made. Nothing saved.' : `No images were made (${failed} failed). Nothing saved.`);
      return;
    }
    setBulk((b) => b && { ...b, phase: 'saving' });
    setSaving(true);
    try {
      const items: { path: string; sha: string | null }[] = [];
      for (let j = 0; j < made.length; j += 20) items.push(...(await api.previewBatch(made.slice(j, j + 20).map((m) => ({ path: m.path, image: m.image })))).items);
      const next = structuredClone(dRef.current);
      for (const m of made) setPreview(next, m.tg, `${m.path}?v=${stamp}`, 'ai');
      const scopeName = scope.kind === 'category' ? label : `${label} type`;
      const r = await api.previewCommit(items, next, `Generate ${made.length} AI previews for ${scopeName}`);
      setD(() => next);
      setDirty(false);
      setLocalPreviews({});
      notify(`${stopBulk.current ? 'Stopped. ' : ''}${made.length} previews saved in one ${r.storage === 'github' ? 'commit' : 'save'}${failed ? `, ${failed} failed` : ''}. Approve the good ones.`, !failed);
    } catch (e) {
      notify(`Saving the run failed: ${(e as Error).message}`);
    } finally {
      setBulk(null);
      setSaving(false);
    }
  };

  /** open one column (closing the others, unless ?open=all) and move to it */
  const openColumn = (id: string) => { setOpenCats((s) => (allMode ? new Set(s).add(id) : new Set([id]))); setGoCat(id); };
  const toggleCat = (id: string) => {
    if (act.current.openCats.has(id)) setOpenCats((s) => { const n = new Set(s); n.delete(id); return n; });
    else openColumn(id);
  };
  const toggleType = (t: DataType, force?: boolean) => {
    const closedTypes = act.current.closedTypes;
    const open = force ?? closedTypes.has(t.id);
    setClosedTypes((s) => { const n = new Set(s); if (open) n.delete(t.id); else n.add(t.id); return n; });
    if (open && !force) setFocus({ key: Date.now(), ids: [`type:${t.id}`, ...t.variants.flatMap((v) => [`var:${t.id}/${v.id}`, `fin:${t.id}/${v.id}`, `col:${t.id}/${v.id}`])] });
    if (!open) setFocus({ key: Date.now(), ids: [`type:${t.id}`] });
  };

  const [closedBrands, setClosedBrands] = useState<Set<string>>(() => new Set());
  const toggleBrand = (key: string) => setClosedBrands((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  // node callbacks read the latest state through this ref, so unchanged boxes can be reused as they are
  const act = useRef({ openCats, closedTypes, toggleCat, toggleType, toggleBrand });
  act.current = { openCats, closedTypes, toggleCat, toggleType, toggleBrand };
  const prevNodes = useRef(new Map<string, { sig: string; node: CardNode | ColumnNode }>());

  const { nodes, edges, cols, firstRect } = useMemo(() => {
    // list view: the canvas is not shown, so its (heavy) layout is not worked out
    if (mode === 'list') return { nodes: [] as (CardNode | ColumnNode)[], edges: [] as Edge[], cols: [] as Col[], firstRect: { x: 0, y: 0, width: 1, height: 1 } as Rect };
    const d = dc;
    const nodes: (CardNode | ColumnNode)[] = [];
    const edges: Edge[] = [];
    const cols: Col[] = [];
    let x0 = 0;
    for (const c of d.categories) {
      const types = activeTypes(c);
      const catOpen = openCats.has(c.id);
      const first = nodes.length;
      // the category box is the column title; types hang off a line on its left (gutter), so edges never cross boxes
      nodes.push({
        id: `cat:${c.id}`, type: 'card', position: { x: x0, y: 0 },
        data: {
          kind: 'cat', strip: STRIP.category, badge: 'CATEGORY', title: c.name, inputs: false, height: H.cat,
          subtitle: `${types.length} of ${maxTypes(c.id)} types${c.archived?.length ? ` · ${c.archived.length} archived` : ''}`,
          thumb: <div className="icon-tile"><LineIcon name={c.icon} size={28} /></div>,
          toggle: { open: catOpen, onClick: () => act.current.toggleCat(c.id), label: `${catOpen ? 'Collapse' : 'Expand'} ${c.name}` },
          outputs: catOpen && types.length > 0, outPos: 'bottom', outLeft: G.indent / 2,
        },
      });
      let width = NODE_W;
      let y = H.cat + G.catToType;
      // brand boxes sit between the category and its types, as visitors choose them (a category without brands has none)
      const branded = types.some((t) => t.brand);
      const brandName = (t: DataType) => t.brand?.trim() || 'Other';
      const ordered = branded ? [...new Set(types.map(brandName))].flatMap((b) => types.filter((t) => brandName(t) === b)) : types;
      const typeX = branded ? 2 * G.indent : G.indent;
      let lastBrand = '';
      if (catOpen)
        for (const t of ordered) {
          const brand = branded ? brandName(t) : '';
          const bkey = `${c.id}/${brand}`;
          const brandOpen = !closedBrands.has(bkey);
          if (branded && brand !== lastBrand) {
            lastBrand = brand;
            const n = ordered.filter((x) => brandName(x) === brand).length;
            nodes.push({
              id: `brand:${bkey}`, type: 'card', position: { x: x0 + G.indent, y },
              data: {
                kind: 'brand', strip: STRIP.brand, badge: 'BRAND', title: brand, subtitle: plural(n, 'type'), height: H.brand, key: bkey,
                toggle: { open: brandOpen, onClick: () => act.current.toggleBrand(bkey), label: `${brandOpen ? 'Collapse' : 'Expand'} ${brand}` },
                outputs: brandOpen, outPos: 'bottom', outLeft: G.indent / 2,
              },
            });
            edges.push({ id: `${c.id}->brand:${brand}`, source: `cat:${c.id}`, target: `brand:${bkey}`, type: 'smoothstep' });
            width = Math.max(width, G.indent + NODE_W);
            y += H.brand + (brandOpen ? G.catToType : G.section);
          }
          if (branded && !brandOpen) continue;
          const tid = `type:${t.id}`;
          const tOpen = !closedTypes.has(t.id);
          const tp = typePreview(t, libraryOf, 256);
          nodes.push({
            id: tid, type: 'card', position: { x: x0 + typeX, y },
            data: {
              kind: 'type', strip: STRIP.type, badge: 'TYPE', title: t.name, height: H.type,
              subtitle: `${plural(t.variants.length, 'variant')}${t.archivedVariants?.length ? ` · ${t.archivedVariants.length} hidden` : ''}`,
              thumb: <Thumb src={localPreviews[t.id] ?? swatchSrc(t) ?? tp.src} crop={localPreviews[t.id] ? true : !swatchSrc(t) && !tp.placeholder} category={c.id} />, tag: localPreviews[t.id] ? 'New · unsaved' : statusTag(t),
              onEdit: () => setSel({ kind: 'type', t: t.id }), key: t.id,
              toggle: t.variants.length ? { open: tOpen, onClick: () => act.current.toggleType(t), label: `${tOpen ? 'Collapse' : 'Expand'} ${t.name}` } : undefined,
              outputs: tOpen && t.variants.length > 0, outPos: 'bottom',
            },
          });
          edges.push({ id: `${c.id}->${t.id}`, source: branded ? `brand:${bkey}` : `cat:${c.id}`, target: tid, type: 'smoothstep' });
          width = Math.max(width, typeX + NODE_W);
          y += H.type;
          if (tOpen && t.variants.length) {
            y += G.typeToVar;
            const hasGroup = t.optionGroup !== 'none';
            const colY = y + H.var + (hasGroup ? G.varToFin + H.fin : 0) + G.varToCol;
            t.variants.forEach((v, i) => {
              const key = `${t.id}/${v.id}`;
              const vx = x0 + typeX + i * (NODE_W + G.varX);
              const vp = variantPreview(t, v, libraryOf, undefined, 256);
              nodes.push({
                id: `var:${key}`, type: 'card', position: { x: vx, y },
                data: {
                  kind: 'variant', strip: STRIP.variant, badge: `VARIANT · ${t.name.toUpperCase()}`, title: `${t.name} · ${v.name}`, subtitle: v.spec || 'No spec line yet', height: H.var,
                  inPos: 'top', outPos: 'bottom',
                  thumb: <Thumb src={localPreviews[key] ?? swatchSrc(v) ?? vp.src} crop={localPreviews[key] ? true : !swatchSrc(v) && !vp.placeholder} category={c.id} />, tag: localPreviews[key] ? 'New · unsaved' : !vp.placeholder && statusTag(v) === 'Placeholder' ? 'Colour image' : statusTag(v),
                  onEdit: () => setSel({ kind: 'variant', t: t.id, v: v.id }), key, name: v.name,
                },
              });
              edges.push({ id: `${t.id}->${v.id}`, source: tid, target: `var:${key}`, type: 'smoothstep' });
              const opts = groupOptions(t, v);
              if (hasGroup) {
                nodes.push({
                  id: `fin:${key}`, type: 'card', position: { x: vx, y: y + H.var + G.varToFin },
                  data: {
                    kind: 'finish', strip: STRIP.finish, badge: groupName(d, t.optionGroup).toUpperCase(), title: '', height: H.fin, key, inPos: 'top', outPos: 'bottom',
                    body: (
                      <div className="finish-chips" data-testid="finish-chips">
                        {opts.slice(0, 3).map((o) => <span key={o.id}>{o.name}</span>)}
                        {opts.length > 3 && <span className="more" title={opts.slice(3).map((o) => o.name).join(', ')}>+{opts.length - 3}</span>}
                        {!opts.length && <em>None yet</em>}
                      </div>
                    ),
                  },
                });
                edges.push({ id: `${key}->fin`, source: `var:${key}`, target: `fin:${key}` });
              }
              nodes.push({
                id: `col:${key}`, type: 'card', position: { x: vx, y: colY },
                data: {
                  kind: 'colours', strip: STRIP.colours, badge: `COLOURS · ${v.name.toUpperCase()}`, title: '', height: H.col, outputs: false, key, inPos: 'top',
                  body: (
                    <div className="colours-sum">
                      <span className="stack" aria-hidden="true">
                        {v.palette.slice(0, 3).reverse().map((k, j) => <span key={k.id} style={{ background: k.hex, ['--i' as string]: 2 - j }} />)}
                      </span>
                      <span className="colours-count" data-testid="colours-count">Colours · {v.palette.length}{v.archivedColours?.length ? <small> · {v.archivedColours.length} hidden</small> : null}</span>
                    </div>
                  ),
                },
              });
              edges.push({ id: `${key}->col`, source: hasGroup ? `fin:${key}` : `var:${key}`, target: `col:${key}` });
            });
            width = Math.max(width, typeX + t.variants.length * (NODE_W + G.varX) - G.varX);
            y = colY + H.col;
          }
          y += G.section;
        }
      const height = catOpen && types.length ? y - G.section : H.cat;
      // faint column background, behind the boxes
      nodes.splice(first, 0, {
        id: `colbg:${c.id}`, type: 'column', position: { x: x0 - G.pad, y: -G.pad },
        data: { strip: '#1a1c22', name: c.name, width: width + 2 * G.pad, height: height + 2 * G.pad },
        width: width + 2 * G.pad, height: height + 2 * G.pad,
        selectable: false, focusable: false, draggable: false, zIndex: -1, style: { pointerEvents: 'none' },
      });
      cols.push({ id: c.id, name: c.name, x: x0, width, height, open: catOpen });
      x0 += width + G.column;
    }
    // open on Floor and Walls side by side (the first two columns), from the top
    const two = cols.slice(0, 2);
    const right = two.length ? two[two.length - 1].x + two[two.length - 1].width : NODE_W;
    const firstRect = topOf(-G.pad, right + 2 * G.pad);
    // keep the old object of every box whose content did not change (React Flow then skips it)
    const next = new Map<string, { sig: string; node: CardNode | ColumnNode }>();
    const kept = nodes.map((n) => {
      const sig = JSON.stringify(n, (k, v) => (k === '_owner' || k === '_store' || k === 'ref' ? undefined : v));
      const old = prevNodes.current.get(n.id);
      const node = old && old.sig === sig ? old.node : n;
      next.set(n.id, { sig, node });
      return node;
    });
    prevNodes.current = next;
    return { nodes: kept, edges, cols, firstRect };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dc, openCats, closedTypes, closedBrands, busy, libraryOf, localPreviews, mode]);
  useEffect(() => {
    if (!goCat) return;
    const col = cols.find((x) => x.id === goCat);
    setGoCat(null);
    if (col) setFocus({ key: Date.now(), rect: topOf(col.x - G.pad, Math.max(col.width + 2 * G.pad, 1400)) });
  }, [cols, goCat]);

  const onNode = (id: string) => {
    const i = id.indexOf(':');
    const kind = id.slice(0, i), rest = id.slice(i + 1);
    const [t, v] = rest.split('/');
    if (kind === 'cat') setSel({ kind: 'category', cat: rest });
    else if (kind === 'brand') setSel({ kind: 'brand', cat: t, brand: rest.slice(t.length + 1) });
    else if (kind === 'type') setSel({ kind: 'type', t });
    else if (kind === 'var') setSel({ kind: 'variant', t, v });
    else if (kind === 'fin') setSel({ kind: 'finish', t, v });
    else if (kind === 'col') setSel({ kind: 'colours', t, v });
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveDataset(d);
      setDirty(false);
      notify(savedMessage(r.storage), true);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const addCategory = () => {
    const id = unique('new-category', new Set(d.categories.map((c) => c.id)));
    mutate((x) => x.categories.push({ id, name: 'New category', icon: 'all', types: [], archived: [] }));
    setSel({ kind: 'category', cat: id });
  };
  const sid = selId(sel);
  const shown = useMemo(() => nodes.map((n) => (n.id === sid ? { ...n, selected: true } : n)), [nodes, sid]);
  const formProps = { d, mutate, notify, libraryOf, busy, onPreview: tryPreview, onApprove: approve };
  const modeSwitch = (
    <div className="ds-mode" role="group" aria-label="Dataset view" data-testid="dataset-mode">
      <button type="button" className={mode === 'list' ? 'on' : ''} aria-pressed={mode === 'list'} onClick={() => setMode('list')} data-testid="mode-list">List</button>
      <button type="button" className={mode === 'canvas' ? 'on' : ''} aria-pressed={mode === 'canvas'} onClick={() => setMode('canvas')} data-testid="mode-canvas">Canvas</button>
    </div>
  );
  const tools = (
    <Menu testId="tools" label="Tools" align="left">
      {(close) => {
        const item = (testId: string, text: string, run: () => void, disabled = false) => (
          <button className="abtn" role="menuitem" disabled={disabled} onClick={() => { close(); run(); }} data-testid={testId}>{text}</button>
        );
        return (<>
          {item('add-category', 'Add category', addCategory)}
          {/* DISABLED: Admin clean-up (Generate missing…, AI prompt: not used in the showroom flow) */}
          {/* {item('generate-all', 'Generate missing…', () => setDialog(true), !!bulk)} */}
          {/* {item('studio-prompt-open', 'AI prompt', () => setSel({ kind: 'studio' }))} */}
          {/* DISABLED: Interior Design Style */}
          {/* {item('looks-open', 'Ready looks', () => setSel({ kind: 'looks' }))} */}
          {item('areas-open', 'Room categories', () => setSel({ kind: 'areas' }))}
          {item('review-open', 'Review images', () => setReview(true))}
        </>);
      }}
    </Menu>
  );
  const saveBtn = <button className={`abtn${dirty ? ' primary' : ''}`} onClick={save} disabled={!dirty || saving} data-testid="save-dataset">{saving ? 'Saving…' : 'Save'}</button>;
  const bulkBox = bulk && (
    <div className="bulk" role="status" data-testid="bulk-progress">
      <div className="bulk-text">
        <strong>{bulk.phase === 'saving' ? 'Saving in one commit' : 'Generating previews'} · {bulk.label}</strong>
        <span>{bulk.done} of {bulk.total}{bulk.failed ? ` · ${bulk.failed} failed` : ''}</span>
      </div>
      <div className="bulk-bar"><span style={{ width: `${(100 * bulk.done) / Math.max(1, bulk.total)}%` }} /></div>
      <button className="abtn small" onClick={() => { stopBulk.current = true; setBulk((x) => x && { ...x, label: `${x.label} · stopping` }); }} disabled={bulk.phase === 'saving' || stopBulk.current} data-testid="bulk-stop">Stop</button>
    </div>
  );

  return (
    <div className={`view${mode === 'list' ? ' ds-list' : ''}`}>
      {mode === 'list' && (
        <div className="ds-list-main">
          <div className="ds-bar">
            {modeSwitch}
            {tools}
            {/* DISABLED: Admin clean-up (No image AI key warning) */}
            {/* {!ai && <span className="bar-warn" data-testid="no-ai-key" title="AI_IMAGE_KEY is not set on the server, so Generate preview and Generate missing make drawn placeholders instead of AI images. Visitor AI previews are separate.">No image AI key</span>} */}
            <span className="grow" />
            {saveBtn}
          </div>
          {bulkBox}
          <ProductTable d={d} setD={setD} setDirty={setDirty} libraryOf={libraryOf} busy={busy} notify={notify}
            onUpload={(t, v) => tryPreview({ kind: 'variant', t, v }, 'upload')} onOpen={(t, v) => setSel({ kind: 'variant', t, v })} />
        </div>
      )}
      {mode === 'canvas' && <Canvas nodes={shown} edges={edges} first={[]} firstRect={firstRect} focus={focus} panOnScroll testId="dataset-canvas" onNodeClick={onNode} onPaneClick={() => setSel(null)}>
        <div className="canvas-bar">
          {modeSwitch}
          <Menu testId="tools" label="Tools" align="left">
            {(close) => {
              const item = (testId: string, text: string, run: () => void, disabled = false) => (
                <button className="abtn" role="menuitem" disabled={disabled} onClick={() => { close(); run(); }} data-testid={testId}>{text}</button>
              );
              return (<>
                {item('add-category', 'Add category', addCategory)}
                {/* DISABLED: Admin clean-up (Generate missing…, AI prompt: not used in the showroom flow) */}
                {/* {item('generate-all', 'Generate missing…', () => setDialog(true), !!bulk)} */}
                {/* {item('studio-prompt-open', 'AI prompt', () => setSel({ kind: 'studio' }))} */}
                {/* DISABLED: Interior Design Style */}
                {/* {item('looks-open', 'Ready looks', () => setSel({ kind: 'looks' }))} */}
                {item('areas-open', 'Room categories', () => setSel({ kind: 'areas' }))}
                {item('review-open', 'Review images', () => setReview(true))}
              </>);
            }}
          </Menu>
          {/* `ai` is the server's AI_IMAGE_KEY check (session/login): without it Generate makes drawn placeholders */}
          {/* DISABLED: Admin clean-up (No image AI key warning) */}
          {/* {!ai && <span className="bar-warn" data-testid="no-ai-key" title="AI_IMAGE_KEY is not set on the server, so Generate preview and Generate missing make drawn placeholders instead of AI images. Visitor AI previews are separate.">No image AI key: placeholders only</span>} */}
          <span className="grow" />
          <button className={`abtn${dirty ? ' primary' : ''}`} onClick={save} disabled={!dirty || saving} data-testid="save-dataset">{saving ? 'Saving…' : 'Save'}</button>
        </div>
        <ColumnChips cols={cols} onPick={(col) => openColumn(col.id)} />
        <ColumnHeaders cols={cols} />
        {bulk && (
          <div className="bulk" role="status" data-testid="bulk-progress">
            <div className="bulk-text">
              <strong>{bulk.phase === 'saving' ? 'Saving in one commit' : 'Generating previews'} · {bulk.label}</strong>
              <span>{bulk.done} of {bulk.total}{bulk.failed ? ` · ${bulk.failed} failed` : ''}</span>
            </div>
            <div className="bulk-bar"><span style={{ width: `${(100 * bulk.done) / Math.max(1, bulk.total)}%` }} /></div>
            <button className="abtn small" onClick={() => { stopBulk.current = true; setBulk((x) => x && { ...x, label: `${x.label} · stopping` }); }} disabled={bulk.phase === 'saving' || stopBulk.current} data-testid="bulk-stop">Stop</button>
          </div>
        )}
      </Canvas>}
      {review && <ReviewMode d={d} setD={setD} setDirty={setDirty} storage={storage} notify={notify} onClose={() => setReview(false)} />}
      {dialog && <BulkDialog d={d} ai={ai} onClose={() => setDialog(false)} onStart={runBulk} />}
      {sel && (
        <aside className="drawer" data-testid="drawer" key={selId(sel)}>
          <button className="drawer-close" onClick={() => setSel(null)} aria-label="Close">×</button>
          {sel.kind === 'category' && <CategoryForm {...formProps} catId={sel.cat} onDeleted={() => setSel(null)} onOpenType={(id) => setSel({ kind: 'type', t: id })} />}
          {sel.kind === 'brand' && <BrandForm key={`${sel.cat}/${sel.brand}`} {...formProps} catId={sel.cat} brand={sel.brand} onRenamed={(brand) => setSel({ kind: 'brand', cat: sel.cat, brand })} onOpenType={(id) => setSel({ kind: 'type', t: id })} />}
          {sel.kind === 'type' && <TypeForm {...formProps} typeId={sel.t} onGone={() => setSel(null)} onOpenVariant={(v) => { const t = findType(d, sel.t)?.t; if (t && closedTypes.has(t.id)) toggleType(t, true); setSel({ kind: 'variant', t: sel.t, v }); }} />}
          {sel.kind === 'variant' && <VariantForm {...formProps} typeId={sel.t} variantId={sel.v} onGone={() => setSel({ kind: 'type', t: sel.t })}  />}
          {sel.kind === 'studio' && <StudioForm d={d} mutate={mutate} />}
          {/* DISABLED: Interior Design Style */}
          {/* {sel.kind === 'looks' && <LooksForm d={d} mutate={mutate} />} */}
          {sel.kind === 'areas' && <AreasForm d={d} mutate={mutate} />}
          {(sel.kind === 'colours' || sel.kind === 'finish') && <MaterialForm {...formProps} at={sel.kind} typeId={sel.t} variantId={sel.v} />}
        </aside>
      )}
    </div>
  );
}

export interface FormProps {
  d: Dataset;
  mutate: Mutate;
  notify(m: string, ok?: boolean): void;
  libraryOf: Map<string, string>;
  busy: Set<string>;
  onPreview(tg: Target, how: 'generate' | 'upload'): void;
  onApprove(tg: Target, on: boolean): void;
}

/** Pick ONE category or type, see the count and cost, confirm. */
function BulkDialog({ d, ai, onClose, onStart }: { d: Dataset; ai: boolean; onClose(): void; onStart(scope: Scope, list: Target[], label: string): void }) {
  const [value, setValue] = useState(`category:${d.categories[0]?.id ?? ''}`);
  const [kind, id] = value.split(':') as ['category' | 'type', string];
  const scope: Scope = { kind, id };
  const list = targetsIn(d, scope);
  const label = kind === 'category' ? d.categories.find((c) => c.id === id)?.name ?? id : findType(d, id)?.t.name ?? id;
  let approved = 0;
  for (const c of d.categories)
    for (const t of activeTypes(c)) {
      if (kind === 'category' ? c.id !== id : t.id !== id) continue;
      if (t.previewApproved) approved++;
      for (const v of t.variants) { if (v.previewApproved) approved++; for (const k of v.palette) if (k.previewApproved) approved++; }
    }
  const counts = { type: list.filter((x) => x.kind === 'type').length, variant: list.filter((x) => x.kind === 'variant').length, colour: list.filter((x) => x.kind === 'colour').length };
  const mins = Math.ceil((list.length * SECONDS_PER_IMAGE) / 60);
  const cost = `$${(list.length * COST_PER_IMAGE).toFixed(2)}`;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Generate missing previews" onClick={(e) => e.stopPropagation()} data-testid="bulk-dialog">
        <p className="badge">AI PREVIEWS</p>
        <h2>Generate missing previews</h2>
        <label>For
          <select value={value} onChange={(e) => setValue(e.target.value)} data-testid="bulk-scope">
            {d.categories.map((c) => (
              <optgroup key={c.id} label={c.name}>
                <option value={`category:${c.id}`}>All of {c.name}</option>
                {activeTypes(c).map((t) => <option key={t.id} value={`type:${t.id}`}>{c.name} › {t.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <dl className="bulk-sum">
          <div><dt>Images to make</dt><dd data-testid="bulk-count">{list.length}</dd></div>
          <div><dt>Estimated cost</dt><dd data-testid="bulk-cost">{cost}</dd></div>
          <div><dt>Time</dt><dd>about {mins} min</dd></div>
        </dl>
        <p className="hint">{counts.type} type, {counts.variant} variant and {counts.colour} colour previews that are empty or placeholders. {approved} approved {approved === 1 ? 'preview is' : 'previews are'} never touched. All images of this run are saved together in one commit at the end, also if you stop early.</p>
        {!ai && <p className="hint warn" data-testid="bulk-no-key">AI_IMAGE_KEY is not set on the server, so nothing can be generated yet. Every box shows a drawn placeholder meanwhile.</p>}
        <div className="row end">
          <button className="abtn" onClick={onClose}>Cancel</button>
          <button className="abtn primary" disabled={!ai || !list.length} onClick={() => onStart(scope, list, label)} data-testid="bulk-start">
            {list.length ? `Generate ${list.length} for ${cost}` : 'Nothing to generate'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Preview image with Generate / Upload / Approve, used in the side panel. */
export function PreviewEdit({ src, item, tg, busy, onPreview, onApprove }: { src: string; item: PreviewItem; tg: Target; busy: Set<string>; onPreview: FormProps['onPreview']; onApprove: FormProps['onApprove'] }) {
  const b = busy.has(targetKey(tg));
  const tag = statusTag(item);
  const real = !!item.preview && !item.previewPlaceholder;
  return (
    <div className="preview-edit">
      <div className="preview-box">
        <img src={src} alt="" />
        <span className={`thumb-tag${tag === 'Approved' ? ' ok' : ''}`} data-testid="preview-status">{tag}</span>
      </div>
      <div className="row">
        <button className="abtn small" disabled={b} onClick={() => onPreview(tg, 'generate')} data-testid="drawer-generate">{b ? 'Working' : 'Generate preview'}</button>
        <button className="abtn small" disabled={b} onClick={() => onPreview(tg, 'upload')} data-testid="drawer-upload">Replace image</button>
        {real && (
          <button className={`abtn small${item.previewApproved ? '' : ' primary'}`} onClick={() => onApprove(tg, !item.previewApproved)} data-testid="drawer-approve">
            {item.previewApproved ? 'Unapprove' : 'Approve'}
          </button>
        )}
      </div>
      <p className="hint">Square, 512 px. Saved in studio/catalogue/{`previews/${targetKey(tg)}.webp`}. Approved previews are never replaced by Generate missing.</p>
    </div>
  );
}

/** Showroom catalogue: the 8 categories whose products carry material, size, finish, brand, code and price. */
export const SHOWROOM_CATS = ['veneer', 'laminate', 'wall', 'floor', 'door', 'lighting', 'bed', 'sofas', 'chairs', 'bathroom'];
/** The showroom product fields (agreed with the catalogue data): every one shown to visitors. */
export const SHOWROOM_FIELDS: Field[] = [
  { id: 'material', label: 'Material', kind: 'text', show: true },
  { id: 'size', label: 'Size', kind: 'text', show: true },
  { id: 'finish', label: 'Finish', kind: 'text', show: true },
  { id: 'brand', label: 'Brand', kind: 'text', show: true },
  { id: 'code', label: 'Code', kind: 'text', show: true },
  { id: 'price', label: 'Price', kind: 'price', show: true },
];
/** The type's fields with any missing showroom field added (existing ones are kept as they are). */
export const withShowroomFields = (fields: Field[]) => [...fields, ...SHOWROOM_FIELDS.filter((f) => !fields.some((x) => x.id === f.id)).map((f) => ({ ...f }))];

export function newVariant(t: DataType, name: string): Variant {
  const base = t.variants[0];
  return {
    id: unique(slug(name), new Set([...t.variants, ...(t.archivedVariants ?? [])].map((v) => v.id))), name, spec: '', preview: '',
    options: base ? Object.fromEntries(Object.entries(base.options).map(([g, l]) => [g, (l ?? []).map((o) => ({ id: o.id, name: o.name, hex: o.hex, preview: '' }))])) : {}, fields: {},
    palette: base ? base.palette.map((c) => ({ id: c.id, name: c.name, hex: c.hex, preview: '' })) : [],
    libraries: base?.libraries ? [...base.libraries] : ['paint'],
  };
}

function newType(d: Dataset, name = 'New type', catId = ''): DataType {
  const id = unique(slug(name), new Set(everyType(d).map((t) => t.id)));
  const paint = d.palettes.find((p) => p.id === 'paint')?.colours.slice(0, 8) ?? [];
  return {
    id, name, preview: '', optionGroup: 'finish',
    // showroom categories: the product fields (material, size, finish, brand, code, price), shown to visitors
    fields: SHOWROOM_CATS.includes(catId) ? SHOWROOM_FIELDS.map((f) => ({ ...f })) : [{ id: 'brand', label: 'Brand', kind: 'text', show: false }, { id: 'price', label: 'Price', kind: 'price', show: false }, { id: 'notes', label: 'Notes', kind: 'text', show: false }],
    roomPrompt: `a {variant} ${name.toLowerCase()}, {finish} finish, {colour}, photorealistic, same camera angle, same lighting`,
    variants: [{ id: 'standard', name: 'Standard', spec: '', preview: '', options: { finish: [{ id: 'matt', name: 'Matt', hex: '#B9B4AC', preview: '' }] }, fields: {}, palette: paint.map((c) => ({ ...c, preview: '' })), libraries: ['paint'] }],
  };
}

/** One brand of a category: rename it (for all its types at once), or open one of its types. */
function BrandForm({ d, mutate, catId, brand, onRenamed, onOpenType }: FormProps & { catId: string; brand: string; onRenamed(brand: string): void; onOpenType(id: string): void }) {
  const [name, setName] = useState(brand === 'Other' ? '' : brand);
  const c = d.categories.find((x) => x.id === catId);
  if (!c) return null;
  const mine = (t: DataType) => (t.brand?.trim() || 'Other') === brand;
  const rename = () => {
    const next = name.trim();
    if (!next || next === brand) return;
    mutate((x) => { const y = x.categories.find((z) => z.id === catId)!; for (const t of [...activeTypes(y), ...(y.archived ?? [])]) if (mine(t)) t.brand = next; });
    onRenamed(next);
  };
  return (
    <>
      <p className="badge">BRAND</p>
      <h2>{brand}</h2>
      <label>Brand name<input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter') rename(); }} data-testid="brand-name" /></label>
      <p className="hint">Renames it on every type of this brand in {c.name}. To move one type to another brand, change the Brand box on that type.</p>
      <fieldset>
        <legend>Types</legend>
        {activeTypes(c).filter(mine).map((t) => (
          <button key={t.id} className="list-link" onClick={() => onOpenType(t.id)}>{t.name}<span className="hint">{plural(t.variants.length, 'variant')}</span></button>
        ))}
      </fieldset>
    </>
  );
}

function CategoryForm({ d, mutate, notify, catId, onDeleted, onOpenType }: FormProps & { catId: string; onDeleted(): void; onOpenType(id: string): void }) {
  const c = d.categories.find((x) => x.id === catId);
  if (!c) return null;
  const edit = (fn: (c: DataCategory) => void) => mutate((x) => fn(x.categories.find((y) => y.id === catId)!));
  const types = activeTypes(c);
  const limit = maxTypes(c.id);
  const full = types.length >= limit;
  return (
    <>
      <p className="badge">CATEGORY</p>
      <h2>{c.name}</h2>
      <label>Name<input value={c.name} onChange={(e) => edit((y) => { y.name = e.target.value; })} data-testid="field-name" /></label>
      <label>Icon
        <select value={c.icon} onChange={(e) => edit((y) => { y.icon = e.target.value; })}>
          {Object.keys(CATEGORY_ICONS).map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Types · {types.length} of {limit}</legend>
        {types.map((t) => (
          <button key={t.id} className="list-link" onClick={() => onOpenType(t.id)}>{t.name}<span className="hint">{plural(t.variants.length, 'variant')}</span></button>
        ))}
        <button
          className="abtn small"
          disabled={full}
          onClick={() => { const t = newType(d, 'New type', c.id); edit((y) => (y.types ??= []).push(t)); onOpenType(t.id); }}
          data-testid="add-type"
        >
          Add type
        </button>
        {full && <p className="hint" data-testid="add-type-hint">This category has {limit} types, the most allowed. Archive one to add another.</p>}
      </fieldset>
      {!!c.archived?.length && (
        <fieldset data-testid="archived">
          <legend>Archived · {c.archived.length}</legend>
          <p className="hint">Hidden from visitors and the canvas, kept in dataset.json.</p>
          {c.archived.map((t) => (
            <div className="list-row" key={t.id}>
              <span className="grow">{t.name}</span>
              <button
                className="abtn small"
                disabled={full}
                title={full ? `Archive a type first: ${limit} is the limit` : ''}
                onClick={() => edit((y) => { const i = y.archived!.findIndex((z) => z.id === t.id); (y.types ??= []).push(...y.archived!.splice(i, 1)); })}
              >
                Restore
              </button>
            </div>
          ))}
        </fieldset>
      )}
      <div className="row">
        <button
          className="abtn danger"
          onClick={() => {
            const used = types.flatMap((t) => usedBy(d, t.id));
            if (used.length) return notify(`Can't delete: room objects use its types (${used.slice(0, 3).join(', ')}).`);
            if (!confirm(`Delete ${c.name}, its ${types.length} types and ${c.archived?.length ?? 0} archived types?`)) return;
            mutate((x) => { x.categories = x.categories.filter((y) => y.id !== catId); });
            onDeleted();
          }}
        >
          Delete category
        </button>
      </div>
    </>
  );
}

/** 16:10 box thumbnail; real images show the part that matters for the category (full image in the side panel). */
function Thumb({ src, crop, category }: { src: string; crop: boolean; category: string }) {
  return (
    <span className="thumb-crop">
      <SmallImg src={src} size={0} alt="" style={crop ? cropImgStyle(category, 16 / 10) : undefined} />
    </span>
  );
}

/** The value; a change right after another one (typing) waits until changes pause for `ms`. A single change shows at once. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    if (Object.is(v, value)) return;
    const now = performance.now();
    const quiet = now - last.current > ms;
    last.current = now;
    if (quiet) { setV(value); return; }
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, ms]);
  return v;
}
