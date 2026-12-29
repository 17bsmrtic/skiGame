// Other skiers at the chairlifts: standing in line, loading, riding, unloading. Pure logic: no DOM, no WebGL, no randomness.
//
// Chairs come from NV.liftMotion with the shared clock t, like the renderer's and the player's, so a rider is a formula of t:
// far away he costs next to nothing, and a jump of the clock lands him on the right chair, or past the top.
//
// const lift = NV.npcLift(world, engine, models, routes, skier?)
//   lift.queueStep(npc, dt, t), boardStep, rideStep, unloadStep   by npc.mode 'queue' 'board' 'lift' 'unload'; lift.step(npc, dt, t) picks the right one.
//        To send somebody to a lift: route.lift = index in routes.lifts, mode = 'queue', from anywhere within ~60 m of it. He joins the line by himself.
//        After the top: mode 'ski', gliding clear of the unload zone with v, vx, vz, yaw; route.lift is the lift he came up on, route.run null. lift.onUnload(npc, liftI, t) is called if set.
//   lift.tick(dt, t, skier, list)  once a frame before the steps (optional, wanted): lets the lines notice the player, and groups wait for their stragglers
//   lift.seat(npcs, liftI, t, u)   put a group on one chair, u 0..1 of the way up; false when no chair near there has room
//   lift.line(npc, liftI, t)       put somebody straight into the line, standing
//   lift.seed(groups, t, rnd, share)  groups = arrays of npcs; spreads `share` (0.6) of them over the chairs and lines of all lifts; returns the groups left over
//   lift.leave(npc)                forget him (also happens by itself when his mode is changed from outside)
//   lift.waiting(liftI)            people in line          lift.wheelFree...   see stats(liftI, t) {chairs, used, riders, line, loaded}
//   lift.reset()
// While riding: x,z = middle of his seat, y = the ground a seated grown-up seems to stand on (seat top - 0.72, as in ski.js), npc.seatY = top of the seat; feet = soles, hung from the seat by leg length.
//
// NV.seatBook  free(liftName, slot, seat), take(liftName, slot, seat, who), release(liftName, slot, seat), of(liftName, slot) -> [who or undefined ...]
//   Seats count from the left as you face uphill, 0..seats-1; the player's is the last. who = the npc, or 'player': the player always gets the seat, anybody booked there makes room.
//   Seats of people who got off, fell or were removed free themselves.
(() => {
  const NV = (window.NV = window.NV || {});
  const { sin, cos, abs, hypot, exp, min, max, atan2, atan, floor, sqrt } = Math, PI = Math.PI, TAU = PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k;
  const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const wrap = (a) => a - TAU * Math.round(a / TAU);
  const hash = (a, b) => { let h = (Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(b | 0, 0xc2b2ae35)) | 0; h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
  const SEAT = -2.71, SITY = 0.72, A = 0.5, PITCH = 0.5, ROW = 1.95, FILE = 0.46, GLIDE = 3;

  // ---------- who sits where
  const seats = new Map(); let nameOf = '', rowOf = null;
  const book = (NV.seatBook = {
    row(name, slot) { if (name !== nameOf) { nameOf = name; rowOf = seats.get(name); if (!rowOf) seats.set(name, (rowOf = new Map())); } return rowOf.get(slot); },
    who(name, slot, seat) { const r = book.row(name, slot), w = r && r[seat]; if (!w) return undefined;
      if (typeof w === 'object' && !(w.chair && w.chair.slot === slot && w.chair.seat === seat && w.chair.lift === name && (w.mode === 'lift' || w.mode === 'queue' || w.mode === 'board'))) { r[seat] = undefined; return undefined; }
      return w; },
    free(name, slot, seat) { return book.who(name, slot, seat) === undefined; },
    take(name, slot, seat, who = 'player') { const w = book.who(name, slot, seat); if (w !== undefined && w !== who && who !== 'player') return false;
      if (who === 'player') book.drop('player'); let r = book.row(name, slot); if (!r) rowOf.set(slot, (r = [])); r[seat] = who; if (who === 'player') book.mine = { name, slot, seat }; return true; },
    release(name, slot, seat, who) { const r = book.row(name, slot); if (!r || (who !== undefined && r[seat] !== who)) return; if (r[seat] === 'player') book.mine = null; r[seat] = undefined; },
    drop() { const m = book.mine; if (m) { book.release(m.name, m.slot, m.seat); book.mine = null; } },
    of(name, slot) { const r = book.row(name, slot), o = []; if (r) for (let i = 0; i < r.length; i++) o[i] = book.who(name, slot, i); return o; },
    clear() { seats.clear(); nameOf = ''; rowOf = null; book.mine = null; },
    mine: null, // the player's seat
  });

  NV.npcLift = function (world, engine, models, routes, skier0) {
    const hAt = engine.heightAt; let skier = skier0 || null, people = null;
    book.clear();

    // ---------- the snow: the same smoothed surface the player stands on
    const G = { y: 0, gx: 0, gz: 0 };
    function surf(x, z) { const r = 1.2, a = hAt(x - r, z - r), b = hAt(x, z - r), c = hAt(x + r, z - r), d = hAt(x - r, z), e = hAt(x, z), f = hAt(x + r, z), g = hAt(x - r, z + r), h = hAt(x, z + r), i = hAt(x + r, z + r);
      G.y = (4 * e + 2 * (b + d + f + h) + a + c + g + i) / 16; G.gx = (c + 2 * f + i - a - 2 * d - g) / (8 * r); G.gz = (g + 2 * h + i - a - 2 * b - c) / (8 * r); return G; }

    // ---------- the lifts
    const lp = { x: 0, z: 0, yaw: 0 };
    const segTo = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1); return hypot(x - a[0] - dx * k, z - a[1] - dz * k); };
    const q0 = { x: 0, y: 0, z: 0, yaw: 0 }, all = (routes && routes.lifts) || [];
    const count = max(all.length, models.chairPaths.length), lifts = [], byName = new Map();
    for (let i = 0; i < count; i++) { const S = make(i); lifts.push(S); if (S) byName.set(S.name, S); }
    { const T = engine.trees, L = lifts.filter(Boolean); for (const S of L) S.trees = []; for (let i = 0; i < T.length; i += 5) for (const S of L) if (abs(T[i] - S.lx) < 45 && abs(T[i + 2] - S.lz) < 45) S.trees.push({ x: T[i], z: T[i + 2], r: 0.3 }); }
    function make(i) {
      const R = all[i] || {}, cp = R.path && R.path.up ? R.path : models.chairPaths.find((c) => c.name === R.name) || models.chairPaths[i]; if (!cp) return null;
      const m = NV.liftMotion(cp), n = +cp.seats || 2, slow = m.detachable;
      const S = { i, R, m, n, name: cp.name || R.name, slow, load: m.wheel.upStart + (slow ? 2.5 : 0.9), off: m.wheel.upEnd - (slow ? 2 : 1), Q: [], crews: [], t: NaN, solid: null, rushed: 0, loaded: 0, again: 0, lastOn: 0, chairs: new Map(), shy: 0 };
      m.pose(S.load, q0); S.lx = q0.x; S.lz = q0.z; S.yaw = q0.yaw; S.fx = sin(q0.yaw); S.fz = -cos(q0.yaw);
      S.dur = m.timeTo(S.load - A, S.off);
      // the line: polyline from the front backwards
      const w = cp.up[0], d = cp.down[cp.down.length - 1], side = (S.lx - d[0]) * -S.fz + (S.lz - d[2]) * S.fx > 0 ? 1 : -1; // up side of the loop, seen uphill
      let P = (R.line || []).map((p) => [p[0], p[1]]);
      if (P.length < 2) { const o = side * (n * 0.25 + 1.15), at = (b) => [S.lx - S.fz * o - S.fx * b, S.lz + S.fx * o - S.fz * b]; P = [at(2.4), at(16)]; }
      const ropes = (models.solids || []).filter((q) => q.kind === 'fence').map((q) => (Array.isArray(q) ? q : q.pts || q.p)).filter((p) => p && hypot(p[0][0] - S.lx, p[0][1] - S.lz) < 60);
      const walls = (models.solids || []).filter((q) => q.kind === 'hut' || q.kind === 'sign').map((q) => (Array.isArray(q) ? q : q.pts || q.p)).filter((p) => p && hypot(p[0][0] - S.lx, p[0][1] - S.lz) < 60).map((p) => [...p, p[0]]);
      for (const q of models.solids || []) if (!Array.isArray(q) && !q.pts && !q.p && q.r > 0 && hypot(q.x - S.lx, q.z - S.lz) < 60) walls.push([0, 1, 2, 3, 4, 5, 6].map((k) => [q.x + sin(k * TAU / 6) * q.r, q.z + cos(k * TAU / 6) * q.r]));
      if (ropes.length) P = roundRopes(P, ropes, walls);
      S.P = P; S.D = [0]; for (let k = 1; k < P.length; k++) S.D.push(S.D[k - 1] + hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
      for (let k = 3; k < P.length; k++) if (P.some((p, j) => S.D[k] - S.D[j] > 5 && hypot(p[0] - P[k][0], p[1] - P[k][1]) < 1.7)) { P.length = S.D.length = k; break; } // a line that runs into itself is cut short
      S.back = S.D[S.D.length - 1]; { const e = P[P.length - 1]; let k = P.length - 2; while (k > 0 && S.back - S.D[k] < 2.5) k--; const l = hypot(e[0] - P[k][0], e[1] - P[k][1]) || 1; P.push([e[0] + ((e[0] - P[k][0]) / l) * 30, e[1] + ((e[1] - P[k][1]) / l) * 30]); S.D.push(S.back + 30); } // more people than spots: on behind the last one
      S.maze = !!R.maze; S.open = S.maze ? 0 : 1e9;
      const gapAt = (e, o) => { linePos(S, e, o); let m = 9; for (const p of ropes.concat(walls)) for (let i = 1; i < p.length; i++) m = min(m, segTo(lp.x, lp.z, p[i - 1], p[i])); return m; };
      const lanes = [[], []]; for (let k = 0; ropes.length && k * 0.5 <= S.back + 0.5; k++) { const e = k * 0.5, ok = []; for (let j = -14; j <= 14; j++) ok.push(gapAt(e, j * 0.1) > 0.36); // where between the ropes two files fit: round the end of a rope they swing wide
        let c = -1; for (let j = 0; j <= 14 && c < 0; j++) { if (ok[14 + j]) c = 14 + j; else if (ok[14 - j]) c = 14 - j; } let lo = -FILE, hi = FILE; if (c >= 0) { let a = c, b = c; while (a > 0 && ok[a - 1]) a--; while (b < 28 && ok[b + 1]) b++; a = (a - 14) / 10; b = (b - 14) / 10; if (lo < a) { lo = a; hi = max(hi, a + 2 * FILE); } if (hi > b) { hi = b; lo = max(a, min(lo, b - 2 * FILE)); } } lanes[0].push(lo); lanes[1].push(hi); if (S.maze && gapAt(e, 0) > 1.5 && S.open === e) S.open += 0.5; }
      for (let it = 0; it < 2; it++) for (let j = 0; j < 2; j++) lanes[j] = lanes[j].map((v, i, a) => ((a[i - 1] ?? v) + 2 * v + (a[i + 1] ?? v)) / 4); S.lanes = lanes;
S.exit = exits(S, R, w);
      return S;
    }
    // way out for each seat: along the rope off the ramp, then the mapped exit, fanning out a little. Points every 0.2 m: x, z, yaw
    function exits(S, R) {
      const { m, n } = S, base = [], U = R.unload || {}, e0 = m.wheel.upEnd, q = q0;
      for (let d = S.off; d < e0; d += 0.5) { m.pose(d, q); base.push([q.x, q.z]); }
      m.pose(S.off - 2, q); const fx = sin(q.yaw), fz = -cos(q.yaw); m.pose(e0, q); const ex = q.x, ez = q.z;
      const along = (x, z) => (x - ex) * fx + (z - ez) * fz; let pts = (U.exit || []).map((p) => (Array.isArray(p) ? p : [p.x, p.z]));
      base.push([ex, ez], [ex + fx, ez + fz]);
      if (pts.length > 1) { let k = 0; while (k < pts.length - 1 && along(...pts[k]) < 1.6 && hypot(pts[k][0] - ex, pts[k][1] - ez) < 5) k++; pts = pts.slice(k); } else pts = [];
      if (!pts.length) for (const s of [2, 4, 6, 8, 10]) pts.push([ex + fx * s, ez + fz * s]);
      base.push(...pts);
      let C = resample(base, 0.4); for (let it = 0; it < 14; it++) C = C.map((p, i) => (i === 0 || i === 1 || i === C.length - 1 ? p : [(C[i - 1][0] + 2 * p[0] + C[i + 1][0]) / 4, (C[i - 1][1] + 2 * p[1] + C[i + 1][1]) / 4]));
      const len = (C.length - 1) * 0.4, want = clamp(len, 9, 16); if (len > want) C = C.slice(0, Math.round(want / 0.4) + 1);
      const out = []; for (let s = 0; s < n; s++) { const o = (s - (n - 1) / 2) * PITCH, L = [];
        for (let i = 0; i < C.length; i++) { const a = C[max(0, i - 1)], b = C[min(C.length - 1, i + 1)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1, w = o * mix(1, 2.1, smooth(1, 7, i * 0.4)); L.push([C[i][0] - ((b[1] - a[1]) / l) * w, C[i][1] + ((b[0] - a[0]) / l) * w]); }
        const F = resample(L, 0.2), D = new Float64Array(F.length * 3); F.forEach((p, i) => { const a = F[max(0, i - 1)], b = F[min(F.length - 1, i + 1)]; let y = atan2(b[0] - a[0], -(b[1] - a[1])); if (i) y = D[i * 3 - 1] + wrap(y - D[i * 3 - 1]); D[i * 3] = p[0]; D[i * 3 + 1] = p[1]; D[i * 3 + 2] = y; });
        out.push({ D, n: F.length, len: (F.length - 1) * 0.2 }); }
      return out;
    }
    function resample(P, step) { const o = [P[0].slice()]; let left = step; for (let i = 1; i < P.length; i++) { let [x, z] = P[i - 1]; const [X, Z] = P[i]; let l = hypot(X - x, Z - z); while (l >= left) { const k = left / l; x += (X - x) * k; z += (Z - z) * k; l -= left; left = step; o.push([x, z]); } left -= l; } return o; }

    // the queue spots are 2 m apart and may cut a corner over the end of a rope: go round it, evenly
    function roundRopes(P, ropes, walls) {
      const out = [P[0]]; for (let k = 1; k < P.length; k++) { const a = P[k - 1], b = P[k];
        for (const p of ropes) for (let i = 1; i < p.length; i++) { const c = p[i - 1], d = p[i], rx = b[0] - a[0], rz = b[1] - a[1], sx = d[0] - c[0], sz = d[1] - c[1], den = rx * sz - rz * sx; if (abs(den) < 1e-6) continue; const u = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den, v = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den, l = hypot(sx, sz); if (u < 0 || u > 1 || v < -0.3 / l || v > 1 + 0.3 / l) continue;
            const e = v > 0.5 ? d : c, g = v > 0.5 ? 1 : -1; if ((v > 0.5 ? 1 - v : v) * l < 2.5) out.push([e[0] + (sx / l) * g * 1.05, e[1] + (sz / l) * g * 1.05]); }
        out.push(b); }
      const Q = resample(out, 0.5); for (let it = 0; it < 30; it++) for (let i = 1; i < Q.length - 1; i++) { const q = Q[i]; q[0] += ((Q[i - 1][0] + Q[i + 1][0]) / 2 - q[0]) * 0.4; q[1] += ((Q[i - 1][1] + Q[i + 1][1]) / 2 - q[1]) * 0.4;
        for (const p of ropes.concat(walls)) for (let k = 1; k < p.length; k++) { const a = p[k - 1], b = p[k], dx = b[0] - a[0], dz = b[1] - a[1], u = clamp(((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), ex = q[0] - a[0] - dx * u, ez = q[1] - a[1] - dz * u, d = hypot(ex, ez) || 1e-6; if (d < 0.85) { q[0] += (ex / d) * (0.85 - d); q[1] += (ez / d) * (0.85 - d); } } }
      return Q;
    }
    // place in line: s metres behind the front, `lat` to the right of the way it faces
    function linePos(S, s, lat) { const { P, D } = S; if (S.lanes && S.lanes[0].length && abs(lat) > 0.3 && abs(lat) < 0.6) { const L = S.lanes[lat > 0 ? 1 : 0], e = clamp(s * 2, 0, L.length - 1.001), i = floor(e); lat += mix(L[i], L[i + 1] ?? L[i], e - i) - (lat > 0 ? FILE : -FILE); } let k = 0; while (k < P.length - 2 && D[k + 1] < s) k++;
      const a = P[k], b = P[k + 1], l = D[k + 1] - D[k] || 1, u = (s - D[k]) / l, dx = (a[0] - b[0]) / l, dz = (a[1] - b[1]) / l; let hx = dx, hz = dz;
      if (k + 2 < P.length) { const e = smooth(0.5, 1, u) * 0.5, c = P[k + 2], m = D[k + 2] - D[k + 1] || 1; hx = mix(dx, (b[0] - c[0]) / m, e); hz = mix(dz, (b[1] - c[1]) / m, e); }
      if (k > 0) { const e = smooth(0.5, 0, u) * 0.5, c = P[k - 1], m = D[k] - D[k - 1] || 1; hx = mix(hx, (c[0] - a[0]) / m, e); hz = mix(hz, (c[1] - a[1]) / m, e); }
      const h = hypot(hx, hz) || 1; hx /= h; hz /= h; lp.x = a[0] + (b[0] - a[0]) * u - hz * lat; lp.z = a[1] + (b[1] - a[1]) * u + hx * lat; lp.yaw = atan2(hx, -hz); return lp; }

    // things not to walk through near one lift
    const RS = 45, NR = RS * 8;
    function solidsOf(S) { if (S.solid) return S.solid; const o = [], R = RS, X = S.lx, Z = S.lz;
      for (const q of models.solids || []) { const p = Array.isArray(q) ? q : q.pts || q.p; if (q.kind === 'place' && !p) continue; if (p) { if (p.length > 1 && p.some((v) => hypot(v[0] - X, v[1] - Z) < R)) o.push({ p, line: !!q.line }); } else if (q.r > 0 && hypot(q.x - X, q.z - Z) < R) o.push({ x: q.x, z: q.z, r: q.r }); }
      for (const q of S.trees) o.push(q);
      const c = S.m.wheel, a = S.m.pose(c.upStart, {}), b = S.m.pose(c.downEnd, {}), W = S.n * 0.25; o.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: hypot(a.x - b.x, a.z - b.z) / 2 + W + 0.1 }); for (let d = 0; d < 16; d += 1.5) for (const e of [c.upStart + d, c.downEnd - d]) { S.m.pose(e, a); o.push({ x: a.x, z: a.z, r: W + 0.3 }); } // where the chairs swing
      return (S.solid = o); }
    function room(S, x, z) { const i = floor((x - S.lx + RS) * 4), j = floor((z - S.lz + RS) * 4); if (i < 0 || j < 0 || i >= NR || j >= NR) return 3; const F = S.field || (S.field = new Float32Array(NR * NR).fill(-1)), k = j * NR + i; return F[k] >= 0 ? F[k] : (F[k] = clear(S, S.lx - RS + (i + 0.5) / 4, S.lz - RS + (j + 0.5) / 4)); }
    function clear(S, x, z) { let m = 9; for (const q of solidsOf(S)) { if (!q.p) { m = min(m, hypot(q.x - x, q.z - z) - q.r); continue; }
        const p = q.p; let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { if (q.line && i === 0) continue; const a = p[j], b = p[i], dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1); m = min(m, hypot(x - a[0] - dx * k, z - a[1] - dz * k)); if (!q.line && a[1] > z !== b[1] > z && x < (dx * (z - a[1])) / dz + a[0]) c = !c; }
        if (c) return 0; } return m; }

    // ---------- body language and skis
    const ease = (o, k, v, r, dt) => { o[k] = (o[k] || 0) + (v - (o[k] || 0)) * (1 - exp(-r * dt)); };
    const FLAT = ['edge', 'carve', 'skid', 'tuck', 'skate', 'lean'];
    function calm(sk, dt) { for (const k of FLAT) if (sk[k]) { ease(sk, k, 0, 7, dt); if (abs(sk[k]) < 0.002) sk[k] = 0; } }
    // skis flat on the snow; `wedge` opens the tails, `step` slides them back and forth
    function onSnow(npc, x, z, yaw, wedge, step, up) {
      const f = npc.feet, fx = sin(yaw), fz = -cos(yaw), h = npc.p.h / 1.75, half = 0.13 * mix(0.7, 1, h) + 0.15 * wedge * h;
      for (let i = 0; i < 2; i++) { const q = f[i], s = i * 2 - 1, y = yaw - s * 0.26 * wedge, fore = s * step, X = x - fz * s * half + fx * fore, Z = z + fx * s * half + fz * fore, c = hAt(X, Z), sx = sin(y), cz = -cos(y), L = 0.6 * h, a = hAt(X + sx * L, Z + cz * L), b = hAt(X - sx * L, Z - cz * L);
        q.x = X; q.z = Z; q.y = max(c, (a + b) / 2) + 0.01 + (up || 0); q.yaw = y; q.pitch = atan((a - b) / (2 * L)); q.roll = atan((hAt(X + cz * 0.2, Z - sx * 0.2) - hAt(X - cz * 0.2, Z + sx * 0.2)) / 0.4) - s * 0.09 * wedge; }
    }
    // little things people do: windows of a few seconds, each with one of them. Only seed and t matter.
    const id = { look: 0, talk: 0, swing: 0, wave: 0, nod: 0 };
    function idle(npc, t, riding, left, right) { // left/right: friend on that side
      const kid = npc.p.h < 1.4, T = kid ? 4.2 : 6.5, u = t / T + hash(npc.seed, 3), w = floor(u), f = u - w, e = smooth(0, 0.18, f) * smooth(1, 0.8, f), a = hash(npc.seed, w * 7 + 11), b = hash(npc.seed, w * 7 + 12), d = hash(npc.seed, w * 7 + 13);
      id.look = id.talk = id.swing = id.wave = id.nod = 0; const pal = left && right ? (b < 0.5 ? -1 : 1) : right ? 1 : left ? -1 : 0;
      if (pal && a < 0.42) { id.look = pal * (0.75 + 0.3 * d) * e; id.talk = e * (d < 0.7 ? 1 : 0); id.nod = d >= 0.7 ? e : 0; }
      else if (a < 0.7) id.look = (b * 2 - 1) * 1.15 * e; else if (riding && a < (kid ? 0.97 : 0.86)) id.swing = e; else if (a > 0.985 && riding) id.wave = e;
      if (riding && kid) id.swing = max(id.swing, 0.35); return id;
    }

    // ---------- the line
    function forget(npc) { const l = npc.lq; if (!l) return; const S = l.S; let k = S.Q.indexOf(npc); if (k >= 0) S.Q.splice(k, 1); for (const c of S.crews) { k = c.who.indexOf(npc); if (k >= 0) c.who.splice(k, 1); } if (npc.chair && npc.mode !== 'lift') { unbook(npc); npc.chair = null; } npc.lq = null; }
    function unbook(npc) { const c = npc.chair; if (c) book.release(c.lift, c.slot, c.seat, npc); }
    const liftOf = (npc) => { const r = npc.route || (npc.route = { run: null, s: 0, off: 0, lift: 0 }); let i = r.lift; if (i && typeof i === 'object') i = i.i; if (!Number.isInteger(i) || !lifts[i]) i = npc.chair && byName.has(npc.chair.lift) ? byName.get(npc.chair.lift).i : r.run && lifts[r.run.to] ? r.run.to : lifts.findIndex(Boolean); return lifts[i]; };
    const same = (a, b) => a === b || (a.group != null && a.group === b.group);

    const tame = (l) => { const v = hypot(l.vx, l.vz); if (v > 8) { l.vx *= 8 / v; l.vz *= 8 / v; } };
    function enter(npc, S, t, standing) {
      forget(npc); npc.chair = null; npc.fall = null; npc.air = false; const Q = S.Q;
      const last = [null, null]; let mates = 0, mateCol = 0; for (const o of Q) { const l = o.lq; if ((l.st !== 'crew' || (o.mode === 'queue' && t < l.go)) && l.col < 2) last[l.col] = o; if (l.st !== 'crew' && same(o, npc)) { mates++; mateCol = l.col; } }
      const end = last.map((o) => (o ? o.lq.goal + ROW : 0)); let col = end[0] <= end[1] + 0.01 ? 0 : 1; if (mates && abs(end[0] - end[1]) < ROW * 1.5) col = 1 - mateCol;
      const l = (npc.lq = { S, st: 'join', col, lat: (col ? 1 : -1) * FILE + (hash(npc.seed, 5) - 0.5) * 0.08, s: 0, goal: 0, v: 0, step: 0, t0: t, T: 1, x0: npc.x, z0: npc.z, y0: npc.y, vx: npc.vx || 0, vz: npc.vz || 0, h0: npc.yaw, bow: 0, ev: 0.55, at: t, crew: null, front: 0, slow: 0.75 + 0.4 * hash(npc.seed, 6) });
      const pred = last[col]; l.goal = pred ? pred.lq.goal + ROW : 0; l.s = pred ? max(l.goal, pred.lq.s + ROW * 0.92) : 0; for (const o of Q) if (o.mode === 'queue' && o.lq.st !== 'crew' && o.lq.col < 2) l.s = max(l.s, o.lq.s + ROW * 0.92); Q.push(npc); npc.mode = 'queue'; // from behind everybody, then up his own file
      if (!standing && !(hypot(l.vx, l.vz) > 0.1)) { for (let i = 0; i <= S.back && !standing; i += 1) { linePos(S, i, 0); if (hypot(lp.x - npc.x, lp.z - npc.z) < 0.8) standing = true; } if (standing && l.s > S.back + 3) standing = false; } // already standing somewhere in the line
      if (standing) { l.st = 'wait'; stand(npc, S, 0.02, t); return; }
      const direct = l.s; l.ev = 0.5; if (S.maze && l.s > S.open) l.s = max(l.s, S.back); // through the ropes from the back
      if (l.s - l.goal > 3) l.ev = 1.6; if (plan(npc, S, t) < 0.6 && S.maze && direct === l.s && l.s < S.back - 3) { l.s = S.back; l.ev = 1.6; plan(npc, S, t); }
    }
    // the way into the line: a smooth curve that starts with his speed and ends facing along the line, bent around people and posts
    const jp = { x: 0, z: 0 };
    function joinPos(l, k, X, Z, yaw) { const k2 = k * k, k3 = k2 * k, a = 2 * k3 - 3 * k2 + 1, v = k3 - 2 * k2 + k, w = k3 - k2, e = l.ev * l.T, dx = X - l.x0, dz = Z - l.z0, d = hypot(dx, dz) || 1, b = l.bow * sin(PI * k) ** 2;
      jp.x = a * l.x0 + v * l.vx * l.T + (1 - a) * X + w * sin(yaw) * e - (dz / d) * b; jp.z = a * l.z0 + v * l.vz * l.T + (1 - a) * Z - w * cos(yaw) * e + (dx / d) * b; return jp; }
    function plan(npc, S, t) {
      const l = npc.lq; l.ty = undefined; tame(l); linePos(S, l.s, l.lat); const X = lp.x, Z = lp.z, yaw = lp.yaw, d = hypot(X - l.x0, Z - l.z0), v0 = hypot(l.vx, l.vz), T0 = clamp((2 * d) / (min(v0, 7) + 0.6 + l.ev) + 0.5, 0.8, 30);
      const often = t - (npc.planned ?? -9) < 1 && t >= npc.planned; npc.planned = t; if (!npc.near || often) { l.T = T0; return 1; } // the search costs a little: not for somebody who is put in line again and again
      let best = -1e9, bb = 0, bT = T0; const others = [];
      for (const o of S.Q) if (o !== npc) { const q = o.lq; if (q.st === 'wait') others.push({ x: o.x, z: o.z, w: q, dx: sin(o.yaw), dz: -cos(o.yaw) }); else if (q.st === 'join') { linePos(S, q.s, q.lat); others.push({ q, X: lp.x, Z: lp.z, yaw: lp.yaw }); } }
      search: for (const f of [1, 1.2, 1.45, 1.8, 2.3]) for (let j = 0; j < 17; j++) { l.T = T0 * f; l.bow = (j & 1 ? -1 : 1) * ((j + 1) >> 1) * 0.8; let c = 3; const n = clamp(Math.ceil(d / 0.6), 8, 40);
          for (let i = 1; i < n && c > best; i++) { const k = i / n, p = joinPos(l, k, X, Z, yaw), px = p.x, pz = p.z; if (i > 1) c = min(c, (room(S, px, pz) - 0.45) * 1.6);
            for (const o of others) { let ox = o.x, oz = o.z; if (o.w) { const g = min(k * l.T * 1.4, max(0, o.w.s - o.w.goal)); if (g < 6) { ox += o.dx * g; oz += o.dz * g; } else { linePos(S, o.w.s - g, o.w.lat); ox = lp.x; oz = lp.z; } } if (o.q) { const r = joinPos(o.q, min(1, (t + k * l.T - o.q.t0) / o.q.T), o.X, o.Z, o.yaw); ox = r.x; oz = r.z; } const dd = hypot(ox - px, oz - pz); if (dd < 4) c = min(c, dd); } }
          const sc = min(c, 1.05) - 0.012 * j - 0.1 * (f - 1); if (sc > best) { best = sc; bb = l.bow; bT = l.T; } if (c >= 0.95) break search; }
      l.bow = bb; l.T = bT; const lim = max(3.6, v0 * 1.05); // and no rocket sleds
      for (let it = 0; it < 8; it++) { let m = 0, px = l.x0, pz = l.z0; for (let i = 1; i <= 12; i++) { const p = joinPos(l, i / 12, X, Z, yaw); m = max(m, hypot(p.x - px, p.z - pz)); px = p.x; pz = p.z; } if ((m * 12) / l.T <= lim) break; l.T *= 1.15; }
      return best;
    }

    // everything about one lift that moves, once per value of the clock
    function sync(S, t) {
      if (S.t === t || (t < S.t && t > S.t - 2)) return; let dt = t - S.t; S.t = t;
      if (!(dt >= 0)) { dt = 0; S.again = S.lastOn = S.hold = 0; for (const c of S.crews) for (const o of c.who) { unbook(o); o.chair = null; o.lq.st = 'join'; rejoin(o, S, t); } S.crews.length = 0; for (const o of S.Q) if (o.lq.st === 'join') rejoin(o, S, t); } // the clock went back
      const Q = S.Q; for (let i = Q.length - 1; i >= 0; i--) { const o = Q[i]; if (!o.lq || o.lq.S !== S || (o.mode !== 'queue' && o.mode !== 'board')) { if (o.lq && o.lq.S === S) forget(o); else Q.splice(i, 1); } }
      if (!Q.length) { S.crews.length = 0; return; }
      // people shuffle up when there is a gap worth moving for
      const n = min(40, max(1, Math.ceil(dt / 0.05))), h = min(dt, 6) / n;
      const tail = [null, null, null]; for (const o of Q) { const l = o.lq; if (l.st === 'crew' && (o.mode === 'board' || t >= l.go)) continue; const p = tail[l.col]; l.pred = p; l.goal = p ? p.lq.goal + ROW : 0; tail[l.col] = o; }
      let far = 0; for (const o of Q) if (o.lq.st === 'wait' && o.lq.col < 2) far = max(far, o.lq.s + ROW * 0.9);
      for (let k = 0; k < n && h > 0; k++) for (const o of Q) { const l = o.lq; if (o.mode === 'board' || l.on || l.st === 'crew' || (l.st === 'join' && l.s <= S.back) || (t < S.hold && l.s < 4.5)) continue; const lim = max(l.st === 'join' ? max(S.back, far) : 0, l.pred ? max(l.goal, l.pred.lq.s + ROW - 0.22) : 0), gap = l.s - lim;
          if (l.v === 0 && gap < 0.4) { l.hold = 0; continue; } if (l.v === 0) { l.hold = (l.hold || 0) + h; if (l.hold < 0.25 + 0.5 * l.slow * hash(o.seed, 9)) continue; }
          const top = 1.25 * l.slow + 1.1 * smooth(2.5, 5, gap); l.v = min(l.v + 1.3 * h, top, sqrt(max(0, 1.6 * gap))); if (gap < 0.03) l.v = 0; const mv = min(l.v * h, max(0, gap)); l.s -= mv; if (l.st === 'wait') l.step += mv; }
      watch(S, t); load(S, t);
    }
    // he was faster than somebody who meant to stand further forward: that one now lines up behind him
    function settle(npc, S, t) { for (const o of S.Q.slice()) { const q = o.lq; if (o === npc || o.mode !== 'queue' || q.st !== 'join' || q.col === 2 || q.s > npc.lq.s + 1) continue; if ((o.x - npc.x) * sin(npc.yaw) - (o.z - npc.z) * cos(npc.yaw) > 0.7) continue;
        S.Q.splice(S.Q.indexOf(o), 1); let s = 0; for (const p of S.Q) if (p.mode === 'queue' && p.lq.col < 2 && (p.lq.st === 'wait' || p.lq.st === 'join')) s = max(s, p.lq.s + ROW * 0.92); S.Q.push(o); q.at = t; q.s = s; rejoin(o, S, t, s > 3 ? 1 : 0.5); } }
    const rejoin = (o, S, t, ev = 0.5) => { const l = o.lq; l.x0 = o.x; l.z0 = o.z; l.y0 = o.y; l.vx = o.vx || 0; l.vz = o.vz || 0; l.h0 = o.yaw; l.t0 = t; l.on = false; l.crew = null; l.st = 'join'; l.ev = ev; l.px = undefined; plan(o, S, t); };

    // the player: near the front, or already gliding to the loading line
    function watch(S, t) {
      S.mine = false; S.shy = 0; S.his = S.n - 1; if (!skier && NV.app) skier = NV.app.skier; const k = book.mine; if (k && k.name === S.name) S.his = k.seat; if (!skier || !skier.active) return;
      const e = skier.eye, i = skier.liftInfo, d = hypot(e.x - S.lx, e.z - S.lz);
      if (skier.mode === 'lift') { if (i && i.name === S.name && !(i.progress > 0)) S.mine = true; else return; }
      if (d < 13) { if (!S.came) S.came = t; } else if (d > 18) S.came = 0;
      S.shy = S.mine || (S.came && t - S.came < 25) ? 1 : 0; // leave the outside seat free for him; not for ever if he only stands about
    }

    // ---------- loading: who takes which chair
    function load(S, t) {
      const { m, n, crews } = S;
      for (let i = crews.length - 1; i >= 0; i--) { const c = crews[i]; if (!c.who.length || t > c.tOn + 3) { crews.splice(i, 1); continue; }
        if (t < c.tOn - 0.7) for (const o of c.who.slice()) { const ch = o.chair, lost = ch && book.who(S.name, c.slot, ch.seat) !== o; if (lost || (S.mine && ch && ch.seat === S.his)) shove(S, c, o, t); } }
      if (crews.length > 1 || (crews.length && t < crews[0].tOn - 0.6)) return; // one party at a time
      let first = null; for (const o of S.Q) { const l = o.lq; if (l.st === 'wait' && l.s < 0.5 && !l.crew && (!first || (l.col === 2 && first.lq.col !== 2) || (l.at < first.lq.at && first.lq.col !== 2))) first = o; }
      if (!first || t < S.again) return; const F = first.lq; S.again = t + 0.3; if (!F.front) F.front = t;
      // his party: friends in line right behind each other, then others as long as there is room and it is busy
      const cap = n - S.shy, free = [], pick = [first], ok = (o) => o.lq.st === 'wait' && !o.lq.crew && !pick.includes(o);
      let mates = 0, late = 0; for (const o of S.Q) if (o !== first && same(o, first) && !o.lq.crew) { mates++; if (o.lq.st === 'join' || o.lq.s > ROW * 2.2) late++; }
      if (people && first.group != null) for (const o of people) if (o !== first && o.group === first.group && o.mode === 'ski' && liftOf(o) === S && hypot(o.x - S.lx, o.z - S.lz) < 70) late++;
      if (late && t - F.front < 9 && mates + 1 < cap + late) return; // wait for them
      const heads = () => [0, 1, 2].map((c) => S.Q.find((o) => o.lq.col === c && !pick.includes(o) && !o.lq.crew)).filter((o) => o && ok(o) && o.lq.s < ROW * 1.6 + 0.4);
      let size = 1 + mates, rows = S.Q.length; for (;;) { if (pick.length >= cap) break; const h = heads(), f = h.find((o) => same(o, first)); if (f) { pick.push(f); continue; }
        const g = h.find((o) => (o.group == null || !S.Q.some((r) => r !== o && r.group === o.group && !pick.includes(r)))); if (g && (rows > 4 || first.type === 'kid') && hash(g.seed, floor(t / 8)) < 0.75) { pick.push(g); continue; } break; }
      const eager = clamp(0.5 + 0.09 * S.Q.length, 0, 0.96), from = t + 0.15; let c = m.nextChair(S.load - A, from);
      for (let j = 0; j < 9; j++) {
        const slot = (((c.i - j) % m.n) + m.n) % m.n, tOn = c.t + j * m.headway, lap = floor((tOn - S.dur) / m.headway), taken = book.of(S.name, slot);
        const mine = taken.includes('player'), avail = []; for (let s = 0; s < n; s++) if (taken[s] === undefined && !(S.shy && s === S.his)) avail.push(s);
        if (avail.length < pick.length) { if (j < 8) continue; return; }
        if (S.lastOn && tOn < S.lastOn + m.headway * 0.5) continue; // the party before has this one
        if (j < 7 && hash(lap, S.i * 31 + 7) > ((S.mine && j === 0) || mine ? 0.55 : eager)) continue; // somebody was not looking: the chair goes up empty
        const w = walkIn(S, pick, avail, slot, tOn, t); if (!w && j < 7) continue; if (!w) S.rushed++;
        const go = w ? w.go : avail.slice(0, pick.length), t1 = w ? w.t1 : pick.map(() => tOn - 0.4), t0 = w ? w.t0 : pick.map(() => max(t, tOn - 5));
        const crew = { slot, tOn, tOff: tOn + S.dur, who: pick.slice(), go: min(...t0) }; S.lastOn = tOn;
        pick.forEach((o, i) => { const l = o.lq; l.crew = crew; l.st = 'crew'; l.go = t0[i]; l.t1 = t1[i]; l.fresh = true; l.v = 0; l.on = false; o.chair = { lift: S.name, slot, seat: go[i], tOn, tOff: crew.tOff }; book.take(S.name, slot, go[i], o); });
        S.hold = max(...t0) + 1.7; crews.push(crew); return; // the next ones move up once these are on their way
      }
    }
    // Who sits where, when to set off and how fast, so that everybody follows the chair before theirs round the wheel without touching it, the next one or each other.
    // Small kids sit next to a grown-up, friends together, strangers apart.
    function walkIn(S, pick, avail, slot, tOn, t) {
      const { m } = S, N = pick.length, before = (slot + 1) % m.n, at = []; for (const s of avail) { seatXZ(S, S.load, s); at[s] = [q0.x, q0.z]; } const yaw = q0.yaw, W = S.n * 0.25 + 0.05, kid = pick.map((o) => o.p.h < 1.4), opts = [], cur = [];
      const all = (i, used) => { if (i === N) { let c = 0;
          for (let a = 0; a < N; a++) { const p = pick[a]; c += hypot(at[cur[a]][0] - p.x, at[cur[a]][1] - p.z) * 0.5; let by = !kid[a] || kid.every(Boolean); for (let b = 0; b < N; b++) if (b !== a) { const gap = abs(cur[a] - cur[b]); if (gap === 1 && !kid[b]) by = true; c += same(p, pick[b]) ? (gap - 1) * 0.6 : gap === 1 ? 0.3 : 0; } if (!by) c += 1.5; }
          opts.push({ go: cur.slice(), c }); return; } for (const s of avail) if (!(used & (1 << s))) { cur[i] = s; all(i + 1, used | (1 << s)); } };
      all(0, 0); const still = S.Q.filter((o) => !pick.includes(o) && o.mode === 'queue' && o.lq.st !== 'join' && o.lq.s < ROW * 1.5), L = pick.map((o) => ({ x0: o.x, z0: o.z, vx: sin(o.yaw) * 0.9, vz: -cos(o.yaw) * 0.9, T: 1, bow: 0, ev: 0.6 })), X = new Float64Array(N * 2);
      const way = (go, t1, t0, i, u) => { L[i].T = t1[i] - t0[i]; return joinPos(L[i], lag(clamp((u - t0[i]) / L[i].T, 0, 1), 0.25), at[go[i]][0], at[go[i]][1], yaw); };
      for (const o of opts) { const T = o.go.map((s, i) => hypot(at[s][0] - pick[i].x, at[s][1] - pick[i].z) / 1.5 + 0.4), t0 = T.map((v) => -v), a = min(...t0), zero = T.map(() => 0); let c = 9; // bodies apart on the way
        for (let u = a; u < 0; u += 0.18) for (let i = 0; i < N; i++) { const p = way(o.go, zero, t0, i, u); X[i * 2] = p.x; X[i * 2 + 1] = p.z; for (let k = 0; k < i; k++) c = min(c, hypot(p.x - X[k * 2], p.z - X[k * 2 + 1]) + (u > -0.4 ? 0.12 : 0)); if (u >= t0[i]) for (const q of still) c = min(c, hypot(p.x - q.x, p.z - q.z)); }
        o.c += max(0, 0.62 - c) * 12; }
      opts.sort((a, b) => a.c - b.c); let best = null, bs = 0.12; const PV = [1.3, 1.6, 1.9, 1.1, 2.2], PE = [0.4, 0.9, 1.5, 2.3, 3.1];
      const C = [before, slot].map((sl) => { const o = []; for (let j = 0; j < 90; j++) { m.pose(m.slotAt(sl, tOn - j * 0.2), q0); o.push(q0.x, q0.z, sin(q0.yaw), cos(q0.yaw)); } return o; }); // both chairs, every 0.2 s back from the moment of sitting down
      opts.slice(0, 4).forEach(({ go }, rank) => { if (bs > 0.44) return; const dist = pick.map((o, i) => hypot(o.x - at[go[i]][0], o.z - at[go[i]][1])), place = dist.map((d, i) => dist.filter((e, k) => e > d || (e === d && k > i)).length);
        for (const gap of N > 1 ? [0, 0.6, 1] : [0]) for (const early of PE) for (const v of PV) { if (bs > 0.5) return; const t1 = place.map((k) => tOn - early - k * gap), t0 = dist.map((d, i) => t1[i] - d / v - 0.4), a = min(...t0), less = abs(v - 1.3) * 0.12 + early * 0.04 + gap * 0.03 + rank * 0.03; if (a < t + 0.02 || 0.62 - less <= bs) continue; let clear = 0.62;
          for (let j = min(89, floor((tOn - a) / 0.2)); j > 0 && clear - less > bs; j--) { const u = tOn - j * 0.2;
            for (let i = 0; i < N; i++) { const p = way(go, t1, t0, i, u); X[i * 2] = p.x; X[i * 2 + 1] = p.z; for (let k = 0; k < i; k++) clear = min(clear, hypot(p.x - X[k * 2], p.z - X[k * 2 + 1]) + (u > min(t1[i], t1[k]) - 0.6 ? 0.12 : 0)); if (u >= t0[i]) for (const q of still) clear = min(clear, hypot(p.x - q.x, p.z - q.z)); }
            for (let q = 0; q < 2; q++) { if (q && j < 6) continue; const D = C[q], e = j * 4, s = D[e + 2], k = D[e + 3]; for (let i = 0; i < N; i++) { const dx = X[i * 2] - D[e], dz = X[i * 2 + 1] - D[e + 1]; clear = min(clear, hypot(max(0, abs(dx * s - dz * k) - 0.35), max(0, abs(dx * k + dz * s) - W)) - 0.05); } } }
          if (clear - less > bs) { bs = clear - less; best = { t1, t0, go }; } } });
      return best;
    }
    // the player wants this seat: slide over, or step aside and take the next chair
    function shove(S, c, o, t) {
      const l = o.lq, taken = book.of(S.name, c.slot); let s = -1; for (let i = S.n - 1; i >= 0; i--) if (i !== S.his && taken[i] === undefined) { s = i; break; } unbook(o);
      if (s >= 0) { o.chair = { ...o.chair, seat: s }; book.take(S.name, c.slot, s, o); if (l.on) { begin(o, t, max(0.7, c.tOn - 0.15 - t)); } return; }
      o.chair = null; const k = c.who.indexOf(o); if (k >= 0) c.who.splice(k, 1); l.crew = null; if (!l.on) { l.st = 'wait'; return; }
      Object.assign(l, { st: 'join', col: 2, lat: 1.45, s: 0, goal: 0, v: 0, on: false, front: t }); o.mode = 'queue'; rejoin(o, S, t);
    }
    const begin = (o, t, T) => { const l = o.lq; l.on = true; l.t0 = t; l.T = T; l.x0 = o.x; l.z0 = o.z; l.h0 = o.yaw; l.vx = o.vx || 0; l.vz = o.vz || 0; l.bow = 0; l.ev = 0.6; if (l.crew && o.mode === 'board' && l.fresh) { l.fresh = false; l.vx = sin(o.yaw) * 0.9; l.vz = -cos(o.yaw) * 0.9; l.warp = 0.25; } else l.warp = 0; };
    const lag = (u, a) => (a ? (u < a ? (u * u) / (2 * a) : u - a / 2) / (1 - a / 2) : u);
    function seatXZ(S, d, seat) { S.m.pose(d, q0); const o = (seat - (S.n - 1) / 2) * PITCH, c = cos(q0.yaw), s = sin(q0.yaw); q0.x += c * o; q0.z += s * o; return q0; }

    // ---------- steps
    function stand(npc, S, dt, t) { // standing or shuffling in line
      const l = npc.lq, sk = npc.sk; if (l.px !== undefined && !l.crew && hypot(npc.x - l.px, npc.z - l.pz) > 0.5 + l.v * 0.8) { rejoin(npc, S, t); return; } // somebody moved him
      linePos(S, l.s, l.lat); aside(npc, l, dt); npc.x = l.px = lp.x + l.ax; npc.z = l.pz = lp.z + l.az; { const Y = lp.yaw + (npc.near ? 0.08 * sin(t * 0.13 + npc.seed) : 0); npc.yaw = dt < 0.3 && l.stood ? npc.yaw + wrap(Y - npc.yaw) * (1 - exp(-7 * dt)) : l.stood === undefined && l.st === 'wait' && l.t0 < t ? npc.yaw + wrap(Y - npc.yaw) * (1 - exp(-7 * min(dt, 0.3))) : Y; l.stood = 1; } npc.v = l.v; npc.vx = sin(npc.yaw) * l.v; npc.vz = -cos(npc.yaw) * l.v; npc.vy = 0;
      calm(sk, dt); ease(sk, 'wedge', 0, 5, dt); ease(sk, 'brake', 0, 5, dt); ease(sk, 'sit', 0, 8, dt); ease(sk, 'bar', 0, 8, dt); ease(sk, 'crouch', 0.04, 5, dt); sk.pole = l.v > 0.05 && npc.p.poles ? (l.step / 1.3) % 1 : 0;
      if (!npc.near) { npc.y = hAt(npc.x, npc.z); onFar(npc); return; }
      npc.y = surf(npc.x, npc.z).y; onSnow(npc, npc.x, npc.z, npc.yaw, sk.wedge, stride(l, l.v, dt)); let L = false, R = false; for (const o of S.Q) if (o !== npc && same(o, npc) && hypot(o.x - npc.x, o.z - npc.z) < 2.6) { if ((o.x - npc.x) * cos(npc.yaw) + (o.z - npc.z) * sin(npc.yaw) > 0) R = true; else L = true; }
      const q = idle(npc, t, false, L, R); let look = q.look; const near = t > npc.lq.t1 - 3 && l.crew; if (near) look = -0.8; greet(npc, t); ease(sk, 'look', gr.on ? gr.look : look, 5, dt); ease(sk, 'talk', gr.on ? 0 : q.talk, 6, dt); ease(sk, 'wave', gr.on ? gr.wave : 0, 6, dt); sk.nod = gr.on ? gr.nod : q.nod * abs(sin(t * 6)); }
    // make room when the player squeezes past
    function aside(npc, l, dt) { let ax = 0, az = 0; if (l.ax === undefined) l.ax = l.az = 0; if (npc.near && skier && skier.active && !(skier.chair && skier.chair.on)) { const e = skier.eye, dx = lp.x - e.x, dz = lp.z - e.z, d = hypot(dx, dz); if (d < 1.15 && abs(e.y - npc.y) < 3) { const k = min(0.6, 1.15 - d) / (d || 1); ax = d > 0.05 ? dx * k : cos(lp.yaw) * 0.6; az = d > 0.05 ? dz * k : sin(lp.yaw) * 0.6; } }
      if (ax || az || l.ax || l.az) { const k = 1 - exp(-4 * min(dt, 0.1)); l.ax += (ax - l.ax) * k; l.az += (az - l.az) * k; if (!ax && !az && hypot(l.ax, l.az) < 0.003) l.ax = l.az = 0; } }
    function onFar(npc) { const f = npc.feet, c = cos(npc.yaw) * 0.12, s = sin(npc.yaw) * 0.12; for (let i = 0; i < 2; i++) { const q = f[i], k = i * 2 - 1; q.x = npc.x + c * k; q.z = npc.z + s * k; q.y = npc.y; q.yaw = npc.yaw; q.pitch = q.roll = 0; } }
    // somebody looks up when the player comes close
    const gr = { on: false, look: 0, wave: 0, nod: 0 };
    function greet(npc, t) { gr.on = false; if (!skier || !skier.active) return; const e = skier.eye, dx = e.x - npc.x, dz = e.z - npc.z, d = hypot(dx, dz), l = npc.lq; if (d > 7 || abs(e.y - npc.y) > 6) { if (d > 12) l.met = 0; return; } if (!l.met) l.met = t + hash(npc.seed, 21) * 1.2; const u = t - l.met; if (u < 0 || u > 2.6 || hash(npc.seed, 22) > 0.6) return;
      const a = wrap(atan2(dx, -dz) - npc.yaw); if (abs(a) > 1.9) return; const k = smooth(0, 0.3, u) * smooth(2.6, 2.1, u); gr.on = true; gr.look = clamp(a, -1.25, 1.25) * k; gr.wave = hash(npc.seed, 23) < 0.3 ? k : 0; gr.nod = gr.wave ? 0 : k * abs(sin(u * 4)); }

    function queueStep(npc, dt, t) {
      let l = npc.lq; const T = liftOf(npc); if (!l || (l.S !== T && !l.crew)) { enter(npc, T, t); l = npc.lq; } const S = l.S; sync(S, t); l = npc.lq; if (!l) return;
      if (l.st === 'crew') { if (t >= l.go) { npc.mode = 'board'; begin(npc, t, max(0.05, l.t1 - t)); boardStep(npc, dt, t); return; } stand(npc, S, dt, t); return; }
      if (l.st === 'join') { l.t0 += givesWay(npc, S, dt); const k = (t - l.t0) / l.T; if (k >= 1) { l.st = 'wait'; l.v = l.s - l.goal > 0.5 ? l.ev : 0; settle(npc, S, t); stand(npc, S, dt, t); return; } linePos(S, l.s, l.lat); const Xe = lp.x, Ze = lp.z, Y = (l.ty = l.ty === undefined ? lp.yaw : l.ty + clamp(wrap(lp.yaw - l.ty), -0.6 * dt, 0.6 * dt)), p = joinPos(l, max(0, k), Xe, Ze, Y), top = max(4.5, hypot(l.vx, l.vz) * 1.05) * dt, go = hypot(p.x - npc.x, p.z - npc.z); if (go > top && dt > 0) { const f = 1 - top / go; l.t0 += dt * f * 0.8; joinPos(l, max(0, (t - l.t0) / l.T), Xe, Ze, Y); } move(npc, p.x, p.z, Y, smooth(0.75, 1, k), dt, l); return; }
      stand(npc, S, dt, t);
    }
    // two on their way in at once: the one behind eases off for a moment
    function givesWay(npc, S, dt) { const l = npc.lq; let w = 0; if (npc.near && (l.late || 0) < 5 && npc.v > 0.2) { const s = sin(npc.yaw), c = -cos(npc.yaw); for (const o of S.Q) if (o !== npc && o.mode === 'queue') { const dx = o.x - npc.x, dz = o.z - npc.z, d = hypot(dx, dz), f = dx * s + dz * c; if (d < 1.1 && (f > 0.15 || (f > -0.15 && o.i < npc.i))) w = max(w, smooth(1.1, 0.7, d)); } }
      l.brk = (l.brk || 0) + (w * 0.75 - (l.brk || 0)) * (1 - exp(-6 * dt)); if (l.brk < 0.003) return (l.brk = 0); const h = l.brk * dt; l.late = (l.late || 0) + h; return h; }
    const stride = (l, v, dt) => { l.amp = (l.amp || 0) + ((v > 2.2 ? 0 : min(1, v * 2)) - (l.amp || 0)) * (1 - exp(-6 * dt)); return 0.13 * sin(l.step * 5.2) * l.amp; };
    // sliding along a planned curve: face the way you go, plough when slowing down
    function move(npc, x, z, yaw1, k, dt, l) {
      const sk = npc.sk, vx = dt > 0 ? (x - npc.x) / dt : npc.vx, vz = dt > 0 ? (z - npc.z) / dt : npc.vz, v = hypot(vx, vz), a = dt > 0 ? (npc.v - v) / dt : 0; npc.x = x; npc.z = z; npc.vx = vx; npc.vz = vz; npc.v = v;
      const dir = v > 0.15 ? atan2(vx, -vz) : npc.yaw, back = abs(wrap(dir - yaw1)) > 2.2 && v < 1.2, to = back ? yaw1 : dir + wrap(yaw1 - dir) * k; let turn = wrap(to - npc.yaw); const r = 1 - exp(-(5 + v) * dt); turn = clamp(turn * r, -3.2 * dt, 3.2 * dt); npc.yaw += turn;
      calm(sk, dt); ease(sk, 'sit', 0, 8, dt); ease(sk, 'bar', 0, 8, dt); ease(sk, 'wedge', v > 0.6 && a > 0.4 ? 0.7 : 0, 4, dt); ease(sk, 'brake', a > 1.5 ? 0.6 : 0, 5, dt); ease(sk, 'crouch', 0.1, 4, dt); ease(sk, 'look', 0, 5, dt); ease(sk, 'talk', 0, 5, dt); ease(sk, 'wave', 0, 5, dt); sk.nod = 0; l.step += v * dt; sk.pole = v > 0.3 && v < 2 && npc.p.poles ? (l.step / 1.6) % 1 : 0;
      if (!npc.near) { npc.y = hAt(x, z); onFar(npc); return; } const g = surf(x, z).y; if (l.y0 !== undefined && l.t0 !== undefined) { l.dy = l.dy === undefined ? l.y0 - g : l.dy * exp(-5 * dt); if (abs(l.dy) > 0.6) l.dy = 0; } npc.y = g + (l.dy || 0); onSnow(npc, x, z, npc.yaw, sk.wedge, stride(l, v, dt), l.dy || 0);
    }
    function boardStep(npc, dt, t) {
      const l = npc.lq, c = npc.chair; if (!l || !c) { if (c && t >= c.tOn) { npc.mode = 'lift'; rideStep(npc, dt, t); return; } npc.mode = 'queue'; npc.lq = null; queueStep(npc, dt, t); return; }
      const S = l.S; sync(S, t); if (npc.mode !== 'board' || !npc.chair) { if (npc.mode === 'queue') queueStep(npc, dt, t); return; }
      if (t >= npc.chair.tOn) { S.loaded++; const k = S.Q.indexOf(npc); if (k >= 0) S.Q.splice(k, 1); npc.lq = null; npc.mode = 'lift'; npc.bark0 = 0; rideStep(npc, dt, t); return; }
      const k = clamp((t - l.t0) / l.T, 0, 1); seatXZ(S, S.load, npc.chair.seat); const X = q0.x, Z = q0.z, Y = q0.yaw, p = joinPos(l, lag(k, l.warp), X, Z, Y); move(npc, p.x, p.z, Y, smooth(0.35, 0.9, k), dt, l);
      const sk = npc.sk, w = smooth(npc.chair.tOn - 1.9, npc.chair.tOn - 1.1, t) * smooth(npc.chair.tOn + 0.1, npc.chair.tOn - 0.3, t); sk.look = -0.95 * w; ease(sk, 'crouch', 0.1 + 0.25 * smooth(npc.chair.tOn - 0.8, npc.chair.tOn, t), 8, dt); // look back for the chair, knees bent
    }

    // where a chair is at t, shared by everybody on it
    function chairPose(S, slot, t) { let c = S.chairs.get(slot); if (!c) S.chairs.set(slot, (c = { t: NaN, d: 0, x: 0, y: 0, z: 0, yaw: 0, s: 0, c: 0, vx: 0, vy: 0, vz: 0 })); if (c.t !== t) { const x0 = c.x, y0 = c.y, z0 = c.z, h = t - c.t; c.t = t; c.d = S.m.slotAt(slot, t); let at = c.d; const k = c.d - (S.load - A); if (k >= 0 && k < 2 * A) at = S.load + (k * k) / (4 * A); S.m.pose(at, c); c.s = sin(c.yaw); c.c = cos(c.yaw); if (h > 0 && h < 1) { c.vx = (c.x - x0) / h; c.vy = (c.y - y0) / h; c.vz = (c.z - z0) / h; } } return c; }
    const barAt = (S, d) => smooth(S.load + 9, S.load + 9 + S.m.speedAt(S.load + 10) * 1.6, d) * smooth(S.off - 14, S.off - 18, d);

    function rideStep(npc, dt, t) {
      const c = npc.chair, S = c && byName.get(c.lift); if (!S) { npc.mode = 'ski'; npc.chair = null; return; }
      if (c.tOn === undefined) { const d = S.m.slotAt(c.slot, t); c.tOff = t + S.m.timeTo(d, S.off); c.tOn = c.tOff - S.dur; if (d > S.off || d < S.load - A) { c.tOff = t; c.tOn = t - S.dur; } } // seated by somebody else
      if (!(t >= c.tOn - 0.001 && t < c.tOff)) { // off the top, or the clock was set
        if (t >= c.tOff && t - c.tOff < S.m.period) { off(npc, S, t); unloadStep(npc, dt, t); return; }
        const d = S.m.slotAt(c.slot, t); if (d < S.load + 1 || d > S.off - 1) { unbook(npc); npc.chair = null; npc.mode = 'queue'; npc.lq = null; enter(npc, S, t, true); return; } c.tOff = t + S.m.timeTo(d, S.off); c.tOn = c.tOff - S.dur; }
      const p = chairPose(S, c.slot, t), o = (c.seat - (S.n - 1) / 2) * PITCH, sk = npc.sk, x = p.x + p.c * o, z = p.z + p.s * o, k = p.d - (S.load - A), left = S.off - p.d, h = npc.p.h;
      npc.x = x; npc.z = z; npc.yaw = p.yaw; npc.vx = p.vx; npc.vy = p.vy; npc.vz = p.vz; npc.v = hypot(p.vx, p.vz); npc.seatY = p.y + SEAT; const hang = smooth(0, 1.6, k); npc.air = false; let y = p.y + SEAT - SITY;
      if (hang < 1) { const g = npc.near ? surf(x, z).y : hAt(x, z); y = mix(g, y, hang) + (h < 1.4 ? 0.12 * sin(PI * smooth(0.1, 1.5, k)) : 0); } npc.y = y; // small ones get a lift up from the person beside them
      const sit = smooth(0.1, 1.5, k) * (1 - 0.15 * smooth(5, 1, left)), bar = barAt(S, p.d), tips = smooth(12, 4, left);
      sk.sit = sit; sk.bar = bar; sk.edge = sk.carve = sk.skid = sk.brake = sk.wedge = sk.tuck = sk.pole = sk.skate = sk.lean = 0; sk.crouch = hang < 1 ? 0.35 * (1 - hang) : 0;
      let sw = 0, dang = 0.3;
      if (npc.near) { const r = book.row(S.name, c.slot) || [], L = r[c.seat - 1], R = r[c.seat + 1], q = idle(npc, t, true, L && typeof L === 'object', R && typeof R === 'object'); let look = q.look, wave = q.wave, talk = q.talk, nod = q.nod * abs(sin(t * 6));
        const mine = book.mine; if (mine && mine.slot === c.slot && mine.name === S.name && mine.seat !== c.seat) { const u = t - max(c.tOn, c.met || (c.met = t)) - 1.4 - 1.1 * hash(npc.seed, 31); if (u > 0 && u < 3.2) { const e = smooth(0, 0.35, u) * smooth(3.2, 2.7, u); look = (mine.seat > c.seat ? 1 : -1) * 1.15 * e; nod = e * max(0, sin((u - 0.7) * 5.5)) * (u < 1.9 ? 1 : 0); talk = u > 1.6 ? e : 0; wave = 0; if (!c.said && u > 0.7) { c.said = 1; if (!npc.bark) npc.bark = { kind: 'hey', t }; } } }
        if (left < 14 || k < 4) { look = k < 4 ? 0 : look * 0.2; talk = wave = 0; } if (dt < 0.3) { ease(sk, 'look', look, 5, dt); ease(sk, 'talk', talk, 6, dt); ease(sk, 'wave', wave, 6, dt); } else { sk.look = look; sk.talk = talk; sk.wave = wave; } sk.nod = nod; sw = q.swing * smooth(4, 9, k) * smooth(12, 16, left); }
      else { sk.look = sk.talk = sk.wave = sk.nod = 0; }
      hangLegs(npc, x, z, p.s, p.c, p.yaw, npc.seatY, hang, hang < 1 ? y - mix(G.y, npc.seatY - SITY, hang) : 0, bar, tips, sw, dang * (1 - tips), t);
    }
    // thigh along the seat, shin over its edge. Short thighs end on the cushion, and the shins stick out in front. hang 0..1 from the snow to the seat
    function hangLegs(npc, x, z, fx, c, yaw, top, hang, up, bar, tips, sw, dang, t) {
      const h = npc.p.h, kid = h < 1.4, leg = h / 1.75, knee = -0.12 + 0.43 * leg, out = smooth(0.24, 0.02, knee) * 1.25, a0 = 0.12 + out + 0.1 * tips, W = 0.13 * mix(0.75, 1, leg), ph = npc.seed % 7, fz = -c;
      if (hang < 1) onSnow(npc, x, z, yaw, npc.sk.wedge || 0, 0, up);
      for (let i = 0; i < 2; i++) { const f = npc.feet[i], s = i * 2 - 1, a = a0 + sw * 0.34 * sin(t * (kid ? 4.6 : 2.5) + ph + i * (kid ? PI : 2.2)) + dang * 0.04 * sin(t * 1.9 + ph + i * 2), F = knee + 0.47 * leg * sin(a), D = 0.09 * leg - 0.5 * leg * cos(a) + 0.03 * tips, X = x + c * s * W + fx * F, Z = z + fx * s * W + fz * F, Y = top + D, pit = -0.04 + 0.12 * bar + 0.22 * tips + 0.55 * out + (a - a0) * 0.8, w = yaw + s * 0.03;
        if (hang < 1) { f.x = mix(f.x, X, hang); f.z = mix(f.z, Z, hang); f.y = max(f.y, mix(f.y, Y, hang)); f.pitch = mix(f.pitch, pit, hang); f.yaw += wrap(w - f.yaw) * hang; f.roll = mix(f.roll, s * 0.04, hang); } else { f.x = X; f.y = Y; f.z = Z; f.pitch = pit; f.yaw = w; f.roll = s * 0.04; } }
    }

    function off(npc, S, t) { const c = npc.chair; unbook(npc); npc.mode = 'unload'; npc.lu = { S, t0: c.tOff, seat: c.seat, v0: S.m.speedAt(S.off), drop: 0 }; seatXZ(S, S.off, c.seat); npc.lu.drop = clamp(q0.y + SEAT - SITY - surf(q0.x, q0.z).y, -0.1, 1.2); npc.chair = null; }
    function unloadStep(npc, dt, t) {
      const w = npc.lu; if (!w) { npc.mode = 'ski'; return; } const S = w.S, E = S.exit[w.seat], r = S.slow ? 1.5 : 2.2, T = t - w.t0; if (T < -0.01) { w.t0 = t; }
      const kid = npc.p.h < 1.4, top = kid ? GLIDE * 0.93 : GLIDE, u = top * max(0, T) + ((w.v0 - top) * (1 - exp(-r * max(0, T)))) / r, v = top + (w.v0 - top) * exp(-r * max(0, T)), done = u >= E.len - v * min(dt, 0.05) * 1.01, i = clamp(u / 0.2, 0, E.n - 1.001), j = floor(i), f = i - j, D = E.D, o = j * 3;
      const x = mix(D[o], D[o + 3], f), z = mix(D[o + 1], D[o + 4], f), yaw = mix(D[o + 2], D[o + 5], f), k = smooth(0, 0.7, T), sk = npc.sk, g = surf(x, z), up = w.drop * (1 - k); npc.x = x; npc.z = z; npc.yaw = yaw; npc.v = v; npc.vx = sin(yaw) * v; npc.vz = -cos(yaw) * v; npc.vy = g.gx * npc.vx + g.gz * npc.vz; npc.y = g.y + up;
      sk.sit = 0.85 * (1 - smooth(0, 0.6, T)); sk.bar = 0; ease(sk, 'look', 0, 5, dt); ease(sk, 'talk', 0, 6, dt); ease(sk, 'wave', 0, 6, dt); sk.nod = 0; sk.crouch = 0.3 * smooth(0, 0.4, T) * smooth(1.6, 0.6, T) + 0.08; sk.wedge = kid ? 0.55 * smooth(0.5, 1.5, T) : 0; const bend = wrap(D[min(E.n - 1, j + 4) * 3 + 2] - yaw); ease(sk, 'edge', clamp(bend * 2.2, -0.5, 0.5), 6, dt);
      if (T < 0.7) hangLegs(npc, x, z, sin(yaw), cos(yaw), yaw, npc.y + SITY, 1 - k, up, 0, 1, 0, 0, t); else if (npc.near) onSnow(npc, x, z, yaw, sk.wedge, 0); else onFar(npc);
      if (done) { npc.lu = null; npc.mode = 'ski'; npc.route.lift = S.i; npc.route.run = null; npc.seatY = undefined; if (api.onUnload) api.onUnload(npc, S.i, t); }
    }

    // ---------- filling the hill at the start
    function seat(npcs, liftI, t, u) {
      const S = lifts[liftI]; if (!S || npcs.length > S.n) return false; const m = S.m, want = S.load + 3 + clamp(u, 0, 1) * (S.off - S.load - 8), c = m.nextChair(want, t);
      for (let j = 0; j < 12; j++) { const slot = (((c.i + (j & 1 ? 1 : -1) * ((j + 1) >> 1)) % m.n) + m.n) % m.n, d = m.slotAt(slot, t); if (d < S.load + 2.5 || d > S.off - 3) continue; const r = book.of(S.name, slot); if (r.some(Boolean)) continue;
        const big = npcs.filter((o) => o.p.h >= 1.4), small = npcs.filter((o) => o.p.h < 1.4), ord = []; // grown-ups between the kids
        while (big.length || small.length) { if (small.length) ord.push(small.pop()); if (big.length) ord.push(big.pop()); if (small.length && small.length > big.length) ord.push(small.pop()); }
        const room = S.n - ord.length, from = room ? floor(hash(ord[0].seed, 41) * (room + 1)) : 0, tOff = t + m.timeTo(d, S.off);
        ord.forEach((o, k) => { forget(o); o.lu = null; o.mode = 'lift'; o.fall = null; (o.route || (o.route = { run: null, s: 0, off: 0 })).lift = S.i; o.chair = { lift: S.name, slot, seat: from + k, tOn: tOff - S.dur, tOff }; book.take(S.name, slot, from + k, o); rideStep(o, 1, t); }); return true; }
      return false;
    }
    function seed(groups, t, rnd, share = 0.6) { // chairs in proportion to the number of them, busier lifts first
      const L = lifts.filter(Boolean), W = L.map((S) => (S.m.n / 2) * (0.7 + 0.6 * hash(S.i, 77))), sum = W.reduce((a, b) => a + b, 0), rest = [], n = Math.round(groups.length * share), cum = []; let a = 0; for (const w of W) cum.push((a += w / sum));
      groups.forEach((g, i) => { if (i >= n) { rest.push(g); return; } const v = (((i * 0.618034 + rnd() * 0.2) % 1) + 1) % 1, S = L[max(0, cum.findIndex((c) => v < c))], g1 = g.slice(); let ok = true;
        if (hash(i, 78) < 0.12) { for (const o of g1) { (o.route || (o.route = { run: null, s: 0, off: 0 })).lift = S.i; o.lu = null; enter(o, S, t, true); } return; }
        const u = rnd(); while (g1.length) { const part = g1.splice(0, S.n); ok = seat(part, S.i, t, u) || seat(part, S.i, t, rnd()); if (!ok) { rest.push(part.concat(g1)); break; } } });
      return rest;
    }

    const stepOf = { queue: queueStep, board: boardStep, lift: rideStep, unload: unloadStep };
    const api = { queueStep, boardStep, rideStep, unloadStep, book, lifts, seat, seed, onUnload: null,
      step(npc, dt, t) { const f = stepOf[npc.mode]; if (f) f(npc, dt, t); },
      tick(dt, t, sk, list) { if (sk) skier = sk; if (list) people = list; if (skier && book.mine && (!skier.active || skier.mode !== 'lift')) book.drop(); for (const S of lifts) if (S && S.Q.length) sync(S, t); },
      line(npc, i, t) { const S = lifts[i]; (npc.route || (npc.route = { run: null, s: 0, off: 0 })).lift = i; npc.lu = null; if (S) enter(npc, S, t, true); },
      leave(npc) { forget(npc); if (npc.chair) { unbook(npc); npc.chair = null; } npc.lu = null; },
      _pos: linePos,
      waiting: (i) => (lifts[i] ? lifts[i].Q.length : 0),
      bar: (i, slot, t) => (lifts[i] ? barAt(lifts[i], lifts[i].m.slotAt(slot, t)) : 0),
      stats(i, t) { const S = lifts[i], o = { name: S.name, chairs: 0, used: 0, riders: 0, line: S.Q.length, loaded: S.loaded }; for (let s = 0; s < S.m.n; s++) { const d = S.m.slotAt(s, t); if (d < S.load || d > S.off) continue; o.chairs++; const k = book.of(S.name, s).filter(Boolean).length; if (k) { o.used++; o.riders += k; } } return o; },
      join(npc, i) { forget(npc); if (npc.chair) { unbook(npc); npc.chair = null; } npc.lu = null; if (lifts[i]) (npc.route || (npc.route = { run: null, s: 0, off: 0 })).lift = i; }, // the next queueStep puts him in line
      forget(npc) { api.leave(npc); },
      reset() { for (const S of lifts) if (S) { for (const o of S.Q) o.lq = null; Object.assign(S, { Q: [], crews: [], t: NaN, loaded: 0, again: 0, lastOn: 0, hold: 0, came: 0, rushed: 0 }); } const m = book.mine; book.clear(); if (m) book.take(m.name, m.slot, m.seat, 'player'); } };
        return api;
  };
})();
