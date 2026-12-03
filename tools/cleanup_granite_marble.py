"""One-off catalogue cleanup (2026-12-03), safe to re-run.

Granite: variants = Polished, Flamed, Leather (Slab, Tile and the colour-named variants removed).
  Each variant's colours: Black galaxy, Tan brown, Steel grey, Kashmir white. The three approved granite
  images (polished look) move to the Polished variant's colour previews.
Marble: each variant gets its own colour list.
"""
import json
import pathlib
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = [ROOT / 'studio/catalogue/dataset.json', ROOT / 'web/public/studio/catalogue/dataset.json']
BASES = [ROOT / 'studio/catalogue', ROOT / 'web/public/studio/catalogue']

GRANITE_COLOURS = [('black_galaxy', 'Black galaxy', '#1E1D1F'), ('tan_brown', 'Tan brown', '#5A3F33'),
                   ('steel_grey', 'Steel grey', '#6B6D70'), ('kashmir_white', 'Kashmir white', '#D8D2C8')]
GRANITE_VARIANTS = [
    ('polished', 'Polished', 'Polished · mirror shine', ['polished']),
    ('flamed', 'Flamed', 'Flamed · rough, anti-skid', ['natural', 'textured']),
    ('leather', 'Leather', 'Leather · soft satin texture', ['honed', 'textured']),
]
# old variant image -> colour id (moved to granite/polished/<colour>.webp)
GRANITE_MOVES = {'black-galaxy': 'black_galaxy', 'tan-brown': 'tan_brown', 'steel-grey': 'steel_grey'}

MARBLE = {
    'italian': [('statuario_white', 'Statuario white', '#EDEBE6'), ('carrara_grey', 'Carrara grey', '#D6D7D4'), ('calacatta_gold', 'Calacatta gold', '#EEE7D8')],
    'indian': [('makrana_white', 'Makrana white', '#EDE9E1'), ('ambaji_white', 'Ambaji white', '#E7E4DD'), ('katni_beige', 'Katni beige', '#D9C6A5'), ('udaipur_green', 'Udaipur green', '#5E6E55')],
    'european': [('carrara_white', 'Carrara white', '#E9E8E4'), ('botticino_beige', 'Botticino beige', '#DCCDB4'), ('emperador_brown', 'Emperador brown', '#6B5142')],
    'book-matched': [('calacatta_gold', 'Calacatta gold', '#EEE7D8'), ('statuario_white', 'Statuario white', '#EDEBE6'), ('nero_black', 'Nero black', '#1F1F21')],
}


def colours(spec, keep):
    """New colour list; a colour that already exists in the variant keeps its preview."""
    out = []
    for cid, name, hexv in spec:
        old = keep.get(cid, {})
        c = {'id': cid, 'name': name, 'hex': hexv, 'preview': old.get('preview', '')}
        for k in ('previewApproved', 'previewPlaceholder'):
            if old.get(k):
                c[k] = old[k]
        out.append(c)
    return out


def main():
    d = json.loads(DATA[0].read_text())
    if d.get('version', 1) >= 3:
        raise SystemExit('already applied (dataset v3)')
    floor = next(c for c in d['categories'] if c['id'] == 'floor')
    granite = next(t for t in floor['types'] if t['id'] == 'granite')
    marble = next(t for t in floor['types'] if t['id'] == 'marble')

    # granite: move the approved images to colour previews of Polished
    old = {v['id']: v for v in granite['variants']}
    moved = {}
    for vid, cid in GRANITE_MOVES.items():
        rel_old, rel_new = f'previews/granite/{vid}.webp', f'previews/granite/polished/{cid}.webp'
        for b in BASES:
            if (b / rel_old).exists():
                (b / rel_new).parent.mkdir(parents=True, exist_ok=True)
                shutil.move(b / rel_old, b / rel_new)
        if (BASES[0] / rel_new).exists():
            stamp = (old.get(vid, {}).get('preview', '').split('?v=') + [''])[1] or 'm1'
            moved[cid] = {'preview': f'{rel_new}?v={stamp}', 'previewApproved': True}
    new_variants = []
    for vid, name, spec, fin in GRANITE_VARIANTS:
        prev = old.get(vid, {})
        keep = {c['id']: c for c in prev.get('palette', [])}
        if vid == 'polished':
            keep.update(moved)
        v = {'id': vid, 'name': name, 'spec': spec, 'preview': prev.get('preview', ''), 'finishes': fin,
             'palette': colours(GRANITE_COLOURS, keep), 'libraries': ['stone']}
        for k in ('previewApproved', 'previewPlaceholder'):
            if prev.get(k):
                v[k] = prev[k]
        new_variants.append(v)
    granite['variants'] = new_variants
    pol = new_variants[0]['palette'][0]
    if pol.get('preview'):
        granite['preview'] = pol['preview']
        granite['previewApproved'] = True
        granite.pop('previewPlaceholder', None)

    for v in marble['variants']:
        if v['id'] in MARBLE:
            v['palette'] = colours(MARBLE[v['id']], {c['id']: c for c in v['palette']})

    text = json.dumps(d, indent=2, ensure_ascii=False) + '\n'
    for p in DATA:
        p.write_text(text)
    print('granite:', [(v['name'], [c['name'] + (' *' if c.get('previewApproved') else '') for c in v['palette']]) for v in granite['variants']])
    print('marble:', [(v['name'], [c['name'] for c in v['palette']]) for v in marble['variants']])


if __name__ == '__main__':
    main()
