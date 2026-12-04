// Steps before the room: 1 your details, 2 how to start, 3 choose a room. 4 is the room, 5 take home.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DATA } from '../loader';
import { cleanPhone, emailOk, keepLead, nameOk, phoneOk } from '../lead';
import { useStore } from '../store';
import { CustomCard } from './CustomStart';

const STEPS = ['Your details', 'How to start', 'Choose a room', 'Design', 'Take home'];

export function Dots({ step }: { step: number }) {
  return (
    <ol className="dots" aria-label={`Step ${step} of ${STEPS.length}: ${STEPS[step - 1]}`} data-testid="progress" data-step={step}>
      {STEPS.map((s, i) => <li key={s} className={i + 1 === step ? 'now' : i + 1 < step ? 'done' : ''} aria-current={i + 1 === step ? 'step' : undefined}><span className="sr">{s}</span></li>)}
    </ol>
  );
}

export function BackButton({ onClick, label = 'Back' }: { onClick(): void; label?: string }) {
  return (
    <button className="back-btn" onClick={onClick} data-testid="back">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span>{label}</span>
    </button>
  );
}

function Head({ step, back }: { step: number; back?: () => void }) {
  return (
    <header className="flow-top">
      <span className="flow-left">{back ? <BackButton onClick={back} /> : <><img src="/brand/360eye-logo.svg" alt="" width="25" height="36" /><span className="brand-name">360Eye</span></>}</span>
      <Dots step={step} />
      <span />
    </header>
  );
}

export function Flow({ rooms }: { rooms: { id: string; name: string }[] }) {
  const screen = useStore((s) => s.screen);
  const top = useRef<HTMLElement>(null);
  useEffect(() => { top.current?.scrollTo(0, 0); }, [screen]);
  return (
    <main className="welcome flow" data-testid="welcome" data-screen={screen} ref={top}>
      {screen === 'details' ? <Details /> : screen === 'how' ? <How rooms={rooms} /> : <Rooms rooms={rooms} />}
    </main>
  );
}

function Details() {
  const lead = useStore((s) => s.lead);
  const [v, setV] = useState({ name: lead?.name ?? '', phone: lead?.phone ?? '', email: lead?.email ?? '', consent: !!lead });
  const [tried, setTried] = useState(false);
  const errors = {
    name: nameOk(v.name) ? '' : 'Please enter your name.',
    phone: phoneOk(v.phone) ? '' : 'Enter a 10-digit Indian mobile number.',
    email: emailOk(v.email) ? '' : 'Enter a valid email address.',
    consent: v.consent ? '' : 'Please tick this so we can contact you about your design.',
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const bad = (Object.keys(errors) as (keyof typeof errors)[]).find((k) => errors[k]);
    if (bad) { document.getElementById(`f-${bad}`)?.focus(); return; }
    const s = useStore.getState();
    const now = new Date().toISOString();
    const l = { id: s.lead?.id ?? s.visitorId, name: v.name.trim(), phone: cleanPhone(v.phone), email: v.email.trim().toLowerCase(), consent: true as const, createdAt: s.lead?.createdAt ?? now, updatedAt: now, room: s.lead?.room ?? '', choices: s.lead?.choices ?? [] };
    keepLead(l);
    s.setLead(l);
  };
  const field = (k: 'name' | 'phone' | 'email', label: string, props: Record<string, string>) => (
    <label className={`ff${tried && errors[k] ? ' bad' : ''}`}>
      <span>{label}</span>
      <input id={`f-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} aria-invalid={tried && !!errors[k]} aria-describedby={`e-${k}`} data-testid={`lead-${k}`} {...props} />
      <span className="ff-err" id={`e-${k}`} role={tried && errors[k] ? 'alert' : undefined}>{tried ? errors[k] : ''}</span>
    </label>
  );
  return (
    <>
      <Head step={1} />
      <div className="details-grid">
        <section className="welcome-hero">
          <p className="eyebrow">Interior studio</p>
          <h1>Design your home</h1>
          <p className="lead">Tap anything in a real room and see it change. First, tell us who we are designing for.</p>
        </section>
        <form className="details" onSubmit={submit} noValidate data-testid="details-form">
          {field('name', 'Your name', { type: 'text', autoComplete: 'name' })}
          {field('phone', 'Mobile number', { type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '98765 43210' })}
          {field('email', 'Email', { type: 'email', inputMode: 'email', autoComplete: 'email', placeholder: 'you@example.com' })}
          <label className={`consent${tried && errors.consent ? ' bad' : ''}`}>
            <input id="f-consent" type="checkbox" checked={v.consent} onChange={(e) => setV({ ...v, consent: e.target.checked })} data-testid="lead-consent" />
            <span>Agneya / 360Eye may contact me about my design.</span>
          </label>
          <span className="ff-err" role={tried && errors.consent ? 'alert' : undefined}>{tried ? errors.consent : ''}</span>
          <button className="btn primary large" type="submit" data-testid="lead-continue">Continue</button>
          <p className="meta">We use your details only to contact you about this design.</p>
        </form>
      </div>
    </>
  );
}

function How({ rooms }: { rooms: { id: string; name: string }[] }) {
  const go = useStore((s) => s.go);
  return (
    <>
      <Head step={2} back={() => go('details')} />
      <section className="flow-title"><p className="eyebrow">Step 2</p><h1>How do you want to start?</h1></section>
      <section className="welcome-rooms two">
        <button className="room-card" onClick={() => go('rooms')} data-testid="how-demo">
          <img src={`${DATA}/rooms/${rooms[0]?.id ?? 'living-01'}/thumb.webp`} alt="" width="800" height="600" />
          <span className="room-card-text"><span className="room-card-name">Try a demo room</span><span className="meta">Ready in seconds</span></span>
        </button>
        <CustomCard />
      </section>
    </>
  );
}

function Rooms({ rooms }: { rooms: { id: string; name: string }[] }) {
  const go = useStore((s) => s.go);
  const start = useStore((s) => s.start);
  const data = useStore((s) => s.data);
  const kinds = data?.dataset.roomKinds ?? rooms.filter((r) => r.id !== 'custom').map((r) => ({ id: r.id, name: r.name, room: r.id as string | null, categories: [] }));
  return (
    <>
      <Head step={3} back={() => go('how')} />
      <section className="flow-title"><p className="eyebrow">Step 3</p><h1>Choose a room</h1></section>
      <section className="welcome-rooms" aria-label="Rooms">
        {kinds.map((k, i) => k.room && rooms.some((r) => r.id === k.room) ? (
          <button key={k.id} className="room-card" onClick={() => start(k.room!)} data-testid={`welcome-room-${k.room}`} style={{ animationDelay: `${i * 60}ms` }}>
            <img src={`${DATA}/rooms/${k.room}/thumb.webp`} alt="" width="800" height="600" loading="lazy" decoding="async" />
            <span className="room-card-text"><span className="room-card-name">{k.name}</span><span className="meta">Ready</span></span>
          </button>
        ) : (
          <div key={k.id} className="room-card soon" aria-disabled="true" data-testid={`soon-${k.id}`}>
            <span className="soon-face"><span className="soon-tag">Coming soon</span></span>
            <span className="room-card-text"><span className="room-card-name">{k.name}</span><span className="meta">Photo on its way</span></span>
          </div>
        ))}
      </section>
    </>
  );
}
