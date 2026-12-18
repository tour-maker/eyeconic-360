// "Add temple": the simple screen for a workspace's owner (admin) and its editors. A name, a photo and a few details; the server
// adds ONE new temple to the workspace's own catalogue copy (POST temple-add): nothing existing can be changed or removed here,
// and the main catalogue is never touched. Pictures are cut to a square WebP in the browser (toSquareWebp), like every preview.
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Dataset } from '../types';
import { api, type AdminUser } from './api';
import { toSquareWebp } from './previews';

const card: CSSProperties = { border: '1px solid var(--a-line)', borderRadius: 10, padding: 16, margin: '0 0 16px', background: 'var(--a-node)', color: 'var(--a-text)' };
const grid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10 };
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 };
const blank = { name: '', categoryId: '', description: '', size: '', material: '', code: '', price: '' };

export function AddTemple({ user, dataset, onAdded, notify }: { user: AdminUser; dataset: Dataset | null; onAdded(): void; notify(text: string, ok?: boolean): void }) {
  const cats = useMemo(() => (dataset?.categories ?? []).filter((c) => Array.isArray(c.types)), [dataset]);
  const [f, setF] = useState(blank);
  const [photo, setPhoto] = useState<string | null>(null);
  const [colours, setColours] = useState<{ name: string; hex: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const catId = f.categoryId || cats[0]?.id || '';
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const mine = useMemo(() => cats.find((c) => c.id === catId)?.types ?? [], [cats, catId]);

  const pick = async (file?: File) => {
    if (!file) return;
    try { setPhoto(await toSquareWebp(file)); } catch (e) { notify((e as Error).message); }
  };
  const submit = async () => {
    setBusy(true);
    try {
      const out = await api.templeAdd({ ...f, categoryId: catId, price: f.price.trim() === '' ? '' : f.price.trim(), photo: photo ?? '', colours: colours.filter((c) => c.name.trim()) });
      notify(`${out.type.name} added to ${out.type.categoryName}.`, true);
      setF({ ...blank, categoryId: catId }); setPhoto(null); setColours([]); if (fileRef.current) fileRef.current.value = '';
      onAdded();
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div style={{ height: '100%', overflow: 'auto' }} data-testid="add-temple-view"><div style={{ padding: 24, maxWidth: 980, margin: '0 auto' }}>
      <div style={card}>
        <h2>Add a temple</h2>
        <p className="hint">{user.role === 'editor' ? 'You can add new temples. Existing ones can only be changed or removed by your workspace owner.' : 'Adds a new temple to your catalogue. Your visitors see it on your link.'}</p>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <label style={{ ...lbl, width: 160 }}>
              Photo
              <button type="button" className="abtn" style={{ width: 160, height: 160, padding: 0, overflow: 'hidden', display: 'grid', placeItems: 'center' }} onClick={() => fileRef.current?.click()} data-testid="temple-photo-btn">
                {photo ? <img src={photo} alt="Temple" style={{ width: '100%', height: '100%', objectFit: 'cover' }} data-testid="temple-photo-preview" /> : <span className="hint">Tap to choose</span>}
              </button>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} data-testid="temple-photo" onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
            <div style={{ ...grid, flex: 1, minWidth: 260 }}>
              <label style={lbl}>Temple name *<input value={f.name} onChange={set('name')} maxLength={80} placeholder="e.g. Marble Ganesh Mandir" data-testid="temple-name" /></label>
              <label style={lbl}>Category
                <select value={catId} onChange={set('categoryId')} data-testid="temple-category">{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              </label>
              <label style={lbl}>Size<input value={f.size} onChange={set('size')} maxLength={80} placeholder="e.g. 4 x 2 ft" data-testid="temple-size" /></label>
              <label style={lbl}>Material<input value={f.material} onChange={set('material')} maxLength={80} placeholder="e.g. Corian" data-testid="temple-material" /></label>
              <label style={lbl}>Code<input value={f.code} onChange={set('code')} maxLength={40} data-testid="temple-code" /></label>
              <label style={lbl}>Price (₹)<input value={f.price} onChange={set('price')} inputMode="decimal" data-testid="temple-price" /></label>
            </div>
          </div>
          <label style={{ ...lbl, marginTop: 10 }}>Short description<textarea value={f.description} onChange={set('description')} maxLength={300} rows={2} data-testid="temple-description" /></label>
          <div style={{ marginTop: 10 }}>
            <strong style={{ fontSize: 13 }}>Colours (optional)</strong>
            {colours.map((c, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '6px 0' }}>
                <input type="color" value={c.hex} onChange={(e) => setColours(colours.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))} aria-label="Colour" />
                <input value={c.name} onChange={(e) => setColours(colours.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Colour name" maxLength={40} data-testid="temple-colour-name" />
                <button type="button" className="abtn small" onClick={() => setColours(colours.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
            {colours.length < 8 && <div><button type="button" className="abtn small" onClick={() => setColours([...colours, { name: '', hex: '#F2EBDD' }])} data-testid="temple-add-colour">+ Add colour</button></div>}
          </div>
          <div style={{ marginTop: 14 }}><button className="abtn primary" disabled={busy || f.name.trim().length < 2} data-testid="temple-save">{busy ? 'Adding…' : 'Add temple'}</button></div>
        </form>
      </div>
      <div style={card}>
        <h2>In {cats.find((c) => c.id === catId)?.name ?? 'this category'} now <span className="hint">· {mine.length}</span></h2>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }} data-testid="temple-list">
          {mine.map((t) => (
            <div key={t.id} style={{ width: 110, fontSize: 12 }} title={t.name}>
              <div style={{ width: 110, height: 110, borderRadius: 8, background: '#1b1d22', overflow: 'hidden' }}>{t.preview ? <img src={`/studio/catalogue/${t.preview}`} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : null}</div>
              <div style={{ marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.name}</div>
            </div>
          ))}
          {!mine.length && <span className="hint">Nothing here yet.</span>}
        </div>
      </div>
    </div></div>
  );
}
