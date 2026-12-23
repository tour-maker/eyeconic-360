// Start-screen card "Upload your photo" (a PDF brochure page still works through the hidden input).
// The room opens in this browser. A photo is also copied to our server for the visitor's history (saveOriginal); a PDF brochure is never uploaded.
import { savePhoto } from '../session';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { saveOriginal } from '../aiClient';
import { checkFile, cropCanvas, makeCustomAssets, openPdf, photoToCanvas, type Kind, type PdfDoc } from '../custom';
import { setCustomAssets } from '../loader';
import { useStore } from '../store';
import { Ic } from './Flow';
// DISABLED: Budget step — the naming sheet no longer asks for a budget
// import { BudgetPick } from './Budget';
// DISABLED: Interior Design Style — no theme chips on upload
// import { THEMES } from '../../db/restyle.mjs';

type Rect = { x: number; y: number; w: number; h: number }; // fractions of the page

/** The uploaded photos open as rooms custom, custom-2, … (also used by the Start screen's Showroom demo, ShowroomDemo.tsx). */
export async function openRooms(canvases: HTMLCanvasElement[], names: string[]) {
  const list = [];
  for (let i = 0; i < canvases.length; i++) {
    const id = i ? `custom-${i + 1}` : 'custom';
    const t = document.createElement('canvas'), k = 120 / Math.max(canvases[i].width, canvases[i].height);
    t.width = Math.round(canvases[i].width * k); t.height = Math.round(canvases[i].height * k);
    t.getContext('2d')!.drawImage(canvases[i], 0, 0, t.width, t.height);
    setCustomAssets(await makeCustomAssets(canvases[i], names[i], id), id);
    const lid = useStore.getState().lead?.id; if (lid) void savePhoto(lid, id, canvases[i]);   // kept for a page reload
    list.push({ id, name: names[i], thumb: t.toDataURL('image/jpeg', 0.8) });
  }
  useStore.getState().openCustoms(list);
  return list;
}

/** A photo file opened as ONE room, the same way as an upload (a copy for the visitor's history, then the room). */
export async function openPhotoFile(file: File, name: string) {
  const l = useStore.getState().lead;
  if (l) void saveOriginal(l, file, 'custom');   // a copy for the visitor's history (best effort)
  return openRooms([await photoToCanvas(file)], [name]);
}

// GUEST ACCESS: the guest home's "Try the demo room": one wide (16:9) modern Indian living room (public/demo/living-wide.jpg,
// made once with Meta Muse from Floor master 1), opened exactly like an upload (a copy on the server, so the AI can use it).
export const DEMO_ROOM_SRC = '/demo/living-wide.jpg';
export function DemoRoomCard() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const blob = await (await fetch(DEMO_ROOM_SRC)).blob();
      await openPhotoFile(new File([blob], 'demo-living-room.jpg', { type: 'image/jpeg' }), 'Living room');
    } catch { setError('Could not open the demo room. Check the connection and try again.'); }
    finally { setBusy(false); }
  };
  return (
    <>
      <button className="choice guest-demo" onClick={() => void open()} disabled={busy} aria-busy={busy} data-testid="guest-demo">
        <img src={DEMO_ROOM_SRC} alt="A modern living room" width={1600} height={900} />
        <div className="tx"><b>Try the demo room</b><p className="sub">{busy ? 'Opening the room…' : 'Redesign this living room with AI'}</p></div>
      </button>
      {error && <p className="err" role="alert" data-testid="guest-demo-error">{error}</p>}
    </>
  );
}

// was: export function CustomCard() {
export function CustomCard({ title = 'Upload image', sub }: { title?: string; sub?: string } = {}) {
  const openCustom = useStore((s) => s.openCustom);
  const photoRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PdfDoc | null>(null);

  const [named, setNamed] = useState<HTMLCanvasElement[] | null>(null);
  const open = async (canvas: HTMLCanvasElement, name: string) => {
    setCustomAssets(await makeCustomAssets(canvas, name));
    openCustom(name);
  };
  /** every photo becomes its own room: custom, custom-2, … with the visitor's names */
  const openAll = async (canvases: HTMLCanvasElement[], names: string[], theme: string) => {
    setBusy('Opening your photos');
    try {
      const list = await openRooms(canvases, names);
      setNamed(null);
      if (theme) useStore.setState({ themeFor: Object.fromEntries(list.map((r) => [r.id, theme])) });
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  const onPhotos = async (files: File[]) => {
    if (!files.length) return;
    setError(null);
    for (const f of files) { const problem = checkFile(f, 'photo'); if (problem) return setError(problem); }
    const l = useStore.getState().lead;
    if (l) files.slice(0, 8).forEach((f, i) => void saveOriginal(l, f, i ? `custom-${i + 1}` : 'custom'));   // a copy for the visitor's history (best effort)
    setBusy(files.length > 1 ? 'Opening your photos' : 'Opening your photo');
    try {
      const list: HTMLCanvasElement[] = [];
      for (const f of files.slice(0, 8)) list.push(await photoToCanvas(f));
      // one photo opens at once; the naming sheet is only for several photos, where names tell them apart
      if (list.length === 1) { useStore.setState({ budget: null }); await openAll(list, ['My room'], ''); }
      else setNamed(list);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      if (photoRef.current) photoRef.current.value = '';
    }
  };

  const onFile = async (kind: Kind, file: File | undefined) => {
    if (!file) return;
    setError(null);
    const problem = checkFile(file, kind);
    if (problem) return setError(problem);
    setBusy(kind === 'pdf' ? 'Opening your brochure' : 'Opening your photo');
    try {
      if (kind === 'photo') { const l = useStore.getState().lead; if (l) void saveOriginal(l, file, 'custom'); await open(await photoToCanvas(file), 'Your photo'); }
      else setPdf(await openPdf(file));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      if (photoRef.current) photoRef.current.value = '';
      if (pdfRef.current) pdfRef.current.value = '';
    }
  };

  return (
    <>
      <button className="choice" onClick={() => photoRef.current?.click()} disabled={!!busy} data-testid="custom-card">
        <div className="upl" data-testid="upload-photo"><Ic n="up" s={30} /></div>
        {/* was: <b>Upload your photo</b> (renamed for the staff flow) */}
        {/* was: <div className="tx"><b>Upload image</b><p className="sub">{busy ?? 'A copy is saved to your history'}</p></div> */}
        <div className="tx"><b>{title}</b><p className="sub">{busy ?? sub ?? 'A copy is saved to your history'}</p></div>
      </button>
      {error && <p className="err" role="alert" data-testid="custom-error">{error}</p>}
      <input ref={photoRef} type="file" hidden accept="image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif" multiple onChange={(e) => onPhotos([...(e.target.files ?? [])])} data-testid="file-photo" />
      {/* brochures: not offered on the start screen any more (kept for links and tests) */}
      <input ref={pdfRef} type="file" hidden accept="application/pdf,.pdf" onChange={(e) => onFile('pdf', e.target.files?.[0])} data-testid="file-pdf" />
      {named && createPortal(<NameRooms photos={named} busy={!!busy} onClose={() => setNamed(null)} onUse={(names, theme) => openAll(named, names, theme)} />, document.getElementById('app') ?? document.body)}
      {pdf && createPortal(<PdfPicker doc={pdf} onClose={() => setPdf(null)} onUse={async (c) => { setPdf(null); await open(c, 'Your brochure'); }} />, document.body)}
    </>
  );
}

const QUICK = ['Living room', 'Bedroom', 'Master bedroom', 'Kitchen', 'Bathroom', 'Office', 'Balcony', 'Other'];
const slug = (q: string) => q.toLowerCase().replace(/ /g, '-');

/** Same name more than once gets numbers: Bedroom 1, Bedroom 2 (a name used once stays as it is). */
export function uniqueNames(names: string[]) {
  const base = names.map((n, i) => n.trim() || `Room ${i + 1}`);
  const total: Record<string, number> = {}, seen: Record<string, number> = {};
  for (const b of base) total[b.toLowerCase()] = (total[b.toLowerCase()] ?? 0) + 1;
  return base.map((b) => {
    const k = b.toLowerCase();
    seen[k] = (seen[k] ?? 0) + 1;
    return total[k] > 1 ? `${b} ${seen[k]}` : b;
  });
}

/** After upload: one row per photo with tap-to-pick room names (Other = type a name). "Select several" names many photos
 *  at once. Then the rooms open (DISABLED: Budget step — the budget is no longer asked; High = every option is shown). */
function NameRooms({ photos, busy, onClose, onUse }: { photos: HTMLCanvasElement[]; busy: boolean; onClose(): void; onUse(names: string[], theme: string): void }) {
  const [srcs] = useState(() => photos.map((c) => { const t = document.createElement('canvas'), k = 200 / Math.max(c.width, c.height); t.width = c.width * k; t.height = c.height * k; t.getContext('2d')!.drawImage(c, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', 0.8); }));
  const [names, setNames] = useState(() => photos.map((_, i) => `Room ${i + 1}`));
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  // DISABLED: Budget step — the budget was picked here; now Continue clears it (no budget = no limit, every option shows;
  // the lead and the PDF kit then say "To be discussed" instead of a budget the visitor never chose)
  // const budget = useStore((s) => s.budget);
  // const setBudget = useStore((s) => s.setBudget);
  // DISABLED: Interior Design Style — default was 'modern'; '' = No theme, so no theme picture is made
  // const [theme, setTheme] = useState('modern');
  const [theme] = useState('');
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const set = (i: number, v: string) => setNames((n) => n.map((x, j) => (j === i ? v : x)));
  const choose = (list: number[], q: string) => {
    if (q === 'Other') { setNames((n) => n.map((x, j) => (list.includes(j) && (QUICK.includes(x) || /^Room \d+$/.test(x)) ? '' : x))); window.setTimeout(() => inputs.current[list[0]]?.focus(), 0); return; }
    setNames((n) => n.map((x, j) => (list.includes(j) ? q : x)));
  };
  const toggle = (i: number) => setPicked((p) => { const n = new Set(p); if (!n.delete(i)) n.add(i); return n; });
  const final = uniqueNames(names);
  const many = photos.length > 1;
  return (
    <div className="layer">
      <div className="dim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Name your rooms" data-testid="name-rooms" style={{ maxHeight: '92%', display: 'flex', flexDirection: 'column' }}>
        <div className="sh"><b>Name your {many ? 'rooms' : 'room'}</b><button className="x" onClick={onClose} aria-label="Close"><Ic n="x" s={16} /></button></div>
        {many && (
          <div className="names-bar">
            <button className={`chipbtn${selecting ? ' on' : ''}`} onClick={() => { setSelecting(!selecting); setPicked(new Set()); }} aria-pressed={selecting} data-testid="names-select">{selecting ? 'Done' : 'Select several'}</button>
            {selecting && <>
              <span className="hint" data-testid="names-picked">{picked.size} selected</span>
              <button className="chipbtn" onClick={() => setPicked(picked.size === photos.length ? new Set() : new Set(photos.map((_, i) => i)))} data-testid="names-all">{picked.size === photos.length ? 'None' : 'All'}</button>
            </>}
          </div>
        )}
        {selecting && (
          <div className="chips bulk" data-testid="names-bulk">
            {QUICK.map((q) => <button key={q} disabled={!picked.size} onClick={() => choose([...picked].sort((a, b) => a - b), q)} data-testid={`bulk-${slug(q)}`}>{q}</button>)}
          </div>
        )}
        <div className="names">
          {photos.map((_, i) => (
            <div className={`nr${selecting && picked.has(i) ? ' picked' : ''}`} key={i} data-testid={`name-row-${i}`}>
              {selecting
                ? <label className="npick"><input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} aria-label={`Select photo ${i + 1}`} data-testid={`name-pick-${i}`} /><img src={srcs[i]} alt="" /></label>
                : <img src={srcs[i]} alt="" />}
              <div className="nf">
                <div className="chips">{QUICK.map((q) => <button key={q} className={(q === 'Other' ? names[i] !== '' && !QUICK.includes(names[i]) && !/^Room \d+$/.test(names[i]) : names[i] === q) ? 'on' : ''} onClick={() => choose([i], q)} data-testid={`name-${i}-${slug(q)}`}>{q}</button>)}</div>
                <input ref={(el) => { inputs.current[i] = el; }} value={names[i]} maxLength={40} onChange={(e) => set(i, e.target.value)} aria-label={`Name of photo ${i + 1}`} placeholder="Type a name, e.g. Guest bedroom" data-testid={`name-${i}`} />
                {final[i] !== (names[i].trim() || final[i]) && <small className="hint" data-testid={`name-final-${i}`}>Will be “{final[i]}”</small>}
              </div>
            </div>
          ))}
        </div>
        <div className="names-budget">{/* DISABLED: Budget step — was: <BudgetPick value={budget} onPick={setBudget} /> */}
          {/* DISABLED: Interior Design Style — theme chips on the Name your rooms sheet
          <p className="lbl">Theme</p>
          <div className="chips bulk" role="radiogroup" aria-label="Theme" data-testid="names-theme">
            {[...THEMES, { id: '', name: 'No theme' }].map((t) => <button key={t.id} type="button" role="radio" aria-checked={theme === t.id} className={theme === t.id ? 'on' : ''} onClick={() => setTheme(t.id)} data-testid={`upload-theme-${t.id || 'none'}`}>{t.name}</button>)}
          </div>
          */}
        </div>
        <p className="note" style={{ margin: '0 0 10px' }}>A copy of your photos is saved to your history. A brochure page is not uploaded.</p>
        {/* DISABLED: Budget step — Continue sets High (every option); was: onClick={() => onUse(final, theme)} */}
        <button className="btn pri" disabled={busy} onClick={() => { useStore.setState({ budget: null }); onUse(final, theme); }} data-testid="names-continue">{busy ? 'Opening…' : 'Continue'}</button>
      </div>
    </div>
  );
}

function PdfPicker({ doc, onClose, onUse }: { doc: PdfDoc; onClose(): void; onUse(c: HTMLCanvasElement): void }) {
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [page, setPage] = useState<HTMLCanvasElement | null>(null);
  const [loading, setLoading] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      for (let n = 1; n <= doc.pages && live; n++) {
        const c = await doc.render(n, 360);
        const url = c.toDataURL('image/jpeg', 0.82);
        if (live) setThumbs((t) => [...t, url]);
      }
    })();
    return () => { live = false; };
  }, [doc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pick = async (n: number) => {
    setLoading(n);
    try {
      setPage(await doc.render(n, 2400));
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet pdf-sheet" role="dialog" aria-modal="true" aria-label="Choose a page" onClick={(e) => e.stopPropagation()} data-testid="pdf-picker">
        <button className="icon-btn close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </button>
        {!page ? (
          <>
            <header className="sheet-head">
              <p className="eyebrow">Your brochure · {doc.pages} {doc.pages === 1 ? 'page' : 'pages'}</p>
              <h2 className="display">Choose a page</h2>
              <p className="meta">Tap the page with the room you want to design. Your file stays on this device.</p>
            </header>
            <div className="page-grid">
              {Array.from({ length: doc.pages }, (_, i) => (
                <button key={i} className="page-thumb" onClick={() => pick(i + 1)} disabled={!thumbs[i] || loading !== null} data-testid={`pdf-page-${i + 1}`}>
                  {thumbs[i] ? <img src={thumbs[i]} alt={`Page ${i + 1}`} /> : <span className="page-wait" />}
                  <span className="meta">{loading === i + 1 ? 'Opening' : `Page ${i + 1}`}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <Cropper page={page} onBack={() => setPage(null)} onUse={(r) => onUse(cropCanvas(page, { x: r.x * page.width, y: r.y * page.height, w: r.w * page.width, h: r.h * page.height }))} />
        )}
      </div>
    </div>
  );
}

/** Drag the frame (or its corners) around the room picture on the page. */
function Cropper({ page, onBack, onUse }: { page: HTMLCanvasElement; onBack(): void; onUse(r: Rect): void }) {
  const [src] = useState(() => page.toDataURL('image/jpeg', 0.9));
  const [r, setR] = useState<Rect>({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
  const box = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: string; sx: number; sy: number; r: Rect } | null>(null);
  // show the whole page inside the sheet: fit the available width and a screen-friendly height
  const [fit, setFit] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const update = () => {
      const maxW = el.clientWidth - 48; // room for the corner handles
      const maxH = Math.max(240, Math.min(window.innerHeight * 0.56, window.innerHeight - 300));
      const k = Math.min(maxW / page.width, maxH / page.height);
      setFit({ w: Math.floor(page.width * k), h: Math.floor(page.height * k) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [page]);
  const MIN = 0.08;
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

  const down = (mode: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, r };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !box.current) return;
    const b = box.current.getBoundingClientRect();
    const dx = (e.clientX - d.sx) / b.width, dy = (e.clientY - d.sy) / b.height;
    const o = d.r;
    let { x, y, w, h } = o;
    if (d.mode === 'move') {
      x = clamp(o.x + dx, 0, 1 - o.w);
      y = clamp(o.y + dy, 0, 1 - o.h);
    } else {
      if (d.mode.includes('w')) { x = clamp(o.x + dx, 0, o.x + o.w - MIN); w = o.x + o.w - x; }
      if (d.mode.includes('e')) w = clamp(o.w + dx, MIN, 1 - o.x);
      if (d.mode.includes('n')) { y = clamp(o.y + dy, 0, o.y + o.h - MIN); h = o.y + o.h - y; }
      if (d.mode.includes('s')) h = clamp(o.h + dy, MIN, 1 - o.y);
    }
    setR({ x, y, w, h });
  };
  const up = () => { drag.current = null; };
  const pct = (v: number) => `${v * 100}%`;

  return (
    <>
      <header className="sheet-head compact">
        <h2>Frame the room picture</h2>
        <p className="meta">Drag the frame or its corners around the room you want. If the page is one photo, use the whole page.</p>
      </header>
      <div className="crop-wrap" ref={wrap}>
        <div className="crop-box" ref={box} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="crop-box" style={fit ? { width: fit.w, height: fit.h } : { visibility: 'hidden' }}>
          <img src={src} alt="Brochure page" draggable={false} />
          <div className="crop-shade" aria-hidden="true"><div style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }} /></div>
          <div className="crop-rect" style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }} onPointerDown={down('move')} data-testid="crop-rect">
            {['nw', 'ne', 'sw', 'se'].map((c) => (
              <span key={c} className={`crop-handle ${c}`} onPointerDown={down(c)} data-testid={`crop-${c}`} />
            ))}
          </div>
        </div>
      </div>
      <div className="sheet-actions row">
        <button className="btn" onClick={onBack}>Other page</button>
        <button className="btn" onClick={() => onUse({ x: 0, y: 0, w: 1, h: 1 })} data-testid="use-page">Use whole page</button>
        <button className="btn primary" onClick={() => onUse(r)} data-testid="use-crop">Use this area</button>
      </div>
    </>
  );
}
