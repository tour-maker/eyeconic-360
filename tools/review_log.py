"""Record the accuracy check for generated images: imports/review.json {path: {status, note}}.
status: ok | weak (usable, could be better) | needs-chatgpt (wrong after 3 tries; file moved to imports/_rejected/)
    python3 tools/review_log.py ok   Walls/Paint/_type.jpg ...
    python3 tools/review_log.py weak Walls/Paint/Limewash/_variant.jpg "looks a little like peeling paint"
    python3 tools/review_log.py needs-chatgpt Walls/Texture-paint/Concrete/_variant.jpg "odd wavy lines drawn on the wall"
"""
import json, pathlib, shutil, sys
ROOT = pathlib.Path(__file__).resolve().parents[1] / 'imports'
LOG = ROOT / 'review.json'
log = json.loads(LOG.read_text()) if LOG.exists() else {}
status, rest = sys.argv[1], sys.argv[2:]
paths, note = ([rest[0]], rest[1]) if status != 'ok' else (rest, '')
for p in paths:
    log[p] = {'status': status, 'note': note}
    if status == 'needs-chatgpt' and (ROOT / p).exists():
        n = 1
        while (ROOT / '_rejected' / f'{p[:-4]}.{n}.jpg').exists():
            n += 1
        (ROOT / '_rejected' / p).parent.mkdir(parents=True, exist_ok=True)
        shutil.move(ROOT / p, ROOT / '_rejected' / f'{p[:-4]}.{n}.jpg')
LOG.write_text(json.dumps(log, indent=1, ensure_ascii=False))
print(len(log), 'reviewed')
