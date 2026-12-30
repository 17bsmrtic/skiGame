// First-person skier: gloves, sleeves, poles, legs, boots and skis, built from code and posed every frame.
// Segment meshes run along +z (proximal to distal), +y is the upper / front side, +x the right. The left side mirrors the right.
(() => {
  const NV = (window.NV = window.NV || {});
  const TAU = Math.PI * 2, { sin, cos, abs, min, max, hypot, sqrt, exp, PI } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t, sat = (v) => clamp(v || 0, 0, 1);
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)), C = (h) => [lin((h >> 16) / 255), lin(((h >> 8) & 255) / 255), lin((h & 255) / 255)];
  const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => hypot(a[0], a[1], a[2]), unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

  const K = { jacket: C(0x25463f), jacketDk: C(0x1a322d), mustard: C(0xb98a42), cream: C(0xece3cf), pants: C(0x2b303b), pantsLt: C(0x3d4452), pantsDk: C(0x1a1d24), glove: C(0x9c7348), gloveDk: C(0x6c4f33), cuff: C(0x22252b),
    shell: C(0x2a2e35), shellLt: C(0x4a515b), steel: C(0xaeb5bc), rubber: C(0x15161a), black: C(0x0e0f12), white: C(0xe8e6df), pole: C(0x23272e), seat: C(0x26313c), galv: C(0x9aa1a6) };
  const M = { cloth: 0, leather: 1, hard: 2, ski: 3, metal: 4 };

  // ================================================================= mesh building
  class Geo {
    constructor() { this.p = []; this.c = []; this.m = []; this.t = []; }
    v(p, c, m) { this.p.push(p); this.c.push(c); this.m.push(m); return this.p.length - 1; }
    // skin a list of closed rings; col(i,j,p) picks the colour; winding is fixed so that faces look outwards
    loft(rings, col, mat = 0, caps = true) {
      const n = rings[0].length, cf = typeof col === 'function' ? col : () => col, id = rings.map((r, i) => r.map((p, j) => this.v(p, cf(i, j, p), mat))), T = [];
      const mid = rings.map((r) => { let s = [0, 0, 0]; for (const p of r) s = add(s, p, 1 / n); return s; });
      for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) { const k = (j + 1) % n; T.push([id[i][j], id[i][k], id[i + 1][k], mid[i]], [id[i][j], id[i + 1][k], id[i + 1][j], mid[i]]); }
      if (caps) for (const i of [0, rings.length - 1]) { const c = this.v(mid[i], cf(i, 0, mid[i]), mat), o = mid[i ? i - 1 : 1]; for (let j = 0; j < n; j++) { const k = (j + 1) % n; T.push(i ? [id[i][j], id[i][k], c, o] : [id[i][k], id[i][j], c, o]); } }
      let s = 0; for (const [a, b, c, o] of T) { const P = this.p, nn = cross(sub(P[b], P[a]), sub(P[c], P[a])); s += dot(nn, sub(P[a], o)); }
      for (const [a, b, c] of T) if (s < 0) this.t.push(a, c, b); else this.t.push(a, b, c);
      return this;
    }
    // round tube along a path, optional radius function and rounded ends
    sweep(path, rad, n, col, mat = 0, flat = 1, up = [0, 1, 0]) {
      const m = path.length, rf = typeof rad === 'function' ? rad : () => rad, R = [], fr = (i) => { const d = unit(sub(path[min(m - 1, i + 1)], path[max(0, i - 1)])); let a = cross(up, d); if (len(a) < 0.05) a = cross([1, 0, 0], d); a = unit(a); return [d, a, cross(d, a)]; };
      const ring = (c, a, b, r) => { const o = []; for (let j = 0; j < n; j++) { const q = (j / n) * TAU; o.push(add(add(c, a, cos(q) * r), b, sin(q) * r * flat)); } return o; };
      for (let i = 0; i < m; i++) { const [d, a, b] = fr(i), r = rf(i / (m - 1));
        if (!i) for (const q of [1.25, 0.7]) R.push(ring(add(path[0], d, -sin(q) * r * 0.9), a, b, r * cos(q)));
        R.push(ring(path[i], a, b, r));
        if (i === m - 1) for (const q of [0.7, 1.25]) R.push(ring(add(path[i], d, sin(q) * r * 0.9), a, b, r * cos(q))); }
      return this.loft(R, col, mat);
    }
    // bevelled box: centre, half axes as vectors, bevel in metres
    box(c, X, Y, Z, col, mat = 0, b = 0.004) {
      const lx = len(X), ly = len(Y), lz = len(Z), x = unit(X), y = unit(Y), z = unit(Z); b = min(b, lx * 0.9, ly * 0.9, lz * 0.9);
      const ring = (w, i) => { const hx = lx - i, hy = ly - i, k = b * 0.9, q = [[hx, hy - k], [hx - k, hy], [-hx + k, hy], [-hx, hy - k], [-hx, -hy + k], [-hx + k, -hy], [hx - k, -hy], [hx, -hy + k]]; return q.map(([u, v]) => add(add(add(c, x, u), y, v), z, w)); };
      return this.loft([ring(-lz, b), ring(-lz + b, 0), ring(lz - b, 0), ring(lz, b)], col, mat);
    }
    done(crease = 48) { // normals averaged over neighbouring faces that meet at less than the crease angle
      const { p, c, m, t } = this, nf = t.length / 3, fn = [], at = new Map(), key = (q) => Math.round(q[0] * 2e4) + '_' + Math.round(q[1] * 2e4) + '_' + Math.round(q[2] * 2e4), pk = p.map(key), lim = cos((crease * PI) / 180);
      for (let f = 0; f < nf; f++) { const a = p[t[f * 3]], n = cross(sub(p[t[f * 3 + 1]], a), sub(p[t[f * 3 + 2]], a)), l = len(n); fn.push([n, l > 1e-12 ? unit(n) : null]); if (l > 1e-12) for (let k = 0; k < 3; k++) { const q = pk[t[f * 3 + k]]; let L = at.get(q); if (!L) at.set(q, (L = [])); L.push(f); } }
      const P = [], N = [], Q = [], A = [], I = [], seen = new Map();
      for (let f = 0; f < nf; f++) { const u = fn[f][1]; if (!u) continue; for (let k = 0; k < 3; k++) { const i = t[f * 3 + k]; let s = [0, 0, 0]; for (const g of at.get(pk[i])) if (dot(fn[g][1], u) > lim) s = add(s, fn[g][0], 1); s = unit(s);
          const h = i + ':' + Math.round(s[0] * 60) + ',' + Math.round(s[1] * 60) + ',' + Math.round(s[2] * 60); let o = seen.get(h); if (o === undefined) { o = P.length / 3; seen.set(h, o); P.push(...p[i]); N.push(...s); Q.push(...c[i]); A.push(m[i]); } I.push(o); } }
      return { pos: new Float32Array(P), nrm: new Float32Array(N), col: new Float32Array(Q), mat: new Float32Array(A), idx: new Uint32Array(I) };
    }
  }
  // superellipse ring in the plane z = const (axes x and y), e < 1 gives squarer shapes
  const oval = (n, cx, cy, z, rx, ry, e = 1, fn) => { const o = []; for (let j = 0; j < n; j++) { const a = (j / n) * TAU, ca = cos(a), sa = sin(a), k = fn ? fn(a) : 1; o.push([cx + Math.sign(ca) * Math.pow(abs(ca), e) * rx * k, cy + Math.sign(sa) * Math.pow(abs(sa), e) * ry * k, z]); } return o; };
  // cloth folds: soft irregular ridges round a sleeve or trouser leg
  const fold = (z, a, s) => sin(z * 88 + s + 1.7 * sin(a + s * 1.3) + 0.8 * sin(2 * a - s)) * 0.55 + sin(z * 147 - s * 2 + 2.1 * cos(a - s)) * 0.3 + sin(z * 41 + 2 * a + s * 3) * 0.35;

  function tubeLimb(g, L, prof, n, rows, seed, amp, col, mat = 0) { // prof(t) -> [rx, ry, offsetY]
    const R = []; const dome = (t, dir) => { const [rx, ry, oy] = prof(t); return [0.97, 0.75, 0.4].map((q) => { const s = sqrt(1 - q * q); return oval(n, 0, oy, t * L + dir * q * rx * 0.85, rx * s, ry * s); }); };
    R.push(...dome(0, -1)); for (let i = 0; i <= rows; i++) { const t = i / rows, z = t * L, [rx, ry, oy, am = 1] = prof(t); R.push(oval(n, 0, oy, z, rx, ry, 1, (a) => 1 + amp * am * fold(z, a, seed))); } R.push(...dome(1, 1).reverse());
    g.loft(R, (i, j, p) => col(clamp(p[2] / L, 0, 1), (j / n) * TAU, p), mat); return g;
  }

  const LEN = { upper: 0.29, fore: 0.265, thigh: 0.43, shin: 0.42, fist: 0.082, pole: 1.14, ankle: 0.115, stand: 0.052, torso: 0.46 };

  function buildMeshes() {
    const out = {};
    // ---- sleeve, upper half: shoulder at 0
    { const g = new Geo(); tubeLimb(g, LEN.upper, (t) => [lerp(0.069, 0.056, smooth(0, 1, t)), lerp(0.076, 0.058, smooth(0, 1, t)), 0, lerp(0.5, 1.2, t) * lerp(1, 0.15, smooth(0.8, 1, t))], 22, 22, 1.3, 0.035, (t, a) => (abs(t - 0.34) < 0.03 ? K.cream : t > 0.37 && t < 0.62 ? K.mustard : K.jacket)); out.upper = g.done(60); }
    // ---- sleeve, lower half with stripe and glove gauntlet: elbow at 0, wrist at L
    { const g = new Geo(), L = LEN.fore;
      tubeLimb(g, L * 0.84, (t) => [lerp(0.056, 0.046, t) + 0.004 * sin(t * PI) - 0.010 * smooth(0.78, 0.86, t), lerp(0.059, 0.045, t) + 0.004 * sin(t * PI) - 0.010 * smooth(0.78, 0.86, t), 0, (1.15 - 0.4 * t) * smooth(0.84, 0.74, t) * lerp(0.15, 1, smooth(0, 0.2, t))], 22, 26, 4.1, 0.042, (t, a) => (t > 0.50 && t < 0.60 ? K.mustard : t > 0.61 && t < 0.66 ? K.cream : K.jacket));
      const z0 = L * 0.66, R = []; for (const [z, r] of [[-0.004, 0.045], [-0.004, 0.0535], [0, 0.0555], [0.006, 0.0555], [0.03, 0.0535], [0.05, 0.0495], [0.066, 0.0455], [0.080, 0.0415], [0.088, 0.036]]) R.push(oval(24, 0, 0, z0 + z, r, r * 0.93)); g.loft(R, (i, j, p) => (i < 4 ? K.mustard : K.cuff), M.cloth);
      const S = []; for (const [z, r] of [[0.052, 0.044], [0.052, 0.0508], [0.055, 0.052], [0.068, 0.0488], [0.071, 0.047], [0.071, 0.040]]) S.push(oval(24, 0, 0, z0 + z, r, r * 0.95)); g.loft(S, K.gloveDk, M.leather, false);
      g.box([0.047, 0.012, z0 + 0.0615], [0.0045, 0, 0], [0, 0.014, 0], [0.0008, 0, 0.0085], K.mustard, M.hard, 0.003);
      out.fore = g.done(55); }
    // ---- glove closed round a grip: x = back of the hand, y = thumb side, z = knuckles; grip axis is y through the origin
    { const g = new Geo(), R = [];
      for (const [z, cx, rx, ry] of [[-0.098, 0.004, 0.018, 0.02], [-0.096, 0.004, 0.030, 0.032], [-0.085, 0.005, 0.0345, 0.0375], [-0.07, 0.007, 0.035, 0.040], [-0.05, 0.011, 0.034, 0.0445], [-0.03, 0.0145, 0.0315, 0.0485], [-0.01, 0.017, 0.029, 0.0515], [0.008, 0.0185, 0.0265, 0.0525], [0.02, 0.018, 0.023, 0.0505], [0.029, 0.016, 0.016, 0.045]]) R.push(oval(24, cx, 0, z, rx, ry, 0.82));
      g.loft(R, (i, j, p) => (p[0] > 0.028 && p[2] > -0.06 ? K.glove : p[0] < 0.0 ? K.gloveDk : K.glove), M.leather);
      // padded knuckle panel
      const B = []; for (const [z, h, w] of [[-0.052, 0.0, 0.022], [-0.049, 0.0035, 0.027], [-0.03, 0.0065, 0.033], [-0.008, 0.007, 0.036], [0.004, 0.0045, 0.035], [0.008, 0.0, 0.031]]) { const o = []; for (let j = 0; j < 14; j++) { const a = (j / 14) * TAU; o.push([0.0415 + (z + 0.03) * 0.03 + max(-0.003, cos(a) * h) - 0.012 * Math.pow(abs(sin(a) * w) / 0.05, 2), sin(a) * w, z]); } B.push(o); } g.loft(B, K.cuff, M.leather);
      for (let f = 0; f < 4; f++) { // fingers curl from the knuckles over the front to the palm
        const y = 0.0375 - f * 0.0250, r = [0.0142, 0.0148, 0.0144, 0.0130][f], s = [0.97, 1.03, 1.0, 0.9][f], path = [], ctl = [[0.026, 0.004], [0.028, 0.026], [0.018, 0.0435], [0.000, 0.0505], [-0.019, 0.0465], [-0.0325, 0.032], [-0.0355, 0.012], [-0.030, -0.005]];
        for (let i = 0; i < ctl.length - 1; i++) for (let k = 0; k < 2; k++) { const a = ctl[max(0, i - 1)], b = ctl[i], c = ctl[i + 1], d = ctl[min(ctl.length - 1, i + 2)], t = k / 2, h = (q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t); path.push([h(0) * s, y + (f - 1.5) * 0.0008 * i, h(1) * s]); }
        path.push([ctl[7][0] * s, y, ctl[7][1]]);
        g.sweep(path, (t) => r * (1 - 0.13 * t) * (1 + 0.05 * cos(t * PI * 5)), 12, (i) => (i > 9 && i < 12 ? K.gloveDk : K.glove), M.leather);
      }
      { const ctl = [[-0.004, 0.030, -0.062], [-0.017, 0.046, -0.040], [-0.029, 0.054, -0.014], [-0.041, 0.050, 0.010], [-0.0475, 0.038, 0.028], [-0.046, 0.026, 0.040]], path = []; for (let i = 0; i < 5; i++) for (let k = 0; k < 3; k++) path.push(mix3(ctl[i], ctl[i + 1], k / 3)); path.push(ctl[5]); for (let q = 0; q < 2; q++) for (let i = 1; i < path.length - 1; i++) path[i] = add(add(path[i], path[i - 1], 0.5), path[i + 1], 0.5).map((v) => v / 2);
        g.sweep(path, (t) => lerp(0.0205, 0.0145, smooth(0, 0.7, t)), 12, (i) => (i > 13 ? K.gloveDk : K.glove), M.leather); }
      { const E = []; for (let i = 0; i <= 8; i++) { const q = -1.45 + (i / 8) * 2.9; E.push(oval(14, -0.012, 0.012, -0.036 + sin(q) * 0.030, 0.021 * cos(q), 0.032 * cos(q))); } g.loft(E, K.gloveDk, M.leather); }
      out.glove = g.done(62); }
    // ---- ski pole: grip centre at 0, tip at +z
    { const g = new Geo(), R = [], L = LEN.pole;
      for (const [z, r] of [[-0.082, 0.006], [-0.080, 0.016], [-0.072, 0.0215], [-0.062, 0.0225], [-0.054, 0.019], [-0.04, 0.0165], [-0.026, 0.0185], [-0.014, 0.0165], [-0.002, 0.0185], [0.01, 0.0165], [0.022, 0.0185], [0.036, 0.0165], [0.052, 0.0185], [0.062, 0.0195], [0.068, 0.017], [0.075, 0.0105]]) R.push(oval(14, 0, 0, z, r, r * 1.15)); g.loft(R, (i) => (i < 5 ? K.mustard : K.rubber), M.leather);
      const S = []; for (const z of [0.07, 0.2, 0.2001, 0.34, 0.3401, 0.52, 0.76, 0.92, L - 0.05]) { const r = lerp(0.0088, 0.0056, z / L); S.push(oval(10, 0, 0, z, r, r)); } g.loft(S, (i) => (i >= 2 && i <= 3 ? K.mustard : i < 2 ? K.pole : i > 6 ? K.cream : K.pole), M.metal);
      const bz = L - 0.075, B = []; for (const [z, r] of [[-0.012, 0.011], [-0.010, 0.014], [0.0, 0.016], [0.006, 0.030], [0.004, 0.038], [0.008, 0.040], [0.013, 0.038], [0.013, 0.03], [0.016, 0.012], [0.022, 0.009]]) B.push(oval(24, 0, 0, bz + z, r, r, 1, r > 0.02 ? (a) => 0.94 + 0.08 * cos(a * 6) : null)); g.loft(B, K.rubber, M.hard);
      g.loft([oval(8, 0, 0, L - 0.052, 0.0052, 0.0052), oval(8, 0, 0, L - 0.012, 0.0042, 0.0042), oval(8, 0, 0, L, 0.0016, 0.0016)], K.steel, M.metal);
      // strap: flat webbing loop hanging from the top of the grip round the wrist
      const Q = [[0.004, -0.014, -0.060], [0.036, -0.030, -0.040], [0.049, -0.062, -0.012], [0.042, -0.092, 0.020], [0.012, -0.100, 0.044], [-0.022, -0.090, 0.036], [-0.038, -0.066, 0.008], [-0.026, -0.036, -0.034]], P = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < 4; k++) { const [a, b, c, d] = [Q[(i + 7) % 8], Q[i], Q[(i + 1) % 8], Q[(i + 2) % 8]], t = k / 4; P.push([0, 1, 2].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t))); }
      const ctr = [0.005, -0.06, -0.008], W = P.map((p, i) => { const d = unit(sub(P[(i + 1) % 32], P[(i + 31) % 32])), n = ortho(d, sub(p, ctr)), a = cross(d, n); return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([u, v]) => add(add(p, a, u * 0.0085), n, v * 0.0014)); }); W.push(W[0]); const w = new Geo(); w.loft(W, K.cuff, M.cloth, false);
      out.pole = g.done(42); out.strap = w.done(42); } // the strap is a part of its own: it stays round the wrist while the shaft tilts in the fist
    // ---- trousers, thigh: hip at 0, knee at L
    { const g = new Geo(), L = LEN.thigh; tubeLimb(g, L, (t) => [lerp(0.098, 0.071, smooth(0, 1, t)), lerp(0.102, 0.077, smooth(0, 1, t)), 0, 0.5 + 0.9 * smooth(0.55, 1, t) + 0.8 * smooth(0.3, 0, t)], 26, 28, 2.2, 0.030, (t, a, p) => { const s = abs(((a + PI) % TAU) - PI); return s < 0.10 && t > 0.05 ? K.mustard : s < 0.42 ? K.pantsDk : t > 0.80 && sin(a) > -0.1 ? K.pantsLt : K.pants; }, M.cloth);
      // cargo pocket on the outside front
      const o = add([0.058, 0.050, L * 0.52], [0, 0, 0]), nx = unit([0.72, 0.7, 0.04]), tx = unit(cross([0, 0, 1], nx)); g.box(add(o, nx, 0.011), tx.map((v) => v * 0.048), nx.map((v) => v * 0.009), [0, 0, 0.065], K.pants, M.cloth, 0.008); g.box(add(add(o, nx, 0.0145), [0, 0, 1], -0.052), tx.map((v) => v * 0.050), nx.map((v) => v * 0.007), [0, 0, 0.02], K.pantsLt, M.cloth, 0.006);
      out.thigh = g.done(60); }
    // ---- trousers, lower leg: knee at 0, ankle joint at L, the hem ends over the boot cuff
    { const g = new Geo(), L = LEN.shin, He = L - 0.165;
      const prof = (t) => [lerp(0.073, 0.086, smooth(0.1, 1, t)), lerp(0.080, 0.098, smooth(0.1, 1, t)), lerp(0.004, -0.012, t)], R = [];
      for (const q of [0.97, 0.75, 0.4]) { const s = sqrt(1 - q * q); R.push(oval(26, 0, 0.004, -q * 0.066, 0.073 * s, 0.080 * s)); }
      for (let i = 0; i <= 26; i++) { const t = i / 26, z = t * He, [rx, ry, oy] = prof(t); R.push(oval(26, 0, oy, z, rx, ry, 1, (a) => 1 + (0.026 + 0.03 * smooth(0.55, 1, t)) * fold(z * 1.1, a, 5.3))); }
      { const [rx, ry, oy] = prof(1); R.push(oval(26, 0, oy, He + 0.005, rx * 0.99, ry * 0.99), oval(26, 0, oy, He + 0.005, rx * 0.9, ry * 0.9), oval(26, 0, oy, He - 0.05, rx * 0.86, ry * 0.86)); }
      g.loft(R, (i, j, p) => { const a = (j / 26) * TAU, t = p[2] / He, s = min(a, TAU - a); return p[2] > He - 0.016 ? K.pantsDk : s < 0.12 ? K.mustard : s < 0.42 ? K.pantsDk : t < 0.30 && sin(a) > 0.1 ? K.pantsLt : K.pants; }, M.cloth);
      out.shin = g.done(60); }
    // ---- boot, foot shell: sole at y = 0, toe towards +z
    { const g = new Geo(), n = 24, R = [], S = [[-0.158, 0.030, 0.055, 0.02, 0.6], [-0.155, 0.040, 0.095, 0.014, 0.6], [-0.140, 0.047, 0.135, 0.012, 0.62], [-0.105, 0.0505, 0.168, 0.012, 0.66], [-0.055, 0.051, 0.180, 0.012, 0.7], [-0.012, 0.050, 0.168, 0.012, 0.72], [0.028, 0.050, 0.136, 0.012, 0.72], [0.068, 0.0515, 0.108, 0.012, 0.7], [0.108, 0.052, 0.090, 0.012, 0.66], [0.140, 0.0485, 0.077, 0.013, 0.62], [0.160, 0.041, 0.064, 0.015, 0.6], [0.170, 0.030, 0.050, 0.02, 0.6]];
      for (const [z, w, h, y0, e] of S) R.push(oval(n, 0, (h + y0) / 2, z, w, (h - y0) / 2, e, null)); g.loft(R, (i, j, p) => (p[1] > 0.098 && abs(p[0]) < 0.026 && p[2] > -0.02 ? K.shellLt : K.shell), M.hard);
      g.box([0, 0.0105, 0.128], [0.034, 0, 0], [0, 0.0105, 0], [0, 0, 0.056], K.rubber, M.leather, 0.004); g.box([0, 0.0105, -0.118], [0.034, 0, 0], [0, 0.0105, 0], [0, 0, 0.05], K.rubber, M.leather, 0.004); g.box([0, 0.013, 0.005], [0.032, 0, 0], [0, 0.007, 0], [0, 0, 0.09], K.rubber, M.leather, 0.004);
      for (const [z, y, tl] of [[0.040, 0.129, -0.62], [0.092, 0.100, -0.45]]) { // buckles across the instep
        const u = [0, sin(tl), cos(tl)], nn = [0, cos(tl), -sin(tl)]; const P = []; for (let i = 0; i <= 10; i++) { const x = lerp(-0.047, 0.047, i / 10), q = 1 - Math.pow(abs(x) / 0.052, 2.6); P.push([x, y - 0.034 * (1 - q) + 0.003, z]); }
        g.loft(P.map((p) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => add(add(p, u, a * 0.0085), nn, b * 0.0022))), K.steel, M.metal); g.box([0.020, y + 0.004, z], [0.019, -0.004, 0], nn.map((v) => v * 0.0042), u.map((v) => v * 0.0115), K.mustard, M.hard, 0.0025); }
      out.boot = g.done(46); }
    // ---- boot cuff and liner: ankle joint at 0, up the shin towards +z (y is the front)
    { const g = new Geo(), n = 26, R = []; for (const [z, rx, ry, oy] of [[-0.050, 0.030, 0.03, -0.012], [-0.046, 0.046, 0.052, -0.012], [-0.02, 0.0515, 0.066, -0.010], [0.03, 0.0535, 0.068, -0.006], [0.09, 0.0555, 0.066, -0.002], [0.15, 0.0585, 0.068, 0.002], [0.185, 0.060, 0.070, 0.004], [0.190, 0.058, 0.067, 0.004], [0.190, 0.048, 0.056, 0.004], [0.17, 0.045, 0.052, 0.004]]) R.push(oval(n, 0, oy, z, rx, ry, 0.88)); g.loft(R, (i, j, p) => (p[1] > 0.046 && abs(p[0]) < 0.022 ? K.shellLt : K.shell), M.hard);
      const Q = []; for (const [z, k] of [[0.165, 0.050], [0.21, 0.052], [0.222, 0.050], [0.224, 0.044], [0.20, 0.04]]) Q.push(oval(n, 0, 0.004, z, k, k * 1.13)); g.loft(Q, K.black, M.cloth);
      for (const z of [0.028, 0.092, 0.150]) { const P = []; for (let i = 0; i <= 14; i++) { const a = lerp(-0.35, PI + 0.35, i / 14), k = z > 0.12 ? 1.05 : 1.02; P.push([cos(a) * 0.057 * k, sin(a) * 0.069 * k - 0.002, z]); }
        const w = z > 0.12 ? 0.0135 : 0.0085; g.loft(P.map((p) => { const d = unit([p[0], p[1], 0]); return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => add(add(p, [0, 0, 1], a * w), d, b * 0.0024)); }), z > 0.12 ? K.cuff : K.steel, z > 0.12 ? M.cloth : M.metal);
        if (z < 0.12) { const d = unit([0.55, 0.84, 0]), s = [d[1], -d[0], 0], c = [0.032, 0.0625, z]; g.box(c, s.map((v) => v * 0.021), d.map((v) => v * 0.005), [0, 0, 0.012], K.mustard, M.hard, 0.003); } else g.box([0.0, 0.0735, z], [0.021, 0, 0], [0, 0.002, 0], [0, 0, 0.011], K.mustard, M.cloth, 0.002); }
      out.cuff = g.done(46); }
    // ---- ski: 1.66 m, sidecut, early-rise tip, underside at y = 0; the shader paints the top sheet
    { const g = new Geo(), n = 64, rows = [], wAt = (z) => { const u = z / 0.83; let w = 0.0375 + (u > 0 ? 0.0235 : 0.0185) * Math.pow(abs(u - 0.03), 1.8); if (z > 0.745) w *= sqrt(max(0, 1 - Math.pow((z - 0.745) / 0.127, 2.1))); if (z < -0.755) w *= sqrt(max(0, 1 - Math.pow((-z - 0.755) / 0.060, 3.2) * 0.9)); return max(w, 0.003); };
      const yAt = (z) => (z > 0.55 ? 0.72 * Math.pow(z - 0.55, 2) + 1.5 * Math.pow(z - 0.55, 4) : 0) + (z < -0.70 ? 0.9 * Math.pow(-z - 0.70, 2) : 0), tAt = (z) => lerp(0.0175, 0.007, Math.pow(clamp(abs(z) / 0.84, 0, 1), 1.5));
      for (let i = 0; i <= n; i++) { const u = i / n, z = u < 0.12 ? lerp(-0.814, -0.70, u / 0.12) : u > 0.78 ? lerp(0.60, 0.871, sin(((u - 0.78) / 0.22) * PI / 2)) : lerp(-0.70, 0.60, (u - 0.12) / 0.66), w = wAt(z), y = yAt(z), t = tAt(z), b = min(0.0035, w * 0.4); rows.push([[-w, y, z], [-w, y + 0.0022, z], [-w + b * 0.15, y + t - 0.003, z], [-w + b, y + t, z], [0, y + t + 0.0004, z], [w - b, y + t, z], [w - b * 0.15, y + t - 0.003, z], [w, y + 0.0022, z], [w, y, z], [0, y, z]]); }
      const sec = [[8, 9, K.pants, 2], [9, 0, K.pants, 2], [0, 1, K.steel, 4], [7, 8, K.steel, 4], [1, 2, K.black, 2], [6, 7, K.black, 2], [2, 3, K.jacket, 3], [3, 4, K.jacket, 3], [4, 5, K.jacket, 3], [5, 6, K.jacket, 3]];
      for (const [a, b, c, m] of sec) { const id = rows.map((r) => [g.v(r[a], c, m), g.v(r[b], c, m)]); for (let i = 0; i < n; i++) g.t.push(id[i][0], id[i + 1][0], id[i][1], id[i][1], id[i + 1][0], id[i + 1][1]); }
      for (const i of [0, n]) { const r = rows[i], c = g.v([0, (r[0][1] + r[4][1]) / 2, r[0][2]], K.black, 2), q = r.map((p) => g.v(p, K.black, 2)); for (let j = 0; j < 10; j++) if (i) g.t.push(q[j], c, q[(j + 1) % 10]); else g.t.push(q[j], q[(j + 1) % 10], c); }
      out.ski = g.done(35);
      // binding: plate, toe piece, heel piece with lever, brake arms. Folded brakes when a boot is in.
      const h = new Geo(); h.box([0, 0.022, 0.0], [0.030, 0, 0], [0, 0.0065, 0], [0, 0, 0.215], K.black, M.hard, 0.003);
      h.box([0, 0.036, 0.192], [0.030, 0, 0], [0, 0.012, 0], [0, 0, 0.026], K.shellLt, M.hard, 0.006); h.box([0, 0.053, 0.196], [0.026, 0, 0], [0, 0.011, 0], [0, 0, 0.022], K.mustard, M.hard, 0.008); for (const s of [-1, 1]) h.box([s * 0.031, 0.058, 0.166], [0.0065, 0, -s * 0.002], [0, 0.0075, 0], [s * 0.002, 0, 0.017], K.black, M.hard, 0.003);
      h.box([0, 0.036, -0.192], [0.030, 0, 0], [0, 0.012, 0], [0, 0, 0.036], K.shellLt, M.hard, 0.006); h.box([0, 0.064, -0.186], [0.025, 0, 0], [0, 0.018, 0.004], [0, -0.006, 0.026], K.mustard, M.hard, 0.009); h.box([0, 0.076, -0.226], [0.019, 0, 0], [0, 0.005, 0.0015], [0, -0.010, 0.026], K.black, M.hard, 0.004);
      for (const s of [-1, 1]) h.sweep([[s * 0.041, 0.027, -0.09], [s * 0.044, 0.028, -0.16], [s * 0.045, 0.034, -0.235]], 0.0032, 8, (i) => (i > 3 ? K.black : K.steel), M.metal);
      out.binding = h.done(46); }
    // ---- jacket body: hips at y = 0, base of the neck at y = 1 (scaled to the torso length), front is +z
    { const g = new Geo(), n = 34, R = [], S = [[-0.17, 0.150, 0.112, 0.004], [-0.165, 0.172, 0.130, 0.004], [-0.10, 0.177, 0.134, 0.005], [0.0, 0.176, 0.133, 0.008], [0.12, 0.170, 0.128, 0.010], [0.26, 0.165, 0.122, 0.010], [0.42, 0.170, 0.122, 0.008], [0.58, 0.180, 0.122, 0.002], [0.72, 0.186, 0.114, -0.006], [0.83, 0.178, 0.098, -0.014], [0.91, 0.146, 0.080, -0.022], [0.965, 0.098, 0.068, -0.026], [1.0, 0.076, 0.066, -0.024], [1.06, 0.074, 0.068, -0.020], [1.075, 0.070, 0.064, -0.020], [1.10, 0.050, 0.046, -0.020], [1.115, 0.025, 0.023, -0.020]];
      const fine = []; for (let i = 0; i < S.length - 1; i++) { const k = i > 1 && i < 10 ? 4 : 1; for (let j = 0; j < k; j++) fine.push(S[i].map((v, q) => lerp(v, S[i + 1][q], j / k))); } fine.push(S[S.length - 1]);
      for (const [y, rx, rz, oz] of fine) { const o = []; for (let j = 0; j < n; j++) { const a = (j / n) * TAU, am = y > 0 && y < 0.85 ? 0.014 : 0.004, k = 1 + am * fold(y * 0.46, a, 3.1), ca = cos(a), sa = sin(a); o.push([Math.sign(ca) * Math.pow(abs(ca), 0.9) * rx * k, y, oz + Math.sign(sa) * Math.pow(abs(sa), 0.9) * rz * k]); } R.push(o); }
      g.loft(R, (i, j, p) => { const y = p[1], front = p[2] > 0; return y > 1.062 ? K.black : y > 0.985 ? K.jacketDk : y < -0.12 ? K.jacketDk : front && abs(p[0]) < 0.012 ? K.black : y > 0.60 && y < 0.665 ? K.mustard : y > 0.68 && y < 0.72 ? K.cream : y > 0.665 ? K.jacketDk : K.jacket; }, M.cloth);
      { const Z = []; for (const q of R) { const y = q[0][1]; if (y < -0.12 || y > 1.05 || Z.length && y <= Z[Z.length - 1][0][1]) continue; const f = max(...q.map((v) => v[2])); Z.push([[0.006, y, f + 0.0015], [0.003, y, f + 0.004], [-0.003, y, f + 0.004], [-0.006, y, f + 0.0015]]); } g.loft(Z, K.black, M.hard); g.box([0, 0.94, 0.066], [0.004, 0, 0], [0, 0.03, 0.004], [0, 0, 0.003], K.mustard, M.hard, 0.002); } for (const s of [-1, 1]) g.box([s * 0.092, 0.13, 0.128], [0.006, 0, 0], [s * 0.01, 0.15, 0], [0, 0, 0.004], K.black, M.cloth, 0.003);
      out.torso = g.done(60); }
    { const g = new Geo(), R = []; for (let i = 0; i <= 12; i++) { const q = -1.5 + (i / 12) * 3.0; R.push(oval(18, 0, 0.01, sin(q) * 0.135, 0.105 * cos(q), 0.150 * cos(q))); } g.loft(R, K.cuff, M.hard); out.head = g.done(80); } // only ever drawn into the shadow map
    return out;
  }

  // Chair for the rider, seen from half a metre: rounded frame, slatted padded seat and a separate restraint bar.
  // Same outline and origin (rope grip) as the chairs in models.js. `bar` turns about its hinge line at (y, z).
  function riderChair(seats) {
    const w = seats * 0.5 + 0.06, h = w / 2, sy = -2.75, g = new Geo(), b = new Geo(), st = K.galv, tube = (G, pts, r, col = st, n = 12, mat = M.metal) => { const q = pts.map((p) => p.slice()), o = [q[0]]; for (let i = 1; i < q.length - 1; i++) { const a = add(q[i], unit(sub(q[i - 1], q[i])), 0.06), c = add(q[i], unit(sub(q[i + 1], q[i])), 0.06); for (let k = 0; k <= 5; k++) { const t = k / 5; o.push(mix3(mix3(a, q[i], t), mix3(q[i], c, t), t)); } } o.push(q[q.length - 1]); G.sweep(o, r, n, col, mat); };
    g.box([0, 0, 0], [0.05, 0, 0], [0, 0.075, 0], [0, 0, 0.17], K.shell, M.hard, 0.02); g.box([0, 0.06, 0], [0.065, 0, 0], [0, 0.03, 0], [0, 0, 0.09], K.steel, M.metal, 0.01);
    tube(g, [[0, 0, 0], [0, -0.75, -0.33], [0, -1.37, -0.33]], 0.034); g.box([0, -1.37, -0.33], [0.09, 0, 0], [0, 0.05, 0], [0, 0, 0.045], K.steel, M.metal, 0.012);
    tube(g, [[-h, sy + 0.02, 0.24], [-h, sy + 0.0, -0.30], [-h, -1.38, -0.33], [h, -1.38, -0.33], [h, sy + 0.0, -0.30], [h, sy + 0.02, 0.24]], 0.024);
    for (const s of [-1, 1]) { const x = s * h; tube(g, [[x, sy + 0.31, -0.31], [x, sy + 0.31, 0.21], [x, sy + 0.01, 0.23]], 0.019); g.box([x, sy + 0.334, -0.03], [0.026, 0, 0], [0, 0.014, 0], [0, 0, 0.17], K.rubber, M.leather, 0.01); }
    tube(g, [[-h, sy - 0.02, 0.18], [h, sy - 0.02, 0.18]], 0.019); tube(g, [[-h, sy - 0.02, -0.24], [h, sy - 0.02, -0.24]], 0.019); tube(g, [[-h, sy + 0.58, -0.325], [h, sy + 0.58, -0.325]], 0.017);
    const pad = (c, hx, U, V, th) => { const R = [], n = 9, N = unit(cross(U, V)); for (let i = 0; i <= n; i++) { const q = -1 + (2 * i) / n, e = 1 - Math.pow(abs(q), 8), o = []; for (let j = 0; j < 26; j++) { const a = (j / 26) * TAU, u = Math.sign(cos(a)) * Math.pow(abs(cos(a)), 0.35), v = Math.sign(sin(a)) * Math.pow(abs(sin(a)), 0.5), k = 0.90 + 0.10 * sqrt(max(0, e)); o.push(add(add(add(c, [1, 0, 0], q * hx), U, u * k), N, v * th * (0.55 + 0.45 * sqrt(max(0, e))) * (1 + (v > 0 ? 0.25 * cos(u * PI * 2.5) : 0)))); } R.push(o); } g.loft(R, K.seat, M.leather); };
    for (let i = 0; i < seats; i++) { const x = (i - (seats - 1) / 2) * 0.5; pad([x, sy + 0.005, -0.02], 0.238, [0, 0.012, 0.235], [1, 0, 0], 0.034); pad([x, sy + 0.36, -0.30], 0.238, [0, 0.225, -0.04], [1, 0, 0], 0.028); }
    const hy = sy + 0.75, hz = -0.27, hb = h * 0.96, by = 0.42 - 0.75, bz = 0.69; tube(b, [[-hb, 0, 0], [-hb, by, bz], [hb, by, bz], [hb, 0, 0]], 0.0165, K.shell); for (const s of [-1, 1]) b.sweep([[s * hb - 0.03, 0, 0], [s * hb + 0.03, 0, 0]], 0.03, 12, K.steel, M.metal);
    for (let i = 0; i < seats; i++) { const x = (i - (seats - 1) / 2) * 0.5; b.sweep([[x - 0.15, by, bz], [x + 0.15, by, bz]], 0.024, 14, K.rubber, M.leather); tube(b, [[x, by, bz], [x, by - 0.84, bz + 0.05]], 0.0125, K.shell, 10); b.sweep([[x - 0.17, by - 0.84, bz + 0.05], [x + 0.17, by - 0.84, bz + 0.05]], 0.018, 12, K.rubber, M.leather); }
    return { frame: g.done(50), bar: b.done(50), hinge: [hy, hz], open: 1.95 };
  }
  NV.riderChair = riderChair;

  // ================================================================= posing
  const setM = (m, X, Y, Z, p, sz = 1, sx = 1) => { m[0] = X[0] * sx; m[1] = X[1] * sx; m[2] = X[2] * sx; m[3] = 0; m[4] = Y[0]; m[5] = Y[1]; m[6] = Y[2]; m[7] = 0; m[8] = Z[0] * sz; m[9] = Z[1] * sz; m[10] = Z[2] * sz; m[11] = 0; m[12] = p[0]; m[13] = p[1]; m[14] = p[2]; m[15] = 1; return m; };
  const frameYPR = (yaw, pitch, roll) => { // right, up, forward
    const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch), F = [sy * cp, sp, -cy * cp], R0 = [cy, 0, sy], U0 = [-sy * sp, cp, cy * sp], cr = cos(roll), sr = sin(roll);
    return { R: add(R0.map((v) => v * cr), U0, -sr), U: add(U0.map((v) => v * cr), R0, sr), F };
  };
  const at = (f, o, x, y, z) => [o[0] + f.R[0] * x + f.U[0] * y + f.F[0] * z, o[1] + f.R[1] * x + f.U[1] * y + f.F[1] * z, o[2] + f.R[2] * x + f.U[2] * y + f.F[2] * z];
  const dirOf = (f, v) => at(f, [0, 0, 0], v[0], v[1], v[2]);
  const ortho = (d, h) => { const y = add(h, d, -dot(h, d)); return len(y) < 1e-4 ? unit(cross(d, [0.3, 0.2, 1])) : unit(y); };
  // middle joint of a two-bone chain from a to b, bent towards the hint
  const joint = (a, b, l1, l2, hint) => { const v = sub(b, a), D = len(v) || 1e-4, d = v.map((q) => q / D), c = clamp(D, abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3), k = (l1 * l1 - l2 * l2 + c * c) / (2 * c), h = sqrt(max(0, l1 * l1 - k * k)); return add(add(a, d, k * (D > c ? D / c : 1)), ortho(d, hint), h); };
  const wrap = (a) => a - TAU * Math.round(a / TAU);
  // smooth closed track through keys [phase, x, y, z]
  const cyc = (keys, ph) => { const n = keys.length; ph = ((ph % 1) + 1) % 1; let i = 0; while (i < n - 1 && keys[i + 1][0] <= ph) i++; const a = keys[i], b = keys[(i + 1) % n], z = keys[(i + n - 1) % n], c = keys[(i + 2) % n], q = b[0] > a[0] ? b[0] - a[0] : b[0] + 1 - a[0], t = clamp((ph - a[0]) / q, 0, 1); return [1, 2, 3].map((k) => 0.5 * (2 * a[k] + (b[k] - z[k]) * t + (2 * z[k] - 5 * a[k] + 4 * b[k] - c[k]) * t * t + (3 * a[k] - z[k] - 3 * b[k] + c[k]) * t * t * t)); };
  // turn of one hand frame [thumb, forward] into another along the shortest way (both right-handed with x = thumb x forward)
  const quat = (a, b) => { const c = cross(a, b), t = c[0] + a[1] + b[2]; let q; if (t > 0) q = [b[1] * -1 + a[2], c[2] * -1 + b[0], c[1] - a[0], t + 1]; else if (c[0] > a[1] && c[0] > b[2]) q = [1 + c[0] - a[1] - b[2], a[0] + c[1], b[0] + c[2], a[2] - b[1]]; else if (a[1] > b[2]) q = [a[0] + c[1], 1 + a[1] - c[0] - b[2], b[1] + a[2], b[0] - c[2]]; else q = [b[0] + c[2], b[1] + a[2], 1 + b[2] - c[0] - a[1], c[1] - a[0]]; const l = hypot(...q); return q.map((v) => v / l); };
  const slerp = (p, q, k) => { let c = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]; const g = c < 0 ? -1 : 1; c = min(1, c * g); const o = Math.acos(c), a = o < 1e-3 ? 1 - k : sin((1 - k) * o) / sin(o), b = (o < 1e-3 ? k : sin(k * o) / sin(o)) * g, r = p.map((v, i) => v * a + q[i] * b), l = hypot(...r); return r.map((v) => v / l); };
  const TUCK = NV.TUCK = { h: [0.076, -0.150, 0.40], hint: [0.80, -1, -0.15], roll: -0.4, pass: [0.085, 0.055, 0], off: 0.036, slide: 0.018, med: 0.03, swing: 0.8 }; // hands in front of the chin, elbows low and outside, poles back over the forearms and past the shoulders
  const PUSH = [[0, 0.30, -0.24, 0.47], [0.14, 0.27, -0.13, 0.53], [0.26, 0.28, -0.16, 0.52], [0.45, 0.31, -0.36, 0.30], [0.62, 0.35, -0.55, -0.06], [0.74, 0.36, -0.50, -0.12], [0.88, 0.34, -0.34, 0.26]];
  const PUSHD = [[0, 0.10, -0.84, -0.50], [0.14, 0.02, -0.98, 0.12], [0.26, 0.00, -0.99, 0.02], [0.45, 0.04, -0.80, -0.58], [0.62, 0.08, -0.52, -0.84], [0.74, 0.10, -0.36, -0.92], [0.88, 0.12, -0.66, -0.72]];

  NV.createBody = () => {
    const meshes = (NV.bodyMeshes = buildMeshes()), draws = [], pool = {}, ground = (x, z, d) => (NV.engine && NV.engine.heightAt ? NV.engine.heightAt(x, z) : d);
    const put = (mesh, key, X, Y, Z, p, sz, sx) => { const d = pool[key] || (pool[key] = { mesh, m: new Float32Array(16) }); setM(d.m, X, Y, Z, p, sz, sx); draws.push(d); return d; };
    const spring = (n) => ({ x: new Array(n).fill(0), v: new Array(n).fill(0), init: false });
    const go = (s, to, w, z, dt) => { if (!s.init) { s.x = to.slice(); s.v.fill(0); s.init = true; return s.x; } for (let i = 0; i < to.length; i++) { const k = max(1, Math.ceil(dt * w / 0.5)), h = dt / k; for (let j = 0; j < k; j++) { s.v[i] += (w * w * (to[i] - s.x[i]) - 2 * z * w * s.v[i]) * h; s.x[i] += s.v[i] * h; } } return s.x; };
    const S = { hand: [spring(3), spring(3)], pole: [spring(3), spring(3)], yaw: spring(1), pitch: spring(1), roll: spring(1), hip: spring(3), mode: spring(5) };
    let T = 0, last = null, vy = 0, jolt = 0, tp = 0;
    const reset = () => { for (const k in S) for (const s of [].concat(S[k])) s.init = false; last = null; };

    function update(skier, dt) {
      draws.length = 0; if (!skier || !skier.eye || !skier.feet) return draws;
      dt = clamp(dt || 0, 0, 0.1); T += dt;
      const e = skier.eye, p = skier.pose || {}, mode = skier.mode, ft = skier.feet, E = [e.x, e.y, e.z];
      if (last && hypot(E[0] - last[0], E[1] - last[1], E[2] - last[2]) > 4) reset();
      if (last && dt > 0) { const v = (E[1] - last[1]) / dt; jolt = lerp(jolt, clamp((v - vy) * 0.018, -0.07, 0.07), 1 - exp(-dt * 9)); vy = v; } last = E;
      // weights of the big poses, eased so that every change of mode blends
      const W = go(S.mode, [(mode === 'walk' || mode === 'tram') && !p.skisOn ? 1 : 0, sat(p.sit), mode === 'fall' ? max(0.6, sat(p.fall)) : sat(p.fall), sat(p.tuck), p.air ? min(1, 0.4 + (p.airTime || 0) * 3) : 0], 11, 1, dt).map(sat), [wWalk, wSit, wFall, wT0, wAir] = W, wTuck = 1 - Math.pow(1 - wT0, 1.6); // hard turns ease the tuck to about 0.7: the hands stay nearly together
      const onSnow = (1 - wWalk) * (1 - wSit), brake = max(sat(p.brake), sat(p.skid) * 0.5) * onSnow, wedge = sat(p.wedge) * onSnow, crouch = sat(p.crouch), edge = clamp(p.edge || 0, -1, 1) * onSnow * (1 - wAir * 0.7), speed = p.speed || 0;

      // body axes: arms follow the view a little late, the trunk belongs to the direction of travel
      const head = p.heading === undefined ? e.yaw : p.heading, look = wrap(e.yaw - head), follow = lerp(0.62, 0.28, wSit), aim = head + clamp(look, -1.1, 1.1) * lerp(lerp(follow, 0.35, wTuck), 1, wWalk);
      if (S.yaw.init) S.yaw.x[0] = aim + wrap(S.yaw.x[0] - aim);
      const ay = go(S.yaw, [aim], 17, 0.85, dt)[0], pt = clamp(e.pitch, -0.42, 0.35) * lerp(0.86, 0.22, wSit) * (e.pitch > 0 ? 1 - 0.65 * wTuck : 1), ap = go(S.pitch, [pt], 17, 0.85, dt)[0], ar = go(S.roll, [(e.roll || 0) * 1.0 + edge * 0.05], 13, 0.8, dt)[0];
      const A = frameYPR(ay, ap, ar), bodyYaw = lerp(head, ay, 0.35), B = frameYPR(bodyYaw, 0, (e.roll || 0) * 0.8 + edge * 0.10);
      // leaning over to look down moves the eyes in front of the collar
      const down = smooth(-0.35, -1.25, e.pitch), side = smooth(0.7, 1.5, abs(wrap(e.yaw - bodyYaw))), vf = [sin(e.yaw), 0, -cos(e.yaw)];
      let neck = at(B, E, 0, -0.215 + 0.02 * wTuck - 0.03 * side, (-0.105 - 0.115 * down - 0.02 * wTuck) * (1 - side)); neck = add(neck, vf, -0.27 * side); // the trunk stays out of a look over the shoulder

      // ---- feet, hips, legs
      const FF = ft.map((f) => frameYPR(f.yaw, f.pitch || 0, f.roll || 0)), sole = p.skisOn ? LEN.stand - 0.026 : 0, mid = [(ft[0].x + ft[1].x) / 2, (ft[0].y + ft[1].y) / 2, (ft[0].z + ft[1].z) / 2];
      const ank = ft.map((f, i) => at(FF[i], [f.x, f.y, f.z], 0, sole + LEN.ankle, -0.045)), reach = LEN.thigh + LEN.shin - 0.012;
      let hx = lerp(mid[0], E[0], 0.45), hz = lerp(mid[2], E[2], 0.45), hip = [hx, E[1] - 0.70 + 0.23 * wTuck, hz]; hip = add(hip, B.F, -0.21 - 0.08 * crouch - 0.10 * wTuck + 0.05 * wWalk); hip = add(hip, B.R, edge * 0.06);
      hip[1] = min(hip[1], max(ank[0][1], ank[1][1]) + 0.84); hip = mix3(hip, at(B, E, 0, -0.70, -0.13), wSit);
      const H = go(S.hip, sub(hip, E), 26, 1, dt); hip = add(E, H);
      for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, a = ank[i]; let h = at(B, hip, s * 0.088, 0, 0); const dd = sub(h, a), l = len(dd); if (l > reach && wSit < 0.5) h = add(a, dd, reach / l);
        const f = FF[i], hint = add(add(add(f.F.map((v) => v), B.R, s * lerp(0.22, 0.05, wedge) + edge * 0.35), [0, 1, 0], 0.25 + wSit * 1.2), f.U, 0.1), k = joint(h, a, LEN.thigh, LEN.shin, hint), dT = sub(k, h), lT = len(dT), zT = unit(dT), yT = ortho(zT, add(f.F, [0, 1, 0], 0.6)), xT = cross(yT, zT), dS = sub(a, k), lS = len(dS), zS = unit(dS), yS = ortho(zS, f.F), xS = cross(yS, zS);
        const sx = dot(xT, B.R) * s > 0 ? 1 : -1, sq = dot(xS, B.R) * s > 0 ? 1 : -1; put('thigh', 'thigh' + i, xT, yT, zT, h, lT / LEN.thigh, sx); put('shin', 'shin' + i, xS, yS, zS, k, lS / LEN.shin, sq);
        put('cuff', 'cuff' + i, xS, yS, zS.map((v) => -v), a, 1, sq); put('boot', 'boot' + i, f.R, f.U, f.F, at(f, [ft[i].x, ft[i].y, ft[i].z], 0, sole, 0.0), 1, s);
        if (p.skisOn) { put('ski', 'ski' + i, f.R, f.U, f.F, [ft[i].x, ft[i].y, ft[i].z], 1, s); put('binding', 'bind' + i, f.R, f.U, f.F, [ft[i].x, ft[i].y, ft[i].z], 1, s); } }
      { const y = sub(neck, hip), l = len(y), Y = unit(y), Z = ortho(Y, B.F), X = cross(Y, Z), d = put('torso', 'torso', X, Y, Z, hip); for (let k = 4; k < 7; k++) d.m[k] *= l; }
      put('head', 'head', A.R, A.U, A.F, at(A, E, 0, -0.01, -0.07)).shadowOnly = true;

      // ---- hands
      const walkPh = (p.walk || 0) * TAU, ph = p.pole || 0, sk = p.skate || 0, run = sat(p.run), wPole = go(S.push || (S.push = spring(1)), [ph > 0 || sk > 0 ? 1 - smooth(0.2, 0.6, wTuck) : 0], 14, 1, dt)[0]; if (ph > 0) tp = ph; else if (sk > 0) tp = (sk * 2) % 1;
      const kT0 = smooth(0, 0.8, wTuck * (1 - sat(wPole)) * (1 - wFall) * (1 - wSit) * (1 - wWalk)), carrying = wWalk > 0.02, grips = [], shs = [];
      for (let i = 0; i < 2; i++) {
        const s = i ? 1 : -1, inside = edge * s; // > 0 when this hand is on the inside of the turn
        let h = [0.325, -0.252, 0.445], d = [0.16, -0.80, -0.58 - 0.10 * smooth(5, 16, speed)];
        const br = 0.5 + 0.5 * sin(T * 1.7 + i); h[1] += 0.004 * br;
        h = add(h, inside > 0 ? [0.015, -0.050, -0.015] : [0.03, 0.028, 0.04], min(1, abs(edge) * 1.15)); if (inside > 0) d = add(d, [0.10, 0.10, 0.02], inside); else d = add(d, [0.1, 0.0, -0.12], -inside);
        if (wedge) h = mix3(h, [0.36, -0.28, 0.45], wedge * 0.8);
        if (brake) { h = mix3(h, [0.42, inside > 0 ? -0.25 : -0.17, inside > 0 ? 0.40 : 0.47], brake); d = mix3(d, [0.45, -0.72, -0.52], brake); }
        h = add(h, [0.0, -0.055, 0.035], crouch);
        const hU = h; if (wTuck) { const a = abs(edge), n = min(speed, 26) / 26, arc = sin(PI * wTuck), th = add(TUCK.h, inside > 0 ? [0.022, -0.034, -0.012] : [0.012, 0.006, 0.004], a); // a turn opens the hands a little and lets the inside one drop
          h = add(mix3(h, th, wTuck), [0, 0.012, 0.022], arc); h = add(h, [0.0016 * (0.5 + 0.5 * sin(T * 23 + 1)), 0.0022 * sin(T * 37 + i * 0.6) + 0.0016 * sin(T * 53 + i * 2.1), 0.0025 * sin(T * 19)], wTuck * n); h[1] -= clamp(p.bump || 0, -0.12, 0.12) * 0.10 * wTuck; }
        const dU = sub(hU, h); // where the hand would be without the tuck: the start pose is aimed from there
        if (wPole > 0.01) { h = mix3(h, cyc(PUSH, tp), sat(wPole)); d = mix3(d, cyc(PUSHD, tp), sat(wPole)); }
        if (wAir) { h = mix3(h, [0.43, -0.13 + 0.02 * sin(T * 5 + i * 2), 0.44], wAir * (1 - wTuck * 0.75)); d = mix3(d, [0.42, -0.66, -0.62], wAir); }
        if (wWalk > 0.001) { const sw = sin(walkPh + (i ? PI : 0)); let hw, dw; if (i) { hw = [0.225, -0.275 + 0.012 * cos(walkPh * 2), 0.40]; if (mode === 'tram') hw = [0.50, -0.50, 0.14]; dw = [0, -0.9, -0.4]; } else { hw = [0.29 - 0.03 * sw, -0.475 + 0.075 * max(0, sw) + run * 0.12, 0.17 + (0.17 + 0.08 * run) * sw]; dw = [0.10, -0.86, -0.48 + 0.18 * sw]; } h = mix3(h, hw, wWalk); d = mix3(d, dw, wWalk); }
        if (wSit > 0.001) { const b = sat(p.bar), hb = [0.17, lerp(-0.50, -0.415, smooth(0.35, 1, b)), lerp(0.31, 0.395, smooth(0.35, 1, b))]; const up = smooth(0.02, 0.35, b) * smooth(1, 0.65, b); hb[1] += 0.40 * up; hb[2] += 0.06 * up; hb[0] += 0.10 * up; h = mix3(h, hb, wSit); d = mix3(d, [1, -0.05, 0], wSit); }
        if (wFall > 0.001) { const q = T * 7 + i * 2.6; h = mix3(h, [0.44 + 0.08 * sin(q * 0.7), -0.08 + 0.20 * sin(q), 0.38 + 0.12 * cos(q * 1.1)], wFall); d = mix3(d, [0.6 + 0.3 * sin(q * 0.8), -0.5 + 0.5 * cos(q), -0.5], wFall); }
        h = [h[0], h[1] - jolt * (1 - wSit) * (1 - 0.45 * wTuck) + 0.0016 * min(speed, 20) * 0.12 * sin(T * 31 + i * 1.7), h[2]];
        const hs = go(S.hand[i], h, 15 - wFall * 4, 0.72, dt), ds = go(S.pole[i], d, 13, 0.62, dt), kb = smooth(0, 1, wSit), frame = { R: unit(mix3(A.R, B.R, kb)), U: unit(mix3(A.U, B.U, kb)), F: unit(mix3(A.F, B.F, kb)) };
        const g = at(frame, E, hs[0] * s, hs[1], hs[2]); let pd = unit(dirOf(frame, [ds[0] * s, ds[1], ds[2]]));
        const sh = at(B, neck, s * 0.172, -0.075, -0.004); shs.push(sh); grips.push({ g, pd, sh, s, kT: kT0, gU: wTuck ? add(g, dirOf(frame, [dU[0] * s, dU[1], dU[2]])) : g });
      }
      const wTram = go(S.tram || (S.tram = spring(1)), [mode === 'tram' ? 1 : 0], 7, 1, dt)[0]; // in the tram the skis stand upright beside you
      const lap = smooth(0.25, 0.95, wSit), sitPoles = lap > 0.5, walkPoles = wWalk > 0.5 && !sitPoles;
      grips.forEach((q, i) => {
        let { g, pd, sh, s, kT } = q;
        const clear = (pd, raw) => { // keep the pole tip out of the snow
          const tip = add(g, pd, LEN.pole), gy = ground(tip[0], tip[2], mid[1]) + 0.012, plant = wPole > 0.5 && tp > 0.12 && tp < 0.6; if (tip[1] < gy && !p.air) { const need = clamp((g[1] - gy) / LEN.pole, -0.2, 1), hv = unit([pd[0], 0, pd[2]]), c = sqrt(max(0, 1 - need * need)); if (!(plant && tip[1] > gy - 0.04)) pd = [hv[0] * c, -need, hv[2] * c]; } return pd; };
        if (!sitPoles && !walkPoles || (walkPoles && !i)) pd = clear(pd);
        // fist: thumb side opposite the shaft; hand, wrist and forearm solved together
        let thumb = pd.map((v) => -v), aimF = unit(sub(q.gU, add(sh, B.U, -0.20))), barGrip = wSit; if (barGrip > 0.5) thumb = unit(add(B.R.map((v) => -v * s), B.U, 0.12)); else if (walkPoles && i) thumb = unit(add(A.U.map((v) => v * 0.55), A.R, -0.75));
        let zf = ortho(thumb, add(aimF, A.U, barGrip > 0.5 ? -0.35 : 0.05)), xf = cross(thumb, zf); const outw = barGrip > 0.5 ? B.U : add(A.R.map((v) => v * s), A.U, 0.3); if (dot(xf, outw) < 0) xf = xf.map((v) => -v);
        // tuck: the hand carries straight on from the forearm and the shaft lies slantwise in the fist. Turned in from the pose above along the shortest way
        let eT = null, c0 = g;
        if (kT > 0.0005) {
          const hT = add(add(B.R.map((v) => v * s * TUCK.hint[0]), B.U, TUCK.hint[1]), B.F, TUCK.hint[2]); eT = joint(sh, g, LEN.upper, LEN.fore + LEN.fist, hT); const zT = unit(sub(g, eT)), yT = ortho(zT, add(B.U.map((v) => v * cos(TUCK.roll)), B.R, -s * sin(TUCK.roll)));
          const [x, y, z, w] = slerp(quat(thumb, zf), quat(yT, zT), kT); thumb = [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)]; zf = [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]; xf = cross(thumb, zf).map((v) => v * -s);
          const past = at(B, sh, s * TUCK.pass[0], TUCK.pass[1], TUCK.pass[2]), lift = ortho(unit(sub(past, g)), B.U), c1 = add(add(g, lift, TUCK.off), B.R, -s * TUCK.med), pT = unit(sub(past, c1)); pd = clear(unit(add(mix3(pd, pT, kT), B.R, s * TUCK.swing * sin(PI * kT * sqrt(kT))))); c0 = add(add(add(g, lift, TUCK.off * kT), B.R, s * (0.014 * sin(PI * kT) - TUCK.med * kT)), pd, TUCK.slide * kT);
        }
        const wrist = add(g, zf, -LEN.fist), hint = add(add(B.R.map((v) => v * s * (0.55 + 0.5 * wTuck * -0.4 + brake * 0.3 + wAir * 0.3)), B.U, -1), B.F, -0.25), el = joint(sh, wrist, LEN.upper, LEN.fore, eT ? mix3(unit(hint), unit(sub(eT, sh)), kT) : hint);
        const zu = unit(sub(el, sh)), yu = ortho(zu, add(B.U, B.R, s * 0.4)), xu = cross(yu, zu), zl = unit(sub(wrist, el)), yl = ortho(zl, add(thumb, xf, 0.2)), xl = cross(yl, zl);
        put('upper', 'upper' + i, xu, yu, zu, sh, len(sub(el, sh)) / LEN.upper, dot(xu, B.R) * s > 0 ? 1 : -1); put('fore', 'fore' + i, xl, yl, zl, el, len(sub(wrist, el)) / LEN.fore, dot(xl, xf) > 0 ? 1 : -1); put('glove', 'glove' + i, xf, thumb, zf, g);
        if (!walkPoles) { // in the hand, or (sitting) both across the thighs with the grips to the right
          let c = c0, d = pd, x = xf, y = zf; if (eT) { y = ortho(d, mix3(zf, thumb.map((v) => -v), kT)); x = cross(y, d).map((v) => v * -s); } if (lap > 0.001) { c = mix3(g, at(B, hip, 0.30 - i * 0.05, 0.165 + i * 0.004, 0.27 + i * 0.040), lap); d = unit(mix3(pd, unit(dirOf(B, [-1, 0.015 - 0.03 * i, 0.03 + 0.06 * i])), lap)); y = ortho(d, mix3(zf, B.U, lap)); x = cross(y, d); if (dot(x, lap < 0.5 ? xf : B.F) < 0) x = x.map((v) => -v); }
          put('pole', 'pole' + i, x, y, d, c); if (eT) put('strap', 'strap' + i, xf, zf, thumb.map((v) => -v), g); else put('strap', 'strap' + i, x, y, d, c); }
        if (walkPoles && !i) { const y = zf; put('pole', 'pole0', xf, y, pd, g); put('strap', 'strap0', xf, y, pd, g); const p2 = unit(add(pd, xf, 0.05)); for (const m of ['pole', 'strap']) put(m, m + 1, xf.map((v) => -v), y, p2, add(add(g, xf, 0.012), pd, -0.03)); }
      });
      if (carrying && !p.skisOn) { // pair of skis on the right shoulder, bases together, tips ahead
        const hand = grips[1].g; let z = unit(add(at(A, [0, 0, 0], -0.03, -0.30, 1), [0, 0, 0])), x = ortho(z, A.R), c = add(add(hand, z, -0.60), x, 0.004);
        if (wTram > 0.001) { const w = sat(wTram), z2 = unit(mix3(z, unit(at(B, [0, 0, 0], 0.05, 1, 0.10)), w)); x = ortho(z2, B.R); c = add(add(hand, z2, lerp(-0.60, -0.28, w)), x, 0.004 + 0.03 * w); z = z2; }
        for (let i = 0; i < 2; i++) { const n = x.map((v) => v * (i ? 1 : -1)), side = cross(n, z); for (const m of ['ski', 'binding']) put(m, 'c' + m + i, side, n, z, add(c, n, 0.001)); } }
      return draws;
    }
    return { meshes, update };
  };
})();
