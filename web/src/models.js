// Everything man-made: lifts, carpets, tows, buildings, lights, snowmaking, fences, signs, parked cars and labels.
// Positions and footprints come from the world data; heights, roofs and colours are modelled.
(() => {
  const NV = (window.NV = window.NV || {});

  // ---------- small helpers
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const C = (hex) => [lin((hex >> 16) / 255), lin(((hex >> 8) & 255) / 255), lin((hex & 255) / 255)];
  const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const mix = (a, b, t) => a + (b - a) * t;
  const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const dir2 = (a, b) => { const l = dist2(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const right2 = (d) => [-d[1], d[0]]; // right-hand side when travelling along d (x east, z south)
  const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  const K = {
    snow: C(0xeef3fa), steel: C(0x8d959b), dark: C(0x2b2e31), rubber: C(0x1c1d1f), galv: C(0xaab0b4), green: C(0x34503f),
    concrete: C(0x9a9893), glass: C(0x46525c), trim: C(0xd9d2c4), timber: C(0x5f3f28), timberDk: C(0x3d291b), log: C(0x7a5434), stone: C(0x77726a),
    roof: C(0x3f4446), metalRoof: C(0x8f979a), orange: C(0xf0641e), white: C(0xe6e6e2), cream: C(0xcfc5ae), red: C(0x7d2b22), yellow: C(0xd9a521),
    blue: C(0x2a5a9c), trailGreen: C(0x2c8a47), black: C(0x111214), wood: C(0x8a6a48),
  };

  // ---------- growable indexed mesh
  class Builder {
    constructor() { this.nv = 0; this.ni = 0; this.pos = new Float32Array(3e5); this.nrm = new Float32Array(3e5); this.col = new Float32Array(3e5); this.emi = new Float32Array(1e5); this.idx = new Uint32Array(3e5); }
    room(v, i) {
      const g = (a, n) => { if (n <= a.length) return a; const b = new a.constructor(Math.max(n, a.length * 2)); b.set(a); return b; };
      const p = (this.nv + v) * 3;
      this.pos = g(this.pos, p); this.nrm = g(this.nrm, p); this.col = g(this.col, p); this.emi = g(this.emi, this.nv + v); this.idx = g(this.idx, this.ni + i);
    }
    vert(p, n, c, e) {
      const k = this.nv * 3;
      for (let i = 0; i < 3; i++) { this.pos[k + i] = p[i]; this.nrm[k + i] = n[i]; this.col[k + i] = c[i]; }
      this.emi[this.nv] = e; return this.nv++;
    }
    // flat convex polygon; `out` is any vector on the outward side
    face(pts, col, out, e = 0) {
      let n = [0, 0, 0];
      for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
      if (Math.hypot(n[0], n[1], n[2]) < 1e-7) return;
      n = unit(n); const flip = dot(n, out) < 0; if (flip) n = mul(n, -1);
      this.room(pts.length, pts.length * 3);
      const b = this.nv; for (const p of pts) this.vert(p, n, col, e);
      for (let i = 1; i < pts.length - 1; i++) { this.idx[this.ni++] = b; this.idx[this.ni++] = b + (flip ? i + 1 : i); this.idx[this.ni++] = b + (flip ? i : i + 1); }
    }
    // box from centre and three half-axis vectors
    obox(c, X, Y, Z, col, e = 0) {
      const p = (i, j, k) => add(add(add(c, X, i), Y, j), Z, k);
      for (const s of [-1, 1]) {
        this.face([p(s, -1, -1), p(s, 1, -1), p(s, 1, 1), p(s, -1, 1)], col, mul(X, s), e);
        this.face([p(-1, s, -1), p(1, s, -1), p(1, s, 1), p(-1, s, 1)], col, mul(Y, s), e);
        this.face([p(-1, -1, s), p(1, -1, s), p(1, 1, s), p(-1, 1, s)], col, mul(Z, s), e);
      }
    }
    // upright box, d = heading [x,z]; half sizes along heading, up, across
    box(x, y, z, d, hl, hh, hw, col, e = 0) { this.obox([x, y, z], [d[0] * hl, 0, d[1] * hl], [0, hh, 0], [-d[1] * hw, 0, d[0] * hw], col, e); }
    // square bar between two points
    bar(a, b, w, col, h = w) {
      const ax = sub(b, a), u = unit(ax); let s = cross(u, [0, 1, 0]); s = Math.hypot(...s) < 1e-3 ? [1, 0, 0] : unit(s);
      const t = unit(cross(s, u)); this.obox(mul(add(a, b), 0.5), mul(ax, 0.5), mul(t, h / 2), mul(s, w / 2), col);
    }
    tube(a, b, r0, r1, n, col, caps = true) {
      const u = unit(sub(b, a)); let s = cross(u, [0, 1, 0]); s = Math.hypot(...s) < 1e-3 ? [1, 0, 0] : unit(s);
      const t = cross(u, s), v = this.nv; this.room(2 * n, 6 * n); // s, t, u: right handed so s->t is CCW seen from b
      const ring = []; for (let i = 0; i < n; i++) { const q = (i / n) * 2 * Math.PI; ring.push(add(mul(s, Math.cos(q)), t, -Math.sin(q))); }
      for (const o of ring) { this.vert(add(a, o, r0), o, col, 0); this.vert(add(b, o, r1), o, col, 0); }
      for (let i = 0; i < n; i++) { const j = (i + 1) % n, q = [v + 2 * i, v + 2 * j, v + 2 * j + 1, v + 2 * i, v + 2 * j + 1, v + 2 * i + 1];
        const flip = dot(cross(sub(this.at(q[1]), this.at(q[0])), sub(this.at(q[2]), this.at(q[0]))), ring[i]) < 0;
        for (let k = 0; k < 6; k += 3) { this.idx[this.ni++] = q[k]; this.idx[this.ni++] = q[k + (flip ? 2 : 1)]; this.idx[this.ni++] = q[k + (flip ? 1 : 2)]; } }
      if (caps) { if (r1 > 0.01) this.face(ring.map((o) => add(b, o, r1)), col, u); if (r0 > 0.01) this.face(ring.map((o) => add(a, o, r0)), col, mul(u, -1)); }
    }
    at(i) { return [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]]; }
    // spoked wheel
    wheel(c, axis, r, thick, col, n = 20, spokes = 6) {
      axis = unit(axis); let s = cross(axis, [0, 1, 0]); s = Math.hypot(...s) < 1e-3 ? [1, 0, 0] : unit(s); const t = cross(axis, s);
      const o = (q) => add(mul(s, Math.cos(q)), t, Math.sin(q));
      for (let i = 0; i < n; i++) { const q = ((i + 0.5) / n) * 2 * Math.PI, m = o(q), tan = add(mul(s, -Math.sin(q)), t, Math.cos(q)); this.obox(add(c, m, r - 0.1), mul(m, 0.1), mul(axis, thick / 2), mul(tan, r * Math.tan(Math.PI / n)), col); }
      for (let i = 0; i < spokes; i++) { const m = o((i / spokes) * 2 * Math.PI), tan = cross(axis, m); this.obox(add(c, m, r / 2), mul(m, r / 2 - 0.08), mul(axis, thick * 0.3), mul(tan, 0.05), col); }
      this.tube(add(c, axis, -thick), add(c, axis, thick), 0.22, 0.22, 10, col);
    }
    done(emi = true) {
      const o = { pos: this.pos.slice(0, this.nv * 3), nrm: this.nrm.slice(0, this.nv * 3), col: this.col.slice(0, this.nv * 3), idx: this.idx.slice(0, this.ni) };
      if (emi) o.emi = this.emi.slice(0, this.nv); return o;
    }
  }

  // ---------- 2D polygon tools
  const area2 = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
  const inPoly = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
  const segDist = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); };
  const lineDist = (x, z, p, closed) => { let m = 1e9; for (let i = 0; i < p.length - (closed ? 0 : 1); i++) m = Math.min(m, segDist(x, z, p[i], p[(i + 1) % p.length])); return m; };
  // positive winding (area2 > 0), no duplicate or collinear points
  function tidy(p, tol = 0.45) {
    p = p.map((q) => q.slice()); if (area2(p) < 0) p.reverse();
    for (let go = true; go && p.length > 3; ) { go = false;
      for (let i = 0; i < p.length; i++) { const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length];
        if (dist2(p[i], b) < 0.9 || segDist(p[i][0], p[i][1], a, b) < tol) { p.splice(i, 1); go = true; break; } } }
    return p;
  }
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  const isConvex = (p, tol = 0.05) => p.every((b, i) => turn(p[(i + p.length - 1) % p.length], b, p[(i + 1) % p.length]) > -tol);
  function hull(p) {
    const s = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (q) => { const h = []; for (const v of q) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], v) <= 0) h.pop(); h.push(v); } h.pop(); return h; };
    return half(s).concat(half(s.reverse()));
  }
  function earclip(p) {
    const v = p.map((_, i) => i), out = []; let guard = 0;
    while (v.length > 3 && guard++ < 500) { let cut = false;
      for (let i = 0; i < v.length; i++) { const ia = v[(i + v.length - 1) % v.length], ib = v[i], ic = v[(i + 1) % v.length], a = p[ia], b = p[ib], c = p[ic];
        if (turn(a, b, c) <= 1e-9) continue;
        if (v.some((k) => k !== ia && k !== ib && k !== ic && turn(a, b, p[k]) >= 0 && turn(b, c, p[k]) >= 0 && turn(c, a, p[k]) >= 0)) continue;
        out.push([ia, ib, ic]); v.splice(i, 1); cut = true; break; }
      if (!cut) break; }
    if (v.length === 3) out.push(v.slice()); return out;
  }
  // cut a concave footprint into convex wings by extending walls from inside corners; cut[i] marks edge i as internal
  function wings(p, cut = p.map(() => false), depth = 0) {
    const n = p.length; let best = null;
    if (depth < 6) for (let i = 0; i < n; i++) { const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n]; if (turn(a, b, c) > -0.05) continue;
      for (const d of [dir2(a, b), dir2(c, b)]) for (let j = 0; j < n; j++) { if (j === i || (j + 1) % n === i) continue;
        const e = p[j], f = p[(j + 1) % n], ex = f[0] - e[0], ez = f[1] - e[1], den = d[0] * ez - d[1] * ex; if (Math.abs(den) < 1e-6) continue;
        const t = ((e[0] - b[0]) * ez - (e[1] - b[1]) * ex) / den, u = ((e[0] - b[0]) * d[1] - (e[1] - b[1]) * d[0]) / den;
        if (t > 0.3 && u >= 0 && u <= 1 && inPoly(b[0] + d[0] * 0.05, b[1] + d[1] * 0.05, p) && (!best || t < best.t)) best = { t, i, j, q: [b[0] + d[0] * t, b[1] + d[1] * t] }; } }
    if (!best) return [{ p, cut }];
    const walk = (from, to) => { const r = []; for (let k = from; ; k = (k + 1) % n) { r.push(k); if (k === to) break; } return r; };
    const one = (ks, qFirst) => { const P = ks.map((k) => p[k]), F = ks.map((k) => cut[k]); if (qFirst) { P.unshift(best.q); F.unshift(cut[best.j]); F[F.length - 1] = true; } else { P.push(best.q); F.push(true); }
      for (let k = P.length - 1; k >= 0; k--) if (dist2(P[k], P[(k + 1) % P.length]) < 0.05) { P.splice(k, 1); F.splice(k, 1); } return [P, F]; };
    const A = one(walk(best.i, best.j), false), B = one(walk((best.j + 1) % n, best.i), true);
    return [A, B].filter((q) => q[0].length > 2).flatMap((q) => wings(q[0], q[1], depth + 1));
  }
  const clip = (P, f) => { const r = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], fa = f(a), fb = f(b); if (fa >= 0) r.push(a); if (fa >= 0 !== fb >= 0) { const t = fa / (fa - fb); r.push([mix(a[0], b[0], t), mix(a[1], b[1], t)]); } } return r; };

  // ---------- one chair, origin at the rope grip, facing +z
  function chairMesh(seats) {
    const b = new Builder(), w = seats * 0.5 + 0.06, h = w / 2, st = K.galv, pad = C(0x23303c), sy = -2.75;
    b.obox([0, 0, 0], [0.07, 0, 0], [0, 0.09, 0], [0, 0, 0.2], K.dark);
    b.bar([0, 0, 0], [0, -0.75, -0.32], 0.07, st); b.bar([0, -0.72, -0.31], [0, -1.35, -0.32], 0.07, st);
    b.bar([-h, -1.38, -0.32], [h, -1.38, -0.32], 0.06, st);
    for (const s of [-1, 1]) {
      const x = s * h;
      b.bar([x, -1.36, -0.32], [x, sy + 0.05, -0.28], 0.05, st); b.bar([x, sy, -0.3], [x, sy - 0.03, 0.26], 0.05, st);
      b.bar([x, sy + 0.32, -0.28], [x, sy + 0.3, 0.2], 0.05, st); b.bar([x, sy + 0.3, 0.2], [x, sy, 0.24], 0.04, st);
      b.bar([x * 0.96, sy + 0.75, -0.26], [x * 0.96, sy + 0.42, 0.42], 0.035, K.dark); // restraint bar, down
    }
    b.bar([-h, sy + 0.42, 0.42], [h, sy + 0.42, 0.42], 0.04, K.dark);
    for (let i = 0; i < seats; i++) { const x = (i - (seats - 1) / 2) * 0.5;
      b.bar([x, sy + 0.42, 0.42], [x, sy - 0.42, 0.46], 0.03, K.dark); b.bar([x - 0.16, sy - 0.42, 0.46], [x + 0.16, sy - 0.42, 0.46], 0.04, K.dark);
      b.obox([x, sy, -0.02], [0.235, 0, 0], [0, 0.04, 0], [0, 0.02, 0.24], pad); b.obox([x, sy + 0.36, -0.31], [0.235, 0, 0], [0, 0.24, -0.05], [0, 0.007, 0.03], pad); }
    return b.done(false);
  }

  NV.buildModels = function (world, engine) {
    const M = new Builder(), lines = [], lamps = [], labels = [], chairPaths = [], G = engine.heightAt, R = rng(20241), S = 2000;
    const cls = (x, z) => engine.cls[Math.max(0, Math.min(S - 1, Math.round(z))) * S + Math.max(0, Math.min(S - 1, Math.round(x)))];
    const debug = { towers: [], spans: [], cars: 0, guns: 0, buildings: [], lifts: [] };
    const seg = (a, b) => lines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    const poly3 = (p) => { for (let i = 1; i < p.length; i++) seg(p[i - 1], p[i]); };
    const placed = []; // [x, z, r]
    const blds = world.buildings.map((b) => ({ name: b.name, raw: b.pts, p: tidy(b.pts) }));
    const nearBuilding = (x, z, r) => blds.some((b) => inPoly(x, z, b.p) || lineDist(x, z, b.p, true) < r);
    const nearLift = (x, z, r) => world.lifts.some((l) => lineDist(x, z, l.pts) < r);
    const nearPlaced = (x, z, r) => placed.some((q) => Math.hypot(x - q[0], z - q[1]) < r + q[2]);
    const clear = (x, z, rb, rl, rp) => x > 5 && z > 5 && x < S - 6 && z < S - 6 && !nearBuilding(x, z, rb) && !nearLift(x, z, rl) && !nearPlaced(x, z, rp);
    const ground = (p, f) => { let v = G(p[0][0], p[0][1]); for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; for (let t = 0; t < 1; t += 0.2) v = f(v, G(mix(a[0], b[0], t), mix(a[1], b[1], t))); } return v; };

    // ---------- buildings
    // Walls on `foot` reach up to a pitched roof defined on convex `rp`; slope[i] = 0 makes edge i a gable (or an internal wall).
    function mass(foot, rp, slope, oh, base, floor, eave, o) {
      const n = rp.length, D = rp.map((a, i) => dir2(a, rp[(i + 1) % n])), N = D.map((d) => [d[1], -d[0]]); // outward normals
      const act = []; for (let i = 0; i < n; i++) if (slope[i] > 0) act.push(i);
      const hi = (i, p) => eave - slope[i] * ((p[0] - rp[i][0]) * N[i][0] + (p[1] - rp[i][1]) * N[i][1]);
      const h = (p) => { let m = 1e9; for (const i of act) m = Math.min(m, hi(i, p)); return m > 1e8 ? eave : m; };
      const breaks = (a, b) => { const t = [0, 1], at = (q) => [mix(a[0], b[0], q), mix(a[1], b[1], q)];
        for (const i of act) for (const j of act) if (j > i) { const f0 = hi(i, a) - hi(j, a), f1 = hi(i, b) - hi(j, b), q = f0 / (f0 - f1); if (q > 0.001 && q < 0.999 && Math.abs(h(at(q)) - hi(i, at(q))) < 1e-4) t.push(q); }
        return t.sort((x, y) => x - y).filter((q, k, s) => !k || q - s[k - 1] > 1e-4).map(at); };
      const P3 = (p, y) => [p[0], y, p[1]];
      // walls + foundation
      foot.forEach((a, i) => { const b = foot[(i + 1) % foot.length], d = dir2(a, b), out = [d[1], 0, -d[0]], bs = breaks(a, b);
        M.face([P3(a, base), P3(b, base), ...bs.slice().reverse().map((p) => P3(p, h(p) + 0.02))], o.wall, out);
        const s = (p, k) => [p[0] + out[0] * 0.08 + d[0] * k, p[1] + out[2] * 0.08 + d[1] * k], fa = s(a, -0.08), fb = s(b, 0.08), ft = floor + (o.plinth ?? 0.3);
        if (o.cut && o.cut[i]) return;
        M.face([P3(fa, base), P3(fb, base), P3(fb, ft), P3(fa, ft)], o.found || K.concrete, out); M.face([P3(fa, ft), P3(fb, ft), P3(b, ft), P3(a, ft)], o.found || K.concrete, [0, 1, 0]); });
      // roof
      const L = rp.map((a, i) => [a[0] + N[i][0] * oh[i], a[1] + N[i][1] * oh[i]]);
      const E = rp.map((_, i) => { const j = (i + n - 1) % n, den = D[j][0] * D[i][1] - D[j][1] * D[i][0]; if (Math.abs(den) < 0.05) return L[i]; const t = ((L[i][0] - L[j][0]) * D[i][1] - (L[i][1] - L[j][1]) * D[i][0]) / den; return [L[j][0] + D[j][0] * t, L[j][1] + D[j][1] * t]; });
      const T1 = 0.24, T2 = 0.46, up = [0, 1, 0], dn = [0, -1, 0], bare = o.bare || 0;
      const roofFace = (P, ht, i) => { if (P.length < 3) return;
        if (P.length > 3 && !isConvex(P, 1e-6)) { const Q = area2(P) < 0 ? P.slice().reverse() : P; for (const t of earclip(Q)) roofFace(t.map((k) => Q[k]), ht, i); return; } M.face(P.map((p) => P3(p, ht(p))), o.trimCol || K.timberDk, dn);
        if (!bare || i < 0) return M.face(P.map((p) => P3(p, ht(p) + T2)), K.snow, up);
        const lim = eave - slope[i] * oh[i] + slope[i] * bare, A = clip(P, (p) => ht(p) - lim), B = clip(P, (p) => lim - ht(p));
        if (A.length > 2) M.face(A.map((p) => P3(p, ht(p) + T2)), K.snow, up);
        if (B.length > 2) M.face(B.map((p) => P3(p, ht(p) + T1)), o.roof || K.roof, up);
        for (let k = 0; k < A.length; k++) { const p = A[k], q = A[(k + 1) % A.length]; if (Math.abs(ht(p) - lim) < 1e-6 && Math.abs(ht(q) - lim) < 1e-6) M.face([P3(p, lim + T1), P3(q, lim + T1), P3(q, lim + T2), P3(p, lim + T2)], K.snow, [N[i][0], 0, N[i][1]]); } };
      if (act.length) for (const i of act) { let P = E; for (const j of act) if (j !== i && P.length > 2) P = clip(P, (p) => hi(j, p) - hi(i, p)); roofFace(P, (p) => hi(i, p), i); }
      else roofFace(E, () => eave, -1);
      E.forEach((a, i) => { const bs = breaks(a, E[(i + 1) % n]), out = [N[i][0], 0, N[i][1]], top = slope[i] > 0 && bare ? T1 : T2;
        for (let k = 1; k < bs.length; k++) { const p = bs[k - 1], q = bs[k], y = (r, t) => P3(r, h(r) + t); M.face([y(p, 0), y(q, 0), y(q, T1), y(p, T1)], o.trimCol || K.timberDk, out); if (top > T1) M.face([y(p, T1), y(q, T1), y(q, top), y(p, top)], K.snow, out); } });
      return h;
    }
    // framed windows along wall a->b (outward = right of travel in this winding)
    function windows(a, b, y0, w, ht, gap, trim, o = {}) {
      const d = dir2(a, b), L = dist2(a, b), nx = d[1], nz = -d[0], n = Math.floor((L - 0.8) / gap); if (n < 1) return;
      const st = L / n;
      for (let i = 0; i < n; i++) { const s = (i + 0.5) * st; if (o.skip != null && Math.abs(s - o.skip) < 1.4 + w / 2) continue;
        const cx = a[0] + d[0] * s, cz = a[1] + d[1] * s, cy = y0 + ht / 2, out = [nx, 0, nz];
        M.box(cx + nx * 0.05, cy, cz + nz * 0.05, d, w / 2 + 0.1, ht / 2 + 0.1, 0.06, trim);
        const q = (u, v) => [cx + nx * 0.17 + d[0] * u, cy + v, cz + nz * 0.17 + d[1] * u], e = R() < (o.dark ?? 0.2) ? 0.08 : 0.6 + 0.4 * R();
        const panes = o.panes || (w > 1.3 ? 2 : 1); // the gaps between panes are the mullions
        for (let k = 0; k < panes; k++) { const u0 = -w / 2 + (k * w) / panes + (k ? 0.04 : 0), u1 = -w / 2 + ((k + 1) * w) / panes - (k < panes - 1 ? 0.04 : 0); M.face([q(u0, -ht / 2), q(u1, -ht / 2), q(u1, ht / 2), q(u0, ht / 2)], K.glass, out, e); } }
    }
    function door(a, b, s, y, w, ht, col, glow) {
      const d = dir2(a, b), nx = d[1], nz = -d[0], cx = a[0] + d[0] * s, cz = a[1] + d[1] * s;
      M.box(cx + nx * 0.06, y + ht / 2, cz + nz * 0.06, d, w / 2 + 0.12, ht / 2 + 0.1, 0.09, K.trim);
      const q = (u, v) => [cx + nx * 0.2 + d[0] * u, y + v, cz + nz * 0.2 + d[1] * u];
      M.face([q(-w / 2, 0.05), q(w / 2, 0.05), q(w / 2, ht), q(-w / 2, ht)], col, [nx, 0, nz]);
      if (glow) M.face([[q(-w / 2 + 0.2, 1), 0.02], [q(w / 2 - 0.2, 1), 0.02], [q(w / 2 - 0.2, ht - 0.25), 0.02], [q(-w / 2 + 0.2, ht - 0.25), 0.02]].map(([p, e]) => [p[0] + nx * e, p[1], p[2] + nz * e]), K.glass, [nx, 0, nz], 0.9);
      M.box(cx + nx * 0.7, y - 0.35, cz + nz * 0.7, d, w / 2 + 0.4, 0.4, 0.65, K.concrete); // step
    }
    const longest = (p, cut) => { let m = 0, l = 0; p.forEach((a, i) => { const L = dist2(a, p[(i + 1) % p.length]); if (L > l && !(cut && cut[i])) { l = L; m = i; } }); return m; };
    // rectangular wing: gable ends on the short sides
    const gableSlopes = (p, s) => { if (p.length !== 4) return p.map(() => s); const a = dist2(p[0], p[1]) + dist2(p[2], p[3]), b = dist2(p[1], p[2]) + dist2(p[3], p[0]); return a >= b ? [s, 0, s, 0] : [0, s, 0, s]; };

    const STY = {
      Rentals: { eave: 3.6, wall: K.timber, roof: K.roof, storeys: 1, win: [1.5, 1.4, 2.8], bare: 0.9 },
      'Ski School': { eave: 3.4, wall: K.log, roof: K.roof, storeys: 1, win: [1.5, 1.4, 2.6], pitch: 0.34, bare: 0.7 },
      'Sport Thoma': { eave: 3.6, wall: C(0x6b4a33), roof: K.metalRoof, storeys: 1, win: [1.9, 1.7, 2.8], pitch: 0.42, bare: 1.6 },
      'Race Facility': { eave: 3.2, wall: C(0x8d8778), storeys: 1, win: [1.1, 1.1, 3], pitch: 0.4 },
      'Ski Patrol Summit': { eave: 2.7, wall: K.timber, storeys: 1, win: [1.1, 1.0, 2.2], pitch: 0.5, cross: true },
      'Ski Patrol Base': { eave: 2.9, wall: K.timber, storeys: 1, win: [1.1, 1.1, 2.6], pitch: 0.18, cross: true },
      'Tubing Lodge': { eave: 3.8, wall: K.timber, storeys: 1, win: [1.8, 1.6, 2.7], pitch: 0.36, bare: 0.8 },
    };
    const WALLS = [0xb9b2a2, 0x8f9aa0, 0xd8d3c6, 0x8a7a63, 0x7c3a2e, 0x6f7f74, 0xc9c1a8].map(C);
    const chairs = world.lifts.filter((l) => l.type === 'chair_lift');
    const driveHouse = {}; // two footprints sit right on lift terminals: they are the raised drive housings, not huts
    blds.forEach((b, bi) => {
      const p = b.p, A = area2(p), lo = ground(p, Math.min), hiG = ground(p, Math.max), base = lo - 1.5;
      let cx = 0, cz = 0; p.forEach((q) => { cx += q[0] / p.length; cz += q[1] / p.length; });
      const lift = !b.name && A < 60 && chairs.find((l) => [l.pts[0], l.pts[l.pts.length - 1]].some((t) => inPoly(t[0], t[1], p) || lineDist(t[0], t[1], p, true) < 2.5));
      if (lift) { driveHouse[lift.name] = p; return; }
      let top;
      if (b.name === 'Main Lodge') top = lodge(b, p, base, hiG);
      else if (A > 850) { // large commercial blocks east of the ski area: flat roof with parapet
        const floor = (lo + hiG) / 2, H = floor + (A > 3000 ? 8.5 : 7); top = H + 0.7; const wall = bi % 2 ? C(0xa9a59c) : C(0x9c8f80);
        p.forEach((a, i) => { const q = p[(i + 1) % p.length], d = dir2(a, q), out = [d[1], 0, -d[0]], w3 = (r, y, k = 0) => [r[0] - out[0] * k, y, r[1] - out[2] * k];
          M.face([w3(a, base), w3(q, base), w3(q, top), w3(a, top)], wall, out); M.face([w3(a, H, 0.35), w3(q, H, 0.35), w3(q, top, 0.35), w3(a, top, 0.35)], wall, mul(out, -1)); M.face([w3(a, top), w3(q, top), w3(q, top, 0.35), w3(a, top, 0.35)], K.snow, [0, 1, 0]);
          for (const y of A > 3000 ? [1.4, 5] : [1.2, 4.4]) windows(a, q, floor + y, 2.2, 1.4, 5, K.dark, { dark: 0.6 }); });
        for (const t of earclip(p)) M.face(t.map((k) => [p[k][0], H + 0.1, p[k][1]]), K.snow, [0, 1, 0]);
        for (let k = 0; k < 6; k++) { const x = cx + (R() - 0.5) * 30, z = cz + (R() - 0.5) * 30; if (inPoly(x, z, p) && lineDist(x, z, p, true) > 3) M.box(x, H + 0.8, z, dir2(p[0], p[1]), 1.6, 0.8, 1.1, K.galv); }
        const e = longest(p); door(p[e], p[(e + 1) % p.length], dist2(p[e], p[(e + 1) % p.length]) / 2, floor + 0.3, 2.4, 2.5, K.dark, true);
      } else {
        const s = STY[b.name] || {}, small = A < 45, house = !b.name && !small, floor = Math.max(hiG - 0.15, lo), eave = floor + (s.eave || (small ? 2.4 : 5.2)), pitch = s.pitch || (small ? 0.5 : 0.55);
        const o = { wall: s.wall || (small ? K.log : WALLS[bi % WALLS.length]), trimCol: house ? K.trim : K.timberDk, roof: s.roof || K.roof, bare: s.bare || (small ? 0 : 0.5) };
        const parts = isConvex(p) ? [{ p, cut: p.map(() => false), rp: tidy(p, 0.9).length === 4 ? tidy(p, 0.9) : undefined }] : A / area2(hull(p)) > 0.88 ? [{ p, cut: p.map(() => false), rp: hull(p) }] : wings(p);
        top = eave; const front = b.name === 'Ski Patrol Summit' ? 0 : longest(p);
        for (const w of parts) { const rp = w.rp || w.p; let sl = gableSlopes(rp, pitch); w.cut.forEach((c, i) => { if (c && !w.rp) sl[i] = 0; }); if (!sl.some((v) => v)) sl = rp.map(() => pitch);
          if (b.name === 'Rentals') { // the photo shows the ridge about a third in from the hill side: short steep west pitch, long east pitch
            const mids = rp.map((q, i) => (q[0] + rp[(i + 1) % rp.length][0]) / 2), sides = sl.map((v, i) => i).filter((i) => sl[i]); const west = sides.reduce((m, i) => (mids[i] < mids[m] ? i : m), sides[0]); sides.forEach((i) => (sl[i] = i === west ? 0.62 : 0.31)); }
          const oh = rp.map((_, i) => (!w.rp && w.cut[i] ? 0 : small ? 0.35 : sl[i] ? 0.6 : 0.45)), h = mass(w.p, rp, sl, oh, base, floor, eave, { ...o, cut: w.cut });
          for (const q of rp) for (const r of rp) top = Math.max(top, h([(q[0] + r[0]) / 2, (q[1] + r[1]) / 2])); }
        const [ww, wh, wg] = s.win || (small ? [0.9, 0.8, 2.6] : [1.1, 1.4, 3.1]);
        p.forEach((a, i) => { const q = p[(i + 1) % p.length], L = dist2(a, q), dr = i === front ? L / 2 : null;
          if (dr != null) door(a, q, dr, floor + 0.1, b.name && !small ? 1.8 : 1, 2.1, house ? K.red : K.timberDk, !!b.name);
          windows(a, q, floor + 1.0, ww, wh, wg, house ? K.white : K.trim, { skip: dr }); if (house) windows(a, q, floor + 3.5, ww, 1.2, wg, K.white);
          if (b.name && !small && L > 3) for (let t = 0, nb = Math.max(1, Math.floor((L - 0.8) / wg)); t <= nb; t++) { const k = t / nb, d = dir2(a, q); M.box(mix(a[0], q[0], k) + d[1] * 0.06, (floor + eave) / 2, mix(a[1], q[1], k) - d[0] * 0.06, d, 0.1, (eave - floor) / 2, 0.09, K.timberDk); } });
        if (s.cross) { const e = front, a = p[e], q = p[(e + 1) % p.length], d = dir2(a, q), L = dist2(a, q), t = L * 0.84, x = a[0] + d[0] * t + d[1] * 0.1, z = a[1] + d[1] * t - d[0] * 0.1, y = floor + 2.15; // plain first-aid cross
          M.box(x, y, z, d, 0.36, 0.36, 0.06, K.white); M.box(x + d[1] * 0.05, y, z - d[0] * 0.05, d, 0.26, 0.09, 0.05, C(0xc22a24)); M.box(x + d[1] * 0.05, y, z - d[0] * 0.05, d, 0.09, 0.26, 0.05, C(0xc22a24)); }
        if (house || b.name === 'Tubing Lodge') { const q = [mix(cx, p[0][0], 0.35), mix(cz, p[0][1], 0.35)]; if (inPoly(q[0], q[1], p)) M.box(q[0], (eave + top + 1) / 2, q[1], dir2(p[0], p[1]), 0.45, (top + 1 - eave) / 2, 0.45, house ? C(0x7a4a3c) : K.stone); }
      }
      debug.buildings.push({ name: b.name, base, lo, top });
      if (b.name) labels.push({ name: b.name.startsWith('Ski Patrol') ? 'Ski Patrol' : b.name, x: cx, y: top + 3, z: cz, kind: 'building' });
    });

    function lodge(b, p, base, floorG) {
      const floor = floorG - 0.1, eave = floor + 6.4, rp = tidy(hull(p), 0.6), sl = rp.map(() => 0.34);
      const h = mass(p, rp, sl, rp.map(() => 1.1), base, floor, eave, { wall: K.timber, roof: K.roof, bare: 0.9, found: K.stone, plinth: 0.9 });
      let top = eave; for (let x = 942; x < 975; x += 0.5) for (let z = 944; z < 975; z += 0.5) if (inPoly(x, z, p)) top = Math.max(top, h([x, z]));
      const hill = (a, q) => (a[0] + q[0]) / 2 < 953 || ((a[1] + q[1]) / 2 > 968 && (a[0] + q[0]) / 2 < 963); // walls that look at the slopes
      p.forEach((a, i) => { const q = p[(i + 1) % p.length], L = dist2(a, q), d = dir2(a, q), nx = d[1], nz = -d[0]; if (L < 2.2) return; const big = hill(a, q), lot = !big && L > 6 && d[0] * -1 < 2;
        if (big) { windows(a, q, floor + 1.0, 2.2, 1.9, 2.6, K.timberDk, { dark: 0.05 }); windows(a, q, floor + 3.7, 2.2, 2.3, 2.6, K.timberDk, { dark: 0.05 }); }
        else { windows(a, q, floor + 1.2, 1.5, 1.4, 2.7, K.trim, { skip: lot ? L / 2 : null }); windows(a, q, floor + 4, 1.5, 1.4, 2.7, K.trim); if (lot) { door(a, q, L / 2, floor + 0.1, 1.9, 2.2, K.timberDk, true); M.box(a[0] + (d[0] * L) / 2 + nx * 0.9, floor + 2.75, a[1] + (d[1] * L) / 2 + nz * 0.9, d, 1.8, 0.1, 0.9, K.timberDk); M.box(a[0] + (d[0] * L) / 2 + nx * 0.9, floor + 2.95, a[1] + (d[1] * L) / 2 + nz * 0.9, d, 1.8, 0.1, 0.9, K.snow); } }
        M.box((a[0] + q[0]) / 2 + nx * 0.1, floor + 3.3, (a[1] + q[1]) / 2 + nz * 0.1, d, L / 2, 0.14, 0.12, K.log); // floor beam
        const n = Math.max(1, Math.floor((L - 0.8) / (big ? 2.6 : 2.7))); for (let t = 0; t <= n; t++) M.box(mix(a[0], q[0], t / n) + nx * 0.08, floor + 3.4, mix(a[1], q[1], t / n) + nz * 0.08, d, 0.13, 2.95, 0.13, K.log); });
      // rooftop units where the aerial shows them, and a stone chimney
      for (const [x, z, s] of [[953.6, 960.7, 1], [963.4, 958.7, 0.7], [968, 965.4, 0.6], [965, 968.2, 0.7], [961, 951.5, 0.6]]) { const y = h([x, z]); M.box(x, y + 0.9, z, dir2(p[0], p[1]), 1.1 * s, 0.9, 0.8 * s, K.galv); M.box(x, y + 1.87, z, dir2(p[0], p[1]), 1.15 * s, 0.07, 0.85 * s, K.snow); }
      const cy = h([949, 961]); M.box(949, (cy + top + 1.4) / 2, 961, dir2([945, 954], [942, 967]), 0.8, (top + 1.4 - cy) / 2, 0.6, K.stone); M.box(949, top + 1.5, 961, dir2([945, 954], [942, 967]), 0.92, 0.12, 0.72, K.concrete);
      // deck on the two walls facing the hill
      const W = [[945, 954], [942, 967], [958, 971]], dk = 5, d0 = dir2(W[0], W[1]), d1 = dir2(W[1], W[2]), o0 = [-d0[1], d0[0]], o1 = [-d1[1], d1[0]], y = floor + 0.35;
      const sx = o0[0] + o1[0], sz = o0[1] + o1[1], k = dk / (1 + o0[0] * o1[0] + o0[1] * o1[1]), O = [[W[0][0] + o0[0] * dk, W[0][1] + o0[1] * dk], [W[1][0] + sx * k, W[1][1] + sz * k], [W[2][0] + o1[0] * dk, W[2][1] + o1[1] * dk]];
      const v = (q, yy) => [q[0], yy, q[1]], sides = [[W[0], O[0], mul([d0[0], 0, d0[1]], -1)], [O[0], O[1], [o0[0], 0, o0[1]]], [O[1], O[2], [o1[0], 0, o1[1]]], [O[2], W[2], [d1[0], 0, d1[1]]]];
      M.face([v(W[0], y), v(O[0], y), v(O[1], y), v(W[1], y)], K.wood, [0, 1, 0]); M.face([v(W[1], y), v(O[1], y), v(O[2], y), v(W[2], y)], K.wood, [0, 1, 0]);
      for (const [a, q, out] of sides) { const g = ground([a, q], Math.min) - 1; M.face([v(a, g), v(q, g), v(q, y), v(a, y)], K.timberDk, out);
        const L = dist2(a, q), d = dir2(a, q), n = Math.max(2, Math.round(L / 1.8)), gap = L > 14 ? Math.floor(n / 2) : -9; // opening for the steps
        for (let t = 0; t <= n; t++) { const c = [mix(a[0], q[0], t / n), mix(a[1], q[1], t / n)]; M.box(c[0], y + 0.55, c[1], d, 0.06, 0.55, 0.06, K.log); if (t < n && t !== gap) { const e = [mix(a[0], q[0], (t + 1) / n), mix(a[1], q[1], (t + 1) / n)]; for (const r of [0.35, 0.7, 1.08]) M.bar(v(c, y + r), v(e, y + r), r > 1 ? 0.12 : 0.05, K.log, 0.06); } 
          if (t === gap) { const m = [mix(a[0], q[0], (t + 0.5) / n), mix(a[1], q[1], (t + 0.5) / n)]; for (let st = 0; st < 6; st++) M.box(m[0] + out[0] * (0.2 + st * 0.35), y - 0.7 - st * 0.18, m[1] + out[2] * (0.2 + st * 0.35), d, L / n / 2 - 0.05, 0.6, 0.18, K.wood); } } }
      for (const [a, d, o, n] of [[W[0], d0, o0, 3], [W[1], d1, o1, 4]]) for (let i = 0; i < n; i++) { const s = 2.6 + i * 3.6, x = a[0] + d[0] * s + o[0] * 2.7, z = a[1] + d[1] * s + o[1] * 2.7; // picnic tables
        M.box(x, y + 0.74, z, o, 0.9, 0.04, 0.38, K.log); M.box(x, y + 0.37, z, o, 0.06, 0.36, 0.3, K.log); for (const e of [-1, 1]) M.box(x + d[0] * e * 0.68, y + 0.44, z + d[1] * e * 0.68, o, 0.9, 0.035, 0.14, K.log); }
      return top;
    }

    // ---------- chairlifts
    const hut = (x, z, d, wall) => { // small operator hut, door side along d
      const q = right2(d), P = [[-1.2, -1], [1.2, -1], [1.2, 1], [-1.2, 1]].map(([u, v]) => [x + d[0] * u + q[0] * v, z + d[1] * u + q[1] * v]), p = tidy(P), lo = ground(p, Math.min), hi = ground(p, Math.max);
      mass(p, p, gableSlopes(p, 0.35), p.map(() => 0.3), lo - 1, hi, hi + 2.4, { wall }); p.forEach((a, i) => windows(a, p[(i + 1) % 4], hi + 1, 1.3, 0.95, 1.95, K.trim, { dark: 0 })); placed.push([x, z, 2.2]);
    };
    const GA = 4.6, HG = GA / 2;
    for (const L of chairs) {
      let pts = L.pts.map((p) => p.slice()); if (G(...pts[0]) > G(...pts[pts.length - 1])) pts.reverse();
      const n = pts.length, seats = +L.seats || 2, along = [0]; for (let i = 1; i < n; i++) along.push(along[i - 1] + dist2(pts[i - 1], pts[i]));
      const dirs = pts.map((p, i) => dir2(pts[Math.max(0, i - 1)], pts[Math.min(n - 1, i + 1)])), rt = dirs.map(right2);
      const side = (i, s) => [pts[i][0] + rt[i][0] * HG * s, pts[i][1] + rt[i][1] * HG * s];
      const gmax = (p) => { let m = -1e9; for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) m = Math.max(m, G(p[0] + a, p[1] + b)); return m; };
      const cap = pts.map((_, i) => 3.8 + 0.34 * Math.min(along[i], along[n - 1] - along[i])), hgt = pts.map((_, i) => Math.min(9.4, cap[i]));
      const Y = pts.map((p, i) => (i === 0 || i === n - 1 ? gmax(p) + 3.4 : G(...p) + hgt[i]));
      const sag = (i) => 0.017 * dist2(pts[i], pts[i + 1]);
      const span = (i, s) => { const a = side(i, s), b = side(i + 1, s), l = dist2(a, b), k = Math.max(2, Math.ceil(l / 4)), r = []; for (let j = 0; j <= k; j++) { const t = j / k; r.push([mix(a[0], b[0], t), mix(Y[i], Y[i + 1], t) - 4 * sag(i) * t * (1 - t), mix(a[1], b[1], t)]); } return r; };
      for (let it = 0; it < 60; it++) { let ok = true; // lift towers until the sagging rope clears the snow
        for (let i = 0; i < n - 1; i++) { const need = i === 0 || i === n - 2 ? 3.3 : 5.3; let m = 1e9; for (const s of [-1, 1]) for (const q of span(i, s)) m = Math.min(m, q[1] - G(q[0], q[2])); if (m < need) { ok = false; for (const j of [i, i + 1]) if (j > 0 && j < n - 1) Y[j] += 0.15; else Y[j] += 0.05; } }
        if (ok) break; }
      const arc = (i, from, to) => { const r = [], d = dirs[i]; for (let k = 0; k <= 6; k++) { const q = mix(from, to, k / 6); r.push([pts[i][0] + (d[0] * Math.sin(q) + rt[i][0] * Math.cos(q)) * HG, Y[i], pts[i][1] + (d[1] * Math.sin(q) + rt[i][1] * Math.cos(q)) * HG]); } return r; };
      const run = (s) => { const r = []; for (let i = 0; i < n - 1; i++) r.push(...span(i, s).slice(i ? 1 : 0)); return r; }, H = Math.PI / 2;
      const up = [...arc(0, -H, 0), ...run(1).slice(1), ...arc(n - 1, 0, H).slice(1)], down = [...arc(n - 1, H, 2 * H), ...run(-1).reverse().slice(1), ...arc(0, 2 * H, 3 * H).slice(1)];
      poly3(up); poly3(down); chairPaths.push({ seats, up, down, spacing: seats === 3 ? 14 : 13, speed: 2.3 });
      debug.lifts.push({ name: L.name, up, down, first: along[1], last: along[n - 1] - along[n - 2], len: along[n - 1], pts });
      const paint = { 'Sundance Triple': K.green, 'Snowdance Double': K.galv, 'Chief Triple': K.steel, 'Wardance Triple': K.green }[L.name] || K.steel;
      for (let i = 1; i < n - 1; i++) { // towers
        const [x, z] = pts[i], g = G(x, z), d = dirs[i], q = rt[i], y = Y[i], D = (u, v, w) => [x + d[0] * u + q[0] * w, v, z + d[1] * u + q[1] * w];
        M.tube([x, g - 1.2, z], [x, g + 0.3, z], 0.62, 0.62, 12, K.concrete); M.tube([x, g + 0.2, z], [x, y + 0.9, z], 0.4, 0.25, 12, paint);
        M.box(x, y - 0.55, z, q, HG + 0.25, 0.15, 0.13, paint); M.bar(D(0, y + 0.9, 0), D(0, y - 0.4, HG), 0.09, paint); M.bar(D(0, y + 0.9, 0), D(0, y - 0.4, -HG), 0.09, paint);
        const prev = Y[i - 1], sl = Math.max(-0.5, Math.min(0.5, (Y[i + 1] - prev) / (along[i + 1] - along[i - 1])));
        for (const s of [-1, 1]) { const w = s * (HG + 0.02); M.bar(D(-1.05, y - 0.32 - sl * 1.05, w - s * 0.14), D(1.05, y - 0.32 + sl * 1.05, w - s * 0.14), 0.05, K.dark, 0.16);
          for (const u of [-0.9, -0.3, 0.3, 0.9]) M.tube(D(u, y - 0.2 + sl * u, w - 0.06), D(u, y - 0.2 + sl * u, w + 0.06), 0.19, 0.19, 8, K.rubber);
          M.box(x + q[0] * s * (HG - 0.55), y - 0.36, z + q[1] * s * (HG - 0.55), d, 1.1, 0.03, 0.2, K.galv); } // catwalk
        for (const s of [-0.2, 0.2]) M.bar(D(-0.46, g + 2.2, s), D(-0.36, y - 0.3, s), 0.04, K.galv); for (let v = g + 2.3; v < y - 0.4; v += 0.45) M.bar(D(-0.44, v, -0.2), D(-0.44, v, 0.2), 0.03, K.galv);
        M.tube([x, g + 0.1, z], [x, g + 2, z], 0.55, 0.52, 10, C(0x2f5fa8)); // crash pad
        placed.push([x, z, 1]); debug.towers.push({ x, z, g, top: y, h: y - g });
      }
      for (const e of [0, n - 1]) { // terminals
        const [x, z] = pts[e], y = Y[e], s = e ? 1 : -1, d = dirs[e], q = rt[e], g = G(x, z), D = (u, v, w) => [x + d[0] * u * s + q[0] * w, v, z + d[1] * u * s + q[1] * w]; // +u points away from the line
        M.wheel([x, y, z], [0, 1, 0], HG, 0.16, K.yellow, 22, 6);
        const foot = (u, w, r, t) => { const c = D(u, 0, w); M.tube([c[0], G(c[0], c[2]) - 1, c[2]], [c[0], t, c[2]], r, r, 12, paint); M.tube([c[0], G(c[0], c[2]) - 1, c[2]], [c[0], G(c[0], c[2]) + 0.3, c[2]], r + 0.25, r + 0.25, 12, K.concrete); };
        foot(0, 0, 0.36, y - 0.3); foot(-4.2, 0, 0.3, y + 0.75); M.box(x - d[0] * s * 1.4, y + 0.6, z - d[1] * s * 1.4, d, 3.6, 0.16, 0.22, paint); M.tube([x, y - 0.3, z], [x, y + 0.7, z], 0.16, 0.16, 8, K.dark);
        M.box(x - d[0] * s * 4.2, y - 0.4, z - d[1] * s * 4.2, q, HG + 0.1, 0.12, 0.12, paint);
        for (const w of [-1, 1]) for (const u of [-0.6, 0, 0.6]) { const c = [x - d[0] * s * 4.2 + q[0] * w * HG + d[0] * u, z - d[1] * s * 4.2 + q[1] * w * HG + d[1] * u]; M.tube([c[0] - q[0] * 0.05, y - 0.19, c[1] - q[1] * 0.05], [c[0] + q[0] * 0.05, y - 0.19, c[1] + q[1] * 0.05], 0.17, 0.17, 8, K.rubber); }
        const dh = !e && driveHouse[L.name];
        if (dh) mass(dh, isConvex(dh) ? dh : tidy(hull(dh)), (isConvex(dh) ? dh : tidy(hull(dh))).map(() => 0.16), dh.map(() => 0.25).slice(0, (isConvex(dh) ? dh : tidy(hull(dh))).length), y + 0.62, y + 0.62, y + 2.7, { wall: C(0xb8492f), plinth: 0.1, found: K.dark }), M.face((isConvex(dh) ? dh : tidy(hull(dh))).map((p) => [p[0], y + 0.64, p[1]]), K.dark, [0, -1, 0]);
        else { const hl = e ? 1.3 : 2.4, c = [x - d[0] * s * (e ? 0.6 : 1.2), z - d[1] * s * (e ? 0.6 : 1.2)], hy = e ? 0.45 : 0.85; M.box(c[0], y + 0.78 + hy, c[1], d, hl, hy, e ? 0.75 : 1.2, e ? paint : K.white); M.box(c[0], y + 0.78 + 2 * hy + 0.1, c[1], d, hl + 0.12, 0.1, (e ? 0.75 : 1.2) + 0.12, K.snow); if (!e) for (const w of [-1, 1]) M.box(c[0] + q[0] * w * 1.2, y + 1.7, c[1] + q[1] * w * 1.2, d, 0.7, 0.4, 0.04, K.dark); }
        // operator hut beside the line, on whichever side is free
        for (const [w, u] of [[-5.6, -3], [5.6, -3], [-5.6, 4], [5.6, 4], [-7, -8], [7, -8]]) { const c = D(u, 0, w); if (nearBuilding(c[0], c[2], 2) || nearPlaced(c[0], c[2], 2) || world.lifts.some((o) => o !== L && lineDist(c[0], c[2], o.pts) < 5) || cls(c[0], c[2]) === 2) continue; hut(c[0], c[2], d, e ? K.log : K.timber); break; }
        placed.push([x, z, 4]);
        if (!e) for (const sd of [1, -1]) { // orange rope maze next to the loading side
          const spots = []; for (let r = 0; r < 5; r++) for (let k = 0; k <= 4; k++) spots.push(D(5.5 - k * 2.5 + 3, 0, sd * (4.2 + r * 1.7)));
          if (spots.some((c) => nearBuilding(c[0], c[2], 0.8) || nearPlaced(c[0], c[2], 0.4) || cls(c[0], c[2]) === 3 || cls(c[0], c[2]) === 2)) { if (sd === 1) continue; if (spots.some((c) => nearBuilding(c[0], c[2], 0.5))) break; }
          for (let r = 0; r < 5; r++) fence(Array.from({ length: 5 }, (_, k) => { const c = D(8.5 - k * 2.5 - (r % 2 ? 1.6 : 0), 0, sd * (4.2 + r * 1.7)); return [c[0], c[2]]; }));
          const m = D(3.5, 0, sd * 7.6); placed.push([m[0], m[2], 6]); break; }
      }
      const m = up[Math.floor(up.length / 2)]; labels.push({ name: L.name, x: m[0], y: m[1] + 4, z: m[2], kind: 'lift' });
    }
    function fence(p) { // bamboo posts with two orange ropes
      p.forEach((a, i) => { const y = G(a[0], a[1]); M.tube([a[0], y - 0.4, a[1]], [a[0], y + 1.15, a[1]], 0.035, 0.035, 5, K.orange); if (i) { const b = p[i - 1], z = G(b[0], b[1]); for (const h of [0.55, 1.02]) M.bar([b[0], z + h, b[1]], [a[0], y + h, a[1]], 0.035, K.orange); } });
    }
    const sample = (pts, step) => { const r = []; for (let i = 0; i < pts.length - 1; i++) { const l = dist2(pts[i], pts[i + 1]), k = Math.max(1, Math.round(l / step)), d = dir2(pts[i], pts[i + 1]); for (let j = 0; j < k + (i === pts.length - 2 ? 1 : 0); j++) r.push({ x: mix(pts[i][0], pts[i + 1][0], j / k), z: mix(pts[i][1], pts[i + 1][1], j / k), d }); } return r; };

    // ---------- magic carpets and rope tows
    for (const L of world.lifts) {
      if (L.type === 'chair_lift') continue;
      let pts = L.pts; if (G(...pts[0]) > G(...pts[pts.length - 1])) pts = pts.slice().reverse();
      if (L.type === 'magic_carpet') {
        const P = sample(pts, 2), hw = 0.42, at = (s, w, y) => { const q = right2(s.d), x = s.x + q[0] * w, z = s.z + q[1] * w; return [x, G(s.x, s.z) + y, z]; };
        for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i], strip = (w0, y0, w1, y1, c, out) => M.face([at(a, w0, y0), at(b, w0, y0), at(b, w1, y1), at(a, w1, y1)], c, out);
          const q = right2(a.d), Q = [q[0], 0, q[1]], U = [0, 1, 0]; strip(-hw, 0.24, hw, 0.24, K.rubber, U);
          for (const s of [-1, 1]) { const o = mul(Q, s); strip(s * hw, 0.24, s * hw, 0.34, K.yellow, mul(o, -1)); strip(s * hw, 0.34, s * (hw + 0.32), 0.34, K.galv, U); strip(s * (hw + 0.32), 0.34, s * (hw + 0.32), -0.6, K.steel, o); }
          if (i % 2) M.face([at(a, -hw, 0.255), at(a, hw, 0.255), add(at(a, hw, 0.255), [a.d[0] * 0.12, 0.01, a.d[1] * 0.12]), add(at(a, -hw, 0.255), [a.d[0] * 0.12, 0.01, a.d[1] * 0.12])], K.galv, U); } // cleats
        for (const [s, k] of [[P[0], -1], [P[P.length - 1], 1]]) M.box(s.x + s.d[0] * k * 0.6, G(s.x, s.z) + 0.05, s.z + s.d[1] * k * 0.6, s.d, 0.7, 0.36, 0.95, K.orange);
        const e = P[P.length - 1], b = P[0]; for (const s of [e, b]) { const q = right2(s.d); for (const w of [-3.4, 3.4]) if (!nearBuilding(s.x, s.z, 9) && clear(s.x + q[0] * w, s.z + q[1] * w, 1.8, 2.6, 1.6)) { hut(s.x + q[0] * w, s.z + q[1] * w, s.d, K.timber); break; } if (P.length < 30) break; }
      } else { // handle tow: hauling rope at waist height, return rope overhead on posts
        const a = pts[0], b = pts[pts.length - 1], d = dir2(a, b), sib = world.lifts.find((o) => o !== L && o.type === 'rope_tow' && lineDist((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, o.pts) < 6);
        let q = right2(d); if (sib) { const m = [(sib.pts[0][0] + sib.pts[1][0] - a[0] - b[0]) / 2, (sib.pts[0][1] + sib.pts[1][1] - a[1] - b[1]) / 2]; if (m[0] * q[0] + m[1] * q[1] > 0) q = mul([q[0], q[1], 0], -1); } // twin tows keep posts on the outside
        const P = sample(pts, 13), low = [], high = [];
        P.forEach((s, i) => { const end = i === 0 || i === P.length - 1, w = end ? 0 : 1.1, x = s.x + q[0] * w, z = s.z + q[1] * w, g = G(x, z), h = end ? 2.2 : 3.1;
          if (end) { for (const k of [-0.7, 0.7]) M.bar([x + q[0] * k, G(x + q[0] * k, z + q[1] * k) - 0.6, z + q[1] * k], [x + q[0] * k * 0.5, g + 2.7, z + q[1] * k * 0.5], 0.16, K.log); M.bar([x - q[0] * 0.6, g + 2.7, z - q[1] * 0.6], [x + q[0] * 0.6, g + 2.7, z + q[1] * 0.6], 0.18, K.log); M.wheel([x, g + 1.55, z], [q[0], 0, q[1]], 0.68, 0.1, K.red, 14, 4); }
          else { M.tube([x, g - 0.8, z], [x, g + 3.4, z], 0.11, 0.09, 8, K.log); M.bar([x, g + 3.2, z], [s.x, g + 3.2, s.z], 0.09, K.steel); M.wheel([s.x, g + h, s.z], [q[0], 0, q[1]], 0.24, 0.07, K.rubber, 8, 0); }
          low.push([s.x, G(s.x, s.z) + 0.9, s.z]); high.push([s.x, G(s.x, s.z) + h, s.z]); placed.push([x, z, 0.6]); });
        poly3(low); poly3(high);
        for (const s of sample(pts, 6).slice(1, -1)) M.bar([s.x, G(s.x, s.z) + 0.9, s.z], [s.x + d[0] * 0.05, G(s.x, s.z) + 0.55, s.z + d[1] * 0.05], 0.05, K.orange); // handles
        for (const w of [2.8, -2.8]) if (!nearLift(a[0] - d[0] * 2 + q[0] * w, a[1] - d[1] * 2 + q[1] * w, 2.4) && clear(a[0] - d[0] * 2 + q[0] * w, a[1] - d[1] * 2 + q[1] * w, 1.6, 0, 1.4)) { hut(a[0] - d[0] * 2 + q[0] * w, a[1] - d[1] * 2 + q[1] * w, d, K.timber); break; }
      }
      const m = sample(pts, 4), c = m[Math.floor(m.length / 2)]; labels.push({ name: L.name, x: c.x, y: G(c.x, c.z) + 5, z: c.z, kind: 'lift' });
    }

    // ---------- trail edges: floodlights, snowmaking, signs
    const ski = world.trails.filter((t) => t.level !== 'sled');
    const nearTrail = (x, z, r) => world.trails.some((t) => lineDist(x, z, t.pts) < r);
    // walk sideways from the centreline to the tree line (or a sensible run width)
    const edgeAt = (s, sd, max, inset) => { const q = right2(s.d); let w = 5; for (; w < max; w += 0.5) { const c = cls(s.x + q[0] * w * sd, s.z + q[1] * w * sd); if (c === 1 || c === 2 || c === 3 || c === 4) break; } const open = w >= max; w -= inset; return { open, x: s.x + q[0] * w * sd, z: s.z + q[1] * w * sd, w, in: [-q[0] * sd, -q[1] * sd] }; };
    const nearTree = (x, z, r) => { const T = engine.trees; for (let i = 0; i < T.length; i += 5) if (Math.abs(T[i] - x) < r && Math.abs(T[i + 2] - z) < r) return true; return false; };
    const spotOK = (e, r) => { const c = cls(e.x, e.z); return c !== 2 && c !== 3 && c !== 4 && clear(e.x, e.z, 3, 6.5, r) && !nearTrail(e.x, e.z, e.open ? 15 : 6.5) && !nearTree(e.x, e.z, 2.2); }; // no tree line found: stay well between runs
    const pole = (e) => { const { x, z } = e, g = G(x, z), h = 10.5 + R() * 1.5, d = e.in, q = right2(d);
      M.tube([x, g - 1.2, z], [x, g + h, z], 0.17, 0.11, 8, K.wood); M.box(x, g + h - 0.35, z, q, 0.95, 0.06, 0.06, K.steel);
      for (const k of [-0.65, 0.65]) { const c = [x + q[0] * k + d[0] * 0.28, g + h - 0.35, z + q[1] * k + d[1] * 0.28], f = unit([d[0], -0.55, d[1]]), s = [q[0], 0, q[1]], u = cross(s, f);
        M.obox(c, mul(f, 0.13), mul(u, 0.24), mul(s, 0.3), K.dark); const o = add(c, f, 0.16); M.face([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => add(add(o, s, 0.26 * i), u, 0.2 * j)), C(0xfff3da), f, 1); }
      lamps.push([x + d[0] * 0.5, g + h - 0.45, z + d[1] * 0.5]); placed.push([x, z, 1]); };
    for (const t of ski) sample(t.pts, 6).forEach((s, i) => { for (const sd of [1, -1]) { if ((i + (sd > 0 ? 0 : 3)) % 2) continue; const e = edgeAt(s, sd, 24, 1.8);
      if (e.w > 5 && spotOK(e, 1.5) && !lamps.some((l) => Math.hypot(l[0] - e.x, l[2] - e.z) < 31) && lamps.length < 86) pole(e); } });
    { const t = world.trails.filter((q) => q.level === 'sled'); for (const k of t) sample(k.pts, 45).forEach((s, i) => { const e = edgeAt(s, i % 2 ? 1 : -1, 24, 1.2); if (e.w > 5 && lamps.length < 90 && spotOK(e, 1.5) && !lamps.some((l) => Math.hypot(l[0] - e.x, l[2] - e.z) < 30)) pole(e); }); }

    const fan = (e) => { const { x, z } = e, g = G(x, z), d = e.in, q = right2(d), f = unit([d[0], 0.55, d[1]]), c = [x, g + 1.75, z]; // fan gun on a sled
      for (const k of [-0.6, 0.6]) M.box(x + q[0] * k, g + 0.12, z + q[1] * k, d, 1.1, 0.07, 0.07, K.dark); M.box(x, g + 0.3, z, d, 0.7, 0.12, 0.62, K.steel); M.box(x - d[0] * 0.5, g + 0.72, z - d[1] * 0.5, d, 0.28, 0.32, 0.4, K.blue); M.tube([x, g + 0.3, z], [x, g + 1.4, z], 0.12, 0.12, 8, K.steel);
      M.tube(add(c, f, -0.65), add(c, f, 0.55), 0.38, 0.46, 14, K.yellow); M.tube(add(c, f, 0.52), add(c, f, 0.62), 0.5, 0.5, 14, K.dark); };
    const lance = (e) => { const { x, z } = e, g = G(x, z), d = e.in, T = [x + d[0] * 3.2, g + 7.4, z + d[1] * 3.2]; // tall lance
      M.tube([x, g - 0.8, z], [x, g + 2, z], 0.1, 0.1, 8, K.blue); M.tube([x - d[0] * 0.5, g + 1.3, z - d[1] * 0.5], T, 0.07, 0.045, 7, K.galv); M.tube(T, add(T, unit([d[0], 0.4, d[1]]), 0.35), 0.13, 0.09, 8, K.dark); };
    const hydrant = (x, z) => { const g = G(x, z); M.tube([x, g - 0.5, z], [x, g + 1.05, z], 0.09, 0.09, 8, K.blue); M.box(x, g + 0.85, z, [1, 0], 0.24, 0.07, 0.07, K.orange); };
    const guns = []; for (const t of ski) if (t.name !== 'Nashoba Trail') sample(t.pts, 8).forEach((s, i) => { if (i % 5 !== 2) return; const sd = Math.floor(i / 5) % 2 ? 1 : -1, e = edgeAt(s, sd, 21, 2); if (e.w < 6.8 || !spotOK(e, 2.5) || guns.length > 44 || guns.some((g) => Math.hypot(g[0] - e.x, g[1] - e.z) < 38)) return;
      (guns.length % 3 === 1 ? fan : lance)(e); const q = s.d; hydrant(e.x - e.in[0] * 0.9 + q[0] * 1.2, e.z - e.in[1] * 0.9 + q[1] * 1.2); guns.push([e.x, e.z]); placed.push([e.x, e.z, 1.5]); });
    debug.guns = guns.length;

    // blank trail signs: board plus difficulty marker, beside each trail head near the summit
    ski.forEach((t) => { const s = sample(t.pts, 3); if (Math.hypot(t.pts[0][0] - 655, t.pts[0][1] - 1140) > 95) return;
      for (const i of [2, 3, 5, 7, 9]) for (const w of [7, -7, 9, -9]) { const c = s[Math.min(i, s.length - 1)], q = right2(c.d), x = c.x + q[0] * w, z = c.z + q[1] * w; if (!clear(x, z, 2, 4, 1.4) || nearTrail(x, z, 4)) continue;
        const g = G(x, z), d = c.d, f = [-d[0], 0, -d[1]], o = [x + f[0] * 0.09, g + 2.05, z + f[2] * 0.09], Q = [q[0], 0, q[1]]; for (const k of [-0.8, 0.8]) M.tube([x + q[0] * k, g - 0.6, z + q[1] * k], [x + q[0] * k, g + 2.5, z + q[1] * k], 0.07, 0.07, 6, K.log);
        M.box(x, g + 2.05, z, q, 1.05, 0.3, 0.05, K.timber); M.box(x, g + 2.4, z, q, 1.1, 0.05, 0.09, K.snow);
        const m = add(o, Q, -0.72), lv = t.level, k = lv === 'novice' ? 10 : 4, a0 = lv === 'intermediate' ? Math.PI / 4 : 0; M.face(Array.from({ length: k }, (_, j) => { const u = a0 + (j / k) * 2 * Math.PI; return add(add(m, Q, 0.2 * Math.cos(u)), [0, 1, 0], 0.2 * Math.sin(u)); }), lv === 'novice' ? K.trailGreen : lv === 'intermediate' ? K.blue : K.black, f);
        M.face([[-0.42, -0.1], [0.85, -0.1], [0.85, 0.1], [-0.42, 0.1]].map(([u, v]) => add(add(o, Q, u), [0, 1, 0], v)), K.trim, f); placed.push([x, z, 1.2]); return; } });

    // ---------- tubing lanes: rounded snow berms following the slope
    const sleds = world.trails.filter((t) => t.level === 'sled');
    sleds.forEach((t, ti) => { let pts = t.pts; if (G(...pts[0]) < G(...pts[pts.length - 1])) pts = pts.slice().reverse(); const P = sample(pts, 3), n = Math.floor(P.length * 0.8);
      for (let k = ti ? -2 : -2; k <= (ti ? 2 : 4); k++) { let prev = null; for (let i = 2; i < n; i++) { const a = P[Math.max(0, i - 3)], b = P[Math.min(P.length - 1, i + 3)], d = dir2([a.x, a.z], [b.x, b.z]), q = right2(d), sgn = ti ? 1 : berms(P[0], q), x = P[i].x + q[0] * k * 4.2 * sgn, z = P[i].z + q[1] * k * 4.2 * sgn;
        if (cls(x, z) === 1 || cls(x, z) === 3 || cls(x, z) === 2 || nearLift(x, z, 3.2) || nearBuilding(x, z, 3)) { prev = null; continue; }
        const prof = [[-0.95, -0.25], [-0.5, 0.4], [0, 0.6], [0.5, 0.4], [0.95, -0.25]].map(([w, h]) => [x + q[0] * w, G(x + q[0] * w, z + q[1] * w) + h, z + q[1] * w]);
        if (prev) for (let j = 0; j < 4; j++) for (const tri of [[prev[j], prof[j], prof[j + 1]], [prev[j], prof[j + 1], prev[j + 1]]]) M.face(tri, K.snow, [0, 1, 0]); prev = prof; } } });
    function berms(p, q) { return lineDist(p.x + q[0] * 9, p.z + q[1] * 9, world.lifts.find((l) => l.name === 'Tubing Carpet West').pts) > lineDist(p.x - q[0] * 9, p.z - q[1] * 9, world.lifts.find((l) => l.name === 'Tubing Carpet West').pts) ? 1 : -1; }

    // ---------- parked cars
    const PAINT = [0xc9ccce, 0xdedfdd, 0x2a2c2f, 0x55595d, 0x7b8085, 0x31435a, 0x5e2424, 0x3b4a3d, 0x8a8172, 0x46637a].map(C), ORDER = [0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 6, 7, 8, 9], tail = C(0x7a1512), head = C(0xd8dcdf);
    function car(x, z, d) {
      const q = right2(d), hl = 2.25, hw = 0.9, H = (u, w) => G(x + d[0] * u + q[0] * w, z + d[1] * u + q[1] * w), F = unit([d[0], (H(1.4, 0) - H(-1.4, 0)) / 2.8, d[1]]), Q = unit([q[0], (H(0, 0.8) - H(0, -0.8)) / 1.6, q[1]]), U = cross(Q, F), o = [x, (H(1.4, 0) + H(-1.4, 0)) / 2 + 0.02, z];
      const suv = R() < 0.55, c = PAINT[ORDER[Math.floor(R() * ORDER.length)]], p = (u, v, w) => add(add(add(o, F, u), U, v), Q, w), belt = suv ? 1.0 : 0.86, top = suv ? 1.68 : 1.42, snowy = R() < 0.45;
      const prism = (A, B, y0, y1, col, sideCol, topCol, wb, wt) => { const lo = [p(A[0], y0, -wb), p(A[1], y0, -wb), p(A[1], y0, wb), p(A[0], y0, wb)], hi = [p(B[0], y1, -wt), p(B[1], y1, -wt), p(B[1], y1, wt), p(B[0], y1, wt)], out = [mul(Q, -1), F, Q, mul(F, -1)]; for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; M.face([lo[i], lo[j], hi[j], hi[i]], sideCol, out[i]); } M.face(hi, topCol, U); };
      prism([-hl, hl], [-hl + 0.05, hl - 0.08], 0.28, belt - 0.12, c, c, c, hw, hw); prism([-hl + 0.05, hl - 0.08], [-hl + 0.15, hl - 0.5], belt - 0.12, belt, c, c, snowy ? K.snow : c, hw, hw - 0.08);
      prism(suv ? [-hl + 0.18, 1.05] : [-1.65, 1.0], suv ? [-hl + 0.5, 0.35] : [-1.0, 0.25], belt, top, c, K.dark, snowy ? K.snow : c, hw - 0.1, hw - 0.25);
      for (const u of [-1.4, 1.4]) for (const s of [-1, 1]) M.tube(p(u, 0.33, s * 0.66), p(u, 0.33, s * 0.92), 0.33, 0.33, 8, K.rubber);
      for (const s of [-1, 1]) for (const [e, col] of [[1, head], [-1, tail]]) M.face([p(e * (hl + 0.012), 0.55, s * 0.5), p(e * (hl + 0.012), 0.55, s * 0.84), p(e * (hl - 0.0), 0.7, s * 0.84), p(e * (hl - 0.0), 0.7, s * 0.5)], col, mul(F, e));
      debug.cars++;
    }
    world.parking.forEach((lot) => { const p = tidy(lot.pts), e = longest(p), d = dir2(p[e], p[(e + 1) % p.length]), q = [-d[1], d[0]], o = p[e]; // rows run parallel to the longest side
      let cx = 0, cz = 0; p.forEach((v) => { cx += v[0] / p.length; cz += v[1] / p.length; }); const fill = Math.hypot(cx - 960, cz - 980) < 150 ? 0.42 : cx < 400 ? 0.12 : cz > 1130 ? 0.1 : 0.13;
      let run = 0, on = false;
      for (let r = 0; r < 12; r++) { const v = 3.6 + Math.floor(r / 2) * 17 + (r % 2 ? 11.8 : 0); // stall, aisle, stall | stall, aisle, stall
        for (let u = 1.5; u < 260; u += 2.75) { const x = o[0] + d[0] * u + q[0] * v, z = o[1] + d[1] * u + q[1] * v; if (run-- <= 0) { on = R() < fill; run = 2 + Math.floor(R() * 7); } if (!on || R() < 0.12) continue;
          let ok = !nearPlaced(x, z, 2.5) && !nearLift(x, z, 5); for (const a of [-2.5, 0, 2.5]) for (const b of [-1.1, 1.1]) { const X = x + q[0] * a + d[0] * b, Z = z + q[1] * a + d[1] * b; if (!inPoly(X, Z, p) || cls(X, Z) !== 3 || nearBuilding(X, Z, 2.2)) ok = false; }
          if (ok && debug.cars < 290) { const j = (R() - 0.5) * 0.05, f = (r % 2 ? 1 : -1) * (R() < 0.2 ? -1 : 1); const D = [q[0] * f + d[0] * j, q[1] * f + d[1] * j], l = Math.hypot(...D); car(x + q[0] * (R() - 0.5) * 0.4, z + q[1] * (R() - 0.5) * 0.4, [D[0] / l, D[1] / l]); } } } });

    // ---------- trail labels
    const seen = {}; for (const t of world.trails) { if (seen[t.name]) continue; seen[t.name] = 1; const s = sample(t.pts, 3), c = s[Math.floor(s.length * 0.5)]; labels.push({ name: t.name, x: c.x, y: G(c.x, c.z) + 6, z: c.z, kind: 'trail', level: t.level }); }

    NV.buildModels.debug = debug;
    const chair2 = chairMesh(2), chair3 = chairMesh(3);
    return { mesh: M.done(), chair: chair3, chair2, chair3, chairPaths, lines: { pos: new Float32Array(lines) }, lamps, labels };
  };
})();
