// A picture full screen: whole (contain), centred on black. Close: the button, Esc, or a tap anywhere.
// Phones: two fingers zoom in (up to 4x) and one finger moves the zoomed picture; a tap at 1x closes, a double tap resets.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function Lightbox({ src, alt = 'AI picture', onClose }: { src: string; alt?: string; onClose(): void }) {
  const [v, setV] = useState({ z: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef<{ d: number; z: number; x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    closeBtn.current?.focus();
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const centre = () => {
    const a = [...pts.current.values()];
    return { a, cx: a.reduce((s, p) => s + p.x, 0) / a.length, cy: a.reduce((s, p) => s + p.y, 0) / a.length };
  };
  const start = () => {
    const { a, cx, cy } = centre();
    const d = a.length > 1 ? Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1 : 1;
    g.current = { d, z: v.z, x: v.x, y: v.y, cx, cy, moved: g.current?.moved ?? false };
  };
  const down = (e: React.PointerEvent) => { pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.current.size === 1) g.current = null; start(); };
  const move = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId) || !g.current) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = g.current, { a, cx, cy } = centre();
    if (Math.hypot(cx - s.cx, cy - s.cy) > 6 || a.length > 1) s.moved = true;
    const z = a.length > 1 ? Math.min(4, Math.max(1, (s.z * Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y)) / s.d)) : s.z;
    setV(z === 1 ? { z: 1, x: 0, y: 0 } : { z, x: s.x + cx - s.cx, y: s.y + cy - s.cy });
  };
  const up = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size) { start(); return; }
    const moved = g.current?.moved;
    g.current = null;
    if (!moved && v.z === 1) onClose();   // a plain tap closes
  };
  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="AI picture, full screen" data-testid="lightbox"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={(e) => { pts.current.delete(e.pointerId); g.current = null; }}
      onDoubleClick={() => setV({ z: 1, x: 0, y: 0 })}>
      <img src={src} alt={alt} draggable={false} style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.z})` }} data-testid="lightbox-img" />
      <button ref={closeBtn} type="button" className="lb-x" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={onClose} aria-label="Close" data-testid="lightbox-close">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      </button>
    </div>,
    document.body,
  );
}
