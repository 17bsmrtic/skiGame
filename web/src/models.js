// Everything man-made: lifts, carpets, tows, buildings, lights, snowmaking, fences, signs, parked cars and labels.
// Positions and footprints come from the world data; heights, roofs and colours are modelled.
//
// ===================== Hand-built places: NV.siteModels[world.id] = [fn(ctx), ...] =====================
// Each fn runs after the ground has been graded for the lift stations and the lifts are laid out, but before any generic building, car, fence
// or sign is made. In a node test: const ctx = NV.modelKit.make(world, engine); fn(ctx); const mesh = ctx.M.done();
// Frame: x east, z south, y up, metres. A 2D point is [x, z]; a heading d is a unit [dx, dz]. A side "across" d is right2(d) (right hand when walking along d).
//   world, engine, site (world.site), W, D, G(x,z) ground height, cls(x,z) surface code
//   M  Builder: M.face([[x,y,z]...], col, out, emi=0) flat convex polygon, `out` = any vector on the outward side | M.box(x,y,z, d, halfLen, halfHeight, halfWidth, col, emi) upright box, x,y,z = CENTRE
//      M.bar([a],[b], width, col, height=width) square bar | M.obox(c, X, Y, Z, col, emi) centre + three half-axis vectors | M.tube(a, b, r0, r1, sides, col, caps=true)
//      M.wheel(c, axis, r, thick, col, n, spokes) | M.loft(rings, col, emi=0, close=false) smooth skin over rings of equal point count (close joins last point to first)
//   K  shared colours (linear rgb): snow steel dark rubber galv green concrete glass trim timber timberDk log stone roof metalRoof orange white cream red yellow blue trailGreen black wood;  C(0xrrggbb) makes one
//   R() seeded random 0..1; rng(seed) makes your own (better: your result then does not depend on others)
//   vectors  add(a,b,s=1) sub dot cross mul unit mix dist2 dir2(a,b) right2(d)
//   polygons  tidy(pts) (clean, positive winding; do this first) area2 inPoly(x,z,p) lineDist(x,z,pts,closed) segDist hull isConvex wings(p) -> [{p,cut}] convex parts, earclip(p) -> triangles of indices, clip(p,f), longest(p) edge index, sample(pts, step) -> [{x,z,d}]
//      ground(p, Math.min | Math.max) lowest / highest ground along the outline
//   mass(foot, rp, slope[], overhang[], base, floor, eave, {wall, roof, trimCol, found, plinth, bare, cut}) -> h(p)   walls on `foot` up to a snow roof pitched over convex `rp`; slope[i] = 0 makes edge i a gable;
//      base = where the walls start (below ground), floor = ground floor, `bare` = metres of roof without snow above the eaves. gableSlopes(rp, s) gives slopes for a plain gable on a 4-corner rp
//   building(footprint, opts) -> {floor, eave, top, parts}  whole generic building (walls, snow roof, windows, door) from a footprint: {storeys, storeyH, pitch, wall, trim, roof, oh, win:[w,h,gap], balcony, chimney, front, doorW, doorCol, bare}
//   flatBlock(footprint, height, {wall, trim, storeys, win, units}) flat snow-covered roof with parapet -> {floor, top}
//   windows(a, b, y0, w, h, gap, trimCol, {skip, dark 0..1 share unlit, panes}) row of windows on wall a->b of a tidy() polygon | door(a, b, s, y, w, h, col, glass) s = metres along a->b
//   hut(x, z, d, wallCol) operator hut | fence([[x,z]...]) orange rope on bamboo | railFence(pts, h, col) timber rail | car(x, z, d) parked car facing d | lotLight(x, z, d, h=8) lamp post (also pushes a lamp)
//   signBoard(x, z, d, w, h, col, y=2) blank board on two posts, seen when coming along d | rackOfSkis(x, z, d, n) | picnicTable(x, y, z, d) | flagPole(x, z, h, col)
//   seg(a,b) / poly3(pts) thin lines (ropes, cables) | lamps.push([x,y,z]) flood of light at night (radius ~50 m) | label(name, x, y, z, kind = 'building', level)
//   claim(b) b = world building object, its name, its index in world.buildings, or a point [x, z] inside it: the generic builder then leaves that footprint alone; returns {name, pts, p: tidy polygon, i} or null
//   solid(shape, kind) shape = [[x,z]...] polygon or {x, z, r}: skiers bump into it. World building footprints are solid already, claimed or not: add only what stands outside them
//   keep(x, z, r) keeps cars, guns, signs, huts and mazes out of that circle | skip.add('maze:<lift>' | 'hut:<lift>' | 'cars' | 'lot:<index>') turns a generic item off
//   clear(x, z, rBuilding, rLift, rPlaced) is this spot free
//   Snowbird only: decks[], movers[], terrainHoles[], interiors[] (push yours; returned as models.*) | claim(b, {solid: false}) also takes the footprint out of the collision bodies (push the real walls to solids)
//      skip.add('cars:road' (row along the road) | 'bridge:bypass') | block(footprint, {storeys, storeyH, wall, band, win, floor, noDoor}) flat-roofed block that follows sloping ground -> {floor, top, lo}
//      Footprints of our own lift stations are taken out of world.buildings first. Lift lines are moved so that they start at the bullwheel. models.tram and models.tunnel are made last: use NV.TRAM
//   lifts[] {name, seats, det (detachable), HG (rope is this far either side of the centre line), pts (bottom to top), Y (rope height at each), d0, d1 (heading uphill at each end), station [bottom, top] housing length,
//      ends: [bottom, top] each {x, z, y (rope), g (ground), d (unit heading from the wheel toward the line), len, half (half width), poly (station footprint)}}
// Returned by NV.buildModels: see CONTRACT.md, plus stations, solids (polygons and circles, each with .kind) and chairs {key: mesh}.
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
    // smooth skin over rings of equal point count; `mid` is a point inside (default: the average)
    loft(rings, col, mid, e = 0, close = false) {
      const m = rings.length, n = rings[0].length, N = rings.map((r) => r.map(() => [0, 0, 0])), cells = [], in3 = Array.isArray(mid) ? mid : mul(rings.flat().reduce((a, p) => add(a, p), [0, 0, 0]), 1 / (m * n));
      for (let i = 1; i < m; i++) for (let j = close ? 0 : 1; j < n; j++) { const k = (j + n - 1) % n, a = rings[i - 1][k], b = rings[i - 1][j], c = rings[i][j], d = rings[i][k]; let u = cross(sub(c, a), sub(d, b)); if (dot(u, sub(mul(add(a, c), 0.5), in3)) < 0) u = mul(u, -1); cells.push([i, j, k]); for (const [x, y] of [[i - 1, k], [i - 1, j], [i, j], [i, k]]) N[x][y] = add(N[x][y], u); }
      const v = this.nv; this.room(m * n, cells.length * 6); rings.forEach((r, i) => r.forEach((p, j) => this.vert(p, unit(N[i][j]), col, e)));
      for (const [i, j, k] of cells) { const q = [v + (i - 1) * n + k, v + (i - 1) * n + j, v + i * n + j, v + i * n + k]; for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) { const A = this.at(q[a]), g = cross(sub(this.at(q[b]), A), sub(this.at(q[c]), A)), f = dot(g, add(add(N[i - 1][k], N[i][j]), add(N[i - 1][j], N[i][k]))) < 0; this.idx[this.ni++] = q[a]; this.idx[this.ni++] = q[f ? c : b]; this.idx[this.ni++] = q[f ? b : c]; } }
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
  function chairMesh(seats, fast = false) {
    const b = new Builder(), w = seats * 0.5 + 0.06, h = w / 2, st = K.galv, pad = C(0x23303c), sy = -2.75;
    if (fast) { // detachable grip with its spring and running wheels, and a heavier hanger
      b.obox([0, 0.02, 0], [0.09, 0, 0], [0, 0.11, 0], [0, 0, 0.3], K.dark); b.obox([0.13, 0.06, 0], [0.06, 0, 0], [0, 0.06, 0], [0, 0, 0.24], K.galv); for (const z of [-0.2, 0.2]) b.tube([-0.16, 0.13, z], [-0.05, 0.13, z], 0.07, 0.07, 8, K.rubber);
      b.bar([0, -0.02, -0.02], [0, -0.8, -0.34], 0.1, st); b.bar([0, -0.77, -0.33], [0, -1.35, -0.32], 0.1, st); for (const s of [-1, 1]) b.bar([0, -1.0, -0.33], [s * h * 0.55, -1.38, -0.32], 0.05, st);
    } else { b.obox([0, 0, 0], [0.07, 0, 0], [0, 0.09, 0], [0, 0, 0.2], K.dark);
    b.bar([0, 0, 0], [0, -0.75, -0.32], 0.07, st); b.bar([0, -0.72, -0.31], [0, -1.35, -0.32], 0.07, st); }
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

  // ---------- what differs per mountain and is not in world.site
  const VARIANT = {
    nashoba: { plain: true, cars: 290, stallRun: 260, rows: 12, fill: (cx, cz) => (Math.hypot(cx - 960, cz - 980) < 150 ? 0.42 : cx < 400 ? 0.12 : cz > 1130 ? 0.1 : 0.13), noGuns: ['Nashoba Trail'], guns: 44, gunGap: 38, signs: (t) => Math.hypot(t.pts[0][0] - 655, t.pts[0][1] - 1140) <= 95,
      labelOf: (n) => (n.startsWith('Ski Patrol') ? 'Ski Patrol' : n) },
    attitash: { cars: 460, stallRun: 520, rows: 14, fill: (cx, cz, A) => (A > 9000 ? 0.36 : 0.3), noGuns: [], guns: 96, gunGap: 78, signs: (t) => !!t.name, labelOf: (n) => (n[0] === '#' ? '' : n) }, // the numbered condominium blocks go without a label
    // Snowbird: steep ground, real tower places, flat roofs. Seen in photos (liftblog.com, 2015-2026): blue housings with dark glass, galvanised towers with a lifting frame, red-brown flat-roofed huts, a white belt with red lines at Wilbere. ends = metres from the mapped line end out to the bullwheel (the map stops at the mouth or the middle of the housing: photo and mapped station footprints)
    snowbird: { steep: true, cars: 460, stallRun: 420, rows: 14, fill: () => 0.42, noGuns: [], guns: 11, gunGap: 90, signs: (t) => !!t.name, labelOf: (n) => (/station|express|^aerial tram$|^little cloud$|^collins$|^yurt$/i.test(n) ? '' : n),
      ends: { Gadzoom: [8, 0], 'Gad 2': [9, 0], Peruvian: [8, 0], 'Little Cloud': [12.5, 12.5], 'Mineral Basin': [13, 10.5], Baldy: [11.5, 10.5] }, wide: ['Peruvian', 'Little Cloud'], housed: ['Wilbere', 'Chickadee'], long: { Peruvian: 20 } },
  };

  // ---------- builders and queries for one mountain: the ctx of the header
  function makeKit(world, engine) {
    const more = ((NV.sites || {})[world.id] || {}).extra; // houses and trees the map data lacks, once per world
    if (more && !world.extra) { world.extra = true; const E = engine, r = rng(515), o = [], old = E.trees;
      for (const pts of more.houses) world.buildings.push({ name: '', kind: 'house', pts });
      for (let i = 0; i < more.trees.length; i += 2) { const x = more.trees[i] + r() - 0.5, z = more.trees[i + 1] + r() - 0.5, q = r(), type = q < 0.42 ? 1 : q < 0.6 ? 2 : q < 0.9 ? 0 : 3; o.push(x, E.heightAt(x, z) - 0.15, z, 9 + 7 * r() + (type === 1 ? 2.5 : 0), type);
        for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const k = (Math.round(z) + b) * E.W + Math.round(x) + a; if (a * a + b * b < 11 && (E.cls[k] === 5 || E.cls[k] === 0)) E.cls[k] = 1; } } // woods, not a groomed run
      E.trees = new Float32Array(old.length + o.length); E.trees.set(old); E.trees.set(o, old.length); }
    const id = world.id || 'nashoba', site = world.site || {}, vr = VARIANT[id] || VARIANT.attitash, plain = !!vr.plain, W = engine.W || 2000, D = engine.D || 2000;
    const steep = !!vr.steep, M = new Builder(), lines = [], lamps = [], labels = [], solids = [], G = engine.heightAt, R = rng(20241), skip = new Set();
    if (steep && !world.laidOut) { world.laidOut = true; // once per world: real line ends, towers only where there are towers, no footprints on our own stations
      for (const l of world.lifts) { if (l.type !== 'chair_lift') continue; let p = l.pts; const e = vr.ends[l.name] || [0, 0];
        const m = p.length - 1, a = dir2(p[1], p[0]), b = dir2(p[m - 1], p[m]); p[0] = [p[0][0] + a[0] * e[0], p[0][1] + a[1] * e[0]]; p[m] = [p[m][0] + b[0] * e[1], p[m][1] + b[1] * e[1]];
        const near = (site.lifts || {})[l.name] && site.lifts[l.name].detachable ? 14.5 : 6; l.pts = p.filter((q, i) => i === 0 || i === m || (dist2(q, p[0]) > near && dist2(q, p[m]) > near)); }
      const own = world.lifts.filter((l) => l.type !== 'magic_carpet' && l.type !== 'tunnel').flatMap((l) => [l.pts[0], l.pts[l.pts.length - 1]]);
      world.buildings = world.buildings.filter((b) => b.kind !== 'station' || !own.some((q) => inPoly(q[0], q[1], b.pts) || lineDist(q[0], q[1], b.pts, true) < 9)); }
    const cls = (x, z) => engine.cls[Math.max(0, Math.min(D - 1, Math.round(z))) * W + Math.max(0, Math.min(W - 1, Math.round(x)))];
    const debug = { towers: [], spans: [], cars: 0, guns: 0, buildings: [], lifts: [] };
    const seg = (a, b) => lines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    const poly3 = (p) => { for (let i = 1; i < p.length; i++) seg(p[i - 1], p[i]); };
    const placed = []; // [x, z, r]
    const keep = (x, z, r) => placed.push([x, z, r]);
    const solid = (s, kind = 'thing') => { s = Array.isArray(s) ? s.map((q) => [q[0], q[1]]) : { ...s }; s.kind = kind; solids.push(s); return s; };
    const label = (name, x, y, z, kind = 'building', level) => labels.push(level ? { name, x, y, z, kind, level } : { name, x, y, z, kind });
    const bounds = (p) => { const b = [1e9, 1e9, -1e9, -1e9]; for (const q of p) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); } return b; };
    const nearBox = (x, z, b, r) => x > b[0] - r && z > b[1] - r && x < b[2] + r && z < b[3] + r;
    const blds = world.buildings.map((b, i) => ({ name: b.name, raw: b.pts, p: tidy(b.pts), i, src: b })); for (const b of blds) b.bb = bounds(b.p);
    const lbb = world.lifts.map((l) => bounds(l.pts)), tbb = world.trails.map((t) => bounds(t.pts));
    const nearBuilding = (x, z, r) => blds.some((b) => nearBox(x, z, b.bb, r) && (inPoly(x, z, b.p) || lineDist(x, z, b.p, true) < r));
    const nearLift = (x, z, r) => world.lifts.some((l, i) => nearBox(x, z, lbb[i], r) && lineDist(x, z, l.pts) < r);
    const nearTrail = (x, z, r, but) => world.trails.some((t, i) => t !== but && nearBox(x, z, tbb[i], r) && lineDist(x, z, t.pts) < r);
    const nearPlaced = (x, z, r) => placed.some((q) => Math.hypot(x - q[0], z - q[1]) < r + q[2]);
    const lanes = [], inLane = (x, z, r) => lanes.some((p) => lineDist(x, z, p) < r); // Snowbird: ways that stay free: off the chairs, onto the chairs, belts, tunnel mouths
    const clear = (x, z, rb, rl, rp) => x > 5 && z > 5 && x < W - 6 && z < D - 6 && !nearBuilding(x, z, rb) && !nearLift(x, z, rl) && !nearPlaced(x, z, rp) && !(steep && inLane(x, z, 3.6 + rp));
    const ground = (p, f) => { let v = G(p[0][0], p[0][1]); for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; for (let t = 0; t < 1; t += 0.2) v = f(v, G(mix(a[0], b[0], t), mix(a[1], b[1], t))); } return v; };
    let grid = null; // trees by 10 m cell
    const treesIn = (x, z, r, f) => { const T = engine.trees, n = Math.ceil(W / 10); if (!grid) { grid = new Map(); for (let i = 0; i < T.length; i += 5) { const k = Math.floor(T[i + 2] / 10) * n + Math.floor(T[i] / 10); const g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]); } }
      for (let j = Math.floor((z - r) / 10); j <= Math.floor((z + r) / 10); j++) for (let i = Math.floor((x - r) / 10); i <= Math.floor((x + r) / 10); i++) for (const k of grid.get(j * n + i) || []) if (Math.abs(T[k] - x) < r && Math.abs(T[k + 2] - z) < r && f(k)) return true; return false; };
    const nearTree = (x, z, r) => treesIn(x, z, r, () => true);
    const claimed = new Set(), cen = (p) => p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]);
    const claim = (b, o) => { const f = blds.find((q) => q.src === b || q.i === b || (typeof b === 'string' && q.name === b) || (Array.isArray(b) && inPoly(b[0], b[1], q.p))); if (!f) return null; claimed.add(f.i); if (o && o.solid === false) f.src.solid = false; return { name: f.name, pts: f.raw, p: f.p, i: f.i }; };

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

    const chimney = (x, z, h, top, d, col) => M.box(x, (h([x, z]) + top) / 2, z, d, 0.5, (top - h([x, z])) / 2 + 0.3, 0.42, col);

    // whole building from a footprint; see the header
    function building(foot, o = {}) {
      const p = tidy(foot), A = area2(p), lo = ground(p, Math.min), hi = ground(p, Math.max), st = o.storeys || 1, sh = o.storeyH || 2.75, floor = o.floor ?? Math.max(hi - 0.15, lo), eave = floor + st * sh + 0.35, pitch = o.pitch || 0.6, ob = o.oh ?? 0.7;
      const cut0 = p.map(() => false), rect = tidy(p, 0.9), parts = isConvex(p) ? [{ p, cut: cut0, rp: rect.length === 4 ? rect : undefined }] : A / area2(hull(p)) > 0.88 ? [{ p, cut: cut0, rp: tidy(hull(p), 1.2) }] : wings(p).map((w) => { const t = tidy(w.p, 0.6); return w.cut.some((c) => c) || t.length !== 4 ? w : { ...w, rp: t }; });
      let top = eave, hMax = null, area = 0; const wall = o.wall || K.timber, trim = o.trim || K.trim;
      for (const w of parts) { const rp = w.rp || w.p, n = rp.length; let sl;
        if (w.rp && n === 4) sl = gableSlopes(rp, pitch);
        else { // roof planes along the long sides, gables on the ends and where a wing joins its neighbour
          let e = 0, l = 0, both = 0; const cutAt = (i) => !w.rp && w.cut[i]; rp.forEach((a, i) => { const L = dist2(a, rp[(i + 1) % n]); if (!cutAt(i) && L > l) { l = L; e = i; } }); const d = dir2(rp[e], rp[(e + 1) % n]);
          sl = rp.map((a, i) => { const f = dir2(a, rp[(i + 1) % n]), k = f[0] * d[0] + f[1] * d[1]; if (cutAt(i) || Math.abs(k) < 0.8) return 0; both |= k > 0 ? 1 : 2; return pitch; }); if (both < 3) sl = rp.map((_, i) => (cutAt(i) ? 0 : pitch)); }
        if (!sl.some((v) => v)) sl = rp.map(() => pitch);
        const h = mass(w.p, rp, sl, rp.map((_, i) => (!w.rp && w.cut[i] ? 0 : sl[i] ? ob : ob * 0.8)), lo - 1.5, floor, eave, { wall, roof: o.roof || K.roof, trimCol: o.trimCol || K.timberDk, bare: o.bare ?? 0.5, found: o.found, plinth: o.plinth, cut: w.cut });
        for (const q of rp) for (const r of rp) top = Math.max(top, h([(q[0] + r[0]) / 2, (q[1] + r[1]) / 2])); const a = area2(w.p); if (a > area) { area = a; hMax = { h, c: cen(rp), d: dir2(rp[0], rp[1]) }; } }
      const [ww, wh, wg] = o.win || [1.1, 1.3, 3.1], front = o.front ?? longest(p); let back = -1, bl = 5;
      if (o.balcony) p.forEach((a, i) => { const q = p[(i + 1) % p.length], L = dist2(a, q); if (i !== front && L > bl) { bl = L; back = i; } });
      p.forEach((a, i) => { const q = p[(i + 1) % p.length], L = dist2(a, q), dr = i === front ? L / 2 : null, d = dir2(a, q), nx = d[1], nz = -d[0];
        if (dr != null) door(a, q, dr, floor + 0.1, o.doorW || 1, 2.1, o.doorCol || K.red, o.doorW > 1.4);
        for (let s = 0; s < st; s++) windows(a, q, floor + 0.95 + s * sh, ww, wh, wg, trim, { skip: s ? null : dr, dark: o.dark ?? 0.45, panes: 1 });
        if (i === back) for (let s = 1; s < Math.min(st, 3); s++) { const y = floor + s * sh + 0.1, m = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], hl = L / 2 - 0.4; // balcony
          M.box(m[0] + nx * 0.85, y, m[1] + nz * 0.85, d, hl, 0.09, 0.85, K.log); M.box(m[0] + nx * 0.85, y + 0.17, m[1] + nz * 0.85, d, hl - 0.1, 0.08, 0.75, K.snow); M.box(m[0] + nx * 1.66, y + 1.05, m[1] + nz * 1.66, d, hl, 0.05, 0.05, K.log); M.box(m[0] + nx * 1.66, y + 0.6, m[1] + nz * 1.66, d, hl, 0.05, 0.03, K.log);
          const k = Math.max(1, Math.round((hl * 2) / 3)); for (let t = 0; t <= k; t++) { const u = -hl + (2 * hl * t) / k; const g = s === 1 ? G(m[0] + d[0] * u + nx * 1.6, m[1] + d[1] * u + nz * 1.6) - 0.5 : y; M.box(m[0] + d[0] * u + nx * 1.6, (g + y + 1.05) / 2, m[1] + d[1] * u + nz * 1.6, d, 0.07, (y + 1.05 - g) / 2, 0.07, K.log); } } });
      if (o.chimney && hMax) { const c = hMax.c, d = hMax.d; if (inPoly(c[0] + d[0] * 1.6, c[1] + d[1] * 1.6, p)) chimney(c[0] + d[0] * 1.6 + d[1] * 0.9, c[1] + d[1] * 1.6 - d[0] * 0.9, hMax.h, top + 1.1, d, o.chimney === true ? C(0x7a4a3c) : o.chimney); }
      return { floor, eave, top, parts, lo };
    }
    // flat roof with parapet
    function flatBlock(foot, height, o = {}) {
      const p = tidy(foot), lo = ground(p, Math.min), floor = o.floor ?? Math.max(ground(p, Math.max) - 0.15, lo), H = floor + height, top = H + 0.6, st = o.storeys || 1, w3 = (r, y, k = 0, out) => [r[0] - out[0] * k, y, r[1] - out[2] * k], wall = o.wall || C(0xa9a59c);
      p.forEach((a, i) => { const q = p[(i + 1) % p.length], d = dir2(a, q), out = [d[1], 0, -d[0]], v = (r, y, k) => w3(r, y, k, out);
        M.face([v(a, lo - 1.5), v(q, lo - 1.5), v(q, top), v(a, top)], wall, out); M.face([v(a, H, 0.35), v(q, H, 0.35), v(q, top, 0.35), v(a, top, 0.35)], wall, mul(out, -1)); M.face([v(a, top), v(q, top), v(q, top, 0.35), v(a, top, 0.35)], K.snow, [0, 1, 0]);
        const [ww, wh, wg] = o.win || [1.6, 1.3, 3.4]; for (let s = 0; s < st; s++) windows(a, q, floor + 1 + (s * height) / st, ww, wh, wg, o.trim || K.dark, { dark: o.dark ?? 0.3 }); });
      for (const t of earclip(p)) M.face(t.map((k) => [p[k][0], H + 0.15, p[k][1]]), K.snow, [0, 1, 0]);
      const c = cen(p), e = longest(p), d = dir2(p[e], p[(e + 1) % p.length]); for (let k = 0; k < (o.units || 0); k++) { const x = c[0] + (R() - 0.5) * 24, z = c[1] + (R() - 0.5) * 24; if (inPoly(x, z, p) && lineDist(x, z, p, true) > 2.5) M.box(x, H + 0.8, z, d, 1.3, 0.7, 0.9, K.galv); }
      return { floor, top, lo };
    }

    // flat-roofed block of concrete or wood that follows sloping ground: windows only where the wall stands clear of the snow (Snowbird)
    function block(foot, o = {}) {
      const p = tidy(foot), lo = ground(p, Math.min), hi = ground(p, Math.max), st = o.storeys || 2, sh = o.storeyH || 3, floor = o.floor ?? (hi - lo > 2.5 ? mix(lo, hi, 0.6) : Math.max(hi - 0.15, lo)), H = floor + st * sh, top = H + 0.5, wall = o.wall || C(0x9a9890), band = o.band || C(0xb4b1a8), glass = o.win || [1.9, 1.45, 2.7], n = p.length;
      let di = -1, dl = 3; p.forEach((a, i) => { const q = p[(i + 1) % n], L = dist2(a, q), g = G((a[0] + q[0]) / 2, (a[1] + q[1]) / 2); if (L > dl && Math.abs(g - floor) < 0.7) { dl = L; di = i; } });
      p.forEach((a, i) => { const q = p[(i + 1) % n], L = dist2(a, q), d = dir2(a, q), out = [d[1], 0, -d[0]], v = (c, y, k = 0) => [c[0] - out[0] * k, y, c[1] - out[2] * k], m = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], g = Math.max(G(...a), G(...q), G(...m));
        M.face([v(a, lo - 1.5), v(q, lo - 1.5), v(q, top), v(a, top)], wall, out); M.face([v(a, H, 0.35), v(q, H, 0.35), v(q, top, 0.35), v(a, top, 0.35)], wall, mul(out, -1)); M.face([v(a, top), v(q, top), v(q, top, 0.35), v(a, top, 0.35)], K.snow, [0, 1, 0]);
        if (L < 1.5) return; const low = Math.ceil((lo - floor) / sh); // floors below the main one show on the downhill side
        for (let k = low; k <= st; k++) { const y = floor + k * sh; if (y > g + 0.6 || k === st) M.box(m[0] + out[0] * 0.06, y - 0.1, m[1] + out[2] * 0.06, d, L / 2, k === st ? 0.22 : 0.14, 0.1, band); if (k < st && y + 0.75 > g) windows(a, q, y + 0.95, glass[0], glass[1], glass[2], o.trim || K.dark, { dark: o.dark ?? 0.4, skip: i === di && k === 0 && !o.noDoor ? L / 2 : null }); }
        if (i === di && !o.noDoor) door(a, q, L / 2, floor, o.doorW || 1.8, 2.2, K.dark, true); });
      for (const t of earclip(p)) M.face(t.map((k) => [p[k][0], H + 0.2, p[k][1]]), K.snow, [0, 1, 0]);
      return { floor, top, lo };
    }

    const hut = (x, z, d, wall) => { // small operator hut, door side along d
      if (steep) { const red = C(0x7d3f28), q2 = right2(d), F = [[-1.9, -1.35], [1.9, -1.35], [1.9, 1.35], [-1.9, 1.35]].map(([u, v]) => [x + d[0] * u + q2[0] * v, z + d[1] * u + q2[1] * v]), p2 = tidy(F), g0 = ground(p2, Math.min), g1 = ground(p2, Math.max) + 0.2; // red-brown boards, flat roof, concrete foot, as at every station (photos)
        M.box(x, (g0 - 1 + g1) / 2, z, d, 1.85, (g1 - g0 + 1) / 2, 1.3, K.concrete); M.box(x, g1 + 1.25, z, d, 1.9, 1.25, 1.35, red); M.box(x, g1 + 2.62, z, d, 2.2, 0.16, 1.65, C(0x5f2d1c)); M.box(x, g1 + 2.85, z, d, 2.15, 0.09, 1.6, K.snow); p2.forEach((a, i) => windows(a, p2[(i + 1) % 4], g1 + 1.05, 1.1, 1.0, 1.35, K.timberDk, { dark: 0 })); placed.push([x, z, 2.7]); solid(p2, 'hut'); return; }
      const q = right2(d), P = [[-1.2, -1], [1.2, -1], [1.2, 1], [-1.2, 1]].map(([u, v]) => [x + d[0] * u + q[0] * v, z + d[1] * u + q[1] * v]), p = tidy(P), lo = ground(p, Math.min), hi = ground(p, Math.max);
      mass(p, p, gableSlopes(p, 0.35), p.map(() => 0.3), lo - 1, hi, hi + 2.4, { wall }); p.forEach((a, i) => windows(a, p[(i + 1) % 4], hi + 1, 1.3, 0.95, 1.95, K.trim, { dark: 0 })); placed.push([x, z, 2.2]); solid(p, 'hut');
    };
    function fence(p) { // bamboo posts with two orange ropes
      p.forEach((a, i) => { const y = G(a[0], a[1]); M.tube([a[0], y - 0.4, a[1]], [a[0], y + 1.15, a[1]], 0.035, 0.035, 5, K.orange); if (i) { const b = p[i - 1], z = G(b[0], b[1]); for (const h of [0.55, 1.02]) M.bar([b[0], z + h, b[1]], [a[0], y + h, a[1]], 0.035, K.orange); } });
      solids.push(Object.assign(p.map((q) => [q[0], q[1]]), { kind: 'fence', line: true }));
    }
    const sample = (pts, step) => { const r = []; for (let i = 0; i < pts.length - 1; i++) { const l = dist2(pts[i], pts[i + 1]), k = Math.max(1, Math.round(l / step)), d = dir2(pts[i], pts[i + 1]); for (let j = 0; j < k + (i === pts.length - 2 ? 1 : 0); j++) r.push({ x: mix(pts[i][0], pts[i + 1][0], j / k), z: mix(pts[i][1], pts[i + 1][1], j / k), d }); } return r; };
    const railFence = (pts, h = 1.05, col = K.log) => { const P = sample(pts, 2.4); P.forEach((s, i) => { const y = G(s.x, s.z); M.box(s.x, y + h / 2 - 0.2, s.z, s.d, 0.06, h / 2 + 0.2, 0.06, col); if (i) { const b = P[i - 1], g = G(b.x, b.z); for (const k of [0.5, 0.95]) M.bar([b.x, g + h * k, b.z], [s.x, y + h * k, s.z], 0.05, col, 0.11); } }); };
    const signBoard = (x, z, d, w, h, col, y = 2) => { const q = right2(d), g = G(x, z); for (const k of [-0.42, 0.42]) M.tube([x + q[0] * k * w, g - 0.6, z + q[1] * k * w], [x + q[0] * k * w, g + y + h, z + q[1] * k * w], 0.06, 0.06, 6, K.log); M.box(x - d[0] * 0.09, g + y + h / 2, z - d[1] * 0.09, q, w / 2, h / 2, 0.04, col); M.box(x, g + y + h + 0.05, z, q, w / 2 + 0.05, 0.05, 0.1, K.snow); };
    const lotLight = (x, z, d, h = 8) => { const g = G(x, z); M.tube([x, g - 0.8, z], [x, g + h, z], 0.11, 0.07, 7, K.steel); M.bar([x, g + h - 0.1, z], [x + d[0] * 1.3, g + h, z + d[1] * 1.3], 0.07, K.steel); M.box(x + d[0] * 1.4, g + h, z + d[1] * 1.4, d, 0.35, 0.07, 0.16, K.dark); M.face([[-0.3, -0.13], [0.3, -0.13], [0.3, 0.13], [-0.3, 0.13]].map(([u, w]) => [x + d[0] * (1.4 + u) - d[1] * w, g + h - 0.09, z + d[1] * (1.4 + u) + d[0] * w]), C(0xfff3da), [0, -1, 0], 1); lamps.push([x + d[0] * 1.4, g + h - 0.2, z + d[1] * 1.4]); keep(x, z, 1); solid({ x, z, r: 0.15 }, 'pole'); };
    const picnicTable = (x, y, z, d) => { const q = right2(d); M.box(x, y + 0.74, z, d, 0.9, 0.04, 0.38, K.log); M.box(x, y + 0.37, z, d, 0.06, 0.36, 0.3, K.log); for (const e of [-1, 1]) M.box(x + q[0] * e * 0.68, y + 0.44, z + q[1] * e * 0.68, d, 0.9, 0.035, 0.14, K.log); };
    const flagPole = (x, z, h, col = K.red) => { const g = G(x, z); M.tube([x, g - 0.5, z], [x, g + h, z], 0.06, 0.035, 7, K.white); M.obox([x + 0.75, g + h - 0.55, z + 0.05], [0.72, -0.06, 0.08], [0, 0.45, 0], [0, 0, 0.012], col); };
    const SKI = [0x2f6fb5, 0xc8352b, 0xe0b32a, 0x222428, 0xdcdfe2, 0x3d8f57, 0xd96a22, 0x6a4a9c].map(C);
    const rackOfSkis = (x, z, d, n = 8) => { const q = right2(d), l = n * 0.13 + 0.2, g = G(x, z); for (const s of [-1, 1]) M.box(x + d[0] * s * l, g + 0.5, z + d[1] * s * l, d, 0.05, 0.62, 0.3, K.log); M.box(x, g + 1, z, d, l, 0.05, 0.05, K.log); M.box(x, g + 0.35, z, d, l, 0.05, 0.05, K.log);
      for (let i = 0; i < n; i++) { if (R() < 0.2) continue; const u = -l + 0.25 + i * 0.26, s = i % 2 ? 1 : -1, c = SKI[Math.floor(R() * SKI.length)], X = x + d[0] * u, Z = z + d[1] * u; for (const k of [-0.05, 0.05]) M.bar([X + d[0] * k + q[0] * s * 0.5, g + 0.03, Z + d[1] * k + q[1] * s * 0.5], [X + d[0] * k + q[0] * s * 0.05, g + 1.72, Z + d[1] * k + q[1] * s * 0.05], 0.085, c, 0.03); } };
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
      debug.cars++; solid([[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([u, w]) => [x + d[0] * u + q[0] * w, z + d[1] * u + q[1] * w]), 'car');
    }

    // ---------- lift layout
    // Ropes and heights are solved here so that hand-built places can stand around the stations. lifts[] is described in the header.
    const chairs = world.lifts.filter((l) => l.type === 'chair_lift'), lifts = [];
    const drop = (x, z) => { let m = -1e9; for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) m = Math.max(m, G(x + a, z + b)); return m; };
    // Stations stand on graded ground, as at the real place: level the terrain in a strip and ease it back into the slope. Trees nearby follow.
    function grade(x, z, d, y, back, front, half, ease) {
      const r = Math.hypot(Math.max(back, front) + ease, half + ease), T = engine.trees, H = engine.heights;
      const pull = (X, Z) => { const u = (X - x) * d[0] + (Z - z) * d[1], w = Math.abs(-(X - x) * d[1] + (Z - z) * d[0]), o = Math.hypot(Math.max(0, u - front, -back - u), Math.max(0, w - half)); if (o >= ease) return 0; const t = 1 - o / ease; return t * t * (3 - 2 * t); };
      for (let j = Math.max(0, Math.floor(z - r)); j <= Math.min(D - 1, z + r); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(W - 1, x + r); i++) { const k = pull(i, j); if (k > 0) H[j * W + i] += (y - H[j * W + i]) * k; }
      treesIn(x, z, r, (k) => { if (pull(T[k], T[k + 2]) > 0) T[k + 1] = G(T[k], T[k + 2]) - 0.15; return false; });
    }
    // cut the bank in front of a station back to a shallow dip and a ramp, so that the chairs can leave at a gentle angle with skis off the snow
    function ramp(x, z, d, y, from, len, grade, half, ease) {
      const H = engine.heights, r = from + len + ease, q = right2(d), cut = (X, Z, h) => { const u = (X - x) * d[0] + (Z - z) * d[1], w = Math.max(0, Math.abs((X - x) * q[0] + (Z - z) * q[1]) - half), e = Math.hypot(w, Math.max(0, u - from - len)); if (u < from || e >= ease) return h; const top = y + Math.max(-0.8, 0.2 * (from - u)) + grade * Math.max(0, u - from - 7), k = 1 - e / ease; return h > top ? h + (top - h) * k * k * (3 - 2 * k) : h; };
      for (let j = Math.max(0, Math.floor(z - r)); j <= Math.min(D - 1, z + r); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(W - 1, x + r); i++) { const k = j * W + i; H[k] = cut(i, j, H[k]); }
      treesIn(x, z, r, (k) => { T1[k + 1] = G(T1[k], T1[k + 2]) - 0.15; return false; });
    }
    const T1 = engine.trees;
    if (!plain) for (const A of chairs) for (const B of chairs) if (A !== B && A.pts.length > B.pts.length) for (let i = 1; i < B.pts.length; i++) for (let j = 1; j < A.pts.length; j++) {
      // Two lifts cross. The mapped tower of the upper one would touch the chairs below by a hair: slide it along its own line until it stands midway between the ropes of the lower one.
      const [a, b, c, e] = [A.pts[j - 1], A.pts[j], B.pts[i - 1], B.pts[i]], X = (b[0] - a[0]) * (e[1] - c[1]) - (b[1] - a[1]) * (e[0] - c[0]), t = ((c[0] - a[0]) * (e[1] - c[1]) - (c[1] - a[1]) * (e[0] - c[0])) / X, u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / X;
      if (!(t >= 0 && t <= 1 && u >= 0 && u <= 1)) continue; const q = [mix(a[0], b[0], t), mix(a[1], b[1], t)], k = dist2(a, q) < dist2(b, q) ? j - 1 : j;
      if (k > 0 && k < A.pts.length - 1 && dist2(A.pts[k], q) < 14) A.pts[k] = q; }
    const laid = []; // rope points of finished lifts, for the ones that pass above
    for (const L of plain ? chairs : chairs.slice().sort((a, b) => a.pts.length - b.pts.length)) {
      let pts = L.pts.map((p) => p.slice()); if (G(...pts[0]) > G(...pts[pts.length - 1])) pts.reverse();
      const cfg = (site.lifts || {})[L.name] || {}, n = pts.length, seats = +L.seats || 2, det = !!cfg.detachable, HG = plain ? 2.3 : steep && vr.wide.includes(L.name) ? 3.6 : det ? 3.05 : seats > 3 ? 2.6 : 2.3, along = [0]; for (let i = 1; i < n; i++) along.push(along[i - 1] + dist2(pts[i - 1], pts[i]));
      const dirs = pts.map((p, i) => dir2(pts[Math.max(0, i - 1)], pts[Math.min(n - 1, i + 1)])), rt = dirs.map(right2), H = Math.PI / 2;
      const side = (i, s) => [pts[i][0] + rt[i][0] * HG * s, pts[i][1] + rt[i][1] * HG * s];
      const sg = plain ? 0.017 : 0.019, sag = (i) => sg * dist2(pts[i], pts[i + 1]);
      const station = det ? [0, 1].map((e) => Math.min(steep ? vr.long[L.name] || 15 : e ? 17 : 20, dist2(pts[e ? n - 2 : 0], pts[e ? n - 1 : 1]) - 3.5)) : [0, 0];
      if (steep) for (const e of [0, 1]) { // level pads at both ends at the height that moves the least snow; at the top it reaches out past the wheel, where the riders ski away
        const [x, z] = pts[e ? n - 1 : 0], d = e ? mul([...dirs[n - 1], 0], -1) : dirs[0], back = e ? 15 : 12, front = e ? 3 : (det ? station[0] : 4) + 3; let g = 0, k = 0; for (let u = -back; u <= front; u += 1.5) for (const w of [-4, 0, 4]) { g += G(x + d[0] * u - d[1] * w, z + d[1] * u + d[0] * w); k++; }
        grade(x, z, d, g / k, back, front, HG + 4, e ? 16 : 13); if (det && !e) ramp(x, z, d, g / k, station[0] - 1, 26, 0.42, HG + 2, 8); if (e) ramp(x, z, d, g / k, 3, det ? 30 : 26, -0.42, HG + 2, 9); } // and the lip of snow in front of the top is cut down under the chairs
      else if (!plain) { // even out the pads: bottom stations always, top stations only where the ground climbs behind the wheel
        const [x, z] = pts[0], g = G(x, z); grade(x, z, dirs[0], g, 9, det ? station[0] + 2 : 5, HG + 4, 11); if (det) ramp(x, z, dirs[0], g, station[0] - 3, 42, 0.24, HG + 2.5, 10);
        const [X, Z] = pts[n - 1], dd = dirs[n - 1], g1 = G(X, Z); let m = g1; for (let u = 0; u < 13; u++) m = Math.max(m, G(X + dd[0] * u, Z + dd[1] * u)); if (m > g1 + 1.2) grade(X, Z, mul([dd[0], dd[1], 0], -1), g1, 13, 2, HG + 4, 10); }
      const flat = [0, 1].map((e) => { const l = dist2(pts[e ? n - 2 : 0], pts[e ? n - 1 : 1]); return det ? station[e] + Math.min(3.5, (l - station[e]) / 2) : Math.min(6.5, l - 5); }); // where the level rope of a station starts to climb or drop (middle of the bend)
      let Y, hgt;
      const span = (i, s) => { const r = []; let a = side(i, s), b = side(i + 1, s);
        if (!plain && i === 0) { const m = [a[0] + dirs[0][0] * flat[0], a[1] + dirs[0][1] * flat[0]]; r.push([a[0], Y[0], a[1]]); a = m; } // level through the station
        let tail = null; if (!plain && i === n - 2) { tail = [b[0], Y[n - 1], b[1]]; b = [b[0] - dirs[n - 1][0] * flat[1], b[1] - dirs[n - 1][1] * flat[1]]; }
        const l = dist2(a, b), k = Math.max(2, Math.ceil(l / 4)); for (let j = 0; j <= k; j++) { const t = j / k; r.push([mix(a[0], b[0], t), mix(Y[i], Y[i + 1], t) - 4 * (plain ? sag(i) : sg * l) * t * (1 - t), mix(a[1], b[1], t), t]); } if (tail) r.push(tail); return r; };
      if (plain) {
        const cap = pts.map((_, i) => 3.8 + 0.34 * Math.min(along[i], along[n - 1] - along[i])); hgt = pts.map((_, i) => Math.min(9.4, cap[i]));
        Y = pts.map((p, i) => (i === 0 || i === n - 1 ? drop(...p) + 3.4 : G(...p) + hgt[i]));
        for (let it = 0; it < 60; it++) { let ok = true; // lift towers until the sagging rope clears the snow
          for (let i = 0; i < n - 1; i++) { const need = i === 0 || i === n - 2 ? 3.3 : 5.3; let m = 1e9; for (const s of [-1, 1]) for (const q of span(i, s)) m = Math.min(m, q[1] - G(q[0], q[2])); if (m < need) { ok = false; for (const j of [i, i + 1]) if (j > 0 && j < n - 1) Y[j] += 0.15; else Y[j] += 0.05; } }
          if (ok) break; }
      } else {
        // Every tower starts at 10.5 m (lower near the stations) and is raised only where the chairs would come too close to the snow or to a lift below, or where the rope would lift off its wheels.
        const end = (i) => { let m = G(...pts[i]); for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) if (a * a + b * b < 10) m = Math.max(m, G(pts[i][0] + a, pts[i][1] + b)); return Math.min(m, G(...pts[i]) + 0.35) + 3.4; };
        const far = pts.map((_, i) => Math.min(along[i] - station[0], along[n - 1] - station[1] - along[i])), GRADE = steep ? 0.8 : 0.45; Y = pts.map((p, i) => (i === 0 || i === n - 1 ? end(i) : G(...p) + Math.min(steep ? 9.5 : 10.5, 5 + 0.3 * Math.max(0, far[i])))); if (det && !steep) for (let i = 1; i < n - 1; i++) Y[i] = Math.min(Y[i], Math.max(G(...pts[i]) + 4.5, Y[n - 1] - 0.08 * Math.max(0, along[n - 1] - flat[1] - along[i])));
        const over = laid.filter((q) => lineDist(q[0], q[2], pts) < 6.4);
        const need = Y.slice(1).map((_, i) => [1, -1].flatMap((s) => span(i, s)).filter((q) => q.length > 3).map((q) => { // [share of the way, rope height asked for plus sag there]
          const near = det && i < 2 ? 0.085 : 0.13, top = steep ? 6.8 : 8, e = Math.min(i ? 1e9 : dist2([q[0], q[2]], pts[0]) - station[0], i < n - 2 ? 1e9 : dist2([q[0], q[2]], pts[n - 1]) - station[1]), t = q[3]; let h = G(q[0], q[2]) + Math.min(top, 3.4 + near * Math.max(0, e));
          for (const o of over) if (Math.hypot(o[0] - q[0], o[2] - q[2]) < 3.4) h = Math.max(h, o[1] + 5.4); return [t, h + mix(Y[i], Y[i + 1], t) - q[1]]; }));
        for (let it = 0; it < 400; it++) { let worst = 0;
          for (let i = 0; i < n - 1; i++) for (const [t, h] of need[i]) { const lack = Math.min(1, h - mix(Y[i], Y[i + 1], t)); if (lack > 0.02 && (!det || i !== 1 || t > 0.26 || lack > 0.9)) { const a = i > 0 ? 1 - t : 0, b = i < n - 2 ? t : 0, k = a * a + b * b; if (k > 0.02) { worst = Math.max(worst, lack); Y[i] += (lack * a * 0.5) / k; Y[i + 1] += (lack * b * 0.5) / k; } } }
          for (let i = 1; i < n - 1; i++) { const l0 = along[i] - along[i - 1], l1 = along[i + 1] - along[i], bend = (Y[i] - Y[i - 1]) / l0 - (Y[i + 1] - Y[i]) / l1 + 8 * sg, lift = (0.02 - bend) / (1 / l0 + 1 / l1); if (lift > 0.02 && Y[i] + lift * 0.5 < G(...pts[i]) + (steep ? 13 : 17)) { Y[i] += lift * 0.5; worst = Math.max(worst, lift); } }
          if (steep) for (let i = 1; i < n - 1; i++) Y[i] = Math.max(G(...pts[i]) + 5, Math.max(Y[i], Y[n - 1] - GRADE * Math.max(0, along[n - 1] - flat[1] - along[i])));
          else for (let i = 1; i < n - 1; i++) Y[i] = Math.min(det ? Y[n - 1] + 0.7 : 1e9, Math.max(Y[i], Y[n - 1] - GRADE * Math.max(0, along[n - 1] - flat[1] - along[i])), Y[0] + (det && i === 1 ? 0.55 : det && i === 2 ? 0.49 : GRADE) * Math.max(0, along[i] - flat[0])); // no steeper than about 25 degrees off a station: low towers there
          if (worst < 0.03) break; }
      }
      const arc = (i, from, to) => { const r = [], d = dirs[i]; for (let k = 0; k <= 6; k++) { const q = mix(from, to, k / 6); r.push([pts[i][0] + (d[0] * Math.sin(q) + rt[i][0] * Math.cos(q)) * HG, Y[i], pts[i][1] + (d[1] * Math.sin(q) + rt[i][1] * Math.cos(q)) * HG]); } return r; };
      // The rope bends over a train of wheels, not at a point: average the height over a few metres, more at the station mouths, and use short steps through every bend.
      const round = (P, fl) => { const S = [0], A = [0], m = P.length; for (let i = 1; i < m; i++) { S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][2] - P[i - 1][2])); A.push(A[i - 1] + ((P[i][1] + P[i - 1][1]) / 2) * (S[i] - S[i - 1])); }
        const L = S[m - 1], seek = (d) => { let l = 0, h = m - 1; while (h - l > 1) { const k = (l + h) >> 1; if (S[k] <= d) l = k; else h = k; } return l; }, at = (d) => { const i = seek(d), t = (d - S[i]) / (S[i + 1] - S[i] || 1); return [mix(P[i][0], P[i + 1][0], t), mix(P[i][1], P[i + 1][1], t), mix(P[i][2], P[i + 1][2], t), i]; };
        const area = (d) => { const p = at(d), i = p[3]; return A[i] + ((P[i][1] + p[1]) / 2) * (d - S[i]); }, kinks = [fl[0], L - fl[1]]; let near = 0; for (let i = 1; i < m - 1; i++) { const k = Math.abs((P[i + 1][1] - P[i][1]) / (S[i + 1] - S[i]) - (P[i][1] - P[i - 1][1]) / (S[i] - S[i - 1])); if (k > 0.03) kinks.push(S[i]); }
        const out = [P[0]]; for (let d = 0.4; d < L - 0.2; ) { const w = Math.min(d, L - d, 1.8 + 1.6 * Math.max(0, 1 - Math.min(Math.abs(d - fl[0]), Math.abs(d - L + fl[1])) / 14)), p = at(d); out.push([p[0], (area(d + w) - area(d - w)) / (2 * w), p[2]]); near = 1e9; for (const k of kinks) near = Math.min(near, Math.abs(k - d)); d += near < 5 ? 0.4 : Math.min(4, near - 4.7); }
        out.push(P[m - 1]); return out; };
      const run = (s) => { const r = []; for (let i = 0; i < n - 1; i++) r.push(...span(i, s).slice(i ? 1 : 0).map((q) => [q[0], q[1], q[2]])); return plain ? r : round(r, flat); };
      const up = [...arc(0, -H, 0), ...run(1).slice(1), ...arc(n - 1, 0, H).slice(1)], down = [...arc(n - 1, H, 2 * H), ...run(-1).reverse().slice(1), ...arc(0, 2 * H, 3 * H).slice(1)];
      if (steep) for (const e of [0, n - 1]) { const [X, Z] = pts[e], H = engine.heights, from = e ? 4 : 8, low = new Map(); // room for boots and skis: the snow close to a station is planed down where a chair would graze it
        for (const P of [up, down]) for (const p of P) { const a = Math.hypot(p[0] - X, p[2] - Z) - HG * 0.6 - from; if (a < 0 || a > 34) continue; const want = p[1] - Math.min(4.8, 3.5 + 0.13 * a); for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const x = Math.round(p[0]) + i, z = Math.round(p[2]) + j, w = Math.hypot(x - p[0], z - p[2]), k = z * W + x, h = want + Math.max(0, w - 1.8) * 0.5; if (w < 4.2 && h < (low.get(k) ?? 1e9)) low.set(k, h); } }
        for (const [k, h] of low) if (H[k] > h) H[k] = h; }
      const bend = pts.map((_, i) => { if (plain || i === 0 || i === n - 1) return 0; const a = side(i, 1); let m = 1e9, y = 0; for (const q of up) { const d = Math.hypot(q[0] - a[0], q[2] - a[1]); if (d < m) { m = d; y = q[1]; } } const b = y - Y[i]; Y[i] = y; return b; }); // the rope as rounded; > 0: held down, the wheels sit on top of it
      const ends = [0, n - 1].map((e, k) => { const d = k ? [-dirs[e][0], -dirs[e][1]] : dirs[e], q = right2(d), [x, z] = pts[e], half = HG + (det ? 1.2 : 0.5), len = det ? station[k] : 4.6, b = HG + (det ? 1.5 : 0.4); return { x, z, y: Y[e], g: G(x, z), d, len, half, poly: tidy([[-b, -half], [len, -half], [len, half], [-b, half]].map(([u, w]) => [x + d[0] * u + q[0] * w, z + d[1] * u + q[1] * w])) }; });
      lifts.push({ name: L.name, L, cfg, pts, n, seats, det, HG, along, dirs, rt, Y, up, down, station, flat, bend, ends, d0: dirs[0], d1: dirs[n - 1], sg, slope: (i) => { const a = side(i, 1); let m = 1e9, k = 1; up.forEach((q, j) => { const d = Math.hypot(q[0] - a[0], q[2] - a[1]); if (d < m) { m = d; k = j; } }); const p = up[Math.max(0, k - 3)], r = up[Math.min(up.length - 1, k + 3)]; return (r[1] - p[1]) / (Math.hypot(r[0] - p[0], r[2] - p[2]) || 1); } }); if (!plain) laid.push(...up, ...down);
    }
    if (plain) lifts.sort((a, b) => chairs.indexOf(a.L) - chairs.indexOf(b.L));
    if (steep) { // the same choice of a way off at the top as in ski.js (straight past the wheel, then a bend toward the ground that stays gentle for seventy metres)
      const ss = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); }, snowy = (x, z) => { const c = cls(x, z); return c === 0 || c === 5; };
      for (const S of lifts) { const [X, Z] = S.pts[S.n - 1], d = S.d1, q = right2(d), w = S.HG + ((S.seats - 1) / 2) * 0.5, x0 = X + q[0] * w, z0 = Z + q[1] * w, h0 = Math.atan2(d[0], -d[1]); let best = -1e9, way = null;
        for (const straight of [1, 3.5, 6]) for (let k = -8; k <= 8; k++) { const bend = (k * Math.PI) / 12, P = [[x0, z0]]; let x = x0, z = z0, h = h0; for (let u = 0.25; u <= straight + 7.5; u += 0.25) { h = h0 + bend * ss(straight, straight + 7.5, u); x += Math.sin(h) * 0.25; z -= Math.cos(h) * 0.25; if (!(Math.round(u * 4) % 4)) P.push([x, z]); }
          let sc = -Math.abs(bend) * 0.8 - straight * 0.15 + (bend < -0.5 && straight < 3 ? -6 : 0) - (P.some((p) => Math.hypot(p[0] - X, p[1] - Z) < 1.6 || nearTree(p[0], p[1], 1.2)) ? 60 : 0), y1 = G(x, z); for (let e = 3; e <= 72; e += 3) { const ax = x + Math.sin(h) * e, az = z - Math.cos(h) * e, y2 = G(ax, az), g = (y1 - y2) / 3, m = e < 40 ? 1 : 0.5; y1 = y2; sc -= (Math.max(0, g - 0.33) * 14 + Math.max(0, 0.015 - g) * 22) * m; if (!snowy(ax, az) || nearTree(ax, az, 1.6)) sc -= e < 36 ? 2.5 : 0.6; }
          if (sc > best) { best = sc; way = [...P, [x + Math.sin(h) * 34, z - Math.cos(h) * 34]]; S.exitYaw = h; } }
        lanes.push(way); const [bx, bz] = S.pts[0], e = S.d0, r2 = right2(e), a = (u) => [bx + r2[0] * w + e[0] * u, bz + r2[1] * w + e[1] * u]; lanes.push([a(-6), a(7)]); }
      for (const l of world.lifts) if (l.type === 'magic_carpet' || l.type === 'tunnel') { const p = l.pts, m = p.length - 1, a = dir2(p[1], p[0]), b = dir2(p[m - 1], p[m]), out = [[p[0][0] + a[0] * 9, p[0][1] + a[1] * 9], ...p, [p[m][0] + b[0] * (l.type === 'tunnel' ? 25 : 9), p[m][1] + b[1] * (l.type === 'tunnel' ? 25 : 9)]]; if (l.type === 'tunnel') lanes.push(out.slice(0, 2), out.slice(-2)); else lanes.push(out); }
      const belts = world.lifts.filter((l) => l.type === 'magic_carpet'), t = engine.trees, keepT = []; for (let i = 0; i < t.length; i += 5) if (!belts.some((l) => lineDist(t[i], t[i + 2], l.pts) < 3) && !lanes.some((p) => lineDist(t[i], t[i + 2], p) < 3.5)) for (let k = 0; k < 5; k++) keepT.push(t[i + k]); if (keepT.length < t.length) { engine.trees = new Float32Array(keepT); grid = null; } } // no tree on a belt or in the way off a chair
    const ctx = { world, engine, site, id, vr, plain, W, D, G, cls, M, K, C, R, rng, lines, lamps, labels, solids, debug, seg, poly3, placed, keep, solid, label, blds, claimed, claim, skip, nearBuilding, nearLift, nearTrail, nearPlaced, nearTree, treesIn, clear, ground,
      add, sub, dot, cross, mul, unit, mix, dist2, dir2, right2, area2, inPoly, segDist, lineDist, tidy, turn, isConvex, hull, earclip, wings, clip, longest, gableSlopes, sample, cen, mass, building, flatBlock, windows, door, chimney, hut, fence, railFence, signBoard, lotLight, picnicTable, flagPole, rackOfSkis, car, chairs, lifts };
    if (steep) Object.assign(ctx, { block, lanes, inLane, decks: [], movers: [], terrainHoles: [], interiors: [] });
    return ctx;
  }
  NV.modelKit = { make: makeKit, Builder, K, C, rng, chairMesh };

  NV.buildModels = function (world, engine) {
    const ctx = makeKit(world, engine), chairPaths = [];
    const { site, plain, vr, W, D, G, cls, M, R, lines, lamps, labels, solids, debug, poly3, placed, solid, blds, claimed, skip, nearBuilding, nearLift, nearTrail, nearPlaced, nearTree, clear, ground, mass, building, flatBlock, windows, door, longest, gableSlopes, sample, cen, hut, fence, lotLight, car, chairs, lifts, label, block } = ctx, steep = !!vr.steep;
    for (const fn of (NV.siteModels || {})[ctx.id] || []) try { fn(ctx); } catch (e) { console.error('site model failed', e); } // one broken place must not take the mountain down

    // ---------- buildings
    const STY = !plain ? {} : {
      Rentals: { eave: 3.6, wall: K.timber, roof: K.roof, storeys: 1, win: [1.5, 1.4, 2.8], bare: 0.9 },
      'Ski School': { eave: 3.4, wall: K.log, roof: K.roof, storeys: 1, win: [1.5, 1.4, 2.6], pitch: 0.34, bare: 0.7 },
      'Sport Thoma': { eave: 3.6, wall: C(0x6b4a33), roof: K.metalRoof, storeys: 1, win: [1.9, 1.7, 2.8], pitch: 0.42, bare: 1.6 },
      'Race Facility': { eave: 3.2, wall: C(0x8d8778), storeys: 1, win: [1.1, 1.1, 3], pitch: 0.4 },
      'Ski Patrol Summit': { eave: 2.7, wall: K.timber, storeys: 1, win: [1.1, 1.0, 2.2], pitch: 0.5, cross: true },
      'Ski Patrol Base': { eave: 2.9, wall: K.timber, storeys: 1, win: [1.1, 1.1, 2.6], pitch: 0.18, cross: true },
      'Tubing Lodge': { eave: 3.8, wall: K.timber, storeys: 1, win: [1.8, 1.6, 2.7], pitch: 0.36, bare: 0.8 },
    };
    const WALLS = [0xb9b2a2, 0x8f9aa0, 0xd8d3c6, 0x8a7a63, 0x7c3a2e, 0x6f7f74, 0xc9c1a8].map(C);
    const CHALET = [0x6b5138, 0x7d6a52, 0x5d4a3a, 0x86817a, 0x74594a, 0x6e7468, 0x9a8a72, 0x54483e].map(C), CONDO = [0x8a8378, 0x77695a, 0x6f726f, 0x8c7458].map(C);
    const driveHouse = {}; // two footprints sit right on lift terminals: they are the raised drive housings, not huts
    blds.forEach((b, bi) => {
      if (claimed.has(b.i)) { if (b.name && vr.labelOf(b.name) && !labels.some((l) => l.name === b.name)) { const c = cen(b.p); label(vr.labelOf(b.name), c[0], ground(b.p, Math.max) + 14, c[1]); } return; }
      const p = b.p, A = area2(p), lo = ground(p, Math.min), hiG = ground(p, Math.max), base = lo - 1.5;
      let cx = 0, cz = 0; p.forEach((q) => { cx += q[0] / p.length; cz += q[1] / p.length; });
      const lift = plain && !b.name && A < 60 && chairs.find((l) => [l.pts[0], l.pts[l.pts.length - 1]].some((t) => inPoly(t[0], t[1], p) || lineDist(t[0], t[1], p, true) < 2.5));
      if (lift) { driveHouse[lift.name] = p; return; }
      let top;
      if (steep) { // flat roofs, concrete and wood; no gables here. Storeys guessed from the footprint
        const own = (q) => { const f = Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453; return q[Math.floor((f - Math.floor(f)) * q.length)]; }, kind = b.src.kind;
        const wood = own([0x7d3f28, 0x74624f, 0x5d4f42, 0x86796a].map(C)), conc = own([0x9a9890, 0x8f8d87, 0xa5a29a].map(C));
        if (b.name === 'Yurt') { const r0 = Math.sqrt(A / Math.PI), g = lo; M.tube([cx, g - 1, cz], [cx, g + 2.1, cz], r0, r0, 18, C(0xc9c2ae)); M.tube([cx, g + 2.1, cz], [cx, g + 2.1 + r0 * 0.5, cz], r0 + 0.12, 0.45, 18, K.snow); M.tube([cx, g + 2.1 + r0 * 0.5, cz], [cx, g + 2.4 + r0 * 0.5, cz], 0.45, 0.4, 10, K.glass); top = g + 3 + r0 * 0.5; }
        else if (A < 70) { const q = block(p, { storeys: 1, storeyH: A < 30 ? 2.5 : 2.8, wall: C(0x7d3f28), band: C(0x5f2d1c), trim: K.timberDk, win: [0.9, 0.9, 1.7], doorW: 0.9, dark: 0 }); top = q.top; placed.push([cx, cz, Math.sqrt(A) * 0.7]); }
        else if (kind === 'station') top = block(p, { storeys: 1, storeyH: 5.6, wall: C(0x565c61), band: C(0x3a3f44), win: [9, 9, 1e9], noDoor: true }).top;
        else if (kind === 'parking') top = block(p, { storeys: 2, storeyH: 3, wall: conc, win: [4.2, 1.1, 4.7], trim: conc, dark: 1, noDoor: true }).top;
        else top = block(p, { storeys: +b.src.levels || (kind === 'fire_station' ? 2 : A > 700 ? 4 : A > 300 ? 3 : 2), wall: A > 300 && own([0, 1]) ? conc : wood, band: conc }).top;
      } else if (!plain) { // chalets, condominium blocks and sheds of the valley: wood walls, steep snow roofs; storeys guessed from the footprint
        const own = (q) => { const f = Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453; return q[Math.floor((f - Math.floor(f)) * q.length)]; }, big = A > 330, shed = A < 62;
        const r = A > 1500 ? flatBlock(p, 7, { storeys: 2, units: 4 }) : building(p, shed ? { pitch: 0.5, wall: K.log, win: [0.8, 0.7, 2.6], bare: 0, oh: 0.35, doorCol: K.timberDk } : big ? { storeys: b.src.levels || (A > 560 ? 3 : 2), pitch: 0.62, wall: own(CONDO), trim: K.trim, trimCol: K.timberDk, balcony: true, chimney: true, win: [1.3, 1.35, 3.3], doorCol: K.timberDk }
          : { storeys: b.src.levels || (A > 100 ? 2 : 1), pitch: 0.72, wall: own(CHALET), trim: own([K.trim, K.white, K.timberDk]), trimCol: own([K.timberDk, K.trim]), balcony: A > 130, chimney: A > 90, doorCol: own([K.red, K.green, K.timberDk]) }); top = r.top;
      } else if (b.name === 'Main Lodge') top = lodge(b, p, base, hiG);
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
      if (b.name && vr.labelOf(b.name)) labels.push({ name: vr.labelOf(b.name), x: cx, y: top + 3, z: cz, kind: 'building' });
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
    for (const S of lifts) {
      const { L, cfg, pts, n, seats, det, HG, along, dirs, rt, Y, up, down } = S, paint = cfg.paint ? C(parseInt(cfg.paint.slice(1), 16)) : K.steel;
      poly3(up); poly3(down); chairPaths.push({ name: L.name, seats, up, down, spacing: cfg.spacing || (seats === 3 ? 14 : 13), speed: cfg.speed || 2.3, detachable: det, station: S.station, radius: HG, chair: det ? 'quadHS' : ['', '', 'double', 'triple', 'quad'][seats] || 'triple' });
      debug.lifts.push({ name: L.name, up, down, first: along[1], last: along[n - 1] - along[n - 2], len: along[n - 1], pts });
      const tl = det ? 1.7 : 1.05, rolls = det ? [-1.5, -0.9, -0.3, 0.3, 0.9, 1.5] : [-0.9, -0.3, 0.3, 0.9];
      for (let i = 1; i < n - 1; i++) { // towers
        const [x, z] = pts[i], g = G(x, z), d = dirs[i], q = rt[i], y = Y[i], D = (u, v, w) => [x + d[0] * u + q[0] * w, v, z + d[1] * u + q[1] * w];
        M.tube([x, g - 1.2, z], [x, g + 0.3, z], 0.62, 0.62, 12, K.concrete); M.tube([x, g + 0.2, z], [x, y + 0.9, z], plain ? 0.4 : 0.36 + 0.013 * (y - g), 0.25, 12, paint);
        if (plain) { M.box(x, y - 0.55, z, q, HG + 0.25, 0.15, 0.13, paint); M.bar(D(0, y + 0.9, 0), D(0, y - 0.4, HG), 0.09, paint); M.bar(D(0, y + 0.9, 0), D(0, y - 0.4, -HG), 0.09, paint); }
        else { M.box(x, y + 0.8, z, q, HG + 0.1, 0.15, 0.14, paint); for (const s of [-1, 1]) M.bar(D(0, y + 0.8, s * (HG - 0.32)), D(0, y - 0.42, s * (HG - 0.32)), 0.12, paint); } // arm above the rope, wheels hung from it on the inside: the hangers pass outside
        if (steep) { for (const s of [-1, 1]) M.bar(D(0, y + 0.8, s * HG * 0.5), D(0, y + 2, s * HG * 0.62), 0.12, paint); M.box(x, y + 2.05, z, q, HG * 0.95, 0.09, 0.09, paint); } // lifting frame
        const prev = Y[i - 1], sl = plain ? Math.max(-0.5, Math.min(0.5, (Y[i + 1] - prev) / (along[i + 1] - along[i - 1]))) : S.slope(i), hold = !plain && S.bend[i] > 0.02 ? -1 : 1;
        if (steep) for (const s of [-1, 1]) { const w = s * (HG + 0.02), bendy = Math.abs((Y[i + 1] - Y[i]) / (along[i + 1] - along[i]) - (Y[i] - Y[i - 1]) / (along[i] - along[i - 1])), k = Math.min(4, 2 + Math.round(bendy * 6)), us = Array.from({ length: 2 * k }, (_, j) => (j - k + 0.5) * 0.6); // more wheels where the rope bends more, and every wheel sits on the rope
          const P = s > 0 ? up : down, a = D(0, 0, s * HG), near = []; P.forEach((p, j) => { if (Math.abs(p[0] - a[0]) < 5 && Math.abs(p[2] - a[2]) < 5) near.push(j); });
          const ys = us.map((u) => { const c = D(u, 0, s * HG); let m = 1e9, h = y; for (const j of near) for (const t of [0, 0.5]) { const p = P[j], q = P[j + 1] || p, X = mix(p[0], q[0], t), Z = mix(p[2], q[2], t), e = Math.hypot(X - c[0], Z - c[2]); if (e < m) { m = e; h = mix(p[1], q[1], t); } } return h; });
          us.forEach((u, j) => { M.tube(D(u, ys[j] - 0.2 * hold, w - 0.06), D(u, ys[j] - 0.2 * hold, w + 0.06), 0.19, 0.19, 7, K.rubber); if (j % 2) M.bar(D(us[j - 1], ys[j - 1] - 0.32 * hold, w - s * 0.14), D(u, ys[j] - 0.32 * hold, w - s * 0.14), 0.05, K.dark, 0.16); });
          M.bar(D(us[0], ys[0] - 0.44 * hold, w - s * 0.2), D(us[us.length - 1], ys[ys.length - 1] - 0.44 * hold, w - s * 0.2), 0.08, paint, 0.12); }
        for (const s of [-1, 1]) { const w = s * (HG + 0.02); if (!steep) M.bar(D(-tl, y - 0.32 * hold - sl * tl, w - s * 0.14), D(tl, y - 0.32 * hold + sl * tl, w - s * 0.14), 0.05, K.dark, 0.16);
          if (!steep) for (const u of rolls) M.tube(D(u, y - 0.2 * hold + sl * u, w - 0.06), D(u, y - 0.2 * hold + sl * u, w + 0.06), 0.19, 0.19, 8, K.rubber);
          M.box(x + q[0] * s * (HG - 0.55), y - 0.36, z + q[1] * s * (HG - 0.55), d, tl + 0.05, 0.03, 0.2, K.galv); if (!plain) { M.bar(D(-tl, y + 0.62, s * (HG - 0.75)), D(tl, y + 0.62, s * (HG - 0.75)), 0.035, K.galv); for (const u of [-tl, tl]) M.bar(D(u, y - 0.36, s * (HG - 0.75)), D(u, y + 0.62, s * (HG - 0.75)), 0.035, K.galv); } } // catwalk
        for (const s of [-0.2, 0.2]) M.bar(D(-0.46, g + 2.2, s), D(-0.36, y - 0.3, s), 0.04, K.galv); for (let v = g + 2.3; v < y - 0.4; v += 0.45) M.bar(D(-0.44, v, -0.2), D(-0.44, v, 0.2), 0.03, K.galv);
        M.tube([x, g + 0.1, z], [x, g + 2, z], plain ? 0.55 : 0.45 + 0.013 * (y - g), plain ? 0.52 : 0.43 + 0.013 * (y - g), 10, steep ? K.yellow : C(0x2f5fa8)); // crash pad
        if (!plain) M.box(x + d[0] * -0.46, g + 3.6, z + d[1] * -0.46, q, 0.24, 0.2, 0.02, K.white); // number plate
        placed.push([x, z, 1]); solid({ x, z, r: 0.55 }, 'tower'); debug.towers.push({ lift: L.name, x, z, g, top: y, h: y - g });
      }
      for (const e of [0, n - 1]) { // terminals
        const [x, z] = pts[e], y = Y[e], s = e ? 1 : -1, d = dirs[e], q = rt[e], g = G(x, z), D = (u, v, w) => [x + d[0] * u * s + q[0] * w, v, z + d[1] * u * s + q[1] * w]; // +u points away from the line
        if (det) station(S, e ? 1 : 0, paint); else if (steep) smallEnd(S, e ? 1 : 0, D, paint); else {
        M.wheel([x, y, z], [0, 1, 0], HG, 0.16, K.yellow, 22, 6);
        const foot = (u, w, r, t) => { const c = D(u, 0, w); solid({ x: c[0], z: c[2], r: r + 0.1 }, 'terminal'); M.tube([c[0], G(c[0], c[2]) - 1, c[2]], [c[0], t, c[2]], r, r, 12, paint); M.tube([c[0], G(c[0], c[2]) - 1, c[2]], [c[0], G(c[0], c[2]) + 0.3, c[2]], r + 0.25, r + 0.25, 12, K.concrete); };
        foot(0, 0, 0.36, y - 0.3); foot(-4.2, 0, 0.3, y + 0.75); M.box(x - d[0] * s * 1.4, y + 0.6, z - d[1] * s * 1.4, d, 3.6, 0.16, 0.22, paint); M.tube([x, y - 0.3, z], [x, y + 0.7, z], 0.16, 0.16, 8, K.dark);
        M.box(x - d[0] * s * 4.2, y - 0.4, z - d[1] * s * 4.2, q, HG + 0.1, 0.12, 0.12, paint);
        for (const w of [-1, 1]) for (const u of [-0.6, 0, 0.6]) { const c = [x - d[0] * s * 4.2 + q[0] * w * HG + d[0] * u, z - d[1] * s * 4.2 + q[1] * w * HG + d[1] * u]; M.tube([c[0] - q[0] * 0.05, y - 0.19, c[1] - q[1] * 0.05], [c[0] + q[0] * 0.05, y - 0.19, c[1] + q[1] * 0.05], 0.17, 0.17, 8, K.rubber); }
        const dh = !e && driveHouse[L.name];
        if (dh) mass(dh, isConvex(dh) ? dh : tidy(hull(dh)), (isConvex(dh) ? dh : tidy(hull(dh))).map(() => 0.16), dh.map(() => 0.25).slice(0, (isConvex(dh) ? dh : tidy(hull(dh))).length), y + 0.62, y + 0.62, y + 2.7, { wall: C(0xb8492f), plinth: 0.1, found: K.dark }), M.face((isConvex(dh) ? dh : tidy(hull(dh))).map((p) => [p[0], y + 0.64, p[1]]), K.dark, [0, -1, 0]);
        else { const hl = e ? 1.3 : 2.4, c = [x - d[0] * s * (e ? 0.6 : 1.2), z - d[1] * s * (e ? 0.6 : 1.2)], hy = e ? 0.45 : 0.85; M.box(c[0], y + 0.78 + hy, c[1], d, hl, hy, e ? 0.75 : 1.2, e ? paint : K.white); M.box(c[0], y + 0.78 + 2 * hy + 0.1, c[1], d, hl + 0.12, 0.1, (e ? 0.75 : 1.2) + 0.12, K.snow); if (!e) for (const w of [-1, 1]) M.box(c[0] + q[0] * w * 1.2, y + 1.7, c[1] + q[1] * w * 1.2, d, 0.7, 0.4, 0.04, K.dark); }
        }
        // operator hut beside the line, on whichever side is free
        if (steep && L.name === 'Wilbere' && !e) loadingBelt(S);
        if (!skip.has('hut:' + L.name) && !(steep && (solids.some((s) => s.kind === 'hut' && Array.isArray(s) && Math.hypot(cen(s)[0] - x, cen(s)[1] - z) < 24) || blds.some((b) => area2(b.p) < 70 && b.name !== 'Yurt' && Math.hypot(cen(b.p)[0] - x, cen(b.p)[1] - z) < 26)))) for (const [w, u] of plain ? [[-5.6, -3], [5.6, -3], [-5.6, 4], [5.6, 4], [-7, -8], [7, -8]] : [0, 2.5, 5, 8].flatMap((o) => [det ? -5 : -3, 3, -9, 7, -14].flatMap((u) => [[-HG - 3.3 - o, u], [HG + 3.3 + o, u]]))) { const c = D(u, 0, w); if (!plain && (nearTrail(c[0], c[2], 5.5) || nearTree(c[0], c[2], 1.8) || Math.abs(G(c[0], c[2]) - g) > 2.5)) continue; if (steep && ctx.inLane(c[0], c[2], 5.4)) continue; if (nearBuilding(c[0], c[2], 2) || nearPlaced(c[0], c[2], 2) || world.lifts.some((o) => o !== L && lineDist(c[0], c[2], o.pts) < 5) || cls(c[0], c[2]) === 2) continue; hut(c[0], c[2], d, e ? K.log : K.timber); break; }
        placed.push([x, z, 4]);
        const row0 = steep ? HG + 0.25 * (seats - 1) + 2.3 : 4.2 + (HG - 2.3) * 1.4; // first rope beside the loading lane
        if (!e && !skip.has('maze:' + L.name)) for (const sd of [1, -1]) { // orange rope maze next to the loading side
          const spots = []; for (let r = 0; r < 5; r++) for (let k = 0; k <= 4; k++) spots.push(D(5.5 - k * 2.5 + 3, 0, sd * (row0 + r * 1.7)));
          if (!plain && spots.some((c) => nearTrail(c[0], c[2], 2.5))) continue;
          if (spots.some((c) => nearBuilding(c[0], c[2], 0.8) || nearPlaced(c[0], c[2], 0.4) || cls(c[0], c[2]) === 3 || cls(c[0], c[2]) === 2)) { if (sd === 1) continue; if (spots.some((c) => nearBuilding(c[0], c[2], 0.5))) break; }
          for (let r = 0; r < 5; r++) fence(Array.from({ length: 5 }, (_, k) => { const c = D(8.5 - k * 2.5 - (r % 2 ? 1.6 : 0), 0, sd * (row0 + r * 1.7)); return [c[0], c[2]]; }));
          const m = D(3.5, 0, sd * 7.6); placed.push([m[0], m[2], 6]); break; }
      }
      const m = up[Math.floor(up.length / 2)]; labels.push({ name: L.name, x: m[0], y: m[1] + 4, z: m[2], kind: 'lift' });
    }
    // blue housing of the Snowbird lifts (photos): blue sill, dark glass, pale roof. 'unigs' = curved glass and rounded ends cut flat, 'stealth' = flat panes and a pointed nose; P(u, y, w) is the frame of the station, u from the wheel end to the line end
    function shellOf(P, u0, u1, w0, y0, h, kind) {
      const blue = C(0x2f95dc), grey = C(0xb9c0c4), glass = C(0x12181d), st = kind === 'stealth', lo = [[0.86, -0.3], [1, 0.2], [1, 0.72]], gl = st ? [[1, 0.72], [0.66, 1.72]] : [[1, 0.72], [0.95, 1.16], [0.76, 1.62]], rf = st ? [[0.66, 1.72], [0, 1.84]] : [[0.76, 1.62], [0.42, 1.88], [0, 1.96]];
      const R0 = st ? [[u0 - 0.5, 0.5], [u0 + 1.3, 1], [u1, 1]] : [[u0, 1], [u1, 1]], last = R0.length - 1, tip = (k, v) => (!st ? 0 : k === 0 ? 0.75 * Math.abs(v - 0.5) : k === last ? 0.5 * v : 0), at = (k, [a, v], s, out = 0) => P(R0[k][0] + tip(k, v), y0 + v * h + out, s * a * w0 * R0[k][1]);
      const strip = (pr, col, em = 0, out = 0) => { for (const s of [-1, 1]) for (let j = 1; j < pr.length; j++) { const da = pr[j][0] - pr[j - 1][0], dv = (pr[j][1] - pr[j - 1][1]) * h, o = sub(P(0, -da * w0, s * dv), P(0, 0, 0)); for (let k = 1; k < R0.length; k++) { const f = [at(k - 1, pr[j - 1], s, out), at(k, pr[j - 1], s, out), at(k, pr[j], s, out), at(k - 1, pr[j], s, out)], oo = st && k === 1 ? sub(add(P(-2, 0, 0), o), P(0, 0, 0)) : o; M.face([f[0], f[1], f[2]], col, oo, em); M.face([f[0], f[2], f[3]], col, oo, em); } } }; // outward normal of each strip
      strip(lo, blue); strip(gl, glass, 0.1); strip(rf, grey);
      const ax = unit(sub(P(1, 0, 0), P(0, 0, 0))), half = [...lo, ...gl.slice(1), ...rf.slice(1)], ring = (k) => [...half.map((p) => at(k, p, 1)), ...half.slice(0, -1).reverse().map((p) => at(k, p, -1))];
      for (const k of [0, last]) { const r = ring(k), o = k ? ax : mul(ax, -1), n = R0[k][1], pn = (v, w) => add(P(R0[k][0] + tip(k, v), y0 + v * h, w), o, 0.06), mid = pn(0.75, 0); for (let i = 0; i < r.length; i++) M.face([mid, r[i], r[(i + 1) % r.length]], blue, o); for (let i = -2; i < 2; i++) { const a = (i + 0.06) * 0.27 * w0 * n, b = (i + 0.94) * 0.27 * w0 * n; M.face([pn(0.8, a), pn(0.8, b), pn(1.5, b * 0.94), pn(1.5, a * 0.94)].map((p) => add(p, o, 0.05)), glass, o, 0.12); } }
      M.face([...R0.map((_, k) => at(k, lo[0], 1)), ...R0.map((_, k) => at(k, lo[0], -1)).reverse()], C(0x3a3f44), [0, -1, 0]);
      const g0 = R0[last - 1][0], n = Math.max(3, Math.round((u1 - g0) / 1.5)); for (const s of [-1, 1]) for (let i = 0; i <= n; i++) { const u = g0 + ((u1 - g0) * i) / n; for (let j = 1; j < gl.length; j++) { const a = gl[j - 1], b = gl[j], t = (v) => (st && i === n ? 0.5 * v : 0); M.bar(P(u + t(a[1]), y0 + a[1] * h, s * a[0] * w0), P(u + t(b[1]), y0 + b[1] * h, s * b[0] * w0), st ? 0.22 : 0.09, st ? blue : grey, 0.05); } }
      strip(st ? [[0.6, 1.76], [0, 1.88]] : [[0.62, 1.76], [0.4, 1.91], [0, 1.99]], K.snow, 0, 0.1); // snow lies on the roof
    }
    // Fixed-grip ends (photos): Wilbere and Chickadee on a concrete mast with a blue drive house at the top, the bottom of Mid-Gad under a steel portal with its blue drive box, the others a bare wheel on a steel mast. D(u, y, w): +u points away from the line
    function smallEnd(S, e, D, paint) {
      const E = S.ends[e], { x, z, y } = E, HG = S.HG, wil = S.name === 'Wilbere', mid = S.name === 'Mid-Gad' && !e, house = vr.housed.includes(S.name), d = E.d, q = right2(d), F = (u, v, w) => D(-u, v, w);
      M.wheel([x, y, z], [0, 1, 0], HG, 0.16, house ? K.dark : K.galv, 22, 6);
      const mast = (u, w, hl, hw, top, col) => { const c = D(u, 0, w), g = G(c[0], c[2]); M.box(c[0], (g - 1.2 + top) / 2, c[2], d, hl, (top - g + 1.2) / 2, hw, col); solid({ x: c[0], z: c[2], r: Math.max(hl, hw) + 0.1 }, 'terminal'); };
      const wheels = (u) => { for (const w of [-1, 1]) { for (const k of [-0.9, -0.3, 0.3, 0.9]) M.tube(D(u + k, y - 0.19, w * HG - 0.06), D(u + k, y - 0.19, w * HG + 0.06), 0.19, 0.19, 8, K.rubber); M.bar(D(u - 1.1, y - 0.3, w * (HG - 0.14)), D(u + 1.1, y - 0.3, w * (HG - 0.14)), 0.06, K.galv, 0.16); } };
      const frame = (u) => { M.box(...D(u, y + 0.65, 0), q, HG, 0.15, 0.18, paint); for (const w of [-1, 1]) { M.bar(D(u, y + 0.6, w * (HG - 0.35)), D(u, y - 0.3, w * (HG - 0.35)), 0.1, paint); M.bar(D(u, y + 0.65, w * 1.2), D(u, y + 1.95, w * 1.5), 0.12, paint); } M.box(...D(u, y + 2, 0), q, HG * 0.95, 0.09, 0.09, paint); wheels(u); };
      if (mid) { for (const w of [-1, 1]) mast(-3.8, w * (HG + 1.1), 0.24, 0.24, y + 0.9, paint); mast(HG + 1.7, 0, 0.45, 0.45, y + 0.9, paint); M.box(...D(-3.8, y + 1, 0), q, HG + 1.3, 0.22, 0.25, paint); for (const w of [-1.1, 1.1]) M.bar(D(-3.9, y + 1, w), D(HG + 1.8, y + 1, w * 0.3), 0.3, paint); wheels(-3.8); for (const w of [-1, 1]) M.bar(D(-3.8, y + 0.9, w * (HG - 0.35)), D(-3.8, y - 0.3, w * (HG - 0.35)), 0.1, paint);
        const bl = C(0x2f95dc), gl = C(0x12181d), a = [[-2.7, 1.5], [2.7, 1.5], [2.7, -1.5], [-2.7, -1.5]], b = [[-2.5, 0.95], [1.9, 0.95], [1.9, -0.95], [-2.5, -0.95]], P3 = (r, v) => D(0.1 + r[0], y + v, r[1]); M.box(...D(0.1, y + 1.75, 0), d, 2.7, 0.55, 1.5, bl);
        for (let i = 0; i < 4; i++) { const j = (i + 1) % 4, m = [(a[i][0] + a[j][0]) / 2, (a[i][1] + a[j][1]) / 2], o = sub(D(m[0], 0.6, m[1]), D(0, 0, 0)), n = i % 2 ? 1 : 4; M.face([P3(a[i], 2.3), P3(a[j], 2.3), P3(b[j], 3.3), P3(b[i], 3.3)], bl, o); for (let k = 0; k < n; k++) { const f = (t, v) => { const l = [mix(a[i][0], a[j][0], t), mix(a[i][1], a[j][1], t)], h = [mix(b[i][0], b[j][0], t), mix(b[i][1], b[j][1], t)]; return add(P3([mix(l[0], h[0], v), mix(l[1], h[1], v)], mix(2.3, 3.3, v)), unit(o), 0.05); }, t0 = (k + 0.1) / n, t1 = (k + 0.9) / n; M.face([f(t0, 0.12), f(t1, 0.12), f(t1, 0.85), f(t0, 0.85)], gl, o, 0.1); } } M.face(b.map((r) => P3(r, 3.32)), K.snow, [0, 1, 0]); }
      else if (e && house) { mast(-2.7, 0, 0.75, 0.65, y - 0.4, K.concrete); M.box(...D(-1.3, y - 0.5, 0), d, 1.8, 0.14, 0.35, paint); M.box(...D(-2.6, y + 0.4, 0), d, 1.6, 0.4, 0.8, paint); frame(-5.2); M.bar(D(-3, y + 0.5, 0), D(-5.2, y + 0.65, 0), 0.3, paint);
        shellOf(F, wil ? -0.6 : -HG - 0.4, 4.6, wil ? 1.9 : HG + 0.1, y + 0.95, wil ? 1.25 : 1.3, 'unigs'); }
      else { mast(-1.9, 0, !house ? 0.5 : wil ? 0.9 : 1.1, house ? 0.6 : 0.4, y - 0.45, house ? K.concrete : paint); M.box(...D(-1.1, y - 0.42, 0), d, 1.9, 0.18, 0.45, paint); for (const w of [-1, 1]) M.bar(D(-2.6, y - 0.2, w * 0.45), D(-4.4, y + 0.65, w * 0.5), 0.28, paint); frame(-4.4); }
    }
    // Wilbere: riders step on a belt (white with red lines) that brings them up to the speed of the chair before it takes them
    function loadingBelt(S) {
      const { pts, dirs, rt, HG } = S, [x, z] = pts[0], d = dirs[0], q = rt[0], P = (u, v, w) => [x + d[0] * u + q[0] * w, G(x + d[0] * u + q[0] * w, z + d[1] * u + q[1] * w) + v, z + d[1] * u + q[1] * w], w0 = HG - 1.15, w1 = HG + 1.15, a = -7, b = 1.4, strip = (u0, u1, k0, k1, y, c) => M.face([P(u0, y, k0), P(u1, y, k0), P(u1, y, k1), P(u0, y, k1)], c, [0, 1, 0]);
      strip(a - 0.6, b + 1, w0 - 0.5, w1 + 0.5, 0.035, K.rubber); for (let u = a; u < b - 0.05; u += 0.6) { strip(u, u + 0.6, w0, w1, 0.05, K.white); for (let k = 0; k <= 4; k++) { const w = mix(w0 + 0.06, w1 - 0.06, k / 4); strip(u, u + 0.42, w - 0.03, w + 0.03, 0.062, C(0xc4262e)); } }
      for (let k = 0; k <= 4; k++) { const w = mix(w0, w1, k / 4); M.tube(P(a - 0.8, -0.4, w), P(a - 0.8, 1.05, w), 0.05, 0.05, 6, K.galv); if (k < 4) M.bar(P(a - 0.8, 0.85, w + 0.06), P(a - 0.8, 0.85, mix(w0, w1, (k + 1) / 4) - 0.06), 0.13, K.dark, 0.13); }
      const c = P(a - 0.8, 0, w1 + 0.7); M.box(c[0], c[1] + 0.6, c[2], d, 0.3, 0.7, 0.25, K.steel); }
    // the long housing of a detachable lift: wheel, rail and tyres on two legs under a roofed shell
    function station(S, e, paint) {
      const E = S.ends[e], { x, z, y, d, len, half: w0, g } = E, HG = S.HG, q = right2(d), P = (u, v, w) => [x + d[0] * u + q[0] * w, v, z + d[1] * u + q[1] * w], maker = S.cfg.maker || '', kind = steep && /doppel/i.test(maker) && S.cfg.year > 2003 ? 'unigs' : /poma/i.test(maker) ? 'poma' : /ctec|garaventa/i.test(maker) ? 'stealth' : 'doppel', dark = C(0x3a3f44);
      M.wheel([x, y, z], [0, 1, 0], HG, 0.16, K.yellow, 22, 6);
      const legs = [0, len - 5]; for (const u of legs) { const c = P(u, 0, 0), h = G(c[0], c[2]); M.tube([c[0], h - 1.2, c[2]], [c[0], h + 0.3, c[2]], 0.85, 0.85, 14, K.concrete); M.tube([c[0], h + 0.2, c[2]], [c[0], y + (u ? 0.7 : -0.3), c[2]], 0.5, 0.42, 14, paint); solid({ x: c[0], z: c[2], r: 0.6 }, 'terminal');
        if (u) M.box(c[0], y + 0.62, c[2], q, HG + 0.5, 0.16, 0.2, paint); }
      M.tube(P(0, y - 0.3, 0), P(0, y + 0.9, 0), 0.2, 0.2, 8, K.dark); { const c = P((len - 4) / 2, 0, 0); M.box(c[0], y + 0.86, c[2], d, len / 2 + 1, 0.14, 0.3, paint); }
      for (const s of [-1, 1]) { M.bar(P(0, y + 0.24, s * HG), P(len, y + 0.24, s * HG), 0.12, K.steel, 0.1); M.bar(P(0, y + 0.46, s * (HG - 0.42)), P(len, y + 0.46, s * (HG - 0.42)), 0.07, K.galv, 0.12); // rail and tyre bank
        for (let u = 0.7; u < len - 0.2; u += 0.95) M.tube(P(u, y + 0.56, s * HG - 0.09), P(u, y + 0.56, s * HG + 0.09), 0.2, 0.2, 7, K.rubber);
        const yw = (u) => { const a = P(len + u, 0, s * HG); let m = 1e9, r = y; for (const c of s === (e ? -1 : 1) ? S.up : S.down) { const k = Math.hypot(c[0] - a[0], c[2] - a[2]); if (k < m) { m = k; r = c[1]; } } return r; }, o = e ? -1 : 1; for (const u of [0.15, 0.75, 1.35]) M.tube(P(len + u, yw(u) + o * 0.21, s * HG - 0.06), P(len + u, yw(u) + o * 0.21, s * HG + 0.06), 0.19, 0.19, 8, K.rubber); M.bar(P(len - 0.6, yw(-0.6) + o * 0.33, s * (HG - 0.14)), P(len + 1.6, yw(1.6) + o * 0.33, s * (HG - 0.14)), 0.06, K.dark, 0.16); M.bar(P(len - 0.5, y - 0.32, s * (HG - 0.14)), P(len - 0.5, y + 0.7, s * (HG - 0.5)), 0.1, paint); }
      for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI, b = ((k + 1) / 8) * Math.PI; M.bar(P(-Math.sin(a) * HG, y + 0.24, Math.cos(a) * HG), P(-Math.sin(b) * HG, y + 0.24, Math.cos(b) * HG), 0.12, K.steel, 0.1); }
      if (steep) { shellOf(P, -HG - 1.7, len, w0, y + 0.42, e ? 1.05 : 1.15, kind); for (let u = 0; u <= len; u += 4) { const c = P(u, 0, 0); placed.push([c[0], c[2], HG + 1.6]); } debug.stations = (debug.stations || []).concat({ name: S.name, e, kind, len, y, g }); return; }
      // shell: rings along u of a half profile [w as share of the half width, height]
      const y0 = y + 0.42, hs = (e ? 1 : 1.12) * (kind === 'poma' ? 1.08 : 1);
      const F = { poma: { col: C(0xdfe3e6), band: 0.4, pr: [[1, 0], [1.03, 0.55], [1, 1.1], [0.9, 1.6], [0.66, 1.98], [0.34, 2.17]], top: [0, 2.22], us: [-HG - 1.7, -HG - 1.35, -HG - 0.5, -HG + 1.2, len - 3, len - 1.2, len - 0.3, len], hs: [0.42, 0.7, 0.93, 1, 1, 0.94, 0.78, 0.6], ws: [0.5, 0.74, 0.93, 1, 1, 1, 0.98, 0.95] },
        stealth: { col: C(0x565c61), pr: [[1, 0], [1, 0.95], [0.52, 1.95]], top: [0, 2.02], us: [-HG - 1.6, -HG - 0.4, len * 0.5, len], hs: [0.5, 1, 1, 0.42], ws: [0.72, 1, 1, 0.94] },
        doppel: { col: e ? C(0xb9c6d0) : C(0x6a7176), pr: [[1, 0], [1, 1.45], [0.72, 2.1]], top: [0, 2.18], us: [-HG - 1.5, -HG - 0.5, len - 0.8, len], hs: [0.78, 1, 1, 0.8], ws: [0.86, 1, 1, 0.97] } }[kind];
      const prof = [...F.pr, F.top, ...F.pr.slice().reverse().map(([a, b]) => [-a, b])], ring = (i, pf = prof, out = 0) => pf.map(([a, v]) => P(F.us[i], y0 + v * hs * F.hs[i] + (out && a > -0.99 && a < 0.99 ? out : 0), a * w0 * F.ws[i] + Math.sign(a) * out * 0.3)), all = F.us.map((_, i) => ring(i)), mid = [x + d[0] * len * 0.4, y0 + 0.6, z + d[1] * len * 0.4];
      const quadOut = (a, b) => { const c = mul(add(a, b), 0.5), m = (c[0] - x) * d[0] + (c[2] - z) * d[1]; return sub(c, P(Math.max(0, Math.min(len - 2, m)), y0 + 0.4, 0)); };
      const skin = (R0, col, em = 0) => { for (let i = 1; i < R0.length; i++) for (let j = 1; j < R0[0].length; j++) { const p4 = [R0[i - 1][j - 1], R0[i - 1][j], R0[i][j], R0[i][j - 1]], o = quadOut(p4[0], p4[2]); M.face([p4[0], p4[1], p4[2]], col, o, em); M.face([p4[0], p4[2], p4[3]], col, o, em); } };
      if (kind === 'poma') M.loft(all, F.col, mid); else skin(all, F.col);
      M.face(all[0], F.col, [-d[0], 0, -d[1]]); M.face(all[all.length - 1], dark, [d[0], 0, d[1]]);
      M.face([...F.us.map((u, i) => P(u, y0, w0 * F.ws[i])), ...F.us.map((u, i) => P(u, y0, -w0 * F.ws[i])).reverse()], dark, [0, -1, 0]);
      const last = F.us.length - 1, side = (lo, hi, col, i0, i1, em) => { for (const s of [-1, 1]) { const R1 = []; for (let i = i0; i <= i1; i++) R1.push([lo, hi].map((v) => P(F.us[i], y0 + v * hs * F.hs[i], s * (w0 * F.ws[i] * (kind === 'poma' ? 1.03 : 1) + 0.04)))); skin(R1, col, em); } };
      if (kind === 'poma') { side(0.55, 1.05, C(0x27323b), 2, 6, 0.12); side(0.12, 0.24, paint, 1, 7); } else side(0.1, 0.32, paint, 1, last);
      if (kind === 'doppel') for (const s of [-1, 1]) for (let u = 0; u < len - 2; u += 2.6) { const c = P(u + 0.8, y0 + 0.95 * hs, s * (w0 + 0.03)); M.box(c[0], c[1], c[2], d, 0.75, 0.32, 0.03, K.glass, 0.12); }
      const tops = kind === 'poma' ? [[0.66, 1.98], [0.34, 2.17], [0, 2.22], [-0.34, 2.17], [-0.66, 1.98]] : [[F.pr[2][0] * 0.94, F.pr[2][1]], [0, F.top[1]], [-F.pr[2][0] * 0.94, F.pr[2][1]]]; // snow lies on the flat of the roof
      const sn = []; for (let i = 1; i < last; i++) sn.push(ring(i, tops, 0.13)); const lip = (r) => r.map((p) => [p[0], p[1] - 0.16, p[2]]); if (kind === 'poma') M.loft(sn, K.snow, mid); else skin(sn, K.snow); for (const r of [sn[0], sn[sn.length - 1]]) { const o = r === sn[0] ? [-d[0], 0, -d[1]] : [d[0], 0, d[1]]; for (let j = 1; j < r.length; j++) M.face([r[j - 1], r[j], lip(r)[j], lip(r)[j - 1]], K.snow, o); }
      for (const j of [0, tops.length - 1]) for (let i = 1; i < sn.length; i++) { const a = sn[i - 1][j], b = sn[i][j]; M.face([a, b, [b[0], b[1] - 0.16, b[2]], [a[0], a[1] - 0.16, a[2]]], K.snow, mul([q[0], 0, q[1]], j ? -1 : 1)); }
      for (let u = 0; u <= len; u += 4) { const c = P(u, 0, 0); placed.push([c[0], c[2], HG + 1.6]); }
      debug.stations = (debug.stations || []).concat({ name: S.name, e, kind, len, y, g });
    }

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
        if (steep && ((site.lifts || {})[L.name] || {}).covered) { // the tube: hoops with clear panels and a pale roof, open at both ends
          const arc = [[1.45, -0.3], [1.5, 0.75], [1.35, 1.5], [0.95, 2.1], [0.35, 2.42], [-0.35, 2.42], [-0.95, 2.1], [-1.35, 1.5], [-1.5, 0.75], [-1.45, -0.3]], pane = C(0x9fb2bd), roof = C(0xdfe5e8);
          for (let i = 2; i < P.length - 1; i++) { const A0 = P[i - 1], B0 = P[i], q = right2(A0.d); for (let j = 1; j < arc.length; j++) { const [w0, y0] = arc[j - 1], [w1, y1] = arc[j], m = [(w0 + w1) / 2, (y0 + y1) / 2 - 0.9], out = unit([q[0] * m[0], m[1], q[1] * m[0]]), f = [at(A0, w0, y0), at(B0, w0, y0), at(B0, w1, y1), at(A0, w1, y1)], c = j === 2 || j === 8 ? pane : roof; M.face(f, c, out); M.face(f.map((p) => add(p, out, -0.05)), c, mul(out, -1), 0.05); }
            if (i % 2 || i === 2 || i === P.length - 2) for (let j = 1; j < arc.length; j++) { const s = i === 2 ? A0 : B0; M.bar(at(s, arc[j - 1][0] * 1.03, arc[j - 1][1] + 0.03), at(s, arc[j][0] * 1.03, arc[j][1] + 0.03), 0.08, K.galv); } }
          for (const w of [-1.5, 1.5]) solids.push(Object.assign(P.slice(1, -1).map((s) => { const p = at(s, w, 0); return [p[0], p[2]]; }), { kind: 'wall', line: true })); }
        const e = P[P.length - 1], b = P[0]; for (const s of [e, b]) { const q = right2(s.d); for (const w of [-3.4, 3.4]) if (!nearBuilding(s.x, s.z, 9) && clear(s.x + q[0] * w, s.z + q[1] * w, 1.8, 2.6, 1.6)) { hut(s.x + q[0] * w, s.z + q[1] * w, s.d, K.timber); break; } if (P.length < 30) break; }
      } else if (L.type === 'rope_tow') { // handle tow: hauling rope at waist height, return rope overhead on posts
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
    // walk sideways from the centreline to the tree line (or a sensible run width)
    const edgeAt = (s, sd, max, inset) => { const q = right2(s.d); let w = 5; for (; w < max; w += 0.5) { const c = cls(s.x + q[0] * w * sd, s.z + q[1] * w * sd); if (c === 1 || c === 2 || c === 3 || c === 4) break; } const open = w >= max; w -= inset; return { open, x: s.x + q[0] * w * sd, z: s.z + q[1] * w * sd, w, in: [-q[0] * sd, -q[1] * sd] }; };
    const spotOK = (e, r) => { const c = cls(e.x, e.z); return c !== 2 && c !== 3 && c !== 4 && clear(e.x, e.z, 3, 6.5, r) && !nearTrail(e.x, e.z, e.open ? 15 : 6.5) && !nearTree(e.x, e.z, 2.2); }; // no tree line found: stay well between runs
    const pole = (e) => { const { x, z } = e, g = G(x, z), h = 10.5 + R() * 1.5, d = e.in, q = right2(d);
      M.tube([x, g - 1.2, z], [x, g + h, z], 0.17, 0.11, 8, K.wood); M.box(x, g + h - 0.35, z, q, 0.95, 0.06, 0.06, K.steel);
      for (const k of [-0.65, 0.65]) { const c = [x + q[0] * k + d[0] * 0.28, g + h - 0.35, z + q[1] * k + d[1] * 0.28], f = unit([d[0], -0.55, d[1]]), s = [q[0], 0, q[1]], u = cross(s, f);
        M.obox(c, mul(f, 0.13), mul(u, 0.24), mul(s, 0.3), K.dark); const o = add(c, f, 0.16); M.face([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => add(add(o, s, 0.26 * i), u, 0.2 * j)), C(0xfff3da), f, 1); }
      lamps.push([x + d[0] * 0.5, g + h - 0.45, z + d[1] * 0.5]); placed.push([x, z, 1]); solid({ x, z, r: 0.2 }, 'pole'); };
    if (plain || (site.night && site.night.lamps)) { // floodlit hill
    for (const t of ski) sample(t.pts, 6).forEach((s, i) => { for (const sd of [1, -1]) { if ((i + (sd > 0 ? 0 : 3)) % 2) continue; const e = edgeAt(s, sd, 24, 1.8);
      if (e.w > 5 && spotOK(e, 1.5) && !lamps.some((l) => Math.hypot(l[0] - e.x, l[2] - e.z) < 31) && lamps.length < 86) pole(e); } });
    { const t = world.trails.filter((q) => q.level === 'sled'); for (const k of t) sample(k.pts, 45).forEach((s, i) => { const e = edgeAt(s, i % 2 ? 1 : -1, 24, 1.2); if (e.w > 5 && lamps.length < 90 && spotOK(e, 1.5) && !lamps.some((l) => Math.hypot(l[0] - e.x, l[2] - e.z) < 30)) pole(e); }); }
    }

    const fan = (e) => { const { x, z } = e, g = G(x, z), d = e.in, q = right2(d), f = unit([d[0], 0.55, d[1]]), c = [x, g + 1.75, z]; // fan gun on a sled
      for (const k of [-0.6, 0.6]) M.box(x + q[0] * k, g + 0.12, z + q[1] * k, d, 1.1, 0.07, 0.07, K.dark); M.box(x, g + 0.3, z, d, 0.7, 0.12, 0.62, K.steel); M.box(x - d[0] * 0.5, g + 0.72, z - d[1] * 0.5, d, 0.28, 0.32, 0.4, K.blue); M.tube([x, g + 0.3, z], [x, g + 1.4, z], 0.12, 0.12, 8, K.steel);
      M.tube(add(c, f, -0.65), add(c, f, 0.55), 0.38, 0.46, 14, K.yellow); M.tube(add(c, f, 0.52), add(c, f, 0.62), 0.5, 0.5, 14, K.dark); };
    const lance = (e) => { const { x, z } = e, g = G(x, z), d = e.in, T = [x + d[0] * 3.2, g + 7.4, z + d[1] * 3.2]; // tall lance
      M.tube([x, g - 0.8, z], [x, g + 2, z], 0.1, 0.1, 8, K.blue); M.tube([x - d[0] * 0.5, g + 1.3, z - d[1] * 0.5], T, 0.07, 0.045, 7, K.galv); M.tube(T, add(T, unit([d[0], 0.4, d[1]]), 0.35), 0.13, 0.09, 8, K.dark); };
    const hydrant = (x, z) => { const g = G(x, z); M.tube([x, g - 0.5, z], [x, g + 1.05, z], 0.09, 0.09, 8, K.blue); M.box(x, g + 0.85, z, [1, 0], 0.24, 0.07, 0.07, K.orange); };
    const guns = []; for (const t of ski) if (!vr.noGuns.includes(t.name) && t.level !== 'glade') sample(t.pts, 8).forEach((s, i) => { if (i % 5 !== 2) return; const sd = Math.floor(i / 5) % 2 ? 1 : -1, e = edgeAt(s, sd, 21, 2); if (e.w < 6.8 || !spotOK(e, 2.5) || guns.length > vr.guns || guns.some((g) => Math.hypot(g[0] - e.x, g[1] - e.z) < vr.gunGap)) return;
      if (steep && !((e.x < 1500 && e.z < 1350) || e.z < 760)) return; (steep || guns.length % 3 === 1 ? fan : lance)(e); const q = s.d; hydrant(e.x - e.in[0] * 0.9 + q[0] * 1.2, e.z - e.in[1] * 0.9 + q[1] * 1.2); guns.push([e.x, e.z]); placed.push([e.x, e.z, 1.5]); solid({ x: e.x, z: e.z, r: guns.length % 3 === 2 ? 0.9 : 0.35 }, 'gun'); });
    debug.guns = guns.length;

    // blank trail signs: board plus difficulty marker, beside each trail head (Nashoba: only near the summit)
    if (steep) runSigns();
    else ski.forEach((t) => { const s = sample(t.pts, 3); if (!vr.signs(t)) return;
      for (const i of plain ? [2, 3, 5, 7, 9] : [3, 5, 7, 9, 12, 15, 18, 22]) for (const w of plain ? [7, -7, 9, -9] : [8, -8, 10.5, -10.5, 13, -13]) { const c = s[Math.min(i, s.length - 1)], q = right2(c.d), x = c.x + q[0] * w, z = c.z + q[1] * w; if (!clear(x, z, 2, 4, 1.4) || nearTrail(x, z, 4) || (!plain && nearTree(x, z, 1.6))) continue;
        const g = G(x, z), d = c.d, f = [-d[0], 0, -d[1]], o = [x + f[0] * 0.09, g + 2.05, z + f[2] * 0.09], Q = [q[0], 0, q[1]]; for (const k of [-0.8, 0.8]) M.tube([x + q[0] * k, g - 0.6, z + q[1] * k], [x + q[0] * k, g + 2.5, z + q[1] * k], 0.07, 0.07, 6, K.log);
        M.box(x, g + 2.05, z, q, 1.05, 0.3, 0.05, K.timber); M.box(x, g + 2.4, z, q, 1.1, 0.05, 0.09, K.snow);
        const m = add(o, Q, -0.72), lv = t.level, k = lv === 'novice' ? 10 : 4, a0 = lv === 'intermediate' ? Math.PI / 4 : 0; M.face(Array.from({ length: k }, (_, j) => { const u = a0 + (j / k) * 2 * Math.PI; return add(add(m, Q, 0.2 * Math.cos(u)), [0, 1, 0], 0.2 * Math.sin(u)); }), lv === 'novice' ? K.trailGreen : lv === 'intermediate' ? K.blue : K.black, f);
        M.face([[-0.42, -0.1], [0.85, -0.1], [0.85, 0.1], [-0.42, 0.1]].map(([u, v]) => add(add(o, Q, u), [0, 1, 0], v)), K.trim, f); placed.push([x, z, 1.2]); solid([[x - q[0], z - q[1]], [x + q[0], z + q[1]]], 'sign').line = true; return; } });
    // snowmaking pipe with hydrants along one tree line of the longer runs
    if (!plain) for (const t of ski) { const S = sample(steep ? t.pts.filter((p) => p[0] < 1500 && p[1] < 1350) : t.pts, 9); if (S.length < 30) continue; let run = [];
      const flush = () => { if (run.length > 5) run.forEach((p, i) => { if (i) M.tube([run[i - 1].x, G(run[i - 1].x, run[i - 1].z) + 0.4, run[i - 1].z], [p.x, G(p.x, p.z) + 0.4, p.z], 0.11, 0.11, 5, C(0x5b6469), false); if (i % 5 === 2) hydrant(p.x + p.in[0] * 0.5, p.z + p.in[1] * 0.5); else if (i % 2) M.box(p.x, G(p.x, p.z) + 0.1, p.z, [1, 0], 0.07, 0.28, 0.07, K.wood); }); run = []; };
      for (const s of S) { const e = edgeAt(s, 1, 26, 1.1), l = run[run.length - 1], c = cls(e.x, e.z); if (e.open || c === 2 || c === 3 || c === 6 || nearTrail(e.x, e.z, 7, t) || nearBuilding(e.x, e.z, 3) || nearLift(e.x, e.z, 3) || nearPlaced(e.x, e.z, 0.6) || nearTree(e.x, e.z, 0.5) || (l && Math.hypot(l.x - e.x, l.z - e.z) > 15)) flush(); else run.push(e); } flush(); }
    // ---------- tubing lanes: rounded snow berms following the slope
    if (plain) {
    const sleds = world.trails.filter((t) => t.level === 'sled');
    sleds.forEach((t, ti) => { let pts = t.pts; if (G(...pts[0]) < G(...pts[pts.length - 1])) pts = pts.slice().reverse(); const P = sample(pts, 3), n = Math.floor(P.length * 0.8);
      for (let k = ti ? -2 : -2; k <= (ti ? 2 : 4); k++) { let prev = null; for (let i = 2; i < n; i++) { const a = P[Math.max(0, i - 3)], b = P[Math.min(P.length - 1, i + 3)], d = dir2([a.x, a.z], [b.x, b.z]), q = right2(d), sgn = ti ? 1 : berms(P[0], q), x = P[i].x + q[0] * k * 4.2 * sgn, z = P[i].z + q[1] * k * 4.2 * sgn;
        if (cls(x, z) === 1 || cls(x, z) === 3 || cls(x, z) === 2 || nearLift(x, z, 3.2) || nearBuilding(x, z, 3)) { prev = null; continue; }
        const prof = [[-0.95, -0.25], [-0.5, 0.4], [0, 0.6], [0.5, 0.4], [0.95, -0.25]].map(([w, h]) => [x + q[0] * w, G(x + q[0] * w, z + q[1] * w) + h, z + q[1] * w]);
        if (prev) for (let j = 0; j < 4; j++) for (const tri of [[prev[j], prof[j], prof[j + 1]], [prev[j], prof[j + 1], prev[j + 1]]]) M.face(tri, K.snow, [0, 1, 0]); prev = prof; } } });
    function berms(p, q) { return lineDist(p.x + q[0] * 9, p.z + q[1] * 9, world.lifts.find((l) => l.name === 'Tubing Carpet West').pts) > lineDist(p.x - q[0] * 9, p.z - q[1] * 9, world.lifts.find((l) => l.name === 'Tubing Carpet West').pts) ? 1 : -1; }
    }
    // ---------- cars in the lots
    if (steep) scenery();
    else world.parking.forEach((lot, li) => { if (skip.has('cars') || skip.has('lot:' + li)) return; const p = tidy(lot.pts), e = longest(p), d = dir2(p[e], p[(e + 1) % p.length]), q = [-d[1], d[0]], o = p[e]; // rows run parallel to the longest side
      let cx = 0, cz = 0; p.forEach((v) => { cx += v[0] / p.length; cz += v[1] / p.length; }); const fill = vr.fill(cx, cz, area2(p));
      let run = 0, on = false;
      for (let r = 0; r < vr.rows; r++) { const v = 3.6 + Math.floor(r / 2) * 17 + (r % 2 ? 11.8 : 0); // stall, aisle, stall | stall, aisle, stall
        for (let u = 1.5; u < vr.stallRun; u += 2.75) { const x = o[0] + d[0] * u + q[0] * v, z = o[1] + d[1] * u + q[1] * v; if (run-- <= 0) { on = R() < fill; run = 2 + Math.floor(R() * 7); } if (!on || R() < 0.12) continue;
          let ok = !nearPlaced(x, z, 2.5) && !nearLift(x, z, 5); for (const a of [-2.5, 0, 2.5]) for (const b of [-1.1, 1.1]) { const X = x + q[0] * a + d[0] * b, Z = z + q[1] * a + d[1] * b; if (!inPoly(X, Z, p) || cls(X, Z) !== 3 || nearBuilding(X, Z, 2.2)) ok = false; }
          if (ok && debug.cars < vr.cars) { const j = (R() - 0.5) * 0.05, f = (r % 2 ? 1 : -1) * (R() < 0.2 ? -1 : 1); const D = [q[0] * f + d[0] * j, q[1] * f + d[1] * j], l = Math.hypot(...D); car(x + q[0] * (R() - 0.5) * 0.4, z + q[1] * (R() - 0.5) * 0.4, [D[0] / l, D[1] / l]); } } } });
    if (!plain) {
      // ---------- lot and entrance lights
      world.parking.forEach((lot, li) => { if (skip.has('lot:' + li) || skip.has('lights')) return; const p = tidy(lot.pts), A = area2(p); if (A < 900) return; const e = longest(p), a = p[e], b = p[(e + 1) % p.length], d = dir2(a, b), n = Math.max(1, Math.floor(dist2(a, b) / 52)); // along the long edge, looking in
        for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, x = mix(a[0], b[0], t) - d[1] * 1.2, z = mix(a[1], b[1], t) + d[0] * 1.2; if (lamps.length < 60 && clear(x, z, 2, 4, 1.2)) lotLight(x, z, [-d[1], d[0]]); } });
      // ---------- Crawford Notch Road (Route 302): poles and wires, guard rail where the ground falls away, plain signs
      const inMap = (x, z, m = 8) => x > m && z > m && x < W - m && z < D - m;
      const main = world.roads.filter((r) => r.kind === 'primary').flatMap((r) => sample(r.pts, 4)).filter((s) => inMap(s.x, s.z, 16)).sort((a, b) => a.x - b.x);
      const shoulder = (s, sd) => { const q = right2(s.d); let w = 2; while (w < 14 && cls(s.x + q[0] * w * sd, s.z + q[1] * w * sd) === 2) w += 0.5; return { x: s.x + q[0] * w * sd, z: s.z + q[1] * w * sd, w, q: [q[0] * sd, q[1] * sd] }; };
      const roadFree = (x, z) => { const c = cls(x, z); return c !== 2 && c !== 3 && c !== 6; };
      const westward = (s) => (s.d[0] < 0 ? 1 : -1); // +1 when the right-hand side of the piece is its north side
      let prev = null, lastX = -99, k = 0;
      for (const s of main) { if (s.x - lastX < 46) continue; const e = shoulder(s, westward(s)), x = e.x + e.q[0] * 1.6, z = e.z + e.q[1] * 1.6; if (!roadFree(x, z) || !clear(x, z, 2.5, 6, 1)) continue; lastX = s.x;
        const g = G(x, z), h = 10.4, a = [e.q[0], 0, e.q[1]]; M.tube([x, g - 1, z], [x, g + h, z], 0.17, 0.12, 7, K.wood); M.box(x, g + h - 0.6, z, e.q, 1.15, 0.06, 0.05, K.wood); if (k++ % 5 === 2) M.tube([x + a[0] * 0.35, g + h - 2.6, z + a[2] * 0.35], [x + a[0] * 0.35, g + h - 1.7, z + a[2] * 0.35], 0.24, 0.24, 9, K.galv);
        const T = [[-1, h - 0.45], [0, h + 0.05], [1, h - 0.45], [0.2, h - 3.1]].map(([w, v]) => [x + a[0] * w, g + v, z + a[2] * w]); if (prev && Math.hypot(x - prev.x, z - prev.z) < 110) T.forEach((t, i) => { const f = prev.T[i], sg = 0.012 * Math.hypot(x - prev.x, z - prev.z); poly3(Array.from({ length: 7 }, (_, j) => { const u = j / 6; return [mix(f[0], t[0], u), mix(f[1], t[1], u) - 4 * sg * u * (1 - u), mix(f[2], t[2], u)]; })); });
        prev = { x, z, T }; placed.push([x, z, 0.8]); solid({ x, z, r: 0.2 }, 'pole'); }
      for (const sd of [1, -1]) { let run = [], px = -99; const flush = () => { if (run.length > 4) run.forEach((p, i) => { const g = G(p.x, p.z); M.box(p.x, g + 0.3, p.z, p.q, 0.09, 0.5, 0.08, K.timberDk); if (i) { const b = run[i - 1], h = G(b.x, b.z); M.bar([b.x - b.q[0] * 0.12, h + 0.62, b.z - b.q[1] * 0.12], [p.x - p.q[0] * 0.12, g + 0.62, p.z - p.q[1] * 0.12], 0.05, K.galv, 0.32); } }); run = []; };
        for (const s of main) { if (s.x - px < 3) continue; const e = shoulder(s, sd * westward(s)); const p = { x: e.x + e.q[0] * 0.5, z: e.z + e.q[1] * 0.5, q: e.q }; const drop = G(s.x, s.z) - G(e.x + e.q[0] * 7, e.z + e.q[1] * 7), ok = drop > 1.7 && e.w < 11 && roadFree(p.x, p.z) && !nearPlaced(p.x, p.z, 0.4) && (!run.length || Math.hypot(p.x - run[run.length - 1].x, p.z - run[run.length - 1].z) < 7); if (!ok) flush(); else run.push(p); px = s.x; } flush(); }
      let sx = 120, sk = 0; for (const s of main) { if (s.x < sx) continue; const sd = sk % 2 ? 1 : -1, e = shoulder(s, sd * westward(s)), x = e.x + e.q[0] * 1.1, z = e.z + e.q[1] * 1.1; if (!roadFree(x, z) || !clear(x, z, 2, 6, 1)) continue; sx = s.x + 330; // drivers keep right: signs on the north side face west-bound cars, who come from the east
        const east = sd > 0 ? [-1, 0] : [1, 0], g = G(x, z), f = [-east[0], 0, 0], q = right2(east), t = sk % 3, o = [x + f[0] * 0.07, g + 2.2, z]; M.box(x, g + 1.1, z, [1, 0], 0.04, 1.6, 0.04, K.galv); sk++;
        const at = (r) => r.map(([u, v]) => [o[0], o[1] + v, o[2] + q[1] * u]), [shape, col] = t === 0 ? [[[-0.55, 0], [0, -0.55], [0.55, 0], [0, 0.55]], C(0xe3b01e)] : t === 1 ? [[[-0.32, -0.4], [0.32, -0.4], [0.32, 0.4], [-0.32, 0.4]], K.white] : [[[-0.75, -0.3], [0.75, -0.3], [0.75, 0.3], [-0.75, 0.3]], C(0x1f6b45)]; M.face(at(shape), col, f); M.face(at(shape).map((p) => [p[0] - f[0] * 0.03, p[1], p[2]]), K.galv, mul(f, -1)); solid({ x, z, r: 0.1 }, 'sign'); placed.push([x, z, 0.8]); }
      // ---------- the valley railroad: rails showing through the snow, ends of the ties, crossbucks where a road crosses
      for (const r of world.rails || []) { const S = sample(r.pts, 9).filter((s) => inMap(s.x, s.z, 3)); for (let i = 1; i < S.length; i++) { const a = S[i - 1], b = S[i]; if (Math.hypot(a.x - b.x, a.z - b.z) > 14) continue; const qa = right2(a.d), qb = right2(b.d);
          for (const w of [-0.72, 0.72]) { const p = [a.x + qa[0] * w, G(a.x, a.z) + 0.16, a.z + qa[1] * w], t = [b.x + qb[0] * w, G(b.x, b.z) + 0.16, b.z + qb[1] * w], v = (c, s, y) => [c[0] + qa[0] * s, c[1] + y, c[2] + qa[1] * s]; M.face([v(p, -0.04, 0), v(t, -0.04, 0), v(t, 0.04, 0), v(p, 0.04, 0)], K.galv, [0, 1, 0]); for (const s of [-0.04, 0.04]) M.face([v(p, s, 0), v(t, s, 0), v(t, s, -0.3), v(p, s, -0.3)], C(0x4a3327), [qa[0] * s, 0, qa[1] * s]); }
          for (const t of [0.15, 0.32, 0.5, 0.68, 0.85]) { const c = [mix(a.x, b.x, t), mix(a.z, b.z, t)], g = mix(G(a.x, a.z), G(b.x, b.z), t) + 0.05; if (R() < 0.25) continue; M.face([[-1.3, -0.11], [1.3, -0.11], [1.3, 0.11], [-1.3, 0.11]].map(([w, u]) => [c[0] + qa[0] * w + a.d[0] * u, g, c[1] + qa[1] * w + a.d[1] * u]), K.timberDk, [0, 1, 0]); } } }
      for (const r of world.roads) for (const l of world.rails || []) for (let i = 1; i < r.pts.length; i++) for (let j = 1; j < l.pts.length; j++) { const [a, b, c, e] = [r.pts[i - 1], r.pts[i], l.pts[j - 1], l.pts[j]], X = (b[0] - a[0]) * (e[1] - c[1]) - (b[1] - a[1]) * (e[0] - c[0]), t = ((c[0] - a[0]) * (e[1] - c[1]) - (c[1] - a[1]) * (e[0] - c[0])) / X, u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / X;
        if (!(t >= 0 && t <= 1 && u >= 0 && u <= 1)) continue; const m = [mix(a[0], b[0], t), mix(a[1], b[1], t)], d = dir2(a, b), q = right2(d); if (!inMap(m[0], m[1])) continue;
        for (const s of [-1, 1]) { const x = m[0] - d[0] * s * 5.5 + q[0] * s * 4.2, z = m[1] - d[1] * s * 5.5 + q[1] * s * 4.2, g = G(x, z); if (!clear(x, z, 1, 3, 0.5)) continue; M.tube([x, g - 0.5, z], [x, g + 3.2, z], 0.06, 0.06, 6, K.galv); for (const k of [-1, 1]) M.obox([x - d[0] * s * 0.09, g + 2.9, z - d[1] * s * 0.09], [q[0] * 0.5, 0.35 * k, q[1] * 0.5], [q[0] * -0.055 * k, 0.08, q[1] * -0.055 * k], [d[0] * 0.015, 0, d[1] * 0.015], K.white); placed.push([x, z, 0.6]); solid({ x, z, r: 0.1 }, 'sign'); } }
    }
    // ---------- trail labels: one per name on its longest mapped piece; very long runs get two
    if (plain) { const seen = {}; for (const t of world.trails) { if (seen[t.name]) continue; seen[t.name] = 1; const s = sample(t.pts, 3), c = s[Math.floor(s.length * 0.5)]; labels.push({ name: t.name, x: c.x, y: G(c.x, c.z) + 6, z: c.z, kind: 'trail', level: t.level }); } }
    else { const best = new Map(), all = [...world.trails, ...(world.glades || world.bowls || []).map((g) => ({ ...g, pts: [cen(g.pts), cen(g.pts)], glade: true }))];
      for (const t of all) { if (!t.name) continue; const l = t.pts.reduce((s, p, i) => s + (i ? dist2(t.pts[i - 1], p) : 0), 0), b = best.get(t.name); if (!b || l > b.l) best.set(t.name, { t, l }); }
      const taken = labels.map((l) => [l.x, l.z]);
      for (const [name, { t, l }] of [...best].sort((a, b) => a[1].l - b[1].l)) { const s = sample(t.pts, 6), at = l > 1100 ? [0.3, 0.72] : [0.5];
        for (const f of at) { let c = null, m = -1; for (const o of [0, 0.05, -0.05, 0.1, -0.1, 0.15, -0.15]) { const q = s[Math.max(0, Math.min(s.length - 1, Math.round(s.length * (f + o))))], r = Math.min(55, ...taken.map((p) => Math.hypot(p[0] - q.x, p[1] - q.z))); if (r > m + 8) { m = r; c = q; } } // a little up or down the run if another label is close
          taken.push([c.x, c.z]); label(name.replace(/Glad$/, 'Glade'), c.x, G(c.x, c.z) + 6, c.z, 'trail', t.level); } } }
    // ---------- Snowbird: signs where runs begin, ropes along the edge of the area, cliff warnings, cars, bridge, the neighbour's lifts
    function runSigns() {
      const heads = []; // one per name and place; pieces that merely continue a run get none
      for (const t of ski) { if (!vr.signs(t)) continue; const s = sample(t.pts, 3); if (s.length < 4 || heads.some((h) => h.t.name === t.name && Math.hypot(h.s[0].x - s[0].x, h.s[0].z - s[0].z) < 70) || ski.some((o) => o !== t && o.name === t.name && dist2(o.pts[o.pts.length - 1], t.pts[0]) < 30)) continue; heads.push({ t, s }); }
      const groups = []; for (const h of heads) { const g = groups.find((q) => q.length < 4 && Math.hypot(q[0].s[0].x - h.s[0].x, q[0].s[0].z - h.s[0].z) < 17); if (g) g.push(h); else groups.push([h]); }
      const order = ['novice', 'intermediate', 'advanced', 'expert'], flat = (x, z) => { const a = G(x + 1.5, z) - G(x - 1.5, z), b = G(x, z + 1.5) - G(x, z - 1.5); return Math.hypot(a, b) / 3 < 0.95; };
      let n = 0, miss = 0; const at = [];
      for (const g of groups) { g.sort((a, b) => order.indexOf(a.t.level) - order.indexOf(b.t.level)); let done = false;
        for (const [off, gap, no] of [[[10, 12, 14, 17], 9, [2, 3, 4, 5, 6, 7]], [[7, 8.5, 10, 12, 14], 6, [2, 3, 4, 6, 7]], [[6, 7, 9, 12], 4.5, [2, 3, 4, 6, 7]]]) { // well off the run if there is room, closer in only where there is none
          for (const h of g) { for (const i of [2, 3, 5, 7, 10, 13, 17]) { for (const w of off.flatMap((o) => [o, -o])) { const c = h.s[Math.min(i, h.s.length - 1)], q = right2(c.d), x = c.x + q[0] * w, z = c.z + q[1] * w;
            if (no.includes(cls(x, z)) || !clear(x, z, 2.5, 5, 1.6) || nearTrail(x, z, gap) || !flat(x, z) || nearTree(x, z, 1.4)) continue; post(x, z, c.d, g); done = true; break; } if (done) break; } if (done) break; } if (done) break; }
        if (done) n++; else miss++; }
      debug.signs = n; debug.signsMissed = miss; debug.signAt = at;
      function post(x, z, d, g) { at.push([x, z, d[0], d[1], g.map((h) => h.t.level[0]).join('')]); const q = right2(d), y = G(x, z), f = [-d[0], 0, -d[1]], Q = [q[0], 0, q[1]], k = g.length, H = 1.75 + k * 0.62, U = [0, 1, 0];
        for (const s of [-0.85, 0.85]) M.box(x + q[0] * s, y + H / 2 - 0.3, z + q[1] * s, d, 0.07, H / 2 + 0.35, 0.07, K.log); M.box(x, y + H + 0.08, z, q, 1.1, 0.05, 0.1, K.snow);
        g.forEach(({ t }, j) => { const c = [x + f[0] * 0.1, y + H - 0.33 - j * 0.62, z + f[2] * 0.1], b = add(c, f, 0.055), L = t.level; M.box(c[0], c[1], c[2], q, 1.05, 0.27, 0.05, K.timber); // difficulty mark, then a pale strip for the name
          const mark = (u, r, n4, a0, col) => M.face(Array.from({ length: n4 }, (_, i) => { const a = a0 + (i / n4) * 2 * Math.PI; return add(add(add(b, Q, u + r * Math.cos(a)), U, r * Math.sin(a)), f, 0.004); }), col, f), pale = (u, w) => M.face([[-w, -0.23], [w, -0.23], [w, 0.23], [-w, 0.23]].map(([i, v]) => add(add(b, Q, u + i), U, v)), K.white, f);
          if (L === 'expert') { pale(-0.65, 0.36); mark(-0.82, 0.18, 4, 0, K.black); mark(-0.48, 0.18, 4, 0, K.black); } else { pale(-0.74, 0.23); mark(-0.74, 0.19, L === 'novice' ? 10 : 4, L === 'intermediate' ? Math.PI / 4 : 0, L === 'novice' ? K.trailGreen : L === 'intermediate' ? K.blue : K.black); }
          M.face([[L === 'expert' ? -0.2 : -0.42, -0.09], [0.9, -0.09], [0.9, 0.09], [L === 'expert' ? -0.2 : -0.42, 0.09]].map(([u, v]) => add(add(b, Q, u), U, v)), K.trim, f); });
        placed.push([x, z, 1.3]); solid([[x - q[0], z - q[1]], [x + q[0], z + q[1]]], 'sign').line = true; }
    }
    function scenery() {
      const inMap = (x, z, m = 6) => x > m && z > m && x < W - m && z < D - m, bowls = world.bowls || [], used = (x, z, r) => nearTrail(x, z, r) || bowls.some((b) => inPoly(x, z, b.pts) || lineDist(x, z, b.pts, true) < r);
      // ropes on bamboo along the edge of the ski area, only where people ski close by, with a gap where a run passes. East: the line shared with Alta (OpenStreetMap); west and south: the mapped ridges
      const EDGE = [[[2799,598],[2950,780],[3045,895],[3054,965],[3065,1009],[3074,1057],[3085,1106],[3092,1177],[3091,1201],[3085,1220],[3076,1264],[3079,1301],[3084,1332],[3087,1359],[3084,1392],[3093,1413],[3113,1468],[3125,1501],[3130,1517],[3145,1537],[3143,1568],[3153,1586],[3168,1613],[3179,1675],[3272,1844],[3286,1862],[3328,1901],[3394,1952],[3420,1962],[3471,1984],[3537,1983],[3638,1973],[3694,2002],[3737,2027],[3761,2054],[3815,2083],[3887,2097],[3967,2108],[4025,2118],[4147,2176],[4290,2252]],
        [[701,3042],[669,3024],[648,2960],[626,2833],[617,2780],[624,2702],[587,2638],[577,2563],[602,2481],[604,2358],[610,2299],[583,2282],[529,2227],[478,2171],[453,2090],[446,2043],[463,2014],[477,1965],[485,1907],[483,1770],[478,1655],[455,1507]],
        [[2376,3780],[2424,3844],[2515,3886],[2607,3903],[2660,3921],[2765,3942],[2811,3939],[2837,3889],[2882,3887],[2933,3909],[3026,3958],[3146,4014],[3256,4021],[3338,4002],[3376,3987],[3570,3992],[3694,3987],[3868,3966],[4027,3959],[4111,3977]]];
      const yel = C(0xe2b21c); let rope = 0;
      for (const E of EDGE) { let last = null, n = 0; for (const s of sample(E, 10)) { const { x, z } = s, c = cls(x, z); if (!inMap(x, z) || c === 7 || c === 2 || c === 3 || nearTrail(x, z, 6) || nearLift(x, z, 7) || nearBuilding(x, z, 4) || nearPlaced(x, z, 1) || !used(x, z, 95)) { last = null; continue; }
        const y = G(x, z); M.bar([x, y - 0.3, z], [x, y + 1.35, z], 0.05, K.wood); if (last && Math.abs(y - last[1]) < 12) { M.bar([last[0], last[1] + 1.1, last[2]], [x, y + 1.1, z], 0.03, yel); rope++; } last = [x, y, z];
        if (n++ % 9 === 4) { const q = s.d; for (const k of [-1, 1]) M.box(x + q[1] * k * 0.05, y + 1.25, z - q[0] * k * 0.05, q, 0.3, 0.2, 0.012, k > 0 ? yel : K.red); } } }
      debug.rope = rope;
      // cliff warnings: crossed bamboo and a yellow diamond on the uphill side, where a run comes near a rock face below it
      const cliffs = []; for (const t of ski) sample(t.pts, 14).forEach((s) => { if (cliffs.length > 34) return; const gx = G(s.x + 4, s.z) - G(s.x - 4, s.z), gz = G(s.x, s.z + 4) - G(s.x, s.z - 4), l = Math.hypot(gx, gz); if (l < 1) return; const f = [-gx / l, -gz / l]; // downhill
        for (const u of [26, 18, 36]) { const cx = s.x + f[0] * u, cz = s.z + f[1] * u; if (cls(cx, cz) !== 7 || cliffs.some((c) => Math.hypot(c[0] - cx, c[1] - cz) < 130)) continue; let n = 0; for (let a = -10; a <= 10; a += 2) for (let b = -10; b <= 10; b += 2) if (cls(cx + a, cz + b) === 7) n++; if (n < 32) continue;
          let v = u; while (v > 7 && cls(s.x + f[0] * v, s.z + f[1] * v) === 7) v--; v -= 2; const x = s.x + f[0] * v, z = s.z + f[1] * v; if (v < 7 || !clear(x, z, 3, 6, 1.5) || nearTrail(x, z, 5) || nearTree(x, z, 1.2) || cls(x, z) === 7) continue;
          const y = G(x, z), q = right2(f), p = (a, h, k = 0) => [x + q[0] * a - f[0] * k, y + h, z + q[1] * a - f[1] * k]; for (const k of [-1, 1]) M.bar(p(-0.75 * k, -0.4), p(0.65 * k, 2.1), 0.05, K.wood); const o = [-f[0], 0, -f[1]]; M.face([p(-0.5, 1.4, 0.06), p(0, 0.9, 0.06), p(0.5, 1.4, 0.06), p(0, 1.9, 0.06)], yel, o); M.face([p(-0.5, 1.4, 0.05), p(0, 0.9, 0.05), p(0.5, 1.4, 0.05), p(0, 1.9, 0.05)], K.dark, mul(o, -1));
          M.face([p(-0.06, 1.33, 0.07), p(0.06, 1.33, 0.07), p(0.08, 1.7, 0.07), p(-0.08, 1.7, 0.07)], K.black, o); M.face([p(-0.06, 1.12, 0.07), p(0.06, 1.12, 0.07), p(0.06, 1.24, 0.07), p(-0.06, 1.24, 0.07)], K.black, o); cliffs.push([x, z]); placed.push([x, z, 1]); solid({ x, z, r: 0.25 }, 'sign'); break; } });
      debug.cliffs = cliffs.length; debug.exitYaw = lifts.map((l) => [l.name, l.exitYaw.toFixed(2), ...ctx.lanes[lifts.indexOf(l) * 2].slice(-2).flat().map(Math.round)]); debug.cliffAt = cliffs;
      // rope lines with orange flags above cliffs and on the low side of traverses, bamboo with orange discs along the drop beside mountain roads, SLOW banners where runs meet above a lift (all seen in photos; the exact spots are chosen here). None of it stands on a run.
      const org = C(0xf0641e), kit = NV.sbKit ? NV.sbKit(ctx, 5151) : null, fall = (x, z) => { const a = (G(x + 4, z) - G(x - 4, z)) / 8, b = (G(x, z + 4) - G(x, z - 4)) / 8, l = Math.hypot(a, b) || 1; return [-a / l, -b / l, l]; }, offRun = (x, z, r) => inMap(x, z) && ![2, 3, 4, 5, 6, 7].includes(cls(x, z)) && clear(x, z, 3, 7, 1) && !nearTrail(x, z, r) && !nearTree(x, z, 0.8), dressed = [];
      const pole = (x, z, h = 1.5, disc = false) => { const y = G(x, z); M.bar([x, y - 0.35, z], [x, y + h, z], 0.045, K.wood); if (disc) M.tube([x, y + h - 0.1, z - 0.02], [x, y + h - 0.1, z + 0.02], 0.13, 0.13, 8, org); };
      const flags = (P) => { P.forEach((p, i) => { pole(p[0], p[1]); if (!i) return; const a = P[i - 1], A = [a[0], G(...a) + 1.15, a[1]], B = [p[0], G(...p) + 1.15, p[1]], d = dir2(a, p), n = Math.max(2, Math.round(dist2(a, p) / 1.6)), at = (t) => [mix(A[0], B[0], t), mix(A[1], B[1], t) - 0.6 * t * (1 - t), mix(A[2], B[2], t)]; M.bar(A, at(0.5), 0.022, org); M.bar(at(0.5), B, 0.022, org);
          for (let k = 1; k < n; k++) { const c = at(k / n), f = [[c[0] - d[0] * 0.09, c[1], c[2] - d[1] * 0.09], [c[0] + d[0] * 0.09, c[1], c[2] + d[1] * 0.09], [c[0], c[1] - 0.24, c[2]]]; for (const s of [-1, 1]) M.face(f, org, [d[1] * s, 0, -d[0] * s]); } }); dressed.push(P); };
      const free = (x, z, r) => !dressed.some((P) => P.some((p) => Math.hypot(p[0] - x, p[1] - z) < r));
      // follow the slope sideways from a start point, both ways, as long as the ground stays free
      const contour = (x, z, r, n) => { const P = [[x, z]]; for (const s of [1, -1]) { let q = [x, z]; for (let k = 0; k < n; k++) { const f = fall(...q), t = [q[0] - f[1] * s * 5, q[1] + f[0] * s * 5], m = [(q[0] + t[0]) / 2, (q[1] + t[1]) / 2]; if (!offRun(t[0], t[1], r) || nearTrail(m[0], m[1], r) || Math.abs(G(...t) - G(...q)) > 2.5) break; if (s > 0) P.push(t); else P.unshift(t); q = t; } } return P; };
      let ropes = 0, discs = 0, banners = 0; for (const [x, z] of cliffs) { const f = fall(x, z), s = [x + f[0] * 1.2, z + f[1] * 1.2]; if (ropes >= 14 || nearTrail(s[0], s[1], 6) || cls(...s) === 7 || !free(...s, 60)) continue; const P = contour(...s, 6, 3); if (P.length > 2) { flags(P); ropes++; } }
      for (const t of ski) { if (t.kind !== 'traverse' && t.kind !== 'road') continue; const road = t.kind === 'road', S = sample(t.pts, road ? 11 : 5); let run = [], last = -99, made = 0; const flush = (i) => { if (run.length > 3 && made < (road ? 2 : 1) && (road ? discs < 90 : ropes < 24)) { if (road) { run.forEach((p) => pole(p[0], p[1], 1.6, true)); dressed.push(run); discs += run.length; } else { flags(run); ropes++; } made++; last = i; } run = []; };
        S.forEach((s, i) => { const q = right2(s.d), f = fall(s.x, s.z), sd = f[0] * q[0] + f[1] * q[1] > 0 ? 1 : -1, w = 7, x = s.x + q[0] * w * sd, z = s.z + q[1] * w * sd, g = fall(x + q[0] * 6 * sd, z + q[1] * 6 * sd); if (i > last + 22 && run.length < 7 && g[2] > 0.62 && offRun(x, z, 6) && free(x, z, 30) && (!run.length || dist2(run[run.length - 1], [x, z]) < 14)) run.push([x, z]); else flush(i); }); flush(1e9); }
      if (kit) for (const l of lifts) { const [bx, bz] = l.pts[0]; let k = 0; for (const t of ski) { if (k > 1 || t.level === 'expert') break; const S = sample(t.pts, 6); for (let i = 2; i < S.length - 2; i++) { const s = S[i], e = Math.hypot(s.x - bx, s.z - bz), n = S[i + 2]; if (e < 45 || e > 125 || Math.hypot(n.x - bx, n.z - bz) > e || G(s.x, s.z) < G(bx, bz) + 3) continue; const q = right2(s.d); let ok = null; for (const w of [8.5, -8.5, 10.5, -10.5]) { const x = s.x + q[0] * w, z = s.z + q[1] * w; if ([0, 1.5, -1.5].every((u) => inMap(x, z) && ![2, 3, 4, 6, 7].includes(cls(x + q[0] * u, z + q[1] * u)) && clear(x + q[0] * u, z + q[1] * u, 3, 7, 1.4) && !nearTrail(x + q[0] * u, z + q[1] * u, 6) && !nearTree(x + q[0] * u, z + q[1] * u, 1)) && free(x, z, 40)) { ok = [x, z]; break; } }
          if (!ok) continue; const [x, z] = ok, a = [x - q[0] * 1.5, z - q[1] * 1.5], b = [x + q[0] * 1.5, z + q[1] * 1.5], yg = [G(...a), G(...b)], ya = Math.max(...yg), yb = ya, N = [-s.d[0], 0, -s.d[1]]; for (const [p, y] of [[a, yg[0]], [b, yg[1]]]) M.bar([p[0], y - 0.4, p[1]], [p[0], ya + 1.9, p[1]], 0.05, K.wood); const v = (p, y, o) => [p[0] + N[0] * o, y, p[1] + N[2] * o]; for (const o of [0.02, -0.02]) M.face([v(a, ya + 0.85, o), v(b, yb + 0.85, o), v(b, yb + 1.75, o), v(a, ya + 1.75, o)], org, mul(N, Math.sign(o)));
          for (const o of [1, -1]) kit.text([x + N[0] * 0.04 * o, ya + 1.3, z + N[2] * 0.04 * o], mul(N, o), 'SLOW', 0.55, K.black, 0.9); solid([a, b], 'sign').line = true; dressed.push([ok]); placed.push([x, z, 1.8]); banners++; k++; break; } } }
      debug.dress = { ropes, discs, banners, at: dressed.map((P) => P[0].map(Math.round)), lines: dressed };
      // cars where the photo shows them or their painted stalls: [share taken, centre line of the row]; noses at right angles to the row. The Gad Valley lots are empty in the photo and are filled here as on a ski day
      const ROWS = [[0.9, 1880, 292, 1923, 276, 1950, 266.5, 1992, 258.5, 2035, 259.5], [0.95, 2104, 260, 2134, 277, 2158, 294, 2169, 304, 2181, 326, 2199, 340], [0.8, 2073, 234, 2110, 209], [0.6, 2135, 210, 2152, 206], [0.85, 2212, 288, 2212, 315, 2208, 329], [0.7, 2237, 292, 2234, 313], [0.95, 2256, 294, 2245, 338], [0.9, 2194, 370, 2215, 347], [0.85, 2222, 372, 2222, 397], [0.85, 2234, 363, 2234, 397], [0.85, 2245, 372, 2244, 408], [0.8, 2195, 380, 2208, 404],
        [0.9, 1398, 622, 1403, 640], [0.9, 1417, 615, 1417, 637], [0.9, 1422.6, 617, 1422.6, 636], [0.9, 1436.5, 613, 1435, 638], [0.8, 1485, 608, 1484, 627], [0.95, 1496.5, 602, 1496, 640], [0.95, 1502.6, 602, 1502, 640], [0.85, 1514, 607, 1512, 632], [0.85, 1520, 605, 1518, 632], [0.85, 1578, 666, 1600, 666, 1647, 652], [0.85, 1620, 690, 1640, 668], [0.5, 1390, 652, 1450, 673, 1520, 695, 1587, 704], [0.6, 1658, 663, 1698, 598],
        [0.9, 973, 690, 1027, 692], [0.75, 955, 727, 1045, 712], [0.75, 956, 732.6, 1046, 717.6], [0.8, 975, 769, 1075, 756], [0.75, 965, 781, 1081, 765], [0.75, 965, 786.4, 1080, 770.4], [0.75, 931, 804, 1042, 798], [0.7, 931, 809.4, 1042, 803.4], [0.8, 1150, 715, 1196, 706], [0.55, 690, 862, 820, 838]];
      const parked = []; if (!skip.has('cars')) ROWS.forEach((r, ri) => { if (ri === 0 && skip.has('cars:road')) return; const [fill, ...v] = r, p = []; for (let i = 0; i < v.length; i += 2) p.push([v[i], v[i + 1]]); let run = 0, on = false;
        sample(p, 2.75).forEach((s) => { if (run-- <= 0) { on = R() < fill; run = 1 + Math.floor(R() * 5); } const { x, z } = s; if (!on || debug.cars >= vr.cars || world.parking.some((l, li) => skip.has('lot:' + li) && inPoly(x, z, l.pts)) || nearPlaced(x, z, 1.6) || nearLift(x, z, 6) || nearTrail(x, z, 5.5) || nearBuilding(x, z, 2.6) || ![[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].some(([a, b]) => [2, 3].includes(cls(x + a, z + b))) || nearTree(x, z, 1.6) || parked.some((q) => Math.hypot(q[0] - x, q[1] - z) < 2.3)) return;
          const q = right2(s.d), f = R() < 0.3 ? -1 : 1, j = (R() - 0.5) * 0.08, e = Math.hypot(1, j); parked.push([x, z]); car(x, z, [(q[0] * f + s.d[0] * j) / e, (q[1] * f + s.d[1] * j) / e]); }); });
      // the bridge of the bypass road over the creek
      if (!skip.has('bridge:bypass')) for (const r of world.roads.filter((q) => q.bridge)) { const a0 = r.pts[0], b0 = r.pts[r.pts.length - 1]; if (!inMap(...a0) || !inMap(...b0)) continue; const d0 = dir2(a0, b0), L0 = dist2(a0, b0), bow = r.pts.length > 2 ? r.pts[1] : null, mid = [mix(a0[0], b0[0], 0.5), mix(a0[1], b0[1], 0.5)], at = (t) => { const u = -5 + t * (L0 + 10), w = Math.sin(Math.PI * Math.max(0, Math.min(1, u / L0))); return [a0[0] + d0[0] * u + (bow ? bow[0] - mid[0] : 0) * w * 0.6, a0[1] + d0[1] * u + (bow ? bow[1] - mid[1] : 0) * w * 0.6]; };
        const n = 10, hw = 4.6, y0 = G(...at(0)) + 0.12, y1 = G(...at(1)) + 0.12, S = Array.from({ length: n + 1 }, (_, i) => at(i / n)), H = (i) => mix(y0, y1, i / n), q = right2(d0), v = (i, w, y) => [S[i][0] + q[0] * w, H(i) + y, S[i][1] + q[1] * w], asph = C(0x55575a), conc = C(0x9a9890);
        for (let i = 1; i <= n; i++) { M.face([v(i - 1, -hw, 0), v(i, -hw, 0), v(i, hw, 0), v(i - 1, hw, 0)], asph, [0, 1, 0]); M.face([v(i - 1, -hw, -0.9), v(i, -hw, -0.9), v(i, hw, -0.9), v(i - 1, hw, -0.9)], conc, [0, -1, 0]);
          for (const s of [-1, 1]) { const o = [q[0] * s, 0, q[1] * s]; M.face([v(i - 1, s * hw, -0.9), v(i, s * hw, -0.9), v(i, s * hw, 0.85), v(i - 1, s * hw, 0.85)], conc, o); M.face([v(i - 1, s * (hw - 0.3), 0), v(i, s * (hw - 0.3), 0), v(i, s * (hw - 0.3), 0.85), v(i - 1, s * (hw - 0.3), 0.85)], conc, mul(o, -1)); M.face([v(i - 1, s * hw, 0.87), v(i, s * hw, 0.87), v(i, s * (hw - 0.3), 0.87), v(i - 1, s * (hw - 0.3), 0.87)], K.snow, [0, 1, 0]); } }
        for (const i of [2, 8]) { const g = Math.min(G(S[i][0] + q[0] * 4, S[i][1] + q[1] * 4), G(S[i][0] - q[0] * 4, S[i][1] - q[1] * 4)) - 1.5; if (H(i) - g > 2.6) M.box(S[i][0], (g + H(i) - 0.8) / 2, S[i][1], d0, 0.6, (H(i) - 0.8 - g) / 2, hw - 0.5, conc); }
        for (let i = 0; i <= n; i++) for (let w = -6; w <= 6; w++) for (let u = -2; u <= 2; u++) { const X = Math.round(S[i][0] + q[0] * w + d0[0] * u), Z = Math.round(S[i][1] + q[1] * w + d0[1] * u), k = Z * W + X; if (engine.cls[k] === 2 && H(i) - G(X, Z) > 1.6) engine.cls[k] = 0; } } // no asphalt painted on the gully floor
      // guard rail where the ground falls away beside the road
      const roadFree = (x, z) => { const c = cls(x, z); return c !== 2 && c !== 3 && c !== 6; };
      for (const r of world.roads) { if (r.kind !== 'secondary' && r.kind !== 'tertiary') continue; const S = sample(r.pts, 4); for (const sd of [1, -1]) { let run = []; const flush = () => { if (run.length > 4) run.forEach((p, i) => { const g = G(p.x, p.z); M.box(p.x, g + 0.3, p.z, p.q, 0.09, 0.5, 0.08, K.timberDk); if (i) { const b = run[i - 1], h = G(b.x, b.z); M.bar([b.x, h + 0.62, b.z], [p.x, g + 0.62, p.z], 0.05, K.galv, 0.32); } }); run = []; };
        for (const s of S) { const q = right2(s.d); let w = 2; while (w < 12 && [2, 3].includes(cls(s.x + q[0] * w * sd, s.z + q[1] * w * sd))) w += 0.5; const x = s.x + q[0] * (w + 0.6) * sd, z = s.z + q[1] * (w + 0.6) * sd; if (inMap(x, z) && w < 10 && G(s.x, s.z) - G(x + q[0] * 6 * sd, z + q[1] * 6 * sd) > 2 && Math.abs(G(x, z) - G(s.x, s.z)) < 1.5 && roadFree(x, z) && !nearPlaced(x, z, 0.4) && !nearTrail(x, z, 5) && !nearBuilding(x, z, 2)) run.push({ x, z, q: [q[0] * sd, q[1] * sd] }); else flush(); } flush(); } }
      // Alta's lifts over the ridge: towers and ropes only
      const far = engine.horizon && engine.horizon.mid, hAt = (x, z) => { if (inMap(x, z, 2) || !far) return G(x, z); const u = (x - far.x0) / far.cell - 0.5, v = (z - far.z0) / far.cell - 0.5, i = Math.max(0, Math.min(far.n - 2, Math.floor(u))), j = Math.max(0, Math.min(far.n - 2, Math.floor(v))), h = far.h, k = j * far.n + i; return mix(mix(h[k], h[k + 1], u - i), mix(h[k + far.n], h[k + far.n + 1], u - i), v - j); };
      for (const l of (world.scenery && world.scenery.lifts) || []) { const p = l.pts.slice(); if (hAt(...p[0]) > hAt(...p[p.length - 1])) p.reverse(); const n = p.length, top = p.map((q, i) => hAt(...q) + (i === 0 || i === n - 1 ? 4.5 : 10.5));
        for (let it = 0; it < 30; it++) for (let i = 0; i < n - 1; i++) for (const t of [0.25, 0.5, 0.75]) { const L = dist2(p[i], p[i + 1]), lack = hAt(mix(p[i][0], p[i + 1][0], t), mix(p[i][1], p[i + 1][1], t)) + 6 - mix(top[i], top[i + 1], t) + 0.076 * L * t * (1 - t); if (lack > 0) { if (i) top[i] += lack * (1 - t); if (i < n - 2) top[i + 1] += lack * t; } }
        const near = (q) => q[0] > -200 && q[0] < W + 600 && q[1] > -400 && q[1] < D + 200; p.forEach((q, i) => { const d = dir2(p[Math.max(0, i - 1)], p[Math.min(n - 1, i + 1)]), o = right2(d), g = hAt(...q); if (near(q)) { M.tube([q[0], g - 2, q[1]], [q[0], top[i] + 0.6, q[1]], 0.45, 0.3, 6, K.galv, false); M.box(q[0], top[i] + 0.7, q[1], o, 3, 0.16, 0.16, K.galv); if (i === 0 || i === n - 1) M.box(q[0], top[i] + 1.2, q[1], d, 7, 1.2, 3.2, C(0x565c61)); if (inMap(...q)) solid({ x: q[0], z: q[1], r: 0.5 }, 'tower'); }
          if (i && near(q) && near(p[i - 1])) { const b = p[i - 1], L = dist2(b, q), k = Math.max(3, Math.round(L / 14)); for (const s of [-2.9, 2.9]) poly3(Array.from({ length: k + 1 }, (_, j) => { const t = j / k; return [mix(b[0], q[0], t) + o[0] * s, mix(top[i - 1], top[i], t) - 0.076 * L * t * (1 - t), mix(b[1], q[1], t) + o[1] * s]; })); } }); }
    }
    const stations = lifts.flatMap((l) => l.ends.map((e, k) => ({ lift: l.name, end: k ? 'top' : 'bottom', det: l.det, HG: l.HG, ...e })));
    NV.buildModels.debug = debug;
    const chair2 = chairMesh(2), chair3 = chairMesh(3), kinds = plain ? { double: chair2, triple: chair3 } : steep ? { double: chair2, quad: chairMesh(4), quadHS: chairMesh(4, true) } : { triple: chair3, quad: chairMesh(4), quadHS: chairMesh(4, true) };
    const out = { mesh: M.done(), chair: plain ? chair3 : kinds.quad, chair2, chair3, chairs: kinds, chairPaths, lines: { pos: new Float32Array(lines) }, lamps, labels, solids, stations, guns: guns.map(([x, z]) => ({ x, y: G(x, z), z })) };
    if (steep) { // floors above the ground, moving things that are not chairs, and the way under the ridge
      out.decks = ctx.decks; out.movers = ctx.movers; out.terrainHoles = ctx.terrainHoles; out.interiors = ctx.interiors; const into = (list, more) => { for (const m of [].concat(more || [])) if (m && !list.includes(m)) list.push(m); };
      for (const [k, f] of [['tram', NV.createTram], ['tunnel', NV.createTunnel]]) if (f) try { const o = f(world, engine, out); if (!o) continue; out[k] = o; into(out.movers, o.mover); into(out.terrainHoles, o.holes); into(out.interiors, o.interior); } catch (e) { console.error(k + ' failed', e); } }
    return out;
  };
})();
