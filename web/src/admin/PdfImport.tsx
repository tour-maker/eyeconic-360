// "Import PDF": upload a supplier catalogue PDF, see every product the app found (picture, name, size), fix or untick, then add them
// to a category of the main catalogue or of one workspace. Add-only. Reading happens in the browser (pdfRead.ts), with no AI service:
// text pages from the PDF's own text, pages without text by OCR in the browser. Nothing is saved until "Add to catalogue".
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Dataset } from '../types';
import { api, type Showroom } from './api';
import { readPdf, type Candidate } from './pdfRead';

const card: CSSProperties = { border: '1px solid var(--a-line)', borderRadius: 10, padding: 16, margin: '0 0 16px', background: 'var(--a-node)', color: 'var(--a-text)' };
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 };
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '') || 'x';
type Row = Candidate & { on: boolean; group: string };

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
      // when most products carry a catalogue code, a picture without one is probably a room photo or a logo: start it unticked
      const coded = out.items.filter((i) => i.code).length > out.items.length / 2;
      // when the pages have range headings, a picture on a page without one (cover, contacts, logos) starts unticked
      const grouped = out.items.filter((i) => i.group).length > out.items.length / 2;
      setRows(out.items.map((i) => ({ ...i, on: (!coded || !!i.code) && !/^Page \d+ item \d+$/.test(i.name) && (!grouped || !!i.group), group: i.group })));
      setInfo(`${out.items.length} products found${out.skipped ? `, ${out.skipped} page${out.skipped > 1 ? 's' : ''} with no product picture and readable label skipped` : ''}. ${new Set(out.items.map((i) => i.group).filter(Boolean)).size > 1 ? `They are sorted into ${new Set(out.items.map((i) => i.group).filter(Boolean)).size} groups by the range heading of each page. ` : ''}Untick what is not a product and fix the names.`);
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
      for (const [g, list] of groups) for (const r of list) { const path = `previews/${slug(b)}/${slug(g)}/${slug(r.name)}-${r.page}-${tag}${k++}.webp`; paths.set(r.id, `${path}?v=${tag}`); files.push({ path, image: r.thumb }); }
      for (let i = 0; i < files.length; i += 20) { setProg({ done: i, total: files.length, note: `Saving pictures ${i + 1}–${Math.min(files.length, i + 20)} of ${files.length}` }); await api.previewBatch(files.slice(i, i + 20)); }
      setProg({ done: files.length, total: files.length, note: 'Adding to the catalogue' });
      const out = await api.catalogueImport({ brand: b, categoryId: cat, showroomId: target || null,
        types: [...groups].map(([name, list]) => ({ name, variants: list.map((r) => ({ name: r.name, size: r.size, code: r.code, colour: r.colour, colours: r.colours.filter((c) => c.name.trim()).map((c) => ({ name: c.name.trim(), hex: c.hex || r.hex })), hex: r.hex, preview: paths.get(r.id)! })) })) });
      notify(`${out.added} products added to ${label}.`, true);
      setRows([]); setInfo('');
      api.dataset().then(() => {}).catch(() => {});
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); setProg(null); }
  };

  const sections = [...new Set(rows.map((r) => r.group))].map((g) => [g, rows.filter((r) => r.group === g)] as [string, Row[]]);
  const renameGroup = (from: string, to: string) => setRows((all) => all.map((r) => (r.group === from ? { ...r, group: to } : r)));
  const set = (id: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div style={{ height: '100%', overflow: 'auto' }} data-testid="pdf-import-view"><div style={{ padding: 24, maxWidth: 1180, margin: '0 auto' }}>
      <div style={card}>
        <h2>Import a catalogue PDF</h2>
        <p className="hint">Upload a supplier PDF. The app finds the products and their pictures and shows them here to check. Nothing goes live until you press Add. Everything is read on your computer, no AI service is used.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 10 }}>
          <label style={lbl}>Category<select value={cat} onChange={(e) => setCatId(e.target.value)} data-testid="imp-category">{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label style={lbl}>Add to<select value={target} onChange={(e) => setTarget(e.target.value)} data-testid="imp-target"><option value="">Main studio</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name} (workspace)</option>)}</select></label>
          <label style={lbl}>Brand *<input value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={60} placeholder="e.g. Godrej Interio" data-testid="imp-brand" /></label>
          <label style={lbl}>Group name (when the PDF has no range headings)<input value={group} onChange={(e) => setGroup(e.target.value)} maxLength={60} placeholder="e.g. Platinum series" data-testid="imp-group" /></label>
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
          <span style={{ flex: 1 }} />
          <button className="abtn primary" disabled={busy || !on.length} onClick={() => void add()} data-testid="imp-add">{busy ? 'Adding…' : `Add ${on.length} to catalogue`}</button>
        </div>
        {sections.map(([g, list]) => (
          <div key={g || '(none)'} style={{ marginBottom: 22 }} data-testid="imp-section">
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', margin: '0 0 10px', borderBottom: '2px solid var(--a-line)' }}>
              <input defaultValue={g} key={g} maxLength={60} placeholder="Group name" aria-label={`Group ${g || '(none)'}`} style={{ fontSize: 18, fontWeight: 700, minWidth: 220 }} onBlur={(e) => { const v = e.target.value.trim(); if (v !== g) renameGroup(g, v); }} />
              <span className="hint">{list.filter((r) => r.on).length} of {list.length} products</span>
              <span style={{ flex: 1 }} />
              <button className="abtn small" onClick={() => setRows((all) => all.map((r) => (r.group === g ? { ...r, on: true } : r)))}>Tick group</button>
              <button className="abtn small" onClick={() => setRows((all) => all.map((r) => (r.group === g ? { ...r, on: false } : r)))}>Untick group</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))', gap: 10 }}>
              {list.map((r) => (
            <div key={r.id} style={{ border: '1px solid var(--a-line)', borderRadius: 8, padding: 8, opacity: r.on ? 1 : 0.4, display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="imp-card">
              <label style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}><input type="checkbox" checked={r.on} onChange={(e) => set(r.id, { on: e.target.checked })} /> page {r.page}</label>
              <img src={r.thumb} alt={r.name} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 6, background: '#fff' }} data-testid="imp-img" />
              <input value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} maxLength={80} aria-label="Name" />
              <input value={r.size} onChange={(e) => set(r.id, { size: e.target.value })} maxLength={160} placeholder="Size" aria-label="Size" />
              {r.colours.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }} data-testid="imp-colours">{r.colours.map((c, i) => <span key={i} title="Press to remove this colour" onClick={() => set(r.id, { colours: r.colours.filter((_, j) => j !== i), colour: r.colours.filter((_, j) => j !== i).map((x) => x.name).join(' / ') })} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, border: '1px solid var(--a-line)', borderRadius: 12, padding: '1px 7px 1px 3px', cursor: 'pointer' }}><i style={{ width: 12, height: 12, borderRadius: 6, background: c.hex || '#ccc', border: '1px solid rgba(0,0,0,.25)' }} />{c.name} ✕</span>)}</div>}
              <input value={r.code} onChange={(e) => set(r.id, { code: e.target.value })} maxLength={60} placeholder="Code" aria-label="Code" />
            </div>
              ))}
            </div>
          </div>
        ))}
      </div>}
    </div></div>
  );
}
