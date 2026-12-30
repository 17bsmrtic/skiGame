// The Aerial Tram: a jig-back. Two cabins on two tracks, joined by the haul rope, always opposite each other. Where they are is a pure function of the clock t, as in lifts.js.
//
// NV.TRAM                              sizes in metres, known at load time
// NV.tramPlan(world, engine) -> plan | null    docks, towers, ropes; cached, worked out again when the ground at the stations has changed
//   line d = horizontal metres from the base end (0 = middle of the cabin docked at the base, plan.dTop = at the top); f = unit heading base -> top, r = right of it (west)
//   plan.docks.base|top {which, y (floor), cx, cz (middle between the two docked cabins), out (unit [x,z] down the line, away from the hall),
//      rects [{a0,a1,v0,v1, mouth?: ['a'|'v', 1|-1] the side you leave by}]  the floor people walk on, in the dock's own frame: a = metres along `out` from cx,cz, v = metres along r
//      board {x,y,z,yaw} waiting spot, ways [{enter {x,y,z,yaw} outside on the snow, path [[x,z]...] from the waiting spot to it}], enter, exit = the first of these, gate [cabin 0, cabin 1] spots at the cabin doors,
//      at(a, v) -> [x, z], toA(x, z) -> [a, v], floorAt(x, z) -> height or null}
//   plan.towers [{x, z, d, g (ground), top (rope height)}]   plan.rope(d) height of the track ropes under the carriage   plan.half(d) half the distance between the tracks
// NV.createTram(world, engine, models) -> { plan, docks, motion {ride, dock, period, S, vMax}, pose(cabin, t, out), floor(cabin, t, out), place(cabin, a, b, t, out), next(dock, t), schedule (= next), mover, name }   cabin 0 red (r side), 1 blue
//   pose -> {x,y,z (hanging point on the track ropes), yaw, pitch, roll, swing, v (m/s), state 'docked'|'moving', at 0..1 (base..top), dir 1 up | -1 down, dock 'base'|'top'|'', doors 0..1, left (seconds to the next change of state), tower (passed last, -1 none)}
//   floor -> {x,y,z (middle of the cabin floor), F,R,U (unit axes: toward the top, right of it, up), yaw, halfL, halfW (room for the middle of a person), side (door side along R: 1|-1), doors}
//   next(dock, t) -> {cabin, wait (seconds until you can walk in, 0 = now), t, leaves (seconds until it departs)}
(() => {
  const NV = (window.NV = window.NV || {});
  const { sin, cos, abs, hypot, min, max, sqrt, atan2, floor, exp, round, PI } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k, smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  // gauge: between the middles of the two tracks; hang: track rope to cabin floor; dockUp: floor above the ground at the end of the line; door: width, on the outer side of each cabin; ropes: between the two ropes of a track
  // top.out: middle of a docked cabin in front of the back edge of the top dock
  const Q = (NV.TRAM = { cabinL: 7, cabinW: 4.3, cabinH: 3.2, gauge: 8.9, hang: 8.6, dockUp: { base: 0.15, top: 0.8 }, door: 2.4, ropes: 0.9, top: { out: 4.6 } });
  Q.dockY = (world, engine, which) => { const p = NV.tramPlan(world, engine); return p ? p.docks[which].y : 0; };
  const HEIGHTS = [43, 27, 38, 32], SAG = [9, 3, 1, 28, 0.7]; // tower heights within the published 21..43 m; sag of the five spans under the cabin's weight
  const DOCK = 60, FIRST = 75; // seconds at the dock; the first arrival after the clock starts

  // ---------- a small mesh builder, shared with tunnel.js
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)), C = (h) => [lin((h >> 16) / 255), lin(((h >> 8) & 255) / 255), lin((h & 255) / 255)];
  function frameOf(a, b) { let d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l = hypot(...d) || 1; d = d.map((v) => v / l); const u0 = abs(d[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]; let r = [d[1] * u0[2] - d[2] * u0[1], d[2] * u0[0] - d[0] * u0[2], d[0] * u0[1] - d[1] * u0[0]]; const q = hypot(...r); r = r.map((v) => v / q); return { d, l, r, u: [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]] }; }
  function Mesh() {
    const pos = [], nrm = [], col = [], emi = [], idx = [];
    const M = {
      face(p, c, out, e = 0) { // flat convex polygon seen from the side `out` points to
        let n = [0, 0, 0]; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
        const l = hypot(...n); if (l < 1e-9) return; const s = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? -1 : 1; n = n.map((v) => (v * s) / l);
        const b = pos.length / 3; for (const q of p) { pos.push(...q); nrm.push(...n); col.push(...c); emi.push(e); } for (let i = 1; i < p.length - 1; i++) idx.push(b, b + (s < 0 ? i + 1 : i), b + (s < 0 ? i : i + 1)); },
      two(p, c, out, e = 0) { M.face(p, c, out, e); M.face(p, c, out.map((v) => -v), e); }, // seen from both sides
      obox(c, X, Y, Z, k, e = 0) { const P = (i, j, l) => [0, 1, 2].map((q) => c[q] + X[q] * i + Y[q] * j + Z[q] * l), neg = (v) => v.map((q) => -q);
        for (const [A, f] of [[X, (s) => [P(s, -1, -1), P(s, 1, -1), P(s, 1, 1), P(s, -1, 1)]], [Y, (s) => [P(-1, s, -1), P(1, s, -1), P(1, s, 1), P(-1, s, 1)]], [Z, (s) => [P(-1, -1, s), P(1, -1, s), P(1, 1, s), P(-1, 1, s)]]]) for (const s of [1, -1]) M.face(f(s), k, s > 0 ? A : neg(A), e); },
      box(x0, x1, y0, y1, z0, z1, k, e = 0) { M.obox([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [(x1 - x0) / 2, 0, 0], [0, (y1 - y0) / 2, 0], [0, 0, (z1 - z0) / 2], k, e); },
      bar(a, b, w, k, h = w, e = 0) { const { d, l, r, u } = frameOf(a, b); M.obox(a.map((v, i) => (v + b[i]) / 2), d.map((v) => (v * l) / 2), u.map((v) => (v * h) / 2), r.map((v) => (v * w) / 2), k, e); },
      vert(p, n, c, e = 0) { pos.push(...p); nrm.push(...n); col.push(...c); emi.push(e); return pos.length / 3 - 1; }, tri(a, b, c) { idx.push(a, b, c); },
      tube(pts, r, n, k, e = 0) { // smooth round bar along a path
        const base = pos.length / 3; pts.forEach((p, i) => { const { r: s, u } = frameOf(pts[max(0, i - 1)], pts[min(pts.length - 1, i + 1)]); for (let j = 0; j < n; j++) { const w = (j / n) * 2 * PI, nn = [0, 1, 2].map((o) => s[o] * cos(w) + u[o] * sin(w)); pos.push(...p.map((v, o) => v + nn[o] * r)); nrm.push(...nn); col.push(...k); emi.push(e); } });
        for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < n; j++) { const a = base + i * n + j, b = base + i * n + ((j + 1) % n), c = a + n, d = b + n; idx.push(a, c, b, b, c, d); } },
      done(extra) { return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), col: new Float32Array(col), emi: new Float32Array(emi), idx: new Uint32Array(idx), ...extra }; },
    };
    return M;
  }
  function addTo(M, g) { M.room(g.pos.length / 3, g.idx.length); const b = M.nv; for (let i = 0; i < g.pos.length; i += 3) M.vert([g.pos[i], g.pos[i + 1], g.pos[i + 2]], [g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]], [g.col[i], g.col[i + 1], g.col[i + 2]], g.emi[i / 3]); for (const k of g.idx) M.idx[M.ni++] = b + k; } // into the Builder of models.js
  NV.smallMesh = { Mesh, C, addTo };

  // ---------- geometry of the line
  const plans = new WeakMap(), E = Q.gauge / 2 + Q.cabinW / 2 + 0.1; // E: where the platform beside a docked cabin starts
  NV.tramPlan = function (world, engine) {
    const l = world.lifts.find((q) => q.type === 'tram'); if (!l) return null;
    const old = plans.get(engine); if (old && old.fixed) return old.p; const key = l.pts.map((q) => engine.heightAt(...q).toFixed(3)).join(); if (old && old.key === key) return old.p;
    const p = makePlan(l, engine); plans.set(engine, { p, key, fixed: false }); return p; };
  function makePlan(l, engine) {
    const G = engine.heightAt; let P = l.pts; if (G(...P[0]) > G(...P[P.length - 1])) P = P.slice().reverse();
    const A = P[0], B = P[P.length - 1], D = hypot(B[0] - A[0], B[1] - A[1]), f = [(B[0] - A[0]) / D, (B[1] - A[1]) / D], r = [-f[1], f[0]], dTop = D - 1.8 - Q.top.out;
    const xz = (d, v = 0) => [A[0] + f[0] * d + r[0] * v, A[1] + f[1] * d + r[1] * v];
    const rects = { base: [{ a0: -11, a1: -4, v0: -14, v1: 14 }, { a0: -11, a1: 3.4, v0: -8.4, v1: -E }, { a0: -11, a1: 3.4, v0: E, v1: 8.4 }, { a0: -10, a1: -7, v0: -19, v1: -13, mouth: ['v', -1] }, { a0: -10, a1: -7, v0: 13, v1: 18.5, mouth: ['v', 1] }],
      top: [{ a0: -6, a1: -4, v0: -7.9, v1: 9.4 }, { a0: -6, a1: 8.3, v0: -7.9, v1: -E }, { a0: -6, a1: 8.3, v0: E, v1: 7.9 }, { a0: -23, a1: -4, v0: 5.7, v1: 9.4 }, { a0: -28, a1: -19, v0: 5.7, v1: 12.6, mouth: ['a', -1] }] };
    const docks = {}, env = { ground: G };
    for (const which of ['base', 'top']) {
      const up = which === 'top', c = xz(up ? dTop : 0), out = up ? [-f[0], -f[1]] : f, R = rects[which], at = (a, v) => [c[0] + out[0] * a + r[0] * v, c[1] + out[1] * a + r[1] * v];
      let y = G(...(up ? B : A)) + Q.dockUp[which]; for (const q of R) if (!q.mouth) for (let a = q.a0; a <= q.a1; a += 0.7) for (let v = q.v0; v <= q.v1; v += 0.6) y = max(y, G(...at(a, v)) + 0.12); // no snow through the floor
      const K = { which, y, cx: c[0], cz: c[1], out, rects: R, at };
      K.toA = (x, z) => [(x - c[0]) * out[0] + (z - c[1]) * out[1], (x - c[0]) * r[0] + (z - c[1]) * r[1]];
      K.inside = (a, v, m = 0) => { for (const q of R) { const w = q.mouth, o = (ax, s) => (w && w[0] === ax && w[1] === s ? -m : m); if (a >= q.a0 + o('a', -1) && a <= q.a1 - o('a', 1) && v >= q.v0 + o('v', -1) && v <= q.v1 - o('v', 1)) return q; } return null; };
      const slope = (q, a, v) => { const [ax, s] = q.mouth, u = ax === 'a' ? a : v, end = q[ax + (s > 0 ? 1 : 0)]; return mix(env.ground(...at(a, v), y) + 0.03, y, clamp((abs(u - end) - 0.2) / 4, 0, 1)); }; // the last four metres run down to the snow
      K.heightAt = (a, v) => { let h = null; for (const e of [0, 0.5]) { for (const q of R) if (a >= q.a0 - e && a <= q.a1 + e && v >= q.v0 - e && v <= q.v1 + e) { const g = q.mouth ? slope(q, a, v) : y; h = h === null ? g : max(h, g); } if (h !== null) return h; } return null; };
      K.floorAt = (x, z) => K.heightAt(...K.toA(x, z));
      const spot = (a, v, a2, v2) => { const p = at(a, v), q = at(a2, v2), h = K.heightAt(a, v); return { x: p[0], z: p[1], y: h === null ? G(...p) : h, yaw: atan2(q[0] - p[0], -(q[1] - p[1])), a, v }; };
      K.gate = [1, -1].map((s) => spot(0, s * (E + 0.62), 0, s * 2)); // 0: the red cabin's, on the r side
      K.board = up ? spot(-5, 7.4, 0, 2) : spot(-6.6, -4, 0, 0);
      const ways = up ? [[[-5, 7.4], [-21, 7.6], [-24, 9.6], [-28, 10.4], [-31.5, 10.8]]] : [[[-6.6, -4], [-8.5, -12], [-8.5, -19], [-8.5, -21.5]], [[-6.6, -4], [-8.5, 0], [-8.5, 13], [-8.5, 18.5], [-8.5, 21]]];
      K.ways = ways.map((w) => { const e = w[w.length - 1], b = w[w.length - 2]; return { enter: spot(...e, ...b), local: w, path: w.map((q) => at(...q)) }; }); K.enter = K.ways[0].enter; K.exit = K.ways[0].path; docks[which] = K;
    }
    // towers and ropes: parabolas between the saddles, rounded over them
    const T = P.slice(1, -1).map((p) => { const d = (p[0] - A[0]) * f[0] + (p[1] - A[1]) * f[1]; return { x: xz(d)[0], z: xz(d)[1], d, g: G(...xz(d)) }; }).filter((q) => q.d > 40 && q.d < D - 40).sort((a, b) => a.d - b.d);
    T.forEach((q, i) => { q.h = HEIGHTS[i] || 32; q.top = q.g + q.h; });
    const sA = 5, sB = dTop - 5, N = [[-12, docks.base.y + Q.hang], [sA, docks.base.y + Q.hang], ...T.map((q) => [q.d, q.top]), [sB, docks.top.y + Q.hang], [dTop + 12, docks.top.y + Q.hang]];
    const H = 0.5, D0 = -12, n = floor((dTop + 24) / H) + 1, Y = new Float64Array(n);
    for (let i = 0, k = 0; i < n; i++) { const d = D0 + i * H; while (k < N.length - 2 && d > N[k + 1][0]) k++; const a = N[k], b = N[k + 1], u = (d - a[0]) / (b[0] - a[0]), sag = k > 0 && k < N.length - 2 ? SAG[k - 1] || 1 : 0; Y[i] = mix(a[1], b[1], u) - 4 * sag * u * (1 - u); }
    for (let rep = 0; rep < 2; rep++) { const o = new Float64Array(n); for (let i = 0; i < n; i++) { const d = D0 + i * H, m = round((d < 60 || d > dTop - 60 ? 2 : 4.5) / H); let s = 0; for (let j = -m; j <= m; j++) s += Y[clamp(i + j, 0, n - 1)]; o[i] = s / (2 * m + 1); } Y.set(o); }
    const look = (F, d) => { const u = clamp((d - D0) / H, 0, n - 1.001), i = floor(u); return F[i] + (F[i + 1] - F[i]) * (u - i); };
    const S = new Float64Array(n); for (let i = 1; i < n; i++) S[i] = S[i - 1] + hypot(H, Y[i] - Y[i - 1]);
    const s0 = look(S, 0), dOf = (s) => { s += s0; let a = 0, b = n - 1; while (b - a > 1) { const k = (a + b) >> 1; if (S[k] <= s) a = k; else b = k; } return D0 + (a + (s - S[a]) / (S[b] - S[a])) * H; };
    return { D, dTop, f, r, xz, docks, env, towers: T, saddles: [sA, ...T.map((q) => q.d), sB], rope: (d) => look(Y, d), half: () => Q.gauge / 2, sOf: (d) => look(S, d) - s0, dOf, S: look(S, dTop) - s0, yaw: atan2(f[0], -f[1]), name: l.name };
  }

  // ---------- the timetable
  const made = new WeakMap();
  NV.createTram = function (world, engine) {
    if (made.has(engine)) return made.get(engine);
    const plan = NV.tramPlan(world, engine); if (!plan) return null; plans.get(engine).fixed = true;
    const site = ((world.site || {}).lifts || {})[plan.name] || {}, vMax = site.speed || 10, RIDE = site.ride || 420, S = plan.S, n = Math.ceil(S / 0.25) + 1, h = S / (n - 1);
    const st = plan.towers.map((q) => plan.sOf(q.d)), stops = [...st, ...st.map((s) => S - s)]; // when one cabin slows for a tower the other one slows too
    const Vs = new Float64Array(n), Ts = new Float64Array(n);
    const run = (vt) => { for (let i = 0; i < n; i++) { const s = i * h, e = min(s, S - s); let v = min(vMax, sqrt(0.05 + 2 * 0.2 * e)); if (e < 18) v = min(v, 1.1 + smooth(5, 18, e) * 1.9); for (const q of stops) v = min(v, sqrt(vt * vt + 2 * 0.3 * max(0, abs(s - q) - 7))); Vs[i] = v; Ts[i] = i ? Ts[i - 1] + (2 * h) / (v + Vs[i - 1]) : 0; } return Ts[n - 1]; };
    let lo = 2.5, hi = 8; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (run(m) > RIDE) lo = m; else hi = m; }
    const vTower = hi, ride = run(vTower), period = 2 * (ride + DOCK);
    const tab = (F, s) => { const u = clamp(s / h, 0, n - 1.000001), i = floor(u); return F[i] + (F[i + 1] - F[i]) * (u - i); };
    const sAt = (t) => { if (t <= 0) return 0; if (t >= ride) return S; let a = 0, b = n - 1; while (b - a > 1) { const k = (a + b) >> 1; if (Ts[k] <= t) a = k; else b = k; } const u = t - Ts[a]; return a * h + Vs[a] * u + ((Vs[b] - Vs[a]) * u * u) / (2 * (Ts[b] - Ts[a])); };
    // the cabin as a pendulum under its carriage, worked out once for a trip up and a trip down
    const HZ = 20, m = Math.ceil(ride * HZ) + 1, L = 6.6, swing = [1, -1].map((dir) => {
      const vx = new Float64Array(m), o = new Float32Array(m); for (let i = 0; i < m; i++) { const s = sAt(i / HZ), d = plan.dOf(dir > 0 ? s : S - s), g = (plan.rope(d + 1) - plan.rope(d - 1)) / 2; vx[i] = (dir * tab(Vs, s)) / sqrt(1 + g * g); }
      let th = 0, w = 0; for (let i = 0; i < m; i++) { const p = max(0, i - 8), q = min(m - 1, i + 8), a = ((vx[q] - vx[p]) / (q - p)) * HZ; for (let k = 0; k < 5; k++) { w += ((-9.81 * th - a) / L - 0.13 * w) / (HZ * 5); th += w / (HZ * 5); } o[i] = th * smooth(0, 6, i / HZ) * smooth(ride, ride - 12, i / HZ); } return o; });
    const mod = (x, k) => ((x %= k) < 0 ? x + k : x), hit = st.map((s) => ({ up: tab(Ts, s), down: tab(Ts, S - s) }));
    function pose(cabin, t, o = {}) {
      const u = mod(t - FIRST + (cabin ? period / 2 : 0), period), up = u < period / 2, q = up ? u : u - period / 2, tt = q - DOCK; let s; o.dir = up ? 1 : -1; o.tower = -1; o.since = 1e9; // each half of the lap: a stop, then a trip
      if (tt < 0) { s = up ? 0 : S; o.state = 'docked'; o.dock = up ? 'base' : 'top'; o.v = o.pitch = o.roll = 0; o.left = -tt; o.doors = smooth(1.5, 4, q) * smooth(3, 5.5, -tt); }
      else { const e = sAt(tt); s = up ? e : S - e; o.state = 'moving'; o.dock = ''; o.v = tab(Vs, e); o.left = ride - tt; o.doors = 0; const A = swing[up ? 0 : 1], i = min(m - 1.001, tt * HZ), j = floor(i); o.pitch = A[j] + (A[j + 1] - A[j]) * (i - j);
        const calm = smooth(0, 25, tt) * smooth(ride, ride - 20, tt); let wag = 0; for (let k = 0; k < hit.length; k++) { const a = tt - (up ? hit[k].up : hit[k].down); if (a > 0 && a < o.since) { o.since = a; o.tower = k; } if (a > 0 && a < 40) wag += (k & 1 ? -1 : 1) * 0.016 * exp(-a * 0.11) * sin(a * 1.28); }
        o.roll = calm * (wag + 0.0055 * sin(t * 1.17 + cabin * 2) + 0.004 * sin(t * 0.31 + cabin) + 0.003 * sin(t * 1.31 + 1)); }
      const d = plan.dOf(s), p = plan.xz(d, plan.half(d) * (cabin ? -1 : 1)); o.x = p[0]; o.z = p[1]; o.y = plan.rope(d); o.d = d; o.s = s; o.at = s / S; o.yaw = plan.yaw; o.swing = hypot(o.pitch, o.roll); o.cabin = cabin; o.t = q;
      return o;
    }
    const f = plan.f, r = plan.r, W = {}, FL = {}, N = {};
    function axes(p, o) { // pitch: the floor swings toward the top of the hill; roll: toward r
      const a = sin(p.pitch), b = cos(p.pitch), c = sin(p.roll), d = cos(p.roll), F = o.F || (o.F = [0, 0, 0]), R = o.R || (o.R = [0, 0, 0]), U = o.U || (o.U = [0, 0, 0]);
      F[0] = f[0] * b; F[1] = a; F[2] = f[1] * b; R[0] = r[0] * d - f[0] * a * c; R[1] = b * c; R[2] = r[1] * d - f[1] * a * c; U[0] = -f[0] * a * d - r[0] * c; U[1] = b * d; U[2] = -f[1] * a * d - r[1] * c; return o; }
    function floorOf(cabin, t, o = {}) { const p = pose(cabin, t, W); axes(p, o); o.x = p.x - o.U[0] * Q.hang; o.y = p.y - o.U[1] * Q.hang; o.z = p.z - o.U[2] * Q.hang; o.yaw = p.yaw; o.pitch = p.pitch; o.roll = p.roll; o.halfL = Q.cabinL / 2 - 0.75; o.halfW = Q.cabinW / 2 - 0.45; o.side = cabin ? -1 : 1; o.doors = p.doors; o.state = p.state; return o; }
    const place = (cabin, a, b, t, o = {}) => { const q = floorOf(cabin, t, FL); o.x = q.x + q.F[0] * a + q.R[0] * b; o.y = q.y + q.F[1] * a + q.R[1] * b; o.z = q.z + q.F[2] * a + q.R[2] * b; return o; };
    function next(dock, t) { // the cabin you can walk into next
      let best = null; for (let c = 0; c < 2; c++) { const p = pose(c, t, N), trip = ride + DOCK; let come; // seconds until this cabin stops at the dock
        if (p.state === 'docked') come = p.dock === dock ? (p.left > 7 ? -p.t : p.left + trip + ride) : p.left + ride; else come = (p.dir > 0) === (dock === 'top') ? p.left : p.left + trip;
        const wait = max(0, come + 4); if (!best || wait < best.wait) best = { cabin: c, wait, t: t + wait, leaves: come + DOCK }; }
      return best; }
    const tram = { name: plan.name, plan, docks: plan.docks, motion: { ride, dock: DOCK, period, S, vMax, vTower, sAt, speedAt: (s) => tab(Vs, s), towers: st }, pose, floor: floorOf, axes, place, next, schedule: next, mover: null };
    tram.mover = makeMover(tram, site); made.set(engine, tram); return tram;
  };

  // ---------- what moves: cabins with their hangers, carriages, doors, platform gates
  function makeMover(tram, site) {
    const { plan } = tram, meshes = cabinMeshes((site.cabins || ['#c0262d', '#1f4f9c']).map((c) => C(parseInt(c.slice(1), 16)))), out = [], p = {}, o = {}, X = [0, 0, 0], Z = [0, 0, 0], ZZ = [0, 0, 0], up = [0, 1, 0], { f, r } = plan;
    const slot = (mesh) => { const q = { mesh, m: new Float32Array(16) }; q.m[15] = 1; return q; };
    const put = (q, x, y, z, A, B, D) => { const m = q.m; for (let i = 0; i < 3; i++) { m[i] = A[i]; m[4 + i] = B[i]; m[8 + i] = D[i]; } m[12] = x; m[13] = y; m[14] = z; return q; };
    const cab = [0, 1].map((c) => ({ fix: [slot('shell' + c), slot('inner'), slot('arm')], glass: slot('glass'), car: slot('carriage'), leaf: ['A', 'B'].map((e) => slot('leaf' + e + c)), pane: ['A', 'B'].map((e) => slot('pane' + e)) })), gates = [], late = [];
    for (const w of ['base', 'top']) for (const s of [1, -1]) for (const e of [1, -1]) gates.push({ D: plan.docks[w], s, e, q: slot('gate') });
    return { name: plan.name, meshes, update(t) {
      out.length = late.length = 0;
      for (let c = 0; c < 2; c++) { tram.pose(c, t, p); tram.axes(p, o); const k = cab[c], s = c ? -1 : 1; for (let i = 0; i < 3; i++) { X[i] = o.R[i] * s; Z[i] = -o.F[i] * s; } // the blue cabin is the same one turned round, so that its door is on its own outer side
        for (const q of k.fix) out.push(put(q, p.x, p.y, p.z, X, o.U, Z)); late.push(put(k.glass, p.x, p.y, p.z, X, o.U, Z));
        const g = (plan.rope(p.d + 1.2) - plan.rope(p.d - 1.2)) / 2.4, l = 1 / hypot(1, g); ZZ[0] = -f[0] * l * s; ZZ[1] = -g * l * s; ZZ[2] = -f[1] * l * s; out.push(put(k.car, p.x, p.y, p.z, [r[0] * s, 0, r[1] * s], [-f[0] * g * l, l, -f[1] * g * l], ZZ));
        for (let j = 0; j < 2; j++) { const e = (j ? 1 : -1) * p.doors * (Q.door / 2 - 0.06), x = p.x + Z[0] * e, y = p.y + Z[1] * e, z = p.z + Z[2] * e; out.push(put(k.leaf[j], x, y, z, X, o.U, Z)); late.push(put(k.pane[j], x, y, z, X, o.U, Z)); }
        for (const h of gates) if ((h.s > 0) === (c === 0)) { const a = h.e * (0.62 + (p.dock === h.D.which ? p.doors : 0) * 1.2), q = h.D.at(a, h.s * (E + 0.14)); out.push(put(h.q, q[0], h.D.y, q[1], [f[0], 0, f[1]], up, [-f[1], 0, f[0]])); } }
      for (const q of late) out.push(q); return out; } };
  }
  // cabin frame: x to the door side, y up from the hanging point, z along the line; floor at -hang. Shape and colours after photographs: dark glass all round in a thin coloured frame, ends leaning in toward the roof, one bent arm on the outer side
  function cabinMeshes(paint) {
    const L = Q.cabinL / 2, W = Q.cabinW / 2, c0 = 0.3, F = -Q.hang, white = C(0xe9ecec), dark = C(0x1f2326), galv = C(0xb4babd), rub = C(0x2e3336), steel = C(0xb9c0c4), lamp = C(0xfff1d8), glassC = C(0xf4f8f9), H = Q.cabinH, dh = Q.door / 2, meshes = {}, LEAN = 0.36, G0 = 0.34, G1 = 2.86;
    const ring = (g) => [[W + g, L - c0], [W - c0 + g * 0.4, L + g], [-W + c0 - g * 0.4, L + g], [-W - g, L - c0], [-W - g, -L + c0], [-W + c0 - g * 0.4, -L - g], [W - c0 + g * 0.4, -L - g], [W + g, -L + c0]]; // plan with cut corners
    const lean = (z, h) => { const a = abs(z); return a < 1.3 ? z : Math.sign(z) * (1.3 + (a - 1.3) * (1 - (LEAN * clamp(h, 0, H)) / H / (L - 1.3))); };
    const at = (q, h) => [q[0], F + h, lean(q[1], h)], O = ring(0), I = ring(-0.07);
    const outOf = (a, b) => { const n = [b[1] - a[1], 0, a[0] - b[0]], s = n[0] * (a[0] + b[0]) + n[2] * (a[1] + b[1]) < 0 ? -1 : 1; return [n[0] * s, 0, n[2] * s]; };
    const wall = (M, P, h0, h1, col, sgn, gap, e = 0) => P.forEach((a, i) => { const b = P[(i + 1) % 8], n = outOf(a, b).map((v) => v * sgn), s = Math.sign(b[1]); let cut = [[a, b]]; if (i === 7 && gap) cut = [[a, [a[0], -dh]], [[a[0], dh], b]]; else if (i === 7 || i === 3) cut = [[a, [a[0], -s * 1.3]], [[a[0], -s * 1.3], [a[0], s * 1.3]], [[a[0], s * 1.3], b]]; for (const [p, q] of cut) M.face([at(p, h0), at(q, h0), at(q, h1), at(p, h1)], col, n, e); });
    [0, 1].forEach((k) => { const M = Mesh(), c = paint[k], ins = ring(-0.32), r1 = ring(-0.12);
      wall(M, O, 0.0, G0, c, 1, true); wall(M, O, G1, 3.0, c, 1, false); wall(M, O, -0.1, 0.0, dark, 1, false);
      for (const s of [-1, 1]) M.face([at([-W + c0, s * (L + 0.012)], G0), at([W - c0, s * (L + 0.012)], G0), at([W - c0, s * (L + 0.012)], 0.8), at([-W + c0, s * (L + 0.012)], 0.8)], c, [0, 0, s]); // taller panel on the two ends
      for (const [x, z] of O) M.bar(at([x, z], G0), at([x, z], G1), 0.09, c);
      O.forEach((a, i) => { const j = (i + 1) % 8, n = outOf(a, O[j]); M.face([at(a, 3.0), at(O[j], 3.0), at(r1[j], 3.14), at(r1[i], 3.14)], c, [n[0], 3, n[2]]); M.face([at(r1[i], 3.14), at(r1[j], 3.14), at(ins[j], H), at(ins[i], H)], dark, [0, 1, 0]); }); M.face(ins.map((q) => at(q, H)), dark, [0, 1, 0]);
      const bel = O.map((q) => [q[0] * 0.93, F - 0.36, q[1] * 0.9]); O.forEach((a, i) => { const j = (i + 1) % 8, n = outOf(a, O[j]); M.face([at(a, -0.1), at(O[j], -0.1), bel[j], bel[i]], galv, [n[0], -1, n[2]]); });
      const bx = W * 0.93, g = 0.45, under = (x0, x1, z0, z1) => M.face([[x0, F - 0.36, z0], [x1, F - 0.36, z0], [x1, F - 0.36, z1], [x0, F - 0.36, z1]], galv, [0, -1, 0]); under(-bx, -g, -2.88, 2.88); under(g, bx, -2.88, 2.88); let z0 = -2.88; for (const z of [-2.1, 0, 2.1]) { under(-g, g, z0, z - g); z0 = z + g; } under(-g, g, z0, 2.88); for (const s of [-1, 1]) M.face([[-bx, F - 0.36, s * 2.88], [bx, F - 0.36, s * 2.88], [(W - c0) * 0.93, F - 0.36, s * L * 0.9], [(c0 - W) * 0.93, F - 0.36, s * L * 0.9]], galv, [0, -1, 0]);
      const peaks = [[-3.1, 0.05], [-2.5, 0.2], [-2.1, 0.12], [-1.5, 0.27], [-1.0, 0.14], [-0.4, 0.22], [0.1, 0.3], [0.6, 0.16], [1.2, 0.25], [1.8, 0.1], [2.4, 0.18], [3.1, 0.05]]; for (let i = 1; i < peaks.length; i++) { const [a, h] = peaks[i - 1], [b, q] = peaks[i], x = -W - 0.008; M.face([[x, F + h - 0.014, a], [x, F + q - 0.014, b], [x, F + q + 0.014, b], [x, F + h + 0.014, a]], white, [-1, 0, 0]); } // a line of peaks
      for (const s of [-1, 1]) for (const e of [-0.7, 0.7]) M.box(e - 0.13, e + 0.13, F + 0.5, F + 0.62, s * L - 0.03, s * L + 0.03, white, 0.35); // small lights
      meshes['shell' + k] = M.done();
      ['A', 'B'].forEach((nm, j) => { const D = Mesh(), x = W + 0.06, s = j ? 1 : -1, zz = (a, b) => [min(a * s, b * s), max(a * s, b * s)]; D.box(x - 0.03, x + 0.03, F + 0.02, F + G0, ...zz(0.004, dh), c); D.box(x - 0.03, x + 0.03, F + 2.6, F + 2.7, ...zz(0.004, dh), dark); for (const z of [0.04, dh - 0.035]) D.box(x - 0.03, x + 0.03, F + G0, F + 2.6, z * s - 0.035, z * s + 0.035, dark); meshes['leaf' + nm + k] = D.done(); }); });
    ['A', 'B'].forEach((nm, j) => { const D = Mesh(), x = W + 0.06, s = j ? 1 : -1; D.face([[x, F + G0, 0.07 * s], [x, F + G0, (dh - 0.07) * s], [x, F + 2.6, (dh - 0.07) * s], [x, F + 2.6, 0.07 * s]], glassC, [1, 0, 0]); meshes['pane' + nm] = D.done({ glass: true }); });
    { const M = Mesh(); // inside: floor round three glass panels, walls, posts, rails, desk, lights
      const g = 0.45, Lf = L - c0, hf = (x0, x1, z0, z1) => M.face([[x0, F, z0], [x1, F, z0], [x1, F, z1], [x0, F, z1]], rub, [0, 1, 0]); hf(-W + 0.05, -g, -Lf, Lf); hf(g, W - 0.02, -Lf, Lf);
      let z0 = -Lf; for (const z of [-2.1, 0, 2.1]) { hf(-g, g, z0, z - g); z0 = z + g; for (const s of [-1, 1]) { const e = z + s * (g + 0.015), x = s * (g + 0.015); M.box(-g - 0.03, g + 0.03, F - 0.35, F + 0.006, e - 0.015, e + 0.015, steel); M.box(x - 0.015, x + 0.015, F - 0.35, F + 0.006, z - g, z + g, steel); } } hf(-g, g, z0, Lf);
      for (const s of [-1, 1]) M.face([[-W + 0.05, F, s * Lf], [W - 0.05, F, s * Lf], [W - c0, F, s * (L - 0.05)], [-W + c0, F, s * (L - 0.05)]], rub, [0, 1, 0]);
      wall(M, I, 0, G0, C(0xc9cdce), -1, true); wall(M, I, G1 - 0.04, 2.98, C(0xd8dbdb), -1, false); M.face(I.map((q) => at(q, 2.98)), C(0xdcdfde), [0, -1, 0]);
      const post = (x, z, w = 0.06) => M.bar(at([x, z], G0), at([x, z], G1), w, dark); for (const q of ring(-0.05)) post(...q); for (const z of [-1.3, 0, 1.3]) post(-W + 0.05, z); for (const s of [-1, 1]) { for (const x of [-0.65, 0.65]) post(x, s * (L - 0.05)); post(W - 0.05, s * dh, 0.09); } M.box(W - 0.06, W, F + 2.6, F + 2.7, -dh, dh, dark);
      M.tube(ring(-0.13).map((q) => at(q, 1.02)), 0.018, 6, steel); // hand rail; it stops at the door side
      for (const x of [-0.95, 0.95]) { M.tube([[x, F + 2.1, -2.8], [x, F + 2.1, 2.8]], 0.018, 6, steel); for (const z of [-2.8, -1, 1, 2.8]) M.bar([x, F + 2.1, z], [x, F + 2.98, z], 0.025, steel); } for (const z of [-1.05, 1.05]) M.tube([[0, F, z], [0, F + 2.98, z]], 0.022, 8, steel);
      for (const x of [-0.5, 0.5]) M.box(x - 0.06, x + 0.06, F + 2.955, F + 2.982, -2.5, 2.5, lamp, 0.8);
      M.box(-W + 0.12, -W + 0.62, F, F + 0.98, L - 1.25, L - 0.85, C(0x4a5256)); M.box(-W + 0.08, -W + 0.66, F + 0.98, F + 1.03, L - 1.3, L - 0.8, C(0x23272a)); M.box(-W + 0.2, -W + 0.5, F + 1.03, F + 1.2, L - 0.92, L - 0.88, dark); M.box(-W + 0.23, -W + 0.33, F + 1.03, F + 1.045, L - 1.2, L - 1.1, C(0x3fae5a), 0.5); M.box(-W + 0.38, -W + 0.46, F + 1.03, F + 1.05, L - 1.2, L - 1.12, C(0xc0262d), 0.35); // the attendant's desk
      meshes.inner = M.done(); }
    { const M = Mesh(), top = F + H; // hanger: a foot across the roof, then one bent box arm that passes outside the saddles
      M.box(-1.2, 1.35, top, top + 0.2, -1.5, 1.5, galv); for (const s of [-1, 1]) M.bar([0.35, top + 0.2, s * 1.35], [0.45, top + 0.85, s * 0.2], 0.3, galv, 0.3);
      const sp = [[0.35, top + 0.1, 0.62], [0.55, top + 0.9, 0.56], [1.1, top + 1.7, 0.5], [1.22, top + 2.6, 0.46], [1.1, top + 4.2, 0.42], [1.1, 0.35, 0.42]], q = (a, b, k, s, e) => [a + s * k * 0.62, b, e * k]; for (let i = 1; i < sp.length; i++) { const [x, y, w] = sp[i - 1], [x2, y2, w2] = sp[i]; // square tapering pieces
        for (const s of [-1, 1]) M.face([q(x, y, w, s, -1), q(x, y, w, s, 1), q(x2, y2, w2, s, 1), q(x2, y2, w2, s, -1)], galv, [s, 0, 0]); for (const e of [-1, 1]) M.face([q(x, y, w, -1, e), q(x, y, w, 1, e), q(x2, y2, w2, 1, e), q(x2, y2, w2, -1, e)], galv, [0, 0, e]); }
      M.box(0.8, 1.4, 0.3, 0.36, -0.42, 0.42, galv); M.tube([[-0.55, 0.12, 0], [1.2, 0.12, 0]], 0.16, 12, steel); for (let i = 0; i < 12; i++) M.box(1.42, 1.46, top + 2.2 + i * 0.28, top + 2.23 + i * 0.28, -0.2, 0.2, steel); M.box(1.35, 1.85, -1.35, -1.3, -0.45, 0.45, dark); for (const z of [-0.45, 0.45]) M.bar([1.85, -1.35, z], [1.85, -0.3, z], 0.04, steel); M.bar([1.85, -0.3, -0.45], [1.85, -0.3, 0.45], 0.04, steel); meshes.arm = M.done(); }
    { const M = Mesh(), g = Q.ropes / 2, wheel = C(0x3a3f43); // carriage: long frames over both ropes with their wheels, the haul rope clamp in the middle
      for (const s of [-1, 1]) { for (const e of [-1, 1]) M.bar([s * g, 0.36, e * 1.35], [s * g, 0.62, 0], 0.16, galv, 0.24); for (const z of [-2, -0.72, 0.72, 2]) M.box(s * g - 0.09, s * g + 0.09, 0.2, 0.46, z - 0.56, z + 0.56, galv); for (let i = 0; i < 8; i++) { const z = -2.32 + i * 0.663; M.tube([[s * g - 0.06, 0.19, z], [s * g + 0.06, 0.19, z]], 0.17, 12, wheel); for (const e of [-1, 1]) M.face(Array.from({ length: 10 }, (_, k) => [s * g + e * 0.1, 0.19 + 0.13 * sin((k * PI) / 5), z + 0.13 * cos((k * PI) / 5)]), steel, [e, 0, 0]); } }
      for (const z of [-1.5, 0, 1.5]) M.box(-g, g, 0.4, 0.58, z - 0.12, z + 0.12, galv); for (const z of [-0.9, 0.9]) M.box(-0.22, 0.22, 0.58, 0.95, z - 0.3, z + 0.3, white); for (const z of [-2.5, 2.5]) M.box(-0.12, 0.12, -0.12, 0.45, z - 0.2, z + 0.2, steel); meshes.carriage = M.done(); }
    { const M = Mesh(), pane = (p, n) => M.face(p, glassC, n); // windows: one thin clear layer each, only the sheen at a slant shows
      O.forEach((a, i) => { const b = O[(i + 1) % 8], n = outOf(a, b), s = Math.sign(a[1]), one = (p, q) => pane([at(p, G0), at(q, G0), at(q, G1), at(p, G1)], n); if (i === 7) { one(a, [a[0], -dh]); one([a[0], dh], b); } else if (i === 3) { one(a, [a[0], s * 1.3]); one([a[0], s * 1.3], [a[0], -s * 1.3]); one([a[0], -s * 1.3], b); } else one(a, b); });
      for (const z of [-2.1, 0, 2.1]) pane([[-0.45, F - 0.02, z - 0.45], [0.45, F - 0.02, z - 0.45], [0.45, F - 0.02, z + 0.45], [-0.45, F - 0.02, z + 0.45]], [0, 1, 0]); meshes.glass = M.done({ glass: true }); }
    { const M = Mesh(), k = C(0xd9dcdb); for (const s of [-1, 1]) M.box(s * 0.58 - 0.025, s * 0.58 + 0.025, 0.02, 1.1, -0.025, 0.025, k); for (const y of [0.15, 0.6, 1.08]) M.box(-0.58, 0.58, y - 0.02, y + 0.02, -0.018, 0.018, k); M.box(-0.3, 0.3, 0.66, 0.96, -0.012, 0.012, C(0xe0a92a)); meshes.gate = M.done(); }
    return meshes;
  }

  // ---------- what stands still: towers, saddles, ropes; at the base the platforms beside the berths and the beams that carry the ropes (the hall round them belongs to the village; the top dock is the peak's, only its rails and gates are made here)
  function tramSite(ctx) {
    const plan = NV.tramPlan(ctx.world, ctx.engine); if (!plan) return; const { M, lines } = ctx, { f, r, xz, rope } = plan, G = ctx.engine.heightAt, m = Mesh(), galv = C(0x87959b), dk = C(0x5c6468), con = C(0x9a958a), pale = C(0xd9dcdb), hw = Q.gauge / 2, g0 = Q.ropes / 2, F = [f[0], 0, f[1]], R = [r[0], 0, r[1]], P = (d, v, y) => { const q = xz(d, v); return [q[0], y, q[1]]; }, sc = (v, k) => v.map((q) => q * k);
    const saddle = (d0, len, s) => { const N = 14, h = (d) => rope(d) - 0.03; for (const e of [-1, 1]) for (let i = 0; i < N; i++) { const a = d0 - len / 2 + (len * i) / N, b = a + len / N, v = s * hw + e * g0; m.bar(P(a, v, h(a) - 0.21), P(b, v, h(b) - 0.21), 0.2, dk, 0.42); if (e > 0) m.bar(P(a, s * hw - g0, h(a) - 0.3), P(a, s * hw + g0, h(a) - 0.3), 0.09, galv, 0.14); } }; // long curved shoes under the ropes
    { const t = ctx.engine.trees, o = xz(0); for (let i = 0; i < t.length; i += 5) { const x = t[i] - o[0], z = t[i + 2] - o[1], d = x * f[0] + z * f[1], v = abs(x * r[0] + z * r[1]); if (d > 4 && d < plan.dTop && v > 1.2 && v < 8.2) t[i + 3] = max(1.5, min(t[i + 3], rope(d) - Q.hang - 4 - t[i + 1])); } } // trees under the cabins are kept short
    const K4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const T of plan.towers) { // lattice after photographs: upright shaft above, spreading legs below, brackets out to the saddles, a light frame on top
      const top = T.top - 0.9, w1 = 1.35, bend = max(6, T.h - 15), w0 = w1 + bend * 0.15, g = K4.map(([a, b]) => G(...xz(T.d + a * w0, b * w0))), yb = min(...g) - 0.8, yk = top - 14, wOf = (y) => (y > yk ? w1 : mix(w1, w0, (yk - y) / max(1, yk - yb))), leg = (y, a, b) => { const w = wOf(y); return P(T.d + a * w, b * w, y); };
      const ys = [top]; for (let k = 1; k <= 5; k++) ys.push(top - 2.8 * k); const low = max(2, round((yk - yb) / 5.5)); for (let k = 1; k <= low; k++) ys.push(mix(yk, yb, k / low));
      K4.forEach(([a, b], q) => { const [c, e] = K4[(q + 1) % 4]; m.bar(leg(yb, a, b), leg(yk, a, b), 0.36, galv); m.bar(leg(yk, a, b), leg(top, a, b), 0.32, galv); m.obox(P(T.d + a * w0, b * w0, g[q] - 0.4), sc(F, 0.8), [0, 1, 0], sc(R, 0.8), con); for (let k = 1; k < ys.length; k++) { m.bar(leg(ys[k - 1], a, b), leg(ys[k], c, e), 0.13, galv); m.bar(leg(ys[k - 1], c, e), leg(ys[k], a, b), 0.13, galv); m.bar(leg(ys[k], a, b), leg(ys[k], c, e), 0.15, galv); } });
      for (const a of [-1.35, 1.35]) { m.bar(P(T.d + a, -hw - 0.5, top), P(T.d + a, hw + 0.5, top), 0.26, galv, 0.36); for (const s of [-1, 1]) { m.bar(P(T.d + a, s * 1.35, top - 3), P(T.d + a, s * (hw - 0.4), top - 0.1), 0.22, galv); m.bar(P(T.d + a, s * 1.35, top - 1.5), P(T.d + a, s * 2.9, top), 0.14, galv); } }
      for (const s of [-1, 1]) { saddle(T.d, 11, s); for (const a of [-1.35, 1.35]) for (const e of [-g0, g0]) m.bar(P(T.d + a, s * hw + e, top), P(T.d + a, s * hw + e, rope(T.d + a) - 0.3), 0.16, galv); for (const a of [-4.3, 4.3]) m.bar(P(T.d + Math.sign(a) * 1.35, s * (hw - 0.9), top - 0.7), P(T.d + a, s * hw, rope(T.d + a) - 0.45), 0.16, galv); }
      m.obox(P(T.d, 0, top + 0.22), sc(F, 1.6), [0, 0.03, 0], sc(R, hw - 0.8), dk); for (const a of [-1.55, 1.55]) for (const y of [0.75, 1.25]) m.bar(P(T.d + a, 0.8 - hw, top + y), P(T.d + a, hw - 0.8, top + y), 0.045, galv); // walkway
      const t2 = T.top + 2.7; for (const a of [-0.9, 0.9]) { m.bar(P(T.d + a, -hw - 0.7, t2), P(T.d + a, hw + 0.7, t2), 0.16, galv, 0.2); for (const v of [-1.2, 1.2]) { m.bar(P(T.d + a, v, top), P(T.d + a, v, t2), 0.14, galv); m.bar(P(T.d + a, v * 0.9, top), P(T.d + a, v * 2.9, t2), 0.11, galv); } } for (const v of [-hw - 0.7, -1.2, 1.2, hw + 0.7]) m.bar(P(T.d - 0.9, v, t2), P(T.d + 0.9, v, t2), 0.1, galv);
      for (let y = yb + 2.2; y < top; y += 0.6) { const w = wOf(y) + 0.1; m.bar(P(T.d - w, 0.25, y), P(T.d - w, -0.25, y), 0.035, dk); } for (const v of [-0.25, 0.25]) { m.bar(P(T.d - wOf(yb + 2) - 0.1, v, yb + 2), P(T.d - w1 - 0.1, v, yk), 0.05, dk); m.bar(P(T.d - w1 - 0.1, v, yk), P(T.d - w1 - 0.1, v, top + 1), 0.05, dk); } // ladder
      if (ctx.solid) ctx.solid(K4.map(([a, b]) => xz(T.d + a * (w0 + 0.5), b * (w0 + 0.5))), 'tower'); if (ctx.keep) ctx.keep(T.x, T.z, w0 + 2);
    }
    const of = (D) => (a, v, h) => { const q = D.at(a, v); return [q[0], D.y + h, q[1]]; }, rail = (A, a0, a1, v0, v1) => { const N = max(1, round(hypot(a1 - a0, v1 - v0) / 1.3)); for (const h of [0.55, 1.08]) m.bar(A(a0, v0, h), A(a1, v1, h), 0.045, pale); for (let i = 0; i <= N; i++) { const k = i / N; m.bar(A(mix(a0, a1, k), mix(v0, v1, k), 0), A(mix(a0, a1, k), mix(v0, v1, k), 1.08), 0.05, pale); } };
    { const A = of(plan.docks.base), slab = (a0, a1, v0, v1) => m.obox(A((a0 + a1) / 2, (v0 + v1) / 2, -0.17), sc(F, (a1 - a0) / 2), [0, 0.17, 0], sc(R, (v1 - v0) / 2), con), dw = plan.saddles[0] - 0.4, y = Q.hang - 0.03;
      slab(-11, -4, -14, 14); slab(-4, 3.4, -8.4, -E); slab(-4, 3.4, E, 8.4);
      for (const s of [-1, 1]) { saddle(dw, 6, s); rail(A, 1.25, 3.3, s * (E + 0.14), s * (E + 0.14)); rail(A, -4, -1.25, s * (E + 0.14), s * (E + 0.14)); rail(A, 3.35, 3.35, s * (E + 0.14), s * 8.4); rail(A, -4.05, -4.05, s * 2.2, s * E); m.bar(A(-9.5, s * hw, y - 0.4), A(-4.6, s * hw, y - 0.4), 1.2, dk, 0.6); }
      for (const a of [-4.4, dw]) m.bar(A(a, -11, y - 0.75), A(a, 11, y - 0.75), 0.4, C(0x7f95a3), 0.7); }
    { const A = of(plan.docks.top); for (const s of [-1, 1]) { rail(A, 1.25, 8.3, s * (E + 0.14), s * (E + 0.14)); rail(A, -4, -1.25, s * (E + 0.14), s * (E + 0.14)); } }
    // ropes: two track ropes on each side and the haul rope between them
    const d0 = -8.6, d1 = plan.dTop + 8.6, N = 150, hair = C(0x23272a), all = Array.from({ length: N + 1 }, (_, i) => mix(d0, d1, i / N)); for (const a of plan.saddles) for (let u = -9; u <= 9; u += 1.5) all.push(a + u); all.sort((a, b) => a - b);
    const ds = all.filter((d) => d >= d0 && d <= d1); for (const s of [-1, 1]) for (const e of [-1, 1, 0]) { const pts = ds.map((d) => P(d, s * hw + e * g0, rope(d) - (e ? 0 : 0.06))); m.tube(pts, e ? 0.03 : 0.018, 4, hair); for (let i = 1; i < pts.length; i++) lines.push(...pts[i - 1], ...pts[i]); }
    addTo(M, m.done());
  }
  // built after every other place, because the village levels the ground of the dock hall first
  NV.siteModels = NV.siteModels || {}; NV.siteModels.snowbird = (NV.siteModels.snowbird || []).concat(() => { const l = NV.siteModels.snowbird; if (!l.includes(tramSite)) l.push(tramSite); });
})();
