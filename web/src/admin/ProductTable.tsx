// Dataset LIST view: one row per product (variant), Excel style. The default view of the Dataset tab ("List | Canvas").
// Search (name / code), filters (category, type, shown / hidden), sortable columns, 50 rows a page.
// Inline edits (name, code, price, show / hide, image upload) change the same dataset state the canvas uses, so the
// Save button of the Dataset bar saves them and the dirty flag turns on. Edits are committed on blur / Enter (not on
// every key) and copy only the path to the changed variant, so this stays fast with thousands of products.
// Hidden = the variant sits in its type's archivedVariants (the same "Hide product" the variant panel uses).
// Under 700 px the rows become stacked cards with the same fields (CSS only, one markup).
import { memo, useDeferredValue, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { swatchSrc, variantPreview } from '../data';
import type { DataCategory, DataType, Dataset, Variant } from '../types';

export const PAGE_SIZE = 50;

export interface ProductRow {
  key: string;
  catId: string; catName: string;
  typeId: string; typeName: string; brand: string;
  /** the type itself is archived (category.archived) */
  typeArchived: boolean;
  t: DataType; v: Variant;
  hidden: boolean;
  code: string; price: number | null;
}

type SortKey = 'name' | 'code' | 'category' | 'type' | 'price' | 'hidden';
type Status = 'all' | 'shown' | 'hidden';

const typesOf = (c: DataCategory) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
const codeOf = (v: Variant) => (v.fields?.code == null ? '' : String(v.fields.code));
const priceOf = (v: Variant) => { const p = v.fields?.price; const n = typeof p === 'number' ? p : typeof p === 'string' && p.trim() ? Number(p) : NaN; return Number.isFinite(n) ? n : null; };

/** Every product of the dataset, shown and hidden, in dataset order. */
export function productRows(d: Dataset): ProductRow[] {
  const out: ProductRow[] = [];
  for (const c of d.categories) {
    const add = (t: DataType, typeArchived: boolean) => {
      const brand = t.brand?.trim() ?? '';
      for (const [list, hidden] of [[t.variants, false], [t.archivedVariants ?? [], true]] as const)
        for (const v of list)
          out.push({ key: `${t.id}/${v.id}`, catId: c.id, catName: c.name, typeId: t.id, typeName: t.name, brand, typeArchived, t, v, hidden, code: codeOf(v), price: priceOf(v) });
    };
    for (const t of typesOf(c)) add(t, false);
    for (const t of c.archived ?? []) add(t, true);
  }
  return out;
}

/** A copy of the dataset with one type replaced (only the path to it is copied). */
export function withType(d: Dataset, typeId: string, fn: (t: DataType) => DataType): Dataset {
  const swap = (list: DataType[] | undefined) => {
    if (!list) return list;
    const i = list.findIndex((t) => t.id === typeId);
    if (i < 0) return list;
    const next = list.slice();
    next[i] = fn(list[i]);
    return next;
  };
  return {
    ...d,
    categories: d.categories.map((c) => {
      const types = swap(c.types), archived = swap(c.archived);
      const groups = c.groups?.map((g) => { const ts = swap(g.types)!; return ts === g.types ? g : { ...g, types: ts }; });
      const changed = types !== c.types || archived !== c.archived || (groups ?? []).some((g, i) => g !== c.groups![i]);
      return changed ? { ...c, types, archived, groups } : c;
    }),
  };
}

/** Replace one variant (shown or hidden) of a type. */
const withVariant = (d: Dataset, typeId: string, vid: string, fn: (v: Variant) => Variant) =>
  withType(d, typeId, (t) => {
    const map = (l: Variant[] | undefined) => l?.map((v) => (v.id === vid ? fn(v) : v));
    return { ...t, variants: map(t.variants)!, ...(t.archivedVariants ? { archivedVariants: map(t.archivedVariants) } : {}) };
  });

interface Props {
  d: Dataset;
  setD(fn: (d: Dataset) => Dataset): void;
  setDirty(v: boolean): void;
  libraryOf: Map<string, string>;
  busy: Set<string>;
  notify(m: string, ok?: boolean): void;
  /** the existing preview upload of DatasetView (pick a file, save it, point the variant at it) */
  onUpload(typeId: string, variantId: string): void;
  /** open the variant's side panel */
  onOpen(typeId: string, variantId: string): void;
}

export function ProductTable({ d, setD, setDirty, libraryOf, busy, notify, onUpload, onOpen }: Props) {
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const [cat, setCat] = useState('all');
  const [type, setType] = useState('all');
  const [status, setStatus] = useState<Status>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);

  const rows = useMemo(() => productRows(d), [d]);
  const typeChoices = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (cat === 'all' || r.catId === cat) if (!m.has(r.typeId)) m.set(r.typeId, cat === 'all' ? `${r.catName} › ${r.typeName}` : r.typeName);
    return [...m];
  }, [rows, cat]);
  const filtered = useMemo(() => {
    const s = dq.trim().toLowerCase();
    const out = rows.filter((r) =>
      (cat === 'all' || r.catId === cat) && (type === 'all' || r.typeId === type) &&
      (status === 'all' || (status === 'hidden') === r.hidden) &&
      (!s || r.v.name.toLowerCase().includes(s) || r.code.toLowerCase().includes(s)));
    if (sort) {
      const val = (r: ProductRow): string | number | null =>
        sort.key === 'name' ? r.v.name.toLowerCase() : sort.key === 'code' ? r.code.toLowerCase() : sort.key === 'category' ? r.catName.toLowerCase()
          : sort.key === 'type' ? `${r.brand} ${r.typeName}`.toLowerCase() : sort.key === 'price' ? r.price : r.hidden ? 1 : 0;
      const keyed = out.map((r) => [val(r), r] as const);
      keyed.sort(([a], [b]) => {
        // empty values (no code, no price) always go last
        if (a === null || a === '') return b === null || b === '' ? 0 : 1;
        if (b === null || b === '') return -1;
        return (a < b ? -1 : a > b ? 1 : 0) * sort.dir;
      });
      return keyed.map(([, r]) => r);
    }
    return out;
  }, [rows, dq, cat, type, status, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  useEffect(() => { setPage(0); }, [dq, cat, type, status, sort]);
  const at = Math.min(page, pages - 1);
  const pageRows = filtered.slice(at * PAGE_SIZE, at * PAGE_SIZE + PAGE_SIZE);

  // edits: copy only the path to the variant; mark the dataset dirty (Save in the bar keeps them)
  const edit = (r: ProductRow, fn: (v: Variant) => Variant) => { setD((x) => withVariant(x, r.typeId, r.v.id, fn)); setDirty(true); };
  const setField = (r: ProductRow, id: 'code' | 'price', value: string | number | null) =>
    edit(r, (v) => { const fields = { ...v.fields }; if (value === null || value === '') delete fields[id]; else fields[id] = value; return { ...v, fields }; });
  const setHidden = (r: ProductRow, hide: boolean) => {
    if (hide && r.t.variants.length < 2) return notify(`${r.typeName} needs at least one shown product: archive the type instead.`);
    setD((x) => withType(x, r.typeId, (t) => {
      if (hide) {
        const v = t.variants.find((y) => y.id === r.v.id);
        return v ? { ...t, variants: t.variants.filter((y) => y !== v), archivedVariants: [...(t.archivedVariants ?? []), v] } : t;
      }
      const v = t.archivedVariants?.find((y) => y.id === r.v.id);
      if (!v) return t;
      const rest = t.archivedVariants!.filter((y) => y !== v);
      const next: DataType = { ...t, variants: [...t.variants, v], archivedVariants: rest };
      if (!rest.length) delete next.archivedVariants;
      return next;
    }));
    setDirty(true);
  };
  const handlers = useMemo(() => ({ edit, setField, setHidden, onUpload, onOpen }), // eslint-disable-line react-hooks/exhaustive-deps
    [setD, setDirty, notify, onUpload, onOpen]);
  const head = (key: SortKey, label: string, cls = '') => (
    <th className={cls} aria-sort={sort?.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="pt-sort" data-testid={`pt-sort-${key}`} onClick={() => setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }))}>
        {label}<span aria-hidden="true">{sort?.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</span>
      </button>
    </th>
  );
  const hiddenCount = useMemo(() => rows.filter((r) => r.hidden).length, [rows]);

  return (
    <div className="pt" data-testid="product-table">
      <div className="pt-tools">
        <input type="search" className="pt-search" placeholder="Search name or code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" data-testid="pt-search" />
        <select value={cat} onChange={(e) => { setCat(e.target.value); setType('all'); }} aria-label="Category" data-testid="pt-category">
          <option value="all">All categories</option>
          {d.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type" data-testid="pt-type">
          <option value="all">All types</option>
          {typeChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as Status)} aria-label="Shown or hidden" data-testid="pt-status">
          <option value="all">Shown and hidden</option><option value="shown">Shown only</option><option value="hidden">Hidden only ({hiddenCount})</option>
        </select>
        <span className="pt-count hint" data-testid="pt-count">{filtered.length === rows.length ? `${rows.length} products` : `${filtered.length} of ${rows.length} products`}</span>
      </div>
      <div className="pt-scroll">
        <table className="pt-table">
          <thead><tr>
            <th className="pt-img">Image</th>
            {head('name', 'Name')}{head('code', 'Code')}{head('category', 'Category')}{head('type', 'Type (brand)')}{head('price', 'Price (₹)', 'num')}{head('hidden', 'Shown')}
            <th className="pt-act"><span className="sr">Actions</span></th>
          </tr></thead>
          <tbody>
            {pageRows.map((r) => <Row key={r.key} r={r} libraryOf={libraryOf} busy={busy.has(r.key)} h={handlers} />)}
          </tbody>
        </table>
        {!pageRows.length && <p className="hint center-pad" data-testid="pt-empty">No products match.</p>}
      </div>
      <div className="pt-pager" data-testid="pt-pager">
        <button className="abtn small" disabled={at === 0} onClick={() => setPage(at - 1)} data-testid="pt-prev">← Previous</button>
        <span data-testid="pt-page">Page {at + 1} of {pages}</span>
        <button className="abtn small" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} data-testid="pt-next">Next →</button>
      </div>
    </div>
  );
}

type Handlers = {
  edit(r: ProductRow, fn: (v: Variant) => Variant): void;
  setField(r: ProductRow, id: 'code' | 'price', value: string | number | null): void;
  setHidden(r: ProductRow, hide: boolean): void;
  onUpload(typeId: string, variantId: string): void;
  onOpen(typeId: string, variantId: string): void;
};

/** One product. Re-renders only when its own variant (or type) object changes: edits copy just that path. */
const Row = memo(function Row({ r, libraryOf, busy, h }: { r: ProductRow; libraryOf: Map<string, string>; busy: boolean; h: Handlers }) {
  const src = useMemo(() => swatchSrc(r.v) ?? variantPreview(r.t, r.v, libraryOf, undefined, 96).src, [r.t, r.v, libraryOf]);
  const commitName = (val: string) => { const s = val.trim(); if (s && s !== r.v.name) h.edit(r, (v) => ({ ...v, name: s })); };
  const commitCode = (val: string) => { const s = val.trim(); if (s !== r.code) h.setField(r, 'code', s); };
  const commitPrice = (val: string) => { const s = val.trim(); const n = s === '' ? null : Number(s); if (n !== null && !Number.isFinite(n)) return; if (n !== r.price) h.setField(r, 'price', n); };
  const enter = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = e.currentTarget.defaultValue; e.currentTarget.blur(); } };
  return (
    <tr className={`pt-row${r.hidden ? ' is-hidden' : ''}`} data-testid="pt-row" data-key={r.key}>
      <td className="pt-img">
        <button type="button" className="pt-thumb" disabled={busy || r.hidden} title={r.hidden ? 'Show the product first to change its image' : 'Upload a new image'} onClick={() => h.onUpload(r.typeId, r.v.id)} data-testid="pt-image">
          <img src={src} alt="" loading="lazy" decoding="async" />
          <span className="pt-thumb-tag">{busy ? 'Working' : 'Upload'}</span>
        </button>
      </td>
      <td data-label="Name" className="pt-name">
        <input key={r.v.name} defaultValue={r.v.name} aria-label="Name" onBlur={(e) => { if (!e.target.value.trim()) e.target.value = r.v.name; commitName(e.target.value); }} onKeyDown={enter} data-testid="pt-name" />
      </td>
      <td data-label="Code"><input key={r.code} defaultValue={r.code} placeholder="–" aria-label="Code" onBlur={(e) => commitCode(e.target.value)} onKeyDown={enter} data-testid="pt-code" /></td>
      <td data-label="Category" className="pt-text" data-testid="pt-cat">{r.catName}</td>
      <td data-label="Type" className="pt-text" data-testid="pt-typecell">{r.typeName}{r.brand && <span className="hint"> · {r.brand}</span>}{r.typeArchived && <span className="hint"> · type archived</span>}</td>
      <td data-label="Price (₹)" className="num">
        <input key={r.price ?? ''} type="number" inputMode="decimal" min={0} step="any" defaultValue={r.price ?? ''} placeholder="–" aria-label="Price" onBlur={(e) => commitPrice(e.target.value)} onKeyDown={enter} data-testid="pt-price" />
      </td>
      <td data-label="Shown">
        <label className="pt-switch" title={r.hidden ? 'Hidden from visitors: click to show' : 'Shown to visitors: click to hide'}>
          <input type="checkbox" checked={!r.hidden} onChange={(e) => h.setHidden(r, !e.target.checked)} data-testid="pt-shown" />
          <span>{r.hidden ? 'Hidden' : 'Shown'}</span>
        </label>
      </td>
      <td className="pt-act">
        <button type="button" className="abtn small" disabled={r.hidden} title={r.hidden ? 'Show the product first to edit everything' : 'All fields, colours and finishes'} onClick={() => h.onOpen(r.typeId, r.v.id)} data-testid="pt-open">Edit</button>
      </td>
    </tr>
  );
});
