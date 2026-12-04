// Solid glass on slow devices: the frosted blur is the most expensive thing on screen. Switches to solid panels
// (same colours, no blur, no blurred backdrop glow) when the device has little memory or few cores, or when the
// frame rate stays low. Remembered on this device. ?glass=solid or ?glass=blur forces either (for testing).
const KEY = 'eye-glass';

function set(mode: 'solid' | 'blur', why: string) {
  document.documentElement.dataset.glass = mode;
  ((window as any).__agneya ??= {}).glass = { mode, why };
}

export function startGlassWatch() {
  const forced = new URLSearchParams(location.search).get('glass');
  if (forced === 'solid' || forced === 'blur') {
    set(forced, 'forced');
    try { if (forced === 'blur') localStorage.removeItem(KEY); } catch { /* private mode */ }
    return;
  }
  try { if (localStorage.getItem(KEY) === 'solid') { set('solid', 'remembered'); return; } } catch { /* private mode */ }
  const nav = navigator as Navigator & { deviceMemory?: number };
  if ((nav.deviceMemory && nav.deviceMemory <= 2) || (nav.hardwareConcurrency && nav.hardwareConcurrency <= 2)) { set('solid', 'small device'); return; }
  set('blur', 'ok');
  // watch the frame rate for 30 s, starting 3 s after load (not while the first images decode): three slow 2 s
  // windows in a row switch to solid
  let slow = 0, frames = 0, start = 0, stopAt = 0;
  const tick = (now: number) => {
    if (document.hidden) { start = 0; requestAnimationFrame(tick); return; }
    if (!start) { start = now; frames = 0; stopAt ||= now + 30000; }
    frames++;
    if (now - start >= 2000) {
      const fps = (frames * 1000) / (now - start);
      slow = fps < 40 ? slow + 1 : 0;
      if (slow >= 3) {
        set('solid', `low frame rate (${Math.round(fps)} fps)`);
        try { localStorage.setItem(KEY, 'solid'); } catch { /* private mode */ }
        return;
      }
      start = now; frames = 0;
    }
    if (now < stopAt) requestAnimationFrame(tick);
  };
  const begin = () => window.setTimeout(() => requestAnimationFrame(tick), 3000);
  if (document.readyState === 'complete') begin(); else window.addEventListener('load', begin, { once: true });
}
