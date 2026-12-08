"""Make the still-missing catalogue images with Cloudflare Workers AI (FLUX.1 [schnell], free daily allowance only).

    python3 tools/generate_missing.py --list [category]      # show what would be made, with prompts
    python3 tools/generate_missing.py [category ...]         # make them into imports/<Category>/<Type>/<Variant>/<file>.jpg

Paths are the same as in missing/*.md, so tools/import_colour_previews.py resolves each file to exactly its item.
Prompt = MASTER STYLE + CAMERA RULE + SUBJECT + COLOUR/MATERIAL + QUALITY, positive wording only (FLUX has no negative prompt).
The model takes no seed, so images of one type share the same scene and camera text word for word.
Usage is counted in imports/usage.json (neurons per UTC day) and stops at a safe margin under the free 10,000.
"""
import json, pathlib, re, sys, time, datetime
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import missing_images as mi  # noqa: E402
import cf_flux  # noqa: E402

ROOT = mi.ROOT
OUT = ROOT / 'imports'
USAGE = OUT / 'usage.json'
DAILY_CAP = 9000          # free allowance is 10,000 neurons a day; keep 10 % spare
STEPS = 4                 # schnell is made for 1-4 steps
COST = lambda steps: 4 * 4.8 + steps * 9.6 + 10   # 1024 px = four 512 px tiles, plus a safety margin

MASTER = ('Photorealistic interior photograph for a luxury Indian home catalogue. A warm, contemporary apartment in India: large '
          'windows with soft natural daylight from the left, gentle realistic shadows, calm neutral palette of warm white, beige, cream '
          'and natural wood, small brushed-brass accents, one green indoor plant in a ceramic pot. Clean, uncluttered, elegant, '
          'magazine-quality styling.')
QUALITY = 'Sharp focus, high detail, natural proportions, realistic scale, square 1:1, a single clear subject, empty of people, words and logos.'
CAMERA = {
    'floor': 'Camera: wide room view, camera 1.2 m high tilted slightly down, the floor fills the lower 60% of the frame, sharp floor texture near the camera, low furniture only.',
    'wall': 'Camera: straight-on view of one feature wall filling 70% of the frame, a low console or sofa in front, even light on the wall.',
    'ceiling': 'Camera: looking up at 45 degrees, the ceiling fills 70% of the frame, top of the walls at the edges.',
    'furniture': 'Camera: three-quarter view of the single item, centred, filling 60% of the frame, eye level, whole item visible.',
    'bedroom': 'Camera: three-quarter view of the single item, centred, filling 60% of the frame, eye level, whole item visible.',
    'kitchen': 'Camera: straight-on view of the kitchen run, the item centred.',
    'bathroom': 'Camera: straight-on view, the item centred, bright clean light.',
    'electric': 'Camera: the fixture centred in the upper half, clearly visible, switched on if it is a light, the room below.',
    'curtain': 'Camera: the full window wall, curtain folds clearly visible.',
    'rug': 'Camera: floor-level view, the rug fills 60% of the frame.',
    'artifacts': 'Camera: the item centred at eye level on a console or wall, filling 50% of the frame.',
}
TEXTURE = [  # first match wins: (words in the item text, texture to show)
    (('marble',), 'marble veins'), (('granite', 'quartz', 'solid surface', 'stone'), 'natural stone grain and polish'),
    (('tile', 'vitrified', 'mosaic'), 'tile grout lines'),
    (('wc', 'basin', 'vase', 'ceramic'), 'glazed ceramic surface'),
    (('plant',), 'natural leaf detail'),
    (('bedside', 'wardrobe', 'tv unit', 'cabinet', 'mandir', 'coffee table', 'dining table', 'console', 'jaali'), 'wood grain'),
    (('wood', 'laminate', 'engineered', 'herringbone', 'plank', 'slat', 'fluted', 'panelling', 'beam', 'cane', 'shaker', 'handleless'), 'wood grain'),
    (('velvet', 'linen', 'fabric', 'upholster', 'curtain', 'sheer', 'blackout', 'blind', 'roman', 'rug', 'carpet', 'runner', 'cushion', 'throw', 'sofa', 'bed', 'headboard', 'armchair', 'chair', 'stool'), 'fabric weave'),
    (('paint', 'emulsion', 'lustre', 'limewash', 'stucco', 'concrete', 'sand', 'metallic', 'gypsum', 'pop', 'cove'), 'paint surface and texture'),
    (('wallpaper',), 'printed wallpaper pattern'),
    (('glass', 'mirror', 'enclosure'), 'glass reflections'),
    (('fan', 'tap', 'shower', 'faucet', 'chandelier', 'pendant', 'light', 'lamp', 'metal', 'brass', 'steel', 'ac', 'refrigerator', 'fridge'), 'metal sheen'),
]


TEXTURE_FOR = {  # by path start, where the words alone pick the wrong texture
    'Walls/Panelling/Upholstered': 'padded fabric upholstery', 'Bedroom/Bed/Wooden': 'wood grain', 'Ceiling/Wooden-ceiling': 'wood grain',
    'Kitchen/Countertop/_type': 'natural stone grain and polish', 'Ceiling/Plain-ceiling': 'smooth paint surface', 'Ceiling/False-ceiling/_type': 'smooth paint surface',
    'Ceiling/False-ceiling/Coffered': 'smooth paint surface and crisp edges', 'Decor/Wall-art': 'artwork surface and frame detail', 'Decor/Decor/Vases': 'glazed ceramic surface',
    'Decor/Decor/Sculpture': 'sculpted material surface', 'Decor/Indoor-plant': 'natural leaf detail', 'Electric/Chandelier/Crystal': 'crystal sparkle and metal sheen',
}


def texture(text):
    t = text.lower()
    for words, tex in TEXTURE:
        if any(re.search(r'\b' + re.escape(w) + r'(s|es)?\b', t) for w in words):
            return tex
    return 'surface materials'


def camera(cat, t):
    if cat['id'] == 'curtain' and re.search(r'carpet|rug', t['id'] + ' ' + t['name'], re.I):
        return CAMERA['rug']
    return CAMERA.get(cat['id'], CAMERA['artifacts'])


def items(only=None):
    """Every missing image, in missing/01..10 order: dict(path, kind, cat, type, variant, colour, desc)."""
    d = json.loads((mi.CAT / 'dataset.json').read_text())
    cats = {c['id']: c for c in d['categories']}
    out = []
    for cid, title, file in mi.ORDER:
        if cid not in cats or (only and not any(o.lower() in (cid, title.lower(), file) for o in only)):
            continue
        cat = cats[cid]
        head, cols = mi.lines_for(d, cat, cat['types'])
        wanted = dict(head + cols)
        ordered = [p for p, _ in head if p.endswith('/_type.jpg')] + [p for p, _ in head if not p.endswith('/_type.jpg')] + [p for p, _ in cols]
        for p in ordered:
            parts = p.split('/')
            t = next(x for x in cat['types'] if mi.name_for(cat['types'] + cat.get('archived', []), x) == parts[1])
            v = c = None
            if len(parts) == 4:
                v = next(x for x in t['variants'] if mi.name_for(t['variants'], x, allow_trim=True) == parts[2])
                if parts[3] != '_variant.jpg':
                    c = next(x for x in v['palette'] if mi.name_for(v['palette'], x, True, allow_prefix=True) + '.jpg' == parts[3])
            kind = 'type' if parts[-1] == '_type.jpg' else 'variant' if parts[-1] == '_variant.jpg' else 'colour'
            out.append(dict(path=p, kind=kind, cat=cat, type=t, variant=v, colour=c, desc=wanted[p], title=title))
    return out


SUBJECT = {
    'Curtains-and-rugs/Curtains/Double/charcoal.jpg': 'layered double curtains on one brass rod: full-length charcoal grey blackout drapes gathered to both sides of a tall window with tie-backs, and soft white sheer curtains across the window between them',
    'Curtains-and-rugs/Curtains/Double/beige.jpg': 'layered double curtains on one brass rod, symmetrical: full-length pale light beige (soft sand, not yellow or gold) blackout drapes gathered to both sides of a tall window with tie-backs, and soft white sheer curtains across the window between them',
    'Curtains-and-rugs/Curtains/Double/emerald.jpg': 'layered double curtains on one brass rod, symmetrical: exactly two full-length emerald green blackout drapes, one gathered at the far left and one at the far right of a tall window with tie-backs, and soft white sheer curtains across the window between them',
    'Furniture/Sofa/L-shape/_variant.jpg': 'an L-shaped sofa with a chaise section on one side',
    'Furniture/Armchair/_type.jpg': 'an upholstered armchair, the typical, most popular look in a modern Indian home',
    'Furniture/Armchair/Accent/_variant.jpg': 'an accent armchair with slim arms and slender legs',
    'Furniture/Armchair/Cane/_variant.jpg': 'an armchair with a woven rattan cane back and a wooden frame',
    'Furniture/Coffee-table/Nesting/_variant.jpg': 'a set of two nesting coffee tables, the smaller one tucked partly under the larger',
    'Furniture/Dining-table/8-seater/_variant.jpg': 'an 8 seater dining table, 240 cm long, with eight chairs',
    'Furniture/Dining-table/4-seater/_variant.jpg': 'a 4 seater dining table, 120 cm, with four chairs',
    'Furniture/Dining-table/6-seater/_variant.jpg': 'a 6 seater dining table, 180 cm, with six chairs',
    'Bedroom/Bed/Upholstered/_variant.jpg': 'an upholstered bed with a tall padded fabric headboard',
    'Bedroom/Bed/Storage/_variant.jpg': 'a storage bed with the mattress base lifted up on hydraulic arms, showing the storage space underneath',
    'Bedroom/Bedside-table/Floating/_variant.jpg': 'a floating bedside table mounted on the wall beside a bed, with clear space underneath',
    'Bedroom/Bedside-table/Drawer/_variant.jpg': 'a bedside table with one drawer, 45 cm wide',
    'Bedroom/Wardrobe/Walk-in/_variant.jpg': 'a walk-in wardrobe with open shelving and hanging rails',
    'Bedroom/TV-unit/Full-wall/_variant.jpg': 'a full wall TV unit with storage cabinets around a wall-mounted TV with a dark screen',
    'Curtains-and-rugs/Curtains/_type.jpg': 'floor-length curtains on a window wall, the typical, most popular look in a modern Indian home',
    'Curtains-and-rugs/Blinds/_type.jpg': 'fabric window blinds, the typical, most popular look in a modern Indian home',
    'Curtains-and-rugs/Curtains/Sheer/_variant.jpg': 'sheer, light-filtering white curtains with daylight glowing through them',
    'Curtains-and-rugs/Curtains/Blackout/_variant.jpg': 'heavy lined blackout curtains in a solid fabric, closed, blocking the light',
    'Curtains-and-rugs/Curtains/Double/_variant.jpg': 'double curtains: a sheer white layer behind a heavier opaque layer drawn to the sides',
    'Curtains-and-rugs/Blinds/Roman/_variant.jpg': 'a Roman blind with soft horizontal fabric folds, half raised',
    'Curtains-and-rugs/Blinds/Roller/_variant.jpg': 'a plain fabric roller blind, half lowered',
    'Curtains-and-rugs/Blinds/Venetian/_variant.jpg': 'Venetian blinds with 50 mm horizontal slats, half tilted',
    'Curtains-and-rugs/Blinds/Zebra/_variant.jpg': 'a zebra blind with alternating sheer and opaque horizontal fabric bands',
    'Curtains-and-rugs/Carpet-and-rugs/Rug/_variant.jpg': 'a hand-tufted area rug with a soft pile',
    'Curtains-and-rugs/Carpet-and-rugs/Runner/_variant.jpg': 'a long, narrow flat-weave runner rug in a hallway',
    'Electric/Pendant/_type.jpg': 'a pendant light hanging over a table, the typical, most popular look in a modern Indian home',
    'Electric/AC/_type.jpg': 'a white wall-mounted split air conditioner high on a wall, the typical, most popular look in a modern Indian home',
    'Electric/Ceiling-fan/With-light/_variant.jpg': 'a ceiling fan with a built-in LED light in its centre, light switched on',
    'Electric/Ceiling-fan/BLDC/_variant.jpg': 'a slim modern BLDC ceiling fan with sleek aerodynamic blades',
    'Electric/AC/Split/_variant.jpg': 'a white wall-mounted split air conditioner, 1.5 ton, high on a wall',
    'Electric/AC/Cassette/_variant.jpg': 'a square white cassette air conditioner set flush into the ceiling, with four air vents',
    'Electric/AC/Ducted/_variant.jpg': 'a ducted air conditioner hidden in the false ceiling, only slim linear air grilles visible in the ceiling',
    'Kitchen/Kitchen-cabinets/_type.jpg': 'modular kitchen cabinets, the typical, most popular look in a modern Indian home',
    'Kitchen/Kitchen-cabinets/Base/_variant.jpg': 'a run of base kitchen cabinets under a countertop, 720 mm high',
    'Kitchen/Kitchen-cabinets/Wall/_variant.jpg': 'wall-hung upper kitchen cabinets, 600 mm high, above a countertop',
    'Kitchen/Kitchen-cabinets/Tall-unit/_variant.jpg': 'a tall floor-to-ceiling pantry kitchen cabinet unit',
    'Kitchen/Kitchen-cabinets/Handleless/_variant.jpg': 'handleless kitchen cabinets with J-profile grooves instead of handles',
    'Kitchen/Kitchen-cabinets/Shaker/_variant.jpg': 'shaker style kitchen cabinets with framed recessed-panel doors',
    'Kitchen/Fridge/_type.jpg': 'a stainless steel refrigerator, the typical, most popular look in a modern Indian kitchen',
    'Kitchen/Fridge/Single-door/_variant.jpg': 'a single door refrigerator, 190 litres, one tall door',
    'Kitchen/Fridge/Double-door/_variant.jpg': 'a double door refrigerator, 340 litres, freezer door on top and fridge door below',
    'Kitchen/Fridge/Side-by-side/_variant.jpg': 'a side by side refrigerator, 650 litres, two tall doors next to each other',
    'Kitchen/Fridge/French-door/_variant.jpg': 'a French door refrigerator, 600 litres, two doors on top and a freezer drawer below',
    'Kitchen/Bar-stool/Backless/_variant.jpg': 'a backless bar stool, 65 cm seat height, at a kitchen island',
    'Kitchen/Bar-stool/Low-back/_variant.jpg': 'a bar stool with a low backrest, 65 cm seat height, at a kitchen island',
    'Kitchen/Bar-stool/Swivel/_variant.jpg': 'a swivel bar stool with a gas-lift column and round base, at a kitchen island',
    'Bathroom/WC/_type.jpg': 'a white ceramic toilet (WC), the typical, most popular look in a modern Indian bathroom',
    'Bathroom/WC/Wall-hung/_variant.jpg': 'a white wall-hung toilet with a concealed cistern, floating above the floor, a flush plate on the wall',
    'Bathroom/WC/Floor-mounted/_variant.jpg': 'a white one-piece floor-mounted toilet',
    'Bathroom/WC/Smart/_variant.jpg': 'a modern white smart toilet with an electronic bidet seat and a side control panel',
    'Bathroom/Wash-basin/Counter-top/_variant.jpg': 'a vessel wash basin sitting on top of a vanity counter',
    'Bathroom/Wash-basin/Under-counter/_variant.jpg': 'an under-counter wash basin set flush below a stone vanity top',
    'Bathroom/Shower/Rain-shower/_variant.jpg': 'a 300 mm overhead rain shower head on a ceiling arm in a tiled shower',
    'Bathroom/Shower/Hand-shower/_variant.jpg': 'a hand shower on a vertical slide rail in a tiled shower',
    'Bathroom/Shower/Shower-panel/_variant.jpg': 'a multi-jet shower panel column mounted on a tiled shower wall',
    'Bathroom/Shower/Glass-enclosure/_variant.jpg': 'a frameless 8 mm clear glass shower enclosure',
    'Bathroom/Bathroom-tiles/_type.jpg': 'a bathroom with tiled walls and floor, the typical, most popular look in a modern Indian home',
    'Bathroom/Bathroom-tiles/Wall/_variant.jpg': 'a bathroom wall clad in 300 × 600 mm wall tiles',
    'Bathroom/Bathroom-tiles/Floor/_variant.jpg': 'a bathroom floor in matt anti-skid floor tiles',
    'Bathroom/Bathroom-tiles/Feature/_variant.jpg': 'a bathroom feature wall in patterned decorative tiles',
    'Ceiling/Plain-ceiling/Flat/_variant.jpg': 'a flat, smooth painted plaster ceiling',
    'Ceiling/False-ceiling/Gypsum/_variant.jpg': 'a gypsum board false ceiling with a stepped drop edge and recessed downlights',
    'Ceiling/False-ceiling/POP/_variant.jpg': 'a plaster of Paris (POP) false ceiling with decorative moulded edges',
    'Ceiling/False-ceiling/Cove-lit/_variant.jpg': 'a false ceiling with a recessed cove glowing with hidden warm LED strip light',
    'Ceiling/False-ceiling/Coffered/_variant.jpg': 'a coffered ceiling with a grid of recessed square panels',
    'Ceiling/Wooden-ceiling/Slats/_variant.jpg': 'a ceiling of linear wooden slats with thin gaps between them',
    'Ceiling/Wooden-ceiling/Planks/_variant.jpg': 'a ceiling of tongue-and-groove wooden planks',
    'Ceiling/Wooden-ceiling/Beams/_variant.jpg': 'a ceiling with exposed wooden beams',
    'Decor/Wall-art/_type.jpg': 'framed wall art on a living room wall, the typical, most popular look in a modern Indian home',
    'Walls/Panelling/Upholstered/_variant.jpg': 'a feature wall in upholstered panelling: padded fabric-covered panels',
    'Decor/Decor/_type.jpg': 'decor accessories on a console: a ceramic vase, a small sculpture and cushions nearby, the typical, most popular look in a modern Indian home',
    'Decor/Wall-art/Framed-print/_variant.jpg': 'a large A1 framed art print hanging on a wall',
    'Decor/Wall-art/Canvas/_variant.jpg': 'a gallery-wrapped abstract canvas artwork, no frame, on a wall',
    'Decor/Wall-art/Mirror-art/_variant.jpg': 'a decorative sunburst mirror art piece on a wall',
    'Decor/Wall-art/Metal-art/_variant.jpg': 'a laser-cut brass metal art panel on a wall',
    'Decor/Wall-art/Painting/_variant.jpg': 'a framed oil painting on canvas hanging on a wall',
    'Decor/Decor/Cushions/_variant.jpg': 'three 45 cm decorative cushions on a sofa',
    'Decor/Decor/Vases/_variant.jpg': 'a group of ceramic vases on a console',
    'Decor/Decor/Sculpture/_variant.jpg': 'an abstract tabletop sculpture on a console',
    'Decor/Decor/Throw/_variant.jpg': 'a knitted throw blanket draped over the arm of a sofa',
    'Decor/Mandir-unit/_type.jpg': 'a wooden home mandir (pooja unit) with a small brass diya, the typical, most popular look in a modern Indian home',
    'Decor/Mandir-unit/Wall-mounted/_variant.jpg': 'a compact wall-mounted wooden mandir (pooja unit) with a small brass diya',
    'Decor/Mandir-unit/Floor-standing/_variant.jpg': 'a floor-standing wooden mandir (pooja unit) with doors, a small brass diya inside',
    'Decor/Mandir-unit/Jaali-door/_variant.jpg': 'a wooden mandir (pooja unit) with carved jaali lattice doors',
    'Decor/Indoor-plant/_type.jpg': 'a lush indoor plant in a ceramic pot, the typical, most popular look in a modern Indian home',
    'Decor/Indoor-plant/Floor-plant/_variant.jpg': 'a large floor plant in a big ceramic pot standing on the floor',
    'Decor/Indoor-plant/Table-plant/_variant.jpg': 'a small table plant in a small ceramic pot on a side table',
    'Decor/Indoor-plant/Hanging/_variant.jpg': 'a trailing hanging plant in a macrame hanger',
}


def article(phrase):
    w = phrase.split()[0].lower() if phrase else ''
    if w.endswith('s') and not w.endswith(('ss', 'us')):
        return ''
    return 'an ' if w[:1] in 'aeiou' and not w.startswith(('one', 'uni', 'use')) or w in ('l-shape', 'ac', '8') else 'a '


def prompt(it, fix=''):
    cat, t, v, c, desc = it['cat'], it['type'], it['variant'], it['colour'], it['desc']
    pre = 'a feature wall in ' if cat['id'] == 'wall' else None
    if it['path'] in SUBJECT:
        x = SUBJECT[it['path']]
        subject = f'Subject: {x}.' if it['kind'] == 'type' else f'Subject: {x}, clearly showing what makes this variant different.'
    elif it['kind'] == 'type':
        what = desc.split(', the typical look')[0]
        subject = f'Subject: the typical, most popular look of {pre or article(what)}{what} in a modern Indian home.'
    elif it['kind'] == 'variant':
        subject = f'Subject: {pre or article(desc)}{desc}, clearly showing what makes this variant different.'
    else:
        base = desc.rsplit(', in ', 1)[0]
        subject = f'Subject: {pre or article(base)}{base} in {mi.low(c["name"])} (exact colour {c["hex"]}).'
    tex = next((v for k, v in TEXTURE_FOR.items() if it['path'].startswith(k)), None) or texture(' '.join(filter(None, [t['name'], t['id'], v and v['name'], v and v.get('spec', ''), desc])))
    colour = (f'True-to-life colour, the {mi.low(c["name"])} matches {c["hex"]} exactly; realistic texture: {tex} clearly visible.' if c
              else f'True-to-life colours; realistic texture: {tex} clearly visible.')
    # with a correction (a retry), the correction and subject lead: FLUX weighs the start of the prompt most
    parts = [fix, subject, camera(cat, t), colour, MASTER, QUALITY] if fix else [MASTER, camera(cat, t), subject, colour, QUALITY]
    p = ' '.join(parts)
    return p[:2048]


def usage():
    u = json.loads(USAGE.read_text()) if USAGE.exists() else {}
    return u, datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d')


def spend(n):
    u, day = usage()
    u[day] = round(u.get(day, 0) + n, 1)
    USAGE.parent.mkdir(parents=True, exist_ok=True)
    USAGE.write_text(json.dumps(u, indent=1))


class FreeLimitReached(Exception):
    pass


STOP_AT_LIMIT = '--stop-at-limit' in sys.argv


def wait_for_allowance(cost):
    while True:
        u, day = usage()
        if u.get(day, 0) + cost <= DAILY_CAP:
            return
        now = datetime.datetime.now(datetime.timezone.utc)
        reset = (now + datetime.timedelta(days=1)).replace(hour=0, minute=2, second=0, microsecond=0)
        if STOP_AT_LIMIT:
            raise FreeLimitReached(f'{u.get(day, 0):.0f} neurons used today')
        print(f'free allowance used for {day} ({u.get(day, 0):.0f} neurons); waiting until {reset:%H:%M} UTC', flush=True)
        time.sleep(max(60, (reset - now).total_seconds()))


def make(it, fix='', steps=STEPS, dest=None):
    """Generate one image (honouring the daily cap). Returns the saved path."""
    cost = COST(steps)
    wait_for_allowance(cost)
    for attempt in range(4):
        try:
            img = cf_flux.generate(prompt(it, fix), steps=steps)
            spend(cost)
            break
        except cf_flux.CFError as e:
            spend(cost if e.status == 200 else 0)
            if '4006' in e.text or 'allocation' in e.text.lower() or e.status == 429 and 'daily' in e.text.lower():
                # Cloudflare says the free allowance is used up. Its reset is not exactly 00:00 UTC
                # (seen still blocked after midnight), so check again every 30 minutes. Never paid.
                if STOP_AT_LIMIT:
                    raise FreeLimitReached('Cloudflare error 4006')
                print('Cloudflare free allowance used up; checking again in 30 min', flush=True)
                time.sleep(1800)
                return make(it, fix, steps, dest)
            if e.status in (429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(20 * (attempt + 1)); continue
            raise
        except (TimeoutError, OSError):
            if attempt < 3:
                time.sleep(20 * (attempt + 1)); continue
            raise
    dest = dest or OUT / it['path']
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(img)
    return dest


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    todo = items(args or None)
    if '--list' in sys.argv:
        for it in todo:
            print(it['path'])
            if '--prompts' in sys.argv:
                print('   ', prompt(it))
        print(len(todo), 'missing')
        sys.exit()
    for i, it in enumerate(todo, 1):
        dest = OUT / it['path']
        if dest.exists():
            continue
        try:
            make(it)
        except FreeLimitReached as e:
            left = sum(1 for t in todo if not (OUT / t['path']).exists())
            print(f'FREE LIMIT REACHED ({e}); stopped with {left} still to make', flush=True)
            sys.exit(3)
        print(f'[{i}/{len(todo)}] {it["path"]}', flush=True)
