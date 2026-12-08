// A "⋯" actions menu for one row or card (Leads). The panel is drawn in a portal with fixed position, so a scrolling
// table or a card never clips it, and it is kept inside the screen (opens upwards near the bottom).
// Closes on a click outside, Escape (focus back to the trigger), scrolling, resizing and after an item runs.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

export interface ActionItem {
  label: string;
  testId?: string;
  /** a link (tel:, mailto:, https://wa.me/...) instead of a button */
  href?: string;
  onClick?(): void;
  danger?: boolean;
  disabled?: boolean;
  hidden?: boolean;
}

export function ActionMenu({ items, label = 'More actions', testId = 'row-menu', text = '⋯', className = '' }: { items: ActionItem[]; label?: string; testId?: string; text?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !btn.current || !panel.current) return;
    const b = btn.current.getBoundingClientRect(), p = panel.current.getBoundingClientRect();
    const right = Math.max(8, innerWidth - b.right);
    const below = b.bottom + 4 + p.height <= innerHeight - 8;
    setPos({ right, left: 'auto', top: below ? b.bottom + 4 : Math.max(8, b.top - 4 - p.height), maxWidth: innerWidth - 16 });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { const t = e.target as Node; if (!panel.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    const away = (e: Event) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away);
    };
  }, [open]);
  const shown = items.filter((x) => !x.hidden);
  return (
    <>
      <button ref={btn} type="button" className={`abtn act-trigger ${className}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} data-testid={testId}
        onClick={(e) => { e.stopPropagation(); setPos({ visibility: 'hidden' }); setOpen((o) => !o); }} onKeyDown={(e) => e.stopPropagation()}>
        {text}
      </button>
      {open && createPortal(
        // clicks inside the panel must not reach the row (React events bubble through portals)
        <div ref={panel} className="act-panel" role="menu" style={pos} data-testid={`${testId}-panel`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {shown.map((x) => x.href
            ? <a key={x.label} role="menuitem" className={`act-item${x.danger ? ' danger' : ''}`} href={x.href} target={x.href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer" data-testid={x.testId} onClick={() => setOpen(false)}>{x.label}</a>
            : <button key={x.label} type="button" role="menuitem" className={`act-item${x.danger ? ' danger' : ''}`} disabled={x.disabled} data-testid={x.testId} onClick={() => { setOpen(false); x.onClick?.(); }}>{x.label}</button>)}
        </div>,
        document.body,
      )}
    </>
  );
}

/** true while the screen is at most `px` wide */
export function useNarrow(px = 700) {
  const q = `(max-width: ${px}px)`;
  const [on, setOn] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}
