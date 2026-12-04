"""Import preview images (a .zip or a folder):
    <Category>/<Type>/<Variant>/<colour>.jpg    a colour
    <Category>/<Type>/<Variant>/_variant.jpg    the variant's own image
    <Category>/<Type>/_type.jpg                 the type's own image

    ../.venv-ai/bin/python -I tools/import_colour_previews.py ~/Downloads/my-images.zip            # dry run: table only
    ../.venv-ai/bin/python -I tools/import_colour_previews.py ~/Downloads/my-images.zip --apply    # save
    ... --apply --not-approved    # save, but leave them for review in the admin

- Names are matched by tools/names.py: case, "&"/"and", "×"/"x", hyphens/underscores, spaces, plurals and
  `aliases` are ignored; finish words before a size are dropped for variants ("Glossy-800x1600" = 800 × 1600).
  A single colour whose name starts with the file name is also accepted (shown as "prefix").
- Archived types are matched too (marked "archived").
- Nothing is ever created: unmatched categories, types, variants and colours are listed and skipped.
  Add them in /admin first, then run again.
- The dry run changes nothing. With --apply, matched images become 512 px WebP files in
  studio/catalogue/previews/<type>/<variant>/<colour>.webp (and the website copy), marked Approved.
  missing/*.md and missing/PROGRESS.md are then refreshed.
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


sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from names import find  # noqa: E402


def files_in(src):
    """[(parts, read_bytes)] for every image."""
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
    approve = '--not-approved' not in argv  # --not-approved: shown on the site, marked for review in the admin
    d = json.loads(DATA[0].read_text())
    rows, matched = [], []
    files = files_in(src)
    # a single wrapping folder (e.g. "images/Floor/...") is ignored
    if files and len({p[0] for p, _ in files}) == 1 and all(len(p) > 1 for p, _ in files) and not find(d['categories'], files[0][0][0])[0]:
        files = [(p[1:], r) for p, r in files]
    seen = {}
    for parts, read in sorted(files, key=lambda x: x[0]):
        path = '/'.join(parts)
        stem = IMAGE.sub('', parts[-1]).lower()
        kind = 'type' if stem == '_type' else 'variant' if stem == '_variant' else 'colour'
        if len(parts) != (3 if kind == 'type' else 4):
            rows.append((path, 'skipped', 'not Category/Type/_type.jpg, Category/Type/Variant/_variant.jpg or Category/Type/Variant/colour.jpg'))
            continue
        cat, how = find(d['categories'], parts[0])
        if not cat:
            rows.append((path, 'UNMATCHED', f'category "{parts[0]}"' + (' (ambiguous)' if how else '')))
            continue
        active = cat.get('types', []) + [t for g in cat.get('groups', []) for t in g['types']]
        t, thow = find(active + cat.get('archived', []), parts[1])
        if not t:
            rows.append((path, 'UNMATCHED', f'type "{parts[1]}" in {cat["name"]} (not created; add it in /admin first)'))
            continue
        item, rel, target, how = t, f'previews/{t["id"]}.webp', f'{cat["name"]} › {t["name"]} (type image)', 'exact'
        if kind != 'type':
            v, vhow = find(t['variants'], parts[2], allow_trim=True)
            if not v:
                rows.append((path, 'UNMATCHED', f'variant "{parts[2]}" of {t["name"]}'))
                continue
            item, rel, target = v, f'previews/{t["id"]}/{v["id"]}.webp', f'{cat["name"]} › {t["name"]} › {v["name"]} (variant image)'
            how = 'exact' if vhow == 'exact' else f'variant {vhow}'
            if kind == 'colour':
                c, chow = find(v['palette'] + v.get('archivedColours', []), IMAGE.sub('', parts[3]), allow_prefix=True)
                if not c:
                    rows.append((path, 'UNMATCHED', f'colour "{IMAGE.sub("", parts[3])}" in {t["name"]} › {v["name"]}' + (' (ambiguous)' if chow else '') + f' (has: {", ".join(x["name"] for x in v["palette"])})'))
                    continue
                item, rel, target = c, f'previews/{t["id"]}/{v["id"]}/{c["id"]}.webp', f'{cat["name"]} › {t["name"]} › {v["name"]} › {c["name"]}'
                how = chow if vhow == 'exact' else f'{chow}, variant {vhow}'
        if rel in seen:
            rows.append((path, 'UNMATCHED', f'same target as {seen[rel]}'))
            continue
        seen[rel] = path
        hid = kind == 'colour' and not any(k is item for k in v['palette'])
        note = (' (hidden colour: shown again)' if hid else '') + (' (archived type)' if t not in active else '') + (' · replaces approved image' if item.get('previewApproved') and item.get('preview') else '')
        rows.append((path, 'match' if how == 'exact' else f'match ({how})', target + note))
        matched.append((read, rel, item))

    w = max([len(r[0]) for r in rows] + [4])
    print(f'{"FILE".ljust(w)}  {"RESULT".ljust(30)}  TARGET / REASON')
    for f, r, why in rows:
        print(f'{f.ljust(w)}  {r.ljust(30)}  {why}')
    un = sum(1 for r in rows if r[1] != 'match' and not r[1].startswith('match'))
    print(f'\n{len(matched)} matched, {un} unmatched or skipped.')
    if not apply:
        print('Dry run: nothing saved. Run again with --apply to save the matched images.')
        return
    stamp = format(int(time.time()), 'x')
    for read, rel, c in matched:
        for cat in d['categories']:  # an image brings a hidden colour back
            for t in cat['types'] + cat.get('archived', []):
                for v in t['variants']:
                    if any(k is c for k in v.get('archivedColours', [])):
                        v['archivedColours'] = [k for k in v['archivedColours'] if k is not c]
                        v['palette'].append(c)
        save_webp(read(), rel)
        c['preview'] = f'{rel}?v={stamp}'
        c['previewApproved'] = approve
        c.pop('previewPlaceholder', None)
        c.pop('previewBad', None)
    text = json.dumps(d, indent=2, ensure_ascii=False) + '\n'
    for p in DATA:
        p.write_text(text)
    print(f"Saved {len(matched)} previews ({'Approved' if approve else 'not approved: review them in the admin'}) and dataset.json.")
    # small thumbnails for the website and admin (needs cwebp; skipped with a note if it is missing)
    import subprocess
    subprocess.run([sys.executable, '-I', str(pathlib.Path(__file__).with_name('make_thumbs.py'))], check=False)
    import missing_images  # keep missing/*.md and PROGRESS.md up to date
    missing_images.main()


if __name__ == '__main__':
    main(sys.argv[1:])
