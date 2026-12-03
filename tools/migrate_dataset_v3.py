"""Dataset v2 -> v3 (run once; a v3 file is left alone). Nothing is deleted.

- optionGroups (Finish, Fabric, Material): the libraries of options; type.optionGroup picks one (or 'none')
- variant.finishes (ids) -> variant.options = {finish: [{id, name, hex, preview}], fabric: [...], material: [...]}
- prompts: dataset.prompt (studio default) -> type.prompt -> variant.prompt -> colour.prompt, each optional
  (missing = inherit). The old type.prompt, meant for room images, is kept as type.roomPrompt.
- type.fields[] (templates), variant.fields{} (values), variant.extraFields[] (fields of one variant only)
- roomKinds: the demo rooms, the categories that fit each, and which have photos
"""
import copy, json, pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = [ROOT / 'studio/catalogue/dataset.json', ROOT / 'web/public/studio/catalogue/dataset.json']

PROMPT = ('{type}, {variant}, {finish}, {colour}, shown in a warm contemporary Indian home, photorealistic interior '
          'photograph, soft natural daylight, calm neutral styling with brass, wood and green plants, sharp detail, '
          'square 1:1, no people, no text, no logos')
FINISH_HEX = dict(gloss='#E9E6E0', satin='#D5D0C8', matt='#B9B4AC', polished='#E4DFD6', honed='#C4BEB4', natural='#B59B7A', textured='#A89E90', brushed='#AEB0B2')
def opt(i, n, h, c, dt): return {'id': i, 'name': n, 'hex': h, 'contrast': c, 'detail': dt}
FABRIC = [opt('linen', 'Linen', '#CFC4B0', .95, 1.3), opt('velvet', 'Velvet', '#6E5A52', 1.2, .9), opt('boucle', 'Boucle', '#E6DFD2', .95, 1.6),
          opt('cotton', 'Cotton', '#DAD3C6', .95, 1.1), opt('leather', 'Leather', '#7A5236', 1.15, 1.0), opt('wool', 'Wool', '#A7A29A', .92, 1.4)]
MATERIAL = [opt('solid-wood', 'Solid wood', '#8B5B34', 1.0, 1.2), opt('engineered-wood', 'Engineered wood', '#A87E53', .98, 1.05),
            opt('stone', 'Stone', '#D8D2C8', 1.1, 1.0), opt('glass', 'Glass', '#CFE0DF', 1.25, .85), opt('metal', 'Metal', '#A8A9AA', 1.15, 1.0),
            opt('upholstered-seat', 'Upholstered', '#C9BDA9', .95, 1.3)]
FABRIC_TYPES = {'sofa': ['linen', 'velvet', 'boucle', 'leather'], 'armchair': ['linen', 'velvet', 'boucle', 'leather'], 'bed': ['linen', 'velvet', 'leather'],
                'curtains': ['linen', 'cotton', 'velvet'], 'blinds': ['linen', 'cotton'], 'carpet': ['wool', 'cotton']}
MATERIAL_TYPES = {'coffee-table': ['solid-wood', 'engineered-wood', 'stone', 'glass', 'metal'], 'dining-table': ['solid-wood', 'engineered-wood', 'stone', 'glass'],
                  'bar-stool': ['solid-wood', 'metal', 'upholstered-seat'], 'mandir-unit': ['solid-wood', 'engineered-wood', 'stone'],
                  'chandelier': ['metal', 'glass'], 'pendant': ['metal', 'glass']}
NONE = {'decor', 'indoor-plant', 'wall-art'}

def f(id, label, kind, show=False, **k): return {'id': id, 'label': label, 'kind': kind, 'show': show, **k}
COMMON = [f('brand', 'Brand', 'text'), f('price', 'Price', 'price'), f('notes', 'Notes', 'text')]
def template(tid):
    first = []
    if tid in ('vitrified-tile', 'marble'):
        first = [f('size', 'Size', 'dimensions', True, axes=['L', 'W'], unit='mm'), f('thickness', 'Thickness', 'number', True, unit='mm')]
    if tid == 'sofa':
        first = [f('seats', 'Seats', 'number', True), f('size', 'Size', 'dimensions', True, axes=['L', 'D', 'H'], unit='cm')]
    return copy.deepcopy(first + COMMON)

KINDS = [
    ('living', 'Living room', 'living-01', ['floor', 'wall', 'ceiling', 'furniture', 'curtain', 'electric', 'artifacts']),
    ('office', 'Office', None, ['floor', 'wall', 'ceiling', 'furniture', 'curtain', 'electric']),
    ('kitchen', 'Kitchen', 'kitchen-01', ['floor', 'wall', 'ceiling', 'kitchen', 'electric']),
    ('hall', 'Hall', None, ['floor', 'wall', 'ceiling', 'furniture', 'curtain', 'electric', 'artifacts']),
    ('bathroom', 'Bathroom', None, ['floor', 'wall', 'ceiling', 'bathroom', 'electric']),
    ('bedroom', 'Master bedroom', 'bedroom-01', ['floor', 'wall', 'ceiling', 'bedroom', 'curtain', 'electric', 'artifacts']),
]

def alltypes(d): return [t for c in d['categories'] for t in c['types'] + c.get('archived', [])]

def migrate(old):
    d = copy.deepcopy(old)
    d['version'] = 3
    d['prompt'] = PROMPT
    fin = [opt(x['id'], x['name'], FINISH_HEX.get(x['id'], '#B8B2A8'), x['contrast'], x['detail']) for x in d['finishes']]
    d['optionGroups'] = [{'id': 'finish', 'name': 'Finish', 'options': fin}, {'id': 'fabric', 'name': 'Fabric', 'options': FABRIC}, {'id': 'material', 'name': 'Material', 'options': MATERIAL}]
    lib = {g['id']: {o['id']: o for o in g['options']} for g in d['optionGroups']}
    def entry(g, i): o = lib[g][i]; return {'id': i, 'name': o['name'], 'hex': o['hex'], 'preview': ''}
    for t in alltypes(d):
        tid = t['id']
        t['optionGroup'] = 'fabric' if tid in FABRIC_TYPES else 'material' if tid in MATERIAL_TYPES else 'none' if tid in NONE else 'finish'
        t['roomPrompt'] = t.pop('prompt', '')
        t['fields'] = template(tid)
        for v in t['variants']:
            o = {'finish': [entry('finish', i) for i in v.pop('finishes', [])]}
            if tid in FABRIC_TYPES: o['fabric'] = [entry('fabric', i) for i in FABRIC_TYPES[tid]]
            if tid in MATERIAL_TYPES: o['material'] = [entry('material', i) for i in MATERIAL_TYPES[tid]]
            v['options'] = o
            v['fields'] = {}
    d['roomKinds'] = [{'id': i, 'name': n, 'room': r, 'categories': c} for i, n, r, c in KINDS]
    return d

def check(a, b):
    A, B = alltypes(a), {t['id']: t for t in alltypes(b)}
    assert len(A) == len(B)
    for k in ('finishes', 'palettes', 'objectMap'): assert a[k] == b[k], k
    for t in A:
        n = B[t['id']]
        assert n['roomPrompt'] == t.get('prompt', '')
        assert [v['id'] for v in t['variants']] == [v['id'] for v in n['variants']]
        for k in t:
            if k not in ('prompt', 'variants'): assert t[k] == n[k], (t['id'], k)
        for v, w in zip(t['variants'], n['variants']):
            for k in v:
                if k == 'finishes': assert v[k] == [o['id'] for o in w['options']['finish']]
                else: assert v[k] == w[k], (t['id'], v['id'], k)

if __name__ == '__main__':
    old = json.loads(DATA[0].read_text())
    if old['version'] >= 3: sys.exit('already v3')
    new = migrate(old); check(old, new)
    text = json.dumps(new, indent=1, ensure_ascii=False) + '\n'
    for p in DATA: p.write_text(text)
    print('v3 written, every v2 value checked:', len(alltypes(new)), 'types', sum(len(t['variants']) for t in alltypes(new)), 'variants', len(text)//1024, 'KB')
