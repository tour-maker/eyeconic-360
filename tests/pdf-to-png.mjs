// Render a PDF's pages to PNG with pdfjs-dist inside headless Chromium (no poppler needed).
// usage: node tests/pdf-to-png.mjs <file.pdf> <outdir> [scale]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [pdf, out, scale = '1'] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const PJ = path.join(here, '../web/node_modules/pdfjs-dist/build/');
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const p = await b.newPage();
await p.route('http://x/**', (r) => {
  const u = new URL(r.request().url());
  if (u.pathname === '/') return r.fulfill({ body: '<html><body></body></html>', contentType: 'text/html' });
  const f = u.pathname === '/doc.pdf' ? pdf : PJ + path.basename(u.pathname);
  r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.pdf') ? 'application/pdf' : 'text/javascript' });
});
await p.goto('http://x/');
const n = await p.evaluate(async (scale) => {
  const pj = await import('http://x/pdf.min.mjs');
  pj.GlobalWorkerOptions.workerSrc = 'http://x/pdf.worker.min.mjs';
  const d = await pj.getDocument('http://x/doc.pdf').promise;
  window.__out = [];
  for (let i = 1; i <= d.numPages; i++) {
    const pg = await d.getPage(i);
    const vp = pg.getViewport({ scale: +scale });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    window.__out.push(c.toDataURL('image/png'));
  }
  return d.numPages;
}, scale);
for (let i = 0; i < n; i++) {
  const u = await p.evaluate((i) => window.__out[i], i);
  fs.writeFileSync(path.join(out, `p${String(i + 1).padStart(2, '0')}.png`), Buffer.from(u.split(',')[1], 'base64'));
}
console.log('pages', n);
await b.close();
