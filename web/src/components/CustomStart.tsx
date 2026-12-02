// Welcome-screen card "Use your own": a phone photo, or a page of a PDF brochure (pick a page, then crop the room).
// Everything happens in this browser; the file is never uploaded.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { checkFile, cropCanvas, makeCustomAssets, openPdf, photoToCanvas, type Kind, type PdfDoc } from '../custom';
import { setCustomAssets } from '../loader';
import { useStore } from '../store';

type Rect = { x: number; y: number; w: number; h: number }; // fractions of the page

export function CustomCard() {
  const openCustom = useStore((s) => s.openCustom);
  const photoRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PdfDoc | null>(null);

  const open = async (canvas: HTMLCanvasElement, name: string) => {
    setCustomAssets(await makeCustomAssets(canvas, name));
    openCustom(name);
  };

  const onFile = async (kind: Kind, file: File | undefined) => {
    if (!file) return;
    setError(null);
    const problem = checkFile(file, kind);
    if (problem) return setError(problem);
    setBusy(kind === 'pdf' ? 'Opening your brochure' : 'Opening your photo');
    try {
      if (kind === 'photo') await open(await photoToCanvas(file), 'Your photo');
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
    <div className="room-card custom-card" data-testid="custom-card">
      <div className="custom-face">
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
          <path d="M4 7h3l2-2h6l2 2h3v12H4zM12 16.5a4 4 0 100-8 4 4 0 000 8z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
        <p className="custom-lead">A phone photo of your room, or a page from a brochure.</p>
        <div className="custom-actions">
          <button className="btn" onClick={() => photoRef.current?.click()} disabled={!!busy} data-testid="upload-photo">Upload a photo</button>
          <button className="btn" onClick={() => pdfRef.current?.click()} disabled={!!busy} data-testid="upload-pdf">Upload a brochure</button>
        </div>
        <input ref={photoRef} type="file" hidden accept="image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif" onChange={(e) => onFile('photo', e.target.files?.[0])} data-testid="file-photo" />
        <input ref={pdfRef} type="file" hidden accept="application/pdf,.pdf" onChange={(e) => onFile('pdf', e.target.files?.[0])} data-testid="file-pdf" />
        {busy && <p className="meta" role="status">{busy}</p>}
        {error && <p className="custom-error" role="alert" data-testid="custom-error">{error}</p>}
      </div>
      <span className="room-card-text">
        <span className="room-card-name">Use your own</span>
        <span className="meta">Your file stays on this device</span>
      </span>
      {pdf && createPortal(<PdfPicker doc={pdf} onClose={() => setPdf(null)} onUse={async (c) => { setPdf(null); await open(c, 'Your brochure'); }} />, document.body)}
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
