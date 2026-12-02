"""Name matching shared by the import and catalogue scripts.

Two names match when, ignoring case:
- "&" = "and", "×" = "x", hyphens/underscores = spaces, "800 x 1600" = "800x1600";
- or they are equal without spaces ("Handle-less" = "Handleless");
- or equal after dropping a plural "s" on the last word ("Vase" = "Vases", "Walls" = "Wall");
- or one of the item's `aliases` matches;
- or (variants) after dropping leading finish words before a size ("Glossy-800x1600" = "800 x 1600").
"""
import re

FINISH_WORDS = {'glossy', 'gloss', 'matt', 'matte', 'satin', 'polished', 'honed', 'lappato', 'rustic', 'textured'}


def key(s):
    s = s.lower().replace('&', ' and ').replace('×', 'x')
    s = re.sub(r'[-_]+', ' ', s)
    s = re.sub(r'(\d)\s*x\s*(\d)', r'\1x\2', s)
    return re.sub(r'\s+', ' ', s).strip()


def forms(s):
    k = key(s)
    out = {k, k.replace(' ', '')}
    if k.endswith('s') and len(k) > 3:
        out |= {k[:-1], k[:-1].replace(' ', '')}
    return out


def names_of(item):
    return [item.get('name', ''), item.get('id', '')] + list(item.get('aliases', []))


def trim_finish_words(s):
    """'glossy 800x1600' -> '800x1600' (only when what is left starts with a size)."""
    words = key(s).split(' ')
    while len(words) > 1 and words[0] in FINISH_WORDS:
        words = words[1:]
    rest = ' '.join(words)
    return rest if re.match(r'^\d+x\d+', rest) else None


def find(items, name, allow_prefix=False, allow_trim=False):
    """Return (item, how): how is 'exact', 'alias', 'trimmed', 'prefix', 'ambiguous' or None."""
    want = forms(name)

    def hits(names_fn):
        return [x for x in items if want & set().union(*(forms(n) for n in names_fn(x) if n))]

    h = hits(lambda x: [x.get('name', ''), x.get('id', '')])
    if len(h) == 1:
        return h[0], 'exact'
    if len(h) > 1:
        return None, 'ambiguous'
    h = hits(lambda x: list(x.get('aliases', [])))
    if len(h) == 1:
        return h[0], 'alias'
    if allow_trim:
        t = trim_finish_words(name)
        if t:
            r, how = find(items, t)
            if r:
                return r, 'trimmed'
    if allow_prefix:
        k = key(name)
        pre = [x for x in items if any(key(n).startswith(k + ' ') for n in names_of(x) if n)]
        if len(pre) == 1:
            return pre[0], 'prefix'
    return None, None
