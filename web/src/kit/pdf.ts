// A tiny PDF writer (no dependency): every page is one full-page JPEG (drawn on a canvas, so our own fonts and pictures
// look exactly right) plus an invisible text layer at the same places, so the words can be searched, selected and read
// by tools (tests/design-kit.mjs reads them with pdfjs). Optional link areas (a design link) become clickable.

/** A word or line drawn on the page, in page points from the top-left (y = baseline). */
export interface TextRun { x: number; y: number; size: number; text: string }
export interface LinkArea { x: number; y: number; w: number; h: number; url: string }
export interface PdfPage { jpeg: Uint8Array; px: [number, number]; text: TextRun[]; links?: LinkArea[] }

// WinAnsi (the standard Helvetica's encoding) for the characters we use; anything else becomes '?'.
const WIN: Record<string, number> = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99, '›': 0x9b, '‹': 0x8b };
function pdfString(s: string): string {
  let out = '(';
  for (const ch of s.replace(/₹/g, 'Rs ')) {
    let code = ch.charCodeAt(0);
    if (ch.length > 1 || (code > 126 && code < 160) || code > 255) code = WIN[ch] ?? 63;
    if (code < 32) code = 32;
    if (code === 40 || code === 41 || code === 92) out += '\\' + String.fromCharCode(code);
    else if (code > 126) out += '\\' + code.toString(8).padStart(3, '0');
    else out += String.fromCharCode(code);
  }
  return out + ')';
}
const n2 = (v: number) => (Math.round(v * 100) / 100).toString();

/** The PDF bytes. size = page size in points (e.g. 960 x 540 for 16:9). */
export function makePdf(pages: PdfPage[], size: [number, number], info: { title: string; author: string }): Blob {
  const enc = new TextEncoder();
  const parts: (Uint8Array | string)[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (p: Uint8Array | string) => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); pos += b.length; };
  const obj = (id: number, body: string | (Uint8Array | string)[]) => {
    offsets[id] = pos;
    push(`${id} 0 obj\n`);
    if (typeof body === 'string') push(body); else body.forEach(push);
    push('\nendobj\n');
  };
  const [W, H] = size;
  // ids: 1 catalog, 2 pages, 3 font, 4 info, then 3 per page (page, contents, image)
  const pageId = (i: number) => 5 + i * 3;
  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // binary marker comment
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const date = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  obj(4, `<< /Title ${pdfString(info.title)} /Author ${pdfString(info.author)} /Producer (360Eye studio) /CreationDate (D:${date}Z) >>`);
  pages.forEach((p, i) => {
    const id = pageId(i);
    const sx = W / p.px[0], sy = H / p.px[1];
    let content = `q ${n2(W)} 0 0 ${n2(H)} 0 0 cm /Im0 Do Q\nBT 3 Tr\n`;
    for (const t of p.text) {
      if (!t.text.trim()) continue;
      content += `/F1 ${n2(t.size * sy)} Tf 1 0 0 1 ${n2(t.x * sx)} ${n2(H - t.y * sy)} Tm ${pdfString(t.text)} Tj\n`;
    }
    content += 'ET';
    const annots = (p.links ?? []).map((l) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${n2(l.x * sx)} ${n2(H - (l.y + l.h) * sy)} ${n2((l.x + l.w) * sx)} ${n2(H - l.y * sy)}] /A << /S /URI /URI ${pdfString(l.url)} >> >>`);
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n2(W)} ${n2(H)}] /Resources << /Font << /F1 3 0 R >> /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`);
    const c = enc.encode(content);
    obj(id + 1, [`<< /Length ${c.length} >>\nstream\n`, c, '\nendstream']);
    obj(id + 2, [`<< /Type /XObject /Subtype /Image /Width ${p.px[0]} /Height ${p.px[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream']);
  });
  const count = pageId(pages.length);
  const xref = pos;
  let x = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let id = 1; id < count; id++) x += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}
