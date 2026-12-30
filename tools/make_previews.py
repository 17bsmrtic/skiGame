"""Small terrain previews for the mountain menu, written into web/src/menu.js between its PREVIEW DATA markers.
usage: python tools/make_previews.py      (run again whenever data/<id>/world.* changes)
Per mountain one deflated blob: near heights, near surface classes, wide heights, wide surface classes, outline.
Heights are 2D second differences in two byte planes, like world.bin. Lines and footprints go beside it as whole metres."""
import base64, json, math, pathlib, re, zlib, numpy as np
R = pathlib.Path(__file__).resolve().parent.parent
# near = [x0, z0, width, depth] metres of the part that is painted finely; cell = height step, mask = surface step
# look = unit vector the viewer faces; span = metres across it drawn in the true-to-scale outline, back = how far behind the front it may reach
SET = {
    'nashoba': dict(near=[200, 520, 1200, 860], cell=6, mask=3, wide=16, unit=.1, look=[-.78, .63], mid=[690, 1010], span=1250, back=[-420, 330], tol=1.6,
        signs=['building:Main Lodge', 'trail:Wardance:.45', 'trail:Nashoba Slope:.4', 'lift:Sundance Triple']),
    'attitash': dict(near=[0, 380, 3500, 2370], cell=14, mask=5.5, wide=80, unit=.4, look=[0, 1], mid=[1900, 1500], span=5200, back=[-1000, 1200], tol=5,
        signs=['peak:Attitash:3043:2051', 'peak:Bear Peak:1072:2395', 'trail:Northwest Passage:.5', 'trail:Illusion:.45', 'lift:Abenaki Quad']),
    # painted from the north side of the canyon. treeline and lake: how the land outside the map is coloured (metres)
    'snowbird': dict(near=[0, 0, 4300, 4150], cell=16, mask=7, wide=80, unit=.5, look=[0, 1], mid=[2150, 1700], span=5600, back=[-1300, 1500], tol=6, treeline=2950,
        signs=['peak:Hidden Peak:2779:2774', 'area:Gad Valley:1300:1700', 'area:Peruvian Gulch:2750:1750', 'lift:Aerial Tram', 'building:Snowbird Center']),
}
MARK = {'novice': 0, 'intermediate': 1, 'advanced': 2, 'sled': 3, 'expert': 4}
LIFT = {'chair_lift': 1, 'tram': 2}

def undiff(raw, n, w):
    a = np.frombuffer(raw.reshape(2, -1).T.tobytes(), np.int16).reshape(n, w).astype(np.int64)
    return (a.cumsum(0).cumsum(1) & 0xffff).astype(np.float32)
def pack(h, unit):
    q = np.round(h / unit).astype(np.int32); d = np.diff(np.diff(q, axis=1, prepend=0), axis=0, prepend=0).astype(np.int16)
    return d.view(np.uint8).reshape(-1, 2).T.tobytes()
def bil(a, x, z):
    x = np.clip(x, 0, a.shape[1] - 1.001); z = np.clip(z, 0, a.shape[0] - 1.001); i = x.astype(int); j = z.astype(int); u = x - i; v = z - j
    return (a[j, i] * (1 - u) + a[j, i + 1] * u) * (1 - v) + (a[j + 1, i] * (1 - u) + a[j + 1, i + 1] * u) * v
def simplify(p, tol):
    if len(p) < 3: return p
    a, b = np.array(p[0]), np.array(p[-1]); v = b - a; L = math.hypot(*v); q = np.array(p) - a
    d = np.hypot(*q.T) if L < 1e-6 else abs(q[:, 0] * v[1] - q[:, 1] * v[0]) / L
    k = int(d.argmax())
    return [p[0], p[-1]] if d[k] < tol else simplify(p[:k + 1], tol)[:-1] + simplify(p[k:], tol)
flat = lambda p: [int(round(c)) for q in p for c in q]

def preview(id):
    s = SET[id]; world = json.loads((R / f'data/{id}/world.json').read_text(encoding='utf-8')); raw = np.frombuffer(zlib.decompress((R / f'data/{id}/world.bin').read_bytes()), np.uint8)
    W, D = world.get('W', 2000), world.get('D', 2000); sec = world['sections']; part = lambda k: raw[sec[k][0]:sum(sec[k])]
    H = undiff(part('height'), D, W) * world['unit'] + world['minElev']; C = part('cls').reshape(D, W)
    # an alpine map is mostly open snow
    assert (C == 1).mean() > (.1 if 'treeline' in s else .2), f'{id}: almost no forest in the surface classes, the data is unfinished; menu.js was left as it was'
    x0, z0, w, d = s['near']; parts = []
    def grid(x0, z0, nx, nz, c): return np.meshgrid(x0 + np.arange(nx) * c, z0 + np.arange(nz) * c)
    c = s['cell']; nx, nz = int(w / c), int(d / c); X, Z = grid(x0, z0, nx, nz, c)
    parts.append(pack(bil(H, X, Z), s['unit']))
    m = s['mask']; mx, mz = int(w / m), int(d / m); X, Z = grid(x0 + m / 2, z0 + m / 2, mx, mz, m)
    # keep the prevailing class of each cell; runs win ties so that narrow trails stay whole
    cl = np.clip(C, 0, 7); votes = []; r = max(1, int(m // 2)); off = np.linspace(-m / 2 + .5, m / 2 - .5, 2 * r + 1)
    xi = [np.clip((X + o).astype(int), 0, W - 1) for o in off]; zi = [np.clip((Z + o).astype(int), 0, D - 1) for o in off]
    S = np.stack([cl[a, b] for a in zi for b in xi]); weight = {0: 1.0, 1: .92, 2: 1.0, 3: 1.0, 4: 1.0, 5: 1.2, 6: 1.0, 7: .95}
    parts.append(np.stack([(S == k).sum(0) * weight[k] for k in range(8)]).argmax(0).astype(np.uint8).tobytes())
    if world.get('horizon'):
        f = world['horizon']['mid']; M = undiff(part('mid'), f['n'], f['n']) * f['unit'] + f.get('min', 0); wc = s['wide']; n = int(f['n'] * f['cell'] / wc)
        X, Z = grid(f['x0'], f['z0'], n, n, wc); wh = bil(M, (X - f['x0']) / f['cell'], (Z - f['z0']) / f['cell'])
        wide = [f['x0'], f['z0'], n, n, wc]; wm = (np.where((wh > s['treeline'] + 90 * np.sin(X / 210) * np.cos(Z / 170)) | (np.sin(X / 330 + Z / 510) > .35), 0, 1) if 'treeline' in s else np.where(wh < 196, 0, 1)).astype(np.uint8)
        ins = (X >= 0) & (X < W - 1) & (Z >= 0) & (Z < D - 1); wm[ins] = cl[Z[ins].astype(int), X[ins].astype(int)]
        def top(x, z):
            inside = (x >= 0) & (x < W - 1) & (z >= 0) & (z < D - 1)
            return np.where(inside, bil(H, x, z), bil(M, (x - f['x0']) / f['cell'], (z - f['z0']) / f['cell']))
    else:
        wc = s['wide']; n = int(W / wc); X, Z = grid(0, 0, n, n, wc); wh = bil(H, X, Z); wide = [0, 0, n, n, wc]
        wm = cl[Z.astype(int), X.astype(int)].astype(np.uint8); top = lambda x, z: bil(H, x, z)
    parts += [pack(wh, 1 if wc > 40 else .25), wm.tobytes()]
    # outline as seen from the front, left to right, 0.5 m steps above its lowest point
    lx, lz = s['look']; cx, cz = s['mid']; u = np.linspace(-.5, .5, 260) * s['span']; b = np.arange(*s['back'], 8.)
    U, B = np.meshgrid(u, b); o = top(cx - lz * U + lx * B, cz + lx * U + lz * B).max(0)
    lifts = [l for l in world['lifts']]; ends = [H[int(p[1]), int(p[0])] for l in lifts if l['type'] in LIFT for p in (l['pts'][0], l['pts'][-1])]
    base = float(min(ends)); parts.append(np.clip(np.round((o - base) * 2), 0, 65535).astype(np.uint16).tobytes())
    inside = lambda p: any(x0 <= a <= x0 + w and z0 <= b <= z0 + d for a, b in p)
    area = lambda p: abs(sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p)))) / 2
    signs = []   # [text, kind or difficulty, x, z]; a name that is no longer on the map is left out
    for q in s['signs']:
        k, n, *a = q.split(':')
        if k in ('peak', 'area'): signs.append([n, k, int(a[0]), int(a[1])]); continue
        f = max((v for v in world[k + 's'] if v['name'] == n), key=lambda v: len(v['pts']), default=None)
        if not f: print(id, 'has no', q); continue
        P = f['pts']; at = P[int(float(a[0]) * (len(P) - 1))] if a else P[len(P) // 2] if k == 'lift' else np.mean(P, axis=0)
        signs.append([n, f['level'] if k == 'trail' else k, round(at[0]), round(at[1])])
    names = {}
    for t in world['trails'] + world.get('glades', []):
        if t['name'] and t['level'] != 'sled': names.setdefault(t['name'], t['level'])
    meta = dict(near=s['near'], cell=c, nx=nx, nz=nz, mask=m, mx=mx, mz=mz, unit=s['unit'], wide=wide, wunit=1 if wc > 40 else .25, span=s['span'], look=s['look'], signs=signs,
        trails=[[MARK.get(t['level'], 1), flat(simplify(t['pts'], s['tol']))] for t in world['trails'] if inside(t['pts'])],
        lifts=[[LIFT.get(l['type'], 0), flat(simplify(l['pts'], s['tol'] * .4))] for l in lifts if inside(l['pts'])],
        buildings=[flat(simplify(b['pts'] + b['pts'][:1], 1.5)[:-1]) for b in sorted(world['buildings'], key=lambda b: -area(b['pts']))[:46] if inside(b['pts']) and area(b['pts']) > 90],
        count=[sum(v == k for v in names.values()) for k in ('novice', 'intermediate', 'advanced') + (('expert',) if 'expert' in names.values() else ())],
        stats=dict(vertical=round((max(ends) - base) * 3.2808), trails=len(names), lifts=len(lifts), summit=round(max(ends) * 3.2808)))
    meta['buildings'] = [b for b in meta['buildings'] if len(b) >= 6]
    z = zlib.compress(b''.join(parts), 9); print(id, 'blob', len(z), [len(zlib.compress(p, 9)) for p in parts], 'lines', len(json.dumps(meta)), meta['stats'], meta['count'])
    meta['bin'] = base64.b64encode(z).decode(); return id + ':' + json.dumps(meta, separators=(',', ':'))

js = 'const PREVIEW = {\n' + ',\n'.join(preview(i) for i in SET if (R / f'data/{i}/world.json').exists() or print('left out:', i, '(no data yet)')) + '\n};'
f = R / 'web/src/menu.js'; t = f.read_text(encoding='utf-8')
t, n = re.subn(r'(/\*PREVIEW DATA\*/\n)(?:.*?\n)?(/\*END PREVIEW DATA\*/)', lambda m: m[1] + js + '\n' + m[2], t, flags=re.S)
assert n == 1, 'menu.js has lost its PREVIEW DATA markers'
f.write_text(t, encoding='utf-8'); print('preview data', round(len(js) / 1024), 'KB')
