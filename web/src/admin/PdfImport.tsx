// "Import PDF": upload a supplier catalogue PDF, see every product the app found (picture, name, size), fix or untick, then add them
// to a category of the main catalogue or of one workspace. Add-only. Reading happens in the browser (pdfRead.ts); scanned pages are
// read by the server's AI. Nothing is saved until "Add to catalogue".
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Dataset } from '../types';
import { api, type Showroom } from './api';
import { readPdf, type Candidate } from './pdfRead';

const card: CSSProperties = { border: '1px solid var(--a-line)', borderRadius: 10, padding: 16, margin: '0 0 16px', background: 'var(--a-node)', color: 'var(--a-text)' };
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 };
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '') || 'x';
type Row = Candidate & { on: boolean; group: string; clean?: string; useClean?: boolean };

export function PdfImport({ dataset, notify }: { dataset: Dataset | null; notify(text: string, ok?: boolean): void }) {
  const cats = useMemo(() => (dataset?.categories ?? []).filter((c) => Array.isArray(c.types)), [dataset]);
  const [rooms, setRooms] = useState<Showroom[]>([]);
  const [master, setMaster] = useState('');
  const [catId, setCatId] = useState('');
  const [target, setTarget] = useState('');
  const [brand, setBrand] = useState('');
  const [group, setGroup] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [prog, setProg] = useState<{ done: number; total: number; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [cleaning, setCleaning] = useState(false);
  const stopped = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { api.showrooms().then((s) => { setRooms(s.showrooms.filter((r) => r.id !== s.master && r.activeConfigId != null)); setMaster(s.master); }).catch(() => {}); }, []);
  void master;
  const cat = catId || cats[0]?.id || '';
  const on = rows.filter((r) => r.on);

  const pick = async (file?: File) => {
    if (!file) return;
    setRows([]); setInfo(''); stopped.current = false; setBusy(true);
    const base = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
    if (!group) setGroup(base.slice(0, 60));
    try {
      const out = await readPdf(file, (done, total, note) => setProg({ done, total, note }), () => stopped.current);
      setRows(out.items.map((i) => ({ ...i, on: true, group: '' })));
      setInfo(`${out.items.length} products found${out.ai ? ` (${out.ai} scanned page${out.ai > 1 ? 's' : ''} read by AI)` : ''}${out.skipped ? `, ${out.skipped} page${out.skipped > 1 ? 's' : ''} without text skipped${out.noKey ? ' (the server has no AI key for scanned pages)' : ''}` : ''}. Untick what is not a product and fix the names.`);
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); setProg(null); if (fileRef.current) fileRef.current.value = ''; }
  };

  const add = async () => {
    const b = brand.trim();
    if (!b) return notify('Enter the brand name.');
    if (!on.length) return notify('Tick at least one product.');
    const groups = new Map<string, Row[]>();
    for (const r of on) { const g = (r.group.trim() || group.trim() || 'Products'); (groups.get(g) ?? groups.set(g, []).get(g)!).push(r); }
    const label = cats.find((c) => c.id === cat)?.name ?? cat;
    if (!confirm(`Add ${on.length} products of "${b}" in ${groups.size} group${groups.size > 1 ? 's' : ''} to ${label}${target ? ` of the workspace "${rooms.find((r) => r.id === target)?.name}"` : ' of the MAIN studio (all visitors see it)'}?`)) return;
    setBusy(true);
    try {
      const tag = Date.now().toString(36).slice(-4);
      const paths = new Map<string, string>(); const files: { path: string; image: string }[] = [];
      let k = 0;
      for (const [g, list] of groups) for (const r of list) { const path = `previews/${slug(b)}/${slug(g)}/${slug(r.name)}-${r.page}-${tag}${k++}.webp`; paths.set(r.id, `${path}?v=${tag}`); files.push({ path, image: r.useClean && r.clean ? r.clean : r.thumb }); }
      for (let i = 0; i < files.length; i += 20) { setProg({ done: i, total: files.length, note: `Saving pictures ${i + 1}–${Math.min(files.length, i + 20)} of ${files.length}` }); await api.previewBatch(files.slice(i, i + 20)); }
      setProg({ done: files.length, total: files.length, note: 'Adding to the catalogue' });
      const out = await api.catalogueImport({ brand: b, categoryId: cat, showroomId: target || null,
        types: [...groups].map(([name, list]) => ({ name, variants: list.map((r) => ({ name: r.name, size: r.size, hex: r.hex, preview: paths.get(r.id)! })) })) });
      notify(`${out.added} products added to ${label}.`, true);
      setRows([]); setInfo('');
      api.dataset().then(() => {}).catch(() => {});
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); setProg(null); }
  };

  // optional: redraw each selected product on a clean white background with Meta Muse (about US$ 0.01 a picture); 3 at a time
  const cleanAll = async () => {
    const todo = on.filter((r) => !r.clean);
    if (!todo.length) return;
    if (!confirm(`Clean the background of ${todo.length} pictures with AI (Meta Muse, about US$ ${(todo.length * 0.01).toFixed(2)})? You can keep the original of any picture afterwards.`)) return;
    setCleaning(true); let done = 0, failed = 0, last = '';
    const next = async () => {
      for (let r = todo.shift(); r; r = todo.shift()) {
        try { const out = await api.museClean(r.thumb); setRows((all) => all.map((x) => (x.id === r.id ? { ...x, clean: out.image, useClean: true } : x))); }
        catch (e) { failed++; last = (e as Error).message; }
        done++; setProg({ done, total: done + todo.length, note: `Cleaning pictures: ${done} done${failed ? `, ${failed} failed` : ''}` });
      }
    };
    try { await Promise.all([next(), next(), next()]); } finally { setCleaning(false); setProg(null); }
    notify(failed ? `${failed} pictures could not be cleaned (${last}). Their originals are kept.` : 'Backgrounds cleaned. Check them, and press the picture to switch back to the original.', !failed);
  };
  const set = (id: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div style={{ height: '100%', overflow: 'auto' }} data-testid="pdf-import-view"><div style={{ padding: 24, maxWidth: 1180, margin: '0 auto' }}>
      <div style={card}>
        <h2>Import a catalogue PDF</h2>
        <p className="hint">Upload a supplier PDF. The app finds the products and their pictures and shows them here to check. Nothing goes live until you press Add. Scanned PDFs (no text) are read with AI.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 10 }}>
          <label style={lbl}>Category<select value={cat} onChange={(e) => setCatId(e.target.value)} data-testid="imp-category">{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label style={lbl}>Add to<select value={target} onChange={(e) => setTarget(e.target.value)} data-testid="imp-target"><option value="">Main studio</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name} (workspace)</option>)}</select></label>
          <label style={lbl}>Brand *<input value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={60} placeholder="e.g. Godrej Interio" data-testid="imp-brand" /></label>
          <label style={lbl}>Group name (default)<input value={group} onChange={(e) => setGroup(e.target.value)} maxLength={60} placeholder="e.g. Platinum series" data-testid="imp-group" /></label>
        </div>
        <div style={{ marginTop: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept="application/pdf" style={{ display: 'none' }} data-testid="imp-file" onChange={(e) => void pick(e.target.files?.[0])} />
          <button className="abtn primary" disabled={busy} onClick={() => fileRef.current?.click()} data-testid="imp-choose">{busy && prog ? 'Working…' : 'Choose PDF'}</button>
          {busy && prog && <><span className="hint" data-testid="imp-progress">{prog.note}</span><progress value={prog.done} max={prog.total} /><button className="abtn small" onClick={() => { stopped.current = true; }}>Stop reading</button></>}
        </div>
        {info && <p className="hint" style={{ marginTop: 10 }} data-testid="imp-info">{info}</p>}
      </div>
      {rows.length > 0 && <div style={card}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
          <b>{on.length} of {rows.length} selected</b>
          <button className="abtn small" onClick={() => setRows((a) => a.map((r) => ({ ...r, on: true })))}>Select all</button>
          <button className="abtn small" onClick={() => setRows((a) => a.map((r) => ({ ...r, on: false })))}>Select none</button>
          <button className="abtn small" disabled={busy || cleaning || !on.length} onClick={() => void cleanAll()} data-testid="imp-clean">{cleaning ? 'Cleaning…' : 'Clean backgrounds (AI)'}</button>
          {cleaning && prog && <span className="hint">{prog.note}</span>}
          <span style={{ flex: 1 }} />
          <button className="abtn primary" disabled={busy || !on.length} onClick={() => void add()} data-testid="imp-add">{busy ? 'Adding…' : `Add ${on.length} to catalogue`}</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))', gap: 10 }}>
          {rows.map((r) => (
            <div key={r.id} style={{ border: '1px solid var(--a-line)', borderRadius: 8, padding: 8, opacity: r.on ? 1 : 0.4, display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="imp-card">
              <label style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}><input type="checkbox" checked={r.on} onChange={(e) => set(r.id, { on: e.target.checked })} /> page {r.page}</label>
              <img src={r.useClean && r.clean ? r.clean : r.thumb} alt={r.name} title={r.clean ? 'Press to switch between the AI-cleaned and the original picture' : undefined} onClick={() => r.clean && set(r.id, { useClean: !r.useClean })} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 6, background: '#fff', cursor: r.clean ? 'pointer' : 'default' }} data-testid="imp-img" />
              {r.clean && <span className="hint" style={{ fontSize: 11 }}>{r.useClean ? 'AI-cleaned (press for original)' : 'Original (press for AI-cleaned)'}</span>}
              <input value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} maxLength={80} aria-label="Name" />
              <input value={r.size} onChange={(e) => set(r.id, { size: e.target.value })} maxLength={160} placeholder="Size" aria-label="Size" />
              <input value={r.group} onChange={(e) => set(r.id, { group: e.target.value })} maxLength={60} placeholder={group || 'Group'} aria-label="Group" />
            </div>
          ))}
        </div>
      </div>}
    </div></div>
  );
}
