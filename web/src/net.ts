// Downloads that never hang: if nothing at all arrives for 10 s the request is dropped and tried again, up to 3 times.
// A slow connection that still moves is left alone.
const RETRIES = 3;
const stallMs = () => (window as unknown as { __eyeStallMs?: number }).__eyeStallMs ?? 10_000;
let lastByte = 0;
let retryNo = 0;
const listeners = new Set<(n: number) => void>();
/** Told the retry number (1..3) while something is being retried, 0 when it arrived. */
export function onRetry(fn: (n: number) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
const tell = (n: number) => { if (n !== retryNo) { retryNo = n; listeners.forEach((f) => f(n)); } };

class Permanent extends Error {}

async function once(url: string, again: boolean): Promise<Blob> {
  const stop = new AbortController();
  lastByte = Date.now();
  const t = setInterval(() => { if (Date.now() - lastByte > stallMs()) stop.abort(); }, 250);
  try {
    // a retry must not wait behind the stuck request
    const res = await fetch(url, { signal: stop.signal, ...(again ? { cache: 'reload' as const } : {}) });
    lastByte = Date.now();
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) throw new Permanent(`Could not load ${url} (${res.status})`);
    if (!res.ok) throw new Error(String(res.status));
    const type = res.headers.get('content-type') ?? '';
    if (!res.body) return await res.blob();
    const reader = res.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      lastByte = Date.now();
      if (done) break;
      parts.push(value as Uint8Array<ArrayBuffer>);
    }
    return new Blob(parts, { type });
  } finally { clearInterval(t); }
}

/** quiet = background work: retried too, but the visitor is not told. */
export async function getBlob(url: string, quiet = false): Promise<Blob> {
  for (let i = 0; ; i++) {
    try {
      const b = await once(url, i > 0);
      if (i && !quiet) tell(0);
      return b;
    } catch (e) {
      if (e instanceof Permanent || i >= RETRIES) { if (!quiet) tell(0); throw e instanceof Permanent ? e : new Error('The connection is very slow right now.'); }
      if (!quiet) tell(i + 1);
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
}

/** Is the internet really there? navigator.onLine stays true on a stand Wi-Fi without internet: any answer from our server
 *  (even an error page) means yes; refused or nothing within 4 s means no. Remembered for 10 s. */
let reach: { at: number; p: Promise<boolean> } | null = null;
export function reachable(): Promise<boolean> {
  if (!navigator.onLine) return Promise.resolve(false);
  if (reach && Date.now() - reach.at < 10_000) return reach.p;
  const p = fetch(`/api/generate/providers?ping=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).then(() => true, () => false);
  reach = { at: Date.now(), p };
  return p;
}
