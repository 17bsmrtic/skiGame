// Tree meshes (unit height) and foliage texture, shared by both mountains.
//
// KINDS   0-2 white pine | 3-5 bare hardwood | 6-8 red spruce / balsam fir with snow on the boughs | 9-10 the same, plastered white
//         by rime (summits) | 11 paper birch, single stem | 12 paper birch, clump of three. Utah: 13-14 quaking aspen | 15-17 subalpine fir, a narrow
//         spire under pillows of snow | 18-20 Engelmann spruce, broader | 21-22 krummholz and limber pine, low and wide. count = 23; 0-5 are the original Nashoba
//         meshes, so a map without spruce and birch should build only NK = 6 kinds and call leafCanvas(6): it is then pixel-identical to before.
// kindOf(type, rnd 0..1, plaster 0..1 = 0)  type as in engine.trees; plaster = share of spruces that are kinds 9-10 (raise it with elevation)
// conifer(kind)  true for 0-2 and 6-10
//
// VERTEX  10 floats: x,y,z, nx,ny,nz, u, v, mode, occlusion.  mode (constant over a triangle except where noted):
//   0 bark tube   1 pine plume   2 twig card   3 .. 3.9 birch bark, 3 = white trunk, 3.9 = red-brown young wood (varies along a stem)
//   4 .. 4.9 spruce spray, the fraction is the snow load   5 birch twig card
// ATLAS   leafCanvas(6) is the original 1024 x 512. leafCanvas() is 1024 x 1024: the original 1024 x 512 picture unchanged on top (pine | twigs), new cells below (spruce | birch twigs),
//         stored tip up so that only empty tips meet at the seam and mipmaps do not bleed. Sample it through leafUv() below, never by uv.y alone.
// SHADER  glsl holds ready pieces for the renderer; every one gives the old result for modes 0-2 and kinds 0-5:
//   glsl.alb      replaces TREE_ALB (declares uLeaf; needs uNoise): leafUv(uv), treeCard(mode), treeLeafy(mode), treeCut(uv), treeAlb(...)
//   glsl.depth    replaces FS_TREE_DEPTH (whole fragment shader)
//   glsl.conifer  float treeConifer(float kind), for vPine in VS_IMP
//   in FS_TREE:   foliage argument of treeLight = mix(.3,1.,treeLeafy(vUv.z))
//   in FS_CAP:    if(t.a<(treeCard(vUv.z)>.5&&treeLeafy(vUv.z)<.5?.22+.5*fract(...):.5))discard;
//   in FS_IMP:    the lod constant 1536. is 256 px * 6 kinds: use 256.*uKinds
(() => {
  const NV = (window.NV = window.NV || {});
  const TAU = Math.PI * 2, lerp = (a, b, t) => a + (b - a) * t;
  const rngOf = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // ---------- tree meshes, unit height
  function treeMesh(kind) {
    const R = rngOf(kind * 7919 + 17), v = [], idx = [], vert = (p, n, u, w, m, o) => (v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, w, m, o), v.length / 10 - 1);
    const tube = (p, q, r0, r1, sides, o0, o1, m0 = 0, m1 = m0) => { const d = norm([q[0] - p[0], q[1] - p[1], q[2] - p[2]]), a = norm(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), b = cross(d, a), s = [];
      for (let i = 0; i <= sides; i++) { const t = (i / sides) * TAU, n = [0, 1, 2].map((k) => a[k] * Math.cos(t) + b[k] * Math.sin(t)); s.push(vert(p.map((c, k) => c + n[k] * r0), n, i / sides, p[1], m0, o0), vert(q.map((c, k) => c + n[k] * r1), n, i / sides, q[1] + (m0 ? 0 : 0.1), m1, o1)); }
      for (let i = 0; i < sides; i++) { const k = i * 2; idx.push(s[k], s[k + 2], s[k + 1], s[k + 1], s[k + 2], s[k + 3]); } };
    if (kind < 3) { // white pine: whorls of flat drooping plumes with gaps
      const lx = (R() - 0.5) * 0.05, lz = (R() - 0.5) * 0.05, at = (y) => [lx * y * y, y, lz * y * y];
      tube([0, -0.03, 0], at(0.45), 0.0145, 0.010, 5, 0.45, 0.6); tube(at(0.45), at(0.985), 0.010, 0.002, 4, 0.6, 0.9);
      const low = [0.13, 0.2, 0.28][kind], W = [14, 13, 12][kind];
      for (let w = 0; w < W; w++) {
        const t = w / (W - 1), y = lerp(low, 0.95, Math.pow(t, 0.92)) + (R() - 0.5) * 0.02, nb = t > 0.85 ? 4 : 5, a0 = R() * TAU;
        const prof = 0.215 * Math.pow(1 - t, 0.62) * (0.62 + 0.38 * Math.min(1, t * 3.5)) + 0.035;
        for (let b = 0; b < nb; b++) {
          if (R() < 0.09 && t < 0.8) continue;
          const az = a0 + (b / nb) * TAU + (R() - 0.5) * 0.7, L = prof * (0.68 + R() * 0.62), ca = Math.cos(az), sa = Math.sin(az), rise = lerp(-0.12, 0.62, t) + (R() - 0.5) * 0.2, yy = y + (R() - 0.5) * 0.035, wd = L * (0.40 + R() * 0.12) + 0.012, c = at(yy), rows = [];
          for (let s = 0; s < 3; s++) { const f = s / 2, r = L * f, cy = c[1] + L * (rise * f - 0.30 * f * f), ww = wd * [0.5, 1, 0.72][s], fall = ww * 0.62, o = lerp(0.42, 1, f) * lerp(0.75, 1, t);
            const P = (side) => [c[0] + ca * r - sa * ww * side, cy - Math.abs(side) * fall, c[2] + sa * r + ca * ww * side], N = (side) => norm([ca * (0.25 + 0.55 * f) - sa * side * 0.55, 0.85, sa * (0.25 + 0.55 * f) + ca * side * 0.55]);
            rows.push([vert(P(-1), N(-1), 0, f, 1, o * 0.85), vert(P(0), N(0), 0.5, f, 1, o), vert(P(1), N(1), 1, f, 1, o * 0.85)]); }
          for (let s = 0; s < 2; s++) for (let q = 0; q < 2; q++) { const A = rows[s][q], B = rows[s][q + 1], C = rows[s + 1][q], E = rows[s + 1][q + 1]; idx.push(A, B, C, B, E, C); }
        }
      }
      for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI + R(), c = Math.cos(a) * 0.03, s = Math.sin(a) * 0.03, p = at(0.9), n = [s * 12, 0.7, c * 12], q = [vert([p[0] - c, 0.9, p[2] - s], n, 0, 0, 1, 1), vert([p[0] + c, 0.9, p[2] + s], n, 1, 0, 1, 1), vert([p[0] - c, 1.0, p[2] - s], n, 0, 1, 1, 1), vert([p[0] + c, 1.0, p[2] + s], n, 1, 1, 1, 1)]; idx.push(q[0], q[1], q[2], q[1], q[3], q[2]); }
    } else if (kind > 14) spruce(kind - 10, R, tube, vert, idx);
    else if (kind > 12) birch(0, R, tube, vert, idx, kind - 12);
    else if (kind > 10) birch(kind - 11, R, tube, vert, idx);
    else if (kind > 5) spruce(kind - 6, R, tube, vert, idx);
    else { // bare hardwood
      const card = (p, d, len, wd) => { const r = R() * TAU, a = norm(cross(d, [Math.cos(r), 0.3, Math.sin(r)])), n = norm([p[0] * 2 + d[0], 0.5, p[2] * 2 + d[2]]), P = (s, t) => vert([0, 1, 2].map((k) => p[k] + d[k] * len * t + a[k] * wd * s), n, s * 0.5 + 0.5, t, 2, lerp(0.75, 1, t)), q = [P(-1, 0), P(1, 0), P(-1, 1), P(1, 1)]; idx.push(q[0], q[1], q[2], q[1], q[3], q[2]); };
      const fork = [0.34, 0.42, 0.28][kind - 3], lx = (R() - 0.5) * 0.07, lz = (R() - 0.5) * 0.07, top = [lx, fork, lz], apex = [lx * 1.7, 0.74, lz * 1.7];
      tube([0, -0.03, 0], top, 0.0155, 0.0105, 5, 0.5, 0.7); tube(top, apex, 0.0105, 0.0045, 4, 0.7, 0.9);
      card(apex, norm([lx, 1, lz]), 0.26, 0.12); card(apex, norm([lz, 1, -lx]), 0.25, 0.11);
      const nl = [8, 7, 9][kind - 3], a0 = R() * TAU;
      for (let i = 0; i < nl; i++) {
        const f = i / nl, y = lerp(fork * 0.95, 0.66, f), a = a0 + i * 2.4 + (R() - 0.5) * 0.5, up = lerp(0.75, 1.25, f) + R() * 0.35, d = norm([Math.cos(a), up, Math.sin(a)]), L = lerp(0.25, 0.15, f) * (0.8 + R() * 0.45), k = (y - fork) / (0.74 - fork), p = [lerp(top[0], apex[0], Math.max(0, k)), y, lerp(top[2], apex[2], Math.max(0, k))];
        const q = p.map((c, j) => c + d[j] * L), d2 = norm([d[0] * 0.7, d[1] + 0.35, d[2] * 0.7]);
        tube(p, q, 0.0066, 0.0034, 3, 0.75, 0.95); card(q, d2, 0.20 + R() * 0.05, 0.10); card(q, norm([d2[0] + (R() - 0.5) * 0.6, d2[1] * 0.8, d2[2] + (R() - 0.5) * 0.6]), 0.19, 0.095);
        for (let j = 0; j < 2; j++) { const s = 0.38 + 0.32 * j + R() * 0.1, m = p.map((c, h) => c + d[h] * L * s), b = a + (j ? 1 : -1) * (0.7 + R() * 0.5), e = norm([Math.cos(b), 0.55 + R() * 0.5, Math.sin(b)]), l = 0.085 + R() * 0.05, z = m.map((c, h) => c + e[h] * l); tube(m, z, 0.0034, 0.0018, 3, 0.8, 0.95); card(z, e, 0.17 + R() * 0.04, 0.085); if (R() < 0.6) card(m, norm([-e[0], 0.7, -e[2]]), 0.13, 0.06); }
      }
    }
    return { v: new Float32Array(v), idx: new Uint16Array(idx) };
  }
  // red spruce / balsam fir: a narrow spire of overlapping boughs, bent down under snow, round a dark core that hides the gaps
  function spruce(i, R, tube, vert, idx) {
    const [low, wide, boughs, taper, load] = [[0.05, 0.150, 79, 0.86, 0.34], [0.10, 0.132, 78, 0.78, 0.5], [0.17, 0.138, 76, 0.92, 0.2], [0.03, 0.142, 79, 0.80, 0.86], [0.06, 0.122, 78, 0.72, 1],
      [0.015, 0.118, 84, 0.76, 0.10], [0.04, 0.104, 80, 0.70, 0.20], [0.01, 0.132, 84, 0.84, 0.32], [0.02, 0.162, 82, 0.90, 0.06], [0.06, 0.148, 80, 0.84, 0.16], [0.015, 0.176, 84, 0.96, 0.30], [0.0, 0.31, 66, 0.52, 0.20], [0.02, 0.26, 58, 0.45, 0.12]][i];
    const lx = (R() - 0.5) * 0.03, lz = (R() - 0.5) * 0.03, at = (y) => [lx * y * y, y, lz * y * y], reach = (t) => wide * Math.pow(1 - t, taper) * (0.80 + 0.20 * Math.min(1, t * 6)) + 0.010, M = 4 + 0.9 * load;
    tube([0, -0.03, 0], at(low + 0.12), 0.0125, 0.010, 5, 0.4, 0.4);
    const S = 6, a0 = R() * TAU, y0 = low + 0.015, tip = vert(at(0.93), [0, 1, 0], 0.1, 0.92, 4 + (load > 0.8 ? 0.66 : 0), 0.5), rim = [];
    for (let k = 0; k <= S; k++) { const a = a0 + (k / S) * TAU, c = at(y0), r = reach(0) * 0.42; rim.push(vert([c[0] + Math.cos(a) * r, y0, c[2] + Math.sin(a) * r], norm([Math.cos(a), 0.22, Math.sin(a)]), k % 2 ? 0.18 : 0.02, 0.75, 4 + (load > 0.8 ? 0.66 : 0), 0.3)); }
    for (let k = 0; k < S; k++) idx.push(rim[k], tip, rim[k + 1]);
    for (let b = 0; b < boughs; b++) {
      const t = 1 - Math.pow(1 - (b + R() * 0.8) / boughs, 1.28), y = lerp(low, 0.955, t), az = a0 + b * 2.39996 + (R() - 0.5) * 0.6, ca = Math.cos(az), sa = Math.sin(az), c = at(y), L = reach(t) * (0.72 + R() * 0.50);
      const wd = L * (0.50 + R() * 0.16) + 0.006, sag = 0.52 + 0.34 * load + R() * 0.2, tilt = 0.30 + R() * 0.38, rise = lerp(0.10, 0.34, t * t), pt = (f, side, ww) => { const r = L * f; return [c[0] + ca * r - sa * ww * side, c[1] + L * (rise * f - sag * f * f) - Math.abs(side) * ww * tilt, c[2] + sa * r + ca * ww * side]; };
      const nr = (f, side) => norm([ca * (0.3 + 0.55 * f) - sa * side * 0.6, 0.8, sa * (0.3 + 0.55 * f) + ca * side * 0.6]), tone = lerp(0.80, 1, t), rows = [];
      for (let s = 0; s < 2; s++) { const f = s ? 0.55 : 0.06, ww = wd * (s ? 1 : 0.55), o = (s ? 0.82 : 0.42) * tone; rows.push([-1, 0, 1].map((e) => vert(pt(f, e, ww), nr(f, e), e * 0.5 + 0.5, s * 0.5, M, e ? o * 0.86 : o))); }
      const e = vert(pt(1, 0, 0), nr(1, 0), 0.5, 1, M, tone);
      for (let q = 0; q < 2; q++) { const A = rows[0][q], B = rows[0][q + 1], C = rows[1][q], D = rows[1][q + 1]; idx.push(A, B, C, B, D, C, C, D, e); }
    }
    for (let k = 0; k < 2; k++) { const a = a0 + (k * Math.PI) / 2, w = 0.0085, c = Math.cos(a) * w, s = Math.sin(a) * w, p = at(0.96), n = norm([-s * 40, 0.4, c * 40]), q = [[-1, 0.92], [1, 0.92], [-0.12, 1], [0.12, 1]].map(([e, y]) => vert([p[0] + e * c, y, p[2] + e * s], n, 0.5 + e * 0.3, y > 0.99 ? 0.95 : 0.5, 4 + 0.45 * load, 1)); idx.push(q[0], q[1], q[2], q[1], q[3], q[2]); }
  }
  // paper birch: slim white stems, steep thin branches turning red-brown, fine twigs that nod at the ends
  function birch(i, R, tube, vert, idx, asp = 0) { // asp 1, 2: quaking aspen, bare below, a short rounded crown
    const card = (p, d, len, wd) => { const r = R() * TAU, a = norm(cross(d, [Math.cos(r), 0.3, Math.sin(r)])), n = norm([p[0] * 2 + d[0], 0.5, p[2] * 2 + d[2]]), P = (s, t) => vert([0, 1, 2].map((k) => p[k] + d[k] * len * t + a[k] * wd * s), n, s * 0.5 + 0.5, t, 5, lerp(0.75, 1, t)), q = [P(-1, 0), P(1, 0), P(-1, 1), P(1, 1)]; idx.push(q[0], q[1], q[2], q[1], q[3], q[2]); };
    const stems = i ? 3 : 1, a0 = R() * TAU;
    for (let s = 0; s < stems; s++) {
      const sa = a0 + (s / 3) * TAU + (R() - 0.5) * 0.5, lean = i ? 0.10 + R() * 0.07 : 0.025, H = [1, 0.93, 0.82][s], r0 = i ? 0.0098 - s * 0.0008 : 0.0106, b0 = i ? 0.014 : 0, w1 = (R() - 0.5) * 0.03, w2 = (R() - 0.5) * 0.03;
      const at = (f) => { const g = Math.pow(f, 1.25) * lean + b0, k = Math.sin(f * 5) * 0.5; return [Math.cos(sa) * g + w1 * k, f * H * 0.88, Math.sin(sa) * g + w2 * k]; }, rad = (f) => r0 * (1 - 0.80 * f);
      const cut = i ? [0, 0.45, 0.95] : [0, 0.3, 0.62, 0.96];
      for (let k = 1; k < cut.length; k++) { const p = at(cut[k - 1]), q = at(cut[k]); if (k === 1) p[1] = -0.03; tube(p, q, rad(cut[k - 1]), rad(cut[k]), k === 1 ? 5 : k === 2 ? 4 : 3, 0.62 + 0.1 * k, 0.72 + 0.1 * k, 3 + (k === 3 ? 0.12 : 0), 3 + (cut[k] > 0.9 ? 0.5 : k > 1 ? 0.12 : 0)); }
      const top = at(0.95), up = norm([w1, 1, w2]); card(top, up, H - top[1], 0.065 * H); card(at(0.86), norm([w2, 1, -w1]), 0.2 * H, 0.075 * H);
      const nb = i ? 5 : 14, b1 = R() * TAU;
      for (let b = 0; b < nb; b++) {
        const f = lerp(asp ? 0.40 + 0.08 * asp : i ? 0.46 : 0.36, 0.86, (b + R() * 0.5) / nb), p = at(f), a = b1 + b * 2.4 + (R() - 0.5) * 0.5, d = norm([Math.cos(a), lerp(1.15, 1.9, f) + R() * 0.4, Math.sin(a)]), L = lerp(0.24, 0.10, f) * (0.8 + R() * 0.45) * H, q = p.map((c, h) => c + d[h] * L), nod = norm([d[0] * 1.2, d[1] * 0.62, d[2] * 1.2]);
        tube(p, q, rad(f) * 0.42, 0.0016, 3, 0.8, 0.95, 3.35, 3.9); card(q, nod, (0.13 + R() * 0.04) * H, 0.066 * H);
        card(p.map((c, h) => c + d[h] * L * 0.55), norm([d[0] + (R() - 0.5) * 1.1, d[1] * 0.75, d[2] + (R() - 0.5) * 1.1]), 0.145 * H, 0.066 * H); if (b % 2 === 0) card(q, norm([d[0] + (R() - 0.5), d[1] * 0.9, d[2] + (R() - 0.5)]), 0.12 * H, 0.055 * H);
      }
    }
  }
  // left half: pine plume, right half: twig spray. red = coverage, green = shade, blue = snow (all premultiplied by coverage)
  function leafCanvas(kinds = 13) {
    const N = 512, cv = document.createElement('canvas'); cv.width = N * 2; cv.height = kinds > 6 ? N * 2 : N; const c = cv.getContext('2d'), R = rngOf(23); c.fillStyle = '#000'; c.fillRect(0, 0, N * 2, N * 2); c.lineCap = 'round';
    const line = (x0, y0, x1, y1, w, g, b) => { c.strokeStyle = `rgb(255,${g | 0},${b | 0})`; c.lineWidth = w; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
    c.save(); c.beginPath(); c.rect(2, 0, N - 4, N); c.clip();
    line(256, 0, 256, 440, 7, 40, 0);
    const tufts = []; for (let i = 0; i < 15; i++) { const y = 20 + i * 29, len = (i < 3 ? 95 + i * 26 : 178 - Math.max(0, i - 5) * 14) * (0.8 + R() * 0.35); for (const s of [-1, 1]) { const ex = 256 + s * len * 0.87, ey = y + len * 0.5; line(256, y, ex, ey, 4, 35, 0); const n = Math.max(3, Math.round(len / 24)); for (let k = 1; k <= n; k++) tufts.push([lerp(256, ex, k / n), lerp(y, ey, k / n), Math.atan2(0.5, s * 0.87)]); } }
    for (let i = 0; i < 9; i++) tufts.push([256 + (R() - 0.5) * 24, 180 + i * 33, Math.PI / 2]);
    for (const [x, y, a] of tufts) for (let i = 0; i < 20; i++) { const t = a + (R() - 0.5) * 2.3, l = 16 + R() * 34, g = 30 + R() * 200; line(x, y, x + Math.cos(t) * l, y + Math.sin(t) * l, 2.1, g, 0); }
    for (const [x, y, a] of tufts) if (R() < 0.55) for (let i = 0; i < 12; i++) { const t = a + (R() - 0.5) * 1.5, l = 6 + R() * 24, q = 170 + R() * 85; line(x + (R() - 0.5) * 12, y + (R() - 0.5) * 6, x + Math.cos(t) * l, y + Math.sin(t) * l, 1.8 + R() * 3.4, 200, q); }
    c.restore(); c.save(); c.beginPath(); c.rect(N + 2, 0, N - 4, N); c.clip();
    const br = (x, y, a, l, w, d) => { let px = x, py = y; for (let i = 0; i < 4; i++) { a += (R() - 0.5) * 0.28; const nx = px + (Math.cos(a) * l) / 4, ny = py + (Math.sin(a) * l) / 4; line(px, py, nx, ny, Math.max(1.7, w * (1 - i * 0.16)), 60 + R() * 150, 0); px = nx; py = ny; if (d > 0) br(px, py, a + (i % 2 ? 1 : -1) * (0.4 + R() * 0.45), l * (0.62 - i * 0.05), w * 0.56, d - 1); } if (d > 0) br(px, py, a, l * 0.5, w * 0.6, d - 1); };
    br(N + 256, 0, Math.PI / 2, 300, 8, 3); c.restore();
    if (kinds <= 6) return cv;
    // spruce spray, drawn inside the bough outline (full width at half length, pointed tip). blue falls off from the middle of each pillow, so the snow load can move its edge
    c.setTransform(1, 0, 0, -1, 0, 3 * N); const Q = rngOf(61), Y = N, half = (y) => (y < 250 ? 250 : Math.max(4, 250 * (1 - (y - 250) / 262)));
    c.save(); c.beginPath(); c.moveTo(4, Y + 3); c.lineTo(508, Y + 3); c.lineTo(508, Y + 256); c.lineTo(262, Y + 508); c.lineTo(250, Y + 508); c.lineTo(4, Y + 256); c.closePath(); c.clip();
    const ribs = []; for (let i = 0; i < 13; i++) for (const s of [-1, 1]) { const y = 4 + i * 35 + Q() * 22, l = Math.min(half(y + 70) * (0.66 + Q() * 0.40), 232); ribs.push([256, y, 256 + s * l, y + l * (0.38 + Q() * 0.32) + 8]); }
    const fringe = (x, y, a, n, l0, dark) => { for (let i = 0; i < n; i++) { const t = a + (Q() - 0.5) * 2.3, l = l0 * (0.5 + Q() * 0.8); line(x, Y + y, x + Math.cos(t) * l, Y + y + Math.sin(t) * l, 2.3, dark + Q() * 165, 0); } };
    const spots = [];
    for (const [x0, y0, x1, y1] of ribs) { const a = Math.atan2(y1 - y0, x1 - x0), len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(3, (len / 13) | 0); line(x0, Y + y0, x1, Y + y1, 9, 25, 0);
      for (let k = 0; k <= n; k++) { const f = k / n, x = lerp(x0, x1, f), y = lerp(y0, y1, f); fringe(x, y, a, 12, 30 - 6 * f, 20); if (f < 0.93 && Q() < 0.80 - 0.25 * f) spots.push([x + (Q() - 0.5) * 16, y + (Q() - 0.5) * 16, a + (Q() - 0.5) * 0.9, 4 + Q() * 15, (0.55 + Q() * 0.85) * (1.12 - 0.5 * f)]); }
      for (const f of [0.45, 0.72]) if (len > 90) { const x = lerp(x0, x1, f), y = lerp(y0, y1, f), b = a + (x1 > x0 ? 1 : -1) * 0.75, l = 34 + Q() * 26; for (let k = 1; k < 4; k++) fringe(x + (Math.cos(b) * l * k) / 3, y + (Math.sin(b) * l * k) / 3, b, 9, 24, 30); if (Q() < 0.6) spots.push([x + Math.cos(b) * l * 0.6, y + Math.sin(b) * l * 0.6, b, 12, 0.7]); } }
    for (let i = 0; i < 38; i++) { fringe(256, 8 + i * 12.6, Math.PI / 2, 9, 24, 60); if (Q() < 0.62) spots.push([256 + (Q() - 0.5) * 22, 10 + i * 12.2, Math.PI / 2, 10, (0.7 + Q() * 0.6) * (1.2 - i / 60)]); }
    for (const [w, b] of [[31, 50], [25, 95], [19, 140], [13, 190], [7, 245]]) for (const [x, y, a, l, k] of spots) line(x, Y + y, x + Math.cos(a) * l, Y + y + Math.sin(a) * l, w * k, 170, b);
    c.restore();
    c.fillStyle = 'rgb(255,14,0)'; c.fillRect(4, Y + 378, 96, 100); for (let y = 474; y > 384; y -= 7) for (let i = 0; i < 46; i++) { const x = 7 + Q() * 90; line(x, Y + y, x + (Q() - 0.5) * 4, Y + y - 4 - Q() * 5, 1.6, 20 + Q() * 95, 0); } // hanging dark needles for the core
    // birch twigs: finer and longer than the hardwood spray, nodding outwards
    c.save(); c.beginPath(); c.rect(N + 2, Y + 3, N - 4, N - 4); c.clip();
    const wisp = (x, y, a, l, w, d, bend) => { const n = 6; for (let i = 0; i < n; i++) { a += (Q() - 0.5) * 0.16 + bend; const nx = x + (Math.cos(a) * l) / n, ny = y + (Math.sin(a) * l) / n; line(x, Y + y, nx, Y + ny, Math.max(1.35, w * (1 - i * 0.12)), 60 + Q() * 160, 0); x = nx; y = ny; if (d > 0 && i) { const s = i % 2 ? 1 : -1; wisp(x, y, a + s * (0.32 + Q() * 0.3), l * (0.60 - i * 0.045), w * 0.5, d - 1, s * 0.05); } } };
    wisp(N + 256, 0, Math.PI / 2, 470, 6, 2, 0); for (const s of [-1, 1]) wisp(N + 256, 20, Math.PI / 2 + s * 0.38, 400, 4, 2, s * 0.03); c.restore();
    return cv;
  }

  // aspen: smooth cream-green bark, black eyes where branches fell, thin black scars, dark cracked foot
  const ASPEN = `
 #ifdef ALPINE
 if(uv.z>2.95&&uv.z<3.95){float y=uv.y+rnd*3.7,yg=clamp((uv.z-3.)/.9,0.,1.);vec4 a=texture(uNoise,vec2(uv.x*.5+rnd,y*2.9)),b=texture(uNoise,vec2(uv.x*.8-rnd,y*9.));
  vec3 c=mix(vec3(.43,.435,.34),vec3(.66,.65,.56),smoothstep(.3,.7,a.g));float eye=smoothstep(.66,.72,a.r)+.7*smoothstep(.66,.72,b.r);
  c=mix(c,vec3(.035,.032,.03),min(eye,1.)*(1.-yg)*.85);c=mix(c,vec3(.09,.08,.07),(1.-smoothstep(0.,.14,uv.y+(b.g-.5)*.12))*.8);c=mix(c,vec3(.24,.215,.18),smoothstep(.1,.75,yg));
  return vec4(mix(c,vec3(.8,.83,.87),smoothstep(.45,.8,n.y)*.7),1.);}
 #endif`;
  const glsl = {};
  glsl.uv = `uniform sampler2D uLeaf;
float treeCard(float m){return m>.5&&(m<2.95||m>3.95)?1.:0.;} // alpha-tested card
float treeLeafy(float m){return (m>.5&&m<1.5)||(m>3.95&&m<4.95)?1.:0.;} // evergreen foliage
vec2 leafUv(vec4 uv){ivec2 s=textureSize(uLeaf,0);float h=s.x==s.y?.5:1.;return vec2(uv.x*.5+((uv.z>1.5&&uv.z<2.5)||uv.z>4.95?.5:0.),uv.z>3.95?1.-uv.y*.5:uv.y*h);}
float treeCut(vec4 uv){return treeCard(uv.z)<.5?1.:texture(uLeaf,leafUv(uv)).r-(treeLeafy(uv.z)>.5?.45:.22);} // < 0 = hole, for depth passes
`;
  glsl.depth = 'in vec4 vUv;' + glsl.uv + 'void main(){if(treeCut(vUv)<0.)discard;}';
  glsl.conifer = 'float treeConifer(float k){return k<2.5||(k>5.5&&k<10.5)?1.:0.;}\n';
  glsl.alb = glsl.uv + `vec4 treeAlb(vec4 uv,vec3 n,float front,float rnd,vec3 lp){ // rgb, alpha
 if(uv.z<.5){vec4 t=texture(uNoise,vec2(uv.x*.5,uv.y*2.5));vec3 c=mix(vec3(.105,.088,.074),vec3(.225,.203,.18),t.r*.7+t.g*.3);
  c=mix(c,vec3(.8,.83,.87),smoothstep(.45,.8,n.y)*.8);return vec4(c,1.);}` + ASPEN + `
 if(uv.z>2.95&&uv.z<3.95){float w=abs(uv.x-.5),y=uv.y+rnd*3.7,yg=clamp((uv.z-3.)/.9,0.,1.); // paper birch: peeling white bark, short dark bars, black scars, rough foot
  vec4 a=texture(uNoise,vec2(w*.5+rnd,y*3.7)),b=texture(uNoise,vec2(w*.45-rnd,y*13.));
  vec3 c=mix(vec3(.50,.465,.42),vec3(.70,.685,.65),smoothstep(.3,.65,a.g));c=mix(c,vec3(.56,.42,.33),smoothstep(.58,.74,a.b)*.4);
  float bar=smoothstep(.61,.67,b.r)*.8,scar=smoothstep(.70,.75,a.r);c=mix(c,vec3(.045,.038,.035),max(bar,scar)*(1.-yg));
  c=mix(c,vec3(.085,.07,.062),(1.-smoothstep(-.01,.075,uv.y+(b.g-.5)*.12))*.7);
  c=mix(c,vec3(.17,.095,.075),smoothstep(.1,.75,yg));return vec4(mix(c,vec3(.8,.83,.87),smoothstep(.45,.8,n.y)*.7),1.);}
 vec4 t=texture(uLeaf,leafUv(uv));float a=t.r;vec3 q=t.rgb/max(t.r,.02);
 float lod=max(0.,log2(max(length(dFdx(uv.xy)),length(dFdy(uv.xy)))*512.));
 #ifdef ALPINE
 if(uv.z>4.95){a*=1.15+lod*.10;return vec4(mix(vec3(.15,.13,.11),vec3(.33,.295,.25),q.g),a);}
 #endif
 if(uv.z>4.95){a*=1.15+lod*.10;return vec4(mix(vec3(.105,.062,.052),vec3(.245,.165,.14),q.g),a);}
 if(uv.z>3.95){float load=clamp((uv.z-4.)/.9,0.,1.);a=clamp((a*(1.+lod*.14)-.45)*2.2+.5,0.,1.);
  vec3 c=mix(vec3(.010,.021,.016),vec3(.050,.086,.052),q.g)*mix(vec3(1.),vec3(1.10,1.04,.90),rnd*.6);
  float lk=min(lod*.35,1.),e=mix(.62,.06,load),w=mix(.10,.34,lk);
  float sn=smoothstep(e-w,e+w,q.b)*mix(.86,.93,load)*front*smoothstep(.05,.5,n.y);
  #ifdef ALPINE
  sn*=.62;c*=mix(vec3(.62,.70,.66),vec3(1.08,1.02,.80),fract(rnd*5.3)); // blue-black to olive
  #endif
  sn=max(sn,smoothstep(.62,1.,load)*(.40+.40*q.g)*mix(.55,1.,front)); // rime on every needle
  return vec4(mix(c*(front>.5?1.:.75),vec3(.82,.86,.91),sn),a);}
 if(uv.z>1.5){a*=1.15+lod*.10;return vec4(mix(vec3(.105,.09,.08),vec3(.225,.20,.18),q.g),a);}
 a=clamp((a*(1.+lod*.14)-.45)*2.2+.5,0.,1.);
 vec3 c=mix(vec3(.012,.026,.017),vec3(.070,.112,.052),q.g)*mix(vec3(1.),vec3(1.12,1.06,.86),rnd*.6);
 float lk=min(lod*.7,1.);float sn=smoothstep(.25-.25*lk,.9+.1*lk,q.b)*.78*front*smoothstep(.25,.75,n.y);
 c=mix(c*(front>.5?1.:.8),vec3(.82,.86,.91),sn);return vec4(c,a);}
`;

  // kindOf picks a mesh from the tree type stored in engine.trees (0 bare hardwood, 1 white pine, 2 spruce/fir, 3 paper birch) and a random number 0..1
  const pick = (r, n) => Math.min(n - 1, (r * n) | 0);
  const kindOf = (type, r, plaster = 0) => {
    if (type === 2) return r < plaster ? 9 + pick(r / plaster, 2) : 6 + pick((r - plaster) / (1 - plaster), 3);
    if (type > 3) { const q = Math.pow(r, 1 - 0.6 * plaster); return type === 4 ? 13 + pick(r, 2) : type === 7 ? 21 + pick(r, 2) : (type === 5 ? 15 : 18) + pick(q, 3); } // the last of three carries the most snow
    return type === 3 ? 11 + pick(r, 2) : (type === 1 ? 0 : 3) + pick(r, 3);
  };
  NV.trees = { count: 23, mesh: treeMesh, leafCanvas, kindOf, conifer: (kind) => kind < 3 || (kind > 5 && kind < 11) || kind > 14, glsl };
})();
