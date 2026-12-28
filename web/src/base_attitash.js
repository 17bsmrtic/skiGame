// Hand-built places on the Attitash side: base lodge, Adventure Center, ticket plaza, learning area, Route 302 crossing,
// Attitash Mountain Village, garages, alpine slide and coaster, the green-roofed cabin on the hill and the summit.
// Footprints, ridge lines, decks, paths and tracks follow the 2023 aerial photo; storeys, wall colours and small things are modelled.
(() => {
  const NV = (window.NV = window.NV || {});
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const C = (h) => [lin((h >> 16) / 255), lin(((h >> 8) & 255) / 255), lin((h & 255) / 255)];
  const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s], sub = (a, b) => add(a, b, -1);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, mix = (a, b, t) => a + (b - a) * t, mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const UP = [0, 1, 0], DOWN = [0, -1, 0];
  const K = {
    snow: C(0xeef3fa), steel: C(0x8d959b), dark: C(0x2b2e31), rubber: C(0x1c1d1f), galv: C(0xaab0b4), concrete: C(0x9a9893), glass: C(0x46525c), trim: C(0xd9d2c4), white: C(0xe6e6e2),
    timber: C(0x5f3f28), timberDk: C(0x3d291b), log: C(0x7a5434), wood: C(0x8a6a48), stone: C(0x77726a), shingle: C(0x4a4d4f), green: C(0x2f5140), red: C(0x8c2f25), orange: C(0xe8641e), yellow: C(0xd9a521),
    blue: C(0x2a5a9c), trail: { novice: C(0x2c8a47), intermediate: C(0x2a5a9c), advanced: C(0x111214) }, granite: C(0x7d7a75), graniteDk: C(0x5c5a57), pipe: C(0x6f777c),
  };

  // ---------- shapes on top of the shared Builder
  function strip(M, rings, col, closed, out) { // smooth skin through rings of points; `out(ring, i)` gives the normal
    const n = rings[0].length, m = rings.length, v = M.nv; M.room(n * m, n * m * 6);
    rings.forEach((r, k) => r.forEach((p, i) => M.vert(p, out(k, i), Array.isArray(col[0]) ? col[k] : col, 0)));
    for (let k = 0; k < m - 1; k++) for (let i = 0; i < (closed ? n : n - 1); i++) { const j = (i + 1) % n, A = k * n + i, B = k * n + j, D = A + n, E = B + n;
      for (const [p, q, r] of [[A, B, E], [A, E, D]]) { const P = rings[(p / n) | 0][p % n], Q = rings[(q / n) | 0][q % n], S = rings[(r / n) | 0][r % n], c = cross(sub(Q, P), sub(S, P)); if (Math.hypot(...c) < 1e-9) continue;
        const f = dot(c, out((p / n) | 0, p % n)) + dot(c, out((r / n) | 0, r % n)) < 0; M.idx[M.ni++] = v + p; M.idx[M.ni++] = v + (f ? r : q); M.idx[M.ni++] = v + (f ? q : r); } }
  }
  // stacked ellipses: rings [centre, radius along A, radius along B]
  function skin(M, rings, A, B, n, col, rise = 0) {
    const dir = (i) => { const q = ((i + 0.5) / n) * 2 * Math.PI; return [Math.cos(q), Math.sin(q)]; };
    strip(M, rings.map(([c, ra, rb]) => Array.from({ length: n }, (_, i) => { const [x, y] = dir(i); return add(add(c, A, x * ra), B, y * rb); })), col, true,
      (k, i) => { const [x, y] = dir(i), a = rings[Math.max(0, k - 1)], b = rings[Math.min(rings.length - 1, k + 1)], h = Math.hypot(...sub(b[0], a[0])) || 1, s = (a[1] - b[1]) / h; return unit(add(add(mul(A, x), B, y), cross(A, B)[1] < 0 ? UP : UP, Math.max(-1.5, Math.min(3, s)) + rise)); });
  }
  // round bar along a polyline with shared corners
  function pipe(M, pts, r, n, col) {
    const fr = pts.map((p, i) => { const u = unit(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)])); let s = cross(u, UP); s = Math.hypot(...s) < 1e-3 ? [1, 0, 0] : unit(s); return [s, cross(s, u)]; });
    const o = (k, i) => { const q = (i / n) * 2 * Math.PI; return add(mul(fr[k][0], Math.cos(q)), fr[k][1], Math.sin(q)); };
    strip(M, pts.map((p, k) => Array.from({ length: n }, (_, i) => add(p, o(k, i), Array.isArray(r) ? r[k] : r))), col, true, o);
  }

  // ---------- people: figure(M, x, y, z, yaw, o); yaw as the camera. o {pose, jacket, pants, hat, scale, seed, G, helmet, skis}
  // poses: stand, talk, wave, walk, ski (on skis with poles), carry (skis on the shoulder), board (holding a snowboard), sit (seat 0.46 m above y), mug
  const JACKETS = [0xc4342b, 0x2467a8, 0xe08a1e, 0x2f7d59, 0x6b3f86, 0x22384f, 0xd8c23a, 0x3aa0b5, 0xb3476e, 0x4b5358, 0xdfe2e2, 0x7f9a3a].map(C), PANTS = [0x23282d, 0x33424f, 0x4a4038, 0x1d2a3d, 0x5b5f58, 0x6a2f2c].map(C);
  const HATS = [0x1d2023, 0xe4e6e6, 0x2b5d94, 0xb8362c, 0x3a6a4e, 0xd98a2b].map(C), SKINS = [0xe3b797, 0xc58f69, 0x8d5b3e, 0xf0c9ab].map(C), LENS = [0x2b3b5c, 0x8a4a1e, 0x1d5a63].map(C), SKIC = [0xc9372c, 0x1f6db0, 0xe5e7e8, 0xe5a11f, 0x24282b, 0x3c9a6d].map(C);
  function figure(M, x, y, z, yaw, o = {}) {
    const R = rng(o.seed ?? Math.floor(x * 31 + z * 17)), pick = (a) => a[Math.floor(R() * a.length)], s = o.scale || 0.95 + 0.09 * R(), pose = o.pose || 'stand';
    const jac = o.jacket || pick(JACKETS), pan = o.pants || pick(PANTS), hat = o.hat || pick(HATS), face = pick(SKINS), F = [Math.sin(yaw), 0, -Math.cos(yaw)], Q = [Math.cos(yaw), 0, Math.sin(yaw)];
    const drop = pose === 'sit' ? 0.42 : pose === 'ski' ? 0.04 : 0, P = (r, u, f) => [x + (Q[0] * r + F[0] * f) * s, y + u * s, z + (Q[2] * r + F[2] * f) * s], V = (r, u, f) => add(add(mul(Q, r * s), F, f * s), UP, u * s);
    const limb = (p, q, t, a, b, c, col) => pipe(M, [p, q, t], [a * s, b * s, c * s], 6, col);
    const st = pose === 'walk' ? 0.2 : 0, jx = (R() - 0.5) * 0.06;
    for (const e of [-1, 1]) { // legs and boots
      const hip = P(e * 0.095, 0.9 - drop, 0), kn = pose === 'sit' ? P(e * 0.13, 0.5, 0.42) : P(e * (0.11 + (pose === 'ski' ? 0.02 : 0)), 0.5, pose === 'ski' ? 0.1 : 0.03 + e * st * 0.6), fo = pose === 'sit' ? 0.46 : pose === 'ski' ? 0 : e * st;
      const an = P(e * 0.12, pose === 'walk' && e < 0 ? 0.2 : 0.16, fo - (pose === 'walk' ? 0.03 : 0)); limb(hip, kn, an, 0.115, 0.088, 0.085, pan);
      M.obox(P(e * 0.12, 0.1, fo + 0.05), V(0.058, 0, 0), V(0, 0.1, 0.015), V(0, 0, 0.145), o.boots || K.dark);
    }
    const yb = -drop, lean = pose === 'ski' ? 0.05 : pose === 'sit' ? -0.03 : 0;
    skin(M, [[P(0, 0.8 + yb, 0), 0.185 * s, 0.145 * s], [P(0, 1.02 + yb, 0), 0.18 * s, 0.14 * s], [P(0, 1.36 + yb, lean), 0.2 * s, 0.135 * s], [P(0, 1.49 + yb, lean * 1.3), 0.085 * s, 0.075 * s]], Q, F, 8, jac);
    skin(M, [[P(0, 1.45 + yb, lean * 1.3), 0.088 * s, 0.085 * s], [P(0, 1.56 + yb, lean * 1.5), 0.078 * s, 0.085 * s]], Q, F, 6, pick(HATS)); // collar and neck warmer
    const hy = 1.64 + yb, hf = lean * 1.6 + 0.01; skin(M, [[P(jx, hy - 0.1, hf), 0.06 * s, 0.07 * s], [P(jx, hy - 0.03, hf), 0.085 * s, 0.1 * s], [P(jx, hy + 0.04, hf), 0.088 * s, 0.1 * s]], Q, F, 7, face);
    const helmet = o.helmet ?? R() < 0.72;
    skin(M, [[P(jx, hy + 0.0, hf - 0.02), 0.105 * s, 0.118 * s], [P(jx, hy + 0.09, hf - 0.01), 0.112 * s, 0.128 * s], [P(jx, hy + 0.165, hf - 0.01), 0.072 * s, 0.084 * s], [P(jx, hy + 0.19, hf - 0.01), 0.001, 0.001]], Q, F, 8, hat);
    if (helmet) M.obox(P(jx, hy + 0.035, hf + 0.098), V(0.082, 0, 0), V(0, 0.036, 0), V(0, 0, 0.022), pick(LENS)); else M.obox(P(jx, hy + 0.23, hf - 0.01), V(0.035, 0, 0), V(0, 0.035, 0), V(0, 0, 0.035), K.white);
    const arm = (e, el, ha) => { limb(P(e * 0.185, 1.38 + yb, lean), P(e * el[0], el[1] + yb, el[2]), P(e * ha[0], ha[1] + yb, ha[2]), 0.075, 0.062, 0.05, jac); M.obox(P(e * ha[0], ha[1] + yb - 0.02, ha[2] + 0.02), V(0.042, 0, 0), V(0, 0.065, 0), V(0, 0, 0.05), K.dark); };
    const A = { hang: [[0.27, 1.13, -0.03], [0.27, 0.88, 0.07]], pole: [[0.31, 1.13, 0.02], [0.3, 1.0, 0.27]], talk: [[0.29, 1.14, 0.03], [0.2, 1.22, 0.28]], wave: [[0.36, 1.45, 0.02], [0.33, 1.72, 0.08]], lap: [[0.27, 1.13, 0.05], [0.13, 0.98, 0.34]], shoulder: [[0.29, 1.15, 0.12], [0.18, 1.3, 0.32]], swing: [[0.27, 1.14, 0.1], [0.23, 0.98, 0.27]], up: [[0.33, 1.12, 0.05], [0.42, 1.12, 0.22]] };
    const [ra, la] = { stand: ['hang', 'hang'], talk: ['talk', 'hang'], wave: ['wave', 'hang'], walk: ['hang', 'swing'], ski: ['pole', 'pole'], carry: ['shoulder', 'swing'], board: ['up', 'hang'], sit: ['lap', 'lap'], mug: ['talk', 'hang'] }[pose] || ['hang', 'hang'];
    arm(1, ...A[ra]); arm(-1, ...A[la]);
    const sc = pick(SKIC), G = o.G || (() => y);
    if (pose === 'ski' && o.skis !== false) for (const e of [-1, 1]) {
      const p = (f) => { const q = P(e * 0.13, 0, f); return [q[0], Math.max(G(q[0], q[2]), y - 0.25) + 0.03, q[2]]; }, a = p(-0.72), b = p(0.72), ax = mul(sub(b, a), 0.5);
      M.obox(mix3(a, b, 0.5), V(0.048, 0, 0), [0, 0.014, 0], ax, sc); M.obox(add(b, unit(add(ax, UP, 0.28)), 0.1), V(0.042, 0, 0), [0, 0.012, 0], mul(unit(add(ax, UP, 0.28)), 0.11), sc);
      const h = P(e * 0.3, 0.98 + yb, 0.29), t = P(e * 0.4, 0, 0.1); M.tube([t[0], G(t[0], t[2]) - 0.06, t[2]], add(h, UP, 0.1), 0.009, 0.011, 4, K.galv, false);
    }
    if (pose === 'carry') for (const e of [0, 0.035]) M.obox(P(0.17 + e * 0.3, 1.53 + e, -0.12), V(0.045, 0, 0), V(0, 0.012, 0.004), V(0, 0.16, -0.85), sc);
    if (pose === 'board') { M.obox(P(0.44, 0.8, 0.24), V(0.015, 0, 0), V(0, 0.62, 0), V(0, 0, 0.13), sc); for (const e of [-1, 1]) M.obox(P(0.44, 0.8 + e * 0.68, 0.24), V(0.015, 0, 0), V(0, 0.075, 0), V(0, 0, 0.085), sc); }
    if (pose === 'mug' || pose === 'sit') M.obox(pose === 'sit' ? P(0.06, 1.04 + yb, 0.38) : P(0.18, 1.32 + yb, 0.33), V(0.035, 0, 0), V(0, 0.05, 0), V(0, 0, 0.035), K.white);
  }
  // place(ctx, {x, z, yaw, pose, y?, ...}) stands one on the snow and makes it solid
  NV.figures = Object.assign(NV.figures || {}, { figure, JACKETS, PANTS, place: (ctx, p) => { figure(ctx.M, p.x, p.y ?? ctx.G(p.x, p.z), p.z, p.yaw || 0, { G: p.y == null ? ctx.G : undefined, ...p }); if (p.y == null && ctx.solids) ctx.solids.push({ x: p.x, z: p.z, r: 0.35 }); } });

  // ---------- plain block letters on a 4 x 6 grid
  const FONT = { A: '0004 0426 2646 4644 4440 0343', B: '0006 0636 3645 4533 0333 3342 4230 3000', C: '4606 0600 0040', D: '0006 0626 2644 4442 4220 2000', E: '4606 0600 0040 0333', F: '4606 0600 0333', G: '4606 0600 0040 4043 4323', H: '0006 4046 0343', I: '2026', K: '0006 4603 0340', L: '0600 0040', M: '0006 0623 2346 4640', N: '0006 0640 4046', O: '0006 0646 4640 4000', P: '0006 0646 4643 4303', R: '0006 0646 4643 4303 2340', S: '4606 0603 0343 4340 4000', T: '0646 2620', U: '0600 0040 4046', V: '0620 2046', W: '0610 1023 2330 3046', Y: '0623 4623 2320' };
  function text(M, c, N, str, h, col, e = 0) { // N = towards the reader
    N = unit(N); const X = unit(cross(UP, N)), k = h / 6, adv = 5.8 * k, w = str.length * adv - 1.8 * k, t = 0.45 * k;
    [...str].forEach((ch, i) => { for (const q of (FONT[ch] || '').split(' ')) { if (!q) continue; const p = (a, b) => add(add(c, X, i * adv - w / 2 + a * k), UP, (b - 3) * k), a = p(+q[0], +q[1]), b = p(+q[2], +q[3]), u = unit(sub(b, a)), n = mul(cross(N, u), t), a2 = add(a, u, -t), b2 = add(b, u, t); M.face([add(a2, n, -1), add(b2, n, -1), add(b2, n), add(a2, n)], col, N, e); } });
  }

  // ---------- local frame: a along (ux, uz), b to its right (south when a points east)
  const frame = (ox, oz, ux, uz) => { const l = Math.hypot(ux, uz), u = [ux / l, uz / l], v = [-u[1], u[0]], D = (a, b) => [u[0] * a + v[0] * b, 0, u[1] * a + v[1] * b]; return { u, v, D, P: (a, b, y = 0) => [ox + u[0] * a + v[0] * b, y, oz + u[1] * a + v[1] * b], local: (x, z) => [(x - ox) * u[0] + (z - oz) * u[1], (x - ox) * v[0] + (z - oz) * v[1]], turn: () => frame(ox, oz, v[0], v[1]) }; };

  function kit(ctx) {
    const { M } = ctx, G = ctx.G, R = rng(7302), lines = ctx.lines, solids = ctx.solids || (ctx.solids = []), wire = (a, b) => { if (Array.isArray(lines)) lines.push(...a, ...b); };
    const bx = (F, a, b, y0, y1, ha, hb, col, e = 0) => M.obox(F.P(a, b, (y0 + y1) / 2), F.D(ha, 0), [0, (y1 - y0) / 2, 0], F.D(0, hb), col, e);
    const area = (F, a0, a1, b0, b1) => { let lo = 1e9, hi = -1e9; for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) { const p = F.P(mix(a0, a1, i / 6), mix(b0, b1, j / 6)), g = G(p[0], p[2]); lo = Math.min(lo, g); hi = Math.max(hi, g); } return [lo, hi]; };
    const solidRect = (F, a0, a1, b0, b1) => solids.push([[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => { const p = F.P(a, b); return [p[0], p[2]]; }));
    const solid = (x, z, r) => solids.push({ x, z, r });
    const T1 = 0.2, T2 = 0.52;

    // one pitched-roof block. ridge 'a' or 'b'; hip [start, end]; bare = metres of roof showing at the eaves
    function block(F, o) {
      if (o.ridge === 'b') { const { a0, a1, b0, b1 } = o; return ((h) => (a, b) => h(b, -a))(block(F.turn(), { ...o, ridge: 'a', a0: b0, a1: b1, b0: -a1, b1: -a0 })); }
      const { a0, a1, b0, b1, floor, eave, pitch } = o, oh = o.oh ?? 0.7, og = o.og ?? 0.6, hip = o.hip || [0, 0], bh = (b1 - b0) / 2, bm = (b0 + b1) / 2, ry = eave + pitch * bh, base = Math.min(area(F, a0, a1, b0, b1)[0], floor) - 1.2, P = F.P, trim = o.trim || K.timberDk, wall = o.wall, found = o.found || K.concrete, ft = floor + (o.plinth ?? 0.25);
      for (const s of [-1, 1]) { const b = s < 0 ? b0 : b1, out = F.D(0, s); M.face([P(a0, b, base), P(a1, b, base), P(a1, b, eave), P(a0, b, eave)], wall, out); }
      [a0, a1].forEach((a, k) => { const out = F.D(k ? 1 : -1, 0); M.face([P(a, b0, base), P(a, b1, base), P(a, b1, eave), ...(hip[k] ? [] : [P(a, bm, ry)]), P(a, b0, eave)], wall, out); });
      const am = (a0 + a1) / 2, ha = (a1 - a0) / 2; for (const s of [-1, 1]) { bx(F, am, s < 0 ? b0 : b1, base, ft, ha + 0.07, 0.07, found); bx(F, s < 0 ? a0 : a1, bm, base, ft, 0.07, bh + 0.07, found); for (const e of [-1, 1]) bx(F, s < 0 ? a0 : a1, e < 0 ? b0 : b1, ft, eave, 0.1, 0.1, o.corner || trim); }
      const ey = eave - pitch * oh, e0 = a0 - (hip[0] ? oh : og), e1 = a1 + (hip[1] ? oh : og), r0 = hip[0] ? a0 + bh : a0 - og, r1 = hip[1] ? a1 - bh : a1 + og, w = bh + oh;
      const layer = (E0, E1, R1, R0, out, open) => { // eave line E0-E1, ridge R0-R1, [a, b, y]
        const p = (s, t, dy) => { const q = mix3(mix3(E0, E1, s), mix3(R0, R1, s), t); return P(q[0], q[1], q[2] + dy); }, L = Math.hypot(R0[1] - E0[1] || R0[0] - E0[0], R0[2] - E0[2]), t0 = Math.min(0.8, (o.bare ?? 0.5) / L), n = [out[0], 0.6, out[2]];
        M.face([p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)], trim, DOWN); M.face([p(0, 0, 0), p(1, 0, 0), p(1, 0, T1), p(0, 0, T1)], trim, out);
        const a = t0 + 0.07 / L, b = t0 + 0.3 / L; M.face([p(0, 0, T1), p(1, 0, T1), p(1, t0, T1), p(0, t0, T1)], o.roof || K.shingle, UP);
        M.face([p(0, t0, T1), p(1, t0, T1), p(1, a, T1 + 0.2), p(0, a, T1 + 0.2)], K.snow, n); M.face([p(0, a, T1 + 0.2), p(1, a, T1 + 0.2), p(1, b, T2), p(0, b, T2)], K.snow, n); M.face([p(0, b, T2), p(1, b, T2), p(1, 1, T2), p(0, 1, T2)], K.snow, UP);
        open.forEach((k, s) => { if (!k) return; const d = F.D(s ? 1 : -1, 0); M.face([p(s, 0, -0.12), p(s, 1, -0.12), p(s, 1, T1), p(s, 0, T1)], o.fascia || trim, d); M.face([p(s, t0, T1), p(s, 1, T1), p(s, 1, T2), p(s, b, T2), p(s, a, T1 + 0.2)], K.snow, d); });
      };
      for (const s of [-1, 1]) layer([e0, bm + s * w, ey], [e1, bm + s * w, ey], [r1, bm, ry], [r0, bm, ry], F.D(0, s), [!hip[0], !hip[1]]);
      if (hip[0]) layer([e0, bm - w, ey], [e0, bm + w, ey], [r0, bm, ry], [r0, bm, ry], F.D(-1, 0), [0, 0]);
      if (hip[1]) layer([e1, bm - w, ey], [e1, bm + w, ey], [r1, bm, ry], [r1, bm, ry], F.D(1, 0), [0, 0]);
      if (o.solid !== false) solidRect(F, a0, a1, b0, b1);
      return (a, b) => { let y = ry - pitch * Math.abs(b - bm); if (hip[0]) y = Math.min(y, eave + pitch * (a - a0)); if (hip[1]) y = Math.min(y, eave + pitch * (a1 - a)); return y; };
    }
    // walls: side N/S/W/E of a frame at fixed coordinate k; s runs along the wall
    const side = (F, sd, k) => { const ns = sd === 'N' || sd === 'S', sg = sd === 'S' || sd === 'E' ? 1 : -1, N = ns ? F.D(0, sg) : F.D(sg, 0), T = ns ? F.D(1, 0) : F.D(0, 1); return { N, T, at: (s, y, d = 0) => add(ns ? F.P(s, k, y) : F.P(k, s, y), N, d) }; };
    function win(W, s, y, w, h, o = {}) {
      const tr = o.trim || K.trim, c = W.at(s, y + h / 2, 0.05), T = W.T, e = o.e ?? (R() < 0.14 ? 0.1 : 0.55 + 0.45 * R()), n = o.panes || (w > 1.3 ? 2 : 1);
      M.obox(c, mul(T, w / 2 + 0.11), [0, h / 2 + 0.11, 0], mul(W.N, 0.06), tr);
      for (let k = 0; k < n; k++) { const u0 = -w / 2 + (k * w) / n + (k ? 0.04 : 0), u1 = -w / 2 + ((k + 1) * w) / n - (k < n - 1 ? 0.04 : 0), q = (u, v) => add(add(W.at(s, y, 0.13), T, u), UP, v); M.face([q(u0, 0), q(u1, 0), q(u1, h), q(u0, h)], K.glass, W.N, e); }
      if (o.sill !== false) { const q = W.at(s, y - 0.1, 0.17); M.obox(q, mul(T, w / 2 + 0.12), [0, 0.05, 0], mul(W.N, 0.09), K.snow); }
    }
    const row = (W, s0, s1, y, w, h, gap, o = {}) => { const n = Math.floor((s1 - s0) / gap); for (let i = 0; i < n; i++) { const s = mix(s0, s1, (i + 0.5) / n); if (!(o.skip || []).some((q) => Math.abs(q - s) < w / 2 + 1.1)) win(W, s, y, w, h, o); } };
    function door(W, s, y, w, h, col, o = {}) {
      M.obox(W.at(s, y + h / 2, 0.06), mul(W.T, w / 2 + 0.13), [0, h / 2 + 0.1, 0], mul(W.N, 0.08), o.trim || K.trim); const n = w > 1.4 ? 2 : 1;
      for (let k = 0; k < n; k++) { const u0 = -w / 2 + (k * w) / n + 0.03, u1 = -w / 2 + ((k + 1) * w) / n - 0.03, q = (u, v, d) => add(add(W.at(s, y, d), W.T, u), UP, v); M.face([q(u0, 0.02, 0.16), q(u1, 0.02, 0.16), q(u1, h, 0.16), q(u0, h, 0.16)], col, W.N); if (o.glass !== false) M.face([q(u0 + 0.14, 0.75, 0.18), q(u1 - 0.14, 0.75, 0.18), q(u1 - 0.14, h - 0.2, 0.18), q(u0 + 0.14, h - 0.2, 0.18)], K.glass, W.N, 0.9); }
      if (o.lamp !== false) for (const e of [-1, 1]) M.obox(W.at(s + e * (w / 2 + 0.42), y + 1.95, 0.14), mul(W.T, 0.07), [0, 0.13, 0], mul(W.N, 0.08), C(0xffe2ae), 1);
      if (o.hood) { const c = W.at(s, y + h + 0.55, o.hood / 2); M.obox(c, mul(W.T, w / 2 + 0.7), [0, 0.09, 0], mul(W.N, o.hood / 2), K.timberDk); M.obox(add(c, UP, 0.23), mul(W.T, w / 2 + 0.72), [0, 0.14, 0], mul(W.N, o.hood / 2 + 0.02), K.snow); for (const e of [-1, 1]) { const p = W.at(s + e * (w / 2 + 0.55), 0, o.hood - 0.15); M.tube([p[0], G(p[0], p[2]) - 0.4, p[2]], [p[0], y + h + 0.5, p[2]], 0.09, 0.09, 6, K.log, false); } }
    }
    // thin vertical battens on a wall
    const clad = (W, s0, s1, y0, y1, step, col, top) => { const n = Math.max(1, Math.round((s1 - s0) / step)); for (let i = 0; i <= n; i++) { const s = mix(s0, s1, i / n), yt = top ? top(s) - 0.05 : y1; if (yt < y0 + 0.2) continue; const q = (u, y, d) => add(W.at(s, y, d), W.T, u); M.face([q(-0.05, y0, 0.05), q(0.05, y0, 0.05), q(0.05, yt, 0.05), q(-0.05, yt, 0.05)], col, W.N); for (const e of [-1, 1]) M.face([q(e * 0.05, y0, 0), q(e * 0.05, y0, 0.05), q(e * 0.05, yt, 0.05), q(e * 0.05, yt, 0)], col, mul(W.T, e)); } };
    const band = (W, s0, s1, y, h, col, d = 0.06) => M.obox(W.at((s0 + s1) / 2, y, 0.02), mul(W.T, Math.abs(s1 - s0) / 2), [0, h / 2, 0], mul(W.N, d), col);
    const rail = (a, b, o = {}) => { const L = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.max(1, Math.round(L / 1.8)), col = o.col || K.log; for (let i = 0; i <= n; i++) { const p = mix3(a, b, i / n); M.tube([p[0], p[1] - (o.sink || 0), p[2]], [p[0], p[1] + 1.08, p[2]], 0.055, 0.055, 5, col, false); } for (const h of [0.35, 0.7]) M.bar(add(a, UP, h), add(b, UP, h), 0.05, col, 0.07); M.bar(add(a, UP, 1.1), add(b, UP, 1.1), 0.15, col, 0.06); M.bar(add(a, UP, 1.16), add(b, UP, 1.16), 0.13, K.snow, 0.06); };
    // raised deck; open: {S:[s0, s1], ...} gaps for stairs, sides without a rail listed in `none`
    function deck(F, a0, a1, b0, b1, y, o = {}) {
      const P = F.P, open = o.open || {}, none = o.none || ''; M.face([P(a0, b0, y), P(a1, b0, y), P(a1, b1, y), P(a0, b1, y)], K.wood, UP);
      const ends = { N: [[a0, b0], [a1, b0], [0, -1]], S: [[a0, b1], [a1, b1], [0, 1]], W: [[a0, b0], [a0, b1], [-1, 0]], E: [[a1, b0], [a1, b1], [1, 0]] };
      const planks = Math.round((b1 - b0) / 0.9); for (let i = 1; i < planks; i++) { const b = mix(b0, b1, i / planks); M.face([P(a0, b - 0.012, y + 0.012), P(a1, b - 0.012, y + 0.012), P(a1, b + 0.012, y + 0.012), P(a0, b + 0.012, y + 0.012)], K.timberDk, UP); }
      for (const sd in ends) { if (none.includes(sd)) continue; const [p, q, n] = ends[sd], out = F.D(...n), A = P(...p, y), B = P(...q, y), L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        M.face([[A[0], y - 0.32, A[2]], [B[0], y - 0.32, B[2]], B, A], K.timber, out); const inn = (c, k) => add(c, out, -k), lo = (c) => { const i = inn(c, 0.35); return [i[0], Math.min(G(i[0], i[2]) - 0.8, y - 0.14), i[2]]; }; M.face([lo(A), lo(B), inn([B[0], y - 0.1, B[2]], 0.35), inn([A[0], y - 0.1, A[2]], 0.35)], K.timberDk, out);
        for (let i = 0, k = Math.max(1, Math.round(L / 3)); i <= k; i++) { const c = inn(mix3(A, B, i / k), 0.12); M.tube([c[0], G(c[0], c[2]) - 0.8, c[2]], [c[0], y - 0.1, c[2]], 0.09, 0.09, 6, K.log, false); }
        const base = 'NS'.includes(sd) ? a0 : b0, pt = (s) => mix3(A, B, (s - base) / L), gaps = (open[sd] || []).slice().sort((m, k) => m[0] - k[0]); let s = base; for (const g of gaps) { if (g[0] - s > 0.3) rail(pt(s), pt(g[0])); s = g[1];
          const mid = pt((g[0] + g[1]) / 2), hw = (g[1] - g[0]) / 2, T = unit(sub(B, A)); let k = 0; for (; k < 14; k++) { const c = add(mid, out, 0.17 + k * 0.32), yy = y - 0.17 * (k + 1); if (yy < G(c[0], c[2]) - 0.02) break; M.obox([c[0], yy - 0.25, c[2]], mul(T, hw), [0, 0.25, 0], mul(out, 0.18), K.wood); }
          if (k > 2) for (const e of [-1, 1]) { const t = add(mid, T, e * hw), f = add(t, out, k * 0.32); f[1] = y - 0.17 * k; M.bar(add(t, UP, 1), add(f, UP, 1), 0.07, K.log); M.tube([f[0], f[1] - 0.5, f[2]], add(f, UP, 1), 0.05, 0.05, 5, K.log, false); } }
        if (base + L - s > 0.3) rail(pt(s), pt(base + L)); }
      if (o.solid !== false) solidRect(F, a0, a1, b0, b1);
    }

    // ---------- small things
    const table = (F, a, b, y, yawT = 0) => { const q = yawT ? F.turn() : F, c = F.P(a, b), [i, j] = q.local(c[0], c[2]); bx(q, i, j, y + 0.7, y + 0.76, 0.92, 0.4, K.wood); bx(q, i, j, y + 0.76, y + 0.84, 0.84, 0.34, K.snow); for (const e of [-1, 1]) { bx(q, i, j + e * 0.7, y + 0.42, y + 0.47, 0.92, 0.14, K.wood); M.bar(q.P(i + e * 0.6, j - 0.72, y), q.P(i + e * 0.6, j + 0.3, y + 0.72), 0.08, K.log); M.bar(q.P(i + e * 0.6, j + 0.72, y), q.P(i + e * 0.6, j - 0.3, y + 0.72), 0.08, K.log); } };
    const bench = (x, z, yaw) => { const F = frame(x, z, Math.cos(yaw), Math.sin(yaw)), y = G(x, z); bx(F, 0, 0, y + 0.42, y + 0.48, 0.85, 0.2, K.wood); bx(F, 0, 0.2, y + 0.58, y + 0.9, 0.85, 0.025, K.wood); bx(F, 0, 0.21, y + 0.9, y + 0.96, 0.85, 0.04, K.snow); for (const e of [-0.7, 0.7]) { bx(F, e, 0, y - 0.3, y + 0.42, 0.04, 0.18, K.dark); bx(F, e, 0.2, y + 0.4, y + 0.9, 0.04, 0.03, K.dark); } }; // faces F.-b = yaw
    const lounge = (x, z, yaw, col) => { // slatted deck chair
      const F = frame(x, z, Math.cos(yaw), Math.sin(yaw)), y = G(x, z), P = F.P; M.obox(P(0, 0.02, y + 0.33), F.D(0.27, 0), [0, 0.02, 0], add(F.D(0, 0.27), UP, -0.06), col); for (const k of [-0.2, 0, 0.2]) M.obox(P(k, 0.42, y + 0.68), F.D(0.09, 0), add(F.D(0, 0.13), UP, 0.42), mul(unit(add(F.D(0, 1), UP, -0.3)), 0.012), col);
      for (const e of [-1, 1]) { bx(F, e * 0.34, 0.05, y + 0.55, y + 0.58, 0.07, 0.36, col); bx(F, e * 0.32, -0.25, y - 0.1, y + 0.55, 0.03, 0.05, col); bx(F, e * 0.32, 0.3, y - 0.1, y + 0.55, 0.03, 0.04, col); } };
    const skiPair = (p, X, back, up, h) => { const c = SKIC[Math.floor(R() * SKIC.length)], L = 1.55 + R() * 0.25, U = unit(add(mul(back, 0.26), UP)), N = cross(X, U); for (const e of [0, 1]) M.obox(add(add(p, U, L / 2), N, e * 0.03), mul(X, 0.042), mul(U, L / 2), mul(N, 0.01), c); M.obox(add(add(p, U, 0.72), N, 0.05), mul(X, 0.035), mul(U, 0.13), mul(N, 0.035), K.dark); if (R() < 0.75) M.tube(add(p, X, 0.1), add(add(p, X, 0.1), U, 1.18), 0.01, 0.014, 4, K.galv, false); };
    const rack = (F, a, b, n, fill = 0.7) => { // both sides of a rail, n places long
      const L = n * 0.26, X = F.D(1, 0), pt = (s) => { const p = F.P(a + s, b); return [p[0], G(p[0], p[2]), p[2]]; }; const A = pt(-L / 2 - 0.15), B = pt(L / 2 + 0.15); M.bar(add(A, UP, 0.98), add(B, UP, 0.98), 0.09, K.log); for (const e of [A, B, ...(L > 3 ? [mix3(A, B, 0.5)] : [])]) for (const s of [-1, 1]) M.bar(add(add(e, F.D(0, s * 0.38)), UP, -0.15), add(e, UP, 1), 0.07, K.log);
      for (let i = 0; i < n; i++) for (const s of [-1, 1]) if (R() < fill) { const q = F.P(a - L / 2 + (i + 0.5) * 0.26, b + s * 0.3); q[1] = G(q[0], q[2]) - 0.02; skiPair(q, X, F.D(0, -s)); }
      solidRect(F, a - L / 2 - 0.2, a + L / 2 + 0.2, b - 0.4, b + 0.4); };
    const mound = (x, z, rx, rz, h, ang = 0, n = 12) => { const F = frame(x, z, Math.cos(ang), Math.sin(ang)), ph = R() * 9, hi = (t, q) => h * Math.pow(Math.max(0, 1 - t * t), 1.2) * (0.82 + 0.22 * Math.sin(q * 3 + ph) * t + 0.14 * Math.sin(q * 5 + ph * 2) * t), at = (t, q) => { const p = F.P(Math.cos(q) * rx * t, Math.sin(q) * rz * t); p[1] = G(p[0], p[2]) + hi(t, q) - (t > 0.98 ? 0.12 : 0); return p; };
      const T = [1, 0.8, 0.55, 0.28, 0.02]; strip(M, T.map((t) => Array.from({ length: n }, (_, i) => at(t, (i / n) * 2 * Math.PI))), K.snow, true, (k, i) => { const q = (i / n) * 2 * Math.PI, t = T[k], d = (hi(Math.max(0, t - 0.1), q) - hi(t + 0.1, q)) / (0.2 * Math.min(rx, rz)); return unit(add(F.D(Math.cos(q) * d, Math.sin(q) * d), UP)); }); };
    // ploughed bank along a line
    const bank = (pts, w, h) => { const P = resample(pts, 2.2), n = P.length, prof = [[-1, -0.1], [-0.6, 0.62], [-0.1, 1], [0.45, 0.7], [1, -0.1]], jit = P.map((_, i) => (i === 0 || i === n - 1 ? 0.25 : 0.72 + 0.4 * R())); const fr = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; });
      strip(M, P.map((p, k) => prof.map(([u, v]) => { const x = p[0] + fr[k][0] * u * w, z = p[1] + fr[k][1] * u * w; return [x, G(x, z) + v * h * jit[k], z]; })), K.snow, false, (k, i) => { const s = [-1, -0.8, 0, 0.7, 1][i] * (h / w); return unit([fr[k][0] * s, 1, fr[k][1] * s]); }); };
    const post = (x, z, h, r, col, n = 6) => { const y = G(x, z); M.tube([x, y - 0.6, z], [x, y + h, z], r, r, n, col); return y; };
    const lantern = (x, z, h = 3.6) => { const y = post(x, z, h, 0.06, K.dark); M.tube([x, y - 0.4, z], [x, y + 0.5, z], 0.12, 0.09, 8, K.dark, false); M.tube([x, y + h, z], [x, y + h + 0.38, z], 0.1, 0.17, 6, C(0xffe0a6)); M.emi.fill(1, M.nv - 24, M.nv); if (ctx.lamps) ctx.lamps.push([x, y + h + 0.2, z]); M.tube([x, y + h + 0.38, z], [x, y + h + 0.62, z], 0.25, 0.02, 8, K.dark); M.tube([x, y + h + 0.5, z], [x, y + h + 0.68, z], 0.17, 0.02, 8, K.snow); solid(x, z, 0.2); };
    const bulbs = (a, b, n, sag = 0.6) => { const at = (t) => { const p = mix3(a, b, t); p[1] -= 4 * sag * t * (1 - t); return p; }; for (let i = 0; i < 10; i++) wire(at(i / 10), at((i + 1) / 10)); for (let i = 1; i < n; i++) { const p = at(i / n); M.obox([p[0], p[1] - 0.1, p[2]], [0.05, 0, 0], [0, 0.065, 0], [0, 0, 0.05], C(0xffdc9a), 1); } };
    const rope = (pts, o = {}) => { const col = o.col || K.orange, tops = pts.map(([x, z]) => [x, G(x, z), z]); tops.forEach((p, i) => { M.tube([p[0], p[1] - 0.35, p[2]], [p[0], p[1] + (o.h || 1.1), p[2]], 0.035, 0.035, 5, o.post || col, false); if (i) for (const h of o.at || [0.98]) { const a = add(tops[i - 1], UP, h), b = add(p, UP, h), m = mix3(a, b, 0.5); m[1] -= 0.07; M.bar(a, m, 0.03, col); M.bar(m, b, 0.03, col); } }); };
    const split = (pts, o = {}) => { const P = resample(pts, 2.6); P.forEach(([x, z], i) => { const y = G(x, z); M.box(x, y + 0.35, z, [1, 0], 0.08, 0.85, 0.08, K.log); M.box(x, y + 1.24, z, [1, 0], 0.1, 0.05, 0.1, K.snow); if (i) { const [u, w] = P[i - 1], v = G(u, w); for (const h of [0.4, 0.75, 1.06]) M.bar([u, v + h, w], [x, y + h, z], 0.05, K.wood, 0.13); } }); if (o.solid !== false) for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (-(b[1] - a[1]) / l) * 0.12, nz = ((b[0] - a[0]) / l) * 0.12; solids.push([[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]); } };
    function sign(x, z, nx, nz, str, w, h, o = {}) { // board on two posts, facing (nx, nz)
      const N = unit([nx, 0, nz]), X = cross(UP, N), y = G(x, z) + (o.y ?? 1.5), c = [x, y + h / 2, z]; for (const e of [-1, 1]) { const p = add([x, 0, z], X, e * (w / 2 - 0.12)); M.box(p[0], (G(p[0], p[2]) - 0.6 + y + h + 0.1) / 2, p[2], [X[0], X[2]], 0.07, (y + h + 0.7 - G(p[0], p[2])) / 2, 0.07, K.log); }
      M.obox(c, mul(X, w / 2), [0, h / 2, 0], mul(N, 0.05), o.back || K.timber); const q = (d) => add(c, N, d); M.obox(q(0.05), mul(X, w / 2 - 0.07), [0, h / 2 - 0.07, 0], mul(N, 0.02), o.col || K.green); M.obox(add(c, UP, h / 2 + 0.07), mul(X, w / 2 + 0.05), [0, 0.07, 0], mul(N, 0.12), K.snow);
      const rows = [].concat(str); rows.forEach((s, i) => text(M, add(q(0.08), UP, ((rows.length - 1) / 2 - i) * (h / rows.length) * 0.86), N, s, o.size || (h * 0.5) / rows.length, o.ink || K.trim, o.e ?? 0.35)); if (o.solid !== false) solid(x, z, 0.5); return { c: q(0.08), X, N }; }
    const marker = (c, X, N, lv, r) => { const k = lv === 'novice' ? 12 : 4, a0 = lv === 'intermediate' ? Math.PI / 4 : 0; M.face(Array.from({ length: k }, (_, j) => { const u = a0 + (j / k) * 2 * Math.PI; return add(add(c, X, r * Math.cos(u)), UP, r * Math.sin(u)); }), K.trail[lv], N); };
    const flag = (x, z, h, kind, w = 1.9) => { const y = post(x, z, h, 0.05, K.galv, 8); M.tube([x, y + h, z], [x, y + h + 0.12, z], 0.08, 0.02, 6, K.yellow); const D = unit([0.82, 0, 0.57]), N = [-D[2], 0, D[0]], fh = w * 0.58, p = (u, v) => add(add(add([x, y + h - 0.15, z], D, u * w + 0.05), N, 0.16 * Math.sin(u * 7 + v) * u * w * 0.6), UP, -v * fh - 0.22 * u * u * w); solid(x, z, 0.2);
      const rows = kind === 'us' ? 7 : 2; for (let i = 0; i < 7; i++) for (let j = 0; j < rows; j++) { const canton = kind === 'us' && i < 3 && j < 4, col = kind === 'us' ? (canton ? C(0x27386b) : j % 2 ? K.white : C(0xa82a30)) : j ? kind[1] : kind[0], q = [p(i / 7, j / rows), p((i + 1) / 7, j / rows), p((i + 1) / 7, (j + 1) / rows), p(i / 7, (j + 1) / rows)]; M.face(q, col, N); M.face(q, col, mul(N, -1)); } };
    const ICO = (() => { const t = 1.618, v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(unit), f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]], r = []; for (const [a, b, c] of f) { const m = (i, j) => unit(add(v[i], v[j])), p = m(a, b), q = m(b, c), s = m(c, a); r.push([v[a], p, s], [v[b], q, p], [v[c], s, q], [p, q, s]); } return r; })();
    const rock = (x, z, r, flat = 0.6) => { const ph = R() * 50, sx = r * (0.8 + R() * 0.6), sz = r * (0.8 + R() * 0.5), y = G(x, z) + r * flat * 0.18, d = (v) => 0.78 + 0.3 * Math.abs(Math.sin(v[0] * 2.7 + ph) * Math.cos(v[2] * 3.1 + ph * 1.7)) + 0.16 * Math.sin(v[1] * 5 + ph * 2), p = (v) => { const k = d(v); return [x + v[0] * sx * k, y + v[1] * r * flat * k, z + v[2] * sz * k]; }; for (const f of ICO) { if (f[0][1] + f[1][1] + f[2][1] < -1.4) continue; const q = f.map(p), n = unit(cross(sub(q[1], q[0]), sub(q[2], q[0]))), up = Math.abs(n[1]); M.face(q, up > 0.66 && f[0][1] + f[1][1] + f[2][1] > 0 ? K.snow : up > 0.35 ? K.granite : K.graniteDk, add(f[0], add(f[1], f[2]))); } if (r > 0.55) solid(x, z, r * 0.85); };
    const people = (list) => list.forEach(([x, z, yaw, pose, extra]) => { figure(M, x, G(x, z) + ((extra && extra.lift) || 0), z, yaw, { pose, G, ...extra }); if (!(extra && extra.free)) solid(x, z, 0.35); kit.people++; });
    return { M, G, R, bx, area, solidRect, solid, block, side, win, row, door, clad, band, rail, deck, table, bench, lounge, rack, mound, bank, post, lantern, bulbs, rope, split, sign, marker, flag, rock, people, wire };
  }
  const resample = (pts, step) => { const r = [pts[0].slice()]; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let k = 1; k <= n; k++) r.push(a.map((v, j) => mix(v, b[j], k / n))); } return r; };
  const smooth = (pts, step) => { const r = []; for (let i = 0; i < pts.length - 1; i++) { const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)], n = Math.max(1, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step)); for (let k = 0; k < n; k++) { const t = k / n; r.push(p1.map((_, j) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t * t * t))); } } r.push(pts[pts.length - 1].slice()); return r; };
  kit.people = 0;
  const E = Math.PI / 2, S = Math.PI, W = -Math.PI / 2, N = 0; // yaws

  build.info = {};
  function build(ctx) {
    kit.people = 0;
    const T = kit(ctx), { M, G, R, bx } = T, { world, labels } = ctx;
    const claim = (b) => { if (b && ctx.claim) ctx.claim(b); return b; }, named = (n) => claim(world.buildings.find((b) => b.name === n)), near = (x, z) => claim(world.buildings.map((b) => { const c = b.pts.reduce((a, p) => [a[0] + p[0] / b.pts.length, a[1] + p[1] / b.pts.length], [0, 0]); return [Math.hypot(c[0] - x, c[1] - z), b]; }).sort((a, b) => a[0] - b[0]).filter((q) => q[0] < 12).map((q) => q[1])[0]);
    const label = (name, x, y, z) => { if (labels && !labels.some((l) => l.name === name)) labels.push({ name, x, y, z, kind: 'building' }); };
    const firstSolid = ctx.solids.length; lodge(); adventure(); ticket(); plaza(); crossing(); bridges(); learning(); garages(); village(); slide(); coaster(); cabin(); summit(); moveTrees(firstSolid);
    build.info.people = kit.people;

    // trees that stand inside something built here step aside to the nearest free forest floor
    function moveTrees(first) {
      const A = ctx.engine.trees, { W: w, D: dp, cls } = ctx.engine, mine = ctx.solids.slice(first).filter((s) => Array.isArray(s) || s.r > 0.5).concat(world.buildings.filter((b) => b.pts.some((p) => p[0] > 1850 && p[0] < 2460 && p[1] < 620)).map((b) => b.pts)); if (!A) return;
      const boxes = mine.map((s) => Array.isArray(s) ? { s, x0: Math.min(...s.map((p) => p[0])) - 1.6, x1: Math.max(...s.map((p) => p[0])) + 1.6, z0: Math.min(...s.map((p) => p[1])) - 1.6, z1: Math.max(...s.map((p) => p[1])) + 1.6 } : { s, x0: s.x - s.r - 1, x1: s.x + s.r + 1, z0: s.z - s.r - 1, z1: s.z + s.r + 1 });
      const edge = (x, z, p, m) => { let c = false, d = 1e9; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [ax, az] = p[i], [bx2, bz] = p[j]; if (az > z !== bz > z && x < ((bx2 - ax) * (z - az)) / (bz - az) + ax) c = !c; const ex = bx2 - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1))); d = Math.min(d, Math.hypot(x - ax - ex * t, z - az - ez * t)); } return c || d < m; };
      const hit = (x, z, m) => boxes.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && (Array.isArray(b.s) ? edge(x, z, b.s, m) : Math.hypot(x - b.s.x, z - b.s.z) < b.s.r + m)); let moved = 0;
      for (let i = 0; i < A.length; i += 5) { const x = A[i], z = A[i + 2]; if (!hit(x, z, 1.1)) continue; search: for (let d = 2; d < 40; d += 1.5) for (let k = 0; k < 12; k++) { const q = (k / 12) * 2 * Math.PI + moved, X = x + Math.cos(q) * d, Z = z + Math.sin(q) * d; if (X < 4 || Z < 4 || X > w - 5 || Z > dp - 5 || cls[Math.round(Z) * w + Math.round(X)] !== 1 || hit(X, Z, 1.6)) continue; A[i] = X; A[i + 2] = Z; A[i + 1] = G(X, Z) - 0.1; moved++; break search; } }
      build.info.trees = moved;
    }

    // ---------- base lodge: three joined wings, the low side towards the road, deck towards the hill
    function lodge() {
      named('Attitash Base Lodge'); const F = frame(2300, 470, 0.989, -0.146), fl = 191.95, wall = C(0x8f7b62), wall2 = C(0x7c6a55), lower = C(0x6d675e), tr = C(0x2f4a3c), roof = C(0x5a5c5c), red = C(0x7d4a40), rf = { trim: tr, corner: tr, roof, found: K.stone, plinth: 0.15 };
      const main = T.block(F, { ...rf, a0: -21.5, a1: 2, b0: -14, b1: 10.4, floor: fl - 3, eave: fl + 5.2, pitch: 0.42, wall, oh: 1, og: 0.9, bare: 0.7 });
      T.block(F, { ...rf, a0: -30.4, a1: -21.5, b0: -12, b1: 6.5, ridge: 'b', floor: fl - 0.6, eave: fl + 3.1, pitch: 0.3, wall: wall2, oh: 0.6, og: 0.6 });
      T.block(F, { ...rf, a0: 1.5, a1: 13.6, b0: -12, b1: 6, floor: fl - 3, eave: fl + 3.7, pitch: 0.4, wall: wall2, oh: 0.7, og: 0 });
      T.block(F, { ...rf, a0: 12.8, a1: 28.8, b0: -12.8, b1: 17, ridge: 'b', floor: fl - 3, eave: fl + 4.7, pitch: 0.5, wall, oh: 0.8, og: 0.9, bare: 1.1, roof: red });
      for (const a of [-17.6, -5.6]) { T.block(F, { ...rf, a0: a - 3.2, a1: a + 3.2, b0: 2, b1: 10.9, ridge: 'b', floor: fl, eave: fl + 5.6, pitch: 0.72, wall, oh: 0.45, og: 1.2, solid: false }); } // cross gables of the photo
      T.block(F, { ...rf, a0: 17.6, a1: 24, b0: -14.2, b1: -6, ridge: 'b', floor: fl - 3, eave: fl + 4.3, pitch: 0.7, wall: wall2, oh: 0.4, og: 0.6 });
      const Sm = T.side(F, 'S', 10.4), Sg = T.side(F, 'S', 10.9), Nm = T.side(F, 'N', -14), Se = T.side(F, 'S', 17), Ee = T.side(F, 'E', 28.8), Ne = T.side(F, 'N', -12.8), Sc = T.side(F, 'S', 6), Nc = T.side(F, 'N', -12), Ww = T.side(F, 'W', -30.4), Wm = T.side(F, 'W', -21.5), Wg = T.side(F, 'N', -14.2);
      const big = { trim: tr, sill: false }, w = { trim: K.trim };
      T.row(Sm, -14, -9.2, fl + 0.7, 1.9, 2.0, 2.4, big); T.row(Sm, -2.2, 1.8, fl + 0.7, 1.7, 2, 2, big); T.row(Sm, -14, -9.2, fl + 3.3, 1.9, 1.3, 2.4, big); T.row(Sm, -2.2, 1.8, fl + 3.3, 1.7, 1.3, 2, big);
      for (const a of [-17.6, -5.6]) { T.door(Sg, a, fl + 0.2, 1.9, 2.25, tr); for (const e of [-2.1, 2.1]) T.win(Sg, a + e, fl + 0.7, 1.2, 1.9, big); T.win(Sg, a, fl + 3.25, 4.6, 1.7, { ...big, panes: 4 }); T.win(Sg, a, fl + 5.5, 2.4, 1.1, { ...big, panes: 2 }); T.clad(Sg, a - 3.1, a + 3.1, fl + 0.2, 0, 0.62, wall2, (s) => fl + 5.6 + 0.72 * (3.2 - Math.abs(s - a))); }
      T.row(Nm, -20.5, 1, fl + 1, 1.4, 1.5, 2.7, w); T.row(Nm, -20.5, 1, fl + 3.3, 1.4, 1.2, 2.7, w); T.row(Nm, -20.5, 1, fl - 1.9, 1.3, 1.1, 3.5, { ...w, skip: [-10] }); T.door(Nm, -10, fl - 2.55, 2, 2.2, tr, { hood: 2.4 });
      T.band(Nm, -21.5, 2, fl - 0.1, 0.24, tr); T.band(Sm, -21.5, 2, fl + 2.98, 0.2, tr); T.band(Nm, -21.5, 2, fl + 2.85, 0.2, tr); T.clad(Nm, -21.4, 1.9, fl, fl + 5.2, 0.9, wall2); T.clad(Sm, -21.4, 1.9, fl + 3.1, fl + 5.2, 0.9, wall2);
      T.win(Wm, -2, fl + 5.1, 3, 1.5, { ...big, panes: 3 }); T.clad(Wm, -13.8, 10.2, fl + 3.9, 0, 0.9, wall2, (s) => fl + 5.2 + 0.42 * (12.2 - Math.abs(s + 1.8)));
      T.door(Ww, -4, fl - 0.1, 2, 2.25, tr, { hood: 2.2 }); T.row(Ww, -11.5, 6, fl + 0.7, 1.7, 1.5, 2.5, { ...w, skip: [-4] }); T.clad(Ww, -11.9, 6.4, fl - 0.4, fl + 3, 0.8, wall); M.obox(Ww.at(-4, fl + 3.38, 2.16), mul(Ww.T, 1.55), [0, 0.38, 0], mul(Ww.N, 0.05), tr); text(M, Ww.at(-4, fl + 3.38, 2.23), Ww.N, 'LODGE', 0.46, K.trim, 0.6);
      T.row(T.side(F, 'S', 6.5), -29.8, -22, fl + 0.7, 1.7, 1.5, 2.5, w);
      T.row(Sc, 2.4, 12.4, fl + 0.6, 1.8, 1.9, 2.3, big); T.row(Nc, 2.4, 12.4, fl + 0.9, 1.4, 1.5, 2.6, w); T.row(Nc, 2.4, 12.4, fl - 1.9, 1.3, 1.1, 3.2, w);
      T.row(Se, 13.6, 28, fl + 0.7, 1.9, 2, 2.4, { ...big, skip: [20.8] }); T.door(Se, 20.8, fl + 0.2, 1.9, 2.25, tr); T.row(Se, 15, 26.6, fl + 3.5, 1.9, 1.5, 2.4, big); T.win(Se, 20.8, fl + 6, 3.4, 1.5, { ...big, panes: 3 }); T.clad(Se, 12.9, 28.7, fl + 0.2, 0, 0.8, wall2, (s) => fl + 4.7 + 0.5 * (8 - Math.abs(s - 20.8))); T.band(Se, 12.8, 28.8, fl + 3.1, 0.22, tr);
      T.row(Ee, -12, 16.4, fl + 1, 1.4, 1.5, 3, w); T.row(Ee, -12, 8, fl - 1.8, 1.2, 1.1, 3.6, w); T.band(Ee, -12.8, 17, fl - 0.1, 0.22, tr); T.clad(Ee, -12.7, 16.9, fl, fl + 4.6, 1, wall2);
      T.row(Wg, 17.8, 23.8, fl + 0.9, 1.3, 1.5, 2, w); T.win(Wg, 20.8, fl + 3.4, 2.6, 1.6, { ...w, panes: 3 }); T.door(Wg, 20.8, fl - 2.6, 1.8, 2.1, tr, { hood: 1.8 }); T.row(Ne, 13.4, 17.4, fl + 0.9, 1.3, 1.5, 2, w); T.row(Ne, 24.4, 28.4, fl + 0.9, 1.3, 1.5, 2, w);
      { const y = main(-11.2, -1.8); T.block(F, { ...rf, a0: -12.4, a1: -10, b0: -3, b1: -0.6, floor: y - 1, eave: y + 1.3, pitch: 0.6, wall: K.white, oh: 0.3, og: 0.3, solid: false, bare: 0 }); } // roof cupola
      for (const [a, b, s] of [[-2.8, -7, 1], [4.6, -5, 0.8], [8.8, -7.5, 1.1]]) { const y = a < 2 ? main(a, b) : fl + 6; bx(F, a, b, y, y + 1.5 * s + 0.4, 0.9 * s, 0.7 * s, K.galv); bx(F, a, b, y + 1.5 * s + 0.4, y + 1.5 * s + 0.62, 0.95 * s, 0.75 * s, K.snow); }
      { const y = main(-1.6, 1.4); bx(F, -1.2, 1.4, y - 1, y + 2.6, 0.75, 0.6, K.stone); bx(F, -1.2, 1.4, y + 2.6, y + 2.85, 0.9, 0.75, K.concrete); }
      const d = fl + 0.18; T.deck(F, -21, 12.6, 10.9, 15.6, d, { none: 'NE', open: { S: [[-19.2, -16], [-7.2, -4], [8.6, 12]] } }); T.deck(F, 12.6, 30.5, 17, 21.4, d, { none: 'N', open: { S: [[19, 22.6]], W: [] } });
      M.face([F.P(2, 6, d), F.P(12.6, 6, d), F.P(12.6, 10.95, d), F.P(2, 10.95, d)], K.wood, UP);
      for (const a of [-13.4, -10.6, -1.6, 1.4, 5]) T.table(F, a, 13.4, d, 1); T.table(F, 6, 8.4, d); T.table(F, 9.6, 8.4, d); for (const a of [15.4, 26.4]) T.table(F, a, 19.4, d, 1);
      // festoon lights over the deck
      const pol = [-21, -13.4, -1.6, 5.2, 12.6].map((a) => { const p = F.P(a, 15.5, d); M.tube(p, add(p, UP, 3.5), 0.05, 0.05, 6, K.dark, false); return add(p, UP, 3.5); }), hook = [-21, -14, -9.2, -1.6, 2].map((a) => F.P(a, 10.6, fl + 4.6)); for (let i = 1; i < pol.length; i++) T.bulbs(pol[i - 1], pol[i], 10); hook.forEach((h, i) => T.bulbs(h, pol[i], 6, 0.4)); { const q = [12.7, 21.5, 30.4].map((a) => { const p = F.P(a, 21.3, d); M.tube(p, add(p, UP, 3.5), 0.05, 0.05, 6, K.dark, false); return add(p, UP, 3.5); }); T.bulbs(q[0], q[1], 9); T.bulbs(q[1], q[2], 9); }
      for (const [a, n] of [[-12, 13], [-1, 13], [3.6, 11]]) T.rack(F, a, 18.2, n, 0.72); // ski racks on the snow below the deck
      for (const [a, b, y, p, o] of [[-14.6, 13.1, d, 'mug'], [-13.2, 12.3, d, 'talk'], [24, 20, d, 'mug']]) { const q = F.P(a, b); figure(M, q[0], y, q[2], R() * 6.28, { pose: p, ...o }); kit.people++; }
      for (const [a, b, yaw, pose] of [[-10.6, 14.15, N, 'sit'], [1.4, 12.65, S, 'sit'], [5, 14.1, N, 'sit']]) { const q = F.P(a, b); figure(M, q[0], d - 0.02, q[2], yaw, { pose }); kit.people++; }
      T.mound(...[-24.5, 10.5].reduce((_, __, i, A) => { const p = F.P(A[0], A[1]); return [p[0], p[2]]; }), 3, 1.8, 1.1, -0.2); { const p = F.P(-24, -16.5); T.mound(p[0], p[2], 4.5, 1.6, 1.3, -0.15); } { const p = F.P(9, -15); T.mound(p[0], p[2], 5, 1.5, 1.4, -0.15); }
      for (const [a, b] of [[-23, 17.5], [-6, 19.8], [10.3, 20.5]]) { const p = F.P(a, b); T.lantern(p[0], p[2], 4); }
      const c = F.P(-4, 0); label('Attitash Base Lodge', c[0], fl + 14, c[2]);
    }

    // ---------- Adventure Center: two hipped blocks with a gabled link, deck along the south side
    function adventure() {
      named('Adventure Center'); const F = frame(2080, 494.5, 0.992, -0.124), fl = 190.95, wall = C(0x9a8f7c), wall2 = C(0x857a69), tr = C(0x3c4a52), roof = C(0x565b60), rf = { trim: tr, corner: K.trim, roof, found: K.concrete, bare: 0.6 };
      const west = T.block(F, { ...rf, a0: -32, a1: -4.5, b0: -7.6, b1: 7.6, hip: [1, 0], floor: fl, eave: fl + 3.6, pitch: 0.5, wall, og: 0 });
      T.block(F, { ...rf, a0: -5.5, a1: 11.5, b0: -8.4, b1: 8.2, ridge: 'b', floor: fl, eave: fl + 3.4, pitch: 0.46, wall: wall2 });
      T.block(F, { ...rf, a0: 11, a1: 41.5, b0: -7.8, b1: 7.8, hip: [1, 0], floor: fl, eave: fl + 3.7, pitch: 0.52, wall });
      for (const [a, s] of [[28, 1], [-18, 1]]) T.block(F, { ...rf, a0: a - 2.7, a1: a + 2.7, b0: 0.5, b1: 8.1, ridge: 'b', floor: fl, eave: fl + 3.9, pitch: 0.75, wall: wall2, oh: 0.4, og: 0.7, solid: false });
      T.block(F, { ...rf, a0: -8, a1: -3, b0: -8.6, b1: -1, ridge: 'b', floor: fl, eave: fl + 3.7, pitch: 0.7, wall: wall2, oh: 0.4, solid: false });
      const Sw = T.side(F, 'S', 7.6), Sl = T.side(F, 'S', 8.2), Sx = T.side(F, 'S', 7.8), Sg = T.side(F, 'S', 8.1), Nw = T.side(F, 'N', -7.6), Nl = T.side(F, 'N', -8.4), Nx = T.side(F, 'N', -7.8), Wa = T.side(F, 'W', -32), Ea = T.side(F, 'E', 41.5), w = { trim: K.trim };
      T.row(Sw, -31.4, -21, fl + 0.85, 1.7, 1.6, 2.5, w); T.row(Sw, -15, -5.6, fl + 0.85, 1.7, 1.6, 2.4, w); T.row(Sx, 12, 25, fl + 0.85, 1.7, 1.6, 2.6, w); T.row(Sx, 31, 41, fl + 0.85, 1.7, 1.6, 2.5, w);
      for (const a of [-18, 28]) { T.door(Sg, a, fl + 0.15, 1.8, 2.2, tr); for (const e of [-1.9, 1.9]) T.win(Sg, a + e, fl + 0.85, 0.9, 1.6, w); T.win(Sg, a, fl + 3.7, 1.7, 1.1, w); }
      T.door(Sl, 3, fl + 0.15, 2, 2.3, tr); T.row(Sl, -5, 11, fl + 0.7, 1.9, 1.8, 2.5, { ...w, skip: [3] }); T.win(Sl, 3, fl + 4.6, 4.4, 1.5, { ...w, panes: 4 }); T.clad(Sl, -5.4, 11.4, fl + 2.9, 0, 0.8, wall, (s) => fl + 3.4 + 0.46 * (8.5 - Math.abs(s - 3)));
      T.row(Nw, -31, -9, fl + 1, 1.4, 1.3, 3, w); T.row(Nx, 12, 41, fl + 1, 1.4, 1.3, 3, w); T.door(Nl, 5, fl + 0.05, 1.9, 2.2, tr, { hood: 2.2 }); T.row(Nl, -2, 11, fl + 0.9, 1.6, 1.5, 2.6, { ...w, skip: [5] }); T.row(Wa, -7, 7, fl + 1, 1.5, 1.4, 2.8, w); T.row(Ea, -7, 7, fl + 1, 1.5, 1.4, 2.8, w); T.win(Ea, 0, fl + 4.3, 2.4, 1.3, { ...w, panes: 2 });
      text(M, Sl.at(3, fl + 3.4, 0.3), Sl.N, 'ADVENTURE CENTER', 0.42, K.trim, 0.6); text(M, Nl.at(5, fl + 4.5, 0.2), Nl.N, 'ADVENTURE CENTER', 0.5, K.trim, 0.6); text(M, Sx.at(35.8, fl + 2.95, 0.12), Sx.N, 'RENTALS', 0.45, K.trim, 0.6); text(M, Sw.at(-26, fl + 2.95, 0.12), Sw.N, 'SKI SCHOOL', 0.45, K.trim, 0.6);
      for (const [a, b] of [[-14, -2.5], [20, -3]]) { const y = (a < 0 ? west(a, b) : fl + 6.2); bx(F, a, b, y - 0.4, y + 1.5, 0.8, 0.6, K.galv); bx(F, a, b, y + 1.5, y + 1.72, 0.85, 0.65, K.snow); }
      const d = fl + 0.12; T.deck(F, -32.5, -5.5, 8.2, 11, d, { none: 'NE', open: { S: [[-19.5, -16.5]] } }); T.deck(F, -5.5, 41, 8.4, 11.8, d, { none: 'N', open: { S: [[1.2, 4.8], [26.4, 29.6]], W: [] } });
      for (const a of [-28, -10]) T.table(F, a, 9.7, d); for (const a of [12, 17, 35]) T.table(F, a, 10.2, d);
      const pol = [-5.4, 8, 20, 32, 41].map((a) => { const p = F.P(a, 11.7, d); M.tube(p, add(p, UP, 3.2), 0.05, 0.05, 6, K.dark, false); return add(p, UP, 3.2); }); for (let i = 1; i < 5; i++) T.bulbs(pol[i - 1], pol[i], 12, 0.7);
      for (const [a, n] of [[-26, 12], [-11, 12], [14, 14], [20.5, 12], [35, 14]]) T.rack(F, a, 14, n, 0.62);
      const at = (a, b) => { const p = F.P(a, b); return [p[0], p[2]]; }; T.lantern(...at(-1, 13.6)); T.lantern(...at(24, 13.8)); T.lantern(...at(-33.6, 12.4));
      for (const [a, b, yaw, pose] of [[10, 9.6, 2.4, 'talk'], [11, 11, -0.6, 'mug']]) { const q = F.P(a, b); figure(M, q[0], d, q[2], yaw, { pose }); kit.people++; }
      T.people([[...at(6.5, 14.4), -0.3, 'carry'], [...at(30, 14.6), 0.2, 'walk'], [...at(31.2, 15.2), 0.2, 'stand', { scale: 0.68 }]]);
      const n = [[-20, -11.5, 9, 1.1], [27, -11.2, 10, 1.2]]; for (const [a, b, l, h] of n) T.mound(...at(a, b), l, 1.6, h, -0.125, 16);
      const c = F.P(3, 0); label('Adventure Center', c[0], fl + 11, c[2]);
    }

    // ---------- the small building west of the lodge door, with ticket windows
    function ticket() {
      near(2249, 464.5); const F = frame(2249, 464.6, 0.989, -0.12), fl = 191.0, tr = C(0x2f4a3c);
      T.block(F, { a0: -8.6, a1: 8.6, b0: -2.9, b1: 2.6, floor: fl, eave: fl + 2.8, pitch: 0.55, wall: C(0x8f7b62), trim: tr, corner: tr, roof: C(0x55585a), found: K.stone, oh: 0.9, og: 0.7, bare: 0.4 });
      const s = T.side(F, 'S', 2.6), n = T.side(F, 'N', -2.9), w = T.side(F, 'W', -8.6);
      for (const a of [-6, -3, 0, 3]) { T.win(s, a, fl + 1.05, 1.5, 1.1, { e: 0.95, trim: tr, sill: false }); M.obox(s.at(a, fl + 0.98, 0.3), mul(s.T, 0.85), [0, 0.03, 0], mul(s.N, 0.22), K.wood); } T.door(s, 6.4, fl + 0.05, 1, 2.1, tr); T.row(n, -7.5, 7.5, fl + 1, 1.2, 1.1, 3, {}); T.win(w, 0, fl + 1, 1.4, 1.2, {});
      const b = s.at(-1.5, fl + 2.55, 0.55); M.obox(b, mul(s.T, 2.6), [0, 0.32, 0], mul(s.N, 0.05), tr); text(M, add(b, s.N, 0.07), s.N, 'TICKETS', 0.36, K.trim, 0.8);
      const q = (a, k) => { const p = F.P(a, k); return [p[0], p[2]]; }; for (const a of [-7.5, -4.5, -1.5, 1.5]) T.rope([q(a, 3.6), q(a, 5.3), q(a, 7)], { col: K.blue, post: K.dark, h: 1 });
      T.people([[...q(-6, 4.3), N, 'stand'], [...q(-3.1, 4.4), 0.1, 'talk'], [...q(-2.7, 5.6), -0.1, 'stand', { scale: 0.7 }]]);
    }

    // ---------- ticket plaza between the two buildings (dug up for the new lift in the photo, so this layout is a guess)
    function plaza() {
      T.flag(2193, 470.2, 9, 'us', 2.3); T.flag(2198, 469.6, 8, [K.green, K.green], 1.9); T.flag(2203, 469, 8, [K.blue, K.white], 1.9);
      { // trail map board drawn from the real trails, seen from the valley: Bear Peak on the right
        const x = 2219, z = 471.5, n = unit([-0.12, 0, 1]), X = cross(UP, n), y = G(x, z) + 1, w = 5.6, h = 3; for (const e of [-1, 1]) { const p = add([x, 0, z], X, e * (w / 2 + 0.12)); M.box(p[0], y + 1.1, p[2], [X[0], X[2]], 0.12, 2.6, 0.12, K.log); T.solid(p[0], p[2], 0.25); }
        const c = [x, y + h / 2, z]; M.obox(c, mul(X, w / 2), [0, h / 2, 0], mul(n, 0.06), K.timber); const at = (u, v, d) => add(add(add(c, n, d), X, u), UP, v); M.face([at(-w / 2 + 0.08, -h / 2 + 0.08, 0.075), at(w / 2 - 0.08, -h / 2 + 0.08, 0.075), at(w / 2 - 0.08, h / 2 - 0.08, 0.075), at(-w / 2 + 0.08, h / 2 - 0.08, 0.075)], C(0xa9c4dc), n);
        const u = (px) => ((1750 - px) / 3500) * (w - 0.5) + 0, v = (px, pz) => (0.3 * (pz - 450) / 2000 + 0.7 * (G(px, pz) - 185) / 510 - 0.5) * (h - 0.75) - 0.05; const ridge = Array.from({ length: 36 }, (_, i) => { const px = i * 100 - (i === 35 ? 1 : 0); let m = -9; for (let pz = 500; pz < 2600; pz += 60) m = Math.max(m, v(px, pz)); return [u(px), Math.min(m + 0.06, h / 2 - 0.12)]; }), low = -h / 2 + 0.2; for (let i = 1; i < 36; i++) { const [a, b] = [ridge[i - 1], ridge[i]]; M.face([at(a[0], low, 0.08), at(b[0], low, 0.08), at(b[0], b[1], 0.08), at(a[0], a[1], 0.08)], K.white, n); }
        const draw = (pts, col, t, d) => { const s = pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % 3 === 0); for (let i = 1; i < s.length; i++) { const a = at(u(s[i - 1][0]), v(...s[i - 1]), d), b = at(u(s[i][0]), v(...s[i]), d); if (Math.hypot(...sub(b, a)) < 0.01) continue; const q = mul(cross(n, unit(sub(b, a))), t); M.face([add(a, q, -1), add(b, q, -1), add(b, q), add(a, q)], col, n); } };
        for (const t of world.trails) draw(t.pts, K.trail[t.level] || K.blue, 0.016, 0.088); for (const l of world.lifts) if (l.type === 'chair_lift') draw([l.pts[0], l.pts[l.pts.length - 1]], C(0xc22a24), 0.012, 0.094);
        M.obox(add(c, UP, h / 2 + 0.25), mul(X, w / 2 + 0.4), [0, 0.06, 0], mul(n, 0.45), K.timberDk); M.obox(add(c, UP, h / 2 + 0.45), mul(X, w / 2 + 0.42), [0, 0.15, 0], mul(n, 0.46), K.snow); M.obox(at(0, h / 2 + 0.14, 0.4), mul(X, w / 2 - 0.4), [0, 0.03, 0], mul(n, 0.05), C(0xffe6b8), 1);
      }
      { const x = 2208.5, z = 477.5, y = G(x, z); for (let i = 0; i < 12; i++) { const q = (i / 12) * 2 * Math.PI; M.box(x + Math.cos(q) * 0.75, y + 0.2, z + Math.sin(q) * 0.75, [-Math.sin(q), Math.cos(q)], 0.2, 0.26, 0.14, i % 2 ? K.stone : K.granite); } M.tube([x, y, z], [x, y + 0.18, z], 0.62, 0.62, 10, K.dark); for (let i = 0; i < 4; i++) { const q = i * 0.8 + 0.3; M.tube([x - Math.cos(q) * 0.45, y + 0.22, z - Math.sin(q) * 0.45], [x + Math.cos(q) * 0.35, y + 0.42, z + Math.sin(q) * 0.35], 0.07, 0.06, 6, K.timberDk); }
        for (const [i, hh] of [[0, 0.75], [2.1, 0.55], [4.2, 0.6]]) { const px = x + Math.cos(i) * 0.14, pz = z + Math.sin(i) * 0.14, v0 = M.nv; M.tube([px, y + 0.25, pz], [px + 0.04, y + 0.25 + hh, pz], 0.15, 0.01, 6, C(0xf08a2c), false); M.emi.fill(1, v0, M.nv); } T.solid(x, z, 1);
        [0.3, 1.25, 2.3, 3.4, 4.5].forEach((q, i) => { const cx = x + Math.cos(q) * 2.35, cz = z + Math.sin(q) * 2.35, yaw = Math.atan2(x - cx, cz - z); T.lounge(cx, cz, yaw, [C(0x9c3a2e), K.green, C(0x2f5f86), K.wood, C(0xb98a34)][i]); if (i % 2 === 0) { figure(M, cx, G(cx, cz) - 0.08, cz, yaw, { pose: 'sit' }); kit.people++; } }); }
      const f = frame(2229, 474.5, 0.985, -0.17); T.rack(f, 0, 0, 14, 0.75); T.rack(f, 4.6, 0, 14, 0.6); T.rack(frame(2184, 479.5, 0.995, 0.1), 0, 0, 14, 0.7); T.rack(frame(2184, 482, 0.995, 0.1), 0, 0, 14, 0.5);
      T.bench(2188, 472.2, S); T.bench(2211.5, 471.2, S); T.bench(2137, 476.4, S);
      T.sign(2136, 487.5, -0.7, -0.7, ['LIFTS', 'LODGE'], 2.4, 1.1); T.sign(2229, 468.6, -0.5, 0.86, 'WELCOME', 2.6, 0.6, { col: C(0x5f3f28) });
      for (const [x, z] of [[2145, 474], [2168, 473.5], [2191, 476.5], [2214, 480.2], [2236, 476.8]]) T.lantern(x, z);
      { const y = G(2132, 498.5), q = frame(2132, 498.5, 0.99, 0.1); for (const a of [-1.5, 1.5]) for (const b of [-1.5, 1.5]) { const p = q.P(a, b); M.tube([p[0], G(p[0], p[2]) - 0.2, p[2]], [p[0], y + 2.3, p[2]], 0.03, 0.03, 5, K.galv, false); T.solid(p[0], p[2], 0.15); } const top = q.P(0, 0, y + 3.3), cs = [[-1.6, -1.6], [1.6, -1.6], [1.6, 1.6], [-1.6, 1.6]].map(([a, b]) => q.P(a, b, y + 2.3)); cs.forEach((p, i) => { const r = cs[(i + 1) % 4], out = sub(mix3(p, r, 0.5), q.P(0, 0, y + 2.3)); M.face([p, r, top], C(0x2467a8), add(out, UP)); M.face([p, r, top], C(0x1a4a78), mul(add(out, UP), -1)); const lo = (v) => add(v, UP, -0.28); M.face([lo(p), lo(r), r, p], C(0xe6e6e2), out); M.face([lo(p), lo(r), r, p], C(0xe6e6e2), mul(out, -1)); }); bx(q, 0, 0.5, y + 0.8, y + 0.86, 1.2, 0.35, K.wood); for (const e of [-1, 1]) bx(q, e, 0.5, y - 0.2, y + 0.8, 0.04, 0.3, K.dark); for (const e of [-0.5, 0.1]) { const p = q.P(e, 0.5, y + 0.92); M.obox(p, q.D(0.05, 0), [0, 0.03, 0], q.D(0, 0.8), SKIC[e > 0 ? 1 : 0]); } } // tuning tent
      T.people([[2215.8, 475.2, 0.35, 'talk'], [2217.2, 476.2, 0.1, 'stand'], [2196, 480.5, 2.6, 'carry'], [2175, 477, 1.9, 'walk'], [2174, 478.4, 1.9, 'board'], [2226, 477.4, 0.3, 'wave']]);
      // skiers on their way into the two lift lines
      const L = (n) => world.lifts.find((l) => l.name === n), line = (n, spots) => { const l = L(n); if (!l) return; const a = l.pts[0], b = l.pts[1], k = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / k, (b[1] - a[1]) / k], yaw = Math.atan2(d[0], -d[1]); T.people(spots.map(([u, v, j]) => [a[0] - d[0] * u - d[1] * (v + 2.8), a[1] - d[1] * u + d[0] * (v + 2.8), yaw + j, 'ski'])); }; build.line = line;
      line('The Mountaineer', [[12.4, -1.1, 0.1], [12.6, 0.2, -0.1], [15.6, 1.2, 0.15], [16.4, -0.5, -0.2], [19.2, 0.6, 0.3]]); line('Flying Yankee', [[13, 0.5, 0.1], [13.4, -0.9, -0.15], [16.6, 0.1, 0.25]]);
      T.mound(2166, 470.6, 7, 1.7, 1.3, 0, 16); T.mound(2205.5, 465, 4.5, 1.8, 1.5, -0.2, 14); T.mound(2137, 471.5, 5, 1.5, 1.1, 0, 14);
      { // plain white shuttle bus waiting on the service road
        const F = frame(2172, 462.2, 0.99, -0.13), y = G(2172, 462.2), P = F.P; bx(F, 0, 0, y + 0.42, y + 1.35, 4.6, 1.2, K.white); bx(F, -0.2, 0, y + 1.35, y + 2.35, 4.35, 1.17, K.glass, 0.5); bx(F, -0.2, 0, y + 2.35, y + 2.75, 4.4, 1.2, K.white); bx(F, -0.2, 0, y + 2.75, y + 2.92, 4.2, 1.1, K.snow); for (let i = 0; i < 8; i++) for (const e of [-1, 1]) bx(F, -4.3 + i * 1.18, e * 1.18, y + 1.35, y + 2.35, 0.07, 0.03, K.white); bx(F, 0, 0, y + 0.95, y + 1.08, 4.62, 1.22, K.green); for (const a of [-3, 3]) for (const e of [-1, 1]) M.tube(P(a, e * 0.9, y + 0.45), P(a, e * 1.22, y + 0.45), 0.45, 0.45, 12, K.rubber); for (const e of [-0.8, 0.8]) { bx(F, 4.6, e, y + 0.65, y + 0.85, 0.03, 0.18, K.white, 0.4); bx(F, -4.6, e, y + 0.65, y + 0.85, 0.03, 0.14, C(0x9a1c16), 0.3); } T.solidRect(F, -4.7, 4.7, -1.3, 1.3); }
    }

    // ---------- Route 302: fenced walkway through the big lot and the crossing in the photo
    function crossing() {
      T.split([[2046.5, 397], [2052.3, 427]]); T.split([[2059, 397], [2063.2, 426]]);
      if (ctx.keep) for (let z = 394; z < 436; z += 4) ctx.keep(2052 + (z - 394) * 0.16, z, 6.5);
      const cls = (x, z) => ctx.engine.cls[Math.round(z) * ctx.engine.W + Math.round(x)]; let z0 = 452, z1 = 452; while (cls(2064, z0 - 1) === 2 && z0 > 435) z0--; while (cls(2064, z1 + 1) === 2 && z1 < 462) z1++;
      const d = [0.993, -0.115], at = (u, z) => { const x = 2064 + d[0] * u, w = z + d[1] * u; return [x, G(x, w) + 0.045, w]; }; for (let z = z0 + 0.4; z < z1; z += 1.15) for (const [u0, u1] of [[-1.7, 0], [0, 1.7]]) M.face([at(u0, z), at(u1, z), at(u1, z + 0.55), at(u0, z + 0.55)], C(0xc9ccca), UP);
      for (const [x, z, n] of [[2059.6, z0 - 2.4, -1], [2068.6, z1 + 1.8, 1], [2060, z0 - 2.6, 1], [2069, z1 + 2, -1]]) { const y = T.post(x, z, 2.9, 0.04, K.galv), X = [0, 0, 1], q = [n, 0, 0], c = [x + n * 0.06, y + 2.5, z]; M.face([[0, 0.45], [0.45, 0], [0, -0.45], [-0.45, 0]].map(([a, b]) => add(add(c, X, a), UP, b)), C(0xc9d62a), q, 0.15); M.obox(add(add(c, q, 0.02), UP, -0.06), [0.005, 0, 0], [0, 0.17, 0], [0, 0, 0.05], K.dark); M.obox(add(add(c, q, 0.02), UP, 0.17), [0.005, 0, 0], [0, 0.05, 0], [0, 0, 0.05], K.dark); }
      T.sign(2052.4, 434.2, 0.1, 1, 'PARKING', 2.6, 0.7, { col: K.blue }); T.sign(2204, 443.5, -0.75, 0.66, ['ATTITASH', 'BASE AREA'], 4.6, 1.8, { y: 1.1, size: 0.5 });
      T.bank([[2082, 455.5], [2120, 451.5], [2160, 447.5], [2190, 445]], 1.5, 1.15); T.bank([[2052, 459], [2030, 462], [1996, 465.5]], 1.4, 1.0); T.bank([[2036, 429], [1990, 437], [1930, 447]], 1.5, 1.2); T.bank([[2072, 427], [2110, 420.5]], 1.4, 1.1);
      T.people([[2055.4, 405, 3.0, 'carry'], [2056.8, 406.5, 3.1, 'walk', { scale: 0.74 }], [2064.5, z1 + 3.5, S, 'board']]);
    }

    // ---------- learning area beside the snowbelt
    function learning() {
      const F = frame(1994, 510, 0.93, -0.36), q = (a, b) => { const p = F.P(a, b); return [p[0], p[2]]; };
      const ring = [q(-13, 6), q(-14.5, -1), q(-10, -7), q(-1, -9), q(8, -8), q(14, -4)]; T.rope(resample(ring, 3), { col: C(0x2467a8), at: [0.5, 0.95], h: 1.05 });
      T.sign(...q(13.6, 1.2), 0.7, 0.7, 'FIRST TRACKS', 3.4, 0.7, { col: K.trail.novice }); T.sign(...q(-14.2, 9.4), 0.6, 0.8, 'SNOWBELT', 2.4, 0.6, { col: K.trail.novice });
      { const a = F.P(6, -2.6), b = F.P(6, 0.6), n = 12; let prev = null; for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI, p = mix3(a, b, 0.5 - 0.5 * Math.cos(t)); p[1] = G(p[0], p[2]) + 2.1 * Math.sin(t) - (i === 0 || i === n ? 0.2 : 0); if (prev) M.tube(prev, p, 0.17, 0.17, 7, [K.red, K.yellow, K.blue, K.trail.novice][Math.floor(i / 2) % 4], false); prev = p; } }
      for (const [a, b, i] of [[-9, 1, 0], [-6.5, 2.4, 1], [-4, 0.6, 0], [-1.5, 2.2, 1], [1, 0.6, 0], [3.4, 2.2, 1]]) { const p = F.P(a, b, 0), y = G(p[0], p[2]); M.tube([p[0], y - 0.05, p[2]], [p[0], y + 0.5, p[2]], 0.16, 0.02, 8, i ? K.orange : K.blue, false); }
      for (const [a, b] of [[-8, -3.5], [-3, -4.2]]) { const p = F.P(a, b, 0), y = G(p[0], p[2]); for (const e of [-0.45, 0.45]) { const s = F.P(a, b + e, 0); M.tube([s[0], G(s[0], s[2]) - 0.2, s[2]], [s[0], y + 1.5, s[2]], 0.03, 0.03, 5, K.yellow, false); } M.obox([p[0], y + 1.35, p[2]], F.D(0.01, 0), [0, 0.22, 0], F.D(0, 0.45), a < -5 ? K.red : K.blue); } // small gates
      T.people([[...q(-10.5, -0.4), 1.2, 'ski', { jacket: C(0xc4342b), pants: PANTS[0] }], [...q(-7.7, 0.1), -1.9, 'ski', { scale: 0.66 }], [...q(-7.9, -1.6), -1.7, 'ski', { scale: 0.62 }], [...q(-2.4, -1.2), -1.8, 'ski', { scale: 0.7 }], [...q(10, 1.5), -1.6, 'ski', { jacket: C(0xc4342b), pants: PANTS[0] }], [...q(9.2, 3), 0.9, 'ski', { scale: 0.68 }]]);
      T.bench(...q(11, -5), 2.8); T.bench(...q(-6, -7.2), 2.9);
      T.line = build.line; build.line('Progression', [[12.6, 0.4, 0.1]]);
      T.split([[2026, 506], [2033, 497], [2037, 488.5]]); T.mound(2041, 513.5, 0.1, 0.1, 0.01);
    }

    // ---------- maintenance garages, white metal roofs, with a groomer outside
    function garages() {
      const quad = (x, z, o) => { const b = near(x, z); if (!b) return; const p = b.pts, l = (i) => Math.hypot(p[(i + 1) % 4][0] - p[i][0], p[(i + 1) % 4][1] - p[i][1]), i = l(0) + l(2) > l(1) + l(3) ? 0 : 1, c = p.slice(0, 4).reduce((a, q) => [a[0] + q[0] / 4, a[1] + q[1] / 4], [0, 0]); const u = [p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]], F = frame(c[0], c[1], ...(u[0] < 0 ? mul([...u, 0], -1).slice(0, 2) : u)), ha = (l(i) + l((i + 2) % 4)) / 4, hb = (l(i + 1) + l((i + 3) % 4)) / 4, fl = T.area(F, -ha, ha, -hb, hb)[1]; T.block(F, { a0: -ha, a1: ha, b0: -hb, b1: hb, floor: fl, eave: fl + o.eave, pitch: o.pitch, wall: o.wall, trim: o.trim, corner: o.trim, roof: o.roof || C(0xaeb4b6), oh: 0.4, og: 0.3, bare: o.bare ?? 1.6 }); return { F, ha, hb, fl }; };
      const bay = (B, sd) => { const w = T.side(B.F, sd, sd === 'S' ? B.hb : sd === 'N' ? -B.hb : B.ha), n = Math.floor((B.ha * 2 - 1) / 5.2); for (let i = 0; i < n; i++) { const s = -B.ha + ((i + 0.5) / n) * B.ha * 2; M.obox(w.at(s, B.fl + 1.9, 0.05), mul(w.T, 1.95), [0, 2, 0], mul(w.N, 0.07), K.trim); M.obox(w.at(s, B.fl + 1.8, 0.1), mul(w.T, 1.8), [0, 1.85, 0], mul(w.N, 0.05), C(0x8f9698)); for (let k = 0; k < 4; k++) M.obox(w.at(s, B.fl + 0.45 + k * 0.9, 0.16), mul(w.T, 1.8), [0, 0.02, 0], mul(w.N, 0.01), K.dark); } };
      const a = quad(1908, 580, { eave: 4.6, pitch: 0.2, wall: C(0x7d8a86), trim: K.trim }), b = quad(1929, 565, { eave: 4.6, pitch: 0.2, wall: C(0x8c8578), trim: K.trim }); if (a) bay(a, 'N'); if (b) bay(b, 'S');
      const c = near(1941, 526); if (c) { const F = frame(1941, 526, 0.75, -0.66), fl = T.area(F, -7, 7, -4, 4)[1]; T.block(F, { a0: -7, a1: 7, b0: -4, b1: 4, floor: fl, eave: fl + 3, pitch: 0.55, wall: C(0x7a8790), trim: K.trim, roof: C(0x4e5559), oh: 0.5, og: 0.5 }); const s = T.side(F, 'S', 4), n = T.side(F, 'N', -4); T.door(s, 0, fl + 0.05, 1, 2.1, K.dark); T.row(s, -6.5, 6.5, fl + 1, 1.1, 1.2, 2.8, { skip: [0] }); T.row(n, -6.5, 6.5, fl + 1, 1.1, 1.2, 2.8, {}); }
      { const F = frame(1938, 588, 0.78, 0.62), y = G(1938, 588) + 0.02, P = F.P, red = C(0xb8322a); // snow groomer
        for (const e of [-1, 1]) { bx(F, 0, e * 1.35, y, y + 0.95, 2, 0.45, K.rubber); for (const a of [-1.95, 1.95]) M.tube(P(a, e * 0.9, y + 0.48), P(a, e * 1.8, y + 0.48), 0.48, 0.48, 12, K.rubber); for (let i = 0; i < 9; i++) for (const yy of [y - 0.03, y + 0.98]) bx(F, -2 + i * 0.5, e * 1.35, yy - 0.03, yy + 0.05, 0.05, 0.5, K.galv); }
        bx(F, -0.6, 0, y + 0.55, y + 1.35, 1.9, 0.9, red); bx(F, 0.7, 0, y + 1.05, y + 1.5, 1.2, 1.25, red); M.obox(P(0.75, 0, y + 2.05), F.D(0.85, 0), [0, 0.55, 0], F.D(0, 1.15), K.glass, 0.25); bx(F, 0.7, 0, y + 2.6, y + 2.74, 1, 1.2, red); bx(F, 0.7, 0, y + 2.74, y + 2.86, 0.9, 1.1, K.snow); for (const e of [-0.8, 0.8]) bx(F, 1.6, e, y + 2.72, y + 2.9, 0.08, 0.12, K.white, 0.5);
        M.obox(P(3.1, 0, y + 0.55), F.D(0.07, 0), add(F.D(-0.12, 0), UP, 0.55), F.D(0, 2.3), K.galv); for (const e of [-1, 1]) { M.obox(P(3.35, e * 2.55, y + 0.5), F.D(0.3, e * 0.12), [0, 0.5, 0], F.D(-0.03, e * 0.05), K.galv); M.bar(P(1.4, e * 0.6, y + 0.6), P(3.05, e * 0.7, y + 0.55), 0.14, K.dark); } M.tube(P(-2.9, -2.2, y + 0.35), P(-2.9, 2.2, y + 0.35), 0.3, 0.3, 10, K.dark); bx(F, -3.4, 0, y, y + 0.16, 0.35, 2.3, K.rubber); T.solidRect(F, -3.6, 3.4, -2.6, 2.6); }
    }

    // ---------- Attitash Mountain Village: the main building across the road and the stepped townhouses by the slope
    function village() {
      if (named('Attitash Mountain Village')) { const F = frame(2167, 396, 0.99, -0.14), fl = 187.55, wall = C(0xb7ab94), tr = C(0x4a3a2c), rf = { trim: tr, corner: K.trim, roof: C(0x5b6064), found: K.stone };
        T.block(F, { ...rf, a0: -18, a1: 0, b0: -8, b1: 8.6, floor: fl, eave: fl + 5.6, pitch: 0.42, wall, og: 0 }); T.block(F, { ...rf, a0: -1, a1: 15.6, b0: -10.5, b1: 11, ridge: 'b', floor: fl, eave: fl + 5.8, pitch: 0.5, wall: C(0xa3967f) }); T.block(F, { ...rf, a0: 15, a1: 41.5, b0: -6.2, b1: 6.6, floor: fl - 0.6, eave: fl + 3, pitch: 0.55, wall, roof: C(0xa0623a), bare: 1.5 });
        T.block(F, { ...rf, a0: -21.4, a1: -14, b0: 3.4, b1: 10.4, floor: fl - 0.2, eave: fl + 3, pitch: 0.7, wall: C(0xc9a86c), oh: 0.5 });
        const s = T.side(F, 'S', 8.6), sb = T.side(F, 'S', 11), se = T.side(F, 'S', 6.6), n = T.side(F, 'N', -8), nb = T.side(F, 'N', -10.5), ne = T.side(F, 'N', -6.2), w = T.side(F, 'W', -18), wp = T.side(F, 'W', -21.4), sp = T.side(F, 'S', 10.4), t = { trim: K.white };
        for (const y of [0.9, 3.6]) { T.row(s, -13.5, -1.4, fl + y, 1.2, 1.4, 2.4, t); T.row(n, -17, -1, fl + y, 1.2, 1.4, 2.6, t); T.row(sb, -0.4, 15, fl + y, 1.6, 1.5, 2.6, { ...t, skip: y < 2 ? [7.3] : [] }); T.row(nb, -0.4, 15, fl + y, 1.2, 1.4, 2.6, { ...t, skip: y < 2 ? [7.3] : [] }); T.row(w, -7, 3, fl + y, 1.2, 1.4, 2.6, t); } T.win(sb, 7.3, fl + 6.6, 3.2, 1.7, { ...t, panes: 3 }); T.win(nb, 7.3, fl + 6.6, 2.4, 1.5, t); T.door(sb, 7.3, fl + 0.1, 1.8, 2.2, tr, { hood: 2 }); T.door(nb, 7.3, fl + 0.1, 1.8, 2.2, tr, { hood: 2.6 });
        T.row(se, 16.5, 41, fl + 0.4, 1.5, 1.5, 2.7, t); T.row(ne, 16.5, 41, fl + 0.4, 1.3, 1.3, 3, t); T.door(wp, 6.9, fl, 1.6, 2.2, tr); T.row(sp, -20.8, -14.6, fl + 0.8, 1.4, 1.4, 2.2, t); T.band(sb, -1, 15.6, fl + 3, 0.2, tr);
        for (const a of [2, 6, 12]) { const p = F.P(a, 15.4), y = G(p[0], p[2]); M.tube([p[0], y - 0.3, p[2]], [p[0], y + 2.5, p[2]], 0.03, 0.03, 5, K.galv, false); M.tube([p[0], y + 0.9, p[2]], [p[0], y + 2.6, p[2]], 0.17, 0.05, 7, C(0x35497f)); } // folded umbrellas on the patio
        T.split([F.P(-6, 18), F.P(26, 16.5)].map((p) => [p[0], p[2]]), {}); T.mound(...[F.P(20, 12)].flatMap((p) => [p[0], p[2]]), 5, 2, 1, -0.1); const c = F.P(7, 0); label('Attitash Mountain Village', c[0], fl + 14, c[2]); }
      if (near(2411, 515)) { const F = frame(2411.5, 516, 0.985, -0.17), wall = [0x7f7461, 0x8b8070].map(C), tr = C(0x4a3b2e); // six stepped units in the trees
        for (let i = 0; i < 6; i++) { const a = -21.5 + i * 8.1, st = [2.2, 0.8, -0.4, -0.8, -0.6, 0][i], a1 = a + 7.9, [lo, hi] = T.area(F, a, a1, -5 + st, 6 + st), fl = mix(lo, hi, 0.75); T.block(F, { a0: a, a1, b0: -5.4 + st, b1: 6 + st, ridge: 'b', floor: fl, eave: fl + 5.4, pitch: 0.62, wall: wall[i % 2], trim: tr, corner: tr, roof: C(0x4c5154), oh: 0.35, og: 0.9, found: K.stone });
          const s = T.side(F, 'S', 6 + st), n = T.side(F, 'N', -5.4 + st), m = a + 3.95, y = fl + 0.1; T.door(s, m - 1.8, y, 1, 2.1, i % 2 ? K.red : K.green, { lamp: i % 2 === 0 }); T.win(s, m + 1.6, fl + 0.9, 1.8, 1.4, {}); T.win(s, m - 1.8, fl + 3.4, 1.2, 1.3, {}); T.win(s, m + 1.6, fl + 3.4, 1.2, 1.3, {}); T.win(s, m, fl + 5.8, 1.1, 1, {}); for (const y2 of [0.9, 3.4]) for (const e of [-1.8, 1.7]) T.win(n, m + e, fl + y2, 1.6, 1.4, {}); T.win(n, m, fl + 5.9, 1.2, 1, {}); bx(F, m + 2.4, st, fl + 5, fl + 9.2, 0.45, 0.45, C(0x7a5a48)); bx(F, m + 2.4, st, fl + 9.2, fl + 9.35, 0.52, 0.52, K.snow); } }
    }

    // ---------- two crossings of street and run west of the base, both in the photo: the street bridge over Stoney Brook and the snow bridge that carries Chilly Mac over Bearfoot Creek
    function bridges() {
      const E = ctx.engine, H = E.heights, soft = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
      const shape = (x, z, r, f) => { for (let j = Math.floor(z - r); j <= z + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) { const k = j * E.W + i; H[k] = f(i, j, H[k], k); } };
      { // street deck, 8 m wide, running south; the street is lifted a little to meet its north end
        const F = frame(1680.7, 676, 0, 1), P = F.P, L = 20, w = 4, dy = (a) => mix(210.5, 211.5, a / L), slab = (b0, b1, y0, y1, col) => { for (const [y, n] of [[y1, UP], [y0, DOWN]]) M.face([P(0, b0, dy(0) + y), P(L, b0, dy(L) + y), P(L, b1, dy(L) + y), P(0, b1, dy(0) + y)], col, n); for (const [b, s] of [[b0, -1], [b1, 1]]) M.face([P(0, b, dy(0) + y0), P(L, b, dy(L) + y0), P(L, b, dy(L) + y1), P(0, b, dy(0) + y1)], col, F.D(0, s)); for (const [a, s] of [[0, -1], [L, 1]]) M.face([P(a, b0, dy(a) + y0), P(a, b1, dy(a) + y0), P(a, b1, dy(a) + y1), P(a, b0, dy(a) + y1)], col, F.D(s, 0)); };
        shape(1680.7, 666, 13, (i, j, h) => { const side = soft((7 - Math.abs(i - 1680.7)) / 2.6), a = j - 654; return a < 0 || j > 676 ? h : h + (Math.max(h, mix(208.4, 210.5, soft(a / 21))) - h) * side; });
        slab(-w, w, -0.32, 0, K.concrete); slab(-3.1, 3.1, 0, 0.03, C(0x4b4c50)); for (const s of [-1, 1]) { slab(s > 0 ? 3.1 : -w, s > 0 ? w : -3.1, 0, 0.16, K.snow); T.rail(P(0, s * 3.8, dy(0)), P(L, s * 3.8, dy(L))); }
        for (const b of [-3, -1, 1, 3]) M.bar(P(0.6, b, dy(0) - 0.5), P(L - 0.6, b, dy(L) - 0.5), 0.24, K.dark, 0.4);
        for (const [a, y] of [[0.8, dy(0)], [L - 1.6, dy(L)]]) bx(F, a, 0, 206, y - 0.3, 0.6, w + 0.5, K.stone); // abutments
      }
      { // snow bridge: the banks are kept up to the headwalls, the street runs into a short tunnel
        const o = [1508.9, 773.6], wall = (ux, uz, crest, face, top) => { const F = frame(o[0], o[1], ux, uz), P = F.P, w = 5, hw = 3.3; let road = 1e9; for (let a = face + 6; a < face + 14; a++) { const p = P(a, 0); road = Math.min(road, G(p[0], p[2])); }
          const c = P(face, 0); shape(c[0], c[2], 17, (i, j, h, k) => { const [a, b] = F.local(i, j), q = Math.abs(b); if (a < crest - 3 || q > w + 3) return h; if (a <= face - 0.4) return h + (Math.max(h, top) - h) * soft((w + 0.6 - q) / 1.2); if (a > face + 12) return h; if (q < 3.6 && E.cls) E.cls[k] = 2; return h + (Math.min(h, road) - h) * soft((hw + 2 - q) / 2) * soft((face + 12 - a) / 4); });
          const y = top + 0.12, N = F.D(1, 0), f = face + 0.75, h = 4.1, arch = [[-2.9, 0], [-2.9, h - 1.3], [-2.2, h - 0.4], [-1.1, h], [1.1, h], [2.2, h - 0.4], [2.9, h - 1.3], [2.9, 0]];
          bx(F, face, 0, road - 1.5, y, 0.7, w, K.stone); bx(F, face, 0, y, y + 0.16, 0.8, w + 0.12, K.snow);
          for (let i = 0; i < arch.length - 1; i++) M.bar(P(f, arch[i][0], road + arch[i][1]), P(f, arch[i + 1][0], road + arch[i + 1][1]), 0.42, K.concrete, 0.3);
          M.face(arch.map(([b, v]) => P(f + 0.02, b, road + v)), C(0x0b0d10), N); // the dark of the tunnel
          for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const t0 = [y - 0.4, y - 1.9, y - 3.4][i]; bx(F, face + 1.6 + i * 1.9, s * (w - 0.3 + i * 0.35), road - 1.5, t0, 0.97, 0.3, K.stone); bx(F, face + 1.6 + i * 1.9, s * (w - 0.3 + i * 0.35), t0, t0 + 0.14, 0.97, 0.36, K.snow); }
          T.rail(P(face, -w, y), P(face, w, y)); T.solidRect(F, face - 0.6, face + 0.8, -w, w); };
        wall(0.806, -0.593, 1.5, 4.6, 221.6); wall(-0.88, 0.476, 8, 10.6, 221.7);
      }
    }

    // ---------- alpine slide: two chutes on the ground, buried where a ski run crosses them
    function slide() {
      const runs = world.trails.filter((t) => t.name), D = (x, z) => { let m = 1e9; for (const t of runs) for (let i = 1; i < t.pts.length; i++) { const a = t.pts[i - 1], b = t.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); m = Math.min(m, Math.hypot(x - a[0] - dx * k, z - a[1] - dz * k)); } return m; };
      const chute = (pts, step = 2) => { const P = smooth(pts, step), n = P.length, prof = [[-0.52, -0.3], [-0.5, 0.3], [-0.42, 0.32], [-0.3, 0.12], [0, 0.05], [0.3, 0.12], [0.42, 0.32], [0.5, 0.3], [0.52, -0.3]], nor = [[-1, 0], [-1, 0.4], [0.2, 1], [0.7, 0.7], [0, 1], [-0.7, 0.7], [-0.2, 1], [1, 0.4], [1, 0]];
        const fr = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; }), sink = P.map(([x, z]) => -0.13 - 0.4 * Math.max(0, Math.min(1, (10 - D(x, z)) / 4)));
        for (const o of [-0.75, 0.75]) { let from = -1; for (let i = 0; i <= n; i++) { const on = i < n && sink[i] > -0.42; if (on && from < 0) from = i; if (!on && from >= 0) { if (i - from > 2) { const ix = Array.from({ length: i - from }, (_, k) => from + k), ring = (b, c) => { const q = prof.slice(b, c), m = nor.slice(b, c); return [ix.map((k) => q.map(([u, v]) => { const x = P[k][0] + fr[k][0] * (u + o), z = P[k][1] + fr[k][1] * (u + o); return [x, G(x, z) + v + sink[k], z]; })), (r, j) => unit([fr[ix[r]][0] * m[j][0], m[j][1] + 0.01, fr[ix[r]][1] * m[j][0]])]; };
          const [A, na] = ring(0, 4), [B, nb] = ring(5, 9), [S0, ns] = ring(3, 6); strip(M, A, C(0xcdd2d3), false, na); strip(M, B, C(0xcdd2d3), false, nb); strip(M, S0, K.snow, false, ns); } from = -1; } } } };
      chute([[2247.3, 530], [2240, 537.6], [2231.8, 545.5], [2228.7, 555.5], [2228, 566], [2231.8, 574.5], [2238, 584.5], [2242, 597], [2238, 608], [2229, 616], [2219.6, 623.6], [2215, 629], [2217, 638], [2225.5, 643.6], [2229, 652.7], [2236, 659], [2247, 659.5], [2254.5, 665.5], [2264, 679]]); // traced from the photo
      const far = (((world.site || {}).attractions || {}).slide || []).slice().reverse(), i0 = far.findIndex((p) => p[1] > 676); if (i0 > 0) chute(far.slice(i0), 3.2); // the rest from the map
      for (const [i, x, z] of [[0, 2223.4, 559.4], [1, 2224.2, 561.6], [2, 2224.9, 563.8]]) { const F = frame(x, z, 0.95, 0.3), y = G(x, z); for (let k = 0; k < 4 - i % 2; k++) bx(F, 0, 0, y + 0.05 + k * 0.17, y + 0.18 + k * 0.17, 0.62, 0.36, [K.blue, K.red, K.yellow][(i + k) % 3]); bx(F, 0, 0, y + 0.72 - (i % 2) * 0.17, y + 1.0 - (i % 2) * 0.17, 0.62, 0.37, K.snow); T.solid(x, z, 0.7); } // stacked sleds
    }

    // ---------- mountain coaster beside the lodge: closed for winter, snow on the track. The far loops up in the woods are left out.
    function coaster() {
      const ground = (x, z) => G(x, z), pts = []; const add2 = (x, z, h) => pts.push([x, z, ground(x, z) + h]);
      // up from the station, round in the trees, then down through the photo's bends and the full circle
      for (const [x, z, h] of [[2321.6, 494.4, 0.6], [2325, 501.5, 1.2], [2331, 512.5, 2.8], [2336, 521.7, 4.6], [2341.5, 532, 4.9], [2347, 542.6, 4.7], [2352, 552, 3.4], [2354.6, 562, 2.6], [2351.5, 571, 2], [2346, 579, 1.6], [2346.6, 588, 1.4], [2353.5, 590, 1.4], [2357, 582.5, 1.5], [2361.5, 575.4, 1.6], [2369, 571, 1.7], [2374.8, 564.6, 1.8], [2375.6, 557.4, 2.3], [2371.5, 552.4, 3], [2363.6, 549.8, 3.9], [2355.4, 546.8, 4.8], [2349.4, 540.4, 5.2], [2343.6, 531, 5.1]]) add2(x, z, h);
      const cx = 2346.2, cz = 515, r = 9.2, y0 = G(2337, 519) + 5.2; for (let i = 0; i <= 14; i++) { const q = Math.PI * 0.86 + (i / 14) * 2 * Math.PI * 0.99; pts.push([cx + Math.cos(q) * r, cz + Math.sin(q) * r, Math.max(y0 - i * 0.2, G(cx + Math.cos(q) * r, cz + Math.sin(q) * r) + 1)]); }
      for (const [x, z, h] of [[2333.4, 508, 1.7], [2331.2, 501.6, 1.4], [2332, 495.4, 1.4], [2336.6, 489.4, 1.3], [2342, 484.6, 1], [2342.8, 479.6, 1.2], [2338.4, 476.8, 1.8], [2333.8, 479.4, 1.8], [2332.6, 484.8, 0.9], [2330.4, 489.6, 0.6]]) add2(x, z, h);
      const P = smooth(pts, 1.6).map(([x, z, y]) => [x, Math.max(y, G(x, z) + 0.55), z]), fr = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1; return [-(b[2] - a[2]) / l, 0, (b[0] - a[0]) / l]; }), off = (s, dy) => P.map((p, i) => add(add(p, fr[i], s), UP, dy));
      for (const s of [-0.32, 0.32]) pipe(M, off(s, 0), 0.045, 5, C(0x9aa2a6)); pipe(M, off(0, -0.2), 0.06, 5, C(0x9aa2a6)); strip(M, P.map((p, i) => [-0.26, -0.13, 0.13, 0.26].map((u, k) => add(add(p, fr[i], u), UP, k % 3 ? 0.1 : 0.0))), K.snow, false, (k, i) => unit(add(UP, fr[k], (i - 1.5) * 0.35)));
      const lines = world.trails.concat(world.lifts), far = (x, z) => { let m = 1e9; for (const t of lines) for (let i = 1; i < t.pts.length; i++) { const a = t.pts[i - 1], b = t.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); m = Math.min(m, Math.hypot(x - a[0] - dx * k, z - a[1] - dz * k)); } return m; };
      let clearMin = 1e9; P.forEach((p, i) => { const g = G(p[0], p[2]), d = far(p[0], p[2]); if (d < 5.5) clearMin = Math.min(clearMin, p[1] - 0.26 - g); if (i % 2 === 0) M.obox(add(p, UP, -0.1), mul(fr[i], 0.32), [0, 0.025, 0], [fr[i][2] * 0.04, 0, -fr[i][0] * 0.04], K.pipe); if (i % 3 === 0 && d > 9.5) { M.tube([p[0], g - 0.7, p[2]], [p[0], p[1] - 0.18, p[2]], 0.055, 0.055, 6, K.pipe, false); if (p[1] - g > 2.4) for (const s of [-1, 1]) { const f = add(p, fr[i], s * (p[1] - g) * 0.28); M.bar([f[0], G(f[0], f[2]) - 0.4, f[2]], [p[0], p[1] - 0.5, p[2]], 0.05, K.pipe); } T.solid(p[0], p[2], 0.25); } });
      build.info.coasterClear = clearMin;
    }

    // ---------- the green-roofed cabin above Moat (visible in the photo; what it is used for is not known)
    function cabin() {
      const F = frame(2544, 867, 0.86, -0.51), [lo, hi] = T.area(F, -6.5, 6.5, -4, 4), fl = hi - 0.2; T.block(F, { a0: -6.5, a1: 6.5, b0: -4, b1: 4, floor: fl, eave: fl + 2.9, pitch: 0.7, wall: K.log, trim: K.timberDk, roof: C(0x2e6650), bare: 1.9, oh: 0.9, og: 0.9, found: K.stone });
      const w = T.side(F, 'W', -6.5), s = T.side(F, 'S', 4), n = T.side(F, 'N', -4), e = T.side(F, 'E', 6.5); T.door(w, 0, fl + 0.1, 1.1, 2.1, K.green); T.win(w, 2.5, fl + 0.9, 1.1, 1.2, {}); T.win(w, -2.5, fl + 0.9, 1.1, 1.2, {}); T.win(w, 0, fl + 3.4, 1.6, 1, {}); T.row(s, -6, 6, fl + 0.9, 1.3, 1.2, 3, {}); T.row(n, -6, 6, fl + 0.9, 1.3, 1.2, 3, {}); T.win(e, 0, fl + 0.9, 1.6, 1.3, {});
      T.deck(F, -9.4, -6.5, -4, 4, fl + 0.06, { none: 'E', open: { W: [[-1.2, 1.2]] } }); bx(F, 3, -1.4, fl + 4, fl + 7.4, 0.5, 0.5, K.stone); bx(F, 3, -1.4, fl + 7.4, fl + 7.6, 0.58, 0.58, K.snow);
    }

    // ---------- Attitash summit: patrol hut, ledges, signs. Kept south of the lift so both ways down stay open.
    function summit() {
      const F = frame(3043.5, 2082.5, 0.985, 0.17), [, hi] = T.area(F, -4.2, 4.2, -2.9, 2.9), fl = hi - 0.1, wall = C(0x6a4a33), tr = K.timberDk; // hut and its green roof are modelled; the photo shows a small roof here in summer 2023
      T.block(F, { a0: -4.2, a1: 4.2, b0: -2.9, b1: 2.9, floor: fl, eave: fl + 2.7, pitch: 0.55, wall, trim: tr, roof: C(0x34503f), found: K.stone, oh: 0.6, og: 0.8, bare: 0.3 }); const n = T.side(F, 'N', -2.9), e = T.side(F, 'E', 4.2), w = T.side(F, 'W', -4.2), s = T.side(F, 'S', 2.9);
      T.door(n, -1.6, fl + 0.1, 1.1, 2.1, K.red); T.win(n, 1.6, fl + 0.95, 2, 1.2, {}); T.win(e, 0, fl + 0.95, 1.8, 1.2, {}); T.win(w, 0, fl + 0.95, 1.8, 1.2, {}); T.row(s, -4, 4, fl + 1, 1.2, 1, 2.6, {}); T.clad(n, -4.1, 4.1, fl + 0.1, fl + 2.6, 0.55, tr);
      { const c = n.at(0.05, fl + 2.42, 0.1); M.obox(c, mul(n.T, 0.36), [0, 0.36, 0], mul(n.N, 0.04), K.white); for (const [a, b] of [[0.27, 0.09], [0.09, 0.27]]) M.obox(add(c, n.N, 0.05), mul(n.T, a), [0, b, 0], mul(n.N, 0.02), C(0xc22a24)); }
      T.deck(F, -4.2, 4.2, -5, -2.9, fl + 0.08, { none: 'S', open: { N: [[-2.8, -0.4]] } }); { const p = F.P(3.4, 3.8), y = G(p[0], p[2]); M.tube([p[0], y - 0.5, p[2]], [p[0], y + 9, p[2]], 0.06, 0.03, 6, K.galv); for (const h of [5.5, 7.5]) M.bar([p[0] - 0.5, y + h, p[2]], [p[0] + 0.5, y + h, p[2]], 0.03, K.galv); }
      { const p = F.P(5.4, -1.2), y = G(p[0], p[2]), q = frame(p[0], p[2], 0.2, 1); for (const k of [0, 1]) { bx(q, 0, k * 0.8, y + 0.06, y + 0.2, 0.95, 0.27, K.orange); bx(q, 0.1, k * 0.8, y + 0.2, y + 0.34, 0.75, 0.22, C(0x2f4a7c)); for (const e2 of [-0.2, 0.2]) M.bar(q.P(0.9, k * 0.8 + e2, y + 0.2), q.P(1.7, k * 0.8 + e2, y + 0.55), 0.035, K.galv); } T.solid(p[0], p[2], 1); } // rescue sleds
      T.rack(frame(3034.5, 2079, 0.985, 0.17), 0, 0, 9, 0.8);
      // summit sign and trail signs
      T.sign(3055, 2073.5, -0.62, -0.78, ['ATTITASH', 'SUMMIT'], 3, 1.4, { y: 1.2, col: C(0x5f3f28), size: 0.42 });
      const way = (x, z, nx, nz, rows) => { const y = T.post(x, z, 0.8 + rows.length * 0.52, 0.09, K.log, 7), n0 = unit([nx, 0, nz]), X = cross(UP, n0); rows.forEach(([lv, t, dir], i) => { const c = add([x, y + 1 + i * 0.52, z], n0, 0.12), k = 1.45; M.obox(c, mul(X, k), [0, 0.2, 0], mul(n0, 0.03), K.timber); M.obox(add(c, UP, 0.23), mul(X, k), [0, 0.035, 0], mul(n0, 0.06), K.snow); M.face([add(add(add(c, X, dir * (k + 0.32)), n0, 0.03), UP, 0), add(add(add(c, X, dir * k), n0, 0.03), UP, 0.2), add(add(add(c, X, dir * k), n0, 0.03), UP, -0.2)], K.timber, n0); T.marker(add(add(c, X, -1.24), n0, 0.04), X, n0, lv, 0.13); text(M, add(add(c, X, 0.16), n0, 0.04), n0, t, 0.17, K.trim, 0.1); }); T.solid(x, z, 0.3); };
      way(3057.5, 2060.5, -0.86, 0.5, [['intermediate', 'UPPER SACO', -1], ['advanced', 'HUMPHREYS LEDGE', -1]]); way(3036.5, 2066.2, 0.8, -0.6, [['advanced', 'WILFREDS GAWM', 1]]);
      for (const [x, z, r, f] of [[3064.5, 2066, 1.5, 0.75], [3067, 2068.6, 2.0, 0.8], [3065.4, 2071.5, 1.5, 0.7], [3069, 2065.4, 1.2, 0.6], [3062.6, 2074.4, 1.3, 0.7], [3068, 2073.4, 1.7, 0.75], [3060.4, 2077.4, 1, 0.6], [3029.8, 2061, 1.6, 0.7], [3027.6, 2063.6, 1.2, 0.7], [3031.4, 2057.6, 1.2, 0.6], [3026.5, 2059, 0.9, 0.6], [3062, 2080.5, 1.6, 0.7]]) T.rock(x, z, r, f); // boulder heaps of the photo
      T.bench(3054, 2078.5, -0.2); T.rope([[3056, 2084], [3061.5, 2083.4], [3066, 2078.5]], { at: [0.6, 1] }); T.mound(3037, 2086.6, 2.2, 1.4, 0.8);
      { const x = 3050.5, z = 2084, F2 = frame(x, z, 0.3, -0.95), y = G(x, z), P = F2.P; bx(F2, 0, 0, y + 0.3, y + 0.62, 0.95, 0.2, C(0xb8322a)); bx(F2, -0.45, 0, y + 0.62, y + 0.82, 0.55, 0.16, K.dark); bx(F2, -0.4, 0, y, y + 0.3, 0.9, 0.19, K.rubber); M.obox(P(0.85, 0, y + 0.72), F2.D(0.25, 0), add(F2.D(-0.1, 0), UP, 0.16), F2.D(0, 0.22), C(0xb8322a)); for (const e of [-1, 1]) { M.obox(P(1.15, e * 0.42, y + 0.05), F2.D(0.5, 0), [0, 0.025, 0], F2.D(0, 0.07), K.dark); M.bar(P(1.0, e * 0.42, y + 0.06), P(0.85, e * 0.15, y + 0.45), 0.04, K.steel); } M.bar(P(0.5, -0.35, y + 0.98), P(0.5, 0.35, y + 0.98), 0.04, K.dark); M.bar(P(0.5, 0, y + 0.6), P(0.5, 0, y + 0.98), 0.05, K.dark); T.solid(x, z, 1.1); } // patrol snowmobile
      T.people([[3052.6, 2071.4, 0.5, 'ski'], [3051.2, 2072.6, 0.8, 'ski'], [3035.6, 2075.2, -1.2, 'ski']]);
      { const q = F.P(1.6, -4); figure(M, q[0], fl + 0.08, q[2], -0.3, { pose: 'mug', jacket: C(0xc4342b), pants: PANTS[0], seed: 5 }); kit.people++; }
    }
  }

  NV.siteModels = NV.siteModels || {};
  NV.siteModels.attitash = (NV.siteModels.attitash || []).concat(build);
})();
