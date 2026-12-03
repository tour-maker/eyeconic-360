"""Regenerate chosen images with a correction added to the prompt; the old picture goes to imports/_rejected/.
    python3 tools/regen.py fixes.json [steps]      # {"Walls/Paint/Limewash/_variant.jpg": "The wall shows ...", ...}
"""
import json, pathlib, shutil, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import generate_missing as g  # noqa: E402

fixes = json.loads(pathlib.Path(sys.argv[1]).read_text())
steps = int(sys.argv[2]) if len(sys.argv) > 2 else g.STEPS
by_path = {it['path']: it for it in g.items()}
for path, fix in fixes.items():
    it = by_path[path]
    cur = g.OUT / path
    if cur.exists():
        n = 1
        while (g.OUT / '_rejected' / f'{path[:-4]}.{n}.jpg').exists():
            n += 1
        dst = g.OUT / '_rejected' / f'{path[:-4]}.{n}.jpg'
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(cur, dst)
    g.make(it, fix=fix, steps=steps)
    print('remade', path, flush=True)
