// "Generate with AI": sends the visitor's choices for this room to the server, with a model dropdown, and shows the result in Compare.
// Choices that name a catalogue item go to the AI; ready options (photo patches) stay in the instant preview only.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as ai from '../aiClient';
import { useStore } from '../store';

export interface AiRow { oid: string; label: string; line: string }

export function AiSheet({ roomId, custom, hasPhoto, rows, picks, keys, skipped, note, X, onDone }: {
  roomId: string; custom: boolean; hasPhoto: boolean; rows: AiRow[]; picks: ai.AnyPick[]; keys: string[]; skipped: string[]; note: string; X: ReactNode; onDone(key: string): void;
}) {
  const lead = useStore((s) => s.lead);
  const [models, setModels] = useState<ai.Provider[]>([]);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { ai.providers().then((p) => { setModels(p); setModel(p.find((m) => m.default)?.id ?? p[0]?.id ?? ''); }).catch((e) => setErr((e as Error).message || 'Could not load the model list.')); }, []);

  const sent = new Set(keys);
  const noPhoto = custom && !hasPhoto;
  const ready = !noPhoto && picks.length > 0 && !!model && !!lead;

  async function run() {
    if (!lead) return;
    setErr(''); setBusy(true);
    try {
      const g = await ai.generate(lead, roomId, picks, note, model);
      await ai.refreshPictures(lead, roomId);
      useStore.getState().notify('Your AI picture is ready');
      if (alive.current) onDone(`ai${g.version}`);
    } catch (e) { if (alive.current) setErr((e as Error).message); } finally { if (alive.current) setBusy(false); }
  }

  return (
    <div className="sheet" role="dialog" aria-label="Generate with AI" data-testid="ai-sheet">
      <div className="sh"><b>Generate with AI</b>{X}</div>
      {noPhoto ? <p className="note" style={{ margin: '4px 0 12px' }} data-testid="ai-nophoto">AI pictures work with photos you upload. A brochure page cannot be used for now.</p> : (
        <>
          <div className="list" style={{ maxHeight: 190 }}>
            {rows.filter((r) => sent.has(r.oid)).map((r) => <div className="lr" key={r.oid}><div className="t"><b>{r.label}</b>{r.line}</div></div>)}
            {!picks.length && <p className="sub" style={{ padding: '8px 0' }}>{custom ? 'Draw around the part you want to change, then pick a colour for it. Then come back here.' : 'Pick an item for something in the room first (type, then variant). Then come back here.'}</p>}
          </div>
          {skipped.length > 0 && picks.length > 0 && <p className="note" style={{ margin: '8px 0 0' }}>{custom ? `Pick a colour for ${skipped.join(', ')} to include ${skipped.length > 1 ? 'them' : 'it'}.` : `Not sent to AI (instant preview only): ${skipped.join(', ')}.`}</p>}
          {note && picks.length > 0 && <p className="note" style={{ margin: '6px 0 0' }}>Your note goes with it: “{note}”</p>}
          <p className="lbl" style={{ marginTop: 12 }}>Model</p>
          <select className="aisel" value={model} onChange={(e) => setModel(e.target.value)} disabled={!models.length || busy} data-testid="ai-model">
            {models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.default ? ' (recommended)' : ''}</option>)}
          </select>
        </>
      )}
      {busy && <div className="aibusy" role="status"><span className="spin" />Making your picture… usually under a minute. You can close this; it will appear next to your versions.</div>}
      {err && <p className="err" role="alert" data-testid="ai-error">{err}</p>}
      {!noPhoto && <button className="btn pri" style={{ marginTop: 12 }} disabled={!ready || busy} onClick={run} data-testid="ai-generate">{busy ? 'Making your picture…' : `Generate${picks.length ? ` (${picks.length} change${picks.length > 1 ? 's' : ''})` : ''}`}</button>}
    </div>
  );
}
