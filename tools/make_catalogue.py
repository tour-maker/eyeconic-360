"""One-off generator for studio/catalogue/catalogue.json (edit the JSON directly afterwards)."""
import json
from pathlib import Path

F = lambda i, n, g, h: {"id": i, "name": n, "group": g, "hex": h}
finishes = [
    # paint (12 real colours)
    F("warm_white", "Warm white", "paint", "#F1ECE2"), F("ivory", "Ivory", "paint", "#EDE3CF"),
    F("greige", "Greige", "paint", "#B8AE9F"), F("sage", "Sage", "paint", "#A3AD95"),
    F("olive", "Olive", "paint", "#7B7C5D"), F("dusty_blue", "Dusty blue", "paint", "#8FA3AC"),
    F("navy", "Navy", "paint", "#36465A"), F("terracotta", "Terracotta", "paint", "#A0624A"),
    F("blush", "Blush", "paint", "#D4B3A8"), F("mustard", "Mustard", "paint", "#C39A45"),
    F("teal", "Deep teal", "paint", "#3E6668"), F("charcoal", "Charcoal", "paint", "#444647"),
    F("limewash", "Warm limewash", "paint", "#E3D8C6"),
    # wood
    F("walnut", "Walnut", "wood", "#5C3D29"), F("oak", "Natural oak", "wood", "#A87E53"),
    F("teak", "Teak", "wood", "#8B5B34"), F("ash_white", "White ash", "wood", "#D9CDBA"),
    # stone
    F("white_marble", "White marble", "stone", "#E7E3DB"), F("beige_marble", "Beige marble", "stone", "#D9C8AE"),
    F("black_granite", "Black granite", "stone", "#2C2C2D"), F("grey_tile", "Grey large tile", "stone", "#A7A6A2"),
    F("terrazzo", "Ivory terrazzo", "stone", "#E2DACB"), F("white_quartz", "White quartz", "stone", "#EEECE7"),
    # fabric
    F("ivory_boucle", "Ivory boucle", "fabric", "#E6DDCC"), F("emerald_velvet", "Emerald velvet", "fabric", "#1F5A45"),
    F("grey_linen", "Grey linen", "fabric", "#9C9993"), F("beige_linen", "Beige linen", "fabric", "#CFC1A8"),
    F("rust_velvet", "Rust velvet", "fabric", "#9A4C30"), F("navy_velvet", "Navy velvet", "fabric", "#2E3B54"),
    F("forest_velvet", "Forest velvet", "fabric", "#2F4B3B"), F("tan_leather", "Tan leather", "fabric", "#93613B"),
    # metal / appliance
    F("matte_black", "Matte black", "metal", "#2A2A2B"), F("brass", "Brushed brass", "metal", "#B08D57"),
    F("chrome", "Chrome", "metal", "#C8CBCE"), F("steel", "Stainless steel", "metal", "#A8ABAD"),
    F("white", "Gloss white", "metal", "#F2F2EF"),
    # lacquer
    F("white_lacquer", "White lacquer", "lacquer", "#F2F0EA"), F("sage_lacquer", "Sage lacquer", "lacquer", "#97A28B"),
    F("navy_lacquer", "Navy lacquer", "lacquer", "#33425A"), F("olive_lacquer", "Olive lacquer", "lacquer", "#6F7254"),
]
PAINT = ["warm_white", "ivory", "greige", "sage", "olive", "dusty_blue", "navy", "terracotta", "blush", "mustard", "teal", "charcoal", "limewash"]
FABRIC = ["ivory_boucle", "beige_linen", "grey_linen", "emerald_velvet", "rust_velvet", "navy_velvet", "forest_velvet", "tan_leather"]
WOOD = ["walnut", "oak", "teak", "ash_white"]
T = lambda name, cat, fin, tmpl: {"name": name, "category": cat, "finishes": fin, "promptTemplate": tmpl}
objectTypes = {
    "wall": T("Wall", "surfaces", PAINT + ["walnut", "white_marble"], "a {style} wall, {finish}, photorealistic, same lighting"),
    "floor": T("Floor", "surfaces", ["white_marble", "beige_marble", "grey_tile", "terrazzo", "oak", "walnut", "beige_linen", "grey_linen"], "a {style} floor, {finish}, photorealistic, same lighting and perspective"),
    "ceiling": T("Ceiling", "surfaces", ["warm_white", "ivory", "limewash", "oak", "walnut"], "a {style} ceiling, {finish}, photorealistic, same lighting"),
    "sofa": T("Sofa", "furniture", FABRIC, "a {style} sofa, {finish}, photorealistic, same lighting"),
    "armchair": T("Armchair", "furniture", FABRIC, "a {style} armchair, {finish}, photorealistic, same lighting"),
    "bed": T("Bed", "furniture", ["ivory_boucle", "beige_linen", "grey_linen", "emerald_velvet", "navy_velvet"] + WOOD, "a {style} bed, {finish}, photorealistic, same lighting"),
    "tv_unit": T("TV unit", "furniture", WOOD + ["white_lacquer", "white_marble"], "a {style} TV unit, {finish}, photorealistic, same lighting"),
    "coffee_table": T("Coffee table", "furniture", WOOD + ["white_marble", "black_granite", "white_lacquer"], "a {style} coffee table, {finish}, photorealistic"),
    "side_table": T("Side table", "furniture", WOOD + ["white_lacquer", "white_marble"], "a {style} bedside table, {finish}, photorealistic"),
    "bar_stool": T("Bar stool", "furniture", ["matte_black", "brass", "walnut", "oak", "tan_leather"], "a {style} bar stool, {finish}, photorealistic"),
    "ceiling_fan": T("Ceiling fan", "electrical", ["matte_black", "white", "brass", "walnut"], "a {style} ceiling fan, {finish}, photorealistic, same lighting"),
    "split_ac": T("Split AC", "electrical", ["white", "matte_black", "walnut", "oak"], "a {style} split AC indoor unit, {finish}, photorealistic"),
    "refrigerator": T("Refrigerator", "electrical", ["steel", "matte_black", "white", "sage_lacquer"], "a {style} refrigerator, {finish}, photorealistic"),
    "tv": T("TV", "electrical", ["matte_black", "steel"], "a {style} television, photorealistic"),
    "chandelier": T("Chandelier / pendant", "lighting", ["brass", "matte_black", "chrome", "white"], "a {style} ceiling light, {finish}, photorealistic, same lighting"),
    "curtains": T("Curtains", "soft", ["ivory", "beige_linen", "grey_linen", "forest_velvet", "emerald_velvet", "rust_velvet", "navy_velvet", "blush"], "{style} curtains, {finish}, photorealistic, same lighting"),
    "cushions": T("Cushions", "soft", ["ivory_boucle", "mustard", "emerald_velvet", "rust_velvet", "navy_velvet", "blush", "sage"], "{style} cushions, {finish}, photorealistic"),
    "rug": T("Rug", "soft", ["beige_linen", "grey_linen", "terracotta", "navy", "sage", "charcoal"], "a {style} rug, {finish}, photorealistic, same perspective"),
    "kitchen_cabinets": T("Kitchen cabinets", "kitchen", ["sage_lacquer", "white_lacquer", "navy_lacquer", "olive_lacquer"] + WOOD, "{style} kitchen cabinets, {finish}, photorealistic, same lighting"),
    "countertop": T("Countertop", "kitchen", ["white_quartz", "black_granite", "white_marble", "beige_marble", "terrazzo", "oak"], "a {style} kitchen countertop, {finish}, photorealistic"),
    "wall_art": T("Wall art", "decor", ["matte_black", "brass", "oak", "walnut", "white"], "{style} framed wall art, photorealistic"),
}
categories = [
    {"id": "surfaces", "name": "Surfaces", "types": ["wall", "floor", "ceiling"]},
    {"id": "furniture", "name": "Furniture", "types": ["sofa", "armchair", "bed", "tv_unit", "coffee_table", "side_table", "bar_stool"]},
    {"id": "electrical", "name": "Electrical appliances", "types": ["ceiling_fan", "split_ac", "refrigerator", "tv"]},
    {"id": "lighting", "name": "Lighting", "types": ["chandelier"]},
    {"id": "soft", "name": "Soft furnishings", "types": ["curtains", "cushions", "rug"]},
    {"id": "kitchen", "name": "Kitchen", "types": ["kitchen_cabinets", "countertop"]},
    {"id": "decor", "name": "Decor", "types": ["wall_art"]},
]
P = lambda i, t, n, fin, size, tags, prompt: {"id": i, "type": t, "name": n, "brand": "Agneya Select", "finish": fin, "size": size, "price": None, "tags": tags, "thumb": f"thumbs/{i}.jpg", "prompt": prompt}
products = [
    P("wall-sage-paint", "wall", "Sage paint wall", "sage", "Full wall", ["calm", "modern"], "smooth matte sage green painted wall"),
    P("wall-fluted-walnut", "wall", "Fluted walnut panel", "walnut", "Full wall", ["luxury", "modern"], "fluted wood panel feature wall, walnut"),
    P("wall-limewash", "wall", "Textured limewash", "limewash", "Full wall", ["warm", "minimal"], "textured warm-white limewash wall"),
    P("wall-teal-paint", "wall", "Deep teal accent", "teal", "Full wall", ["bold"], "matte deep teal painted accent wall"),
    P("floor-white-marble", "floor", "White marble", "white_marble", "800 x 1600 mm", ["luxury"], "white marble floor with grey veins"),
    P("floor-oak-planks", "floor", "Wide oak planks", "oak", "200 mm planks", ["warm", "modern"], "wide oak plank floor"),
    P("floor-grey-tile", "floor", "Grey large-format tile", "grey_tile", "1200 x 600 mm", ["modern", "minimal"], "grey large-format porcelain floor tile"),
    P("floor-terrazzo", "floor", "Ivory terrazzo", "terrazzo", "600 x 600 mm", ["classic"], "ivory terrazzo floor"),
    P("ceiling-cove-pop", "ceiling", "Cove-lit POP", "warm_white", "Full ceiling", ["modern"], "white POP false ceiling with warm cove lighting"),
    P("ceiling-wood-slats", "ceiling", "Wooden slats", "oak", "Full ceiling", ["warm", "luxury"], "oak wooden slat false ceiling"),
    P("ceiling-plain-white", "ceiling", "Plain white", "ivory", "Full ceiling", ["minimal"], "plain smooth white ceiling"),
    P("sofa-ivory-boucle", "sofa", "Ivory boucle 3-seater", "ivory_boucle", "3-seater", ["modern", "minimal"], "3-seater boucle sofa, ivory, rounded"),
    P("sofa-emerald-velvet", "sofa", "Emerald velvet", "emerald_velvet", "3-seater", ["luxury", "bold"], "emerald velvet sofa, gold legs"),
    P("sofa-grey-linen", "sofa", "Grey linen L-shape", "grey_linen", "L-shape", ["modern"], "grey linen L-shaped sofa"),
    P("chair-rust-velvet", "armchair", "Rust velvet tub chair", "rust_velvet", "Single", ["bold"], "rust velvet tub armchair"),
    P("chair-ivory-boucle", "armchair", "Ivory boucle armchair", "ivory_boucle", "Single", ["modern"], "ivory boucle armchair"),
    P("chair-tan-leather", "armchair", "Tan leather lounge chair", "tan_leather", "Single", ["classic"], "tan leather lounge armchair"),
    P("bed-beige-upholstered", "bed", "Upholstered beige", "beige_linen", "King", ["modern", "calm"], "upholstered headboard bed, beige"),
    P("bed-walnut-platform", "bed", "Walnut platform", "walnut", "King", ["luxury"], "solid walnut low platform bed"),
    P("bed-cane-headboard", "bed", "Cane headboard", "oak", "King", ["classic", "warm"], "cane headboard bed, natural wood"),
    P("tv-floating-walnut", "tv_unit", "Floating walnut", "walnut", "1800 mm", ["modern"], "floating walnut TV unit"),
    P("tv-fluted-white", "tv_unit", "Fluted white", "white_lacquer", "1800 mm", ["minimal"], "white lacquer TV unit, fluted doors"),
    P("tv-marble-console", "tv_unit", "Marble console", "white_marble", "1600 mm", ["luxury"], "marble-top console, brass handles"),
    P("table-walnut-round", "coffee_table", "Walnut round table", "walnut", "900 mm", ["modern"], "round walnut coffee table"),
    P("table-marble-top", "coffee_table", "Marble-top table", "white_marble", "1100 mm", ["luxury"], "white marble top coffee table, brass base"),
    P("table-oak-low", "coffee_table", "Low oak table", "oak", "1200 mm", ["minimal"], "low natural oak coffee table"),
    P("side-walnut", "side_table", "Walnut bedside", "walnut", "500 mm", ["modern"], "walnut bedside table with drawer"),
    P("side-white-lacquer", "side_table", "White lacquer bedside", "white_lacquer", "500 mm", ["minimal"], "white lacquer bedside table"),
    P("side-marble", "side_table", "Marble-top bedside", "white_marble", "450 mm", ["luxury"], "marble top bedside table"),
    P("stool-black-metal", "bar_stool", "Black metal stool", "matte_black", "750 mm", ["modern"], "matte black metal bar stool"),
    P("stool-brass-leather", "bar_stool", "Brass and leather stool", "brass", "750 mm", ["luxury"], "brass bar stool with tan leather seat"),
    P("stool-oak", "bar_stool", "Oak counter stool", "oak", "650 mm", ["warm"], "natural oak counter stool"),
    P("fan-aero-black", "ceiling_fan", "Aero 3-blade", "matte_black", "1200 mm", ["modern", "minimal"], "modern matte black 3-blade ceiling fan"),
    P("fan-luna-white", "ceiling_fan", "Luna 3-blade + LED", "white", "1200 mm", ["minimal"], "white minimal ceiling fan with LED light"),
    P("fan-teak-wood", "ceiling_fan", "Teak 3-blade", "walnut", "1200 mm", ["warm", "luxury"], "wooden blade ceiling fan, brass motor"),
    P("ac-slim-white", "split_ac", "Slim white", "white", "1.5 ton", ["minimal"], "slim white split AC indoor unit"),
    P("ac-matte-black", "split_ac", "Matte black designer", "matte_black", "1.5 ton", ["modern", "bold"], "matte black designer split AC"),
    P("ac-fluted-cover", "split_ac", "Fluted panel cover", "oak", "1.5 ton", ["warm", "luxury"], "AC hidden in a wooden fluted panel"),
    P("fridge-steel", "refrigerator", "Steel double door", "steel", "600 L", ["modern"], "stainless steel double door refrigerator"),
    P("fridge-black", "refrigerator", "Black glass", "matte_black", "600 L", ["bold"], "black glass door refrigerator"),
    P("fridge-sage", "refrigerator", "Retro sage", "sage_lacquer", "450 L", ["warm"], "retro sage green refrigerator"),
    P("light-brass-globes", "chandelier", "Brass globes", "brass", "6 lights", ["luxury"], "brass chandelier, 6 glass globes"),
    P("light-linear-black", "chandelier", "Linear black", "matte_black", "1200 mm", ["modern", "minimal"], "minimal black linear pendant"),
    P("light-crystal", "chandelier", "Classic crystal", "chrome", "8 lights", ["classic", "luxury"], "classic crystal chandelier"),
    P("curtain-sheer-white", "curtains", "Sheer white linen", "ivory", "Floor length", ["minimal", "calm"], "sheer white linen curtains"),
    P("curtain-green-velvet", "curtains", "Deep green velvet", "forest_velvet", "Floor length", ["luxury", "bold"], "deep green velvet curtains"),
    P("curtain-beige-blackout", "curtains", "Beige blackout", "beige_linen", "Floor length", ["classic"], "beige pleated blackout curtains"),
    P("cushion-mustard", "cushions", "Mustard velvet pair", "mustard", "450 mm", ["bold", "warm"], "mustard velvet cushions"),
    P("cushion-emerald", "cushions", "Emerald velvet pair", "emerald_velvet", "450 mm", ["luxury"], "emerald velvet cushions"),
    P("cushion-ivory", "cushions", "Ivory boucle pair", "ivory_boucle", "450 mm", ["minimal"], "ivory boucle cushions"),
    P("rug-beige-jute", "rug", "Beige jute", "beige_linen", "1600 x 2300 mm", ["warm"], "beige jute rug"),
    P("rug-terracotta", "rug", "Terracotta flatweave", "terracotta", "1600 x 2300 mm", ["bold"], "terracotta flatweave rug"),
    P("rug-charcoal", "rug", "Charcoal wool", "charcoal", "1600 x 2300 mm", ["modern"], "charcoal wool rug"),
    P("cab-sage-handleless", "kitchen_cabinets", "Sage handle-less", "sage_lacquer", "Per metre", ["modern", "calm"], "sage green handle-less kitchen cabinets"),
    P("cab-white-gloss", "kitchen_cabinets", "White gloss", "white_lacquer", "Per metre", ["minimal"], "white gloss kitchen cabinets"),
    P("cab-walnut", "kitchen_cabinets", "Walnut veneer", "walnut", "Per metre", ["luxury", "warm"], "walnut veneer kitchen cabinets"),
    P("counter-white-quartz", "countertop", "White quartz", "white_quartz", "20 mm", ["minimal"], "white quartz kitchen countertop"),
    P("counter-black-granite", "countertop", "Black granite", "black_granite", "20 mm", ["classic"], "black granite kitchen countertop"),
    P("counter-marble", "countertop", "Statuario marble", "white_marble", "20 mm", ["luxury"], "white marble kitchen countertop"),
    P("art-black-frame", "wall_art", "Black frame set", "matte_black", "3 x 400 mm", ["modern"], "set of three black framed prints"),
    P("art-brass-frame", "wall_art", "Brass frame set", "brass", "3 x 400 mm", ["luxury"], "set of three brass framed prints"),
    P("art-oak-frame", "wall_art", "Oak frame set", "oak", "3 x 400 mm", ["warm"], "set of three oak framed prints"),
]
out = Path(__file__).resolve().parent.parent / "studio" / "catalogue" / "catalogue.json"
out.write_text(json.dumps({"categories": categories, "objectTypes": objectTypes, "products": products, "finishes": finishes}, indent=2) + "\n")
print(out, len(products), "products", len(finishes), "finishes")
