"""Dataset v1 -> v2 (run once; safe to re-run on a v2 file, it does nothing).

v2:
  - variants are objects: {id, name, spec, preview, finishes: [...], palette: [{id, name, hex, preview}]}
  - every category has at most 4 active types; the rest move to category.archived (kept, restorable)
  - groups are flattened (Electric keeps 4 types)
  - types get a preview; the library palettes and finishes stay at the top level, untouched
Nothing is deleted: every v1 type, variant, finish and colour is still in the file.
"""
import copy
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'studio/catalogue/dataset.json'

KEEP = {
    'floor': ('Floor', 'floor', ['vitrified-tile', 'marble', 'wooden-flooring', 'granite']),
    'wall': ('Wall', 'wall', ['paint', 'texture-paint', 'wallpaper', 'panelling']),
    'furniture': ('Furniture', 'furniture', ['sofa', 'armchair', 'coffee-table', 'dining-table']),
    'bedroom': ('Bedroom', 'furniture', ['bed', 'bedside-table', 'wardrobe', 'tv-unit']),
    'curtain': ('Curtains & rugs', 'curtain', ['curtains', 'blinds', 'carpet']),
    'electric': ('Electric', 'electric', ['chandelier', 'pendant', 'ceiling-fan', 'ac']),
    'kitchen': ('Kitchen', 'kitchen', ['kitchen-cabinets', 'countertop', 'fridge', 'bar-stool']),
    'bathroom': ('Bathroom', 'bathroom', ['wc', 'wash-basin', 'shower', 'bathroom-tiles']),
    'ceiling': ('Ceiling', 'ceiling', ['plain-ceiling', 'false-ceiling', 'wooden-ceiling']),
    'artifacts': ('Decor', 'artifacts', ['wall-art', 'decor', 'mandir-unit', 'indoor-plant']),
}
RENAME = {'carpet': 'Carpet & rugs'}

# short spec line per variant ("Italian · Statuario look")
SPEC = {
    'vitrified-tile': {'600-x-600': '600 × 600 mm · double charged', '800-x-800': '800 × 800 mm · glazed vitrified', '600-x-1200': '600 × 1200 mm · plank format', '800-x-1600': '800 × 1600 mm · slab look'},
    'marble': {'italian': 'Italian · Statuario look', 'indian': 'Indian · Makrana white', 'book-matched': 'Book-matched · mirrored veins'},
    'granite': {'slab': 'Full slab · 18 mm', 'tile': 'Tile · 600 × 600 mm'},
    'wooden-flooring': {'laminate': 'Laminate · 8 mm, AC4', 'engineered': 'Engineered · oak top layer', 'solid-wood': 'Solid wood · 18 mm plank', 'herringbone': 'Herringbone · oak blocks'},
    'carpet': {'wall-to-wall': 'Wall to wall · cut pile', 'rug': 'Rug · hand-tufted', 'runner': 'Runner · flat weave'},
    'paint': {'emulsion': 'Emulsion · washable', 'lustre': 'Lustre · soft sheen', 'limewash': 'Limewash · cloudy mineral'},
    'texture-paint': {'sand': 'Sand · fine grain', 'stucco': 'Stucco · trowelled', 'concrete': 'Concrete · micro-cement look', 'metallic': 'Metallic · pearl glaze'},
    'wallpaper': {'plain': 'Plain · non-woven', 'geometric': 'Geometric · repeat print', 'floral': 'Floral · botanical print', 'stripe': 'Stripe · classic pinstripe'},
    'panelling': {'fluted': 'Fluted · 25 mm flutes', 'slatted': 'Slatted · wood slats', 'moulded': 'Moulded · classic frames', 'upholstered': 'Upholstered · padded fabric'},
    'sofa': {'2-seater': '2 seater · 150 cm', '3-seater': '3 seater · 210 cm', 'l-shape': 'L-shape · with chaise', 'chesterfield': 'Chesterfield · deep buttoned'},
    'armchair': {'lounge': 'Lounge · low and deep', 'wingback': 'Wingback · high back', 'accent': 'Accent · slim arms', 'cane': 'Cane · woven back'},
    'coffee-table': {'round': 'Round · 90 cm', 'rectangular': 'Rectangular · 120 × 60 cm', 'nesting': 'Nesting · set of two'},
    'dining-table': {'4-seater': '4 seater · 120 cm', '6-seater': '6 seater · 180 cm', '8-seater': '8 seater · 240 cm', 'round': 'Round · 110 cm'},
    'bed': {'upholstered': 'Upholstered · padded headboard', 'platform': 'Platform · low frame', 'panel-headboard': 'Panel headboard · wood', 'storage': 'Storage · hydraulic lift'},
    'bedside-table': {'single-drawer': 'Single drawer · 45 cm', 'two-drawer': 'Two drawer · 50 cm', 'floating': 'Floating · wall hung'},
    'wardrobe': {'hinged': 'Hinged · 3 door', 'sliding': 'Sliding · 2 door', 'walk-in': 'Walk-in · open shelving'},
    'tv-unit': {'floor-standing': 'Floor standing · 180 cm', 'wall-mounted': 'Wall mounted · floating', 'full-wall': 'Full wall · with storage'},
    'curtains': {'sheer': 'Sheer · light filtering', 'blackout': 'Blackout · lined', 'double': 'Double · sheer and blackout'},
    'blinds': {'roman': 'Roman · soft folds', 'roller': 'Roller · plain fabric', 'venetian': 'Venetian · 50 mm slats', 'zebra': 'Zebra · day and night'},
    'chandelier': {'crystal': 'Crystal · tiered drops', 'globe-cluster': 'Globe cluster · glass orbs', 'linear': 'Linear · over the table', 'tiered': 'Tiered · classic arms'},
    'pendant': {'single': 'Single · drop light', 'cluster': 'Cluster · three drops', 'dome': 'Dome · metal shade'},
    'ceiling-fan': {'3-blade': '3 blade · 1200 mm', '4-blade': '4 blade · 1200 mm', 'bldc': 'BLDC · energy saving', 'with-light': 'With light · LED kit'},
    'ac': {'split': 'Split · 1.5 ton', 'cassette': 'Cassette · ceiling', 'ducted': 'Ducted · hidden'},
    'kitchen-cabinets': {'base': 'Base · 720 mm', 'wall': 'Wall · 600 mm', 'tall-unit': 'Tall unit · pantry', 'handleless': 'Handleless · J-profile'},
    'countertop': {'quartz': 'Quartz · 20 mm', 'granite': 'Granite · 18 mm', 'marble': 'Marble · 20 mm', 'solid-surface': 'Solid surface · seamless'},
    'fridge': {'single-door': 'Single door · 190 L', 'double-door': 'Double door · 340 L', 'side-by-side': 'Side by side · 650 L', 'french-door': 'French door · 600 L'},
    'bar-stool': {'backless': 'Backless · 65 cm', 'low-back': 'Low back · 65 cm', 'swivel': 'Swivel · gas lift'},
    'wc': {'wall-hung': 'Wall hung · concealed tank', 'floor-mounted': 'Floor mounted · one piece', 'smart': 'Smart · bidet seat'},
    'wash-basin': {'counter-top': 'Counter top · vessel', 'under-counter': 'Under counter · flush', 'pedestal': 'Pedestal · classic', 'wall-hung': 'Wall hung · compact'},
    'shower': {'rain-shower': 'Rain shower · 300 mm', 'hand-shower': 'Hand shower · with rail', 'shower-panel': 'Shower panel · multi-jet', 'glass-enclosure': 'Glass enclosure · 8 mm'},
    'bathroom-tiles': {'wall': 'Wall · 300 × 600 mm', 'floor': 'Floor · anti-skid', 'feature': 'Feature · decor tile'},
    'plain-ceiling': {'flat': 'Flat · painted plaster'},
    'false-ceiling': {'gypsum': 'Gypsum · board', 'pop': 'POP · plaster of Paris', 'cove-lit': 'Cove-lit · hidden LED', 'coffered': 'Coffered · recessed grid'},
    'wooden-ceiling': {'slats': 'Slats · linear', 'planks': 'Planks · tongue and groove', 'beams': 'Beams · exposed'},
    'wall-art': {'framed-print': 'Framed print · A1', 'canvas': 'Canvas · gallery wrap', 'mirror-art': 'Mirror art · decorative', 'metal-art': 'Metal art · cut panel'},
    'decor': {'cushions': 'Cushions · 45 cm', 'vases': 'Vases · ceramic', 'sculpture': 'Sculpture · tabletop', 'throw': 'Throw · knitted'},
    'mandir-unit': {'wall-mounted': 'Wall mounted · compact', 'floor-standing': 'Floor standing · with doors', 'jaali-door': 'Jaali door · carved'},
    'indoor-plant': {'floor-plant': 'Floor plant · large pot', 'table-plant': 'Table plant · small pot', 'hanging': 'Hanging · macramé'},
}

# variants whose colours make sense as a subset of the library palette (others get every colour of the type's palettes)
SUBSET = {
    ('marble', 'italian'): ['white_marble', 'statuario', 'beige_marble', 'emperador'],
    ('marble', 'indian'): ['white_marble', 'beige_marble', 'jaisalmer', 'kota'],
    ('marble', 'book-matched'): ['statuario', 'white_marble', 'emperador', 'beige_marble'],
    ('granite', '*'): ['kashmir_white', 'tan_brown', 'black_granite'],
}


def spec_for(t, v):
    return SPEC.get(t['id'], {}).get(v['id']) or f"{v['name']} · {t['name'].lower()}"


def migrate(d):
    if d.get('version', 1) >= 2:
        return d, False
    out = copy.deepcopy(d)
    library = {p['id']: p for p in out['palettes']}

    def colours_for(t, v):
        allc = [c for pid in t.get('palette', []) for c in library.get(pid, {'colours': []})['colours']]
        want = SUBSET.get((t['id'], v['id'])) or SUBSET.get((t['id'], '*'))
        if want:
            # match by id first, then by a word in the name (ids differ between files)
            picked = []
            for w in want:
                hit = next((c for c in allc if c['id'] == w), None) or next((c for c in allc if w.split('_')[0] in c['id'] and c not in picked), None)
                if hit and hit not in picked:
                    picked.append(hit)
            if len(picked) >= 3:
                allc = picked
        seen, res = set(), []
        for c in allc:
            if c['id'] in seen:
                continue
            seen.add(c['id'])
            res.append({'id': c['id'], 'name': c['name'], 'hex': c['hex'], 'preview': ''})
        return res

    def upgrade(t):
        t = copy.deepcopy(t)
        old_variants = t.get('variants') or [{'id': 'standard', 'name': 'Standard'}]
        t['variants'] = [
            {
                'id': v['id'], 'name': v['name'], 'spec': spec_for(t, v), 'preview': '',
                'finishes': list(t.get('finishes', [])), 'palette': colours_for(t, v),
                'libraries': list(t.get('palette', [])),
            }
            for v in old_variants
        ]
        t['name'] = RENAME.get(t['id'], t['name'])
        t['preview'] = t.pop('thumb', '') or ''
        t.pop('finishes', None)
        t.pop('palette', None)
        return t

    by_id = {}
    order = []
    for c in out['categories']:
        for t in c.get('types', []) + [t for g in c.get('groups', []) for t in g['types']]:
            by_id[t['id']] = (c['id'], t)
            order.append(t['id'])

    cats = []
    kept = set()
    for cid, (name, icon, ids) in KEEP.items():
        kept.update(ids)
        cats.append({'id': cid, 'name': name, 'icon': icon, 'types': [upgrade(by_id[i][1]) for i in ids], 'archived': []})
    cat_by_id = {c['id']: c for c in cats}
    for tid in order:
        if tid in kept:
            continue
        home = by_id[tid][0]
        cat_by_id.get(home, cats[-1])['archived'].append(upgrade(by_id[tid][1]))

    out['categories'] = cats
    out['version'] = 2
    return out, True


def check(old, new):
    """Every v1 type, variant and colour is still there."""
    ids = lambda d, key: {t['id'] for c in d['categories'] for t in c.get(key, []) + [x for g in c.get('groups', []) for x in g['types']]}
    old_types = ids(old, 'types')
    new_types = ids(new, 'types') | ids(new, 'archived')
    assert old_types == new_types, old_types ^ new_types
    all_new = [t for c in new['categories'] for t in c['types'] + c['archived']]
    for c in old['categories']:
        for t in c.get('types', []) + [x for g in c.get('groups', []) for x in g['types']]:
            nt = next(x for x in all_new if x['id'] == t['id'])
            assert [v['id'] for v in t['variants']] == [v['id'] for v in nt['variants']] or not t['variants'], t['id']
    assert old['palettes'] == new['palettes'] and old['finishes'] == new['finishes'] and old['objectMap'] == new['objectMap']
    active = ids(new, 'types')
    for room, objs in new['objectMap'].items():
        for o, t in objs.items():
            assert t in active, (room, o, t)
    for c in new['categories']:
        assert len(c['types']) <= 4, c['id']


if __name__ == '__main__':
    old = json.loads(SRC.read_text())
    new, changed = migrate(old)
    if not changed:
        print('already v2')
        sys.exit(0)
    check(old, new)
    text = json.dumps(new, indent=2, ensure_ascii=False) + '\n'
    for p in (SRC, ROOT / 'web/public/studio/catalogue/dataset.json'):
        p.write_text(text)
    n_types = sum(len(c['types']) for c in new['categories'])
    n_arch = sum(len(c['archived']) for c in new['categories'])
    n_var = sum(len(t['variants']) for c in new['categories'] for t in c['types'])
    n_col = sum(len(v['palette']) for c in new['categories'] for t in c['types'] for v in t['variants'])
    print(f'v2 written: {n_types} active types, {n_arch} archived, {n_var} active variants, {n_col} variant colours, {len(text)} bytes')
