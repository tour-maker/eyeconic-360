// The full history of one room (History: press a picture): the original photo, then every picture made of it.
import { useEffect, useRef, useState } from 'react';
import { ROLE_NAME, staffApi, type HistoryPerson, type PictureStory } from './api';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function StoryDialog({ id, onClose, onPerson }: { id: string; onClose(): void; onPerson(p: HistoryPerson): void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [story, setStory] = useState<PictureStory | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { if (box.current && !box.current.open) box.current.showModal(); }, []);
  useEffect(() => { staffApi.story(id).then(setStory).catch((e) => setErr((e as Error).message)); }, [id]);
  return (
    <dialog ref={box} className="story" onClose={onClose} onClick={(e) => { if (e.target === box.current) onClose(); }} data-testid="story">
      <div className="story-head">
        <div>
          <h3>{story ? story.visitor ?? 'Visitor' : 'History'}</h3>
          {story && <p className="hint">{[story.phone, story.room, `${story.items.length} ${story.items.length === 1 ? 'picture' : 'pictures'}`].filter(Boolean).join(' · ')}</p>}
        </div>
        <button type="button" className="abtn" onClick={onClose} data-testid="story-close">Close</button>
      </div>
      {err && <p className="hint err" role="alert">{err}</p>}
      {!story && !err && <p className="hint">Loading…</p>}
      {story && (
        <div className="pic-grid">
          {story.originalUrl && (
            <article className="pic" data-testid="story-original">
              <a href={story.originalUrl} target="_blank" rel="noreferrer"><img src={story.originalUrl} alt="Original photo" /></a>
              <div className="pic-body"><b>Original photo</b></div>
            </article>
          )}
          {story.items.map((p) => (
            <article key={p.id} className="pic" data-testid="story-picture">
              {p.resultUrl && <a href={p.resultUrl} target="_blank" rel="noreferrer"><img src={p.resultUrl} alt="AI picture, full size" loading="lazy" /></a>}
              <div className="pic-body">
                <b>{p.compare ? (p.keptAs != null ? `Compare option, kept as V${p.keptAs}` : 'Compare option') : `V${p.version}`}</b>
                <span className="pic-who">
                  {p.by ? <><button type="button" className="name-link" onClick={() => onPerson(p.by!)}>{p.by.name}</button><span className="badge">{ROLE_NAME[p.by.role] ?? p.by.role}</span></> : <span className="hint">Visitor</span>}
                </span>
                <p className="hint">{when(p.createdAt)}</p>
                {(p.changes.length > 0 || p.customText) && <p className="hint">{[...p.changes, p.customText].filter(Boolean).join(', ')}</p>}
              </div>
            </article>
          ))}
        </div>
      )}
    </dialog>
  );
}
