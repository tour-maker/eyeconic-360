"""Contact sheets for a category's colour previews.

    ../.venv-ai/bin/python -I tools/contact_sheet.py floor

- screenshots/<cat>-contact-previews.png: every approved colour preview, labelled Type › Variant › Colour
- screenshots/<cat>-contact-admin.png and -visitor.png: the captures from tests/floor-contact.mjs, tiled
"""
import json
import pathlib
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / 'screenshots'


def font(size):
    for f in ('/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc'):
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            pass
    return ImageFont.load_default()


def previews_sheet(cat_id):
    d = json.loads((ROOT / 'studio/catalogue/dataset.json').read_text())
    cat = next(c for c in d['categories'] if c['id'] == cat_id)
    items = [(t['name'], v['name'], c) for t in cat['types'] for v in t['variants'] for c in v['palette'] if c.get('previewApproved') and c.get('preview')]
    cell, cols, lab = 220, 6, 46
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * cell + 40, rows * (cell + lab) + 90), '#121318')
    dr = ImageDraw.Draw(sheet)
    dr.text((20, 22), f'{cat["name"]}: {len(items)} approved colour previews', fill='#E9E9EC', font=font(28))
    for i, (tn, vn, c) in enumerate(items):
        x, y = 20 + (i % cols) * cell, 80 + (i // cols) * (cell + lab)
        im = Image.open(ROOT / 'studio/catalogue' / c['preview'].split('?')[0]).convert('RGB').resize((cell - 12, cell - 12))
        sheet.paste(im, (x, y))
        dr.rectangle((x, y + cell - 4, x + 26, y + cell + 6), fill=c['hex'])
        dr.text((x + 32, y + cell - 6), c['name'], fill='#E9E9EC', font=font(15))
        dr.text((x, y + cell + 14), f'{tn} › {vn}', fill='#8B8F99', font=font(13))
    out = SHOTS / f'{cat_id}-contact-previews.png'
    sheet.save(out)
    return out, len(items)


def tile(folder, out, cols, width):
    files = sorted(folder.glob('*.png'))
    d = json.loads((ROOT / 'studio/catalogue/dataset.json').read_text())
    names = {f'{t["id"]}--{v["id"]}': f'{t["name"]} › {v["name"]}' for c in d['categories'] for t in c['types'] for v in t['variants']}
    dark = 'admin' in out.name
    ims = []
    for f in files:
        im = Image.open(f).convert('RGB')
        im = im.resize((width, round(im.height * width / im.width)))
        lab = Image.new('RGB', (width, im.height + 34), '#0E0F12' if dark else '#F3EFE8')
        ImageDraw.Draw(lab).text((4, 6), names.get(f.stem.split('-', 1)[1], f.stem), fill='#E9E9EC' if dark else '#2A2622', font=font(18))
        lab.paste(im, (0, 34))
        ims.append(lab)
    rows = [ims[i:i + cols] for i in range(0, len(ims), cols)]
    gap = 16
    H = sum(max(im.height for im in r) for r in rows) + gap * (len(rows) + 1)
    sheet = Image.new('RGB', (cols * width + gap * (cols + 1), H), '#0E0F12' if 'admin' in out.name else '#F3EFE8')
    y = gap
    for r in rows:
        for j, im in enumerate(r):
            sheet.paste(im, (gap + j * (width + gap), y))
        y += max(im.height for im in r) + gap
    sheet.save(out)
    return out, len(files)


if __name__ == '__main__':
    cat = sys.argv[1] if len(sys.argv) > 1 else 'floor'
    print(*previews_sheet(cat))
    base = SHOTS / f'{cat}-contact'
    if (base / 'admin').exists():
        print(*tile(base / 'admin', SHOTS / f'{cat}-contact-admin.png', 4, 420))
    if (base / 'visitor').exists():
        print(*tile(base / 'visitor', SHOTS / f'{cat}-contact-visitor.png', 4, 420))
