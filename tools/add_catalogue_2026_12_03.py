"""Add types > variants > colours for the ChatGPT preview zips (2026-12-03). Never deletes. Safe to re-run.

    python3 tools/add_catalogue_2026_12_03.py            # the main list
    python3 tools/add_catalogue_2026_12_03.py --tiles    # 6 vitrified tile colours for the Floor zip

- Existing variants are found with tools/names.py (e.g. "Vase" = Vases, "Handle-less" = Handleless);
  colours are added to them if missing. Missing variants are created with the listed colours only.
- Colours reuse a library colour of the same name (same id and hex); other new colours get an id scoped
  to the type ("wc_white") so the same name can have different hex codes in different types.
- Aliases are added so zip folder names match: Walls -> Wall, Plain -> Plain ceiling,
  Fluted wood -> Fluted, Moulding -> Moulded, Glossy-800x1600 -> 800 x 1600, Matt-600x600 -> 600 x 600.
- A new type in a full category (4 types) is kept and the least-used type is archived (reported).
"""
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from names import find, key  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = [ROOT / 'studio/catalogue/dataset.json', ROOT / 'web/public/studio/catalogue/dataset.json']

PLAN = """
Walls: Paint > Matt (warm white, sage, terracotta), Satin (greige, powder blue, charcoal); Texture paint > Limewash (ivory, clay, stone grey); Wallpaper > Botanical (green, beige), Geometric (gold, grey); Panelling > Fluted wood (natural oak, walnut), Moulding (white, beige)
Curtains & rugs: Curtains > Sheer (white, ivory), Blackout (beige, charcoal, emerald); Blinds > Roman (linen, grey), Roller (white, beige); Carpet & rugs > Rug (beige jute, grey wool, persian red)
Furniture: Sofa > 3-seater (ivory boucle, emerald velvet, grey linen), L-shape (beige linen, navy velvet); Armchair > Lounge (rust velvet, oatmeal linen); Coffee table > Round (white marble, walnut), Rectangular (oak, black granite); Dining table > 6-seater (walnut, white marble)
Bedroom: Bed > Upholstered (beige, grey, navy), Wooden (walnut, natural oak); Bedside table > Drawer (walnut, white); Wardrobe > Sliding (white gloss, walnut, sage); TV unit > Floating (walnut, white)
Electric: Chandelier > Classic (brass, crystal), Modern (black, gold); Pendant > Cluster (brass, black); Ceiling fan > 3-blade (white, matte black, wood), With light (white, brass); AC > Split (white, black)
Kitchen: Kitchen cabinets > Handle-less (white gloss, sage, walnut), Shaker (navy, cream); Countertop > Quartz (white, black), Granite (black galaxy, tan brown); Fridge > Side-by-side (steel, black); Bar stool > Modern (walnut, black)
Bathroom: WC > Wall-hung (white, matte black); Wash basin > Counter-top (white, black); Shower > Rain shower (chrome, brass, black); Bathroom tiles > Wall (white subway, grey large, green zellige)
Ceiling: Plain > Flat (white, warm white); False ceiling > Cove-lit (white, warm white), Coffered (white, beige); Wooden ceiling > Slats (oak, walnut)
Decor: Wall art > Painting (abstract neutral, landscape); Decor > Vase (white ceramic, terracotta); Mandir unit > Wall-mounted (white marble, teak); Indoor plant > Floor plant (monstera, fiddle leaf)
Floor: Vitrified tile > Wood-look plank (natural oak, walnut); Wooden flooring > Laminate (natural oak, light ash, smoked oak), Engineered (walnut, teak, oak), Herringbone (natural oak, walnut)
"""

HEX = {
    'warm white': '#F1ECE2', 'sage': '#A3AD95', 'terracotta': '#A0624A', 'greige': '#B8AE9F', 'powder blue': '#B7CADB',
    'charcoal': '#444647', 'ivory': '#EDE3CF', 'clay': '#B47D62', 'stone grey': '#9C9A94', 'green': '#5F7F5A',
    'beige': '#D8C8AE', 'gold': '#C29E4E', 'grey': '#9B9C9C', 'natural oak': '#A87E53', 'walnut': '#5C4033',
    'white': '#F3F1EC', 'emerald': '#1F6B52', 'linen': '#D8CFBF', 'beige jute': '#C4AE86', 'grey wool': '#8C8E90',
    'persian red': '#8C2F2A', 'ivory boucle': '#EAE3D6', 'emerald velvet': '#1F5E4A', 'grey linen': '#A6A39D',
    'beige linen': '#D3C6B0', 'navy velvet': '#2C3A55', 'rust velvet': '#9A4A2E', 'oatmeal linen': '#CFC3AE',
    'white marble': '#E7E3DB', 'oak': '#B08A5A', 'black granite': '#2C2C2D', 'navy': '#36465A', 'white gloss': '#F5F5F2',
    'brass': '#B8955A', 'crystal': '#E6ECEF', 'black': '#1F1F20', 'matte black': '#2A2A2B', 'wood': '#8B5B34',
    'steel': '#B3B6B9', 'cream': '#EDE6D3', 'black galaxy': '#1E1D1F', 'tan brown': '#5A3F33', 'chrome': '#D3D6D9',
    'white subway': '#F2F1EC', 'grey large': '#A7A6A2', 'green zellige': '#3E6B59', 'abstract neutral': '#CDBFAE',
    'landscape': '#7E8E6D', 'white ceramic': '#F2F0EB', 'teak': '#8B5B34', 'monstera': '#3D6B3A', 'fiddle leaf': '#4E7A3B',
    'light ash': '#D9CDBA', 'smoked oak': '#6B5743',
    'glossy white': '#F4F3EF', 'ivory beige': '#E4D9C4', 'light grey': '#C9C9C6',
}
# 2026-12-03, for RoomStudio_Floor_Images.zip
TILE_PLAN = """
Floor: Vitrified tile > 800×1600 (glossy white, ivory beige, light grey), 600×600 (grey, beige, charcoal)
"""
SPEC = {
    ('paint', 'Matt'): 'Matt · washable emulsion', ('paint', 'Satin'): 'Satin · soft sheen',
    ('texture-paint', 'Limewash'): 'Limewash · cloudy mineral', ('wallpaper', 'Botanical'): 'Botanical · leaf print',
    ('bed', 'Wooden'): 'Wooden · solid frame', ('bedside-table', 'Drawer'): 'Drawer · 45 cm',
    ('tv-unit', 'Floating'): 'Floating · wall hung', ('chandelier', 'Classic'): 'Classic · arms and drops',
    ('chandelier', 'Modern'): 'Modern · clean lines', ('kitchen-cabinets', 'Shaker'): 'Shaker · framed doors',
    ('bar-stool', 'Modern'): 'Modern · slim frame', ('wall-art', 'Painting'): 'Painting · framed canvas',
}
ALIASES = {  # (category, type or None, variant or None) -> alias to add
    ('wall', None, None): 'Walls', ('ceiling', 'plain-ceiling', None): 'Plain',
    ('wall', 'panelling', 'fluted'): 'Fluted wood', ('wall', 'panelling', 'moulded'): 'Moulding',
    ('floor', 'vitrified-tile', '800-x-1600'): 'Glossy 800x1600', ('floor', 'vitrified-tile', '600-x-600'): 'Matt 600x600',
}


def slug(s, sep='-'):
    return re.sub(r'[^a-z0-9]+', sep, s.lower()).strip(sep)


def parse(plan):
    """[(category, type, variant, [colours])]"""
    out = []
    for line in plan.strip().splitlines():
        cat, rest = line.split(':', 1)
        for part in rest.split(';'):
            tname, vars_ = part.split('>', 1)
            for m in re.finditer(r'([^,()]+?)\s*\(([^)]*)\)', vars_):
                out.append((cat.strip(), tname.strip(), m.group(1).strip().lstrip(', '), [c.strip() for c in m.group(2).split(',')]))
    return out


def add_alias(item, alias):
    al = item.setdefault('aliases', [])
    if alias not in al:
        al.append(alias)
        return True
    return False


def main(plan=PLAN):
    d = json.loads(DATA[0].read_text())
    library = {key(c['name']): (c, p['id']) for p in d['palettes'] for c in p['colours']}
    used_ids = {c['id'] for p in d['palettes'] for c in p['colours']}
    for c in d['categories']:
        for t in c.get('types', []) + c.get('archived', []):
            for v in t['variants']:
                used_ids |= {k['id'] for k in v['palette']}
    report = []

    for (cid, tid, vid), alias in ALIASES.items():
        cat = next(c for c in d['categories'] if c['id'] == cid)
        item = cat if not tid else next(t for t in cat['types'] if t['id'] == tid)
        if vid:
            item = next(v for v in item['variants'] if v['id'] == vid)
        if add_alias(item, alias):
            report.append(f'alias  "{alias}" -> {item["name"]}')

    for cat_n, type_n, var_n, colours in parse(plan):
        cat, _ = find(d['categories'], cat_n)
        assert cat, cat_n
        t, how = find(cat.get('types', []) + cat.get('archived', []), type_n)
        if not t:
            # a new type: keep it; archive the least-used type if the category is full
            t = {'id': slug(type_n), 'name': type_n, 'preview': '', 'variants': [],
                 'prompt': f'a {{variant}} {type_n.lower()}, {{finish}} finish, {{colour}}, photorealistic, same camera angle, same lighting'}
            types = cat.setdefault('types', [])
            if len(types) >= 4:
                use = {x['id']: sum(1 for objs in d['objectMap'].values() for v in objs.values() if v == x['id']) for x in types}
                least = min(types, key=lambda x: (use[x['id']], len(x['variants'])))
                types.remove(least)
                cat.setdefault('archived', []).append(least)
                report.append(f'ARCHIVED {least["name"]} in {cat["name"]} (least used) to make room for {type_n}')
            types.append(t)
            report.append(f'type   {cat["name"]} > {type_n} (new)')
        if t in cat.get('archived', []):
            report.append(f'note   {type_n} is archived in {cat["name"]}')
        v, vhow = find(t['variants'], var_n, allow_trim=True)
        if not v:
            base = t['variants'][0] if t['variants'] else {'options': {'finish': [{'id': 'matt', 'name': 'Matt', 'hex': '#B9B4AC', 'preview': ''}]}, 'libraries': ['paint']}
            v = {'id': slug(var_n), 'name': var_n, 'spec': SPEC.get((t['id'], var_n), f'{var_n} · {t["name"].lower()}'),
                 'preview': '', 'options': json.loads(json.dumps(base['options'])), 'fields': {}, 'palette': [], 'libraries': list(base.get('libraries', []))}
            t['variants'].append(v)
            report.append(f'variant {cat["name"]} > {t["name"]} > {var_n} (new)')
        elif vhow != 'exact' or key(v['name']) != key(var_n):
            report.append(f'match  {cat["name"]} > {t["name"]} > "{var_n}" = existing {v["name"]} ({vhow})')
        added = []
        for cname in colours:
            have, _ = find(v['palette'], cname)
            if have:
                continue
            lib = library.get(key(cname))
            if lib:
                c = {'id': lib[0]['id'], 'name': lib[0]['name'], 'hex': lib[0]['hex'], 'preview': ''}
                if key(lib[0]['name']) != key(cname):
                    add_alias(c, cname)
            else:
                cid_ = slug(f'{t["id"]} {cname}', '_')
                n = 2
                while cid_ in used_ids:
                    cid_ = f'{slug(t["id"] + " " + cname, "_")}_{n}'
                    n += 1
                c = {'id': cid_, 'name': cname[0].upper() + cname[1:], 'hex': HEX[key(cname)], 'preview': ''}
            used_ids.add(c['id'])
            v['palette'].append(c)
            added.append(c['name'])
        if added:
            report.append(f'colour {cat["name"]} > {t["name"]} > {v["name"]}: + {", ".join(added)}')

    text = json.dumps(d, indent=2, ensure_ascii=False) + '\n'
    for p in DATA:
        p.write_text(text)
    print('\n'.join(report) or 'nothing to change')


if __name__ == '__main__':
    main(TILE_PLAN if '--tiles' in sys.argv else PLAN)
