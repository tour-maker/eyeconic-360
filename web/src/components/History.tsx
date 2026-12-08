// History (room screen, opened from the versions row): every version with its picture and what changed against the version
// it was built on, newest first. Tap one to see it bigger; "Continue from this" puts it on show so new edits build on it.
// Works offline: the changes come from the versions in the store, the pictures from small thumbs kept on this device.
import { useEffect, useState } from 'react';
import { fullLine, type StudioData } from '../data';
import type { RoomAssets } from '../loader';
import type { AiGen } from '../aiClient';
import { useStore, verKey, type Version } from '../store';
import type { Choice } from '../types';
import { nameOf, shotOf } from './Studio';
import { Ic } from './Flow';
import './history.css';

const NO_AI: AiGen[] = [];
const THUMB_KEY = 'eye_vthumbs';
const MAX_THUMBS = 40;

/** Small data-URL pictures of versions, by room + choices (kept in localStorage, so they show offline). */
const readThumbs = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(THUMB_KEY) ?? '{}') ?? {}; } catch { return {}; } };
const thumbKey = (roomId: string, choices: Record<string, Choice>, drawn: number) => `${roomId}|${drawn}|${verKey(choices)}`;
function saveThumb(k: string, url: string) {
  const all = readThumbs(); delete all[k]; all[k] = url;
  const keys = Object.keys(all);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_THUMBS))) delete all[old];
  try { localStorage.setItem(THUMB_KEY, JSON.stringify(all)); } catch { /* storage full or blocked: shown this visit only */ }
}
const shrink = (src: string, w = 240) => new Promise<string>((ok, no) => {
  const im = new Image();
  im.onload = () => { const c = document.createElement('canvas'), k = w / im.naturalWidth; c.width = w; c.height = Math.round(im.naturalHeight * k); c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height); try { ok(c.toDataURL('image/jpeg', 0.72)); } catch (e) { no(e); } };
  im.onerror = no; im.src = src;
});
const busy = new Map<string, Promise<string>>();
function thumbOf(assets: RoomAssets, data: StudioData, choices: Record<string, Choice>, drawn: ReturnType<typeof useStore.getState>['drawn'][string]): Promise<string> {
  const k = thumbKey(assets.room.id, choices, drawn?.length ?? 0);
  const have = readThumbs()[k];
  if (have) return Promise.resolve(have);
  if (!busy.has(k)) busy.set(k, shotOf(assets, data, choices, drawn).then((u) => shrink(u)).then((u) => { saveThumb(k, u); return u; }).finally(() => busy.delete(k)));
  return busy.get(k)!;
}

/** Mounted in the room screen: each new version gets its small picture at once (so History has it offline later). */
export function useHistoryThumbs(assets: RoomAssets, data: StudioData) {
  const roomId = assets.room.id;
  const versions = useStore((s) => s.versions[roomId]);
  const drawn = useStore((s) => s.drawn[roomId]);
  useEffect(() => { for (const v of versions ?? []) void thumbOf(assets, data, v.choices, drawn).catch(() => {}); }, [versions]); // eslint-disable-line react-hooks/exhaustive-deps
}

interface Row { k: string; n: string; title: string; changes: string[]; ai?: AiGen; v?: Version; i?: number }

export function History({ assets, data, out, onClose, onContinue, onShowAi }: { assets: RoomAssets; data: StudioData; out: boolean; onClose(): void; onContinue(i: number): void; onShowAi(version: number): void }) {
  const roomId = assets.room.id;
  const versions = useStore((s) => s.versions[roomId]) ?? [{ label: 'Original', choices: {} }];
  const cur = Math.min(useStore((s) => s.verCur[roomId]) ?? 0, versions.length - 1);
  const ai = useStore((s) => s.ai[roomId]) ?? NO_AI;
  const drawn = useStore((s) => s.drawn[roomId]);
  const own = (oid: string) => data.typeOf(roomId, oid)?.id;
  const part = (oid: string) => { const c = data.categoryOf(roomId, oid); return c && ['floor', 'wall', 'ceiling'].includes(c.id) ? c.name : nameOf(data, assets, oid, drawn?.find((d) => d.id === oid)?.label); };
  const diff = (a: Record<string, Choice>, b: Record<string, Choice>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${part(k)} → ${fullLine(b[k], data, own(k))}`);
  const aiOf = (v: Version) => (v.ai ? ai.find((g) => `ai${g.version}` === v.ai) : undefined);

  const rows: Row[] = versions.map((v, i) => {
    const from = v.base != null && v.base < i ? v.base : i - 1;
    const changes = i === 0 ? (Object.keys(v.choices).length ? [`Look → ${v.label}`] : []) : diff(versions[from].choices, v.choices);
    const title = i === 0 ? (Object.keys(v.choices).length ? 'Starting look' : 'Original photo') : from === i - 1 ? `From V${from + 1}` : `Built on V${from + 1}`;
    return { k: `v${i}`, n: `V${i + 1}`, title, changes, v, i, ai: aiOf(v) };
  });
  // AI pictures that belong to no version on this device (an earlier visit): listed too, with what the AI changed.
  // Each picture once: opening the same room, budget and theme again gives the same saved picture.
  const seen = new Set(versions.map((v) => aiOf(v)?.resultUrl).filter(Boolean));
  for (const g of [...ai].reverse()) {
    if (versions.some((v) => v.ai === `ai${g.version}`) || (g.resultUrl && seen.has(g.resultUrl))) continue;
    seen.add(g.resultUrl);
    rows.splice(versions.length, 0, { k: `ai${g.version}`, n: 'Earlier', title: 'AI picture', changes: (g.changes ?? []).map((c) => `${c.label} → ${c.line}`), ai: g });
  }
  const list = [...rows.filter((r) => r.v)].reverse().concat(rows.filter((r) => !r.v).reverse());

  const [sel, setSel] = useState(() => (versions.length > 1 || !list.some((r) => !r.v) ? `v${cur}` : list.find((r) => !r.v)!.k));
  const [pics, setPics] = useState<Record<string, string>>({});
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let live = true;
    for (const r of rows) if (r.v && !pics[r.k]) thumbOf(assets, data, r.v.choices, drawn).then((u) => live && setPics((p) => ({ ...p, [r.k]: u }))).catch(() => {});
    return () => { live = false; };
  }, [versions.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // the AI picture when there is one (and it loads); offline it falls back to the quick picture kept on the device
  const src = (r: Row) => (r.ai?.resultUrl && !broken[r.k] ? r.ai.resultUrl : pics[r.k]);
  const onErr = (r: Row) => () => { if (r.ai?.resultUrl && !broken[r.k]) setBroken((b) => ({ ...b, [r.k]: true })); };
  const shown = list.find((r) => r.k === sel) ?? list[0];

  const go = (r: Row) => (r.v ? onContinue(r.i!) : onShowAi(r.ai!.version));
  return (
    <div className={`layer${out ? ' out' : ''}`}>
      <div className="dim" onClick={onClose} />
      <div className="sheet hist" role="dialog" aria-label="History" data-testid="history">
        <div className="sh"><b>History</b><button className="x" onClick={onClose} aria-label="Close" data-testid="history-close"><Ic n="x" s={16} /></button></div>
        {shown && (
          <div className="hview" data-testid="history-view" data-k={shown.k}>
            <div className="hpic">{src(shown) ? <img src={src(shown)} alt={shown.n} onError={onErr(shown)} /> : <span className="hph" />}<span className="hn">{shown.n}{shown.ai ? ' ✦' : ''}</span></div>
            <div className="hact">
              {shown.v && shown.i === cur ? <span className="hon" data-testid="history-onshow">On show now</span> : null}
              {(!shown.v || shown.i !== cur) && <button className="btn pri" onClick={() => go(shown)} data-testid="history-continue">{shown.v ? 'Continue from this' : 'Show in room'}</button>}
            </div>
          </div>
        )}
        <div className="list hlist" data-testid="history-list">
          {list.map((r) => (
            <div key={r.k} role="button" tabIndex={0} className={`hrow${r.k === shown?.k ? ' sel' : ''}`} onClick={() => setSel(r.k)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(r.k); } }} data-testid={`history-${r.k}`}>
              {src(r) ? <img src={src(r)} alt="" onError={onErr(r)} /> : <span className="hph" />}
              <div className="ht">
                <b>{r.n}{r.ai ? <small> ✦ AI</small> : null}<span>{r.title}</span>{r.v && r.i === cur ? <em>On show</em> : null}</b>
                {r.changes.length ? <ul data-testid={`history-changes-${r.k}`}>{r.changes.slice(0, 4).map((c, j) => <li key={j}>{c}</li>)}{r.changes.length > 4 && <li>+{r.changes.length - 4} more</li>}</ul>
                  : <p>{r.v ? (r.i === 0 ? 'The photo as it is' : 'No changes') : 'Changes not listed'}</p>}
              </div>
              {(!r.v || r.i !== cur) && <button className="hgo" onClick={(e) => { e.stopPropagation(); go(r); }} aria-label={`${r.v ? 'Continue from' : 'Show'} ${r.n}`} data-testid={`history-continue-${r.k}`}>{r.v ? 'Continue' : 'Show'}</button>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
