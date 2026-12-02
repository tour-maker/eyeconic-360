// Dataset view: Category -> (Group) -> Type -> Finish & palette. Click a node to edit it in the drawer.
import type { Edge } from '@xyflow/react';
import { useMemo, useState } from 'react';
import { CATEGORY_ICONS, LineIcon } from '../components/CategoryBar';
import type { DataCategory, DataGroup, DataType, Dataset, Palette } from '../types';
import { api, savedMessage, type Storage } from './api';
import { Canvas } from './Canvas';
import { NODE_W, SwatchStrip, type CardNode } from './Card';
import { packBlocks } from './layout';

const STRIP = { category: '#E84933', group: '#F2A541', type: '#4C8DF6', fp: '#86BA3A' };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
const unique = (base: string, taken: Set<string>) => {
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
};
const allTypes = (d: Dataset) => d.categories.flatMap((c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)]);
const usedBy = (d: Dataset, typeId: string) =>
  Object.entries(d.objectMap).flatMap(([room, objs]) => Object.entries(objs).filter(([, t]) => t === typeId).map(([o]) => `${o} in ${room}`));

type Sel = { kind: 'category'; cat: string } | { kind: 'group'; cat: string; group: string } | { kind: 'type'; type: string } | { kind: 'fp'; type: string } | null;

interface ViewProps {
  d: Dataset;
  setD(fn: (d: Dataset) => Dataset): void;
  dirty: boolean;
  setDirty(v: boolean): void;
  storage: Storage;
  notify(m: string, ok?: boolean): void;
}

export function DatasetView({ d, setD, dirty, setDirty, storage, notify }: ViewProps) {
  const [saving, setSaving] = useState(false);
  const [sel, setSel] = useState<Sel>(null);

  const mutate = (fn: (x: Dataset) => void) => {
    setD((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
  };
  const palette = (id: string) => d.palettes.find((p) => p.id === id);
  const swatchesOf = (t: DataType) => t.palette.flatMap((p) => palette(p)?.colours.slice(0, 4).map((c) => c.hex) ?? []);

  const { nodes, edges, first } = useMemo(() => {
    let nodes: CardNode[] = [];
    let edges: Edge[] = [];
    const blocks: { nodes: CardNode[]; edges: Edge[] }[] = [];
    const typeNodes = (t: DataType, parent: string) => {
      nodes.push({
        id: `type:${t.id}`, type: 'card', position: { x: 0, y: 0 },
        data: {
          strip: STRIP.type, badge: 'TYPE', title: t.name,
          subtitle: `${t.variants.length} variant${t.variants.length === 1 ? '' : 's'} · ${t.finishes.length} finishes`,
          thumb: t.thumb ? <img src={t.thumb} alt="" /> : <SwatchStrip hexes={swatchesOf(t)} />,
        },
      });
      edges.push({ id: `${parent}->${t.id}`, source: parent, target: `type:${t.id}` });
      const hexes = t.palette.flatMap((p) => palette(p)?.colours.map((c) => c.hex) ?? []);
      nodes.push({
        id: `fp:${t.id}`, type: 'card', position: { x: 0, y: 0 },
        data: {
          strip: STRIP.fp, badge: 'FINISH', badge2: 'PALETTE', outputs: false,
          title: t.palette.map((p) => palette(p)?.name ?? p).join(', ') || 'No palette',
          subtitle: t.finishes.map((f) => d.finishes.find((x) => x.id === f)?.name ?? f).join(' · ') || 'No finishes',
          body: <div className="swatch-grid">{hexes.slice(0, 16).map((h, i) => <span key={i} style={{ background: h }} />)}</div>,
        },
      });
      edges.push({ id: `${t.id}->fp`, source: `type:${t.id}`, target: `fp:${t.id}` });
    };
    for (const c of d.categories) {
      nodes = [];
      edges = [];
      blocks.push({ nodes, edges });
      const n = (c.types?.length ?? 0) + (c.groups ?? []).reduce((a, g) => a + g.types.length, 0);
      nodes.push({
        id: `cat:${c.id}`, type: 'card', position: { x: 0, y: 0 },
        data: { strip: STRIP.category, badge: 'CATEGORY', title: c.name, subtitle: `${n} type${n === 1 ? '' : 's'}`, inputs: false, thumb: <div className="icon-tile"><LineIcon name={c.icon} size={28} /></div> },
      });
      for (const t of c.types ?? []) typeNodes(t, `cat:${c.id}`);
      for (const g of c.groups ?? []) {
        const gid = `grp:${c.id}/${g.id}`;
        nodes.push({ id: gid, type: 'card', position: { x: 0, y: 0 }, data: { strip: STRIP.group, badge: 'GROUP', title: g.name, subtitle: `${g.types.length} types` } });
        edges.push({ id: `${c.id}->${g.id}`, source: `cat:${c.id}`, target: gid });
        for (const t of g.types) typeNodes(t, gid);
      }
    }
    const h = (n: CardNode) => (n.id.startsWith('cat:') ? 168 : n.id.startsWith('grp:') ? 92 : n.id.startsWith('type:') ? 140 : 150);
    return {
      nodes: packBlocks(blocks, (n) => ({ w: NODE_W, h: h(n) }), 3),
      edges: blocks.flatMap((b) => b.edges),
      first: (blocks[0]?.nodes ?? []).map((n) => ({ id: n.id })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d]);

  const onNode = (id: string) => {
    const [kind, rest] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
    if (kind === 'cat') setSel({ kind: 'category', cat: rest });
    else if (kind === 'grp') { const [cat, group] = rest.split('/'); setSel({ kind: 'group', cat, group }); }
    else if (kind === 'type') setSel({ kind: 'type', type: rest });
    else if (kind === 'fp') setSel({ kind: 'fp', type: rest });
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
    mutate((x) => x.categories.push({ id, name: 'New category', icon: 'all', types: [] }));
    setSel({ kind: 'category', cat: id });
  };

  return (
    <div className="view">
      <Canvas nodes={nodes.map((n) => ({ ...n, selected: isSelected(n.id, sel) }))} edges={edges} first={first} testId="dataset-canvas" onNodeClick={onNode} onPaneClick={() => setSel(null)}>
        <div className="canvas-bar">
          <button className="abtn" onClick={addCategory} data-testid="add-category">Add category</button>
          <span className="status">{dirty ? 'Unsaved changes' : storage === 'readonly' ? 'Read only on the live site' : 'All changes saved'}</span>
          <button className="abtn" onClick={download}>Download JSON</button>
          <button className="abtn primary" onClick={save} disabled={!dirty || saving} data-testid="save-dataset">{saving ? 'Saving' : 'Save'}</button>
        </div>
      </Canvas>
      {sel && (
        <aside className="drawer" data-testid="drawer">
          <button className="drawer-close" onClick={() => setSel(null)} aria-label="Close">×</button>
          {sel.kind === 'category' && <CategoryForm d={d} catId={sel.cat} mutate={mutate} onDeleted={() => setSel(null)} onAddType={(id) => setSel({ kind: 'type', type: id })} notify={notify} />}
          {sel.kind === 'group' && <GroupForm d={d} catId={sel.cat} groupId={sel.group} mutate={mutate} onAddType={(id) => setSel({ kind: 'type', type: id })} />}
          {sel.kind === 'type' && <TypeForm d={d} typeId={sel.type} mutate={mutate} onDeleted={() => setSel(null)} notify={notify} />}
          {sel.kind === 'fp' && <PaletteForm d={d} typeId={sel.type} mutate={mutate} />}
        </aside>
      )}
    </div>
  );
}

function isSelected(id: string, sel: Sel) {
  if (!sel) return false;
  if (sel.kind === 'category') return id === `cat:${sel.cat}`;
  if (sel.kind === 'group') return id === `grp:${sel.cat}/${sel.group}`;
  if (sel.kind === 'type') return id === `type:${sel.type}`;
  return id === `fp:${sel.type}`;
}

type Mutate = (fn: (x: Dataset) => void) => void;

function findType(x: Dataset, id: string): { t: DataType; list: DataType[] } | null {
  for (const c of x.categories) {
    for (const list of [c.types ?? [], ...(c.groups ?? []).map((g) => g.types)]) {
      const t = list.find((t) => t.id === id);
      if (t) return { t, list };
    }
  }
  return null;
}

function newType(d: Dataset, name = 'New type'): DataType {
  const id = unique(slug(name), new Set(allTypes(d).map((t) => t.id)));
  return { id, name, variants: [], finishes: ['matt'], palette: ['paint'], prompt: `a {variant} ${name.toLowerCase()}, {finish} finish, {colour}, photorealistic, same camera angle, same lighting`, thumb: '' };
}

function CategoryForm({ d, catId, mutate, onDeleted, onAddType, notify }: { d: Dataset; catId: string; mutate: Mutate; onDeleted(): void; onAddType(id: string): void; notify(m: string): void }) {
  const c = d.categories.find((x) => x.id === catId);
  if (!c) return null;
  const edit = (fn: (c: DataCategory) => void) => mutate((x) => fn(x.categories.find((y) => y.id === catId)!));
  const types = [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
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
      <p className="hint">{types.length} types{c.groups?.length ? ` in ${c.groups.length} groups` : ''}.</p>
      <div className="row">
        {!c.groups?.length && (
          <button className="abtn" onClick={() => { const t = newType(d); edit((y) => (y.types ??= []).push(t)); onAddType(t.id); }} data-testid="add-type">Add type</button>
        )}
        <button
          className="abtn danger"
          onClick={() => {
            const used = types.flatMap((t) => usedBy(d, t.id));
            if (used.length) return notify(`Can't delete: room objects use its types (${used.slice(0, 3).join(', ')}).`);
            if (!confirm(`Delete ${c.name} and its ${types.length} types?`)) return;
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

function GroupForm({ d, catId, groupId, mutate, onAddType }: { d: Dataset; catId: string; groupId: string; mutate: Mutate; onAddType(id: string): void }) {
  const g = d.categories.find((c) => c.id === catId)?.groups?.find((x) => x.id === groupId);
  if (!g) return null;
  const edit = (fn: (g: DataGroup) => void) => mutate((x) => fn(x.categories.find((c) => c.id === catId)!.groups!.find((y) => y.id === groupId)!));
  return (
    <>
      <p className="badge">GROUP</p>
      <h2>{g.name}</h2>
      <label>Name<input value={g.name} onChange={(e) => edit((y) => { y.name = e.target.value; })} /></label>
      <div className="row">
        <button className="abtn" onClick={() => { const t = newType(d); edit((y) => y.types.push(t)); onAddType(t.id); }}>Add type</button>
      </div>
    </>
  );
}

function TypeForm({ d, typeId, mutate, onDeleted, notify }: { d: Dataset; typeId: string; mutate: Mutate; onDeleted(): void; notify(m: string): void }) {
  const found = findType(d, typeId);
  const [variant, setVariant] = useState('');
  if (!found) return null;
  const t = found.t;
  const edit = (fn: (t: DataType) => void) => mutate((x) => fn(findType(x, typeId)!.t));
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const used = usedBy(d, typeId);
  const addVariant = () => {
    const name = variant.trim();
    if (!name) return;
    edit((y) => y.variants.push({ id: unique(slug(name), new Set(y.variants.map((v) => v.id))), name }));
    setVariant('');
  };
  return (
    <>
      <p className="badge">TYPE</p>
      <h2>{t.name}</h2>
      {used.length > 0 && <p className="hint">Used by {used.join(', ')}.</p>}
      <label>Name<input value={t.name} onChange={(e) => edit((y) => { y.name = e.target.value; })} data-testid="field-name" /></label>
      <fieldset>
        <legend>Variants</legend>
        {t.variants.map((v, i) => (
          <div className="list-row" key={v.id}>
            <input value={v.name} onChange={(e) => edit((y) => { y.variants[i].name = e.target.value; })} aria-label="Variant name" />
            <button className="abtn small" onClick={() => edit((y) => { y.variants.splice(i, 1); })} aria-label={`Remove ${v.name}`}>Remove</button>
          </div>
        ))}
        <div className="list-row">
          <input value={variant} placeholder="Add a variant" onChange={(e) => setVariant(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addVariant()} data-testid="new-variant" />
          <button className="abtn small" onClick={addVariant} data-testid="add-variant">Add</button>
        </div>
      </fieldset>
      <fieldset>
        <legend>Finishes</legend>
        <div className="toggles">
          {d.finishes.map((f) => (
            <button key={f.id} className={`toggle${t.finishes.includes(f.id) ? ' on' : ''}`} onClick={() => edit((y) => { y.finishes = toggle(y.finishes, f.id); })}>{f.name}</button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Palette</legend>
        <div className="toggles">
          {d.palettes.map((p) => (
            <button key={p.id} className={`toggle${t.palette.includes(p.id) ? ' on' : ''}`} onClick={() => edit((y) => { y.palette = toggle(y.palette, p.id); })}>{p.name}</button>
          ))}
        </div>
      </fieldset>
      <label>AI prompt<textarea rows={4} value={t.prompt} onChange={(e) => edit((y) => { y.prompt = e.target.value; })} /></label>
      <p className="hint">{'{variant}, {finish} and {colour} are filled in for each image.'}</p>
      <label>Thumbnail URL<input value={t.thumb} placeholder="https://… or /studio/…" onChange={(e) => edit((y) => { y.thumb = e.target.value; })} /></label>
      {t.thumb && <img className="thumb-preview" src={t.thumb} alt="" />}
      <div className="row">
        <button
          className="abtn danger"
          onClick={() => {
            if (used.length) return notify(`Can't delete ${t.name}: ${used.join(', ')} use it.`);
            if (!confirm(`Delete ${t.name}?`)) return;
            mutate((x) => { const f = findType(x, typeId)!; f.list.splice(f.list.indexOf(f.t), 1); });
            onDeleted();
          }}
          data-testid="delete-type"
        >
          Delete type
        </button>
      </div>
    </>
  );
}

function PaletteForm({ d, typeId, mutate }: { d: Dataset; typeId: string; mutate: Mutate }) {
  const t = findType(d, typeId)?.t;
  if (!t) return null;
  const sharedBy = (p: string) => allTypes(d).filter((x) => x.palette.includes(p)).length;
  const edit = (pid: string, fn: (p: Palette) => void) => mutate((x) => fn(x.palettes.find((p) => p.id === pid)!));
  const colourIds = new Set(d.palettes.flatMap((p) => p.colours.map((c) => c.id)));
  return (
    <>
      <p className="badge">FINISH · PALETTE</p>
      <h2>{t.name}</h2>
      <p className="hint">Finishes: {t.finishes.map((f) => d.finishes.find((x) => x.id === f)?.name ?? f).join(', ') || 'none'}. Change them on the type.</p>
      {t.palette.map((pid) => {
        const p = d.palettes.find((x) => x.id === pid);
        if (!p) return null;
        return (
          <fieldset key={pid}>
            <legend>{p.name} palette <span className="hint">· shared by {sharedBy(pid)} types</span></legend>
            {p.colours.map((c, i) => (
              <div className="list-row colour-row" key={c.id}>
                <input type="color" value={c.hex} onChange={(e) => edit(pid, (y) => { y.colours[i].hex = e.target.value.toUpperCase(); })} aria-label={`${c.name} colour`} />
                <input value={c.name} onChange={(e) => edit(pid, (y) => { y.colours[i].name = e.target.value; })} aria-label="Colour name" />
                <code>{c.hex}</code>
                <button className="abtn small" onClick={() => edit(pid, (y) => { y.colours.splice(i, 1); })} aria-label={`Remove ${c.name}`}>Remove</button>
              </div>
            ))}
            <button
              className="abtn small"
              onClick={() => edit(pid, (y) => { y.colours.push({ id: unique(`${pid}_colour`.replace(/-/g, '_'), colourIds), name: 'New colour', hex: '#B8AE9F' }); })}
              data-testid={`add-colour-${pid}`}
            >
              Add colour
            </button>
          </fieldset>
        );
      })}
    </>
  );
}
