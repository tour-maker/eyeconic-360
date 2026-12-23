// First-time tour for guests and clients (expo): one popup at a time, with an arrow on the real button.
// Three tours, each shown once per person: the Start screen, the room, and the Generate button when it first appears.
// The "?" button on the photo (event 'eye:guide') replays the room tour. It only explains; it changes nothing.
import { useEffect, useState } from 'react';
import { can } from '../../db/roles.mjs';
import { useAuth } from '../auth';
import { useStore } from '../store';

type Step = { sel: string; title: string; text: string; bar?: boolean };   // bar: light up the whole row the button sits in
const TOURS: Record<'start' | 'room' | 'generate', Step[]> = {
  start: [
    { sel: '[data-testid=guest-demo]', title: 'Step 1: try our demo room', text: 'No photo with you? Tap here and start with our room.' },
    { sel: '[data-testid=custom-card]', title: 'Or upload your own room', text: 'Take a photo now, or pick one from your phone.' },
  ],
  room: [
    { sel: '[data-testid^=cat-]:not([data-testid=cat-groups])', title: 'Choose what to change', text: 'Wall, floor, door, lights and more. Tap the one you want.', bar: true },
    { sel: '[data-testid=tool-draw]', title: 'Mark that part', text: 'Draw around it on the photo with your finger.' },
    { sel: '[data-testid=prompt-open]', title: 'Or just type it', text: 'Write what you want, like "make the wall light blue".' },
    { sel: '[data-testid=history-open]', title: 'Your history', text: 'Every design you make is kept here. Open it any time.' },
    { sel: '[data-testid=finish-share]', title: 'Finish and share', text: 'Happy with it? Send your design from here.' },
  ],
  generate: [{ sel: '[data-testid=generate]', title: 'Make your picture', text: 'Tap here and your new room appears. Swipe the photo to compare versions.' }],
};
type Tour = keyof typeof TOURS;
type Box = { x: number; y: number; w: number; h: number };

const seenKey = (tour: Tour, email: string) => `eye_guide_${tour}_${email}`;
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

export function Guide() {
  const user = useAuth((s) => s.user);
  const screen = useStore((s) => s.screen);
  const [now, setNow] = useState<{ tour: Tour; i: number; box: Box } | null>(null);
  const [step, setStep] = useState<{ tour: Tour; i: number } | null>(null);
  const [replay, setReplay] = useState(false);
  const email = user?.email;
  const first = !!user && can(user.role, 'ownVisitor') && screen !== 'shared';

  useEffect(() => {
    const show = () => { setReplay(true); setStep({ tour: 'room', i: 0 }); };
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
