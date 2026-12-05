import sharp from 'sharp';

export const dataUrl = async (buf, maxPx) => {
  const jpg = await sharp(buf).rotate().resize(maxPx, maxPx, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
  return 'data:image/jpeg;base64,' + jpg.toString('base64');
};
export const shrink = (buf, maxPx) => sharp(buf).rotate().resize(maxPx, maxPx, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** Retry 429/503 with the server's Retry-After (or a growing wait). */
export async function post(url, init, { tries = 5, label = 'model' } = {}) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(300_000) });
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      const ra = res.headers.get('retry-after');
      await sleep(Math.min(60, ra !== null && Number.isFinite(Number(ra)) ? Number(ra) : 10 * (i + 1)) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${label} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }
}
