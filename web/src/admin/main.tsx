// 360Eye Studio admin: login, then the Dataset canvas, Leads and Staff (Patches / Room pipeline are DISABLED: Admin clean-up).
import '@xyflow/react/dist/style.css';
import './admin.css';
import { AdminGuide } from './AdminGuide';
import '../skins/neu-admin.css';
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Dataset } from '../types';
import { api, setTarget, staffApi, ROLE_NAME, type AdminUser, type HistoryPerson, type StaffUser, type Storage } from './api';
import { StaffView } from './StaffView';
import { HistoryView } from './HistoryView';
import { authFetch } from '../authFetch';
import { ShowroomsView, saveConfigFlow, type Editing } from './ShowroomsView';
import { UsersView } from './UsersView';
import { AddTemple } from './AddTemple';
import { PdfImport } from './PdfImport';
import { useDialog } from './Dialog';
import { DatasetView } from './DatasetView';
import { LeadsView } from './LeadsView';
import { Menu } from './Menu';
import { OfflineButton } from './OfflineButton';
import { Logo } from '../components/Logo';
import { adminSkinFor, adminSkinFromCache, skinName } from '../skin';
// DISABLED: Admin clean-up (Patches + Room pipeline tabs are off, see DISABLED_FEATURES.md)
// import { PipelineView } from './PipelineView';
// import { RoomPipelineView } from './RoomPipelineView';

/** the models in db/providers (a model shows to the server only when its key is set) */
const AI_MODELS: Record<string, string> = { muse: 'Meta Muse', 'nano-banana-2': 'Nano Banana 2', grok: 'Grok (Higgsfield)' };

/** where a save goes (tooltip of the save status chip) */
const STORAGE_TEXT: Record<Storage, string> = {
  local: 'Saves go to the database',
  github: 'Saves go to GitHub main',
  readonly: 'Read only on the live site',
};

// DISABLED: Admin clean-up (Download JSON)
// /** the dataset as a dataset.json download */
// function download(d: Dataset) {
//   const a = document.createElement('a');
//   a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2) + '\n'], { type: 'application/json' }));
//   a.download = 'dataset.json';
//   a.click();
// }

/** true while the window is at most `px` wide (the compact phone / tablet header) */
function useNarrow(px = 900) {
  const q = `(max-width: ${px}px)`;
  const [on, setOn] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const ch = () => setOn(m.matches);
    ch(); m.addEventListener('change', ch);
    return () => m.removeEventListener('change', ch);
  }, [q]);
  return on;
}

// Google sign-in for the admin panel: same Client ID, same POST /api/auth/google + eye_staff session as the studio.
// Admin / Super admin go straight in; Staff are refused here (they use the studio); unknown = "Not allowed".
const GOOGLE_CLIENT_ID = '1073758307060-ilmob1ql8dcpq9qp10tpqsn1evs9qodt.apps.googleusercontent.com';
let gsiLoad: Promise<any> | null = null;
const loadGsi = () => (gsiLoad ??= new Promise((res, rej) => {
  const w = window as any;
  if (w.google?.accounts?.id) return res(w.google);
  const el = document.createElement('script');
  el.src = 'https://accounts.google.com/gsi/client'; el.async = true;
  el.onload = () => (w.google?.accounts?.id ? res(w.google) : rej(new Error('gsi')));
  el.onerror = () => { gsiLoad = null; rej(new Error('gsi')); };
  document.head.appendChild(el);
}));

function GoogleLogin() {
  const box = useRef<HTMLDivElement>(null);
  const [msg, setMsg] = useState<{ text: string; staff?: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    loadGsi().then((g) => {
      if (!live || !box.current) return;
      g.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: async (r: { credential?: string }) => {
        setMsg(null);
        const res = await authFetch('google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: r.credential ?? '' }) }).catch(() => null);
        const out = await res?.json().catch(() => ({})) ?? {};
        if (!res) return setMsg({ text: 'No connection. Please try again.' });
        if (res.status === 403) return setMsg({ text: 'Not allowed, ask your admin.' });
        if (!res.ok) return setMsg({ text: out.error || 'Sign-in failed. Please try again.' });
        if (out.user?.role === 'admin' || out.user?.role === 'super') { location.reload(); return; }
        // GUEST ACCESS: an account with no role is a guest now (no longer a 403): still never the admin panel
        if (out.user?.role === 'guest') return setMsg({ text: 'Not allowed, ask your admin.', staff: true });
        // a workspace owner or editor is 'staff' to the studio, but has their own workspace admin
        if ((await api.session().catch(() => null))?.ok) { location.reload(); return; }
        setMsg({ text: "Staff can't open the admin panel.", staff: true });
      } });
      g.accounts.id.renderButton(box.current, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
    }).catch(() => live && setMsg({ text: 'Google sign-in could not load. Check the connection, or use the password.' }));
    return () => { live = false; };
  }, []);
  return (
    <div className="g-login" data-testid="admin-google">
      <div ref={box} className="g-btn" />
      {msg && <p className="error" role="alert" data-testid="admin-google-error">{msg.text}{msg.staff && <> <a href="/" data-testid="admin-back-studio">Back to the studio</a></>}</p>}
    </div>
  );
}

function Login({ onDone, withEmail = false }: { onDone(s: Storage, ai: boolean): void; withEmail?: boolean }) {
  const [pw, setPw] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // the old password login, now a small fallback (workspace email logins, FEATURE_SHOWROOMS, keep the form first)
  const [usePw, setUsePw] = useState(withEmail);
  // withEmail is learned from /api/admin/config, which can answer after this screen first shows: switch to the email form then
  useEffect(() => { if (withEmail) setUsePw(true); }, [withEmail]);
  if (!usePw) return (
    <div className="login">
      <div className="login-card">
        <Logo h={58} mono />
        <h1>360Eye Studio admin</h1>
        <p className="sub">Admins sign in with their Google account.</p>
        <GoogleLogin />
        <button type="button" className="link-btn" onClick={() => setUsePw(true)} data-testid="use-password">Use password instead</button>
      </div>
    </div>
  );
  return (
    <div className="login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const r = withEmail && email.trim() ? await api.loginEmail(email.trim(), pw) : await api.login(pw);
            onDone(r.storage, !!r.ai);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Logo h={58} mono />
        <h1>360Eye Studio admin</h1>
        {withEmail && <><GoogleLogin /><p className="sub">or use email and password</p></>}
        {withEmail && <label>Email<input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" placeholder="Leave empty for the 360Eye password" data-testid="email" /></label>}
        <label>Password<input type="password" autoFocus={!withEmail} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" data-testid="password" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="abtn primary" disabled={!pw || busy} data-testid="login">{busy ? 'Checking' : 'Log in'}</button>
        {!withEmail && <button type="button" className="link-btn" onClick={() => setUsePw(false)} data-testid="use-google">Sign in with Google instead</button>}
      </form>
    </div>
  );
}

function Admin() {
  const [storage, setStorage] = useState<Storage | null>(null);
  const [ai, setAi] = useState(false);
  const [checked, setChecked] = useState(false);
  type View = 'temple' | 'import' | 'dataset' | 'pipeline' | 'room-pipeline' | 'leads' | 'history' | 'showrooms' | 'users' | 'staff';
  // a name pressed on the People page: History opens with that person's pictures
  const [historyOf, setHistoryOf] = useState<HistoryPerson | null>(null);
  const [historyVisit, setHistoryVisit] = useState(0);   // pressing the History tab again starts over, with everyone
  const openHistory = (p: HistoryPerson) => { setHistoryOf(p); setView('history'); };
  // deep links: /admin/#staff (the studio's "Staff list"), #leads and #history
  const fromHash = (): View | null => (location.hash === '#staff' ? 'staff' : location.hash === '#leads' ? 'leads' : location.hash === '#history' ? 'history' : null);
  const [view, setViewRaw] = useState<View>(() => fromHash() ?? 'dataset');
  const setView = (v: View) => { setViewRaw(v); if (v === 'staff' || v === 'leads' || v === 'history') history.replaceState(null, '', `#${v}`); else if (location.hash) history.replaceState(null, '', location.pathname + location.search); };
  useEffect(() => { const on = () => { const v = fromHash(); if (v) setViewRaw(v); }; window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on); }, []);
  // Google staff sign-in: an admin / super admin signed in with Google goes straight in (no password)
  const [google, setGoogle] = useState<StaffUser | null>(null);
  // Showrooms (FEATURE_SHOWROOMS=1): who is logged in, and which catalogue config the Dataset tab edits (null = master)
  const [showrooms, setShowrooms] = useState(false);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const showroomAdmin = showrooms && user?.role === 'admin';
  const editor = showrooms && user?.role === 'editor'; // Temple editor: the Add temple screen only
  // a workspace owner or editor lands on Add temple (once, when we learn who they are)
  const landed = useRef(false);
  useEffect(() => { if (user && (user.role === 'editor' || user.role === 'admin') && showrooms && !landed.current && !fromHash()) { landed.current = true; setViewRaw('temple'); } }, [user, showrooms]);
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);

  const notify = useCallback((text: string, ok = false) => {
    setToast({ text, ok });
    window.clearTimeout((notify as unknown as { t?: number }).t);
    (notify as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    Promise.all([api.session().catch(() => null), staffApi.me()]).then(([s, g]) => {
      const gAdmin = g && (g.role === 'admin' || g.role === 'super') ? g : null;
      // a workspace owner or editor on Google: show their Google name, with their workspace role
      const w = s as { google?: boolean; user?: AdminUser } | null;
      setGoogle(w?.google && g && w.user ? { ...g, role: w.user.role as StaffUser['role'] } : gAdmin);
      if (s?.ok && s.storage) { setStorage(s.storage); setAi(!!s.ai); }
      else if (gAdmin) setStorage('local');   // the server counts a Google admin session as an admin login
    }).finally(() => setChecked(true));
    api.config().then((c) => setShowrooms(!!c.showrooms));
  }, []);
  useEffect(() => {
    if (storage && showrooms) api.me().then((s) => { setUser(s.user ?? null); if (!s.user) void adminSkinFor(null); }).catch(() => {}); // the password login has no workspace: no skin
  }, [storage, showrooms]);
  // a workspace owner or editor sees the admin in their workspace's skin, name and logo; the super admin keeps the dark admin
  const [, skinTick] = useState(0);
  useEffect(() => { if (user) void adminSkinFor(user.showroomId).then(() => skinTick((n) => n + 1)); }, [user]);
  useEffect(() => {
    if (storage) api.dataset().then(setDataset).catch((e) => notify(e.message));
  }, [storage, notify, editing]);
  const edit = (e: Editing) => {
    if (dirty && !confirm('Leave without saving your dataset changes?')) return;
    setTarget(e.configId); setDataset(null); setDirty(false); setEditing(e); setView('dataset');
  };
  const [dlg, dialogNode] = useDialog();
  const narrow = useNarrow();
  const saveAs = async () => {
    if (!dataset) return;
    const sid = editing?.showroomId ?? user?.showroomId ?? 'agneya';
    const config = await saveConfigFlow(dlg, sid, dataset, notify);
    if (config) { setTarget(config.id); setDirty(false); setEditing({ showroomId: sid, showroomName: editing?.showroomName ?? sid, configId: config.id, configName: config.name }); }
  };
  // today's AI use for the header, refreshed every minute (BUG-REPORT #20)
  const [usage, setUsage] = useState<{ calls: number; cost: number } | null>(null);
  useEffect(() => {
    if (!storage) return;
    const load = () => api.aiUsage().then((u) => setUsage({ calls: Number(u.calls) || 0, cost: Number(u.cost) || 0 })).catch(() => setUsage({ calls: 0, cost: 0 }));
    void load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [storage]);

  if (!checked) return null;
  if (!storage) return <Login withEmail={showrooms} onDone={(s, a) => { setStorage(s); setAi(a); }} />;
  // the tab row: inside the header on desktop, its own scrolling row under the header on <= 900px
  const tabs = (
    <>
    <AdminGuide email={user?.email ?? undefined} />
    <nav className="admin-tabs" role="tablist" data-testid="admin-tabs">
      {showrooms && user && (editor || showroomAdmin) && <button role="tab" aria-selected={view === 'temple'} className={view === 'temple' ? 'active' : ''} onClick={() => setView('temple')} data-testid="tab-temple">Add temple</button>}
      {!editor && showrooms && user && <button role="tab" aria-selected={view === 'showrooms'} className={view === 'showrooms' ? 'active' : ''} onClick={() => setView('showrooms')} data-testid="tab-showrooms">{showroomAdmin ? 'My workspace' : 'Workspaces'}</button>}
      {!editor && showrooms && user && <button role="tab" aria-selected={view === 'users'} className={view === 'users' ? 'active' : ''} onClick={() => setView('users')} data-testid="tab-users">People</button>}
      {!editor && !showroomAdmin && <button role="tab" aria-selected={view === 'import'} className={view === 'import' ? 'active' : ''} onClick={() => setView('import')} data-testid="tab-import">Import PDF</button>}
      {!editor && <button role="tab" aria-selected={view === 'dataset'} className={view === 'dataset' ? 'active' : ''} onClick={() => setView('dataset')} data-testid="tab-dataset">{showrooms ? 'Catalogue' : 'Dataset'}</button>}
      {/* DISABLED: Admin clean-up (Patches tab: ready-made patches per object, older demo-room flow) */}
      {/* {!showroomAdmin && <button role="tab" aria-selected={view === 'pipeline'} className={view === 'pipeline' ? 'active' : ''} onClick={() => setView('pipeline')} data-testid="tab-pipeline" title="Ready-made patches per object (older demo-room flow)">Patches</button>} */}
      {/* DISABLED: Admin clean-up (Room pipeline tab: AI engine view, not used in the showroom flow) */}
      {/* {!showroomAdmin && <button role="tab" aria-selected={view === 'room-pipeline'} className={view === 'room-pipeline' ? 'active' : ''} onClick={() => setView('room-pipeline')} data-testid="tab-room-pipeline">Room pipeline</button>} */}
      {!editor && <button role="tab" aria-selected={view === 'leads'} className={view === 'leads' ? 'active' : ''} onClick={() => setView('leads')} data-testid="tab-leads">Leads</button>}
      {!editor && !showroomAdmin && <button role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'active' : ''} onClick={() => { setHistoryOf(null); setHistoryVisit((n) => n + 1); setView('history'); }} data-testid="tab-history">History</button>}
      {!editor && !showroomAdmin && !showrooms && <button role="tab" aria-selected={view === 'staff'} className={view === 'staff' ? 'active' : ''} onClick={() => setView('staff')} data-testid="tab-staff">Staff</button>}
    </nav>
    </>
  );
  const saveState = saving ? 'saving' : dirty ? 'dirty' : storage === 'readonly' ? 'readonly' : 'saved';
  return (
    <div className={`admin${narrow ? ' narrow' : ''}`}>
      <header className="admin-top" data-testid="admin-top">
        <div className="admin-brand" title="360Eye Studio admin"><Logo h={26} mono /><span className="brand-long">{skinName() ?? '360Eye Studio admin'}</span><span className="brand-short">{skinName() ?? 'Admin'}</span></div>
        {!narrow && tabs}
        <div className="admin-end">
          {showrooms && user && dataset && !editor && (
            <span className="hint" data-testid="editing" title="The catalogue the Dataset tab edits">
              {editing ? `${editing.showroomName} · ${editing.configName}` : showroomAdmin ? 'Active config' : 'Master catalogue'}
              <button className="abtn" style={{ marginLeft: 6 }} onClick={saveAs} data-testid="save-as-config">Save config</button>
            </span>
          )}
          {dataset && !showroomAdmin && !editor && (() => {
            // AI for the visitor's Generate preview: the on/off switch (default OFF), today's use, the budget, the per-visitor limit and the model
            // (visitors never see a model choice). Saved with the dataset (settings key "ai", read by db/providers).
            // The bar shows one pill with the live state; the controls live in its dropdown.
            const ai = { default: 'muse', enabled: ['muse', 'nano-banana-2'], ...dataset.ai };
            const setAi = (patch: Partial<NonNullable<typeof dataset.ai>>, msg: string) => { setDataset({ ...dataset, ai: { ...ai, ...patch } }); setDirty(true); notify(`${msg} Save the dataset to use it.`); };
            const n = (v: string, d: number) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= 0 ? x : d; };
            const usd = (v: string, d: number) => { const x = Math.round(Number(v) * 100) / 100; return v !== '' && Number.isFinite(x) && x >= 0 ? x : d; };
            const budget = ai.dailyBudgetUsd ?? 5;
            return (
              <Menu testId="admin-ai-pill" className={`ai-pill${ai.pipeline ? ' on' : ''}`} panelClass="ai-panel" role="dialog"
                title="AI previews for visitors: on/off, today's use, limits and model"
                label={<><span className="dot" aria-hidden="true" />{ai.pipeline ? <>AI: On · ${(usage?.cost ?? 0).toFixed(2)}<span className="ai-today"> today</span></> : 'AI: Off'}</>}>
                {() => (<>
                  <div className="panel-head">AI previews for visitors</div>
                  <button className={`abtn ai-switch${ai.pipeline ? ' on' : ''}`} aria-pressed={!!ai.pipeline} data-testid="admin-ai-switch"
                    title="Off: Generate preview makes only the quick on-device preview, no AI requests. On: each change is also made by the AI."
                    onClick={() => setAi({ pipeline: !ai.pipeline }, ai.pipeline ? 'AI previews turned off.' : 'AI previews turned on.')}>AI previews: {ai.pipeline ? 'On' : 'Off'}</button>
                  <p className="ai-usage" data-testid="admin-ai-usage" title="AI edits made today and what they cost (all visitors). Past the budget visitors keep the quick preview, with no error.">
                    Today: {usage ? `${usage.calls} AI ${usage.calls === 1 ? 'edit' : 'edits'} · $${usage.cost.toFixed(2)} of $${budget.toFixed(2)}` : '…'}
                  </p>
                  <label className="panel-row" title="What the AI may cost per day for the whole site (US$). Past it, visitors keep the quick preview.">Limit per day (US$)
                    <input type="number" min={0} step={0.5} value={budget} data-testid="admin-ai-budget" onChange={(e) => setAi({ dailyBudgetUsd: usd(e.target.value, 5) }, 'Daily AI budget changed.')} />
                  </label>
                  <label className="panel-row" title="AI previews per visitor per hour. Past it, the visitor keeps the quick preview.">Per visitor per hour
                    <input type="number" min={0} value={ai.perVisitorHour ?? 10} data-testid="admin-ai-visitor" onChange={(e) => setAi({ perVisitorHour: n(e.target.value, 10) }, 'Per-visitor limit changed.')} />
                  </label>
                  <label className="panel-row" title="Model used by Generate preview. Save the dataset to apply.">AI model
                    <select value={ai.default} data-testid="admin-ai-model"
                      onChange={(e) => { const m = e.target.value; setAi({ default: m, enabled: [...new Set([...ai.enabled, m])] }, 'AI model changed.'); }}>
                      {Object.entries(AI_MODELS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  <p className="hint">Changes here apply after you press Save.</p>
                </>)}
              </Menu>
            );
          })()}
          {/* DISABLED: Admin clean-up ("Saved ✓" chip: duplicated "Offline ready ✓"; the chip now shows only Unsaved / Saving / Read only) */}
          {saveState !== 'saved' && <span className={`save-chip ${saveState}`} aria-live="polite" data-testid="save-status" title={STORAGE_TEXT[storage]}>
            {saveState === 'saving' ? 'Saving…' : saveState === 'dirty' ? 'Unsaved changes' : saveState === 'readonly' ? 'Read only' : 'Saved ✓'}
          </span>}
          {/* the person menu: name + role, Prepare for offline, Log out (testId kept as admin-more for older tests) */}
          <Menu testId="admin-more" className="who-trigger" title={google ? `Signed in with Google as ${google.email}` : 'Signed in with the admin password'}
            label={google ? <>{google.picture ? <img className="who-pic" src={google.picture} alt="" referrerPolicy="no-referrer" /> : <span className="who-pic" aria-hidden="true">{(google.name ?? google.email).slice(0, 1).toUpperCase()}</span>}<span className="who-first">{(google.name ?? google.email).split(/[\s@]/)[0]}</span></>
              : <><span className="who-pic" aria-hidden="true">A</span><span className="who-first">Admin</span></>}>
            {(close) => (<>
              <div className="who-card" data-testid="admin-who">
                <span className="who-name">{google ? google.name ?? google.email : 'Admin'}</span>
                {google ? <span className="who-role">{ROLE_NAME[google.role]}</span> : <span className="hint">Password login</span>}
                {google?.name && <span className="hint who-mail">{google.email}</span>}
              </div>
              <OfflineButton notify={notify} />
              {/* DISABLED: Admin clean-up (Download JSON) */}
              {/* <button className="abtn" role="menuitem" disabled={!dataset} onClick={() => { if (dataset) download(dataset); close(); }} data-testid="download-json">Download JSON</button> */}
              <button className="abtn" role="menuitem" data-testid="logout"
                onClick={async () => { close(); if (dirty && !confirm('Log out without saving your dataset changes?')) return; await api.logout(); await authFetch('logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null); /* also end the Google staff session */ setGoogle(null); setStorage(null); setDataset(null); setDirty(false); setUser(null); setEditing(null); setTarget(null); }}>Log out</button>
            </>)}
          </Menu>
        </div>
      </header>
      {narrow && tabs}
      {(view === 'temple' || editor) && user ? <AddTemple user={user} dataset={dataset} notify={notify} onAdded={() => api.dataset().then(setDataset).catch((e) => notify(e.message))} />
        : view === 'import' && !showroomAdmin ? <PdfImport dataset={dataset} notify={notify} />
        : view === 'showrooms' && user ? <ShowroomsView user={user} editing={editing} onEdit={edit} notify={notify} current={dataset} />
        : view === 'users' && user ? (showroomAdmin ? <UsersView user={user} notify={notify} />
          : <StaffView me={google} notify={notify} onHistory={openHistory} accounts={<UsersView user={user} notify={notify} embedded />} />)
        : view === 'history' && !showroomAdmin ? <HistoryView key={historyVisit} of={historyOf} />
        : view === 'staff' ? <StaffView me={google} notify={notify} onHistory={openHistory} />
        : !dataset ? <div className="view center">Loading</div> : view === 'dataset'
        ? <DatasetView d={dataset} setD={(fn) => setDataset((x) => fn(x!))} dirty={dirty} setDirty={setDirty} saving={saving} setSaving={setSaving} storage={storage} ai={ai} notify={notify} />
        // DISABLED: Admin clean-up (Room pipeline + Patches views; any other view falls back to Leads)
        // : view === 'leads' ? <LeadsView notify={notify} /> : view === 'room-pipeline' ? <RoomPipelineView dataset={dataset} notify={notify} /> : <PipelineView dataset={dataset} notify={notify} />}
        : <LeadsView notify={notify} />}
      {dialogNode}
      {toast && <div className={`admin-toast${toast.ok ? ' ok' : ''}`} role="status">{toast.text}</div>}
    </div>
  );
}

adminSkinFromCache(); // a returning owner sees their skin (and logo) on the sign-in screen too
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Admin />
  </StrictMode>,
);
