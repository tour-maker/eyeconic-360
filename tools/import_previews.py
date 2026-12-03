"""Import a folder of preview images into the dataset (Approved, not placeholders).

    ../.venv-ai/bin/python tools/import_previews.py <unzipped>/floor floor

Layout: <dir>/<type>/<variant>.jpg (folder = type, file = variant).
- A file whose name starts with an existing variant id (or its size, 600x600 = 600-x-600) becomes that
  variant's preview; other files become new variants of the type.
- A folder with no matching type becomes a new type in the given category, or in its archive when the
  category already has 4 types.
- Each image is centre-cropped to a 512 px square WebP in studio/catalogue/previews/<type>/<variant>.webp
  (and the website copy). The type preview is its first variant (in order) with an image. All are marked previewApproved.
"""
import copy
import json
import pathlib
import re
import sys
import time

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = [ROOT / 'studio/catalogue/dataset.json', ROOT / 'web/public/studio/catalogue/dataset.json']
PREV = [ROOT / 'studio/catalogue', ROOT / 'web/public/studio/catalogue']

# names and spec lines for files that are new variants, and settings for new types
NEW_VARIANTS = {
    ('granite', 'tan-brown'): ('Tan brown', 'Tan Brown · deep brown, black speckles'),
    ('granite', 'black-galaxy'): ('Black galaxy', 'Black Galaxy · gold speckles'),
    ('granite', 'steel-grey'): ('Steel grey', 'Steel Grey · black and white speckles'),
    ('vitrified-tile', 'wood-look-plank'): ('Wood-look plank', 'Wood-look plank · natural oak tone'),
    ('carpet', 'plush-ivory'): ('Plush ivory', 'Plush · soft and thick'),
    ('carpet', 'carpet-tiles-charcoal'): ('Carpet tiles', 'Carpet tiles · laid in alternating direction'),
    ('kota-stone', 'kota-brown'): ('Kota brown', 'Kota brown · honed slabs'),
    ('kota-stone', 'kota-blue-honed'): ('Kota blue', 'Kota blue · honed, 600 × 600 mm'),
    ('terrazzo', 'classic-ivory'): ('Classic ivory', 'Classic ivory · grey, black and tan chips'),
}
NEW_TYPES = {
    'kota-stone': ('Kota stone', ['honed', 'natural', 'polished'], ['kota', 'jaisalmer', 'grey_tile']),
    'terrazzo': ('Terrazzo', ['polished', 'honed', 'matt'], ['terrazzo', 'white_quartz', 'beige_marble']),
}


def norm(s):
    return re.sub(r'(\d+)x(\d+)', r'\1-x-\2', s.lower())


def to_webp(src, dest_rel):
    im = Image.open(src).convert('RGB')
    s = min(im.size)
    im = im.crop(((im.width - s) // 2, (im.height - s) // 2, (im.width + s) // 2, (im.height + s) // 2)).resize((512, 512), Image.LANCZOS)
    for base in PREV:
        out = base / dest_rel
        out.parent.mkdir(parents=True, exist_ok=True)
        im.save(out, 'WEBP', quality=86, method=6)
    return (PREV[0] / dest_rel).stat().st_size


def main(src_dir, cat_id):
    src = pathlib.Path(src_dir)
    d = json.loads(DATA[0].read_text())
    cat = next(c for c in d['categories'] if c['id'] == cat_id)
    lib = {c['id']: c for p in d['palettes'] for c in p['colours']}
    stamp = format(int(time.time()), 'x')
    report = []

    def find_type(tid):
        for c in d['categories']:
            for t in c.get('types', []) + c.get('archived', []):
                if t['id'] == tid:
                    return t, c
        return None, None

    for folder in sorted(p for p in src.iterdir() if p.is_dir()):
        tid = folder.name
        t, home = find_type(tid)
        if not t:
            name, finishes, colours = NEW_TYPES[tid]
            t = {'id': tid, 'name': name, 'preview': '', 'variants': [],
                 'prompt': f'a {{variant}} {name.lower()}, {{finish}} finish, {{colour}}, photorealistic, same camera angle, same lighting'}
            t['_new'] = (finishes, colours)
            where = 'types' if len(cat.get('types', [])) < 4 else 'archived'
            cat.setdefault(where, []).append(t)
            home = cat
            report.append(f'new type {name} -> {cat["name"]} {"(archived: " + cat["name"] + " already has 4 types)" if where == "archived" else ""}')
        first = None
        for f in sorted(folder.glob('*.jpg')) + sorted(folder.glob('*.png')) + sorted(folder.glob('*.webp')):
            stem = f.stem
            v = next((v for v in t['variants'] if norm(stem) == v['id'] or norm(stem).startswith(v['id'] + '-') or norm(stem).endswith('-' + v['id'])), None)
            if not v:
                name, spec = NEW_VARIANTS.get((tid, stem), (stem.replace('-', ' ').capitalize(), ''))
                if '_new' in t:
                    finishes, colours = t['_new']
                    palette = [{'id': c, 'name': lib[c]['name'], 'hex': lib[c]['hex'], 'preview': ''} for c in colours if c in lib]
                    v = {'id': stem, 'name': name, 'spec': spec, 'preview': '', 'options': {'finish': [{'id': f, 'name': f.capitalize(), 'hex': '#B9B4AC', 'preview': ''} for f in finishes]}, 'fields': {}, 'palette': palette, 'libraries': ['stone']}
                else:
                    base = t['variants'][0]
                    v = {'id': stem, 'name': name, 'spec': spec, 'preview': '', 'options': json.loads(json.dumps(base['options'])), 'fields': {},
                         'palette': [dict(c, preview='') for c in base['palette']], 'libraries': list(base.get('libraries', []))}
                t['variants'].append(v)
                action = 'new variant'
            else:
                action = 'variant'
            rel = f'previews/{tid}/{v["id"]}.webp'
            size = to_webp(f, rel)
            v['preview'] = f'{rel}?v={stamp}'
            v.pop('previewPlaceholder', None)
            v['previewApproved'] = True
            first = first or v['preview']
            report.append(f'{tid}/{f.name} -> {action} {v["name"]} ({rel}, {size // 1024} KB)')
        # the type shows its first variant (in visitor order) that has an approved image
        first = next((v['preview'] for v in t['variants'] if v.get('previewApproved') and v.get('preview')), first)
        if first and (not t.get('previewApproved') or t.get('preview', '').split('?')[0].startswith(f'previews/{tid}/')):
            t['preview'] = first
            t.pop('previewPlaceholder', None)
            t['previewApproved'] = True
        t.pop('_new', None)

    text = json.dumps(d, indent=2, ensure_ascii=False) + '\n'
    for p in DATA:
        p.write_text(text)
    print('\n'.join(report))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'floor')
