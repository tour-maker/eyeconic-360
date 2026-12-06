// 360Eye Studio admin: login, then two node canvases (Dataset, Room pipeline).
import '@xyflow/react/dist/style.css';
import './admin.css';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Dataset } from '../types';
import { api, type Storage } from './api';
import { DatasetView } from './DatasetView';
import { LeadsView } from './LeadsView';
import { OfflineButton } from './OfflineButton';
import { Logo } from '../components/Logo';
import { PipelineView } from './PipelineView';

/** the models in db/providers (a model shows to the server only when its key is set) */
const AI_MODELS: Record<string, string> = { muse: 'Meta Muse', 'nano-banana-2': 'Nano Banana 2', grok: 'Grok (Higgsfield)' };

const STORAGE_TEXT: Record<Storage, string> = {
  local: 'Saving to the database',
  github: 'Saving to GitHub main',
  readonly: 'Read only',
};

function Login({ onDone }: { onDone(s: Storage, ai: boolean): void }) {
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const r = await api.login(pw);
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
        <label>Password<input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" data-testid="password" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="abtn primary" disabled={!pw || busy} data-testid="login">{busy ? 'Checking' : 'Log in'}</button>
      </form>
    </div>
  );
}

function Admin() {
  const [storage, setStorage] = useState<Storage | null>(null);
  const [ai, setAi] = useState(false);
  const [checked, setChecked] = useState(false);
  const [view, setView] = useState<'dataset' | 'pipeline' | 'leads'>('dataset');
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);

  const notify = useCallback((text: string, ok = false) => {
    setToast({ text, ok });
    window.clearTimeout((notify as unknown as { t?: number }).t);
    (notify as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    api.session().then((s) => { if (s.ok && s.storage) { setStorage(s.storage); setAi(!!s.ai); } }).catch(() => {}).finally(() => setChecked(true));
  }, []);
  useEffect(() => {
    if (storage) api.dataset().then(setDataset).catch((e) => notify(e.message));
  }, [storage, notify]);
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
  if (!storage) return <Login onDone={(s, a) => { setStorage(s); setAi(a); }} />;
  return (
    <div className="admin">
      <header className="admin-top">
        <div className="admin-brand"><Logo h={26} mono /><span>360Eye Studio admin</span></div>
        <nav className="admin-tabs" role="tablist">
          <button role="tab" aria-selected={view === 'dataset'} className={view === 'dataset' ? 'active' : ''} onClick={() => setView('dataset')} data-testid="tab-dataset">Dataset</button>
          <button role="tab" aria-selected={view === 'pipeline'} className={view === 'pipeline' ? 'active' : ''} onClick={() => setView('pipeline')} data-testid="tab-pipeline">Room pipeline</button>
          <button role="tab" aria-selected={view === 'leads'} className={view === 'leads' ? 'active' : ''} onClick={() => setView('leads')} data-testid="tab-leads">Leads</button>
        </nav>
        <div className="admin-end">
          {dataset && (() => {
            // AI for the visitor's Generate preview: the on/off switch (default OFF), today's use, the budget, the per-visitor limit and the model
            // (visitors never see a model choice). Saved with the dataset (settings key "ai", read by db/providers).
            const ai = { default: 'muse', enabled: ['muse', 'nano-banana-2'], ...dataset.ai };
            const setAi = (patch: Partial<NonNullable<typeof dataset.ai>>, msg: string) => { setDataset({ ...dataset, ai: { ...ai, ...patch } }); setDirty(true); notify(`${msg} Save the dataset to use it.`); };
            const n = (v: string, d: number) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= 0 ? x : d; };
            const usd = (v: string, d: number) => { const x = Math.round(Number(v) * 100) / 100; return v !== '' && Number.isFinite(x) && x >= 0 ? x : d; };
            const budget = ai.dailyBudgetUsd ?? 5;
            return (<>
              <button className={`abtn ai-switch${ai.pipeline ? ' on' : ''}`} aria-pressed={!!ai.pipeline} data-testid="admin-ai-switch"
                title="Off: Generate preview makes only the quick on-device preview, no AI requests. On: each change is also made by the AI."
                onClick={() => setAi({ pipeline: !ai.pipeline }, ai.pipeline ? 'AI previews turned off.' : 'AI previews turned on.')}>AI previews: {ai.pipeline ? 'On' : 'Off'}</button>
              <span className="ai-model" data-testid="admin-ai-usage" style={{ display: 'block', maxWidth: 132, whiteSpace: 'normal', fontSize: 11, lineHeight: 1.25 }} title="AI edits made today and what they cost (all visitors). Past the budget visitors keep the quick preview, with no error.">
                Today: {usage ? `${usage.calls} AI ${usage.calls === 1 ? 'edit' : 'edits'} · $${usage.cost.toFixed(2)} of $${budget.toFixed(2)}` : '…'}
              </span>
              <label className="ai-model" title="What the AI may cost per day for the whole site (US$). Past it, visitors keep the quick preview.">$/day
                <input type="number" min={0} step={0.5} value={budget} data-testid="admin-ai-budget" style={{ width: 60 }} onChange={(e) => setAi({ dailyBudgetUsd: usd(e.target.value, 5) }, 'Daily AI budget changed.')} />
              </label>
              <label className="ai-model" title="AI previews per visitor per hour. Past it, the visitor keeps the quick preview.">/visitor/h
                <input type="number" min={0} value={ai.perVisitorHour ?? 10} data-testid="admin-ai-visitor" style={{ width: 52 }} onChange={(e) => setAi({ perVisitorHour: n(e.target.value, 10) }, 'Per-visitor limit changed.')} />
              </label>
              <label className="ai-model" title="Model used by Generate preview. Save the dataset to apply.">AI model
                <select value={ai.default} data-testid="admin-ai-model"
                  onChange={(e) => { const m = e.target.value; setAi({ default: m, enabled: [...new Set([...ai.enabled, m])] }, 'AI model changed.'); }}>
                  {Object.entries(AI_MODELS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            </>);
          })()}
          <OfflineButton notify={notify} />
          <span className={`store-badge ${storage}`}>{STORAGE_TEXT[storage]}</span>
          <button className="abtn" onClick={async () => { if (dirty && !confirm('Log out without saving your dataset changes?')) return; await api.logout(); setStorage(null); setDataset(null); setDirty(false); }}>Log out</button>
        </div>
      </header>
      {!dataset ? <div className="view center">Loading</div> : view === 'dataset'
        ? <DatasetView d={dataset} setD={(fn) => setDataset((x) => fn(x!))} dirty={dirty} setDirty={setDirty} storage={storage} ai={ai} notify={notify} />
        : view === 'leads' ? <LeadsView notify={notify} /> : <PipelineView dataset={dataset} notify={notify} />}
      {toast && <div className={`admin-toast${toast.ok ? ' ok' : ''}`} role="status">{toast.text}</div>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Admin />
  </StrictMode>,
);
