// How-it-works sheet for guests (expo): opens by itself once per guest on the Start screen and once in the room,
// and again from the "?" button on the photo (event 'eye:guide'). It only explains; it changes nothing in the design.
import { useEffect, useState } from 'react';
import { isGuest, useAuth } from '../auth';
import { ownLead } from '../clientHome';
import { useStore } from '../store';

const STEPS = {
  start: {
    title: 'Design your room in 3 steps',
    cta: 'Let’s start',
    steps: [
      ['Choose a photo', 'Try the demo room, or take a photo of your own room.'],
      ['Change what you like', 'Wall, floor, bed, lights: pick a style and colour.'],
      ['See it and share it', 'AI makes your picture. Send it to yourself on WhatsApp.'],
    ],
  },
  room: {
    title: 'How to change your room',
    cta: 'Got it',
    steps: [
      ['Pick what to change', 'Tap Wall, Floor, Door and others at the bottom.'],
      ['Draw around it', 'Trace that part on the photo with your finger.'],
      ['Choose a style', 'Pick the type and colour you like.'],
      ['Tap Generate preview', 'Your AI picture appears. Then tap Finish & share.'],
    ],
  },
} as const;
type Kind = keyof typeof STEPS;

const seenKey = (kind: Kind, email: string) => `eye_guide_${kind}_${email}`;
const seen = (k: string) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const markSeen = (k: string) => { try { localStorage.setItem(k, '1'); } catch { /* private mode: shows again */ } };

export function Guide() {
  const user = useAuth((s) => s.user);
  const lead = useStore((s) => s.lead);
  const screen = useStore((s) => s.screen);
  const [open, setOpen] = useState<Kind | null>(null);
  const here: Kind | null = screen === 'shared' || !user ? null : screen === 'room' ? 'room' : isGuest(user) && ownLead(lead, user) ? 'start' : null;

  useEffect(() => {
    setOpen(null);
    if (!here || !user || !isGuest(user) || seen(seenKey(here, user.email))) return;
    const t = window.setTimeout(() => setOpen(here), 600);   // after the screen's own slide
    return () => window.clearTimeout(t);
  }, [here, user?.email]);

  useEffect(() => {
    const show = () => setOpen(here);
    window.addEventListener('eye:guide', show);
    return () => window.removeEventListener('eye:guide', show);
  }, [here]);

  if (!open || open !== here || !user) return null;
  const g = STEPS[open];
  const close = () => { markSeen(seenKey(open, user.email)); setOpen(null); };
  return (
    <div className="guide" role="dialog" aria-modal="true" aria-label={g.title} data-testid="guide" onClick={close} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="guide-card" onClick={(e) => e.stopPropagation()}>
        <h2>{g.title}</h2>
        <ol>
          {g.steps.map(([head, text], i) => (
            <li key={head} style={{ animationDelay: `${150 + i * 110}ms` }}><b aria-hidden="true">{i + 1}</b><div><strong>{head}</strong><span>{text}</span></div></li>
          ))}
        </ol>
        <button className="btn pri" autoFocus onClick={close} data-testid="guide-close">{g.cta}</button>
      </div>
    </div>
  );
}
