"""MakeHuman の CC0 の素材（基の体と形の差分）を読む。プログラム（AGPL）は使わない。"""
import numpy as np, os, pathlib
D = pathlib.Path(os.environ['MAKEHUMAN_DATA'])  # MakeHuman を取り寄せたフォルダの makehuman/data
def load():
    V, T, G, g = [], [], {}, None
    for l in open(D / '3dobjs/base.obj'):
        if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('vt '): T.append([float(x) for x in l.split()[1:3]])
        elif l.startswith('g '): g = l.split()[1]; G.setdefault(g, [])
        elif l.startswith('f '): G[g].append([tuple(int(q) if q else 0 for q in p.split('/')[:2]) for p in l.split()[1:]])
    F = {k: np.array([[p[0] - 1 for p in q] + ([q[-1][0] - 1] if len(q) == 3 else []) for q in f]) for k, f in G.items()}
    U = {k: np.array([[p[1] - 1 for p in q] + ([q[-1][1] - 1] if len(q) == 3 else []) for q in f]) for k, f in G.items()}
    return np.array(V), np.array(T), F, U
_c = {}
def target(name):
    if name not in _c:
        t = (D / 'targets' / f'{name}.target').read_text(errors='replace')
        assert 'CC0' in t[:600] or 'cc0' in t[:600].lower(), name
        r = [l.split() for l in t.splitlines() if l and not l.startswith('#')]
        _c[name] = (np.array([int(x[0]) for x in r], dtype=int), np.array([[float(y) for y in x[1:4]] for x in r]).reshape(-1, 3))
    return _c[name]
def add(V, name, w=1.0):
    i, d = target(name); V = V.copy(); V[i] += d * w; return V
def both(V, name, w):  # 左右の部位（l- と r-）に同じだけ
    a, b = name.rsplit('/', 1); return add(add(V, f'{a}/l-{b}', w), f'{a}/r-{b}', w)
def macro(V, fem=.75, eth=(('asian', .5), ('caucasian', .5)), age=(('young', 1.),), prop=.6):
    for g, wg in (('female', fem), ('male', 1 - fem)):
        for a, wa in age:
            for e, we in eth: V = add(V, f'macrodetails/{e}-{g}-{a}', wg * wa * we)
            V = add(V, f'macrodetails/universal-{g}-{a}-averagemuscle-averageweight', wg * wa)
            V = add(V, f'macrodetails/proportions/{g}-{a}-averagemuscle-averageweight-idealproportions', wg * wa * prop)
    return V
