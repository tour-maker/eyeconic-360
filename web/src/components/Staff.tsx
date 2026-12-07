// Staff entry: hold the logo (~1.2 s; mouse, touch or pen; or hold Enter/Space on it) -> PIN pad, checked on the server.
// In staff mode the same hold opens a small staff menu with "Leave staff mode".
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Logo } from './Logo';
import { enterPin, leaveStaff, pinSetUp, staffByAdmin, useStaff } from '../staff';

const HOLD_MS = 1200;

export function StaffLogo(props: { h?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const t = useRef(0);
  const at = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => { window.clearTimeout(t.current); t.current = 0; at.current = null; };
  const start = (x = 0, y = 0) => { cancel(); at.current = { x, y }; t.current = window.setTimeout(() => { t.current = 0; setOpen(true); }, HOLD_MS); };
  useEffect(() => cancel, []);
  return (
    <>
      <span className="logo-hold" tabIndex={0} aria-label="360Eye" data-testid="staff-logo"
        onPointerDown={(e) => { if (e.button === 0) start(e.clientX, e.clientY); }}
        onPointerMove={(e) => { const a = at.current; if (a && Math.hypot(e.clientX - a.x, e.clientY - a.y) > 12) cancel(); }}
        onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start(); } }}
        onKeyUp={cancel}>
        <Logo {...props} />
      </span>
      {open && <StaffSheet onClose={() => setOpen(false)} />}
    </>
  );
}

function StaffSheet({ onClose }: { onClose(): void }) {
  const staff = useStaff();
  const [setUp, setSetUp] = useState<boolean | null | undefined>(undefined);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!staff) pinSetUp().then(setSetUp); }, [staff]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); }
      else if (!staff && /^\d$/.test(e.key)) add(e.key);
      else if (!staff && e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (!staff && e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) void submit();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const add = (d: string) => { setErr(''); setPin((p) => (p.length < 12 ? p + d : p)); };
  async function submit() {
    if (!pin || busy) return;
    setBusy(true);
    const r = await enterPin(pin);
    setBusy(false);
    if (r.ok) { onClose(); return; }
    setPin(''); setErr(r.error);
    if (r.code === 'unset') setSetUp(false);
  }
  const host = document.getElementById('app') ?? document.body;
  return createPortal(
    <div className="layer" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-testid="staff-layer">
      <div className="sheet" role="dialog" aria-label={staff ? 'Staff mode' : 'Staff PIN'} data-testid="staff-sheet">
        <div className="sh"><b>{staff ? 'Staff mode' : 'Staff PIN'}</b>
          <button className="x" onClick={onClose} aria-label="Close" data-testid="staff-close"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg></button></div>
        {staff ? (
          <>
            <p className="sub" data-testid="staff-on">Staff buttons are showing on this device{staffByAdmin() ? ' (an admin is logged in)' : ''}.</p>
            {staffByAdmin()
              ? <p className="note">Log out of the admin to hide them.</p>
              : <button className="btn sec" style={{ marginTop: 12 }} onClick={() => { leaveStaff(); onClose(); }} data-testid="staff-leave">Leave staff mode</button>}
          </>
        ) : setUp === false ? (
          <p className="sub" data-testid="staff-unset">Staff PIN not set up. An admin login on this device also turns on staff mode.</p>
        ) : (
          <>
            <p className="sub">For 360Eye staff. Enter the PIN.</p>
            <div className="pindots" aria-label={`${pin.length} digits entered`} data-testid="staff-dots">{[...pin].map((_, i) => <i key={i} />)}</div>
            <p className="err" role={err ? 'alert' : undefined} data-testid="staff-error">{err}</p>
            <div className="pinpad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => add(d)} disabled={busy} data-testid={`pin-${d}`}>{d}</button>)}
              <button onClick={() => setPin((p) => p.slice(0, -1))} disabled={busy} aria-label="Delete" data-testid="pin-del">⌫</button>
              <button onClick={() => add('0')} disabled={busy} data-testid="pin-0">0</button>
              <button onClick={() => void submit()} disabled={busy || !pin} aria-label="Enter" data-testid="pin-ok">OK</button>
            </div>
          </>
        )}
      </div>
    </div>,
    host,
  );
}
