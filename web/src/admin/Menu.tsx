// A small dropdown for the admin bars: a trigger button and a panel under it.
// The panel stays mounted while closed (hidden), so work started inside it (e.g. Prepare for offline) keeps running.
// Closes on a click outside, on Escape (focus goes back to the trigger) and when an item calls close().
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Menu({ label, title, testId, className = '', panelClass = '', align = 'right', role = 'menu', caret = true, children }: {
  label: ReactNode;
  title?: string;
  testId: string;
  className?: string;
  panelClass?: string;
  align?: 'left' | 'right';
  role?: 'menu' | 'dialog';
  caret?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key); };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div className="menu" ref={wrap}>
      <button ref={trigger} className={`abtn menu-trigger ${className}`} aria-haspopup={role} aria-expanded={open} title={title}
        onClick={() => setOpen((o) => !o)} data-testid={testId}>
        {label}{caret && <span className="caret" aria-hidden="true">▾</span>}
      </button>
      <div className={`menu-panel ${align} ${panelClass}`} role={role} hidden={!open} data-testid={`${testId}-panel`}>
        {children(close)}
      </div>
    </div>
  );
}
