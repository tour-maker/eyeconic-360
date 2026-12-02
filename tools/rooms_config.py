"""Expo room definitions used by build_rooms.py.

Each room is a straight 90-degree view cut from a 360 photo (yaw/pitch in degrees).
Each object is found with SAM 2.1 from one or more boxes [x0, y0, x1, y1] plus optional
positive points (+) and negative points (-), all in 1600x1200 photo pixels.
Higher `layer` objects own overlapping pixels (a cushion is above the sofa, the sofa above the floor).
When real photos arrive, replace `source/yaw/pitch` with `photo` and redo the boxes.
"""

ROOMS = [
    {
        "id": "living-01", "name": "Living room", "source": "lythwood_lounge", "yaw": 75, "pitch": -4,
        "objects": [
            {"id": "ceiling-1", "type": "ceiling", "label": "Ceiling", "layer": 1, "hotspot": [330, 150],
             "boxes": [[0, 0, 1600, 420]], "pos": [[800, 120], [300, 200], [1300, 120]], "neg": [[640, 350]]},
            {"id": "wall-1", "type": "wall", "label": "Feature wall", "layer": 1,
             "boxes": [[955, 180, 1600, 790]], "pos": [[1400, 480], [1100, 420], [1050, 650], [1350, 650]],
             "neg": [[1230, 700], [1230, 450], [1560, 380], [1060, 460]]},
            {"id": "floor-1", "type": "floor", "label": "Carpet floor", "layer": 1,
             "boxes": [[0, 690, 1600, 1200]], "pos": [[560, 1130], [640, 800], [150, 1100]], "neg": [[1100, 1000], [380, 900]]},
            {"id": "curtains-1", "type": "curtains", "label": "Curtains", "layer": 3,
             "boxes": [[12, 405, 158, 645], [842, 455, 918, 605]]},
            {"id": "chandelier-1", "type": "chandelier", "label": "Chandelier", "layer": 6,
             "boxes": [[565, 262, 728, 448]]},
            {"id": "sofa-1", "type": "sofa", "label": "Sofa", "layer": 4,
             "boxes": [[745, 738, 1600, 1200]], "pos": [[1150, 1050], [900, 850]]},
            {"id": "chair-1", "type": "armchair", "label": "Armchair", "layer": 4,
             "boxes": [[212, 758, 535, 1068]]},
            {"id": "table-1", "type": "coffee_table", "label": "Coffee table", "layer": 3,
             "boxes": [[1255, 778, 1600, 990]], "neg": [[1420, 835]]},
        ],
    },
    {
        "id": "bedroom-01", "name": "Master bedroom", "source": "relax_inn_seaview_suite", "yaw": 95, "pitch": -4,
        "objects": [
            {"id": "wall-1", "type": "wall", "label": "Bed wall", "layer": 1,
             "boxes": [[600, 120, 1600, 840]], "pos": [[1000, 330], [760, 470], [1300, 430], [1300, 700], [700, 560]],
             "neg": [[1030, 500], [1480, 250], [1460, 700], [1150, 700]]},
            {"id": "ac-1", "type": "split_ac", "label": "Split AC", "layer": 3,
             "boxes": [[1395, 195, 1600, 308]]},
            {"id": "pendant-1", "type": "chandelier", "label": "Pendant light", "layer": 6,
             "boxes": [[376, 0, 642, 328]]},
            {"id": "curtains-1", "type": "curtains", "label": "Curtains", "layer": 3,
             "boxes": [[338, 328, 668, 948]], "pos": [[480, 600], [450, 850]]},
            {"id": "art-1", "type": "wall_art", "label": "Wall art", "layer": 3,
             "boxes": [[843, 438, 1218, 570]]},
            {"id": "bed-1", "type": "bed", "label": "Bed", "layer": 4,
             "boxes": [[775, 606, 1316, 860], [340, 800, 1372, 1200], [395, 920, 1200, 1105]],
             "pos": [[900, 1150], [880, 640], [1150, 640], [850, 700], [1160, 700], [700, 990], [1000, 860]]},
            {"id": "cushions-1", "type": "cushions", "label": "Cushions", "layer": 5,
             "boxes": [[732, 694, 872, 840], [1066, 732, 1264, 908]]},
            {"id": "bedside-1", "type": "side_table", "label": "Bedside table", "layer": 3,
             "boxes": [[1338, 806, 1600, 1138]]},
        ],
    },
    {
        "id": "kitchen-01", "name": "Kitchen", "source": "kiara_interior", "yaw": 150, "pitch": -8,
        "objects": [
            {"id": "floor-1", "type": "floor", "label": "Floor tiles", "layer": 1,
             "boxes": [[0, 640, 1600, 1200]], "pos": [[800, 820], [1000, 1000], [700, 700]], "neg": [[1300, 900], [700, 1130]]},
            {"id": "wall-1", "type": "wall", "label": "Wall", "layer": 1,
             "boxes": [[1330, 0, 1600, 460]], "pos": [[1480, 120], [1500, 380]], "neg": [[1300, 300]]},
            {"id": "fridge-1", "type": "refrigerator", "label": "Refrigerator", "layer": 3,
             "boxes": [[222, 0, 593, 1178]]},
            {"id": "cabinets-1", "type": "kitchen_cabinets", "label": "Base cabinets", "layer": 3,
             "boxes": [[640, 488, 905, 752], [905, 495, 1070, 655]]},
            {"id": "upper-1", "type": "kitchen_cabinets", "label": "Wall cabinets", "layer": 3,
             "boxes": [[1132, 0, 1358, 318], [1062, 250, 1142, 478]]},
            {"id": "counter-1", "type": "countertop", "label": "Countertop", "layer": 4,
             "boxes": [[1060, 440, 1600, 505]], "pos": [[1300, 470]]},
            {"id": "stool-1", "type": "bar_stool", "label": "Bar stool", "layer": 5,
             "boxes": [[1185, 410, 1600, 1200]], "pos": [[1300, 510], [1450, 720]]},
            {"id": "rug-1", "type": "rug", "label": "Rug", "layer": 2,
             "boxes": [[290, 1010, 1180, 1200]]},
        ],
    },
]
