// Showroom staff screens (auth.ts): the Google sign-in screen (the app opens here when nobody is signed in), the staff home
// (Start a new visitor + My history) and the end-of-visit lead score sheet (Hot / Warm / Cold).
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GOOGLE_CLIENT_ID, loadGsi, loadHistory, saveScore, signInWithCredential, suggestScore, useAuth, type HistVisitor, type Score, type Signals } from '../auth';
import { cacheEarlier } from '../earlierCache';
import type { Lead } from '../lead';
import { setCustomAssets } from '../loader';
import { firstName, useStore } from '../store';
import { skinName } from '../skin';
import { Logo } from './Logo';
import { StaffLogo } from './Staff';

export function SignIn() {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const btn = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  useEffect(() => {
    if (!online) return;
    let live = true;
    loadGsi().then((g) => {
      if (!live || !btn.current) return;
      g.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async (resp: { credential?: string }) => {
          if (!resp?.credential) { setErr('Sign-in failed. Please try again.'); return; }
          setBusy(true); setErr('');
          const e = await signInWithCredential(resp.credential);
          if (live) { setBusy(false); setErr(e ?? ''); }
        },
      });
      g.accounts.id.renderButton(btn.current, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
    }).catch(() => live && setErr('Could not load Google sign-in. Check the connection and try again.'));
    return () => { live = false; };
  }, [online]);
  return (
    <div className="scr pad signin" data-testid="signin-screen" data-screen="signin">
      <div className="signin-card">
        <Logo h={72} />
        {/* was: <h1>Showroom studio</h1><p className="sub">Sign in with your work Google account</p> */}
        <h1>{skinName() ?? '360Eye AI Studio'}</h1>
        <p className="sub" data-testid="signin-pitch">Sign in with Google to try 20 free AI designs</p>
        {online
          ? <div ref={btn} className="gsi-btn" data-testid="google-button" aria-busy={busy} />
          : <p className="sub signin-off" role="status" data-testid="signin-offline">Connect to the internet to sign in the first time.</p>}
        {busy && <p className="sub" role="status">Signing in…</p>}
        <p className="err" role={err ? 'alert' : undefined} data-testid="signin-error">{err}</p>
        <p className="signin-legal" data-testid="signin-legal"><a href="/privacy">Privacy</a><span aria-hidden="true">·</span><a href="/terms">Terms</a></p>
      </div>
    </div>
  );
}

const ago = (iso: string) => {
  const d = new Date(iso), m = (Date.now() - d.getTime()) / 60000;
  if (!isFinite(m)) return '';
  if (m < 1) return 'just now';
  if (m < 60) return `${Math.round(m)} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const donePics = (v: HistVisitor) => v.rooms.flatMap((r: any) => (Array.isArray(r?.generations) ? r.generations : []).filter((g: any) => g?.status === 'done' && g.resultUrl).map((g: any) => ({ url: g.resultUrl as string, at: String(g.createdAt ?? r.createdAt ?? '') , v: Number(g.version) || 0 })));
const thumbOf = (v: HistVisitor): string | null => {
  const pics = donePics(v).sort((a, b) => a.at.localeCompare(b.at) || a.v - b.v);
  return pics.at(-1)?.url ?? v.rooms.map((r: any) => r?.workUrl).filter(Boolean).at(-1) ?? null;
};

/** Reopen a visitor from My history: they become the current lead and their earlier work opens (the History sheet). */
function reopen(v: HistVisitor) {
  const s = useStore.getState();
  if (s.lead && s.lead.id !== String(v.lead.id)) { s.newVisitor(); setCustomAssets(null); }
  const l: Lead = { id: String(v.lead.id), name: v.lead.name ?? '', phone: v.lead.phone ?? '', email: v.lead.email ?? '', consent: true,
    createdAt: v.lead.createdAt ?? new Date().toISOString(), updatedAt: v.lead.updatedAt ?? new Date().toISOString(), room: '', choices: [] };
  if (l.phone && l.email) cacheEarlier(l.phone, l.email, v.rooms);
  useAuth.setState({ home: false, reopenEarlier: v.rooms.length > 0 });
  useStore.getState().setLead(l);   // the start screen (Upload image / History), as after the details form
  useStore.setState({ earlier: v.rooms });
}

export function StaffHome() {
  const user = useAuth((s) => s.user);
  const history = useAuth((s) => s.history);
  const loaded = useAuth((s) => s.historyLoaded);
  useEffect(() => { void loadHistory(); }, []);
  // was: const start = () => { useAuth.setState({ home: false }); useStore.getState().go('details'); };
  // GUEST ACCESS (item 7): a new visitor always starts empty (name, phone and email; never the staff member's own email)
  const start = () => { const st = useStore.getState(); if (st.lead) { st.newVisitor(); setCustomAssets(null); } useAuth.setState({ home: false }); useStore.getState().go('details'); };
  return (
    <div className="scr pad staff-home" data-testid="staff-home" data-screen="home">
      <div className="sh-top"><StaffLogo h={40} /></div>
      <h1>Hi {firstName(user?.name) || 'there'}</h1>
      <p className="sub">Showroom studio</p>
      <button className="btn pri sh-new" onClick={start} data-testid="new-visitor">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        Start a new visitor
      </button>
      <p className="lbl" style={{ marginTop: 20 }}>My history</p>
      <div className="sh-list" data-testid="my-history" aria-busy={!loaded && !history.length}>
        {history.length ? history.map((v) => {
          const pics = donePics(v).length, rooms = v.rooms.length, img = thumbOf(v), sc = v.lead.score;
          return (
            <button key={String(v.lead.id)} className="sh-row" onClick={() => reopen(v)} data-testid="history-item" data-lead={String(v.lead.id)}>
              {img ? <img src={img} alt="" loading="lazy" /> : <span className="sh-ph" aria-hidden="true">{(v.lead.name || '?').slice(0, 1).toUpperCase()}</span>}
              <span className="sh-t">
                <b>{v.lead.name || 'Visitor'}</b>
                <span>{v.lead.phone}{v.lead.phone ? ' · ' : ''}{ago(v.lead.updatedAt || v.lead.createdAt)}</span>
                <span>{rooms} {rooms === 1 ? 'room' : 'rooms'} · {pics} {pics === 1 ? 'version' : 'versions'}</span>
              </span>
              {sc && <span className={`score-tag ${sc}`} data-testid="history-score">{sc[0].toUpperCase() + sc.slice(1)}</span>}
            </button>
          );
        }) : <p className="sub sh-empty" data-testid="history-empty">{loaded || !navigator.onLine ? 'No visitors yet. Start a new visitor.' : 'Loading…'}</p>}
      </div>
    </div>
  );
}

/** What this visit did, for the suggested score. */
function visitSignals(): Signals {
  const s = useStore.getState();
  const vers = Object.values(s.versions ?? {}).reduce((n, l) => n + Math.max(0, (l?.length ?? 0) - 1), 0);
  const aiPics = Object.values(s.ai ?? {}).reduce((n, l) => n + (l?.length ?? 0), 0);
  const rooms = new Set([...Object.keys(s.versions ?? {}).filter((k) => (s.versions[k]?.length ?? 0) > 1), ...Object.keys(s.ai ?? {}).filter((k) => s.ai[k]?.length)]).size;
  return { versions: Math.max(vers, aiPics), rooms, kit: s.visit.kit, wa: s.visit.wa, returning: s.earlier.length > 0, minutes: (Date.now() - s.visit.at) / 60000 };
}

const CHIPS: { id: Score; label: string }[] = [{ id: 'hot', label: 'Hot' }, { id: 'warm', label: 'Warm' }, { id: 'cold', label: 'Cold' }];

/** End of visit: Hot / Warm / Cold (suggested one picked), an optional note, Save or Skip. Then the visitor is cleared. */
export function ScoreSheet() {
  const scoring = useAuth((s) => s.scoring);
  return scoring ? createPortal(<ScoreBody />, document.body) : null;
}
function ScoreBody() {
  const lead = useStore((s) => s.lead);
  const sig = useMemo(visitSignals, []);
  const sug = useMemo(() => suggestScore(sig), [sig]);
  const [pick, setPick] = useState<Score>(sug.score);
  const [note, setNote] = useState('');
  const done = () => window.dispatchEvent(new CustomEvent('eye:end-visit'));
  const save = () => {
    if (lead) saveScore({ leadId: lead.id, score: pick, ...(note.trim() ? { note: note.trim().slice(0, 1000) } : {}), suggested: sug.score, signals: { ...sig, minutes: Math.round(sig.minutes * 10) / 10, points: sug.points } });
    done();
  };
  const close = () => useAuth.setState({ scoring: false });
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return (
    <div className="score-layer" data-testid="score-layer">
      <div className="score-dim" onClick={close} />
      <div className="score-sheet" role="dialog" aria-modal="true" aria-label="How was this visit?" data-testid="score-sheet">
        <div className="sh"><b>How hot is {firstName(lead?.name) || 'this visitor'}?</b>
          <button className="x" onClick={close} aria-label="Back to the visit" data-testid="score-close">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <p className="sub score-sug" data-testid="score-suggested" data-score={sug.score}>Suggested: <b>{sug.score[0].toUpperCase() + sug.score.slice(1)}</b> · {sug.reason}</p>
        <div className="score-chips" role="group" aria-label="Lead score">
          {CHIPS.map((c) => (
            <button key={c.id} type="button" className={`score-chip ${c.id}${pick === c.id ? ' on' : ''}`} aria-pressed={pick === c.id} onClick={() => setPick(c.id)} data-testid={`score-${c.id}`}>
              {pick === c.id && <span aria-hidden="true">✓ </span>}{c.label}
            </button>
          ))}
        </div>
        <textarea className="score-note" placeholder="Note (optional)" aria-label="Note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} data-testid="score-note" />
        <div className="score-acts">
          <button className="btn sec" onClick={done} data-testid="score-skip">Skip</button>
          <button className="btn pri" onClick={save} data-testid="score-save">Save and finish</button>
        </div>
      </div>
    </div>
  );
}
