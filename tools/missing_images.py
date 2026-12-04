"""Write missing/01-floor.md ... 10-decor.md (one ChatGPT-ready file per category) and missing/PROGRESS.md.

    python3 tools/missing_images.py      # also runs by itself after every image import

A placeholder, an image marked bad in the admin's Review mode, or a path whose file is gone, counts as missing. A variant that only borrows a colour's image counts too.
Every path is checked with the import matcher to lead back to exactly that item. Hidden colours and archived types are left out.
"""
import json, pathlib, re, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from names import find  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
CAT = ROOT / 'studio/catalogue'
BATCH = 10


def real(x):
    p = (x.get('preview') or '').split('?')[0]
    return bool(p) and not x.get('previewPlaceholder') and not x.get('previewBad') and (CAT / p).exists()


def slug(s, lower=False):
    s = s.replace('&', 'and').replace('×', 'x')
    s = re.sub(r'(\d)\s*x\s*(\d)', r'\1x\2', s)
    s = re.sub(r'[^A-Za-z0-9]+', '-', s).strip('-')
    return s.lower() if lower else s


def name_for(items, item, lower=False, **kw):
    """A file/folder name the importer resolves to exactly this item."""
    for n in [slug(item['name'], lower), slug(item['id'], lower)]:
        if find(items, n, **kw)[0] is item:
            return n
    raise SystemExit(f'no unambiguous name for {item["name"]} ({item["id"]})')


def tail(v):
    s = v.get('spec', '')
    s = s[len(v['name']) + 3:] if s.startswith(v['name'] + ' · ') else s
    s = s.replace(' · ', ', ')
    return '' if s.lower() in ('', v['name'].lower()) or 'look' in s.lower() and v['name'].lower() in s.lower() else s


def low(s):
    """Lower case, keeping AC, WC, TV, POP, BLDC."""
    return ' '.join(w if re.fullmatch(r'[A-Z]{2,}', w) else w.lower() for w in s.split())


SUBJECT = {'floor': 'floor', 'wall': 'wall finish', 'ceiling': 'ceiling'}


def lines_for(d, cat, types):
    """(head lines for types and variants, colour lines)"""
    head, cols = [], []
    allt = cat['types'] + cat.get('archived', [])
    cn = {'wall': 'Walls'}.get(cat['id']) or name_for(d['categories'], cat)
    assert find(d['categories'], cn)[0] is cat
    noun = SUBJECT.get(cat['id'], '')
    for t in types:
        tn = name_for(allt, t)
        tl = low(t['name'])
        what = tl if not noun or any(w in tl for w in ('floor', 'ceiling', 'paint', 'wallpaper', 'panelling', 'cladding', 'tile')) else f'{tl} {noun}'
        if t['id'] in ('wall-tile', 'vitrified-tile'):
            what = f'{tl} {noun.split()[0] if noun else ""}'.strip() if 'wall' not in tl else tl
        if not real(t):
            head.append((f'{cn}/{tn}/_type.jpg', f'{what}, the typical look of this type in a room'))
        for v in t['variants']:
            vn = name_for(t['variants'], v, allow_trim=True)
            x = tail(v)
            vl = re.sub(r'(\d+) x (\d+)', r'\1 × \2 mm', low(v['name'])) if re.match(r'^\d+ x \d+$', v['name']) else low(v['name'])
            x = re.sub(r'^\d+ × \d+ mm,?\s*', '', x) if vl[:1].isdigit() and '×' in vl else x
            w2 = what
            if t['id'] == 'granite':
                vl += '-finish'
            for a, b in (('solid wood', 'wooden flooring'), ('wall to wall', 'carpet & rugs'), ('rug', 'carpet & rugs'), ('runner', 'carpet & rugs')):
                if vl == a and what == b:
                    w2 = {'solid wood': 'flooring', 'wall to wall': 'carpet', 'rug': '', 'runner': 'rug'}[a]
            base = f'{vl} {w2}'.strip() + (f', {x}' if x else '')
            if not real(v):
                head.append((f'{cn}/{tn}/{vn}/_variant.jpg', base))
            for c in v['palette']:
                if not real(c):
                    cols.append((f'{cn}/{tn}/{vn}/{name_for(v["palette"], c, True, allow_prefix=True)}.jpg', f'{base}, in {low(c["name"])} ({c["hex"]})'))
    return head, cols


ORDER = [('floor', 'Floor', '01-floor'), ('wall', 'Walls', '02-walls'), ('furniture', 'Furniture', '03-furniture'),
         ('bedroom', 'Bedroom', '04-bedroom'), ('curtain', 'Curtains & rugs', '05-curtains-and-rugs'), ('electric', 'Electric', '06-electric'),
         ('kitchen', 'Kitchen', '07-kitchen'), ('bathroom', 'Bathroom', '08-bathroom'), ('ceiling', 'Ceiling', '09-ceiling'), ('artifacts', 'Decor', '10-decor')]


def style(d):
    return [
        'Make one separate square image (1:1, at least 1024 px) for each line. The text before the dash is the folder and file name; the text after it is what to show.',
        'Style: ' + d['prompt'].replace('{type}, {variant}, {finish}, {colour}, ', '') + '. Keep the same room, camera angle and light for every image of one type. Show colours accurately.',
        'Before you zip, check that every file holds the picture its name describes. Use exactly these folders and file names.',
    ]


def main():
    d = json.loads((CAT / 'dataset.json').read_text())
    out = ROOT / 'missing'
    out.mkdir(exist_ok=True)
    cats = {c['id']: c for c in d['categories']}
    order = ORDER + [(c['id'], c['name'], f'{len(ORDER) + i:02d}-{slug(c["name"], True)}') for i, c in enumerate((c for c in d['categories'] if c['id'] not in {o[0] for o in ORDER}), 1)]
    rows = []
    for cid, title, file in order:
        if cid not in cats:
            continue
        head, cols = lines_for(d, cats[cid], cats[cid]['types'])
        types = [x for x in head if x[0].endswith('/_type.jpg')]
        variants = [x for x in head if not x[0].endswith('/_type.jpg')]
        ls = types + variants + cols
        n = (len(ls) + BATCH - 1) // BATCH
        rows.append((title, file, len(types), len(variants), len(cols), len(ls), n))
        txt = [f'# {title}: {len(ls)} images, {n} batches' if ls else f'# {title}: done', '']
        if ls:
            txt += ['## Paste this once per chat', '', '```text', *style(d), '```', '']
            for i in range(n):
                txt += [f'## Batch {i + 1} of {n}', '', '```text', f'Batch {i + 1} of {n} — do these, then zip them with the exact folders:', '']
                txt += [f'{p} — {x[:1].upper() + x[1:]}' for p, x in ls[i * BATCH:(i + 1) * BATCH]]
                txt += ['```', '']
            txt += ['## At the end', '', '```text', 'When all batches are done, give me ONE zip with everything for this category.', '```']
        else:
            txt += ['Every image of this category is in.']
        (out / f'{file}.md').write_text('\n'.join(txt) + '\n')
    t = [sum(r[i] for r in rows) for i in range(2, 7)]
    prog = ['# Image progress', '', 'Updated automatically after every image import.', '',
            '| Category | Types | Variants | Colours | Images left | Batches left | Status |', '|---|---|---|---|---|---|---|',
            *[f'| [{a}]({f}.md) | {x} | {y} | {z} | {i} | {n} | {"To do" if i else "Done"} |' for a, f, x, y, z, i, n in rows],
            f'| **Total** | **{t[0]}** | **{t[1]}** | **{t[2]}** | **{t[3]}** | **{t[4]}** | **{sum(not r[5] for r in rows)} of {len(rows)} done** |']
    log = out / 'import-log.md'   # hand-kept list of what each import added; kept across rebuilds
    if log.exists():
        prog += ['', log.read_text().strip()]
    (out / 'PROGRESS.md').write_text('\n'.join(prog) + '\n')
    (ROOT / 'MISSING-IMAGES.md').write_text('# Missing images\n\nNow one file per category: see [missing/PROGRESS.md](missing/PROGRESS.md).\n')
    print(f'{t[3]} images missing in {t[4]} batches (missing/PROGRESS.md updated)')
    for r in rows:
        print(f'  {r[0]}: {r[5]} images, {r[6]} batches')


if __name__ == '__main__':
    main()
