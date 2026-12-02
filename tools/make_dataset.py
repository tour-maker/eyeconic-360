"""Write studio/catalogue/dataset.json: category > type > variants, finishes, palette.

    python3 tools/make_dataset.py

After the first run the admin panel (/admin) edits dataset.json directly; re-running this
script resets it to these defaults. Colour ids match catalogue.json finishes, so existing
design links keep working.
"""
import json
import sys
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "studio" / "catalogue" / "dataset.json"


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


# Surface finishes. contrast/detail tell the Quick change renderer how the sheen looks.
FINISHES = [
    ("gloss", "Gloss", 1.18, 0.9), ("satin", "Satin", 1.07, 1.0), ("matt", "Matt", 0.86, 0.9),
    ("polished", "Polished", 1.22, 0.85), ("honed", "Honed", 0.92, 1.0), ("natural", "Natural", 1.0, 1.15),
    ("textured", "Textured", 1.0, 1.8), ("brushed", "Brushed", 1.05, 1.25),
]

# Real, commonly used colour names. ids from catalogue.json are kept as they are.
PALETTES = {
    "paint": ("Paint", [
        ("warm_white", "Warm white", "#F1ECE2"), ("ivory", "Ivory", "#EDE3CF"), ("limewash", "Warm limewash", "#E3D8C6"),
        ("linen_white", "Linen white", "#EAE2D3"), ("greige", "Greige", "#B8AE9F"), ("taupe", "Taupe", "#8E7F71"),
        ("sage", "Sage", "#A3AD95"), ("olive", "Olive", "#7B7C5D"), ("duck_egg", "Duck egg blue", "#B9CBC6"),
        ("dusty_blue", "Dusty blue", "#8FA3AC"), ("navy", "Navy", "#36465A"), ("teal", "Deep teal", "#3E6668"),
        ("terracotta", "Terracotta", "#A0624A"), ("blush", "Blush", "#D4B3A8"), ("mustard", "Mustard", "#C39A45"),
        ("charcoal", "Charcoal", "#444647"), ("white_lacquer", "White lacquer", "#F2F0EA"),
        ("sage_lacquer", "Sage lacquer", "#97A28B"), ("navy_lacquer", "Navy lacquer", "#33425A"),
        ("olive_lacquer", "Olive lacquer", "#6F7254"),
    ]),
    "wood": ("Wood", [
        ("ash_white", "White ash", "#D9CDBA"), ("maple", "Maple", "#C9A77C"), ("oak", "Natural oak", "#A87E53"),
        ("teak", "Teak", "#8B5B34"), ("sheesham", "Sheesham", "#7A4B2E"), ("cherry", "Cherry", "#7E3F2A"),
        ("walnut", "Walnut", "#5C3D29"), ("rosewood", "Rosewood", "#4A2A22"), ("wenge", "Wenge", "#3A2B24"),
    ]),
    "stone": ("Stone", [
        ("white_marble", "White marble", "#E7E3DB"), ("statuario", "Statuario marble", "#EDEBE6"),
        ("beige_marble", "Beige marble", "#D9C8AE"), ("emperador", "Emperador brown", "#6B5142"),
        ("white_quartz", "White quartz", "#EEECE7"), ("kashmir_white", "Kashmir white granite", "#D8D2C8"),
        ("tan_brown", "Tan brown granite", "#5A3F33"), ("black_granite", "Black granite", "#2C2C2D"),
        ("kota", "Kota blue", "#6E7B7A"), ("jaisalmer", "Jaisalmer yellow", "#CFAE72"),
        ("grey_tile", "Grey large tile", "#A7A6A2"), ("terrazzo", "Ivory terrazzo", "#E2DACB"),
    ]),
    "fabric": ("Fabric", [
        ("ivory_boucle", "Ivory boucle", "#E6DDCC"), ("beige_linen", "Beige linen", "#CFC1A8"),
        ("grey_linen", "Grey linen", "#9C9993"), ("blush_velvet", "Blush velvet", "#C9A196"),
        ("mustard_velvet", "Mustard velvet", "#B88A2E"), ("rust_velvet", "Rust velvet", "#9A4C30"),
        ("emerald_velvet", "Emerald velvet", "#1F5A45"), ("forest_velvet", "Forest velvet", "#2F4B3B"),
        ("navy_velvet", "Navy velvet", "#2E3B54"), ("tan_leather", "Tan leather", "#93613B"),
        ("cognac_leather", "Cognac leather", "#7A4426"), ("charcoal_wool", "Charcoal wool", "#3E3F42"),
    ]),
    "metal": ("Metal", [
        ("brass", "Brushed brass", "#B08D57"), ("antique_brass", "Antique brass", "#8A6E43"),
        ("copper", "Copper", "#B06C49"), ("rose_gold", "Rose gold", "#C59A86"), ("chrome", "Chrome", "#C8CBCE"),
        ("brushed_nickel", "Brushed nickel", "#A9A79F"), ("gunmetal", "Gunmetal", "#53565B"),
        ("matte_black", "Matte black", "#2A2A2B"),
    ]),
    "appliance": ("Appliance", [
        ("white", "Gloss white", "#F2F2EF"), ("steel", "Stainless steel", "#A8ABAD"), ("silver", "Silver", "#BFC2C4"),
        ("graphite", "Graphite", "#4A4C50"), ("appliance_black", "Black glass", "#1E1F21"),
        ("cream", "Cream", "#EDE4D0"), ("pastel_sage", "Pastel sage", "#B7C2A8"),
    ]),
}

S = lambda *ids: list(ids)
SURF = S("gloss", "matt", "satin", "polished", "honed", "natural", "textured")


def t(name, variants=(), finishes=("matt", "satin", "gloss"), palette=("paint",), tid=None):
    tid = tid or slug(name)
    return {
        "id": tid, "name": name,
        "variants": [{"id": slug(v), "name": v} for v in variants],
        "finishes": list(finishes), "palette": list(palette),
        "prompt": f"a {{variant}} {name.lower()}, {{finish}} finish, {{colour}}, photorealistic, same camera angle, same lighting",
        "thumb": "",
    }


CATEGORIES = [
    {"id": "floor", "name": "Floor", "icon": "floor", "types": [
        t("Vitrified tile", ["600 x 600", "800 x 800", "600 x 1200", "800 x 1600"], SURF, ["stone"]),
        t("Marble", ["Italian", "Indian", "Book-matched"], ["polished", "honed", "matt"], ["stone"]),
        t("Granite", ["Slab", "Tile"], ["polished", "honed", "natural"], ["stone"]),
        t("Wooden flooring", ["Laminate", "Engineered", "Solid wood", "Herringbone"], ["matt", "satin", "natural", "textured"], ["wood"]),
        t("Carpet", ["Wall to wall", "Rug", "Runner"], ["natural", "textured"], ["fabric"]),
    ]},
    {"id": "wall", "name": "Wall", "icon": "wall", "types": [
        t("Paint", ["Emulsion", "Lustre", "Limewash"], ["matt", "satin", "gloss"], ["paint"]),
        t("Texture paint", ["Sand", "Stucco", "Concrete", "Metallic"], ["textured", "matt"], ["paint"]),
        t("Wallpaper", ["Plain", "Geometric", "Floral", "Stripe"], ["matt", "textured"], ["paint", "fabric"]),
        t("Panelling", ["Fluted", "Slatted", "Moulded", "Upholstered"], ["matt", "satin", "natural"], ["wood", "paint", "fabric"]),
        t("Stone cladding", ["Ledge stone", "Slate", "Brick"], ["natural", "textured", "honed"], ["stone"]),
        t("Wall tile", ["Subway", "Large format", "Mosaic", "Moroccan"], ["gloss", "matt", "satin"], ["stone", "paint"]),
    ]},
    {"id": "furniture", "name": "Furniture", "icon": "furniture", "types": [
        t("Sofa", ["2 seater", "3 seater", "L-shape", "Chesterfield"], ["natural", "textured", "matt"], ["fabric"]),
        t("Armchair", ["Lounge", "Wingback", "Accent", "Cane"], ["natural", "textured", "matt"], ["fabric", "wood"]),
        t("Bed", ["Upholstered", "Platform", "Panel headboard", "Storage"], ["natural", "matt", "satin"], ["fabric", "wood"]),
        t("Bedside table", ["Single drawer", "Two drawer", "Floating"], ["matt", "satin", "gloss"], ["wood", "paint", "stone"]),
        t("Dining table", ["4 seater", "6 seater", "8 seater", "Round"], ["matt", "satin", "polished"], ["wood", "stone"]),
        t("Coffee table", ["Round", "Rectangular", "Nesting"], ["matt", "satin", "polished"], ["wood", "stone", "metal"]),
        t("TV unit", ["Floor standing", "Wall mounted", "Full wall"], ["matt", "satin", "gloss"], ["wood", "paint"]),
        t("Wardrobe", ["Hinged", "Sliding", "Walk-in"], ["matt", "satin", "gloss"], ["wood", "paint"]),
        t("Study table", ["Writing desk", "Wall mounted", "L-shape"], ["matt", "satin"], ["wood", "paint"]),
        t("Bar stool", ["Backless", "Low back", "Swivel"], ["matt", "brushed", "natural"], ["metal", "wood", "fabric"]),
    ]},
    {"id": "curtain", "name": "Curtain", "icon": "curtain", "types": [
        t("Curtains", ["Sheer", "Blackout", "Double"], ["natural", "textured"], ["fabric", "paint"]),
        t("Blinds", ["Roman", "Roller", "Venetian", "Zebra"], ["matt", "natural", "textured"], ["fabric", "wood", "paint"]),
    ]},
    {"id": "electric", "name": "Electric", "icon": "electric", "groups": [
        {"id": "light", "name": "Light", "types": [
            t("Chandelier", ["Crystal", "Globe cluster", "Linear", "Tiered"], ["brushed", "polished", "matt"], ["metal"]),
            t("Pendant", ["Single", "Cluster", "Dome"], ["brushed", "polished", "matt"], ["metal"]),
            t("Ceiling light", ["Surface panel", "Recessed spot", "Track"], ["matt", "gloss"], ["metal", "appliance"]),
            t("Wall light", ["Sconce", "Up-down", "Picture light"], ["brushed", "matt"], ["metal"]),
            t("Cove light", ["Warm white", "Cool white", "RGB"], ["matt"], ["paint"]),
        ]},
        {"id": "switch", "name": "Switch", "types": [
            t("Switch board", ["Modular", "Touch", "Smart"], ["matt", "gloss", "brushed"], ["appliance", "metal"]),
        ]},
        {"id": "appliance", "name": "Appliance", "types": [
            t("TV", ["43 inch", "55 inch", "65 inch", "75 inch"], ["matt", "gloss"], ["appliance"]),
            t("Fridge", ["Single door", "Double door", "Side by side", "French door"], ["gloss", "brushed", "matt"], ["appliance"]),
            t("Ceiling fan", ["3 blade", "4 blade", "BLDC", "With light"], ["matt", "gloss", "brushed"], ["appliance", "metal", "wood"]),
            t("AC", ["Split", "Cassette", "Ducted"], ["matt", "gloss"], ["appliance", "metal", "wood"], tid="ac"),
            t("Washing machine", ["Front load", "Top load", "Washer dryer"], ["gloss", "matt"], ["appliance"]),
        ]},
    ]},
    {"id": "bathroom", "name": "Bathroom sanitary", "icon": "bathroom", "types": [
        t("WC", ["Wall hung", "Floor mounted", "Smart"], ["gloss", "matt"], ["appliance", "paint"], tid="wc"),
        t("Wash basin", ["Counter top", "Under counter", "Pedestal", "Wall hung"], ["gloss", "matt"], ["appliance", "stone"]),
        t("Vanity", ["Floating", "Floor standing", "Double sink"], ["matt", "satin", "gloss"], ["wood", "paint", "stone"]),
        t("Tap / mixer", ["Pillar tap", "Basin mixer", "Wall mixer", "Sensor"], ["polished", "brushed", "matt"], ["metal"], tid="tap-mixer"),
        t("Shower", ["Rain shower", "Hand shower", "Shower panel", "Glass enclosure"], ["polished", "brushed", "matt"], ["metal"]),
        t("Mirror", ["Round", "Rectangular", "Backlit", "Arched"], ["polished", "brushed", "matt"], ["metal", "wood"]),
        t("Bathroom tiles", ["Wall", "Floor", "Feature"], ["gloss", "matt", "satin", "textured"], ["stone", "paint"]),
    ]},
    {"id": "kitchen", "name": "Kitchen", "icon": "kitchen", "types": [
        t("Kitchen cabinets", ["Base", "Wall", "Tall unit", "Handleless"], ["matt", "satin", "gloss"], ["paint", "wood"]),
        t("Countertop", ["Quartz", "Granite", "Marble", "Solid surface"], ["polished", "honed", "matt"], ["stone"]),
        t("Backsplash", ["Subway tile", "Full slab", "Glass", "Mosaic"], ["gloss", "matt", "polished"], ["stone", "paint"]),
        t("Sink", ["Single bowl", "Double bowl", "Quartz sink"], ["brushed", "polished", "matt"], ["metal", "stone"]),
        t("Chimney / hob", ["Wall chimney", "Island chimney", "Built-in hob", "Cooktop"], ["brushed", "gloss", "matt"], ["appliance", "metal"], tid="chimney-hob"),
        t("Handles", ["Bar", "Knob", "Profile", "Recessed"], ["brushed", "polished", "matt"], ["metal"]),
    ]},
    {"id": "ceiling", "name": "Ceiling", "icon": "ceiling", "types": [
        t("Plain ceiling", ["Flat"], ["matt", "satin"], ["paint"]),
        t("False ceiling", ["Gypsum", "POP", "Cove-lit", "Coffered"], ["matt", "satin"], ["paint", "wood"]),
        t("Wooden ceiling", ["Slats", "Planks", "Beams"], ["matt", "natural", "satin"], ["wood"]),
    ]},
    {"id": "artifacts", "name": "Artifacts and landscape", "icon": "artifacts", "types": [
        t("Wall art", ["Framed print", "Canvas", "Mirror art", "Metal art"], ["matt", "gloss"], ["metal", "wood", "paint"]),
        t("Decor", ["Cushions", "Vases", "Sculpture", "Throw"], ["natural", "textured", "matt"], ["fabric", "paint", "metal"]),
        t("Mandir unit", ["Wall mounted", "Floor standing", "Jaali door"], ["matt", "satin", "polished"], ["wood", "stone", "metal"]),
        t("Indoor plant", ["Floor plant", "Table plant", "Hanging"], ["natural"], ["paint"]),
        t("Balcony landscape", ["Grass", "Pebbles", "Vertical garden", "Planters"], ["natural", "textured"], ["stone", "paint"]),
    ]},
]

# every existing room object -> dataset type id
OBJECT_MAP = {
    "living-01": {"ceiling-1": "false-ceiling", "wall-1": "paint", "floor-1": "carpet", "curtains-1": "curtains",
                  "chandelier-1": "chandelier", "sofa-1": "sofa", "chair-1": "armchair", "table-1": "coffee-table"},
    "bedroom-01": {"wall-1": "paint", "ac-1": "ac", "pendant-1": "pendant", "curtains-1": "curtains", "art-1": "wall-art",
                   "bed-1": "bed", "cushions-1": "decor", "bedside-1": "bedside-table"},
    "kitchen-01": {"floor-1": "vitrified-tile", "wall-1": "paint", "fridge-1": "fridge", "cabinets-1": "kitchen-cabinets",
                   "upper-1": "kitchen-cabinets", "counter-1": "countertop", "stool-1": "bar-stool", "rug-1": "carpet"},
}


def all_types():
    for c in CATEGORIES:
        for ty in c.get("types", []):
            yield ty
        for g in c.get("groups", []):
            yield from g["types"]


def main():
    ids = [ty["id"] for ty in all_types()]
    assert len(ids) == len(set(ids)), "type ids must be unique"
    colour_ids = [c[0] for _, (_, cs) in PALETTES.items() for c in cs]
    assert len(colour_ids) == len(set(colour_ids)), "colour ids must be unique"
    for room, objs in OBJECT_MAP.items():
        for oid, tid in objs.items():
            assert tid in ids, (room, oid, tid)
    for room_dir in (ROOT / "studio" / "rooms").iterdir():
        if (room_dir / "room.json").exists():
            room = json.loads((room_dir / "room.json").read_text())
            missing = [o["id"] for o in room["objects"] if o["id"] not in OBJECT_MAP.get(room["id"], {})]
            assert not missing, (room["id"], missing)
    data = {
        "version": 1,
        "finishes": [{"id": i, "name": n, "contrast": c, "detail": d} for i, n, c, d in FINISHES],
        "palettes": [{"id": pid, "name": name, "colours": [{"id": i, "name": n, "hex": h} for i, n, h in cs]}
                     for pid, (name, cs) in PALETTES.items()],
        "categories": CATEGORIES,
        "objectMap": OBJECT_MAP,
    }
    if OUT.exists() and json.loads(OUT.read_text()).get("version", 1) >= 2 and "--force" not in sys.argv:
        sys.exit("dataset.json is v2 (edited in /admin). Not overwriting it. Use --force to start again from v1.")
    OUT.write_text(json.dumps(data, indent=2) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {len(CATEGORIES)} categories, {len(ids)} types, {len(colour_ids)} colours")


if __name__ == "__main__":
    main()
