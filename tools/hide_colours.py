"""Hide (never delete) colours of active types that have no real image and are not on the owner's lists.

    python3 tools/hide_colours.py            # show what would be hidden
    python3 tools/hide_colours.py --apply    # move them to variant.archivedColours (restorable in /admin)

Owner's lists: PLAN and TILE_PLAN (add_catalogue_2026_12_03.py), and the Granite and Marble lists
(cleanup_granite_marble.py). A colour with a real image is never hidden.
"""
import json, pathlib, sys
from collections import Counter
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from add_catalogue_2026_12_03 import DATA, PLAN, TILE_PLAN, parse  # noqa: E402
from cleanup_granite_marble import GRANITE_COLOURS, GRANITE_VARIANTS, MARBLE  # noqa: E402
from missing_images import real  # noqa: E402
from names import find  # noqa: E402


def own(d):
    """{(type, variant, colour id)} on the owner's lists; every listed colour must exist."""
    out = set()
    rows = [(*r, ) for r in parse(PLAN) + parse(TILE_PLAN)]
    rows += [('Floor', 'Granite', v[1], [c[1] for c in GRANITE_COLOURS]) for v in GRANITE_VARIANTS]
    rows += [('Floor', 'Marble', v, [c[1] for c in cs]) for v, cs in MARBLE.items()]
    for cat, t, v, colours in rows:
        c = find(d['categories'], cat)[0]
        t = find(c['types'], t)[0]
        v = find(t['variants'], v, allow_trim=True)[0]
        for name in colours:
            k = find(v['palette'] + v.get('archivedColours', []), name)[0]
            assert k, (t['name'], v['name'], name)
            out.add((t['id'], v['id'], k['id']))
    return out


def main():
    d = json.loads(DATA[0].read_text())
    mine = own(d)
    n, kept, empty, by = 0, 0, [], Counter()
    for c in d['categories']:
        for t in c['types']:
            for v in t['variants']:
                hide = [k for k in v['palette'] if not real(k) and (t['id'], v['id'], k['id']) not in mine]
                if hide:
                    v['palette'] = [k for k in v['palette'] if k not in hide]
                    v['archivedColours'] = v.get('archivedColours', []) + hide
                n += len(hide); kept += len(v['palette']); by[c['name']] += len(hide)
                if not v['palette']:
                    empty.append(f'{t["name"]} › {v["name"]}')
    print(f'{n} hidden, {kept} shown, {len(mine)} on the owner\'s lists; {len(empty)} variants without colours of their own')
    print(dict(by))
    print('without own colours:', ', '.join(empty))
    if '--apply' in sys.argv:
        for p in DATA:
            p.write_text(json.dumps(d, indent=2, ensure_ascii=False) + '\n')
        print('saved')


if __name__ == '__main__':
    main()
