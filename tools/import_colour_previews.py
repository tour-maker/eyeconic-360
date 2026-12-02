"""Import colour preview images: <Category>/<Type>/<Variant>/<colour>.jpg (a .zip or a folder).

    ../.venv-ai/bin/python -I tools/import_colour_previews.py ~/Downloads/my-images.zip            # dry run: table only
    ../.venv-ai/bin/python -I tools/import_colour_previews.py ~/Downloads/my-images.zip --apply    # save

- Category, Type, Variant and colour are matched by name or id, ignoring case; hyphens and underscores
  count as spaces ("book-matched" = "Book matched", "statuario_white.jpg" = "Statuario white").
  If no exact match, a single colour whose name starts with the file name is accepted (shown as "prefix").
- Archived types are matched too (marked "archived").
- Nothing is ever created: unmatched categories, types, variants and colours are listed and skipped.
  Add them in /admin first, then run again.
- The dry run changes nothing. With --apply, matched images become 512 px WebP files in
  studio/catalogue/previews/<type>/<variant>/<colour>.webp (and the website copy), marked Approved.
"""
import io
import json
import pathlib
import re
import sys
import time
import zipfile

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = [ROOT / 'studio/catalogue/dataset.json', ROOT / 'web/public/studio/catalogue/dataset.json']
BASES = [ROOT / 'studio/catalogue', ROOT / 'web/public/studio/catalogue']
IMAGE = re.compile(r'\.(jpe?g|png|webp)$', re.I)


def norm(s):
    return re.sub(r'\s+', ' ', re.sub(r'[-_]+', ' ', s)).strip().lower()


def find(items, name, allow_prefix=False):
    """(item, how) by name or id; how = 'exact' | 'prefix' | None."""
    n = norm(name)
    hits = [x for x in items if n in (norm(x['name']), norm(x['id']))]
    if len(hits) == 1:
        return hits[0], 'exact'
    if allow_prefix and not hits:
        pre = [x for x in items if norm(x['name']).startswith(n + ' ') or norm(x['id']).startswith(n + ' ')]
        if len(pre) == 1:
            return pre[0], 'prefix'
    return None, ('ambiguous' if len(hits) > 1 else None)


def files_in(src):
    """[(parts, read_bytes)] for every image 4 levels deep."""
    out = []
    if src.suffix.lower() == '.zip':
        z = zipfile.ZipFile(src)
        for info in z.infolist():
            parts = [p for p in info.filename.split('/') if p]
            if info.is_dir() or not IMAGE.search(info.filename) or any(p.startswith(('.', '__MACOSX')) for p in parts):
                continue
            out.append((parts, lambda i=info: z.read(i)))
    else:
        for f in src.rglob('*'):
            if f.is_file() and IMAGE.search(f.name) and not any(p.startswith('.') for p in f.relative_to(src).parts):
                out.append((list(f.relative_to(src).parts), f.read_bytes))
    # a single wrapping folder (e.g. "images/Floor/...") is ignored
    if out and all(len(p) == 5 for p, _ in out) and len({p[0] for p, _ in out}) == 1:
        out = [(p[1:], r) for p, r in out]
    return out


def save_webp(data, rel):
    im = Image.open(io.BytesIO(data)).convert('RGB')
    s = min(im.size)
    im = im.crop(((im.width - s) // 2, (im.height - s) // 2, (im.width + s) // 2, (im.height + s) // 2)).resize((512, 512), Image.LANCZOS)
    for b in BASES:
        (b / rel).parent.mkdir(parents=True, exist_ok=True)
        im.save(b / rel, 'WEBP', quality=86, method=6)


def main(argv):
    if not argv or argv[0].startswith('-'):
        sys.exit(__doc__)
    src = pathlib.Path(argv[0]).expanduser()
    apply = '--apply' in argv
    d = json.loads(DATA[0].read_text())
    rows, matched = [], []
    for parts, read in sorted(files_in(src), key=lambda x: x[0]):
        path = '/'.join(parts)
        if len(parts) != 4:
            rows.append((path, 'skipped', 'not Category/Type/Variant/colour.jpg'))
            continue
        cat_n, type_n, var_n, file_n = parts
        colour_n = IMAGE.sub('', file_n)
        cat, how = find(d['categories'], cat_n)
        if not cat:
            rows.append((path, 'UNMATCHED', f'category "{cat_n}"' + (' (ambiguous)' if how else '')))
            continue
        active = cat.get('types', []) + [t for g in cat.get('groups', []) for t in g['types']]
        t, how = find(active + cat.get('archived', []), type_n)
        if not t:
            rows.append((path, 'UNMATCHED', f'type "{type_n}" in {cat["name"]} (not created; add it in /admin first)'))
            continue
        arch = ' (archived type)' if t not in active else ''
        v, how = find(t['variants'], var_n)
        if not v:
            rows.append((path, 'UNMATCHED', f'variant "{var_n}" of {t["name"]}'))
            continue
        c, how = find(v['palette'], colour_n, allow_prefix=True)
        if not c:
            rows.append((path, 'UNMATCHED', f'colour "{colour_n}" in {t["name"]} › {v["name"]} (has: {", ".join(x["name"] for x in v["palette"])})'))
            continue
        target = f'{cat["name"]} › {t["name"]} › {v["name"]} › {c["name"]}'
        rows.append((path, 'match' if how == 'exact' else 'match (prefix)', target + arch + (' · replaces approved image' if c.get('previewApproved') else '')))
        matched.append((read, t, v, c))

    w = max([len(r[0]) for r in rows] + [4])
    print(f'{"FILE".ljust(w)}  {"RESULT".ljust(14)}  TARGET / REASON')
    for f, r, why in rows:
        print(f'{f.ljust(w)}  {r.ljust(14)}  {why}')
    un = sum(1 for r in rows if r[1] != 'match' and not r[1].startswith('match'))
    print(f'\n{len(matched)} matched, {un} unmatched or skipped.')
    if not apply:
        print('Dry run: nothing saved. Run again with --apply to save the matched images.')
        return
    stamp = format(int(time.time()), 'x')
    for read, t, v, c in matched:
        rel = f'previews/{t["id"]}/{v["id"]}/{c["id"]}.webp'
        save_webp(read(), rel)
        c['preview'] = f'{rel}?v={stamp}'
        c['previewApproved'] = True
        c.pop('previewPlaceholder', None)
    text = json.dumps(d, indent=2, ensure_ascii=False) + '\n'
    for p in DATA:
        p.write_text(text)
    print(f'Saved {len(matched)} colour previews (Approved) and dataset.json.')


if __name__ == '__main__':
    main(sys.argv[1:])
