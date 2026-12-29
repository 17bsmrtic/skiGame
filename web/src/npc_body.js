// One skinned skier for the whole crowd, built from code: shapes only, no posing (npc_pose.js) and no drawing (renderer.js).
//
// REST POSE  standing, facing -z, +x is the skier's right, metres, 1.75 m tall in bare head, snow at y = 0, ski centres at x = +-0.11, z = 0.
//   Every limb hangs STRAIGHT DOWN (-y) and every bone's own axes equal the world axes at rest: x right, y up, z back.
//   So with a bone frame [X right, Y towards the parent joint, Z back] a pose matrix is  M = [X*sx  Y*sy  Z*sz | P] * translate(-rest),
//   P = where the joint is. Knees and hips bend about x (knee: shin swings back, hip: thigh swings to -z), elbows bend the forearm to -z.
//   Hands are fists, thumb at -z, back of the hand outwards. The pole leaves the fist towards +z, square to the forearm:
//   a forearm held level and forward with no wrist bend has its pole hanging plumb. pole rest = the grip, tip at grip + (0,0,1.14).
//   ski rest = the middle of the running surface, tips at -z. board: long axis x, nose at -x (left foot leads), its boots stand across it at x = +-0.24.
// SKIN  skin[4k..] = bone0, bone1, weight0 (bone1 gets 1 - weight0), slot + shade.  slot = floor(w); fract(w) in 0..0.48 is baked darkening:
//   brightness = 1 - fract(w) (under the arms, between the legs, folds). Ignoring it is harmless. A triangle never mixes slots.
// OPTIONAL PARTS  zero-scale the bone to hide: skiL skiR poleL poleR helmet hat hair pack board. Show helmet OR hat. Children of a hidden bone are not hidden for you.
//   Bib (race / ski-school vest), beard and raised neck gaiter are COLOURS, not bones: see paint().
// SLOTS  a pattern is made by giving neighbouring slots equal or different colours: paint(p, out) does it for look.pattern 0..5.
// KIDS   shape(p, out) gives 3 absolute scales per bone (body size included). joints: P(child) = P(parent) + parentFrame * ((rest child - rest parent) * scale parent).
//   The feet then stand at y = 0 and the top of the head at p.h. NV.npcBody.kid lists the same proportions as plain numbers.
(() => {
  const NV = (window.NV = window.NV || {});
  const TAU = Math.PI * 2, { sin, cos, abs, min, max, sqrt, PI } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t, smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  const Z = 0.04; // the legs stand over the heel half of the boot
  const D = { ankle: 0.15, knee: 0.53, hip: 0.945, waist: 1.10, neck: 1.52, sh: 1.415, elbow: 1.15, wrist: 0.90, grip: 0.82, ax: 0.18, fx: 0.11, hx: 0.10, pole: 1.14 };
  const BONES = [
    ['pelvis', -1, 0, D.hip, Z], ['chest', 0, 0, D.waist, Z], ['head', 1, 0, D.neck, Z],
    ['armL', 1, -D.ax, D.sh, Z], ['foreL', 3, -D.ax, D.elbow, Z], ['handL', 4, -D.ax, D.wrist, Z],
    ['armR', 1, D.ax, D.sh, Z], ['foreR', 6, D.ax, D.elbow, Z], ['handR', 7, D.ax, D.wrist, Z],
    ['thighL', 0, -D.hx, D.hip, Z], ['shinL', 9, -D.hx, D.knee, Z], ['footL', 10, -D.fx, D.ankle, Z],
    ['thighR', 0, D.hx, D.hip, Z], ['shinR', 12, D.hx, D.knee, Z], ['footR', 13, D.fx, D.ankle, Z],
    ['skiL', 11, -D.fx, 0, 0], ['skiR', 14, D.fx, 0, 0], ['poleL', 5, -D.ax, D.grip, Z], ['poleR', 8, D.ax, D.grip, Z],
    ['helmet', 2, 0, 1.66, Z], ['hat', 2, 0, 1.66, Z], ['hair', 2, 0, 1.60, Z + 0.09], ['pack', 1, 0, 1.28, Z + 0.12], ['board', 0, 0, 0, 0],
  ].map(([name, parent, x, y, z]) => ({ name, parent, rest: [x, y, z] }));
  const B = {}; BONES.forEach((b, i) => (B[b.name] = i));
  const SLOTS = ['jacket', 'yoke', 'sleeve', 'stripe', 'trim', 'bib', 'bibBand', 'bibTop', 'pants', 'pantsSide', 'glove', 'gloveTrim', 'boot', 'buckle', 'skin', 'blush', 'chin', 'mouth', 'gaiter', 'hair',
    'helmet', 'helmetTrim', 'strap', 'lens', 'hat', 'hatTrim', 'pack', 'ski', 'skiTrim', 'dark', 'metal', 'board'];
  const S = {}; SLOTS.forEach((n, i) => (S[n] = i));

  // ================================================================= mesh building
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => { const l = sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const pw = (v, e) => Math.sign(v) * Math.pow(abs(v), e);

  class Mesh {
    constructor() { this.P = []; this.N = []; this.K = []; this.I = []; }
    // points, triangles [a,b,c,slot], skin(p) -> bone | [b0,b1,w0], shade(p) -> 0..1, normals split where faces meet at more than `crease` degrees
    part(pts, tris, skin, shade, crease = 70) {
      const lim = cos((crease * PI) / 180), m = tris.length, np = pts.length, F = new Float64Array(m * 6), first = new Int32Array(np).fill(-1), next = new Int32Array(m * 3), sf = typeof skin === 'function' ? skin : null, { P, N, K, I } = this, vHead = new Int32Array(np).fill(-1), vNext = [], base = P.length / 3;
      for (let f = 0; f < m; f++) { const t = tris[f], a = pts[t[0]], b = pts[t[1]], c = pts[t[2]], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2], x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx, l = sqrt(x * x + y * y + z * z);
        if (l < 1e-9) { t[3] = -1; continue; } const q = f * 6; F[q] = x; F[q + 1] = y; F[q + 2] = z; F[q + 3] = x / l; F[q + 4] = y / l; F[q + 5] = z / l; for (let k = 0; k < 3; k++) { const e = f * 3 + k; next[e] = first[t[k]]; first[t[k]] = e; } }
      for (let f = 0; f < m; f++) { const t = tris[f], slot = t[3]; if (slot < 0) continue; const q = f * 6, ux = F[q + 3], uy = F[q + 4], uz = F[q + 5];
        for (let k = 0; k < 3; k++) { const i = t[k]; let x = 0, y = 0, z = 0; for (let e = first[i]; e >= 0; e = next[e]) { const g = ((e / 3) | 0) * 6; if (F[g + 3] * ux + F[g + 4] * uy + F[g + 5] * uz > lim) { x += F[g]; y += F[g + 1]; z += F[g + 2]; } }
          const l = sqrt(x * x + y * y + z * z) || 1; x /= l; y /= l; z /= l; let o = vHead[i];
          while (o >= 0 && !((K[o * 4 + 3] | 0) === slot && N[o * 3] * x + N[o * 3 + 1] * y + N[o * 3 + 2] * z > 0.9995)) o = vNext[o - base];
          if (o < 0) { o = P.length / 3; vNext.push(vHead[i]); vHead[i] = o; const p = pts[i], w = sf ? sf(p) : skin, d = slot + (shade ? clamp(shade(p), 0, 1) * 0.48 : 0); P.push(p[0], p[1], p[2]); N.push(x, y, z); if (typeof w === 'number') K.push(w, w, 1, d); else K.push(w[0], w[1], w[2], d); }
          I.push(o); } }
    }
    // closed rings joined into a skin; slot(i, j, mid) per band and column; caps: 1 first, 2 last, 3 both
    loft(rings, slot, skin, { caps = 3, shade, crease } = {}) {
      const n = rings[0].length, pts = [], T = [], sl = typeof slot === 'function' ? slot : () => slot, mid = rings.map((r) => { let x = 0, y = 0, z = 0; for (const p of r) { x += p[0]; y += p[1]; z += p[2]; } return [x / n, y / n, z / n]; }), six = (a, b, c, o) => { const px = a[0] - o[0], py = a[1] - o[1], pz = a[2] - o[2], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2]; return (uy * wz - uz * wy) * px + (uz * wx - ux * wz) * py + (ux * wy - uy * wx) * pz; };
      for (const r of rings) for (const p of r) pts.push(p); let vol = 0;
      for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) { const k = (j + 1) % n, a = i * n + j, b = i * n + k, c = a + n, d = b + n, A = pts[a], B = pts[b], C = pts[c], E = pts[d], s = sl(i, j, [(A[0] + B[0] + C[0] + E[0]) / 4, (A[1] + B[1] + C[1] + E[1]) / 4, (A[2] + B[2] + C[2] + E[2]) / 4]); T.push([a, b, d, s], [a, d, c, s]);
        vol += six(A, B, E, mid[i]) + six(A, E, C, mid[i]); }
      for (const e of [0, rings.length - 1]) { if (!(caps & (e ? 2 : 1))) continue; const o = e * n, s = sl(e ? e - 1 : 0, 0, mid[e]); for (let j = 1; j < n - 1; j++) T.push(e ? [o, o + j, o + j + 1, s] : [o, o + j + 1, o + j, s]); }
      if (vol < 0) for (const t of T) { const q = t[1]; t[1] = t[2]; t[2] = q; }
      this.part(pts, T, skin, shade, crease); return this;
    }
    // open sheet rows x cols, faces looking away from `from`
    sheet(rows, slot, skin, from, opt = {}) {
      const n = rows[0].length, pts = [].concat(...rows), T = [], sl = typeof slot === 'function' ? slot : () => slot; let v = 0;
      for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j, s = sl(i, j); for (const t of [[a, a + 1, a + n + 1, s], [a, a + n + 1, a + n, s]]) { T.push(t); v += dot(cross(sub(pts[t[1]], pts[t[0]]), sub(pts[t[2]], pts[t[0]])), sub(pts[t[0]], from)); } }
      if (v < 0) for (const t of T) { const q = t[1]; t[1] = t[2]; t[2] = q; }
      this.part(pts, T, skin, opt.shade, opt.crease); return this;
    }
    // tube along a path; rad(t) -> r | [r across, r along up]
    sweep(path, rad, n, slot, skin, opt = {}) {
      const m = path.length, up = opt.up || [0, 1, 0], R = path.map((p, i) => { const d = unit(sub(path[min(m - 1, i + 1)], path[max(0, i - 1)])); let a = cross(up, d); if (dot(a, a) < 0.0025) a = cross([1, 0, 0], d); a = unit(a); const b = cross(d, a), r = typeof rad === 'function' ? rad(i / (m - 1)) : rad, ra = r.length ? r[0] : r, rb = r.length ? r[1] : r, o = []; for (let j = 0; j < n; j++) { const q = ((j + (opt.turn || 0)) / n) * TAU; o.push(add(add(p, a, cos(q) * ra), b, sin(q) * rb)); } return o; });
      return this.loft(R, slot, skin, opt);
    }
    // box with slightly drawn-in ends: centre, half sizes, taper of the far (-z) and top faces
    box(c, hx, hy, hz, slot, skin, { tz = 1, ty = 1, rot = 0, crease = 40, shade } = {}) {
      const cr = cos(rot), sr = sin(rot), q = (x, y, z) => { const k = y > 0 ? ty : 1, e = z < 0 ? tz : 1, a = x * hx * k * e, b = y * hy, d = z * hz * k; return [c[0] + a, c[1] + b * cr - d * sr, c[2] + b * sr + d * cr]; };
      return this.loft([-1, 1].map((z) => [q(-1, -1, z), q(1, -1, z), q(1, 1, z), q(-1, 1, z)]), slot, skin, { crease, shade });
    }
    done() { return { pos: new Float32Array(this.P), nrm: new Float32Array(this.N), skin: new Float32Array(this.K), idx: new Uint16Array(this.I) }; }
  }
  // flat ring round a vertical axis; separate front and back depth; j = 0 at +x, then the back (+z)
  const ring = (n, cx, y, cz, rx, rf, rb, e = 1, fn) => { const o = []; for (let j = 0; j < n; j++) { const a = (j / n) * TAU, c = cos(a), s = sin(a), k = fn ? fn(a) : 1; o.push([cx + pw(c, e) * rx * k, y, cz + pw(s, e) * (s > 0 ? rb : rf) * k]); } return o; };
  const fold = (y, a, s) => sin(y * 74 + s + 1.7 * sin(a + s * 1.3) + 0.8 * sin(2 * a - s)) * 0.6 + sin(y * 41 + 2 * a + s * 3) * 0.4;

  function build(L) { // L = level of detail 0, 1, 2
    const g = new Mesh(), at = (a, b, c) => (L === 0 ? a : L === 1 ? b : c), pick = (rows) => rows.filter((r) => r[0] >= L).map((r) => r.slice(1)), swell = at(1.01, 1.03, 1.12); // coarse polygons cut corners: widen them so silhouettes agree
    const blend = (hi, lo, joint, half) => (p) => { const w = smooth(joint - half, joint + half, p[1]); return [hi, lo, w]; };

    // ---------------- jacket: hem, waist, chest, shoulders, collar
    {
      const n = at(14, 8, 5), rows = pick([[1, 0.85, 0.165, 0.112, 0.120], [2, 0.805, 0.198, 0.146, 0.154], [0, 0.835, 0.200, 0.148, 0.157], [1, 0.93, 0.190, 0.138, 0.148], [2, 1.03, 0.166, 0.124, 0.122], [0, 1.10, 0.169, 0.128, 0.118], [2, 1.175, 0.177, 0.133, 0.120], [0, 1.21, 0.180, 0.134, 0.123], [1, 1.275, 0.187, 0.134, 0.128], [1, 1.36, 0.194, 0.126, 0.130], [2, 1.425, 0.196, 0.104, 0.120], [1, 1.468, 0.164, 0.083, 0.103], [2, 1.500, 0.096, 0.076, 0.086], [0, 1.53, 0.088, 0.082, 0.082], [1, 1.553, 0.086, 0.084, 0.080], [0, 1.548, 0.070, 0.066, 0.066]]);
      const R = rows.map(([y, rx, rf, rb]) => ring(n, 0, y, Z, rx * swell * (y < 0.9 ? at(1, 1.05, 1.06) : 1), rf * swell * (y < 0.9 ? at(1.02, 1.16, 1.06) : 1), rb * swell, 0.86, L ? null : (a) => 1 + (y > 0.8 && y < 1.4 ? 0.013 : 0) * fold(y, a, 3.1))), ys = rows.map((r) => r[0]);
      g.loft(R, (i, j, m) => { const y = m[1], a = abs(m[0]), vest = a < 0.13 && y > 0.93; if (i === 0 && L < 2) return S.dark; if (y > 1.545 && i === R.length - 2 && L === 0) return S.dark; if (y > 1.49) return S.trim; if (y < 0.825) return S.trim;
        if (y > (L < 2 ? 1.275 : 1.175)) return y > 1.44 ? S.yoke : vest ? S.bibTop : S.yoke; if (y > 1.175 && L < 2) return vest ? S.bibBand : S.stripe; return vest ? S.bib : S.jacket; },
      (p) => { if (p[1] < 0.99 && p[1] > 0.7) { const f = smooth(0.985, 0.80, p[1]) * max(smooth(0.09, -0.06, p[2] - Z), 0.8 * smooth(0.07, 0.15, abs(p[0])) * smooth(0.14, 0.05, p[2] - Z)) * 0.74; return [p[0] < 0 ? B.thighL : B.thighR, B.pelvis, f]; } return p[1] < 1.3 ? [B.chest, B.pelvis, smooth(0.98, 1.21, p[1])] : B.chest; },
      { caps: L ? 2 : 0, crease: 80, shade: (p) => { const side = smooth(0.12, 0.18, abs(p[0])); return 0.45 * side * smooth(0.9, 1.05, p[1]) * smooth(1.42, 1.30, p[1]) + 0.25 * smooth(0.88, 0.80, p[1]) + (L ? 0 : 0.10 * (0.5 + 0.5 * fold(p[1], p[0] * 9, 3.1)) * smooth(1.35, 1.2, p[1])); } });
      if (L === 0) { // zip and slanted hand pockets
        const zs = [0.81, 0.93, 1.03, 1.175, 1.275, 1.36, 1.425, 1.468, 1.497, 1.552], fz = (y) => { let i = 0; while (i < rows.length - 2 && (ys[i + 1] < y || ys[i] < 0.80 || i < 1)) i++; const k = clamp((y - ys[i]) / (ys[i + 1] - ys[i] || 1), 0, 1); return Z - lerp(rows[i][2], rows[i + 1][2], k) * swell - 0.0045; };
        g.sheet(zs.map((y) => [[-0.0085, y, fz(y) + 0.002], [0.0085, y, fz(y) + 0.002]]), S.trim, (p) => (p[1] < 0.99 ? [p[0] < 0 ? B.thighL : B.thighR, B.pelvis, smooth(0.985, 0.80, p[1]) * 0.72] : p[1] < 1.3 ? [B.chest, B.pelvis, smooth(0.98, 1.21, p[1])] : B.chest), [0, 1.2, Z]);
        for (const s of [-1, 1]) g.box([s * 0.108, 1.03, Z - 0.112], 0.007, 0.05, 0.008, S.trim, (p) => [B.chest, B.pelvis, smooth(0.98, 1.21, p[1])]);
      }
    }
    // ---------------- hood lying on the shoulders
    if (L < 2) { const m = at(6, 4), P = []; for (let i = 0; i < m; i++) { const a = lerp(-0.32, PI + 0.32, i / (m - 1)); P.push([cos(a) * 0.092, 1.488 + 0.028 * sin(a), Z + 0.012 + sin(a) * 0.092]); } g.sweep(P, (t) => { const k = sin(clamp(t, 0.06, 0.94) * PI); return [0.018 + 0.030 * k, 0.018 + 0.036 * k]; }, at(6, 3), S.yoke, B.chest, { crease: 90, shade: (p) => 0.35 * smooth(1.50, 1.45, p[1]) }); }

    // ---------------- seat of the trousers
    { const n = at(10, 6, 4); g.loft(pick([[1, 0.99, 0.15, 0.10, 0.105], [2, 0.93, 0.165, 0.110, 0.130], [1, 0.86, 0.155, 0.100, 0.125], [2, 0.80, 0.075, 0.060, 0.075]]).map(([y, rx, rf, rb]) => ring(n, 0, y, Z, rx, rf, rb, 0.9)), S.pants, B.pelvis, { caps: 2, crease: 90, shade: (p) => 0.5 * smooth(0.9, 0.8, p[1]) }); }

    for (const s of [-1, 1]) {
      const l = s < 0, th = l ? B.thighL : B.thighR, shn = l ? B.shinL : B.shinR, ft = l ? B.footL : B.footR, ar = l ? B.armL : B.armR, fo = l ? B.foreL : B.foreR, ha = l ? B.handL : B.handR, sk = l ? B.skiL : B.skiR, po = l ? B.poleL : B.poleR;
      const lx = (y) => s * lerp(D.fx, D.hx, clamp((y - D.ankle) / (D.knee - D.ankle), 0, 1)), ax = s * D.ax;
      // ---------------- trouser leg: roomy thigh, knee volume, flared hem over the boot
      {
        const n = at(9, 6, 4), rows = pick([[1, 1.005, 0.050, 0.055, 0.055, 0], [2, 0.965, 0.070, 0.086, 0.088, 0], [0, 0.90, 0.082, 0.100, 0.102, 0], [1, 0.80, 0.087, 0.102, 0.100, 0], [0, 0.69, 0.083, 0.092, 0.086, 0], [1, 0.605, 0.078, 0.090, 0.078, 0], [2, 0.53, 0.077, 0.090, 0.074, 0], [1, 0.455, 0.075, 0.084, 0.080, 0], [0, 0.37, 0.077, 0.082, 0.092, 0], [1, 0.285, 0.084, 0.092, 0.100, 0], [2, 0.225, 0.088, 0.101, 0.104, 0], [1, 0.232, 0.070, 0.080, 0.084, 0]]);
        const wk = at(0.075, 0.075, 0.05);
        g.loft(rows.map(([y, rx, rf, rb]) => { const o = []; for (let j = 0; j < n; j++) { const a = ((j - 0.5) / n) * TAU, c = cos(a), q = sin(a), k = L ? swell : swell * (1 + 0.024 * fold(y, a, 5.3 + s)); o.push([lx(y) + s * c * rx * k, y, Z + q * (q > 0 ? rb : rf) * k]); } return o; }), (i, j, m) => (L < 2 && i === rows.length - 2 ? S.dark : L < 2 && j === 0 ? S.pantsSide : S.pants), blend(th, shn, D.knee, wk),
          { caps: 1, crease: 85, shade: (p) => 0.55 * smooth(0.02, -0.07, (p[0] - lx(p[1])) * s) * smooth(0.25, 0.85, p[1]) + 0.28 * smooth(0.05, 0.10, p[2] - Z) * smooth(0.12, 0.02, abs(p[1] - 0.52)) + (L ? 0 : 0.10 * (0.5 + 0.5 * fold(p[1], p[0] * 12, 5.3 + s))) });
        // a round knee inside the cloth keeps its volume when the skin folds past 100 degrees
        if (L < 2) { const k = at(7, 5); g.loft(at([-0.9, -0.4, 0.4, 0.9], [-0.7, 0.7]).map((q) => { const c = sqrt(1 - q * q); return ring(k, lx(D.knee), D.knee + q * 0.080, Z - 0.004, 0.073 * c, 0.084 * c, 0.066 * c); }), S.pants, [th, shn, 1], { crease: 90 }); }
      }
      // ---------------- boot: cuff on the shin, shell on the foot
      {
        const n = at(7, 5, 4), x = s * D.fx; if (L < 2) g.loft(pick([[1, 0.115, 0.046, 0.056, 0.056], [0, 0.17, 0.052, 0.066, 0.058], [1, 0.275, 0.057, 0.068, 0.060]]).map(([y, rx, rf, rb]) => ring(n, x, y, Z, rx, rf, rb, 0.85)), S.boot, shn, { caps: 0, crease: 75, shade: (p) => 0.5 * smooth(0.18, 0.25, p[1]) });
        const rows = pick([[1, 0.160, 0.036, 0.045, 0.10], [2, 0.148, 0.046, 0.045, at(0.155, 0.155, 0.24)], [1, 0.085, 0.051, 0.045, at(0.215, 0.215, 0.24)], [0, 0.030, 0.051, 0.045, 0.205], [2, -0.020, 0.050, 0.045, at(0.172, 0.172, 0.20)], [0, -0.075, 0.052, 0.045, 0.136], [1, -0.125, 0.051, 0.045, 0.116], [2, -0.168, 0.036, 0.048, 0.088]]);
        g.loft(rows.map(([z, w, y0, y1]) => { const o = [], m = at(7, 4, 4); for (let j = 0; j < m; j++) { const a = ((j + 0.5) / m) * TAU, e = L === 2 ? 0.2 : 0.62; o.push([x + pw(cos(a), e) * w * at(1.04, 1.06, 1), (y0 + y1) / 2 + pw(sin(a), e) * ((y1 - y0) / 2) * at(1.04, 1.06, 1), z]); } return o; }), S.boot, ft, { crease: 50, shade: (p) => 0.5 * smooth(0.10, 0.05, p[1]) });
        if (L === 0) { // buckle straps over the instep and one round the cuff
          for (const [z, y, w] of [[-0.030, 0.178, 0.050], [-0.088, 0.137, 0.051]]) g.sheet([-0.012, 0.012].map((d) => [[-1, -0.036], [-0.62, 0.001], [0.62, 0.001], [1, -0.036]].map(([u, h]) => [x + u * w * 1.05, y + h + d * 0.62, z + d])), (i, j) => (j === 1 ? S.buckle : S.metal), ft, [x, 0.06, z + 0.03]);
          g.sheet([0.190, 0.214].map((y) => [-1.25, -0.5, 0.5, 1.25].map((a) => [x + sin(a) * 0.058, y, Z - cos(a) * 0.073])), (i, j) => (j === 1 ? S.buckle : S.metal), shn, [x, 0.2, Z]);
        } else if (L === 1) g.sheet([[[x - 0.045, 0.165, -0.045], [x + 0.045, 0.165, -0.045]], [[x - 0.045, 0.185, -0.018], [x + 0.045, 0.185, -0.018]]], S.buckle, ft, [x, 0.06, 0.03]);
      }
      // ---------------- ski: sidecut, turned-up tip, binding
      {
        const x = s * D.fx, rows = pick([[2, -0.875, 0.012, 0.118, 0.006], [0, -0.850, 0.036, 0.098, 0.007], [1, -0.790, 0.053, 0.060, 0.008], [0, -0.690, 0.058, 0.020, 0.010], [2, -0.560, 0.054, 0.002, 0.013], [1, -0.25, 0.041, 0, 0.019], [0, 0.05, 0.038, 0, 0.021], [1, 0.30, 0.041, 0, 0.018], [0, 0.62, 0.050, 0, 0.012], [2, 0.76, 0.050, 0.008, 0.008], [0, 0.79, 0.034, 0.014, 0.007]]), k = at(1, 1, 1.12);
        g.loft(rows.map(([z, w, y, t]) => { const h = max(t, at(0, 0.010, 0.020)); return [[x - w * k, y, z], [x + w * k, y, z], [x + w * k * 0.93, y + h, z], [x - w * k * 0.93, y + h, z]]; }), (i, j, m) => (j !== 2 ? S.dark : abs(m[2]) > at(0.60, 0.55, 0.60) || (L < 2 && m[2] > 0.17 && m[2] < 0.5) ? S.skiTrim : S.ski), sk, { crease: 35 });
        if (L < 2) { g.box([x, 0.036, -0.185], 0.031, at(0.022, 0.024), 0.030, S.buckle, sk, { tz: 0.8, ty: 0.8 }); g.box([x, 0.046, 0.190], 0.029, at(0.030, 0.032), 0.034, S.buckle, sk, { ty: 0.75 }); if (L === 0) g.box([x, 0.030, 0.0], 0.033, 0.013, 0.19, S.dark, sk); }
      }
      // ---------------- sleeve
      {
        const n = at(8, 5, 3), rows = pick([[2, 1.468, 0.034, 0.040], [0, 1.448, 0.055, 0.060], [1, 1.405, 0.066, 0.072], [0, 1.325, 0.064, 0.070], [1, 1.265, 0.060, 0.066], [1, 1.205, 0.059, 0.063], [2, 1.15, 0.059, 0.062], [1, 1.095, 0.057, 0.060], [0, 1.02, 0.055, 0.058], [1, 0.955, 0.051, 0.053], [2, 0.925, 0.044, 0.046]]), inn = (y) => ax - s * 0.016 * smooth(1.38, 1.47, y), arm = blend(ar, fo, D.elbow, at(0.06, 0.06, 0.04));
        g.loft(rows.map(([y, rx, rz]) => ring(n, inn(y), y, Z, rx * swell, rz * swell, rz * swell, 1, L ? null : (a) => 1 + 0.028 * fold(y, a, 1.3 + s) * smooth(1.45, 1.35, y))), (i, j, m) => (m[1] > (L < 2 ? 1.265 : 1.15) ? S.yoke : m[1] > 1.205 && L < 2 ? S.stripe : S.sleeve), (p) => (p[1] > 1.43 ? [ar, B.chest, 0.7] : arm(p)),
          { caps: L === 2 ? 3 : 1, crease: 85, shade: (p) => 0.5 * smooth(0.01, -0.05, (p[0] - ax) * s) * smooth(0.95, 1.3, p[1]) + (L ? 0 : 0.10 * (0.5 + 0.5 * fold(p[1], p[0] * 14, 1.3 + s)) * smooth(1.40, 1.3, p[1])) });
        if (L < 2) g.loft(at([-0.9, -0.4, 0.4, 0.9], [-0.75, 0.75]).map((q) => { const c = sqrt(1 - q * q); return ring(at(6, 4), ax, D.elbow + q * 0.058, Z + 0.002, 0.055 * c, 0.050 * c, 0.059 * c); }), S.sleeve, ar, { crease: 90 });
      }
      // ---------------- glove: gauntlet, fist round the grip, thumb
      {
        const n = at(7, 4, 3); if (L < 2) g.loft(pick([[1, 0.968, 0.053, 0.055], [0, 0.955, 0.057, 0.059], [1, 0.905, 0.043, 0.046]]).map(([y, rx, rz]) => ring(n, ax, y, Z, rx, rz, rz)), S.gloveTrim, fo, { crease: 60 });
        g.loft(pick([[1, 0.915, 0.036, 0.040, 0], [2, 0.885, 0.037, 0.045, 0.002], [0, 0.850, 0.040, 0.053, 0.003], [1, 0.815, 0.041, 0.055, 0], [2, 0.785, 0.034, 0.049, -0.006], [0, 0.773, 0.020, 0.036, -0.010]]).map(([y, rx, rz, o]) => ring(n, ax + s * o, y, Z, rx * swell, rz * swell, rz * swell, 0.8)), (i, j, m) => (L === 0 && (m[0] - ax) * s > 0.024 && m[1] < 0.87 && m[1] > 0.80 ? S.gloveTrim : S.glove), ha, { crease: 75, shade: (p) => 0.35 * smooth(0.0, -0.035, (p[0] - ax) * s) });
        if (L === 0) g.sweep([[ax - s * 0.012, 0.885, Z - 0.036], [ax - s * 0.026, 0.850, Z - 0.056], [ax - s * 0.040, 0.818, Z - 0.046], [ax - s * 0.046, 0.795, Z - 0.026]], (t) => lerp(0.020, 0.013, t), 6, S.glove, ha, { crease: 90, up: [1, 0, 0] });
      }
      // ---------------- pole
      {
        const y = D.grip, q = (z, r) => { const o = [], m = at(5, 4, 3); for (let j = 0; j < m; j++) { const a = (j / m) * TAU + 0.5; o.push([ax + cos(a) * r, y + sin(a) * r, Z + z]); } return o; }, k = at(1, 1.25, 1.9);
        g.loft([q(0.05, 0.0085 * k), q(at(1.06, 1.06, D.pole), 0.0062 * k)], S.metal, po, { caps: 2, crease: 80 });
        if (L === 0) g.loft([q(D.pole - 0.09, 0.007), q(D.pole, 0.003)], S.dark, po, { caps: 2, crease: 80 });
        if (L < 2) { g.loft(L ? [q(-0.075, 0.022), q(0.06, 0.018)] : [q(-0.085, 0.019), q(-0.062, 0.022), q(0.075, 0.016)], S.dark, po, { crease: 80 }); const b = []; for (const [z, r] of at([[1.055, 0.012], [1.070, 0.042], [1.082, 0.012]], [[1.055, 0.012], [1.070, 0.045]])) { const o = []; for (let j = 0; j < at(8, 5); j++) { const a = (j / at(8, 5)) * TAU; o.push([ax + cos(a) * r, y + sin(a) * r, Z + z]); } b.push(o); } g.loft(b, S.dark, po, { crease: 50, caps: at(0, 2) }); }
      }
    }

    // ---------------- neck gaiter and head
    if (L < 2) g.loft(pick([[1, 1.49, 0.072, 0.070, 0.070], [0, 1.535, 0.070, 0.072, 0.066], [1, 1.572, 0.066, 0.082, 0.066], [0, 1.580, 0.056, 0.070, 0.056]]).map(([y, rx, rf, rb]) => ring(at(9, 5), 0, y, Z, rx, rf, rb, 1, L ? null : (a) => 1 + 0.03 * sin(a * 5 + y * 160))), S.gaiter, (p) => [B.head, B.chest, smooth(1.49, 1.56, p[1])], { caps: 2, crease: 85, shade: (p) => 0.5 * smooth(1.57, 1.51, p[1]) });
    {
      const n = at(11, 7, 5), rows = pick([[2, 1.548, 0.030, 0.066, 0.02], [0, 1.560, 0.044, 0.086, 0.045], [1, 1.585, 0.058, 0.095, 0.066], [1, 1.612, 0.067, 0.094, 0.080], [2, 1.648, 0.074, 0.093, 0.090], [0, 1.69, 0.077, 0.092, 0.095], [1, 1.735, 0.070, 0.080, 0.086], [1, 1.765, 0.040, 0.044, 0.050]]).concat(L === 2 ? [[1.70, 0.055, 0.055, 0.070]] : []);
      g.loft(rows.map(([y, rx, rf, rb]) => ring(n, 0, y, Z - 0.012, rx * swell, rf * swell, rb * swell, 0.92)), (i, j, m) => (m[2] > Z + 0.03 ? S.hair : m[1] < at(1.60, 1.60, 1.5) ? S.chin : S.skin), B.head, { crease: 95, shade: (p) => 0.35 * smooth(1.60, 1.55, p[1]) + 0.2 * smooth(0.05, 0.075, abs(p[0])) });
      const fz = Z - 0.012 - 0.094;
      if (L === 0) { // nose and a small smile
        g.loft([[1.668, 0.008, 0.004], [1.640, 0.0125, 0.017], [1.622, 0.0165, 0.024], [1.612, 0.012, 0.012]].map(([y, w, d]) => [[-w, y, fz + 0.012], [0, y, fz - d], [w, y, fz + 0.012]]), S.blush, B.head, { crease: 100 });
        const M = [-1, -0.5, 0, 0.5, 1].map((q) => [q * 0.024, 1.5915 + 0.0075 * q * q, fz - 0.002 + 0.012 * q * q]); g.sheet([M.map((p) => add(p, [0, 0.0032 * (1 - p[0] * p[0] / 0.0009), -0.003])), M.map((p) => add(p, [0, -0.0036 * (1 - p[0] * p[0] / 0.0009), -0.003]))], S.mouth, B.head, [0, 1.6, Z]);
      }
      // ---------------- goggles: wide curved lens in a frame
      const m = at(9, 5, 3), span = at(1.45, 1.45, 1.15), gy = 1.682, row = (dy, out, nose) => { const o = []; for (let j = 0; j < m; j++) { const q = -1 + (2 * j) / (m - 1), a = q * span, e = 1 - Math.pow(abs(q), 5) * 0.35; o.push([sin(a) * (0.084 + out), gy + dy * e + nose * smooth(0.28, 0.02, abs(q)), Z - 0.010 - cos(a) * (0.099 + out)]); } return o; };
      const G = at([[0.040, -0.012, 0], [0.041, 0.010, 0], [0.030, 0.014, 0], [-0.026, 0.013, 0.012], [-0.037, 0.009, 0.016], [-0.036, -0.012, 0.016]], [[0.041, 0.006, 0], [0.028, 0.013, 0], [-0.026, 0.013, 0.010], [-0.037, 0.004, 0.014]], [[0.045, 0.024, 0], [-0.038, 0.020, 0]]);
      g.sheet(G.map((r) => row(...r)), (i) => (L === 2 || i === at(2, 1) ? S.lens : S.strap), B.head, [0, gy, Z], { crease: L ? 60 : 50 });
    }
    // ---------------- helmet with vents and brim, hat with pompom, both with the goggle strap
    const cap = (bone, c, r, edge, n, R, slot, lip, opt) => { const rings = []; for (const q of R) { const o = []; for (let j = 0; j < n; j++) { const a = (j / n) * TAU, th = edge(a) * q; o.push([c[0] + cos(a) * sin(th) * r[0], c[1] + cos(th) * r[1], c[2] + sin(a) * sin(th) * (sin(a) < 0 ? r[2] : r[3])]); } rings.push(o); } if (lip) rings.push(rings[rings.length - 1].map((p) => [lerp(p[0], c[0], lip), p[1] + 0.012, lerp(p[2], c[2], lip)])); g.loft(rings, slot, bone, { caps: 1, crease: 65, ...opt }); };
    const ang = (a) => abs(((a + PI / 2 + PI) % TAU) - PI), fr = (a) => smooth(1.28, 0.75, ang(a)); // 1 at the forehead
    {
      const c = [0, 1.668, Z + 0.002], r = [0.107, 0.137, 0.130, 0.128].map((v) => v * at(1, 1.02, 1.08)), edge = (a) => lerp(lerp(1.98, 2.08, smooth(1.2, 1.9, ang(a))), 1.17, fr(a));
      cap(B.helmet, c, r, edge, at(14, 7, 5), at([0.06, 0.3, 0.55, 0.8, 1], [0.08, 0.5, 1], [0.12, 1]), (i, j, m) => (L < 2 && ((i === at(1, 1) && abs(m[0]) > 0.02 && abs(m[0]) < at(0.075, 0.07) && m[2] < Z + 0.07) || i === at(5, 4)) ? S.dark : i >= at(3, 2) && !L ? S.helmetTrim : S.helmet), at(0.32, 0.32, 0.3), {});
      if (L < 2) { const m = at(6, 4), A = [], C = []; for (let j = 0; j < m; j++) { const a = lerp(-0.85, 0.85, j / (m - 1)), th = 1.12; A.push([sin(a) * sin(th) * r[0], c[1] + cos(th) * r[1] + 0.012, c[2] - cos(a) * sin(th) * r[2]]); C.push([sin(a) * (r[0] + 0.004), c[1] + cos(th) * r[1] - 0.001, c[2] - cos(a) * (r[2] + 0.018)]); } g.sheet([A, C], S.helmetTrim, B.helmet, [0, 1.6, Z]); if (!L) g.sheet([C, A.map((p) => add(p, [0, -0.018, 0.006]))], S.dark, B.helmet, [0, 1.9, Z]); }
      const strap = (bone, kk, n) => { const o = (L ? [[1.700, kk], [1.668, kk]] : [[1.701, kk - 0.05], [1.700, kk], [1.668, kk], [1.667, kk - 0.05]]).map(([y, k]) => { const q = []; for (let j = 0; j < n; j++) { const a = lerp(-0.34, PI + 0.34, j / (n - 1)), h = clamp((y - c[1]) / r[1], -1, 1), t = sqrt(1 - h * h) * k; q.push([cos(a) * r[0] * t, y - 0.012 * max(0, sin(a)), c[2] + sin(a) * r[3] * t]); } return q; }); g.sheet(o, S.strap, bone, c); };
      if (L < 2) strap(B.helmet, at(1.035, 1.05), at(9, 5));
      // hat
      const hc = [0, 1.664, Z], hr = [0.099, 0.131, 0.123, 0.121].map((v) => v * at(1, 1.02, 1.08)), he = (a) => lerp(1.86, 1.20, fr(a));
      cap(B.hat, hc, hr, he, at(12, 7, 5), at([0.05, 0.4, 0.68, 0.7, 1], [0.08, 0.66, 1], [0.12, 1]), (i) => (i >= at(3, 1, 9) ? S.hatTrim : S.hat), at(0.2, 0.2, 0.2), { crease: 80 });
      { const k = at(7, 5, 4), pr = 0.036; g.loft(at([-0.95, -0.55, 0.1, 0.65, 0.96], [-0.9, 0, 0.9], [-0.7, 0.7]).map((q, i) => { const w = sqrt(1 - q * q) * pr * at(1, 1.05, 1.2); const o = []; for (let j = 0; j < k; j++) { const a = ((j + (i % 2) * 0.5) / k) * TAU; o.push([cos(a) * w, 1.808 + q * pr, Z + sin(a) * w]); } return o; }), S.hatTrim, B.hat, { crease: 40 }); }
      if (L < 2) strap(B.hat, at(0.94, 0.96), at(7, 5));
    }
    // ---------------- hair below the helmet, gathered in a ponytail
    { const P = [[0, 1.625, Z + 0.075], [0, 1.600, Z + 0.120], [0, 1.545, Z + 0.150], [0, 1.47, Z + 0.158], [0, 1.385, Z + 0.150]]; g.sweep(at(P, [P[0], P[2], P[4]], [P[0], P[4]]), (t) => (t < 0.05 ? [0.052, 0.03] : [lerp(0.034, 0.010, t * t), lerp(0.028, 0.009, t * t)]), at(6, 4, 3), S.hair, (p) => [B.hair, B.chest, 1], { crease: 90, up: [0, 0, 1] });
      if (!L) for (const s of [-1, 1]) g.sweep([[s * 0.074, 1.625, Z - 0.030], [s * 0.081, 1.575, Z - 0.032], [s * 0.076, 1.525, Z - 0.045]], (t) => [0.012 * (1 - t * 0.7), 0.018 * (1 - t * 0.7)], 4, S.hair, B.hair, { crease: 100, up: [0, 0, 1] }); }
    // ---------------- backpack
    { const c = [0, 1.265, Z + 0.185]; const rows = pick([[2, 1.06, 0.105, 0.050], [1, 1.10, 0.128, 0.068], [0, 1.25, 0.135, 0.075], [1, 1.38, 0.120, 0.062], [2, 1.445, 0.078, 0.038]]); g.loft(rows.map(([y, w, d]) => ring(at(8, 6, 4), 0, y, c[2], w * swell, d * swell, d * swell, 0.6)), (i, j, m) => (!L && m[1] > 1.12 && m[1] < 1.2 && 0 ? S.dark : S.pack), B.pack, { crease: 65 });
      if (!L) g.loft([1.10, 1.13, 1.22, 1.24].map((y, i) => ring(6, 0, y, c[2] + 0.055, i % 3 ? 0.092 : 0.07, 0.03, i % 3 ? 0.046 : 0.03, 0.6)), S.dark, B.pack, { crease: 60 });
      if (L < 2) for (const s of [-1, 1]) { const P = [[0.095, 1.12, -0.121], [0.108, 1.25, -0.139], [0.105, 1.36, -0.130], [0.105, 1.44, -0.092], [0.105, 1.476, 0.0], [0.10, 1.44, 0.115]].map(([x, y, z]) => [s * x, y, Z + z]); g.sheet((L ? [P[0], P[2], P[4], P[5]] : P).map((p) => [add(p, [-0.017, 0, 0]), add(p, [0.017, 0, 0])]), S.dark, B.pack, [0, 1.25, Z]); } }
    // ---------------- snowboard, long axis x
    { const R = pick([[2, -0.76, 0.045, 0.085], [1, -0.72, 0.105, 0.058], [2, -0.60, 0.145, 0.010], [1, 0, 0.122, 0], [2, 0.60, 0.145, 0.010], [1, 0.72, 0.105, 0.058], [2, 0.76, 0.045, 0.085]]); g.loft(R.map(([x, w, y]) => [[x, y, -w], [x, y, w], [x, y + at(0.013, 0.016, 0.026), w], [x, y + at(0.013, 0.016, 0.026), -w]]), (i, j, m) => (j !== 2 ? S.dark : abs(m[0]) > 0.62 ? S.skiTrim : S.board), B.board, { crease: 35 });
      if (!L) for (const s of [-1, 1]) g.box([s * 0.24, 0.028, 0.0], 0.062, 0.016, 0.13, S.dark, B.board); }
    return g.done();
  }

  // ================================================================= proportions
  // c = how much of a small child: 1 at 1.0 m and below, 0 from 1.6 m. Factors are relative to an adult shrunk to the same height.
  const childness = (h) => 1 - smooth(0.95, 1.6, h);
  const kid = { childness, head: 1.60, neck: 1.05, torsoLen: 1.02, torsoWide: 1.20, torsoDeep: 1.36, armLen: 0.86, armThick: 1.42, hand: 1.22, legLen: 0.82, legThick: 1.36, boot: 1.20, skiLen: 0.96, skiWide: 1.42, stance: 1.2 };
  function shape(p, out) {
    out = out || new Float32Array(BONES.length * 3); const h = p.h || 1.75, w = p.w || 1, c = childness(h), f = (k) => lerp(1, k, c), hd = lerp(1.05, kid.head, c) * lerp(p.head || 1, 1, c > 0 ? 0.75 * c : 0);
    const ll = f(kid.legLen), tl = f(kid.torsoLen), bt = f(kid.boot), LEG = D.hip - D.ankle, TOR = D.neck - D.hip, HEAD = 1.765 - D.neck, k = h / (D.ankle * bt + LEG * ll + TOR * tl + HEAD * hd), girth = lerp(1, w, 0.8), slim = h < 1.6 ? 1 : clamp(1 - (h - 1.75) * 0.25, 0.92, 1.05);
    const set = (n, x, y, z) => { const i = B[n] * 3; out[i] = x * k; out[i + 1] = y * k; out[i + 2] = z * k; }, tw = f(kid.torsoWide) * w * slim, td = f(kid.torsoDeep) * girth * slim, at = f(kid.armThick) * girth * slim, lt = f(kid.legThick) * girth * slim, hn = f(kid.hand);
    set('pelvis', tw, tl, td); set('chest', tw, tl, td); set('head', hd, hd, hd); set('helmet', hd, hd, hd); set('hat', hd, hd, hd); set('hair', hd, hd, hd); set('pack', tw, tl, td);
    for (const s of ['L', 'R']) { set('arm' + s, at, f(kid.armLen), at); set('fore' + s, at, f(kid.armLen), at); set('hand' + s, hn, hn, hn); set('thigh' + s, lt, ll, lt); set('shin' + s, lt, ll, lt); set('foot' + s, bt, bt, bt); set('ski' + s, f(kid.skiWide), f(1.3), f(kid.skiLen)); set('pole' + s, f(1.3), f(1.3), f(0.9)); }
    set('board', 1, 1.1, 1.05); return out;
  }

  // ================================================================= colours
  const SKIN = [[0.60, 0.35, 0.245], [0.53, 0.29, 0.185], [0.43, 0.225, 0.13], [0.30, 0.165, 0.09], [0.19, 0.09, 0.05], [0.10, 0.048, 0.028]], HAIR = [[0.020, 0.014, 0.010], [0.065, 0.032, 0.016], [0.16, 0.080, 0.032], [0.40, 0.25, 0.10], [0.30, 0.085, 0.028], [0.30, 0.29, 0.275]];
  // p.look -> 4 floats per slot: linear rgb and gloss 0..1 (lens, helmet, boots shine a little; cloth 0.05). Extra optional look fields: skin, hair (index or rgb), beard, mask (gaiter pulled up)
  function paint(p, out) {
    out = out || new Float32Array(SLOTS.length * 4); const l = (p && p.look) || {}, dk = (c, k) => [c[0] * k, c[1] * k, c[2] * k], mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)], cream = [0.80, 0.76, 0.66], black = [0.012, 0.013, 0.016];
    const set = (n, c, g = 0.05) => { const i = S[n] * 4; out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = g; }, col = (v, d) => (v && v.length >= 3 ? v : d), tone = (v, L, d) => (v && v.length >= 3 ? v : L[clamp(v === undefined ? d : v | 0, 0, L.length - 1)]);
    const J = col(l.jacket, [0.02, 0.055, 0.048]), P = col(l.pants, [0.025, 0.03, 0.043]), A = col(l.accent, [0.48, 0.26, 0.055]), Hm = col(l.helmet, [0.03, 0.03, 0.035]), pat = (l.pattern | 0) % 6, sk = tone(l.skin, SKIN, 0), hr = tone(l.hair, HAIR, 1), lum = J[0] * 0.3 + J[1] * 0.6 + J[2] * 0.1, Jd = lum > 0.05 ? dk(J, 0.45) : mix(J, [0.2, 0.2, 0.22], 0.35);
    // 0 plain, 1 accent yoke, 2 accent chest and arm band, 3 accent sleeves, 4 lower half in accent, 5 retro: accent yoke over a cream band
    const Y = [J, A, J, J, J, A][pat], St = l.mark === 'patrol' ? cream : [J, J, A, J, A, cream][pat], Sl = [J, J, J, A, A, J][pat], Bo = [J, J, J, J, A, J][pat], bib = l.bib && l.bib.length >= 3 ? l.bib : l.bib ? A : null;
    set('jacket', Bo); set('yoke', Y); set('sleeve', Sl); set('stripe', St); set('trim', l.onePiece ? Bo : pat === 4 ? dk(A, 0.45) : Jd); set('bib', bib || Bo); set('bibTop', bib || Y); set('bibBand', bib ? cream : St);
    set('pants', P); set('pantsSide', pat === 2 || pat === 5 ? A : pat === 0 ? P : dk(P, 0.6)); const G = col(l.gloves, [0.03, 0.03, 0.034]); set('glove', G, 0.12); set('gloveTrim', dk(G, 0.55), 0.1);
    set('boot', l.boots || [0.05, 0.053, 0.06], 0.45); set('buckle', mix(A, [0.5, 0.5, 0.5], 0.3), 0.4); set('skin', sk, 0.12); set('blush', mix(sk, [sk[0] * 1.08, sk[1] * 0.68, sk[2] * 0.70], 0.6), 0.12);
    const gt = l.gaiter || mix(A, black, 0.35); set('gaiter', gt); set('chin', l.mask ? gt : l.beard ? hr : sk, 0.06); set('mouth', l.mask ? gt : [sk[0] * 0.42, sk[1] * 0.20, sk[2] * 0.20]); set('hair', hr, 0.15);
    set('helmet', Hm, 0.5); set('helmetTrim', l.helmetTrim || dk(Hm, 0.6), 0.4); set('strap', black, 0.1); set('lens', col(l.goggles, [0.45, 0.16, 0.03]), 1); const Ht = col(l.hat && l.hat.length ? l.hat : null, A); set('hat', Ht); set('hatTrim', l.hatTrim || cream);
    set('pack', col(l.backpack, [0.07, 0.075, 0.085])); const K = col(l.skis, A); set('ski', K, 0.45); set('skiTrim', l.skiTrim || (K[0] + K[1] + K[2] > 1.2 ? dk(K, 0.12) : cream), 0.45); set('board', K, 0.45); set('dark', black, 0.15); set('metal', l.pole || [0.30, 0.32, 0.34], 0.6);
    return out;
  }

  let cache = null; const lods = () => cache || (cache = [build(0), build(1), build(2)]);
  NV.npcBody = { BONES, SLOTS, bone: B, slot: S, height: 1.75, len: { upper: D.sh - D.elbow, fore: D.elbow - D.wrist, fist: D.wrist - D.grip, thigh: D.hip - D.knee, shin: D.knee - D.ankle, ankle: D.ankle, pole: D.pole },
    optional: ['skiL', 'skiR', 'poleL', 'poleR', 'helmet', 'hat', 'hair', 'pack', 'board'], get lods() { return lods(); }, kid, shape, paint, SKIN, HAIR };
})();
