"""Cloudflare Workers AI image call (FLUX.1 [schnell], Apache 2.0). Keys come from web/.env and are never printed.
    python3 tools/cf_flux.py "prompt" out.jpg [seed] [steps]
"""
import base64, json, pathlib, sys, urllib.request, urllib.error

ROOT = pathlib.Path(__file__).resolve().parents[1]
MODEL = '@cf/black-forest-labs/flux-1-schnell'


def env():
    out = {}
    for line in (ROOT / 'web/.env').read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.split('=', 1)
            out[k.strip()] = v.strip()
    return out


class CFError(Exception):
    def __init__(self, status, text):
        super().__init__(f'{status}: {text[:300]}')
        self.status, self.text = status, text


def generate(prompt, seed=None, steps=8, timeout=120):
    e = env()
    body = {'prompt': prompt[:2048], 'steps': steps}
    if seed is not None:
        body['seed'] = seed
    req = urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{e['CF_ACCOUNT_ID']}/ai/run/{MODEL}",
                                 data=json.dumps(body).encode(), method='POST',
                                 headers={'Authorization': f"Bearer {e['CF_API_TOKEN']}", 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read())
    except urllib.error.HTTPError as err:
        raise CFError(err.code, err.read().decode('utf-8', 'replace')) from None
    if not data.get('success', True) or 'result' not in data:
        raise CFError(200, json.dumps(data.get('errors'))[:300])
    return base64.b64decode(data['result']['image'])


if __name__ == '__main__':
    img = generate(sys.argv[1], int(sys.argv[3]) if len(sys.argv) > 3 else None, int(sys.argv[4]) if len(sys.argv) > 4 else 8)
    pathlib.Path(sys.argv[2]).write_bytes(img)
    print('saved', sys.argv[2], len(img), 'bytes')
