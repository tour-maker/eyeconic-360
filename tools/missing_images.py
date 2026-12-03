"""Write MISSING-IMAGES.md: every type, variant and colour without a real image, as ChatGPT-ready lines, max 10 a batch.

    python3 tools/missing_images.py      # run again after each import; the list gets shorter

A placeholder, or a path whose file is gone, counts as missing. A variant that only borrows a colour's image counts too.
Every path is checked with the import matcher to lead back to exactly that item.
"""
import json, pathlib, re, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from names import find  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
CAT = ROOT / 'studio/catalogue'
BATCH = 10


def real(x):
    p = (x.get('preview') or '').split('?')[0]
    return bool(p) and not x.get('previewPlaceholder') and (CAT / p).exists()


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


def main():
    d = json.loads((CAT / 'dataset.json').read_text())
    out, table, batch = [], [], 0
    rows = [(cat, *lines_for(d, cat, cat['types'])) for cat in d['categories']]
    hidden = sum(len(v.get('archivedColours', [])) for c in d['categories'] for t in c['types'] for v in t['variants'])
    for cat, h, c in rows:
        n = sum(p.endswith('/_type.jpg') for p, _ in h)
        table.append((cat['name'], n, len(h) - n, len(c)))
    total = [sum(r[i] for r in table) for i in (1, 2, 3)]
    for part, (title, pick) in enumerate((('Type and variant images', 1), ('Colours on your lists', 2)), 1):
        count = sum(len(r[pick]) for r in rows)
        out.append(f'\n# Part {part}: {title} ({count})\n')
        for r in rows:
            ls, cn = r[pick], {'wall': 'Walls'}.get(r[0]['id'], r[0]['name'])
            if ls:
                out.append(f'\n## {cn}: {len(ls)}')
            for i in range(0, len(ls), BATCH):
                batch += 1
                out.append(f'\n### Batch {batch} · {cn} · {title}\n\n```text')
                out.extend(f'{p} — {x[:1].upper() + x[1:]}' for p, x in ls[i:i + BATCH])
                out.append('```')
    first = [
        '# Missing images', '',
        f'**{sum(total)} images missing** ({total[0]} types, {total[1]} variants, {total[2]} colours) in {batch} batches. '
        f'{hidden} hidden colours and the archived types are not counted.', '',
        '| Category | Types | Variants | Colours | Total |', '|---|---|---|---|---|',
        *[f'| {a} | {t} | {v} | {c} | {t + v + c} |' for a, t, v, c in table],
        f'| **Total** | **{total[0]}** | **{total[1]}** | **{total[2]}** | **{sum(total)}** |', '',
        '## How to use', '',
        '1. Paste this into ChatGPT once, then one batch at a time:', '', '```text',
        'Make one separate square image (1:1, at least 1024 px) for each line. The text before the dash is the file name and folder; the text after it is what to show.',
        'Style: ' + d['prompt'].replace('{type}, {variant}, {finish}, {colour}, ', '') + '. Keep the same room, camera angle and light for every image of one type. Show the colour accurately.',
        'Check that every file holds the picture its name describes. Then give me one zip with exactly these folders and file names.', '```', '',
        '2. Put the zip in Downloads and ask for the import (dry run first). Then run `python3 tools/missing_images.py` to refresh this list.',
    ]
    (ROOT / 'MISSING-IMAGES.md').write_text('\n'.join(first + out) + '\n')
    print(f'{sum(total)} missing: {total[0]} types, {total[1]} variants, {total[2]} colours, {batch} batches; {hidden} colours hidden')
    for r in table:
        print(r)


if __name__ == '__main__':
    main()
