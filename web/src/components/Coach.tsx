// Popup guide: one popup at a time with an arrow on the real button. Each tour shows once per person on a device.
// It only explains; it changes nothing. Used by the studio (Guide.tsx) and the admin panel (admin/AdminGuide.tsx).
import { useEffect, useState } from 'react';
import './tour.css';

export type Step = { sel: string; title: string; text: string; bar?: boolean };   // bar: light up the whole row the button sits in
type Box = { x: number; y: number; w: number; h: number };

const seenKey = (tour: string, email: string) => `eye_guide_${tour}_${email}`;
const seen = (k: string) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const markSeen = (k: string) => { try { localStorage.setItem(k, '1'); } catch { /* private mode: shows again */ } };

/** Where the target is now; null when it is not on screen or something (a sheet, a dialog) covers it. */
function find({ sel, bar }: Step): Box | null {
  const one = document.querySelector(sel);
  const el = bar ? one?.parentElement : one;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const top = document.elementsFromPoint(cx, cy).find((e) => !e.closest('.tour'));
  return top && (el === top || el.contains(top)) ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}

/** tours: in the order they can start. replayTour: the tour that the 'eye:guide' event (the "?" button) plays again. */
export function Coach<Tour extends string>({ tours: TOURS, email, first, replayTour }: { tours: Record<Tour, Step[]>; email?: string; first: boolean; replayTour?: Tour }) {
  const [now, setNow] = useState<{ tour: Tour; i: number; box: Box } | null>(null);
  const [step, setStep] = useState<{ tour: Tour; i: number } | null>(null);
  const [replay, setReplay] = useState(false);

  useEffect(() => {
    const show = () => { if (!replayTour) return; setReplay(true); setStep({ tour: replayTour, i: 0 }); };
    window.addEventListener('eye:guide', show);
    return () => window.removeEventListener('eye:guide', show);
  }, []);
  useEffect(() => { setStep(null); setReplay(false); }, [email]);

  // follow the screen: start the next unseen tour when its button appears, and keep the arrow on it
  useEffect(() => {
    if (!email || (!first && !replay)) { setNow(null); return; }
    const tick = () => {
      const tour = step?.tour ?? (Object.keys(TOURS) as Tour[]).find((t) => !seen(seenKey(t, email)) && find(TOURS[t][0]));
      if (!tour) return setNow(null);
      const i = step?.tour === tour ? step.i : 0;
      const box = find(TOURS[tour][i]);
      setNow((old) => (box && old?.tour === tour && old.i === i && JSON.stringify(old.box) === JSON.stringify(box) ? old : box ? { tour, i, box } : null));
      // the screen was left in the middle of a tour: let the next screen's tour start
      if (!box && step && !find(TOURS[tour][0])) setStep(null);
    };
    tick();
    const t = window.setInterval(tick, 300);
    return () => window.clearInterval(t);
  }, [email, first, replay, step]);

  if (!now || !email) return null;
  const steps = TOURS[now.tour], s = steps[now.i], last = now.i === steps.length - 1;
  const end = () => { markSeen(seenKey(now.tour, email)); setStep(null); setReplay(false); setNow(null); };
  const next = () => {
    if (last) return end();
    let i = now.i + 1;
    while (i < steps.length - 1 && !find(steps[i])) i++;   // a button this room does not have is skipped
    setStep({ tour: now.tour, i });
  };
  const { box } = now;
  const width = Math.min(280, window.innerWidth - 24);
  const left = Math.max(12, Math.min(box.x + box.w / 2 - width / 2, window.innerWidth - width - 12));
  const below = box.y + box.h / 2 < window.innerHeight / 2;
  const arrow = Math.max(18, Math.min(box.x + box.w / 2 - left, width - 18));
  return (
    <div className="tour" data-testid="guide" onKeyDown={(e) => e.key === 'Escape' && end()}>
      <div className="tour-spot" style={{ left: box.x - 6, top: box.y - 6, width: box.w + 12, height: box.h + 12 }} />
      <div className={`tour-tip ${below ? 'below' : 'above'}`} role="dialog" aria-modal="true" aria-label={s.title}
        style={{ left, width, ...(below ? { top: box.y + box.h + 18 } : { bottom: window.innerHeight - box.y + 18 }) }}>
        <i className="tour-arrow" style={{ left: arrow }} />
        <div key={`${now.tour}${now.i}`} className="tour-body"><strong>{s.title}</strong><p>{s.text}</p></div>
        <div className="tour-row">
          <span className="tour-dots" aria-label={`Step ${now.i + 1} of ${steps.length}`}>{steps.length > 1 && steps.map((x, k) => <i key={x.sel} className={k === now.i ? 'on' : ''} />)}</span>
          {!last && <button className="tour-skip" onClick={end} data-testid="guide-skip">Skip</button>}
          <button className="tour-next" autoFocus onClick={next} data-testid="guide-close">{last ? 'Got it' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}
