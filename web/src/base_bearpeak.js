// The hand-built Bear Peak side of Attitash: base lodge, Grand Summit Hotel with its pool and drive, lift mazes, Abenaki Quad's bottom and the summit.
// Plan shapes, ridge lines, dormers, the pool, the barn and the summit huts are traced from the aerial photo and the map footprints.
// Storey heights are estimated from shadow lengths; wall colours, window layout, furniture and signs are modelled guesses unless a note says otherwise.
(() => {
  const NV = (window.NV = window.NV || {});
  const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const mix = (a, b, t) => a + (b - a) * t, len2 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const dir2 = (a, b) => { const l = len2(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // plain block capitals as strokes on a 4 x 6 grid
  const FONT = { A: '0026 2640 1232', B: '0006 0636 3643 4303 4340 4000', D: '0006 0626 2644 4442 4220 2000', F: '0006 0646 0333', Y: '0623 4623 2023', E: '4000 0006 0646 0333', G: '4606 0600 0040 4043 4323', C: '4606 0600 0040', H: '0006 4046 0343', I: '2026', K: '0006 0346 0340', L: '0600 0040', M: '0006 0623 2346 4640', N: '0006 0640 4046', O: '0006 0646 4640 4000', P: '0006 0646 4643 4303', R: '0006 0646 4643 4303 1340', S: '4606 0603 0343 4340 4000', T: '0646 2620', U: '0600 0040 4046' };

  function bearPeak(ctx) {
    const { M, K, C, G, engine, world } = ctx, R = rng(7707), UP = [0, 1, 0], DN = [0, -1, 0];
    const solid = (s) => { (ctx.solid || ((q) => ctx.solids && ctx.solids.push(q)))(s, 'place'); if (ctx.keep) { if (!Array.isArray(s)) ctx.keep(s.x, s.z, s.r + 1); else if (s.length > 3) for (const p of s) ctx.keep(p[0], p[1], 2.5); } }, claim = (b) => b && ctx.claim && ctx.claim(b);
    const nSolid = ctx.solids ? ctx.solids.length : 0, clear = [], people = [], yawTo = (d) => Math.atan2(d[0], -d[1]); // clear: ground that is built over but not solid
    const inPoly = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
    const claimAt = (x, z) => claim(world.buildings.find((b) => inPoly(x, z, b.pts)));
    const V = (p, y) => [p[0], y, p[1]], shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
    const COL = {
      wall: C(0xd3c5aa), wall2: C(0xb9a88b), gable: C(0xded3bb), trim: C(0xe8e4d8), shingle: C(0x5a5f64), stone: C(0x7d776d), rail: C(0xddd8ca), door: C(0x4a2f20), water: C(0x3fa6b5),
      lodge: C(0x7b5a3c), lodgeTrim: C(0x3f5b49), greenRoof: C(0x2f5a4a), barn: C(0x8b8b86), warm: C(0xffd9a0), fire: C(0xff9a3c), fir: C(0x24402c), deck: C(0x8d7b66),
    };

    // ---------- shared parts
    // local frame: u along heading d, w to its right, y up
    const frame = (o, d) => ({ o, d, r: [-d[1], d[0]], p: (u, w) => [o[0] + d[0] * u - d[1] * w, o[1] + d[1] * u + d[0] * w] });
    const minG = (p) => { let m = 1e9; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; for (let t = 0; t < 1; t += 0.1) m = Math.min(m, G(mix(a[0], b[0], t), mix(a[1], b[1], t))); } return m; };
    // a wall from a to b (outward n) in soft horizontal bands, so siding reads as boards up close
    function boards(a, b, y0, y1, col, n, step = 0.36) {
      const k = Math.max(1, Math.round((y1 - y0) / step));
      for (let i = 0; i < k; i++) { const p = mix(y0, y1, i / k), q = mix(y0, y1, (i + 1) / k); M.face([V(a, p), V(b, p), V(b, q), V(a, q)], i % 2 ? shade(col, 0.9) : col, n); }
    }
    // rough stonework: blocks of slightly different grey, joints staggered
    function stone(a, b, y0, y1, n, col = COL.stone) {
      const L = len2(a, b), rows = Math.max(1, Math.round((y1 - y0) / 0.55)), k = Math.max(1, Math.round(L / 1.25)), out = [n[0] * 0.1, n[2] * 0.1];
      const at = (t) => [mix(a[0], b[0], t) + out[0], mix(a[1], b[1], t) + out[1]];
      for (let r = 0; r < rows; r++) { let prev = 0; const p = mix(y0, y1, r / rows), q = mix(y0, y1, (r + 1) / rows);
        for (let i = 1; i <= k; i++) { const t = i === k ? 1 : (i - (r % 2) * 0.5 + (R() - 0.5) * 0.3) / k; M.face([V(at(prev), p), V(at(t), p), V(at(t), q), V(at(prev), q)], shade(col, 0.72 + R() * 0.5), n); prev = t; } }
      M.face([V(a, y1), V(b, y1), V(at(1), y1), V(at(0), y1)], K.snow, UP);
    }
    // framed window centred at s along a->b, outward n; returns nothing, skips itself where snow would cover it
    function pane(a, d, n, s, y, w, h, o = {}) {
      const cx = a[0] + d[0] * s, cz = a[1] + d[1] * s; if (G(cx + n[0], cz + n[2]) > y + 0.1) return;
      const T = o.trim || COL.trim, z = o.off || 0, q = (u, v, e) => [cx + d[0] * u + n[0] * (e + z), y + v, cz + d[1] * u + n[2] * (e + z)], f = 0.11;
      M.box(cx + n[0] * (0.05 + z), y + h / 2, cz + n[2] * (0.05 + z), d, w / 2 + f, h / 2 + f, 0.07, T);
      if (!o.plain) M.box(cx + n[0] * (0.12 + z), y - f, cz + n[2] * (0.12 + z), d, w / 2 + 0.2, 0.05, 0.13, T);
      const cols = o.cols || 1, rows = o.rows || 1, e = o.emi ?? (R() < 0.42 ? 0.015 : 0.45 + 0.5 * R());
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const u0 = -w / 2 + (i * w) / cols + (i ? 0.035 : 0), u1 = -w / 2 + ((i + 1) * w) / cols - (i < cols - 1 ? 0.035 : 0), v0 = (j * h) / rows + (j ? 0.03 : 0), v1 = ((j + 1) * h) / rows - (j < rows - 1 ? 0.03 : 0); M.face([q(u0, v0, 0.16), q(u1, v0, 0.16), q(u1, v1, 0.16), q(u0, v1, 0.16)], K.glass, n, e); }
    }
    function door(a, d, n, s, y, w, h, col = COL.door, glow = 0.85) {
      const cx = a[0] + d[0] * s, cz = a[1] + d[1] * s, q = (u, v, e) => [cx + d[0] * u + n[0] * e, y + v, cz + d[1] * u + n[2] * e];
      M.box(cx + n[0] * 0.08, y + h / 2, cz + n[2] * 0.08, d, w / 2 + 0.14, h / 2 + 0.1, 0.1, col === COL.lodgeTrim ? K.log : COL.trim);
      const k = w > 1.4 ? 2 : 1; for (let i = 0; i < k; i++) { const u0 = -w / 2 + (i * w) / k + 0.03, u1 = -w / 2 + ((i + 1) * w) / k - 0.03; M.face([q(u0, 0.03, 0.2), q(u1, 0.03, 0.2), q(u1, h, 0.2), q(u0, h, 0.2)], col, n); if (glow) M.face([q(u0 + 0.13, 0.35, 0.22), q(u1 - 0.13, 0.35, 0.22), q(u1 - 0.13, h - 0.15, 0.22), q(u0 + 0.13, h - 0.15, 0.22)], K.glass, n, glow); }
      M.box(cx + n[0] * 0.8, y - 0.35, cz + n[2] * 0.8, d, w / 2 + 0.5, 0.36, 0.75, K.concrete);
    }
    // gable roof slab over plan quad [nA, nB, sB, sA]; ridge joins the middles of the A and B ends
    function roof(q, eave, pitch, o = {}) {
      const [nA, nB, sB, sA] = q, d = dir2(nA, nB), oh = o.oh ?? 0.7, e = o.end || [0, 0], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], rA = mid(nA, sA), rB = mid(nB, sB);
      const half = Math.abs((nA[0] - rA[0]) * -d[1] + (nA[1] - rA[1]) * d[0]), top = eave + half * pitch, lift = (p, s, k) => [p[0] + d[0] * k + d[1] * s, p[1] + d[1] * k - d[0] * s];
      const col = o.roof || COL.shingle, tr = o.trim || COL.trim, bare = o.bare ?? 0.55, S = o.snow ?? 0.24;
      for (const s of [1, -1]) { const a = s > 0 ? nA : sA, b = s > 0 ? nB : sB, A = lift(a, s * oh, -e[0]), B = lift(b, s * oh, e[1]), a1 = lift(a, s * (oh - bare), -e[0]), b1 = lift(b, s * (oh - bare), e[1]), RA = lift(rA, 0, -e[0]), RB = lift(rB, 0, e[1]);
        const lo = eave - oh * pitch, m = eave - (oh - bare) * pitch, out = [d[1] * s, 0, -d[0] * s], t = 0.2;
        M.face([V(A, lo), V(B, lo), V(RB, top), V(RA, top)], tr, DN);
        if (bare) M.face([V(A, lo + t), V(B, lo + t), V(b1, m + t), V(a1, m + t)], col, UP);
        M.face([V(a1, m + t + S), V(b1, m + t + S), V(RB, top + t + S), V(RA, top + t + S)], o.top || K.snow, UP);
        M.face([V(a1, m + t), V(b1, m + t), V(b1, m + t + S), V(a1, m + t + S)], K.snow, out);
        M.face([V(A, lo - 0.08), V(B, lo - 0.08), V(B, lo + t), V(A, lo + t)], tr, out);
        for (const [P, P1, RR, x] of [[A, a1, RA, -1], [B, b1, RB, 1]]) { const f = [d[0] * x, 0, d[1] * x]; M.face([V(P, lo - 0.12), V(RR, top - 0.12), V(RR, top + t), V(P, lo + t)], tr, f); M.face([V(P1, m + t), V(RR, top + t), V(RR, top + t + S), V(P1, m + t + S)], K.snow, f); }
        if (o.guard) for (const k of [0.16]) { const g0 = [mix(a1[0], RA[0], k), mix(a1[1], RA[1], k)], g1 = [mix(b1[0], RB[0], k), mix(b1[1], RB[1], k)], y = mix(m, top, k) + t + S + 0.05; M.bar(V(g0, y), V(g1, y), 0.06, K.steel); }
      }
      return top;
    }
    // gabled house on a plan quad: stone base to `ft`, siding above, gable ends where o.end > 0
    function house(q, base, ft, eave, pitch, o = {}) {
      const [nA, nB, sB, sA] = q, d = dir2(nA, nB), N = [d[1], 0, -d[0]], S = [-d[1], 0, d[0]], wall = o.wall || COL.wall, top = roof(q, eave, pitch, o), up = o.split || eave;
      for (const [a, b, n] of [[nA, nB, N], [sA, sB, S]]) { stone(a, b, base, ft, n, o.stone); boards(a, b, ft, Math.min(up, eave), wall, n); if (up < eave) { boards(a, b, up, eave, o.wallUp || COL.gable, n); M.box((a[0] + b[0]) / 2 + n[0] * 0.06, up, (a[1] + b[1]) / 2 + n[2] * 0.06, d, len2(a, b) / 2, 0.14, 0.1, COL.trim); }
        M.box((a[0] + b[0]) / 2 + n[0] * 0.05, eave - 0.32, (a[1] + b[1]) / 2 + n[2] * 0.05, d, len2(a, b) / 2, 0.2, 0.08, o.trim || COL.trim); }
      const E = o.end || [0, 0]; for (const [a, b, x, on] of [[nA, sA, -1, E[0]], [nB, sB, 1, E[1]]]) { const f0 = dir2(a, b), n0 = [f0[1], 0, -f0[0]], k = n0[0] * d[0] * x + n0[2] * d[1] * x > 0 ? 1 : -1, n = [n0[0] * k, 0, n0[2] * k], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (on) { stone(a, b, base, ft, n, o.stone); boards(a, b, ft, Math.min(up, eave), wall, n); if (up < eave) boards(a, b, up, eave, o.wallUp || COL.gable, n); for (const c of [a, b]) M.box(c[0], (ft + eave) / 2, c[1], d, 0.16, (eave - ft) / 2, 0.16, o.trim || COL.trim); }
        else M.face([V(a, base), V(b, base), V(b, eave), V(a, eave)], wall, n);
        M.face([V(a, eave), V(b, eave), V(m, top)], o.gable || COL.gable, n); if (on) M.box(m[0] + n[0] * 0.05, eave, m[1] + n[2] * 0.05, f0, len2(a, b) / 2, 0.14, 0.1, o.trim || COL.trim); }
      return top;
    }
    const quad = (F, u0, u1, w0, w1) => [F.p(u0, w0), F.p(u1, w0), F.p(u1, w1), F.p(u0, w1)];
    // flat-roofed box with a parapet and snow
    function flat(q, base, ft, top, wall, o = {}) {
      const c = q.reduce((s, p) => [s[0] + p[0] / q.length, s[1] + p[1] / q.length], [0, 0]);
      q.forEach((a, i) => { const b = q[(i + 1) % q.length], d = dir2(a, b); let n = [d[1], 0, -d[0]]; if ((a[0] - c[0]) * n[0] + (a[1] - c[1]) * n[2] < 0) n = [-n[0], 0, -n[2]]; if (ft > base) stone(a, b, base, ft, n, o.stone); boards(a, b, ft, top, wall, n); M.box((a[0] + b[0]) / 2, top + 0.12, (a[1] + b[1]) / 2, d, len2(a, b) / 2 + 0.16, 0.24, 0.16, COL.trim); M.box((a[0] + b[0]) / 2, top + 0.4, (a[1] + b[1]) / 2, d, len2(a, b) / 2 + 0.14, 0.05, 0.13, K.snow); });
      M.face(q.map((p) => V(p, top + 0.24)), K.snow, UP);
    }
    // gabled dormer rising from the facade a->b at s; the main roof climbs at `pitch` from `eave`
    function dormer(a, d, n, s, eave, pitch, w, rise, o = {}) {
      const c = [a[0] + d[0] * s, a[1] + d[1] * s], pt = (u, y, e) => [c[0] + d[0] * u + n[0] * e, y, c[1] + d[1] * u + n[2] * e], hw = w / 2, ye = eave + rise, pk = 0.75, yt = ye + hw * pk, f = 0.12 + (o.out || 0), oh = 0.45, foot = eave - (o.drop ?? 0.35);
      const back = (y) => -(y - eave) / pitch, S = 0.22;
      M.face([pt(-hw, foot, f), pt(hw, foot, f), pt(hw, ye, f), pt(0, yt, f), pt(-hw, ye, f)], o.col || COL.gable, n);
      for (const x of [-1, 1]) { const o2 = [d[0] * x, 0, d[1] * x]; M.face([pt(x * hw, foot, f), pt(x * hw, ye, f), pt(x * hw, ye, back(ye)), pt(x * hw, foot, 0)], o.col || COL.gable, o2);
        const eu = x * (hw + 0.35), ey = ye - 0.35 * pk, A = pt(eu, ey, f + oh), B = pt(0, yt, f + oh), D = pt(0, yt, back(yt) - 0.6), E = pt(eu, ey, back(ey) - 0.4), h = (p, t) => add(p, UP, t);
        M.face([A, B, D, E], COL.trim, DN); M.face([h(A, S + 0.14), h(B, S + 0.14), h(D, S + 0.14), h(E, S + 0.14)], K.snow, UP);
        M.face([h(A, -0.1), h(B, -0.1), h(B, 0.14), h(A, 0.14)], COL.trim, n); M.face([h(A, 0.14), h(B, 0.14), h(B, S + 0.14), h(A, S + 0.14)], K.snow, n);
        M.face([h(A, 0), h(E, 0), h(E, S + 0.14), h(A, S + 0.14)], K.snow, o2); M.box(...pt(x * hw, (foot + ye) / 2, f), d, 0.09, (ye - foot) / 2, 0.07, COL.trim); }
      const big = w > 3.4, wy = eave + (big ? 0.15 : 0.05); pane(a, d, n, s, wy, big ? 2.1 : 1.0, big ? 1.75 : 1.15, { off: f, cols: big ? 2 : 1, rows: big ? 2 : 1 });
      if (big) M.box(...pt(0, ye + 0.32, f + 0.02), d, hw * 0.62, 0.07, 0.05, COL.trim);
    }
    function rails(pts, y, o = {}) { // posts, two rails and balusters
      for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], L = len2(a, b), k = Math.max(1, Math.round(L / (o.step || 1.8))), c = o.col || COL.rail, h = o.h || 1.05;
        for (let j = 0; j <= k; j++) { const t = j / k, p = [mix(a[0], b[0], t), mix(a[1], b[1], t)], g = o.ground ? G(p[0], p[1]) : y; M.box(p[0], g + h / 2 - 0.1, p[1], [1, 0], 0.05, h / 2 + 0.12, 0.05, c); if (o.snow !== false) M.box(p[0], g + h + 0.06, p[1], [1, 0], 0.07, 0.05, 0.07, K.snow);
          if (j) { const s = (j - 1) / k, q = [mix(a[0], b[0], s), mix(a[1], b[1], s)], g0 = o.ground ? G(q[0], q[1]) : y; for (const v of o.lines || [0.15, h - 0.08]) M.bar(V(q, g0 + v), V(p, g + v), 0.06, c); if (o.bal) for (let m = 1; m < 6; m++) { const x = [mix(q[0], p[0], m / 6), mix(q[1], p[1], m / 6)]; M.bar(V(x, y + 0.15), V(x, y + h - 0.08), 0.03, c); } } } }
    }
    function balcony(a, d, n, s, y, w) {
      const c = [a[0] + d[0] * s, a[1] + d[1] * s], o = (u, e) => [c[0] + d[0] * u + n[0] * e, c[1] + d[1] * u + n[2] * e], m = o(0, 0.75);
      M.box(m[0], y - 0.12, m[1], d, w / 2, 0.12, 0.75, COL.trim); M.box(m[0], y + 0.03, m[1], d, w / 2 - 0.1, 0.03, 0.62, K.snow); rails([o(-w / 2 + 0.05, 0.1), o(-w / 2 + 0.05, 1.45), o(w / 2 - 0.05, 1.45), o(w / 2 - 0.05, 0.1)], y, { bal: false, lines: [0.15, 0.4, 0.68, 0.98] });
    }
    function text(str, c, right, h, col, emi = 0) { // c = [x,y,z] centre, right = reading direction [x,z]
      const u = h / 6, W = str.length * 5.4 * u - 1.4 * u; let x = -W / 2;
      for (const ch of str) { for (const s of (FONT[ch] || '').split(' ')) { if (s.length < 4) continue; const p = (i) => [c[0] + right[0] * (x + s[i] * u), c[1] + (s[i + 1] - 3) * u, c[2] + right[1] * (x + s[i] * u)], a = p(0), b = p(2), m = add(a, b).map((v) => v / 2), dx = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...dx) || 1, X = dx.map((v) => v / L), nn = [right[1], 0, -right[0]], Y = [X[1] * nn[2] - X[2] * nn[1], X[2] * nn[0] - X[0] * nn[2], X[0] * nn[1] - X[1] * nn[0]], t = 0.055 * h; M.obox(m, X.map((v) => v * (L / 2 + t)), Y.map((v) => v * t), nn.map((v) => v * 0.03), col, emi); } x += 5.4 * u; }
    }
    function sign(x, z, right, w, h, y, str, th) { // board on two posts, lettering on the face that looks along [right.z, -right.x] reversed
      const g = G(x, z), n = [-right[1], right[0]]; for (const s of [-1, 1]) M.box(x + right[0] * s * (w / 2 + 0.12), g + (y + h / 2) / 2, z + right[1] * s * (w / 2 + 0.12), right, 0.12, (y + h / 2) / 2 + 0.4, 0.12, K.log);
      M.box(x, g + y, z, right, w / 2, h / 2, 0.07, COL.lodgeTrim); M.box(x, g + y + h / 2 + 0.07, z, right, w / 2 + 0.3, 0.08, 0.16, K.snow); str.forEach((s, i) => { for (const f of [1, -1]) text(s, [x + n[0] * 0.1 * f, g + y + ((str.length - 1) / 2 - i) * th * 1.55, z + n[1] * 0.1 * f], [right[0] * f, right[1] * f], th, COL.trim); });
      solid({ x, z, r: 0.5 });
    }
    function lampPost(x, z, h = 3.6) { const g = G(x, z); M.tube([x, g - 0.5, z], [x, g + h, z], 0.07, 0.05, 7, K.dark); M.tube([x, g - 0.3, z], [x, g + 0.5, z], 0.13, 0.11, 7, K.dark); M.box(x, g + h + 0.24, z, [1, 0], 0.15, 0.22, 0.15, COL.warm, 1); M.box(x, g + h + 0.53, z, [1, 0], 0.24, 0.07, 0.24, K.dark); M.box(x, g + h + 0.64, z, [1, 0], 0.22, 0.05, 0.22, K.snow); solid({ x, z, r: 0.2 }); }
    const SKI = [0xd6452f, 0x2f6fc0, 0xe0b030, 0x2f2f33, 0xe9e9e6, 0x39a07a, 0xd9682a, 0x7a4fa0].map(C);
    function rack(x, z, d, n = 7) { // A-frame rail with skis leaning on it
      const g = G(x, z), r = [-d[1], d[0]], L = n * 0.34 + 0.4, P = (u, y, w) => [x + d[0] * u + r[0] * w, g + y, z + d[1] * u + r[1] * w];
      for (const s of [-1, 1]) { M.bar(P(s * L / 2, -0.4, -0.45), P(s * L / 2, 1.05, 0), 0.08, K.log); M.bar(P(s * L / 2, -0.4, 0.45), P(s * L / 2, 1.05, 0), 0.08, K.log); } M.bar(P(-L / 2 - 0.1, 1.05, 0), P(L / 2 + 0.1, 1.05, 0), 0.1, K.log);
      for (const side of [-1, 1]) for (let i = 0; i < n; i++) { if (R() < 0.4) continue; const u = (i - (n - 1) / 2) * 0.34, c = SKI[Math.floor(R() * SKI.length)], h = 1.55 + R() * 0.25, tilt = (R() - 0.5) * 0.1; for (const k of [-0.055, 0.055]) M.bar(P(u + k, 0, side * 0.62), P(u + k + tilt, h, side * -0.02), 0.085, c, 0.025); }
      solid({ x, z, r: L / 2 * 0.8 });
    }
    function table(x, z, d, y) { const r = [-d[1], d[0]]; M.box(x, y + 0.74, z, d, 0.95, 0.035, 0.38, K.wood); M.box(x, y + 0.36, z, d, 0.7, 0.05, 0.05, K.log); for (const s of [-1, 1]) { M.box(x + d[0] * s * 0.65, y + 0.37, z + d[1] * s * 0.65, d, 0.05, 0.36, 0.32, K.log); M.box(x + r[0] * s * 0.68, y + 0.44, z + r[1] * s * 0.68, d, 0.95, 0.03, 0.14, K.wood); } }
    function chairA(x, z, d, y, col) { const r = [-d[1], d[0]], P = (u, v, w) => [x + d[0] * u + r[0] * w, y + v, z + d[1] * u + r[1] * w]; M.obox(P(0, 0.36, 0), [d[0] * 0.3, 0.05, d[1] * 0.3], [0, 0.025, 0], [r[0] * 0.27, 0, r[1] * 0.27], col); M.obox(P(-0.38, 0.72, 0), [d[0] * -0.12, 0.38, d[1] * -0.12], [d[0] * 0.02, 0, d[1] * 0.02], [r[0] * 0.27, 0, r[1] * 0.27], col); for (const s of [-1, 1]) { M.box(...P(0.02, 0.58, s * 0.34), d, 0.38, 0.02, 0.06, col); M.box(...P(0.3, 0.28, s * 0.32), d, 0.04, 0.3, 0.03, col); M.box(...P(-0.32, 0.28, s * 0.32), d, 0.04, 0.3, 0.03, col); } }
    function firePit(x, z) { const g = G(x, z); for (let i = 0; i < 12; i++) { const q = (i / 12) * 2 * Math.PI, d = [Math.cos(q), Math.sin(q)]; M.box(x + d[0] * 0.75, g + 0.2, z + d[1] * 0.75, d, 0.15, 0.27, 0.19, shade(COL.stone, 0.8 + R() * 0.4)); }
      for (let i = 0; i < 5; i++) { const q = i * 1.26; M.tube([x + Math.cos(q) * 0.3, g + 0.1, z + Math.sin(q) * 0.3], [x + Math.cos(q + 1) * 0.08, g + 0.65 + R() * 0.35, z + Math.sin(q + 1) * 0.08], 0.16, 0.012, 5, COL.fire); M.face([[-0.2, 0.15], [0.2, 0.15], [0, 0.75]].map(([u, v]) => [x + Math.cos(q) * u, g + v, z + Math.sin(q) * u]), COL.fire, [-Math.sin(q), 0, Math.cos(q)], 1); }
      for (let i = 0; i < 6; i++) { const q = i * 1.047 + 0.3, d = [Math.cos(q), Math.sin(q)], X = x + d[0] * 2.2, Z = z + d[1] * 2.2; chairA(X, Z, [-d[0], -d[1]], G(X, Z), [COL.trim, COL.lodgeTrim, C(0x9b3a2c)][i % 3]); } solid({ x, z, r: 0.95 }); }
    function fir(x, z, h, lit) { const g = G(x, z); M.tube([x, g - 0.3, z], [x, g + 0.5, z], 0.09, 0.09, 6, K.log); for (let i = 0; i < 4; i++) { const y = g + 0.3 + i * h * 0.2, r = h * 0.3 * (1 - i * 0.2); M.tube([x, y, z], [x, y + h * 0.38, z], r, 0.02, 9, COL.fir); if (lit) for (let k = 0; k < 8 - i; k++) { const q = (k / (8 - i)) * 6.283 + i; M.box(x + Math.cos(q) * r * 0.86, y + h * 0.07, z + Math.sin(q) * r * 0.86, [1, 0], 0.035, 0.035, 0.035, COL.warm, 1); } } solid({ x, z, r: 0.5 }); }
    function chimney(x, z, y0, y1, d, s = 1) { for (let y = y0; y < y1 - 0.01; y += 0.5) M.box(x, y + 0.25, z, d, 0.95 * s, 0.25, 0.65 * s, shade(COL.stone, 0.78 + R() * 0.4)); M.box(x, y1 + 0.08, z, d, 1.1 * s, 0.1, 0.8 * s, K.concrete); for (const k of [-0.4, 0.4]) M.tube([x + d[0] * k * s, y1, z + d[1] * k * s], [x + d[0] * k * s, y1 + 0.55, z + d[1] * k * s], 0.17, 0.15, 7, C(0x8a4a35)); }
    const rope = (p) => ctx.fence ? ctx.fence(p) : p.forEach((a, i) => { const y = G(a[0], a[1]); M.tube([a[0], y - 0.4, a[1]], [a[0], y + 1.15, a[1]], 0.035, 0.035, 5, K.orange); if (i) { const b = p[i - 1], z = G(b[0], b[1]); for (const h of [0.6, 1.05]) M.bar([b[0], z + h, b[1]], [a[0], y + h, a[1]], 0.03, K.orange); } });

    // ---------- Grand Summit Hotel
    // One bent bar in four parts along the photo's ridge line. The court on the north side lies a storey lower than the slope side.
    (function hotel() {
      claimAt(480, 1090);
      const L1 = 202.0, L2 = 205.55, L3 = 208.6, L4 = 211.65, EAVE = 214.1, PITCH = 0.6;
      const AX = [[433.6, 1091.8], [473.6, 1092.1], [520, 1082.4], [567, 1070.4], [592.2, 1058.6]], HW = [10, 10.6, 9.8, 9.8], DROP = [0.55, 0, 0, 0.55];
      const D = [0, 1, 2, 3].map((i) => dir2(AX[i], AX[i + 1])), segs = [];
      for (let i = 0; i < 4; i++) { const d = D[i], n = [d[1], -d[0]], at = (k) => { const o = k === i ? D[i - 1] : D[i + 1]; if (!o) return n; const m = [o[1] + d[1], -(o[0] + d[0])], f = 2 / (m[0] * m[0] + m[1] * m[1]); return [m[0] * f, m[1] * f]; }, a = at(i), b = at(i + 1), h = HW[i];
        const q = [[AX[i][0] + a[0] * h, AX[i][1] + a[1] * h], [AX[i + 1][0] + b[0] * h, AX[i + 1][1] + b[1] * h], [AX[i + 1][0] - b[0] * h, AX[i + 1][1] - b[1] * h], [AX[i][0] - a[0] * h, AX[i][1] - a[1] * h]];
        const eave = EAVE - DROP[i], top = house(q, minG(q) - 1.5, L2 + 0.55, eave, PITCH, { end: [i ? 0 : 0.6, i === 3 ? 0.6 : 0], split: L4 - 0.35, wall: COL.wall2, wallUp: COL.wall, guard: true });
        segs.push({ q, d, eave, top, N: [n[0], 0, n[1]], S: [-n[0], 0, -n[1]] }); solid(q); }
      // dormers read off the photo as x positions: [x, width]; the small ones are single windows
      const north = [[[439, 4.6], [445, 2.4], [449.6, 2.4], [457.4, 4.6], [467.2, 4.4]], [[477, 4.6], [487, 4.6], [496, 4.6], [505, 4.6]], [[534, 4.6], [543.6, 4.6], [552, 4.6], [560.4, 4]], [[569.6, 4.6], [575.2, 2.4], [579.4, 2.4]]];
      const south = [[[445.6, 4.6], [451.6, 2.4], [459.6, 4.6], [468, 4.6]], [[481, 4.6], [489.2, 4.6], [498.8, 4.6], [506.6, 4]], [[532, 4.8], [538.6, 4.6], [546.6, 4.6], [556, 4.6], [564, 4.4]], [[575.6, 4.8], [584.2, 4.8], [591.4, 3.6]]];
      const LOW = [[504, 523, 0], [463, 487, 0], [533, 558, 0]]; // parts of the north side covered by one-storey wings
      segs.forEach((g, i) => { for (const [a, b, n, list, isN] of [[g.q[0], g.q[1], g.N, north[i], true], [g.q[3], g.q[2], g.S, south[i], false]]) {
        const d = g.d, L = len2(a, b), sx = (x) => (x - a[0]) / d[0], big = [];
        for (const [x, w] of list) { const s = sx(x); if (s < w / 2 + 0.2 || s > L - w / 2 - 0.2) continue; dormer(a, d, n, s, g.eave, PITCH, w, w > 3.4 ? 1.35 : 0.8); if (w > 3.4) big.push(s); }
        const bays = Math.floor((L - 1) / 4.1), st = L / bays;
        for (let k = 0; k < bays; k++) { const s = (k + 0.5) * st, x = a[0] + d[0] * s, low = isN && LOW.some((r) => x > r[0] && x < r[1]), mid = x > 510.5 && x < 529.5, near = big.findIndex((v) => Math.abs(v - s) < st * 0.5);
          if (mid) continue;
          for (const y of [L1, L2, L3, L4]) { if (y === L1 && !isN) continue; if (low && y < L3) continue; const lobby = y === L1, e = R() < 0.4 ? 0.015 : 0.4 + R() * 0.55;
            if (!isN && near >= 0 && y > L2 && i !== 1) { pane(a, d, n, s, y + 0.12, 1.9, 2.05, { emi: e, cols: 2, plain: true }); balcony(a, d, n, s, y, 3.1); } // sliding doors
            else if (lobby) pane(a, d, n, s, y + 0.7, 2.6, 1.8, { emi: 0.85, cols: 3, rows: 2 });
            else for (const u of [-0.72, 0.72]) pane(a, d, n, s + u, y + 0.75, 1.05, 1.5, { emi: e, rows: 2 }); } }
        for (const s of [0, L]) M.box(a[0] + d[0] * s + n[0] * 0.05, (L2 + g.eave) / 2 + 0.2, a[1] + d[1] * s + n[2] * 0.05, d, 0.17, (g.eave - L2) / 2 - 0.25, 0.12, COL.trim); } });
      // end walls
      for (const [a, b, x] of [[segs[0].q[0], segs[0].q[3], -1], [segs[3].q[1], segs[3].q[2], 1]]) { const d = dir2(a, b), n = [segs[x < 0 ? 0 : 3].d[0] * x, 0, segs[x < 0 ? 0 : 3].d[1] * x], L = len2(a, b); for (const y of [L2, L3, L4]) for (const s of [0.36, 0.5, 0.64]) pane(a, d, n, L * s, y + 0.75, 1.15, 1.5, { rows: 2 }); pane(a, d, n, L / 2, EAVE + 0.7, 2.2, 1.7, { cols: 2, rows: 2 }); }

      // centre pavilion: a cross gable a little higher than the bar, tall glazing toward the slope
      const F = frame(AX[2], [Math.cos(-0.22 + Math.PI / 2 + 0.1), Math.sin(-0.22 + Math.PI / 2 + 0.1)]), P = quad(F, -13, 13.4, -8.4, 8.4), top = house(P, minG(P) - 1.5, L2 + 0.55, EAVE + 1.1, 0.66, { end: [0.7, 0.7], split: L4 - 0.35, wall: COL.wall2, wallUp: COL.wall, guard: false }); solid(P);
      for (const [a, b, x] of [[P[0], P[3], -1], [P[1], P[2], 1]]) { const d = dir2(a, b), n = [F.d[0] * x, 0, F.d[1] * x], L = len2(a, b);
        for (const s of [0.17, 0.83]) for (const y of [L2, L3, L4]) for (const u of [-0.72, 0.72]) pane(a, d, n, L * s + u, y + 0.75, 1.05, 1.5, { rows: 2 });
        if (x > 0) { for (const s of [0.36, 0.5, 0.64]) { pane(a, d, n, L * s, L2 + 0.4, 2.0, 2.5, { cols: 2, emi: 0.9 }); pane(a, d, n, L * s, L3 + 0.2, 2.0, 2.5, { cols: 2, rows: 2, emi: 0.8 }); pane(a, d, n, L * s, L4 + 0.2, 2.0, 2.5, { cols: 2, rows: 2, emi: 0.6 }); } pane(a, d, n, L / 2, EAVE + 1.3, 3.4, 2.4, { cols: 3, rows: 2, emi: 0.6 }); }
        else { for (const y of [L3, L4]) for (const s of [0.39, 0.61]) pane(a, d, n, L * s, y + 0.5, 1.7, 1.9, { cols: 2, rows: 2, emi: 0.7 }); pane(a, d, n, L / 2, EAVE + 1.3, 3, 2, { cols: 3, rows: 2, emi: 0.6 }); door(a, d, n, L / 2, L1 + 0.1, 3, 2.4, COL.door, 1); for (const s of [0.2, 0.8]) pane(a, d, n, L * s, L1 + 0.6, 2.3, 1.9, { cols: 3, emi: 0.95 }); }
        for (let k = 0; k < 3; k++) M.bar(V([mix(a[0], b[0], 0.3 + k * 0.2) + n[0] * 0.9, mix(a[1], b[1], 0.3 + k * 0.2) + n[2] * 0.9], top - 0.25 - Math.abs(k - 1) * 2.05), V([mix(a[0], b[0], 0.3 + k * 0.2) + n[0] * 0.1, mix(a[1], b[1], 0.3 + k * 0.2) + n[2] * 0.1], top - 1.25 - Math.abs(k - 1) * 2.05), 0.16, COL.trim); }
      { const c = F.p(-2, -5.2); chimney(c[0], c[1], EAVE + 2, top + 1.6, F.d, 1.3); }
      // vents and air units along the ridge, where the photo shows white boxes
      for (const [x, z, s] of [[446, 1093.6, 0.6], [459, 1093.4, 0.6], [467.6, 1090.6, 1], [471.6, 1090.4, 0.9], [469.4, 1093.8, 0.8], [476.6, 1091.4, 0.6], [505.8, 1084.4, 0.7], [509.4, 1086.6, 1], [546.8, 1075, 0.6], [562.8, 1071.4, 0.6], [582.2, 1063.6, 0.7]]) { let i = 0; while (i < 3 && x > AX[i + 1][0]) i++; const g = segs[i], off = Math.abs((x - AX[i][0]) * -g.d[1] + (z - AX[i][1]) * g.d[0]), y = g.top - off * PITCH; M.box(x, y + 0.75, z, g.d, 0.7 * s, 0.75, 0.55 * s, K.white); M.box(x, y + 1.56, z, g.d, 0.74 * s, 0.07, 0.6 * s, K.snow); }
      // stair and balcony towers at the corners, flat topped
      for (const [x, z, a, b, i] of [[434.6, 1080.6, 2.3, 2.5, 0], [440.2, 1104, 3, 2.4, 0], [584.4, 1048.6, 3, 2, 3], [594.2, 1069, 2.3, 2, 3]]) { const f = frame([x, z], D[i]), q = quad(f, -a, a, -b, b); flat(q, minG(q) - 1.2, L2 + 0.55, L4 + 1.9, COL.wall); solid(q);
        for (const [s, w] of [[-1, 'S'], [1, 'S']]) { const n = [f.r[0] * s, 0, f.r[1] * s], p = f.p(-a, b * s); for (const y of [L2, L3, L4]) pane(p, f.d, n, a, y + 0.6, 1.5, 1.5, { cols: 2, emi: 0.5 }); } }

      // west wing (function rooms) with a hipped-looking gable, its link, the east wing and its flat part
      { const f = frame([469.3, 1046.4], dir2([469.3, 1046.4], [475.6, 1069.5])), q = quad(f, 0, 24, -8.9, 8.9), e = 206.9; house(q, minG(q) - 1.4, 202.2, e, 0.56, { end: [0.7, 0.7], wall: COL.wall2 }); solid(q);
        for (const [w, n] of [[-8.9, [-f.r[0], 0, -f.r[1]]], [8.9, [f.r[0], 0, f.r[1]]]]) for (let k = 0; k < 6; k++) pane(f.p(0, w), f.d, n, 2.6 + k * 3.75, 202.9, 2.1, 2.7, { cols: 2, rows: 3, emi: 0.75 });
        const n = [-f.d[0], 0, -f.d[1]], a = f.p(0, -8.9); for (const s of [3.4, 7.1, 10.7, 14.4]) pane(a, f.r, n, s, 202.9, 2.2, 2.7, { cols: 2, rows: 3, emi: 0.75 }); pane(a, f.r, n, 8.9, 207.6, 3, 1.9, { cols: 3, emi: 0.6 });
        const l = [[465, 1071], [485.5, 1067], [487.5, 1080], [466, 1083]]; flat(l, minG(l) - 1, 203, 206.6, COL.wall); solid(l);
        const v = [[485, 1056], [489, 1055], [491, 1064.5], [487, 1065.5]]; flat(v, minG(v) - 1, 202, 204.6, COL.wall); solid(v); door(v[1], dir2(v[1], v[2]), [0.97, 0, -0.2], 4.8, 201.6, 1.8, 2.1); }
      { const f = frame([541.2, 1047.6], dir2([541.2, 1047.6], [545, 1064.6])), q = quad(f, 0, 18, -7.2, 6.4), e = 206; house(q, minG(q) - 1.4, 202.4, e, 0.56, { end: [0.7, 0.2], wall: COL.wall2 }); solid(q);
        const a = f.p(0, -7.2), n = [-f.d[0], 0, -f.d[1]]; for (const s of [2.4, 5.2, 8.4, 11.2]) pane(a, f.r, n, s, 202.9, 1.7, 2.1, { cols: 2, rows: 2 }); for (let k = 0; k < 4; k++) pane(a, f.d, [-f.r[0], 0, -f.r[1]], 2.4 + k * 4, 202.9, 1.9, 2.1, { cols: 2, rows: 2 }); pane(a, f.r, n, 6.8, 206.5, 1.8, 1.4, { cols: 2 });
        const g = [[548, 1048.6], [555.4, 1047.4], [558.4, 1064], [550.6, 1066]]; flat(g, minG(g) - 1, 204.2, 207, COL.wall); solid(g); for (const s of [4, 9, 13]) pane(g[1], dir2(g[1], g[2]), [0.98, 0, -0.18], s, 205.1, 1.6, 1.3, { cols: 2 }); }

      // porte-cochere: an open timber gable over the drive on stone piers
      { const f = frame([511.6, 1054.6], dir2([511.6, 1054.6], [515.4, 1069.4])), q = quad(f, 0, 15.6, -6.2, 6.2), e = 205.8; roof(q, e, 0.62, { end: [0.9, 0.3], trim: K.timber, oh: 0.9 });
        for (const u of [0.5, 7.4]) for (const w of [-5.7, 5.7]) { const c = f.p(u, w), y = G(c[0], c[1]) - 0.6; for (let v = y; v < y + 2; v += 0.5) M.box(c[0], v + 0.25, c[1], f.d, 0.48, 0.25, 0.48, shade(COL.stone, 0.8 + R() * 0.4)); M.box(c[0], (y + 2 + e) / 2, c[1], f.d, 0.2, (e - y - 2) / 2, 0.2, K.timber); solid({ x: c[0], z: c[1], r: 0.6 }); }
        for (const w of [-5.7, 5.7]) M.bar(V(f.p(0, w), e - 0.25), V(f.p(15, w), e - 0.25), 0.3, K.timber, 0.4);
        const T = e + 6.2 * 0.62; for (const u of [0.2, 7.4]) { const y = e - 0.2; M.bar(V(f.p(u, -5.9), y), V(f.p(u, 5.9), y), 0.28, K.timber, 0.36); M.bar(V(f.p(u, 0), y), V(f.p(u, 0), T - 0.15), 0.24, K.timber); for (const s of [-1, 1]) { M.bar(V(f.p(u, s * 5.9), y), V(f.p(u, 0), T - 0.25), 0.24, K.timber); M.bar(V(f.p(u, s * 2.9), y + 1.9), V(f.p(u, 0), y + 0.2), 0.18, K.timber); } }
        for (const w of [-3, 0, 3]) { const c = f.p(4, w); M.box(c[0], e - 0.7, c[1], f.d, 0.14, 0.2, 0.14, COL.warm, 1); M.bar(V(c, e - 0.5), V(c, e + 1.2), 0.03, K.dark); }
        for (let k = 0; k <= 24; k++) { const w = -6.9 + (k / 24) * 13.8, c = f.p(-0.98, w); M.box(c[0], e + (6.9 - Math.abs(w)) * 0.62 - 0.42, c[1], f.r, 0.05, 0.05, 0.05, COL.warm, 1); } // light string along the gable
        for (const w of [-3.6, 3.6]) { const c = f.p(12.4, w); fir(c[0], c[1], 2.3, true); } }

      // slope-side terrace with the outdoor pool (seen in the photo), fence, hot tub and furled umbrellas
      const T = [[529.6, 1092.6], [532.4, 1106], [577.4, 1096], [573.6, 1085.6], [568.4, 1081.2]], ty = 205.62, g0 = minG(T) - 1; clear.push(T.concat([[560, 1078], [530, 1086]]));
      M.face([T[0], T[1], T[2], T[3], T[4], [550, 1086]].map((p) => V(p, ty)), shade(K.concrete, 1.15), UP); for (let i = 0; i < 3; i++) { const a = T[i], b = T[i + 1], d = dir2(a, b); stone(a, b, g0, ty, i === 0 ? [-0.98, 0, 0.2] : [-d[1], 0, d[0]].map((v) => (i === 1 ? -v : v)).map((v, k) => (k === 1 ? 0 : v)).map((v) => -v), COL.stone); }
      const pool = [[547.6, 1093.4], [570, 1088.6], [571.6, 1095.6], [550, 1100.8]];
      const pc = [559.8, 1094.6], big2 = pool.map((p) => [pc[0] + (p[0] - pc[0]) * 1.045, pc[1] + (p[1] - pc[1]) * 1.13]); M.face(big2.map((p) => V(p, ty + 0.14)), COL.trim, UP); big2.forEach((a, i) => { const b = big2[(i + 1) % 4], d = dir2(a, b); M.face([V(a, ty), V(b, ty), V(b, ty + 0.14), V(a, ty + 0.14)], COL.trim, [d[1], 0, -d[0]]); }); M.face(pool.map((p) => V(p, ty + 0.18)), COL.water, UP);
      for (const k of [0.9, 1.8]) { const a = [pool[0][0] + k, pool[0][1] + 1.6], y = ty + 0.1; M.bar([a[0], y, a[1]], [a[0], y + 0.9, a[1]], 0.05, K.galv); M.bar([a[0], y + 0.9, a[1]], [a[0] + 0.9, y + 0.5, a[1] - 0.2], 0.05, K.galv); }
      M.tube([543.6, ty - 0.2, 1101], [543.6, ty + 0.75, 1101], 1.75, 1.75, 18, COL.lodge); M.tube([543.6, ty + 0.7, 1101], [543.6, ty + 0.8, 1101], 1.9, 1.9, 18, COL.trim); M.face(Array.from({ length: 16 }, (_, i) => [543.6 + Math.cos(i * 0.3927) * 1.5, ty + 0.83, 1101 + Math.sin(i * 0.3927) * 1.5]), COL.water, UP); solid({ x: 543.6, z: 1101, r: 1.9 });
      for (const [x, z] of [[538.4, 1090.6], [541.6, 1093.6], [537.4, 1096], [535.2, 1101.6], [545, 1097.6]]) { M.tube([x, ty, z], [x, ty + 2.5, z], 0.035, 0.035, 6, K.log); M.tube([x, ty + 1.1, z], [x, ty + 2.55, z], 0.17, 0.05, 7, C(0xa8402f)); M.tube([x, ty, z], [x, ty + 0.1, z], 0.35, 0.3, 8, K.dark); }
      for (let i = 0; i < 6; i++) { const x = 552 + i * 2.6, z = 1090.4 - i * 0.56; M.box(x, ty + 0.35, z, D[2], 0.32, 0.03, 0.85, COL.trim); M.box(x, ty + 0.17, z, D[2], 0.28, 0.17, 0.7, COL.rail); M.box(x, ty + 0.42, z, D[2], 0.34, 0.05, 0.85, K.snow); }
      const gate = [554, 1101.2], gate2 = [556.4, 1100.67]; rails([T[0], T[1], gate], ty, { h: 1.25, bal: true, col: COL.trim }); rails([gate2, T[2], T[3], T[4]], ty, { h: 1.25, bal: true, col: COL.trim });
      for (const [a, b] of [[T[0], T[1]], [T[1], gate], [gate2, T[2]], [T[2], T[3]], [T[3], T[4]]]) { const d = dir2(a, b), k = 0.12; solid([[a[0] - d[1] * k, a[1] + d[0] * k], [b[0] - d[1] * k, b[1] + d[0] * k], [b[0] + d[1] * k, b[1] - d[0] * k], [a[0] + d[1] * k, a[1] - d[0] * k]]); }
      for (const [x, z] of [[533.4, 1104], [554.6, 1103.2], [575.6, 1094.4], [572.4, 1086.6]]) { M.tube([x, ty, z], [x, ty + 3, z], 0.05, 0.05, 6, K.dark); M.box(x, ty + 3.15, z, [1, 0], 0.14, 0.18, 0.14, COL.warm, 1); M.box(x, ty + 3.38, z, [1, 0], 0.22, 0.06, 0.22, K.snow); }
      // ski-in side: racks and benches by the east lawn; lights and the road sign on the drive
      rack(600.4, 1073, [0.3, 0.95], 8); rack(598.8, 1062.4, [0.3, 0.95], 8); sign(604, 1053, [0.86, 0.5], 4.6, 1.35, 1.9, ['GRAND SUMMIT', 'HOTEL'], 0.4);
      sign(474, 926, [0.95, -0.3], 4.6, 1.35, 1.9, ['GRAND SUMMIT', 'HOTEL'], 0.4);
      for (const [x, z] of [[474.6, 905], [476.6, 947], [486.6, 981], [480, 1000], [527, 1006], [531, 1022], [531, 1040], [492.6, 1052], [452, 1000], [600, 1041], [598.4, 1079]]) lampPost(x, z);
      for (const [x, z] of [[496.6, 1011], [509.6, 1013], [499, 1036], [512.6, 1036]]) fir(x, z, 3.4, true);
    })();

    // ---------- Bear Peak base lodge
    (function lodge() {
      claimAt(752, 895);
      const F = frame([738.6, 875.8], dir2([743, 876], [771, 877.8])), W = 33, H = 34.4, fl = 194.75, up = fl + 3.5, eave = fl + 6.6, q = quad(F, 0, W, 0, H), base = minG(q) - 1.4, pitch = 0.17;
      const top = house(q, base, fl + 0.85, eave, pitch, { end: [1, 1], oh: 1.3, bare: 0.9, roof: COL.greenRoof, wall: COL.lodge, gable: COL.lodge, trim: COL.lodgeTrim, snow: 0.3 }); solid(q);
      const N = [-F.r[0], 0, -F.r[1]], S = [F.r[0], 0, F.r[1]], Wn = [-F.d[0], 0, -F.d[1]], En = [F.d[0], 0, F.d[1]], gt = { trim: COL.lodgeTrim };
      // slope side: two storeys of big glass between timber posts
      for (let k = 0; k < 9; k++) { const s = 2 + k * 3.62; if (k !== 2 && k !== 6) pane(F.p(0, H), F.d, S, s, fl + 0.95, 3, 2.1, { ...gt, cols: 3, emi: 0.75 + R() * 0.25 }); pane(F.p(0, H), F.d, S, s, up + 0.45, 3, 2.35, { ...gt, cols: 3, rows: 2, emi: 0.6 + R() * 0.35 }); }
      for (const k of [2, 6]) door(F.p(0, H), F.d, S, 2 + k * 3.62, fl + 0.55, 2.4, 2.35, COL.lodgeTrim, 0.95);
      for (let k = 0; k <= 9; k++) { const c = F.p(Math.min(W - 0.1, Math.max(0.1, 0.2 + k * 3.62)), H + 0.12); M.box(c[0], (fl + eave) / 2 + 0.2, c[1], F.d, 0.15, (eave - fl) / 2 - 0.1, 0.13, K.log); }
      { const c = F.p(W / 2, H + 0.12); M.box(c[0], up + 0.05, c[1], F.d, W / 2, 0.2, 0.13, K.log); }
      for (const [w, n, d0] of [[0, Wn, null], [W, En, null]]) for (let k = 0; k < 8; k++) for (const y of [fl + 1.1, up + 0.7]) { if (w && k > 2 && k < 7) continue; pane(F.p(w, 0), F.r, n, 2.6 + k * 4.2, y, 2, 1.6, { ...gt, cols: 2, emi: R() < 0.25 ? 0.015 : 0.7 }); }
      for (let k = 0; k < 9; k++) for (const y of [fl + 1.1, up + 0.7]) { if (y < up && k > 1 && k < 5) continue; pane(F.p(0, 0), F.d, N, 2 + k * 3.62, y, 1.8, 1.6, { ...gt, cols: 2, emi: R() < 0.25 ? 0.015 : 0.7 }); }
      // the photo's long green raised strip along the ridge: a clerestory monitor
      { const f = frame(F.p(3.4, H / 2 + 0.2), F.d), m = quad(f, 0, 19.5, -2.7, 2.7), y0 = top - 1; for (const [a, b, n] of [[m[0], m[1], N], [m[3], m[2], S], [m[0], m[3], Wn], [m[1], m[2], En]]) boards(a, b, y0, top + 1.25, COL.lodge, n); roof(m, top + 1.25, 0.42, { end: [0.5, 0.5], oh: 0.6, bare: 1.9, roof: COL.greenRoof, trim: COL.lodgeTrim }); for (const [a, b, n] of [[m[0], m[3], Wn], [m[1], m[2], En]]) M.face([V(a, top + 1.25), V(b, top + 1.25), V([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], top + 1.25 + 2.7 * 0.42)], COL.lodge, n); for (const [w, n] of [[0, N], [3, S]]) for (let k = 0; k < 7; k++) pane(m[w], F.d, n, 1.6 + k * 2.72, top + 0.42, 2.1, 0.7, { ...gt, cols: 2, emi: 0.7, plain: true }); }
      // east bay, chimney, roof units
      { const b = [F.p(W, 14), F.p(W + 4.6, 16.4), F.p(W + 4.2, 28), F.p(W, 28)]; flat(b, base, fl + 0.85, eave - 1.2, COL.lodge); solid(b); door(b[1], dir2(b[1], b[2]), En, 5.6, fl + 0.05, 1.9, 2.2, COL.lodgeTrim); }
      { const c = F.p(W + 0.7, 8), y = G(c[0], c[1]) - 1; chimney(c[0], c[1], y, top + 1.2, F.r, 1.35); solid({ x: c[0], z: c[1], r: 1.2 }); }
      for (const [u, w, s] of [[25, 14, 1], [28.6, 19, 0.8], [9, 27, 0.6], [29, 30, 1.1], [16, 7, 0.6]]) { const c = F.p(u, w), y = top - Math.abs(w - H / 2) * pitch + 0.3; M.box(c[0], y + 0.6, c[1], F.d, 1.1 * s, 0.6, 0.8 * s, K.galv); M.box(c[0], y + 1.25, c[1], F.d, 1.14 * s, 0.06, 0.84 * s, K.snow); }
      // north entrance porch toward the parking lot
      { const f = frame(F.p(12.9, 0), [-F.r[0], -F.r[1]]), m = quad(f, -0.2, 4.4, -4.2, 4.2), e = fl + 3.1; roof(m, e, 0.5, { end: [0, 0.6], roof: COL.greenRoof, trim: COL.lodgeTrim, oh: 0.6 }); const pk = e + 2.1; M.face([V(f.p(4.2, -4.2), e), V(f.p(4.2, 4.2), e), V(f.p(4.2, 0), pk)], COL.lodge, N);
        for (const w of [-3.9, 3.9]) { const c = f.p(4.1, w), y = G(c[0], c[1]) - 0.5; for (let v = 0; v < 3; v++) M.box(c[0], y + 0.25 + v * 0.5, c[1], f.d, 0.38, 0.25, 0.38, shade(COL.stone, 0.8 + R() * 0.4)); M.box(c[0], (y + 1.5 + e) / 2, c[1], f.d, 0.16, (e - y - 1.5) / 2, 0.16, K.log); solid({ x: c[0], z: c[1], r: 0.45 }); }
        door(F.p(0, 0), F.d, N, 12.9, fl + 0.02, 3, 2.35, COL.lodgeTrim, 1); const c = f.p(4.34, 0); text('BEAR PEAK', [c[0], e + 0.55, c[1]], [-F.d[0], -F.d[1]], 0.55, COL.trim); }
      // deck along the slope side (grey strip in the photo)
      const y = fl + 0.5, dk = quad(F, 0, 29, H, H + 7.2); clear.push(dk); M.face(dk.map((p) => V(p, y)), COL.deck, UP); for (let k = 1; k < 24; k++) { const a = F.p(0, H + k * 0.3), b = F.p(29, H + k * 0.3); M.face([V(a, y + 0.012), V(b, y + 0.012), V([b[0] + F.r[0] * 0.03, b[1] + F.r[1] * 0.03], y + 0.012), V([a[0] + F.r[0] * 0.03, a[1] + F.r[1] * 0.03], y + 0.012)], shade(COL.deck, 0.6), UP); }
      for (const [a, b, n] of [[dk[0], dk[3], Wn], [dk[3], dk[2], S], [dk[2], dk[1], En]]) M.face([V(a, base), V(b, base), V(b, y), V(a, y)], K.timberDk, n);
      const e = H + 7.1, open = [[10.2, 18.8]]; rails([F.p(0.1, H + 0.2), F.p(0.1, e), F.p(open[0][0], e)], y, { col: K.log, lines: [0.2, 0.45, 0.7, 1.0] }); rails([F.p(open[0][1], e), F.p(28.9, e), F.p(28.9, H + 0.2)], y, { col: K.log, lines: [0.2, 0.45, 0.7, 1.0] });
      for (let s = 0; s < 3; s++) { const c = F.p(14.5, e + 0.25 + s * 0.36); M.box(c[0], y - 0.5 - s * 0.17, c[1], F.d, 4.3, 0.42, 0.19, COL.deck); }
      for (const [a, b] of [[F.p(0, e), F.p(open[0][0], e)], [F.p(open[0][1], e), F.p(29, e)], [F.p(0, H), F.p(0, e)], [F.p(29, H), F.p(29, e)]]) { const d = dir2(a, b), k = 0.12; solid([[a[0] - d[1] * k, a[1] + d[0] * k], [b[0] - d[1] * k, b[1] + d[0] * k], [b[0] + d[1] * k, b[1] - d[0] * k], [a[0] + d[1] * k, a[1] - d[0] * k]]); }
      for (const [u, w] of [[3, 2.2], [3, 5.2], [6.8, 2.2], [6.8, 5.2], [21, 5.2], [22, 2.2], [25.6, 2.2], [25.6, 5.2]]) { const c = F.p(u, H + w); table(c[0], c[1], F.d, y); solid({ x: c[0], z: c[1], r: 0.9 }); }
      for (let k = 0; k <= 5; k++) { const a = F.p(k * 5.8, e), b = F.p(k * 5.8, H + 0.4), t = y + 3.7; M.box(a[0], (y + t) / 2, a[1], F.d, 0.06, (t - y) / 2, 0.06, K.log); for (let s = 0; s < 6; s++) { const at = (v) => [mix(a[0], b[0], v), mix(t, t + 1.4, v) - Math.sin(v * Math.PI) * 0.55, mix(a[1], b[1], v)], p = at((s + 0.5) / 6); M.bar(at(s / 6), at((s + 1) / 6), 0.02, K.dark); M.box(p[0], p[1] - 0.09, p[2], [1, 0], 0.05, 0.06, 0.05, COL.warm, 1); } } // festoon lights
      { const s = F.p(14.5, H + 0.2); M.box(s[0], up + 0.05, s[1], F.d, 2.5, 0.36, 0.06, COL.lodgeTrim); text('BEAR PEAK', [s[0] + S[0] * 0.1, up + 0.05, s[1] + S[2] * 0.1], F.d, 0.46, COL.trim); }
      for (const [u, w, side] of [[3, 2.2, 1], [6.8, 5.2, -1], [6.8, 5.2, 1], [22, 2.2, -1], [25.6, 5.2, 1]]) { const c = F.p(u + (R() - 0.5) * 0.9, H + w + side * 0.68); people.push({ x: c[0], z: c[1], y: y - 0.01, yaw: yawTo([-F.r[0] * side, -F.r[1] * side]), pose: 'sit' }); }
      for (const [u, w, q, pose] of [[12.6, 3.4, 2.9, 'talk'], [13.4, 4.3, -0.4, 'mug'], [18.6, 1.8, 0.3, 'stand']]) { const c = F.p(u, H + w); people.push({ x: c[0], z: c[1], y, yaw: q, pose }); }
      for (const [u, w, q, pose] of [[9.4, 12.6, 0.2, 'carry'], [20.6, 11.2, 2.6, 'talk'], [21.6, 11.9, -0.9, 'ski'], [14.2, 15.5, 0.05, 'walk'], [31, 13.2, 2.4, 'ski'], [16.8, -9, 3.0, 'carry'], [10.6, -7.4, 3.1, 'walk']]) { const c = F.p(u, H * (w > 0) + w); people.push({ x: c[0], z: c[1], yaw: q, pose }); }
      for (const i of [0, 2, 3]) { const q = i * 1.047 + 0.3, d = [Math.cos(q), Math.sin(q)], x = 721 + d[0] * 2.25, z = 890 + d[1] * 2.25; people.push({ x, z, y: G(x, z) - 0.08, yaw: yawTo([-d[0], -d[1]]), pose: 'sit' }); }
      // racks on the snow between lodge and slope, fire pit on the old pad west of the building
      for (const [u, w] of [[1.5, 12], [5.6, 12], [23.5, 12], [27.6, 12]]) { const c = F.p(u, H + w); rack(c[0], c[1], F.d, 9); } firePit(721, 890); for (const [x, z] of [[731, 872], [731, 906], [776, 872], [712, 906]]) lampPost(x, z);
      ctx.labels && ctx.labels.push({ name: 'Bear Peak Lodge', x: 754, y: top + 6, z: 893, kind: 'building' });
      { const t = world.trails.find((q) => q.name === 'Blueberry Boulevard'); if (t) for (const p of t.pts) if (p[1] > 880 && p[1] < 930 && p[0] < 808) p[0] = 808; } // the mapped line brushes the barn wall; in the photo the way runs just east of it
      // equipment barn east of the lodge: grey roof in the photo, ridge north to south
      { const f = frame([796, 900.6], dir2([796, 900.6], [797.8, 917])), m = quad(f, 0, 16.4, -6.6, 6.6); const t = house(m, minG(m) - 1.4, 196.8, 201.2, 0.45, { end: [0.6, 0.6], wall: COL.barn, gable: COL.barn, trim: K.dark, bare: 1.1 }); solid(m);
        const a = f.p(0, -6.6), n = [-f.d[0], 0, -f.d[1]]; for (const s of [3.7, 9.5]) { const gy = G(f.p(-1, s - 6.6)[0], f.p(-1, s - 6.6)[1]) - 0.1, c = [a[0] + f.r[0] * s + n[0] * 0.12, a[1] + f.r[1] * s + n[2] * 0.12]; for (let k = 0; k < 7; k++) M.box(c[0], gy + 0.3 + k * 0.6, c[1], f.r, 2, 0.28, 0.06, k === 4 ? K.glass : C(0xb9b6ac)); } }
    })();

    // ---------- lifts: mazes and signs
    const lift = (n) => { const l = world.lifts.find((q) => q.name === n); if (!l) return null; const p = G(...l.pts[0]) < G(...l.pts[l.pts.length - 1]) ? l.pts : l.pts.slice().reverse(); return frame(p[0], dir2(p[0], p[1])); };
    // corrals start behind the loading end, so the board line and the way in from the run stay clear
    function maze(full, u1, rows, L, name, off = 0) { // off: metres to the right of the line, where a way in from the runs passes
      const F = lift(full); if (!F) return F; if (ctx.skip) ctx.skip.add('maze:' + full); for (let r = 0; r <= rows; r++) { const w = off + (r - rows / 2) * 2.2, P = []; for (let k = 0; k <= 4; k++) P.push(F.p(u1 - (k * L) / 4 - (r % 2 ? 1.2 : 0), w)); rope(P); }
      const c = F.p(u1 - L - 1.5, off + rows * 1.1 + 2.4), rr = [F.r[0], F.r[1]]; sign(c[0], c[1], rr, name.length * 0.33 + 0.5, 0.62, 2.35, [name], 0.34); if (ctx.keep) { const m = F.p(u1 - L / 2, off); ctx.keep(m[0], m[1], L / 2 + 2); }
      return F;
    }
    maze('Flying Bear', -11.5, 3, 8, 'FLYING BEAR', 6); maze('Kachina Triple', -8.5, 2, 7, 'KACHINA', -4);
    { const F = maze('Abenaki Quad', -14.8, 2, 7, 'ABENAKI'); if (F) { const a = F.p(-3, 9.6); rack(a[0], a[1], F.d, 7); const b = F.p(-8, 8.6); M.box(b[0], G(b[0], b[1]) + 0.42, b[1], F.d, 0.9, 0.05, 0.22, K.wood); for (const s of [-0.7, 0.7]) M.box(b[0] + F.d[0] * s, G(b[0], b[1]) + 0.18, b[1] + F.d[1] * s, F.d, 0.05, 0.24, 0.2, K.log); lampPost(...F.p(-14, 7.2)); } }

    // ---------- small green-roofed shed at the foot of the hotel run (photo, 705 x 1162): taken to be a snowmaking valve house
    { const f = frame([705, 1162], dir2([700.5, 1163.4], [709.4, 1160.4])), m = quad(f, -4.4, 4.4, -1.9, 1.9), g = minG(m); house(m, g - 1, g + 0.7, g + 2.9, 0.5, { end: [0.35, 0.35], wall: K.timber, gable: K.timber, trim: K.timberDk, roof: COL.greenRoof, bare: 0.9, oh: 0.4 }); solid(m); const n = [f.r[0], 0, f.r[1]]; door(f.p(-4.4, 1.9), f.d, n, 2.4, g + 0.3, 1, 2, COL.greenRoof, 0); pane(f.p(-4.4, 1.9), f.d, n, 6.2, g + 1.3, 1, 0.9, { trim: K.timberDk, emi: 0.2 }); }

    // ---------- Bear Peak summit: the green-roofed hut and the clearing
    (function summit() {
      const f = frame([1079.8, 2368.4], [0.17, 0.985]), m = quad(f, 0, 7.4, -3.3, 3.3), g = G(1079.8, 2372), lo = minG(m), fl = Math.max(...m.map((p) => G(p[0], p[1]))) + 0.15;
      const t = house(m, lo - 1.4, fl + 0.3, fl + 2.75, 0.6, { end: [0.6, 0.6], wall: K.timber, gable: K.timber, trim: K.timberDk, roof: COL.greenRoof, bare: 1.5, oh: 0.6 }); solid(m);
      const N = [-f.d[0], 0, -f.d[1]], S = [f.d[0], 0, f.d[1]], E = [f.r[0], 0, f.r[1]], W = [-f.r[0], 0, -f.r[1]], T = { trim: K.trim };
      door(f.p(7.4, -3.3), f.r, S, 2, fl, 1, 2.05, COL.greenRoof, 0.7); pane(f.p(7.4, -3.3), f.r, S, 4.7, fl + 0.95, 1.6, 1.1, { ...T, cols: 2, emi: 0.8 }); pane(f.p(0, -3.3), f.r, N, 3.3, fl + 0.7, 3.4, 1.5, { ...T, cols: 3, emi: 0.8 }); for (const [w, n] of [[-3.3, W], [3.3, E]]) for (const s of [2, 5.2]) pane(f.p(0, w), f.d, n, s, fl + 0.9, 1.3, 1.1, { ...T, cols: 2, emi: 0.7 });
      // lookout deck on the valley side, stove pipe, radio mast
      const dk = quad(f, -3.4, 0, -3.3, 3.3); clear.push(dk); M.face(dk.map((p) => V(p, fl)), COL.deck, UP); for (const [a, b, n] of [[dk[0], dk[1], W], [dk[0], dk[3], N], [dk[3], dk[2], E]]) M.face([V(a, lo - 2.4), V(b, lo - 2.4), V(b, fl), V(a, fl)], K.timberDk, n); rails([dk[1], dk[0], dk[3], f.p(-1.7, 3.3)], fl, { col: K.log, lines: [0.25, 0.6, 0.98], step: 1.6 });
      M.tube(V(f.p(5.4, 1.6), fl + 3), V(f.p(5.4, 1.6), t + 1.3), 0.11, 0.11, 8, K.dark); const a = f.p(7, -2.9); M.tube(V(a, fl), V(a, t + 4.5), 0.04, 0.02, 6, K.galv); for (const h of [3, 3.7]) M.bar(V([a[0] - 0.5, a[1]], t + h), V([a[0] + 0.5, a[1]], t + h), 0.03, K.galv);
      { const c = f.p(3.4, 5.2), y = G(c[0], c[1]); for (const s of [-0.28, 0.28]) M.bar([c[0] + s, y + 0.1, c[1] - 1.1], [c[0] + s, y + 0.1, c[1] + 1], 0.05, K.galv); M.box(c[0], y + 0.24, c[1], [0, 1], 0.95, 0.13, 0.27, C(0xc23a26)); M.bar([c[0] - 0.25, y + 0.3, c[1] - 1], [c[0] - 0.2, y + 0.9, c[1] - 2], 0.04, K.galv); M.bar([c[0] + 0.25, y + 0.3, c[1] - 1], [c[0] + 0.2, y + 0.9, c[1] - 2], 0.04, K.galv); solid({ x: c[0], z: c[1], r: 0.9 }); } // rescue sled
      sign(1099.2, 2383, [-0.2, 0.98], 3.6, 0.95, 2.15, ['BEAR PEAK'], 0.42); { const c = f.p(9.3, 1.9); rack(c[0], c[1], f.r, 6); }
      // blank trail map board, bench on the deck facing the valley
      { const x = 1099.4, z = 2371, y = G(x, z), d = [0.1, 0.995]; for (const s of [-1.3, 1.3]) M.box(x + d[0] * s, y + 1.3, z + d[1] * s, d, 0.09, 1.7, 0.09, K.log); M.box(x, y + 1.95, z, d, 1.3, 0.85, 0.05, K.white); const n = [-d[1], d[0]], q = (u, v, e) => [x + d[0] * u + n[0] * e, y + 1.95 + v, z + d[1] * u + n[1] * e]; for (const s of [1, -1]) { M.face([q(-1.2, -0.75, s * 0.06), q(1.2, -0.75, s * 0.06), q(1.2, 0.1, s * 0.06), q(0.4, 0.62, s * 0.06), q(-0.5, 0.3, s * 0.06), q(-1.2, 0, s * 0.06)], C(0x9fbdd0), [n[0] * s, 0, n[1] * s]); for (let k = 0; k < 6; k++) M.bar(q(0.4 - k * 0.12, 0.45 - k * 0.1, s * 0.075), q(1 - k * 0.38, -0.68, s * 0.075), 0.03, [K.trailGreen, K.blue, K.black][k % 3], 0.02); } M.box(x, y + 2.95, z, d, 1.5, 0.07, 0.25, K.snow); solid({ x, z, r: 1.2 }); }
      { const c = f.p(-0.75, 0), y = fl; M.box(c[0], y + 0.44, c[1], f.r, 1.1, 0.04, 0.2, K.wood); for (const w of [-0.85, 0.85]) { const q = f.p(-0.75, w); M.box(q[0], y + 0.2, q[1], f.r, 0.05, 0.22, 0.17, K.log); } }
    })();

    // ---------- a few mapped trees stand where the terrace, decks and huts are built: move them into the woods behind the hotel
    { const T = engine.trees, bad = clear.concat((ctx.solids || []).slice(nSolid).filter((s) => Array.isArray(s) && s.length > 3 && !s.line)); let k = 0;
      if (T) for (let i = 0; i < T.length; i += 5) { const x = T[i], z = T[i + 2]; if (x < 420 || x > 1100 || z < 860 || z > 2410 || !bad.some((p) => inPoly(x, z, p))) continue; const X = 470 + k * 13, Z = 1124 + (k % 3) * 4; T[i] = X; T[i + 2] = Z; T[i + 1] = G(X, Z) - 0.15; k++; } }

    for (const [x, z, yaw, pose] of [[669.4, 928.1, 2.9, 'ski'], [667.1, 929.4, 2.8, 'ski'], [684.6, 931.4, 3.4, 'talk'], [784.6, 924.6, 2.6, 'ski'], [517.6, 1050.4, 0.4, 'walk'], [519.4, 1052.8, 2.9, 'board'], [598.6, 1070.4, 1.9, 'carry'], [1085.6, 2377.8, 0.1, 'ski'], [1085.4, 2380.2, -0.7, 'ski']]) people.push({ x, z, yaw, pose });
    // ---------- people (shared figures from the main base, when that module is loaded)
    if (NV.figures && NV.figures.place) for (const p of people) NV.figures.place(ctx, p);
  }
  NV.siteModels = NV.siteModels || {};
  NV.siteModels.attitash = (NV.siteModels.attitash || []).concat(bearPeak);
})();
