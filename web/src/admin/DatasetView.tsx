// Dataset view: Category -> Type -> Variant -> Finish -> Colours, one box per level, laid out left to right.
// Category and Type boxes collapse/expand. Click a box to edit it in the side panel.
// At most 4 types per category; extra types live in category.archived and can be restored.
import type { Edge } from '@xyflow/react';
import { useMemo, useRef, useState } from 'react';
import { CATEGORY_ICONS, LineIcon } from '../components/CategoryBar';
import { typePreview, variantPreview } from '../data';
import { cropImgStyle } from '../crop';
import type { Colour, DataCategory, DataType, Dataset, Variant } from '../types';
import { api, savedMessage, type Storage } from './api';
import { Canvas, type Rect } from './Canvas';
import { NODE_W, type CardNode, type ColumnNode } from './Card';
import { ColumnChips, ColumnHeaders, type Col } from './Columns';
import { aiImage, generatePreview, pickImage, previewPath, targetKey, uploadPreview, type Target } from './previews';

export const MAX_TYPES = 4;
const STRIP = { category: '#E84933', type: '#4C8DF6', variant: '#A06CF0', finish: '#F2A541', colours: '#86BA3A' };
const H = { cat: 176, type: 282, var: 318, col: 88 } as const;
/** The top of an area this wide, shaped like the canvas, with room above it for the chips and pinned names. */
const topOf = (x: number, width: number): Rect => {
  const el = document.querySelector('.canvas');
  const ratio = el ? el.clientHeight / el.clientWidth : 0.6;
  return { x, y: -width * 0.1, width, height: width * ratio };
};
/** moodboard layout: one column per category, each flowing top to bottom */
const G = { column: 168, pad: 24, indent: 64, catToType: 56, typeToVar: 56, varToCol: 36, varX: 24, section: 72 } as const;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
const unique = (base: string, taken: Set<string>) => {
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
};
const activeTypes = (c: DataCategory) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
const everyType = (d: Dataset) => d.categories.flatMap((c) => [...activeTypes(c), ...(c.archived ?? [])]);
const usedBy = (d: Dataset, typeId: string) =>
  Object.entries(d.objectMap).flatMap(([room, objs]) => Object.entries(objs).filter(([, t]) => t === typeId).map(([o]) => `${o} in ${room}`));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Sel =
  | { kind: 'category'; cat: string }
  | { kind: 'type'; t: string }
  | { kind: 'variant'; t: string; v: string }
  | { kind: 'finish'; t: string; v: string }
  | { kind: 'colours'; t: string; v: string }
  | null;

const selId = (s: Sel) =>
  !s ? '' : s.kind === 'category' ? `cat:${s.cat}` : s.kind === 'type' ? `type:${s.t}` : `${s.kind === 'variant' ? 'var' : s.kind === 'finish' ? 'fin' : 'col'}:${s.t}/${s.v}`;

interface ViewProps {
  d: Dataset;
  setD(fn: (d: Dataset) => Dataset): void;
  dirty: boolean;
  setDirty(v: boolean): void;
  storage: Storage;
  ai: boolean;
  notify(m: string, ok?: boolean): void;
}

type Mutate = (fn: (x: Dataset) => void) => void;

function findType(x: Dataset, id: string): { t: DataType; c: DataCategory; list: DataType[] } | null {
  for (const c of x.categories)
    for (const list of [c.types ?? [], ...(c.groups ?? []).map((g) => g.types), c.archived ?? []]) {
      const t = list.find((y) => y.id === id);
      if (t) return { t, c, list };
    }
  return null;
}
const findVariant = (x: Dataset, t: string, v: string) => findType(x, t)?.t.variants.find((y) => y.id === v);

type PreviewItem = { preview?: string; previewPlaceholder?: boolean; previewApproved?: boolean };
type Status = 'approved' | 'placeholder' | 'ai';

function itemOf(x: Dataset, tg: Target): PreviewItem | undefined {
  const t = findType(x, tg.t)?.t;
  if (!t) return undefined;
  return tg.kind === 'type' ? t : tg.kind === 'variant' ? t.variants.find((v) => v.id === tg.v) : t.variants.find((v) => v.id === tg.v)?.palette.find((c) => c.id === tg.c);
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

export function DatasetView({ d, setD, dirty, setDirty, storage, ai, notify }: ViewProps) {
  const [saving, setSaving] = useState(false);
  const [sel, setSel] = useState<Sel>(null);
  const [closedCats, setClosedCats] = useState<Set<string>>(new Set());
  /** types are expanded by default; this holds the collapsed ones */
  const [closedTypes, setClosedTypes] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<{ key: number; ids?: string[]; rect?: Rect }>();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: number; label: string; phase: 'making' | 'saving' } | null>(null);
  const [dialog, setDialog] = useState(false);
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
      notify(stopBulk.current ? 'Stopped before any image was made. Nothing saved.' : `No images were made (${failed} failed). Nothing saved.`);
      return;
    }
    setBulk((b) => b && { ...b, phase: 'saving' });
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
    }
  };

  const toggleCat = (id: string) => {
    const open = closedCats.has(id);
    setClosedCats((s) => { const n = new Set(s); if (open) n.delete(id); else n.add(id); return n; });
    const c = d.categories.find((x) => x.id === id);
    // jump to the top of that column (its new width is known after the next layout)
    const col = cols.find((x) => x.id === id);
    if (c && col) setFocus({ key: Date.now(), rect: topOf(col.x - G.pad, 1400) });
  };
  const toggleType = (t: DataType, force?: boolean) => {
    const open = force ?? closedTypes.has(t.id);
    setClosedTypes((s) => { const n = new Set(s); if (open) n.delete(t.id); else n.add(t.id); return n; });
    if (open && !force) setFocus({ key: Date.now(), ids: [`type:${t.id}`, ...t.variants.flatMap((v) => [`var:${t.id}/${v.id}`, `col:${t.id}/${v.id}`])] });
    if (!open) setFocus({ key: Date.now(), ids: [`type:${t.id}`] });
  };

  const actions = (tg: Target) => {
    const k = targetKey(tg);
    const b = busy.has(k);
    return (
      <div className="node-actions nodrag nopan">
        <button className="abtn small" disabled={b} onClick={(e) => { e.stopPropagation(); tryPreview(tg, 'generate'); }} data-testid={`gen-${k}`}>{b ? 'Working' : 'Generate preview'}</button>
        <button className="abtn small" disabled={b} onClick={(e) => { e.stopPropagation(); tryPreview(tg, 'upload'); }} data-testid={`up-${k}`}>Upload</button>
      </div>
    );
  };

  const { nodes, edges, cols, firstRect } = useMemo(() => {
    const nodes: (CardNode | ColumnNode)[] = [];
    const edges: Edge[] = [];
    const cols: Col[] = [];
    let x0 = 0;
    for (const c of d.categories) {
      const types = activeTypes(c);
      const catOpen = !closedCats.has(c.id);
      const first = nodes.length;
      // the category box is the column title; types hang off a line on its left (gutter), so edges never cross boxes
      nodes.push({
        id: `cat:${c.id}`, type: 'card', position: { x: x0, y: 0 },
        data: {
          kind: 'cat', strip: STRIP.category, badge: 'CATEGORY', title: c.name, inputs: false, height: H.cat,
          subtitle: `${types.length} of ${MAX_TYPES} types${c.archived?.length ? ` · ${c.archived.length} archived` : ''}`,
          thumb: <div className="icon-tile"><LineIcon name={c.icon} size={28} /></div>,
          toggle: { open: catOpen, onClick: () => toggleCat(c.id), label: `${catOpen ? 'Collapse' : 'Expand'} ${c.name}` },
          outputs: catOpen && types.length > 0, outPos: 'bottom', outLeft: G.indent / 2,
        },
      });
      let width = NODE_W;
      let y = H.cat + G.catToType;
      if (catOpen)
        for (const t of types) {
          const tid = `type:${t.id}`;
          const tOpen = !closedTypes.has(t.id);
          const tp = typePreview(t, libraryOf, 256);
          nodes.push({
            id: tid, type: 'card', position: { x: x0 + G.indent, y },
            data: {
              kind: 'type', strip: STRIP.type, badge: 'TYPE', title: t.name, height: H.type,
              subtitle: plural(t.variants.length, 'variant'),
              thumb: <Thumb src={localPreviews[t.id] ?? tp.src} crop={!tp.placeholder || !!localPreviews[t.id]} category={c.id} />, tag: localPreviews[t.id] ? 'New · unsaved' : statusTag(t),
              body: actions({ kind: 'type', t: t.id }),
              toggle: t.variants.length ? { open: tOpen, onClick: () => toggleType(t), label: `${tOpen ? 'Collapse' : 'Expand'} ${t.name}` } : undefined,
              outputs: tOpen && t.variants.length > 0, outPos: 'bottom',
            },
          });
          edges.push({ id: `${c.id}->${t.id}`, source: `cat:${c.id}`, target: tid, type: 'smoothstep' });
          width = Math.max(width, G.indent + NODE_W);
          y += H.type;
          if (tOpen && t.variants.length) {
            y += G.typeToVar;
            t.variants.forEach((v, i) => {
              const key = `${t.id}/${v.id}`;
              const vx = x0 + G.indent + i * (NODE_W + G.varX);
              const vp = variantPreview(t, v, libraryOf, undefined, 256);
              nodes.push({
                id: `var:${key}`, type: 'card', position: { x: vx, y },
                data: {
                  kind: 'variant', strip: STRIP.variant, badge: 'VARIANT', title: v.name, subtitle: v.spec || 'No spec line yet', height: H.var,
                  inPos: 'top', outPos: 'bottom',
                  thumb: <Thumb src={localPreviews[key] ?? vp.src} crop={!vp.placeholder || !!localPreviews[key]} category={c.id} />, tag: localPreviews[key] ? 'New · unsaved' : !vp.placeholder && statusTag(v) === 'Placeholder' ? 'Colour image' : statusTag(v),
                  body: (
                    <>
                      <div className="finish-chips" data-testid="variant-finishes">
                        {v.finishes.length ? v.finishes.slice(0, 3).map((f) => <span key={f}>{d.finishes.find((x) => x.id === f)?.name ?? f}</span>) : <em>No finishes</em>}
                        {v.finishes.length > 3 && <span className="more" title={v.finishes.slice(3).map((f) => d.finishes.find((x) => x.id === f)?.name ?? f).join(', ')}>+{v.finishes.length - 3}</span>}
                      </div>
                      {actions({ kind: 'variant', t: t.id, v: v.id })}
                    </>
                  ),
                },
              });
              edges.push({ id: `${t.id}->${v.id}`, source: tid, target: `var:${key}`, type: 'smoothstep' });
              nodes.push({
                id: `col:${key}`, type: 'card', position: { x: vx, y: y + H.var + G.varToCol },
                data: {
                  kind: 'colours', strip: STRIP.colours, badge: 'COLOURS', title: '', height: H.col, outputs: false, key, inPos: 'top',
                  body: (
                    <div className="colours-sum">
                      <span className="stack" aria-hidden="true">
                        {v.palette.slice(0, 3).reverse().map((k, j) => <span key={k.id} style={{ background: k.hex, ['--i' as string]: 2 - j }} />)}
                      </span>
                      <span className="colours-count" data-testid="colours-count">Colours · {v.palette.length}</span>
                    </div>
                  ),
                },
              });
              edges.push({ id: `${key}->col`, source: `var:${key}`, target: `col:${key}` });
            });
            width = Math.max(width, G.indent + t.variants.length * (NODE_W + G.varX) - G.varX);
            y += H.var + G.varToCol + H.col;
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
    return { nodes, edges, cols, firstRect };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, closedCats, closedTypes, busy, libraryOf, localPreviews]);

  const onNode = (id: string) => {
    const i = id.indexOf(':');
    const kind = id.slice(0, i), rest = id.slice(i + 1);
    const [t, v] = rest.split('/');
    if (kind === 'cat') setSel({ kind: 'category', cat: rest });
    else if (kind === 'type') setSel({ kind: 'type', t });
    else if (kind === 'var') setSel({ kind: 'variant', t, v });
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
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2) + '\n'], { type: 'application/json' }));
    a.download = 'dataset.json';
    a.click();
  };
  const addCategory = () => {
    const id = unique('new-category', new Set(d.categories.map((c) => c.id)));
    mutate((x) => x.categories.push({ id, name: 'New category', icon: 'all', types: [], archived: [] }));
    setSel({ kind: 'category', cat: id });
  };
  const sid = selId(sel);
  const formProps = { d, mutate, notify, libraryOf, busy, onPreview: tryPreview, onApprove: approve };

  return (
    <div className="view">
      <Canvas nodes={nodes.map((n) => (n.id === sid ? { ...n, selected: true } : n))} edges={edges} first={[]} firstRect={firstRect} focus={focus} panOnScroll testId="dataset-canvas" onNodeClick={onNode} onPaneClick={() => setSel(null)}>
        <div className="canvas-bar">
          <button className="abtn" onClick={addCategory} data-testid="add-category">Add category</button>
          {!bulk && (
            <button className="abtn" onClick={() => setDialog(true)} data-testid="generate-all">Generate missing…</button>
          )}
          <span className="status">{!ai && !bulk ? 'No AI key yet: placeholders shown · ' : ''}{dirty ? 'Unsaved changes' : storage === 'readonly' ? 'Read only on the live site' : 'All changes saved'}</span>
          <button className="abtn" onClick={download}>Download JSON</button>
          <button className="abtn primary" onClick={save} disabled={!dirty || saving} data-testid="save-dataset">{saving ? 'Saving' : 'Save'}</button>
        </div>
        <ColumnChips cols={cols} onPick={(col) => setFocus({ key: Date.now(), rect: topOf(col.x - G.pad, Math.max(col.width + 2 * G.pad, 1400)) })} />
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
      </Canvas>
      {dialog && <BulkDialog d={d} ai={ai} onClose={() => setDialog(false)} onStart={runBulk} />}
      {sel && (
        <aside className="drawer" data-testid="drawer">
          <button className="drawer-close" onClick={() => setSel(null)} aria-label="Close">×</button>
          {sel.kind === 'category' && <CategoryForm {...formProps} catId={sel.cat} onDeleted={() => setSel(null)} onOpenType={(id) => setSel({ kind: 'type', t: id })} />}
          {sel.kind === 'type' && <TypeForm {...formProps} typeId={sel.t} onGone={() => setSel(null)} onOpenVariant={(v) => { const t = findType(d, sel.t)?.t; if (t && closedTypes.has(t.id)) toggleType(t, true); setSel({ kind: 'variant', t: sel.t, v }); }} />}
          {sel.kind === 'variant' && <VariantForm {...formProps} typeId={sel.t} variantId={sel.v} onGone={() => setSel({ kind: 'type', t: sel.t })} onOpen={(k) => setSel({ kind: k, t: sel.t, v: sel.v })} />}
          {sel.kind === 'finish' && <FinishForm {...formProps} typeId={sel.t} variantId={sel.v} />}
          {sel.kind === 'colours' && <ColoursForm {...formProps} typeId={sel.t} variantId={sel.v} />}
        </aside>
      )}
    </div>
  );
}

interface FormProps {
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
function PreviewEdit({ src, item, tg, busy, onPreview, onApprove }: { src: string; item: PreviewItem; tg: Target; busy: Set<string>; onPreview: FormProps['onPreview']; onApprove: FormProps['onApprove'] }) {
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
        <button className="abtn small" disabled={b} onClick={() => onPreview(tg, 'upload')} data-testid="drawer-upload">Upload image</button>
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

function newVariant(t: DataType, name: string): Variant {
  const base = t.variants[0];
  return {
    id: unique(slug(name), new Set(t.variants.map((v) => v.id))), name, spec: '', preview: '',
    finishes: base ? [...base.finishes] : ['matt'],
    palette: base ? base.palette.map((c) => ({ ...c, preview: '' })) : [],
    libraries: base?.libraries ? [...base.libraries] : ['paint'],
  };
}

function newType(d: Dataset, name = 'New type'): DataType {
  const id = unique(slug(name), new Set(everyType(d).map((t) => t.id)));
  const paint = d.palettes.find((p) => p.id === 'paint')?.colours.slice(0, 8) ?? [];
  return {
    id, name, preview: '',
    prompt: `a {variant} ${name.toLowerCase()}, {finish} finish, {colour}, photorealistic, same camera angle, same lighting`,
    variants: [{ id: 'standard', name: 'Standard', spec: '', preview: '', finishes: ['matt'], palette: paint.map((c) => ({ ...c, preview: '' })), libraries: ['paint'] }],
  };
}

function CategoryForm({ d, mutate, notify, catId, onDeleted, onOpenType }: FormProps & { catId: string; onDeleted(): void; onOpenType(id: string): void }) {
  const c = d.categories.find((x) => x.id === catId);
  if (!c) return null;
  const edit = (fn: (c: DataCategory) => void) => mutate((x) => fn(x.categories.find((y) => y.id === catId)!));
  const types = activeTypes(c);
  const full = types.length >= MAX_TYPES;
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
        <legend>Types · {types.length} of {MAX_TYPES}</legend>
        {types.map((t) => (
          <button key={t.id} className="list-link" onClick={() => onOpenType(t.id)}>{t.name}<span className="hint">{plural(t.variants.length, 'variant')}</span></button>
        ))}
        <button
          className="abtn small"
          disabled={full}
          onClick={() => { const t = newType(d); edit((y) => (y.types ??= []).push(t)); onOpenType(t.id); }}
          data-testid="add-type"
        >
          Add type
        </button>
        {full && <p className="hint" data-testid="add-type-hint">This category has {MAX_TYPES} types, the most allowed. Archive one to add another.</p>}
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
                title={full ? `Archive a type first: ${MAX_TYPES} is the limit` : ''}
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

function TypeForm({ d, mutate, notify, libraryOf, busy, onPreview, onApprove, typeId, onGone, onOpenVariant }: FormProps & { typeId: string; onGone(): void; onOpenVariant(v: string): void }) {
  const found = findType(d, typeId);
  const [variant, setVariant] = useState('');
  if (!found) return null;
  const t = found.t;
  const archived = !!found.c.archived?.includes(t);
  const edit = (fn: (t: DataType) => void) => mutate((x) => fn(findType(x, typeId)!.t));
  const used = usedBy(d, typeId);
  const addVariant = () => {
    const name = variant.trim();
    if (!name) return;
    const v = newVariant(t, name);
    edit((y) => y.variants.push(v));
    setVariant('');
  };
  return (
    <>
      <p className="badge">TYPE{archived ? ' · ARCHIVED' : ''}</p>
      <h2>{t.name}</h2>
      {used.length > 0 && <p className="hint">Used by {used.join(', ')}.</p>}
      <PreviewEdit src={typePreview(t, libraryOf, 512).src} item={t} tg={{ kind: 'type', t: t.id }} busy={busy} onPreview={onPreview} onApprove={onApprove} />
      <label>Name<input value={t.name} onChange={(e) => edit((y) => { y.name = e.target.value; })} data-testid="field-name" /></label>
      <fieldset>
        <legend>Variants · {t.variants.length}</legend>
        {t.variants.map((v) => (
          <button key={v.id} className="list-link" onClick={() => onOpenVariant(v.id)}>{v.name}<span className="hint">{v.spec}</span></button>
        ))}
        <div className="list-row">
          <input value={variant} placeholder="Add a variant" onChange={(e) => setVariant(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addVariant()} data-testid="new-variant" />
          <button className="abtn small" onClick={addVariant} data-testid="add-variant">Add</button>
        </div>
      </fieldset>
      <label>AI prompt for room images<textarea rows={4} value={t.prompt} onChange={(e) => edit((y) => { y.prompt = e.target.value; })} /></label>
      <p className="hint">{'{variant}, {finish} and {colour} are filled in for each image.'}</p>
      {!archived && (
        <div className="row">
          <button
            className="abtn"
            onClick={() => {
              if (used.length) return notify(`Can't archive ${t.name}: ${used.join(', ')} use it.`);
              mutate((x) => { const f = findType(x, typeId)!; f.list.splice(f.list.indexOf(f.t), 1); (f.c.archived ??= []).push(f.t); });
              notify(`${t.name} archived. Restore it from the ${found.c.name} category.`, true);
              onGone();
            }}
            data-testid="archive-type"
          >
            Archive type
          </button>
        </div>
      )}
    </>
  );
}

function VariantForm({ d, mutate, libraryOf, busy, onPreview, onApprove, typeId, variantId, onGone, onOpen }: FormProps & { typeId: string; variantId: string; onGone(): void; onOpen(k: 'finish' | 'colours'): void }) {
  const t = findType(d, typeId)?.t;
  const v = t?.variants.find((x) => x.id === variantId);
  if (!t || !v) return null;
  const edit = (fn: (v: Variant) => void) => mutate((x) => fn(findVariant(x, typeId, variantId)!));
  return (
    <>
      <p className="badge">VARIANT · {t.name.toUpperCase()}</p>
      <h2>{v.name}</h2>
      <PreviewEdit src={variantPreview(t, v, libraryOf, undefined, 512).src} item={v} tg={{ kind: 'variant', t: t.id, v: v.id }} busy={busy} onPreview={onPreview} onApprove={onApprove} />
      <label>Name<input value={v.name} onChange={(e) => edit((y) => { y.name = e.target.value; })} data-testid="field-name" /></label>
      <label>Spec line<input value={v.spec} placeholder="Italian · Statuario look" onChange={(e) => edit((y) => { y.spec = e.target.value; })} data-testid="field-spec" /></label>
      <div className="row">
        <button className="abtn small" onClick={() => onOpen('finish')}>Finishes · {v.finishes.length}</button>
        <button className="abtn small" onClick={() => onOpen('colours')}>Colours · {v.palette.length}</button>
      </div>
      <div className="row">
        <button
          className="abtn danger"
          disabled={t.variants.length < 2}
          title={t.variants.length < 2 ? 'A type needs at least one variant' : ''}
          onClick={() => {
            if (!confirm(`Remove the variant ${v.name}?`)) return;
            mutate((x) => { const y = findType(x, typeId)!.t; y.variants = y.variants.filter((z) => z.id !== variantId); });
            onGone();
          }}
        >
          Remove variant
        </button>
      </div>
    </>
  );
}

function FinishForm({ d, mutate, notify, typeId, variantId }: FormProps & { typeId: string; variantId: string }) {
  const t = findType(d, typeId)?.t;
  const v = t?.variants.find((x) => x.id === variantId);
  if (!t || !v) return null;
  const toggle = (id: string) => mutate((x) => { const y = findVariant(x, typeId, variantId)!; y.finishes = y.finishes.includes(id) ? y.finishes.filter((f) => f !== id) : [...y.finishes, id]; });
  return (
    <>
      <p className="badge">FINISH · {t.name.toUpperCase()}</p>
      <h2>{v.name}</h2>
      <fieldset>
        <legend>Finishes visitors can pick</legend>
        <div className="toggles">
          {d.finishes.map((f) => (
            <button key={f.id} className={`toggle${v.finishes.includes(f.id) ? ' on' : ''}`} onClick={() => toggle(f.id)} aria-pressed={v.finishes.includes(f.id)}>{f.name}</button>
          ))}
        </div>
      </fieldset>
      {t.variants.length > 1 && (
        <button className="abtn small" onClick={() => { mutate((x) => { for (const y of findType(x, typeId)!.t.variants) y.finishes = [...v.finishes]; }); notify(`Same finishes set on all ${t.variants.length} variants.`, true); }}>
          Use these on every {t.name.toLowerCase()} variant
        </button>
      )}
    </>
  );
}

function ColoursForm({ d, mutate, libraryOf, busy, onPreview, typeId, variantId }: FormProps & { typeId: string; variantId: string }) {
  const t = findType(d, typeId)?.t;
  const v = t?.variants.find((x) => x.id === variantId);
  if (!t || !v) return null;
  const allIds = () => {
    const s = new Set<string>();
    for (const p of d.palettes) for (const c of p.colours) s.add(c.id);
    for (const y of everyType(d)) for (const w of y.variants) for (const c of w.palette) s.add(c.id);
    return s;
  };
  /** Colour ids are shared with the library and other variants; editing one here gives it its own id first. */
  const editColour = (i: number, fn: (c: Colour) => void) =>
    mutate((x) => {
      const pal = findVariant(x, typeId, variantId)!.palette;
      const c = pal[i];
      let shared = x.palettes.some((p) => p.colours.some((k) => k.id === c.id));
      for (const y of everyType(x)) for (const w of y.variants) if (w !== findVariant(x, typeId, variantId) && w.palette.some((k) => k.id === c.id)) shared = true;
      if (shared) {
        const taken = new Set<string>();
        for (const p of x.palettes) for (const k of p.colours) taken.add(k.id);
        for (const y of everyType(x)) for (const w of y.variants) for (const k of w.palette) taken.add(k.id);
        c.id = unique(`${c.id}_${variantId}`.replace(/-/g, '_'), taken);
      }
      fn(c);
    });
  const move = (i: number, by: number) => mutate((x) => { const p = findVariant(x, typeId, variantId)!.palette; const j = i + by; if (j < 0 || j >= p.length) return; [p[i], p[j]] = [p[j], p[i]]; });
  const remove = (i: number) => mutate((x) => { findVariant(x, typeId, variantId)!.palette.splice(i, 1); });
  const add = () => mutate((x) => { findVariant(x, typeId, variantId)!.palette.push({ id: unique(`${variantId}_colour`.replace(/-/g, '_'), allIds()), name: 'New colour', hex: '#B8AE9F', preview: '' }); });
  const addFrom = (id: string) => {
    const c = d.palettes.flatMap((p) => p.colours).find((k) => k.id === id);
    if (c) mutate((x) => { findVariant(x, typeId, variantId)!.palette.push({ id: c.id, name: c.name, hex: c.hex, preview: '' }); });
  };
  const have = new Set(v.palette.map((c) => c.id));
  return (
    <>
      <p className="badge">COLOURS · {t.name.toUpperCase()} · {v.name.toUpperCase()}</p>
      <h2 data-testid="colours-title">Colours · {v.palette.length}</h2>
      <p className="hint">The order here is the order visitors see. Each colour can have its own square preview.</p>
      <ol className="colour-list" data-testid="colour-list">
        {v.palette.map((c, i) => {
          const pv = variantPreview(t, v, libraryOf, c, 128);
          const tg: Target = { kind: 'colour', t: t.id, v: v.id, c: c.id };
          const b = busy.has(targetKey(tg));
          return (
            <li key={`${c.id}-${i}`} className="colour-item" data-testid="colour-item">
              <span className="colour-thumb">
                <img src={pv.src} alt="" style={pv.placeholder ? undefined : cropImgStyle(findType(d, typeId)?.c.id, 1)} />
                <span className={`thumb-dot${statusTag(c) === 'Approved' ? ' ok' : statusTag(c) === 'Placeholder' ? '' : ' ai'}`} title={statusTag(c)} />
              </span>
              <div className="colour-fields">
                <div className="list-row">
                  <input type="color" value={c.hex} onChange={(e) => editColour(i, (y) => { y.hex = e.target.value.toUpperCase(); })} aria-label={`${c.name} swatch`} />
                  <input value={c.name} onChange={(e) => editColour(i, (y) => { y.name = e.target.value; })} aria-label="Colour name" />
                </div>
                <div className="list-row small">
                  <input
                    className="hex"
                    defaultValue={c.hex}
                    key={c.hex}
                    onBlur={(e) => { const h = e.target.value.trim().toUpperCase(); if (/^#[0-9A-F]{6}$/.test(h)) editColour(i, (y) => { y.hex = h; }); else e.target.value = c.hex; }}
                    aria-label="Hex"
                  />
                  <button className="link" disabled={b} onClick={() => onPreview(tg, 'generate')}>{b ? 'Working' : 'Generate'}</button>
                  <button className="link" disabled={b} onClick={() => onPreview(tg, 'upload')}>Upload</button>
                </div>
              </div>
              <div className="colour-order">
                <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${c.name} up`}>↑</button>
                <button onClick={() => move(i, 1)} disabled={i === v.palette.length - 1} aria-label={`Move ${c.name} down`}>↓</button>
                <button onClick={() => remove(i)} aria-label={`Remove ${c.name}`} data-testid="remove-colour">×</button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="row">
        <button className="abtn small" onClick={add} data-testid="add-colour">Add colour</button>
        <select className="small-select" value="" onChange={(e) => e.target.value && addFrom(e.target.value)} aria-label="Add from library">
          <option value="">Add from library…</option>
          {d.palettes.map((p) => (
            <optgroup key={p.id} label={p.name}>
              {p.colours.filter((c) => !have.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
    </>
  );
}


/** 16:10 box thumbnail; real images show the part that matters for the category (full image in the side panel). */
function Thumb({ src, crop, category }: { src: string; crop: boolean; category: string }) {
  return (
    <span className="thumb-crop">
      <img src={src} alt="" style={crop ? cropImgStyle(category, 16 / 10) : undefined} />
    </span>
  );
}
