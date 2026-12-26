"""MakeHuman（CC0 の素材だけ）から、Sakini のAIの姿（頭・首・立ち襟の服・まつげ・歯と、表情の差分）を作る。
   使い方：MAKEHUMAN_DATA=<makehuman/data> python extract.py <出力の js>  ※単位は 10cm。原点は両目のまん中"""
import sys, json, base64, pathlib, numpy as np
sys.path.insert(0, str(pathlib.Path(__file__).parent)); import mh
from trimesh import Trimesh; from trimesh.ray.ray_pyembree import RayMeshIntersector
V0, _, F, _ = mh.load(); ETH = ('asian', 'caucasian'); N = len(V0)
def soft(V):
    for n, w in {'eyes/eye-scale-incr': .50, 'eyes/eye-height2-incr': .34, 'eyes/eye-height1-incr': .20, 'cheek/cheek-volume-incr': .24}.items(): V = mh.both(V, n, w)
    for n, w in {'head/head-oval': .38, 'chin/chin-width-decr': .34, 'chin/chin-height-decr': .22, 'nose/nose-scale-horiz-decr': .40, 'nose/nose-point-up': .26, 'nose/nose-volume-decr': .22, 'nose/nose-width2-decr': .28,
                 'mouth/mouth-upperlip-height-incr': .20, 'mouth/mouth-lowerlip-height-incr': .20, 'mouth/mouth-angles-up': .34, 'mouth/mouth-lowerlip-volume-incr': .22, 'mouth/mouth-scale-horiz-decr': .10,
                 'eyebrows/eyebrows-trans-up': .20, 'neck/neck-scale-horiz-decr': .45, 'neck/neck-scale-vert-incr': .18}.items(): V = mh.add(V, n, w)
    return V
def ex(*names):
    d = np.zeros((N, 3))
    for n, w in names:
        for e in ETH: i, x = mh.target(f'expression/units/{e}/{n}'); d[i] += x * w / len(ETH)
    return d
LR = lambda n, w=1: [(n.replace('*', s), w) for s in ('left', 'right')]
MORPH = dict(jaw=ex(('mouth-open', 1)), smile=ex(('mouth-corner-puller', 1), *LR('eye-*-slit', .30)), round=ex(('mouth-pursing', 1)), blink=ex(*LR('eye-*-closure')), brow=ex(*LR('eyebrows-*-up')), worry=ex(*LR('eyebrows-*-inner-up')))
V = soft(mh.macro(V0, .75)); eye = [V[np.unique(F[f'helper-{k}-eye'])] for k in 'rl']; ec = [e.mean(0) for e in eye]; o = np.mean(ec, 0) * [0, 1, 1]
V -= o; eyes = [[*(c - o), float(np.linalg.norm(e - c, axis=1).mean())] for e, c in zip(eye, ec)]
W = json.load(open(mh.D / 'rigs/default_weights.mhw'))['weights']; nw = np.zeros(N); tot = np.zeros(N)
# 首から下の骨の分だけを引く（顔には表情用の細かい骨が割り当てられているので、残りはすべて「頭」とみなす）
for b, r in W.items():
    k = dict(neck03=.80, neck02=.52, neck01=.20).get(b, 0. if any(x in b for x in ('spine', 'clavicle', 'shoulder', 'arm', 'breast', 'root', 'finger', 'metacarpal', 'wrist', 'pelvis', 'leg', 'foot', 'toe')) else 1.)
    for i, w in r: nw[int(i)] += w * k; tot[int(i)] += w
nw = np.clip(nw / np.maximum(tot, 1e-6), 0, 1); nw[14742:14992] = 1; nw[14992:15128] = 1
def nrm(P, f):
    t = tri(f); n = np.zeros_like(P); c = np.cross(P[t[:, 1]] - P[t[:, 0]], P[t[:, 2]] - P[t[:, 0]])
    for k in range(3): np.add.at(n, t[:, k], c)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
def tri(q): return np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
# ---- 肌：襟の下まで ----
body = F['body']; Y = V[body][:, :, 1]; X = np.abs(V[body][:, :, 0]); skin = body[(Y > -2.15).all(1) & (X < 1.02).all(1)]
# 口の中の奥と鼻の穴の奥は見えないので落とす（口のまわりから内側へ数えて深いもの）
# ---- 服：体スーツの首から胸。上の縁を襟の線でそろえ、外へふくらませる ----
f = F['helper-tights']; G = V.copy(); line = lambda p: -1.50 - .20 * p[:, 2] + .0 * np.abs(p[:, 0])   # 襟の上の線（前が低く、後ろが高い）
gy = V[f][:, :, 1]; f = f[(gy > -3.9).all(1) & (np.abs(V[f][:, :, 0]) < 2.9).all(1)]; ids = np.unique(f); up = V[ids, 1] - line(V[ids]); keep = np.zeros(N, bool); keep[ids[up < 0]] = True; f = f[keep[f].any(1)]
ids = np.unique(f); nb = {i: set() for i in ids}
for q in f:
    for a, b in zip(q, np.roll(q, -1)): nb[a].add(b); nb[b].add(a)
S = V.copy(); low = lambda i: 1 / (1 + np.exp((S0[i, 1] + 2.05) * 9)); S0 = V.copy()
for _ in range(14):
    M = S.copy()
    for i in ids: M[i] = S[i] + (S[list(nb[i])].mean(0) - S[i]) * .55 * low(i)
    S = M
n = nrm(S, f); up = S[ids, 1] - line(S[ids]); top = ids[up > -.001]
for i in top: S[i, 1] = line(S[i:i+1])[0]
h = np.clip(1 - (line(S[ids]) - S[ids, 1]) / .55, 0, 1); flat = n[ids] * [1, .25, 1]; S[ids] += n[ids] * .055 + flat * (h[:, None] ** 1.6) * .085
edge = np.zeros(N); edge[top] = 1; coat = f
# ---- まつげ（目ごとに上と下）・歯 ----
lash = np.concatenate([F[f'helper-{s}-eyelashes-{k}'] for s in 'rl' for k in (2, 1)]); teeth = F['helper-upper-teeth']
# ---- 色の下地 ----
lip = np.zeros(N)
for t in ('mouth/mouth-upperlip-volume-incr', 'mouth/mouth-lowerlip-volume-incr'):
    i, d = mh.target(t); m = np.linalg.norm(d, axis=1); lip[i] = np.maximum(lip[i], m / m.max())
P = V.copy(); P[np.unique(coat)] = S[np.unique(coat)]
parts, base, off = {}, [], 0; idx = []
def ao(p, nn, sc, k=160):
    r = np.random.default_rng(3); u = r.random((k, 2)); z = np.sqrt(1 - u[:, 0]); a = u[:, 1] * 2 * np.pi; s = np.sqrt(u[:, 0]); d = np.stack([s * np.cos(a), s * np.sin(a), z], 1)
    t = np.where(np.abs(nn[:, :1]) < .9, [[1., 0, 0]], [[0., 1, 0]]); b = np.cross(nn, t); b /= np.linalg.norm(b, axis=1, keepdims=True); t = np.cross(b, nn); out = np.zeros(len(p))
    for x in d: out += ~sc.intersects_any(p + nn * .012, t * x[0] + b * x[1] + nn * x[2])
    return out / k
from trimesh.creation import icosphere
ball = [icosphere(3, e[3]) for e in eyes]
for m, e in zip(ball, eyes): m.apply_translation(e[:3])
sub = lambda f, X: (np.unique(f), np.unique(f, return_inverse=True)[1].reshape(f.shape))
sc = []
for f, X in ((skin, V), (coat, S)): i, q = sub(f, X); sc.append((X[i], tri(q)))
sc += [(m.vertices, m.faces) for m in ball]; vs = np.concatenate([a for a, _ in sc]); o2 = np.cumsum([0] + [len(a) for a, _ in sc]); scene = RayMeshIntersector(Trimesh(vs, np.concatenate([b + k for (_, b), k in zip(sc, o2)]), process=False))
out = {'eyes': [[round(float(x), 4) for x in e] for e in eyes], 'parts': {}}; allp, allt, alli, gid = [], [], [], []
for name, f, X in (('skin', skin, V), ('coat', coat, S), ('teeth', teeth, V), ('lash', lash, V)):
    i, q = sub(f, X); nn = nrm(X[i], q); a = ao(X[i], nn, scene) if name in ('skin', 'coat') else np.ones(len(i))
    # tone: 1つめ 唇・襟の縁・まつげの先、2つめ くぼみの明るさ、3つめ 首の動きの重み
    e = lip[i] if name == 'skin' else edge[i] if name == 'coat' else np.zeros(len(i)); w = nw[i] if name != 'coat' else nw[i] * 0
    if name == 'lash':  # 目の球に近い側が根もと
        c = np.array([eyes[0][:3] if x[0] < 0 else eyes[1][:3] for x in X[i]]); d = np.linalg.norm(X[i] - c, axis=1); e = (d - d.min()) / (d.max() - d.min())
    out['parts'][name] = [off, len(i), sum(map(len, alli)), len(q) * 6]; allp.append(X[i]); allt.append(np.stack([e, a, w], 1)); alli.append(tri(q) + off); gid.append(i); off += len(i)
    out['parts'][name][2] = sum(len(x) * 3 for x in alli[:-1])
P = np.concatenate(allp); T = np.concatenate(allt); I = np.concatenate(alli); gid = np.concatenate(gid); print(len(P), len(I), {k: v for k, v in out['parts'].items()}, 'AO', T[:, 1].min().round(2), T[:, 1].mean().round(2))
b = lambda a: base64.b64encode(a.tobytes()).decode()
out |= dict(n=len(P), p=b(np.round(P * 8000).astype('<i2')), t=b(np.round(np.clip(T, 0, 1) * 255).astype('u1')), i=b(I.astype('<u2')), m={})
inv = {}
cg = np.zeros(len(P), bool); c0, cn = out['parts']['coat'][:2]; cg[c0:c0 + cn] = True
for k, d in MORPH.items():
    x = d[gid] * ~cg[:, None]; j = np.nonzero(np.abs(x).max(1) > .0015)[0]; out['m'][k] = [b(j.astype('<u2')), b(np.round(x[j] * 8000).astype('<i2'))]; print(k, len(j), np.abs(x).max().round(3))
js = '/* 頭・首・服の形：MakeHuman の素材（CC0 1.0）から取り出して手を加えたもの */\nexport const BUST = ' + json.dumps(out, separators=(',', ':')) + ';\n'; pathlib.Path(sys.argv[1]).write_text(js)
import gzip; print(len(js) // 1024, 'KB', len(gzip.compress(js.encode())) // 1024, 'KB gzip')
