// Dataset view: Category -> Type -> Variant -> Finish -> Colours, one box per level, laid out left to right.
// Category and Type boxes collapse/expand. Click a box to edit it in the side panel.
// At most 4 types per category; extra types live in category.archived and can be restored.
import type { Edge } from '@xyflow/react';
import { useMemo, useRef, useState } from 'react';
import { CATEGORY_ICONS, LineIcon } from '../components/CategoryBar';
import { typePreview, variantPreview } from '../data';
import type { Colour, DataCategory, DataType, Dataset, Variant } from '../types';
import { api, savedMessage, type Storage } from './api';
import { Canvas } from './Canvas';
import { NODE_W, type CardNode } from './Card';
import { packBlocks } from './layout';
import { generatePreview, pickImage, targetKey, uploadPreview, type Target } from './previews';

export const MAX_TYPES = 4;
const STRIP = { category: '#E84933', type: '#4C8DF6', variant: '#A06CF0', finish: '#F2A541', colours: '#86BA3A' };
const H = { cat: 176, type: 282, var: 282, fin: 96, col: 88 } as const;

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

function setPreview(x: Dataset, tg: Target, path: string, placeholder: boolean) {
  const t = findType(x, tg.t)?.t;
  if (!t) return;
  const item: { preview?: string; previewPlaceholder?: boolean } | undefined =
    tg.kind === 'type' ? t : tg.kind === 'variant' ? t.variants.find((v) => v.id === tg.v) : t.variants.find((v) => v.id === tg.v)?.palette.find((c) => c.id === tg.c);
  if (!item) return;
  item.preview = path;
  if (placeholder) item.previewPlaceholder = true;
  else delete item.previewPlaceholder;
}

export function DatasetView({ d, setD, dirty, setDirty, storage, ai, notify }: ViewProps) {
  const [saving, setSaving] = useState(false);
  const [sel, setSel] = useState<Sel>(null);
  const [closedCats, setClosedCats] = useState<Set<string>>(new Set());
  const [openTypes, setOpenTypes] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<{ key: number; ids: string[] }>();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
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
  const runPreview = async (tg: Target, how: 'generate' | 'upload', quiet = false) => {
    const k = targetKey(tg);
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
      mutate((x) => setPreview(x, tg, path, placeholder));
      if (!quiet)
        notify(
          file ? 'Image uploaded. Press Save to keep it in the dataset.'
            : placeholder ? 'No AI key yet, so a new placeholder swatch was made and saved. Press Save to keep it.'
              : 'AI preview saved. Press Save to keep it in the dataset.',
          true,
        );
    } catch (e) {
      notify((e as Error).message);
      throw e;
    } finally {
      setBusyKey(k, false);
    }
  };
  const tryPreview = (tg: Target, how: 'generate' | 'upload') => runPreview(tg, how).catch(() => {});

  const missing = useMemo(() => {
    const out: Target[] = [];
    for (const c of d.categories)
      for (const t of activeTypes(c)) {
        if (!t.preview) out.push({ kind: 'type', t: t.id });
        for (const v of t.variants) {
          if (!v.preview) out.push({ kind: 'variant', t: t.id, v: v.id });
          for (const k of v.palette) if (!k.preview) out.push({ kind: 'colour', t: t.id, v: v.id, c: k.id });
        }
      }
    return out;
  }, [d]);

  const generateAll = async () => {
    if (!ai) return notify('Generate all needs the AI image key (AI_IMAGE_KEY on the server). Until then every box shows a drawn placeholder.');
    const list = missing;
    if (!confirm(`Generate ${list.length} previews with AI? This costs roughly $${Math.ceil(list.length * 0.04)} and takes a while. You can stop at any time.`)) return;
    stopBulk.current = false;
    setBulk({ done: 0, total: list.length });
    let i = 0, failed = 0;
    const worker = async () => {
      while (i < list.length && !stopBulk.current) {
        const tg = list[i++];
        await runPreview(tg, 'generate', true).catch(() => { failed++; });
        setBulk((b) => b && { ...b, done: b.done + 1 });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setBulk(null);
    notify(`${stopBulk.current ? 'Stopped. ' : ''}${failed ? `${failed} failed. ` : ''}Press Save to keep the new previews.`, !failed);
  };

  const toggleCat = (id: string) => {
    const open = closedCats.has(id);
    setClosedCats((s) => { const n = new Set(s); if (open) n.delete(id); else n.add(id); return n; });
    const c = d.categories.find((x) => x.id === id);
    if (open && c) setFocus({ key: Date.now(), ids: [`cat:${id}`, ...activeTypes(c).map((t) => `type:${t.id}`)] });
  };
  const toggleType = (t: DataType, force?: boolean) => {
    const open = force ?? !openTypes.has(t.id);
    setOpenTypes((s) => { const n = new Set(s); if (open) n.add(t.id); else n.delete(t.id); return n; });
    if (open) setFocus({ key: Date.now(), ids: [`type:${t.id}`, ...t.variants.flatMap((v) => [`var:${t.id}/${v.id}`, `fin:${t.id}/${v.id}`, `col:${t.id}/${v.id}`])] });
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

  const { nodes, edges, first } = useMemo(() => {
    const blocks: { nodes: CardNode[]; edges: Edge[] }[] = [];
    for (const c of d.categories) {
      const nodes: CardNode[] = [];
      const edges: Edge[] = [];
      blocks.push({ nodes, edges });
      const types = activeTypes(c);
      const catOpen = !closedCats.has(c.id);
      nodes.push({
        id: `cat:${c.id}`, type: 'card', position: { x: 0, y: 0 },
        data: {
          kind: 'cat', strip: STRIP.category, badge: 'CATEGORY', title: c.name, inputs: false, height: H.cat,
          subtitle: `${types.length} of ${MAX_TYPES} types${c.archived?.length ? ` · ${c.archived.length} archived` : ''}`,
          thumb: <div className="icon-tile"><LineIcon name={c.icon} size={28} /></div>,
          toggle: { open: catOpen, onClick: () => toggleCat(c.id), label: `${catOpen ? 'Collapse' : 'Expand'} ${c.name}` },
          outputs: types.length > 0,
        },
      });
      if (!catOpen) continue;
      for (const t of types) {
        const tid = `type:${t.id}`;
        const tOpen = openTypes.has(t.id);
        const tp = typePreview(t, libraryOf, 256);
        nodes.push({
          id: tid, type: 'card', position: { x: 0, y: 0 },
          data: {
            kind: 'type', strip: STRIP.type, badge: 'TYPE', title: t.name, height: H.type,
            subtitle: plural(t.variants.length, 'variant'),
            thumb: <img src={tp.src} alt="" />, tag: tp.placeholder ? 'Placeholder' : undefined,
            body: actions({ kind: 'type', t: t.id }),
            toggle: t.variants.length ? { open: tOpen, onClick: () => toggleType(t), label: `${tOpen ? 'Collapse' : 'Expand'} ${t.name}` } : undefined,
            outputs: tOpen && t.variants.length > 0,
          },
        });
        edges.push({ id: `${c.id}->${t.id}`, source: `cat:${c.id}`, target: tid });
        if (!tOpen) continue;
        for (const v of t.variants) {
          const key = `${t.id}/${v.id}`;
          const vp = variantPreview(t, v, libraryOf, undefined, 256);
          nodes.push({
            id: `var:${key}`, type: 'card', position: { x: 0, y: 0 },
            data: {
              kind: 'variant', strip: STRIP.variant, badge: 'VARIANT', title: v.name, subtitle: v.spec || 'No spec line yet', height: H.var,
              thumb: <img src={vp.src} alt="" />, tag: vp.placeholder ? 'Placeholder' : undefined,
              body: actions({ kind: 'variant', t: t.id, v: v.id }),
            },
          });
          edges.push({ id: `${t.id}->${v.id}`, source: tid, target: `var:${key}` });
          nodes.push({
            id: `fin:${key}`, type: 'card', position: { x: 0, y: 0 },
            data: {
              kind: 'finish', strip: STRIP.finish, badge: 'FINISH', title: '', height: H.fin,
              body: (
                <div className="finish-chips">
                  {v.finishes.length ? v.finishes.map((f) => <span key={f}>{d.finishes.find((x) => x.id === f)?.name ?? f}</span>) : <em>No finishes</em>}
                </div>
              ),
            },
          });
          edges.push({ id: `${key}->fin`, source: `var:${key}`, target: `fin:${key}` });
          nodes.push({
            id: `col:${key}`, type: 'card', position: { x: 0, y: 0 },
            data: {
              kind: 'colours', strip: STRIP.colours, badge: 'COLOURS', title: '', height: H.col, outputs: false,
              body: (
                <div className="colours-sum">
                  <span className="stack" aria-hidden="true">
                    {v.palette.slice(0, 3).reverse().map((k, i) => <span key={k.id} style={{ background: k.hex, ['--i' as string]: 2 - i }} />)}
                  </span>
                  <span className="colours-count" data-testid="colours-count">Colours · {v.palette.length}</span>
                </div>
              ),
            },
          });
          edges.push({ id: `${key}->col`, source: `fin:${key}`, target: `col:${key}` });
        }
      }
    }
    const h = (n: CardNode) => n.data.height ?? 160;
    return {
      nodes: packBlocks(blocks, (n) => ({ w: NODE_W, h: h(n) }), 1, { node: 24, rank: 72, block: 72 }),
      edges: blocks.flatMap((b) => b.edges),
      first: (blocks[0]?.nodes ?? []).map((n) => ({ id: n.id })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, closedCats, openTypes, busy, libraryOf]);

  const onNode = (id: string) => {
    const i = id.indexOf(':');
    const kind = id.slice(0, i), rest = id.slice(i + 1);
    const [t, v] = rest.split('/');
    if (kind === 'cat') setSel({ kind: 'category', cat: rest });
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
  const formProps = { d, mutate, notify, libraryOf, busy, onPreview: tryPreview };

  return (
    <div className="view">
      <Canvas nodes={nodes.map((n) => (n.id === sid ? { ...n, selected: true } : n))} edges={edges} first={first} focus={focus} testId="dataset-canvas" onNodeClick={onNode} onPaneClick={() => setSel(null)}>
        <div className="canvas-bar">
          <button className="abtn" onClick={addCategory} data-testid="add-category">Add category</button>
          {bulk ? (
            <>
              <span className="status" role="status">Generating {bulk.done} of {bulk.total}</span>
              <button className="abtn" onClick={() => { stopBulk.current = true; }}>Stop</button>
            </>
          ) : (
            <button className="abtn" onClick={generateAll} title={ai ? '' : 'Needs AI_IMAGE_KEY on the server'} data-testid="generate-all">
              Generate all missing <span className="count">{missing.length}</span>
            </button>
          )}
          <span className="status">{!ai && !bulk ? 'No AI key yet: placeholders shown · ' : ''}{dirty ? 'Unsaved changes' : storage === 'readonly' ? 'Read only on the live site' : 'All changes saved'}</span>
          <button className="abtn" onClick={download}>Download JSON</button>
          <button className="abtn primary" onClick={save} disabled={!dirty || saving} data-testid="save-dataset">{saving ? 'Saving' : 'Save'}</button>
        </div>
      </Canvas>
      {sel && (
        <aside className="drawer" data-testid="drawer">
          <button className="drawer-close" onClick={() => setSel(null)} aria-label="Close">×</button>
          {sel.kind === 'category' && <CategoryForm {...formProps} catId={sel.cat} onDeleted={() => setSel(null)} onOpenType={(id) => setSel({ kind: 'type', t: id })} />}
          {sel.kind === 'type' && <TypeForm {...formProps} typeId={sel.t} onGone={() => setSel(null)} onOpenVariant={(v) => { const t = findType(d, sel.t)?.t; if (t) toggleType(t, true); setSel({ kind: 'variant', t: sel.t, v }); }} />}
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
}

/** Preview image with Generate / Upload, used in the side panel. */
function PreviewEdit({ src, placeholder, tg, busy, onPreview }: { src: string; placeholder: boolean; tg: Target; busy: Set<string>; onPreview: FormProps['onPreview'] }) {
  const b = busy.has(targetKey(tg));
  return (
    <div className="preview-edit">
      <div className="preview-box">
        <img src={src} alt="" />
        {placeholder && <span className="thumb-tag">Placeholder</span>}
      </div>
      <div className="row">
        <button className="abtn small" disabled={b} onClick={() => onPreview(tg, 'generate')} data-testid="drawer-generate">{b ? 'Working' : 'Generate preview'}</button>
        <button className="abtn small" disabled={b} onClick={() => onPreview(tg, 'upload')} data-testid="drawer-upload">Upload image</button>
      </div>
      <p className="hint">Square, 512 px. Saved in studio/catalogue/{`previews/${targetKey(tg)}.webp`}.</p>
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

function TypeForm({ d, mutate, notify, libraryOf, busy, onPreview, typeId, onGone, onOpenVariant }: FormProps & { typeId: string; onGone(): void; onOpenVariant(v: string): void }) {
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
      <PreviewEdit {...typePreview(t, libraryOf, 512)} tg={{ kind: 'type', t: t.id }} busy={busy} onPreview={onPreview} />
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

function VariantForm({ d, mutate, libraryOf, busy, onPreview, typeId, variantId, onGone, onOpen }: FormProps & { typeId: string; variantId: string; onGone(): void; onOpen(k: 'finish' | 'colours'): void }) {
  const t = findType(d, typeId)?.t;
  const v = t?.variants.find((x) => x.id === variantId);
  if (!t || !v) return null;
  const edit = (fn: (v: Variant) => void) => mutate((x) => fn(findVariant(x, typeId, variantId)!));
  return (
    <>
      <p className="badge">VARIANT · {t.name.toUpperCase()}</p>
      <h2>{v.name}</h2>
      <PreviewEdit {...variantPreview(t, v, libraryOf, undefined, 512)} tg={{ kind: 'variant', t: t.id, v: v.id }} busy={busy} onPreview={onPreview} />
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
                <img src={pv.src} alt="" />
                {pv.placeholder && <span className="thumb-dot" title="Placeholder" />}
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

