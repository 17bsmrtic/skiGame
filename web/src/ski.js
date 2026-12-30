// First-person walking, chairlift riding and skiing. Pure logic: no DOM, no WebGL, no randomness.
// Physics runs at a fixed 120 Hz and the picture is interpolated between the last two steps, so the
// path is the same at any frame rate. On the lift the rider is placed from the shared clock t with
// NV.liftMotion, the same formula the renderer draws chairs with, so the seat under you is always the one you see.
(() => {
  const NV = (window.NV = window.NV || {});
  const DT = 1 / 120, G = 9.81, PI = Math.PI, TAU = PI * 2;
  const { sin, cos, abs, hypot, exp, min, max, atan2, atan, floor, sign, sqrt } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k;
  const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const wrap = (a) => a - TAU * Math.round(a / TAU), near = (ref, a) => ref + wrap(a - ref); // a, on the same turn as ref
  const num = (v) => (Number.isFinite(v) ? v : 0);

  const T = { // tuning
    muGroomed: 0.03, muSnow: 0.04, muWoods: 0.09, muIce: 0.02, muPaved: 0.35, // glide friction by surface
    drag: 0.0076, dragTuck: 0.0037, dragEdge: 0.55,          // quadratic air drag, 1/m
    grip: 6.5, gripEdge: 11.5, gripStop: 8,  // sideways hold in m/s2: flat ski, full edge, hockey stop
    radius: 8, radiusV: 0.42,                // full-edge turn radius = radius + radiusV * speed
    edgeIn: 16, edgeOut: 19,                 // edging spring rates, 1/s
    wedge: 3.4, skate: 2.6, skateTop: 4.4, skateLong: 1.8, // m/s2, m/s2, m/s, m/s more once in rhythm
    hockeyFrom: 5.5, stick: 1,            // m/s; how many g the legs reach down with before the skis leave the snow
    crash: 6.5, walk: 1.6, run: 3.6,         // m/s
    eyeWalk: 1.68, eyeSki: 1.45, eyeTuck: 1.02, eyeSeat: 0.8, seat: -2.71, seatY: 0.72,
    fov: 1.13, fovFast: 1.35, reach: 9,
    fast: 22, dragFast: 0.0004,              // m/s, 1/m: chattering skis and flapping clothes hold you back on long steep pitches
    muGlade: 0.05, belt: 0.7,                // thinned woods; conveyor carpet, m/s
  };

  // Snowbird only (a map with bowls): deep snow, cliffs, decks to walk on, the tram and the tunnel. The two older mountains never enter these branches
  const P = { mu: 0.011, drag: 0.0015, w: 10, wide: 0.18, loose: 0.24, sink: 0.12, muRock: 0.1, land: 8.6, landSoft: 11, landRock: 6.5, fast: 0.0011 };

  NV.createSkier = function (world, engine, models) {
    const alpine = !!world.bowls, tram = alpine ? models.tram || (NV.createTram ? NV.createTram(world, engine, models) : null) : null, tunnel = alpine ? models.tunnel || (NV.createTunnel ? NV.createTunnel(world, engine, models) : null) : null;
    const SX = engine.W || 2000, SZ = engine.D || 2000, site = world.site || {}, dense = world.trails.length > 40; // map size in metres; a big mountain with long, crossing runs
    const hAt = engine.heightAt, clsAt = (x, z) => engine.cls[clamp(Math.round(z), 0, SZ - 1) * SX + clamp(Math.round(x), 0, SX - 1)];

    // ---------- the snow surface: heights averaged over about 1.2 m, with a matching slope
    const srf = { y: 0, gx: 0, gz: 0 }, belts = [];
    function surf(x, z) {
      const r = 1.2, a = hAt(x - r, z - r), b = hAt(x, z - r), c = hAt(x + r, z - r), d = hAt(x - r, z), e = hAt(x, z), f = hAt(x + r, z), g = hAt(x - r, z + r), h = hAt(x, z + r), i = hAt(x + r, z + r);
      srf.y = (4 * e + 2 * (b + d + f + h) + a + c + g + i) / 16;
      srf.gx = (c + 2 * f + i - a - 2 * d - g) / (8 * r); srf.gz = (g + 2 * h + i - a - 2 * b - c) / (8 * r);
      if (belts.length) srf.y += beltAt(x, z) * 0.24;
      if (room) { srf.y = room(x, z); srf.gx = srf.gz = 0; } else if (decks.length) { const d = deckAt(x, z); if (d > srf.y - 0.02) { srf.y = d; srf.gx = deck.gx; srf.gz = deck.gz; } }
      return srf;
    }
    // bridges and platforms: they carry you once your feet are at their height or above, so you can also go underneath
    let room = null; const deck = { gx: 0, gz: 0 }, decks = (models.decks || []).filter((d) => d && d.pts && d.pts.length > 2).map((d) => ({ p: d.pts, y: d.y, x0: min(...d.pts.map((q) => q[0])), x1: max(...d.pts.map((q) => q[0])), z0: min(...d.pts.map((q) => q[1])), z1: max(...d.pts.map((q) => q[1])) }));
    function deckAt(x, z) { let m = -1e9; for (const d of decks) if (x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1 && inPoly(x, z, d.p)) { const f = typeof d.y === 'function', y = f ? d.y(x, z) : d.y; if (y > m && s.y > y - 0.6) { m = y; deck.gx = f ? (d.y(x + 0.4, z) - d.y(x - 0.4, z)) / 0.8 : 0; deck.gz = f ? (d.y(x, z + 0.4) - d.y(x, z - 0.4)) / 0.8 : 0; if (!(abs(deck.gx) < 3 && abs(deck.gz) < 3)) deck.gx = deck.gz = 0; } } return m; }
    const under = (x, z) => (room ? room(x, z) : decks.length ? max(hAt(x, z), deckAt(x, z)) : hAt(x, z)); // what a boot or a ski stands on

    // ---------- things to bump into
    const CELL = 4, NC = Math.ceil(SX / CELL), ND = Math.ceil(SZ / CELL), tr = engine.trees, head = new Int32Array(NC * ND).fill(-1), next = new Int32Array(tr.length / 5);
    const cellX = (v) => clamp(floor(v / CELL), 0, NC - 1), cellZ = (v) => clamp(floor(v / CELL), 0, ND - 1);
    for (let i = 0; i < next.length; i++) { const k = cellZ(tr[i * 5 + 2]) * NC + cellX(tr[i * 5]); next[i] = head[k]; head[k] = i; }
    // posts [x, z, r] and polygons {p, x0, x1, z0, z1}, each listed in every 16 m cell it can be felt from
    const BIG = 16, NB = Math.ceil(SX / BIG), postIn = new Map(), polyIn = new Map(), NONE = [];
    const file = (m, o, x0, x1, z0, z1) => { for (let j = floor((z0 - 3.2) / BIG); j <= floor((z1 + 3.2) / BIG); j++) for (let i = floor((x0 - 3.2) / BIG); i <= floor((x1 + 3.2) / BIG); i++) { const k = j * NB + i; let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(o); } };
    const around = (m, x, z) => m.get(floor(z / BIG) * NB + floor(x / BIG)) || NONE;
    const addPost = (x, z, r) => file(postIn, [x, z, r], x - r, x + r, z - r, z + r);
    const inPoly = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
    const np = [0, 0, 0, 0, 0];
    const nearest = (x, z, p, closed) => { let m = 1e9; for (let i = 0; i < p.length - (closed ? 0 : 1); i++) { const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), px = a[0] + dx * k, pz = a[1] + dz * k, d = hypot(x - px, z - pz); if (d < m) { m = d; np[0] = px; np[1] = pz; np[3] = dx; np[4] = dz; } } np[2] = m; const l = hypot(np[3], np[4]) || 1; np[3] /= l; np[4] /= l; return m; };
    let feetY = null; const box = (p, line) => ({ p, line: !!line, x0: min(...p.map((q) => q[0])) - 1, x1: max(...p.map((q) => q[0])) + 1, z0: min(...p.map((q) => q[1])) - 1, z1: max(...p.map((q) => q[1])) + 1 });
    const addPoly = (p, line, y0, y1) => { const q = box(p, line); if (Number.isFinite(y0) || Number.isFinite(y1)) { q.lo = Number.isFinite(y0) ? y0 : -1e9; q.hi = Number.isFinite(y1) ? y1 : 1e9; } file(polyIn, q, q.x0, q.x1, q.z0, q.z1); };
    const chairs = world.lifts.filter((l) => l.type === 'chair_lift');
    const area = (p) => abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
    for (const b of world.buildings) { if (b.solid === false) continue; // two small footprints on lift terminals are raised drive housings: you ski under them
      if (!b.name && area(b.pts) < 60 && chairs.some((l) => [l.pts[0], l.pts[l.pts.length - 1]].some((t) => inPoly(t[0], t[1], b.pts) || nearest(t[0], t[1], b.pts, true) < 2.5))) continue;
      addPoly(b.pts);
      if (b.name === 'Main Lodge') addPoly([[945, 954], [940.1, 952.9], [935.9, 971.1], [957, 976], [958, 971], [942, 967]]); // its deck
    }
    const solids = models.solids || [], made = (kind) => solids.some((q) => q.kind === kind); // `line` marks an open one: a rope fence or a sign
    for (const q of solids) { // parked cars, snow guns, lift towers, hand-built places
      const p = Array.isArray(q) ? q : q.pts || q.p; if (p) { if (p.length > (q.line ? 1 : 2)) addPoly(p, q.line, q.y0, q.y1); } else if (q.r > 0) addPost(q.x, q.z, !q.kind && q.r <= 0.36 ? q.r * 0.6 : q.r); } // people stand close together but let you squeeze by

    // ---------- glades: woods thinned for skiing. Thin trunks, softer landings, snow that has been skied
    const glades = (world.glades || []).map((g) => ({ ...box(g.pts), name: g.name || '' })), gladeAt = (x, z) => { for (const g of glades) if (x > g.x0 && x < g.x1 && z > g.z0 && z < g.z1 && inPoly(x, z, g.p)) return g; return null; };
    const thin = new Uint8Array(next.length); if (glades.length) for (let i = 0; i < thin.length; i++) if (gladeAt(tr[i * 5], tr[i * 5 + 2])) thin[i] = 1;

    // ---------- conveyor carpets: stand on one, on foot or on skis, and it carries you up
    const belt = { on: 0, dx: 0, dz: 0 };
    for (const l of world.lifts) if (l.type === 'magic_carpet' && l.pts.length > 1) { const p = l.pts.slice(); if (hAt(...p[0]) > hAt(...p[p.length - 1])) p.reverse(); belts.push(box(p)); }
    function beltAt(x, z) { belt.on = 0; for (const b of belts) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) { const k = smooth(1, 0.4, nearest(x, z, b.p)); if (k > belt.on) { belt.on = k; belt.dx = np[3]; belt.dz = np[4]; } } return belt.on; }

    // ---------- the chairlifts
    const right2 = (d) => [-d[1], d[0]], unit = (a, b) => { const l = hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const rp = { x: 0, y: 0, z: 0, yaw: 0, fx: 0, fz: 0, vy: 0 }, rq = { ...rp };
    const ropeAt = (L, d, q) => { L.m.pose(d, q); q.fx = sin(q.yaw); q.fz = -cos(q.yaw); return q; }; // grip on the rope, d metres round the loop, and the way the chair faces
    let inward = 0; // metres from the outside seat toward the middle, when somebody else has the outside one
    const seatAt = (L, d, q) => { const out = L.out - inward; ropeAt(L, d, q); q.x -= q.fz * out; q.z += q.fx * out; q.vy = q.y + T.seat - T.seatY; return q; }; // the outside seat, so no one blocks the view. vy: the ground a seated rider seems to stand on
    const lifts = !NV.liftMotion ? [] : models.chairPaths.map((cp) => {
      const pts = cp.up, s = [0], m = NV.liftMotion(cp); for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
      const top = pts[pts.length - 1];
      const w = chairs.reduce((m, l) => { const d = (q) => min(...[q.pts[0], q.pts[q.pts.length - 1]].map((e) => hypot(e[0] - top[0], e[1] - top[2]))) + min(...[q.pts[0], q.pts[q.pts.length - 1]].map((e) => hypot(e[0] - pts[0][0], e[1] - pts[0][2]))); return d(l) < d(m) ? l : m; });
      const line = w.pts.map((q) => q.slice()); if (hAt(...line[0]) > hAt(...line[line.length - 1])) line.reverse();
      const n = line.length, d0 = unit(line[0], line[1]), d1 = unit(line[n - 2], line[n - 1]);
      if (!made('tower')) for (let i = 1; i < n - 1; i++) addPost(line[i][0], line[i][1], 0.55);
      if (!made('terminal')) for (const q of [[...line[0], 0.45], [line[0][0] + d0[0] * 4.2, line[0][1] + d0[1] * 4.2, 0.4], [...line[n - 1], 0.45], [line[n - 1][0] - d1[0] * 4.2, line[n - 1][1] - d1[1] * 4.2, 0.4]]) addPost(...q);
      const towers = line.slice(1, -1).map((q) => { let m = 1e9, at = 0; for (let i = 0; i < pts.length; i++) { const d = hypot(pts[i][0] - q[0], pts[i][2] - q[1]); if (d < m) { m = d; at = s[i]; } } return at; });
      const L = { name: cp.name || w.name, seats: +cp.seats || 2, m, len: m.len, v: m.line, line, d0, d1, towers, out: (((+cp.seats || 2) - 1) / 2) * 0.5, slow: m.detachable };
      L.arc0 = m.wheel.upStart; L.arc1 = m.wheel.upEnd; L.load = L.arc0 + (L.slow ? 2.5 : 0.9); L.off = L.arc1 - (L.slow ? 2 : 1); // a detachable crawls through its stations, so there is time to sit and to stand
      seatAt(L, L.load, rp); L.lx = rp.x; L.lz = rp.z; L.yaw0 = atan2(d0[0], -d0[1]);
      L.zone = L.off; while (L.zone > L.off - 12) { ropeAt(L, L.zone - 0.5, rp); if (rp.y - surf(rp.x, rp.z).y > 4.6) break; L.zone -= 0.5; }
      L.quick = m.upLen > 1000 ? 8 : 5; L.calm = max(24, (6 * L.v * L.quick) / 3.4); // hold-to-hurry, and how far from the top it eases off
      return L;
    });
    const lowest = lifts.length ? min(...lifts.map((l) => hAt(l.lx, l.lz))) : 0;
    // models without a list of solids: the little operator huts are found by their corner vertices
    if (!made('hut')) {
      const cand = []; for (const L of lifts) for (const e of [0, 1]) { const c = e ? L.line[L.line.length - 1] : L.line[0], d = e ? L.d1 : L.d0, q = right2(d), sg = e ? 1 : -1;
        for (const [w, u] of [[-5.6, -3], [5.6, -3], [-5.6, 4], [5.6, 4], [-7, -8], [7, -8]]) { const x = c[0] + d[0] * u * sg + q[0] * w, z = c[1] + d[1] * u * sg + q[1] * w; cand.push({ hit: 0, x, z, p: [[-1.2, -1], [1.2, -1], [1.2, 1], [-1.2, 1]].map(([a, b]) => [x + d[0] * a + q[0] * b, z + d[1] * a + q[1] * b]) }); } }
      const m = models.mesh.pos, by = new Map(); for (const c of cand) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const k = (floor(c.z / 2) + j) * 65536 + floor(c.x / 2) + i; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
      const seen = new Uint8Array(NC * ND); for (const c of cand) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) seen[cellZ(c.z + j * 4) * NC + cellX(c.x + i * 4)] = 1;
      if (cand.length) for (let i = 0; i < m.length; i += 3) if (seen[cellZ(m[i + 2]) * NC + cellX(m[i])]) for (const c of by.get(floor(m[i + 2] / 2) * 65536 + floor(m[i] / 2)) || NONE) if (abs(m[i] - c.x) < 1.8 && abs(m[i + 2] - c.z) < 1.8) c.p.forEach((q, k) => { if (abs(m[i] - q[0]) < 0.02 && abs(m[i + 2] - q[1]) < 0.02) c.hit |= 1 << k; });
      for (const c of cand) if (c.hit === 15) addPoly(c.p);
    }

    // clearance to the nearest solid thing, up to `far` (3 m at most)
    function clearance(x, z, far) {
      let m = far; const a = cellX(x - far), b = cellX(x + far), c = cellZ(z - far), d = cellZ(z + far);
      for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) for (let k = head[j * NC + i]; k >= 0; k = next[k]) m = min(m, hypot(tr[k * 5] - x, tr[k * 5 + 2] - z) - trunk(k));
      for (const p of around(postIn, x, z)) m = min(m, hypot(p[0] - x, p[1] - z) - p[2]);
      for (const p of around(polyIn, x, z)) if (x > p.x0 - far && x < p.x1 + far && z > p.z0 - far && z < p.z1 + far) m = min(m, !p.line && inPoly(x, z, p.p) ? 0 : nearest(x, z, p.p, !p.line));
      return max(0, m);
    }
    function trunk(k) { return thin[k] ? 0.1 + tr[k * 5 + 3] * 0.004 : 0.18 + tr[k * 5 + 3] * 0.007; }
    const snowy = (x, z) => { const c = clsAt(x, z); return c === 0 || c === 5; };

    // unload track of each lift: along the rope, straight past the wheel, then a gentle bend toward open snow
    for (const L of lifts) {
      const make = (bend, straight) => { const P = []; let x, z, h = atan2(L.d1[0], -L.d1[1]); const h0 = h, end = L.arc1 + straight + 7.5;
        for (let u = L.zone; u <= end + 0.05; u += 0.1) { if (u <= L.arc1) { seatAt(L, u, rp); const f = smooth(L.arc1, L.arc1 - 3, u); ropeAt(L, u, rq); x = mix(rq.x - L.d1[1] * L.out, rp.x, f); z = mix(rq.z + L.d1[0] * L.out, rp.z, f); P.push([x, z, near(h0, mix(h0, near(h0, atan2(rp.fx, -rp.fz)), f))]); } else { h = h0 + bend * smooth(L.arc1 + straight, end, u); x += sin(h) * 0.1; z -= cos(h) * 0.1; P.push([x, z, h]); } }
        return P; };
      let best = -1e9;
      for (const straight of [1, 3.5, 6]) for (let k = -8; k <= 8; k++) {
        const bend = (k * PI) / 12, P = make(bend, straight), [x, z, h] = P[P.length - 1]; let sc = -abs(bend) * (L.slow ? 4 : 1.5) - straight * 0.15 - (bend < -0.5 && straight < 3 ? 6 : 0), clear = 9;
        for (let i = Math.round((L.arc1 - L.zone) * 10); i < P.length; i += 4) clear = min(clear, clearance(P[i][0], P[i][1], 2.5)); if (clear < 0.9) sc -= 60;
        sc += min(clear, 2) * 2; let open = 0; for (let d = 1; d <= 34; d += 1.5) { const ax = x + sin(h) * d, az = z - cos(h) * d; if (clearance(ax, az, 3) < 1.6 || !snowy(ax, az)) break; open = d; }
        sc += open * 0.35; const ax = x + sin(h) * 14, az = z - cos(h) * 14; sc += clamp((hAt(x, z) - hAt(ax, az)) * 1.2, -4, 3.5); // toward a mild descent
        for (const t of world.trails) if (nearest(ax, az, t.pts) < 12) { sc += 3; break; }
        if (alpine) { sc = -abs(bend) * 0.8 - straight * 0.15 + min(clear, 2) * 2 - (clear < 0.9 ? 60 : 0) + (bend < -0.5 && straight < 3 ? -6 : 0); let y1 = hAt(x, z); for (let d = 3; d <= 72; d += 3) { const ax = x + sin(h) * d, az = z - cos(h) * d, y2 = hAt(ax, az), q = (y1 - y2) / 3, w = d < 40 ? 1 : 0.5; y1 = y2; sc -= (max(0, q - 0.33) * 14 + max(0, 0.015 - q) * 22) * w; if (clearance(ax, az, 3) < 1.6 || !snowy(ax, az)) sc -= d < 36 ? 2.5 : 0.6; } } // up on the ridges: the way off that stays gentle for the first seventy metres
        if (sc > best) { best = sc; L.exit = P; L.bend = bend; L.open = open; L.exitYaw = h; }
      }
    }

    if (alpine) lifts.forEach((l, i) => { models.chairPaths[i].exitYaw = l.exitYaw; }); // read by the crowd

    // ---------- state. Everything in `s` is stepped at 120 Hz and interpolated for display from `p`
    const s = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, h: 0, w: 0, edge: 0, edgeV: 0, brake: 0, wedge: 0, tuck: 0, crouch: 0, fall: 0, sit: 0, bar: 0, run: 0, skid: 0, carve: 0, mu: 0.03,
      cam: 0, camV: 0, bp: 0, bpV: 0, eh: 1.68, ehV: 0, knee: 0, kneeV: 0, roll: 0, rollV: 0, fo: 0, foV: 0, so: 0, soV: 0, fov: 1.13, fovV: 0, bump: 0, bumpV: 0, sway: 0, swayV: 0, tilt: 0, tiltV: 0, rum: 0, amp: 0, u: 0, uv: 0,
      pole: 0, skate: 0, walk: 0, fx0: 0, fz0: 0, fh0: 0, fl0: 0, fx1: 0, fz1: 0, fh1: 0, fl1: 0 };
    const KEYS = Object.keys(s), p = { ...s }, o = { ...s }, CYC = ['pole', 'skate', 'walk'];
    const sync = () => { for (const k of KEYS) p[k] = s[k]; };
    const spring = (k, target, w) => { const kv = k + 'V', d = s[k] - target, q = (s[kv] + w * d) * DT, e = exp(-w * DT); s[k] = target + (d + q) * e; s[kv] = (s[kv] - w * q) * e; }; // critically damped, exact
    const ease = (k, target, r) => { s[k] += (target - s[k]) * (1 - exp(-r * DT)); };

    let mode = 'walk', stage = '', skisOn = false, air = false, airT = 0, acc = 0, time = 0, lookY = 0, lookP = 0, idle = 9, held = false, hs = 0, lastSide = 1, fallT = 0, fallSide = 1, fallAmp = 1, fallMin = 3.4, knocked = false, safe = 0, stillT = 0, shot = 0;
    let L = null, slot = 0, pull = 0, lastPull = 0, rideD = 0, lastD = 0, guide = null, rideT = 0, towerI = 0, offRope = 0, runDrop = 0, trailT = 0, trailI = -1, skateT = 0, pastT = 0, pastS = 0, exitEase = 1, scoop = 0, clock = 0, booked = null, arrived = false, seatI = -1, seatIn = 0, wantIn = 0, skipped = 0;
    let pow = 0, sink = 0, ride = null, stuckT = 0; // deep snow under the skis 0..1, how far they are in, the tram or tunnel trip, pushing without moving
    const afoot = () => mode === 'walk' || mode === 'tram';
    const swing = [-1, -1], from = [{ x: 0, z: 0, h: 0 }, { x: 0, z: 0, h: 0 }], inp = { fwd: 0, right: 0, jump: false, sprint: false };
    const foot = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, down: true });
    const skier = { active: false, mode, eye: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: T.fov }, timeScale: 1,
      pose: { skisOn: false, speed: 0, heading: 0, edge: 0, carve: 0, skid: 0, brake: 0, wedge: 0, tuck: 0, crouch: 0, air: false, airTime: 0, pole: 0, skate: 0, walk: 0, run: 0, bar: 0, sit: 0, fall: 0, lean: 0, bump: 0 },
      at: { x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, dt: 0, t: 0 }, radius: 0.3, chair: null, safe: 0,
      feet: [foot(), foot()], spray: { amount: 0, side: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }, prompt: null, liftInfo: null,
      stats: { speed: 0, topSpeed: 0, vertical: 0, runs: 0, trail: '', airBest: 0 }, events: [], tuning: T, lifts, begin, step, trailhead, knock, nudge, end() { unbook(); skier.chair = null; skier.active = false; skier.timeScale = 1; } };
    engine.pushOut = (x, z, r, out, y) => { const keep = feetY; feetY = y === undefined ? null : y; const b = push(x, z, r); feetY = keep; out.x = hit.x; out.z = hit.z; out.nx = hit.nx; out.nz = hit.nz; return b; }; // the same trunks, posts and walls for everybody on the hill
    const emit = (type, force) => { if (skier.events.length > 63) skier.events.shift(); skier.events.push({ type, force: clamp(force, 0, 1) }); };
    // small leftovers when a mode hands over to another: shown as an offset that melts away
    const melt = { t: 1, eye: [0, 0, 0, 0, 0, 0], feet: [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]], want: false };

    const surfAt = (x, z) => { if (decks.length) s.y = 1e9; return surf(x, z).y; }, srfOf = (x, z) => surf(x, z);
    const kick = (v) => { s.kneeV -= v; };
    const speed = () => hypot(s.vx, s.vz);
    function setMode(m) {
      if (m === mode) return;
      if (m === 'walk' || m === 'tram') { s.cam += lookY; p.cam += lookY; lookY = 0; s.camV = p.camV = 0; swing[0] = swing[1] = -1; }
      if (afoot()) { lookY = 0; }
      mode = m; melt.want = true;
    }
    function setSkis(on) { if (skisOn === on) return; skisOn = on; emit(on ? 'skisOn' : 'skisOff', 0.6); kick(0.7); melt.want = true;
      if (!on) for (let i = 0; i < 2; i++) { const q = skier.feet[i]; s['fx' + i] = q.x; s['fz' + i] = q.z; s['fh' + i] = near(s.h, q.yaw); s['fl' + i] = 0; for (const k of ['fx', 'fz', 'fh', 'fl']) p[k + i] = s[k + i]; } }

    function place(x, z, yaw, m, skis) { // put the player down somewhere with everything at rest
      room = ride = null; pow = sink = stuckT = 0;
      const vel = KEYS.filter((k) => k.endsWith('V')); for (const k of vel) s[k] = 0;
      Object.assign(s, { x, z, y: surfAt(x, z), vx: 0, vy: 0, vz: 0, h: yaw, w: 0, edge: 0, brake: 0, wedge: 0, tuck: 0, crouch: 0, fall: 0, sit: 0, bar: 0, run: 0, skid: 0, carve: 0, cam: yaw, bp: 0, eh: skis ? T.eyeSki + 0.12 : T.eyeWalk, knee: 0, roll: 0, fo: 0.06, so: 0, fov: T.fov, bump: 0, sway: 0, tilt: 0, rum: 0, amp: 0, u: 0, uv: 0, mu: T.muSnow, pole: 0, skate: 0, walk: 0 });
      for (let i = 0; i < 2; i++) { s['fx' + i] = x + cos(yaw) * (i * 2 - 1) * 0.13; s['fz' + i] = z + sin(yaw) * (i * 2 - 1) * 0.13; s['fh' + i] = yaw; s['fl' + i] = 0; swing[i] = -1; }
      unbook(); seatIn = wantIn = 0; skier.chair = null; safe = 0; knocked = false; mode = m; skisOn = skis; air = false; airT = 0; L = null; stage = ''; guide = null; lookY = 0; lookP = 0; hs = 0; lastSide = fallSide = 1; shot = stillT = fallT = skateT = pastT = 0; held = false; runDrop = 0; melt.t = 1; melt.want = false; fresh = true; skier.timeScale = 1; sync(); acc = 0;
    }
    function safeSnow(x, z) { // nearest open snow with room around it
      let best = null, bs = 1e9; x = clamp(x, 20, SX - 20); z = clamp(z, 20, SZ - 20);
      for (let r = 0; r < 400 && !(best && r > bs); r += r < 12 ? 1 : 4) for (let a = 0, n = max(1, Math.round((TAU * r) / 3)); a < n; a++) { const q = (a / n) * TAU, X = x + sin(q) * r, Z = z - cos(q) * r; if (X < 15 || Z < 15 || X > SX - 16 || Z > SZ - 16 || !snowy(X, Z)) continue; const g = surf(X, Z), sl = hypot(g.gx, g.gz); if (sl > (alpine ? 0.72 : 0.5) || clearance(X, Z, 2.5) < 2.2) continue; const sc = r + sl * 4; if (sc < bs) { bs = sc; best = [X, Z]; } }
      return best || [x, z];
    }
    const across = (x, z, h) => { const g = surf(x, z); if (hypot(g.gx, g.gz) < 0.05) return h; const a = atan2(-g.gz, -g.gx), b = a + PI, open = (q) => { let d = 1; while (d < 12 && clearance(x + sin(q) * d, z - cos(q) * d, 1) > 0.8) d++; return d; }; // level line, on the side with more room
      const oa = open(a), ob = open(b); return near(h, abs(oa - ob) > 3 ? (oa > ob ? a : b) : abs(wrap(a - h)) < abs(wrap(b - h)) ? a : b); };

    // the start of a mapped trail (its name or its index): open snow near the upper end, facing down the run
    function trailhead(which) {
      const t = world.trails[which] || world.trails.find((q) => q.name === which); if (!t) return null;
      let p = t.pts; if (hAt(...p[0]) < hAt(...p[p.length - 1])) p = p.slice().reverse();
      const along = (d) => { for (let i = 1; i < p.length; i++) { const l = hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (d <= l || i === p.length - 1) { const k = min(1, d / (l || 1)); return [mix(p[i - 1][0], p[i][0], k), mix(p[i - 1][1], p[i][1], k)]; } d -= l; } return p[0]; };
      let best = null, bs = 1e9;
      for (let d = 0; d <= 72; d += 3) { const c = along(d), e = along(d + 14), h = atan2(e[0] - c[0], -(e[1] - c[1])); for (let w = -12; w <= 12; w += 2) { const x = c[0] + cos(h) * w, z = c[1] + sin(h) * w; if (!snowy(x, z)) continue;
          const g = surf(x, z), drop = -(g.gx * sin(h) - g.gz * cos(h)); let open = 0; const fall = hAt(...c) - hAt(...along(d + 22)); while (open < 14 && clearance(x + sin(h) * open, z - cos(h) * open, 2) > 1.1) open += 2; const sc = d * 0.5 + abs(w) * 1.5 + (drop < 0.02 ? 12 : 0) + clamp(1.5 - fall, 0, 3) * 12 + (14 - open) * 3 + (clearance(x, z, 2.5) < 2 ? 25 : 0); if (sc < bs) { bs = sc; best = { x, z, yaw: h }; } } }
      if (!best) { const [x, z] = safeSnow(...p[0]), e = along(20); best = { x, z, yaw: atan2(e[0] - x, -(e[1] - z)) }; }
      return best;
    }
    function begin(at) { // { x, z, yaw } | { base: name } | { trail: name or index } | nothing for the usual start
      const st = site.start || {}, W = lifts.find((l) => l.name === st.lift) || lifts[0];
      if (at && at.base) at = (site.bases || []).find((b) => b.name === at.base);
      if (at && at.trail !== undefined) at = trailhead(at.trail);
      if (!at && Number.isFinite(st.x)) at = st;
      let x, z, yaw;
      if (at) { x = clamp(num(at.x), 12, SX - 13); z = clamp(num(at.z), 12, SZ - 13); yaw = num(at.yaw); for (let i = 0; i < 40 && clearance(x, z, 1) < 0.5; i++) push(x, z, 0.6) && ((x = hit.x), (z = hit.z)); }
      else if (!W) [x, z, yaw] = [...safeSnow(SX / 2, SZ / 2), 0];
      else { const r = right2(W.d0), b = W.line[0]; let bs = 1e9; // behind the loading line, near the ideal spot
        const ix = b[0] - W.d0[0] * 15 + r[0] * 3.4, iz = b[1] - W.d0[1] * 15 + r[1] * 3.4;
        for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) { const X = ix + i, Z = iz + j, sc = hypot(i, j) + (snowy(X, Z) ? 0 : 12) + (clearance(X, Z, 2) < 1.8 ? 30 : 0); if (sc < bs) { bs = sc; x = X; z = Z; } }
        ropeAt(W, W.load + 12, rp); yaw = atan2(rp.x - x, -(rp.z - z)); }
      place(x, z, yaw, 'walk', false); s.bp = p.bp = 0.03; skier.active = true; skier.events.length = 0; time = 0;
      Object.assign(skier.stats, { speed: 0, topSpeed: 0, vertical: 0, runs: 0, trail: '', airBest: 0 }); trailI = -1; findTrail(); output(1, 0);
      return skier;
    }

    // ---------- collisions: push the point out and report the surface normal
    const hit = { x: 0, z: 0, nx: 0, nz: 0, n: 0, soft: 0 };
    function push(x, z, r, duck) { // duck: slip under ropes
      hit.n = hit.soft = 0; hit.nx = hit.nz = 0;
      for (let it = 0; it < 3; it++) { let any = false;
        const circle = (cx, cz, cr, soft) => { const dx = x - cx, dz = z - cz, d = hypot(dx, dz), R = cr + r; if (d >= R) return; const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0; x = cx + ux * R; z = cz + uz * R; hit.nx += ux; hit.nz += uz; hit.n++; any = true; if (soft) hit.soft = 1; };
        const a = cellX(x - 0.9), b = cellX(x + 0.9), c = cellZ(z - 0.9), d = cellZ(z + 0.9);
        for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) for (let k = head[j * NC + i]; k >= 0; k = next[k]) circle(tr[k * 5], tr[k * 5 + 2], trunk(k), thin[k]);
        for (const q of around(postIn, x, z)) if (abs(q[0] - x) < q[2] + 1.05 && abs(q[1] - z) < q[2] + 1.05) circle(q[0], q[1], q[2]);
        for (const q of around(polyIn, x, z)) { if ((duck && q.line && q.lo === undefined) || (q.lo !== undefined && feetY !== null && (feetY > q.hi || feetY < q.lo)) || x < q.x0 || x > q.x1 || z < q.z0 || z > q.z1) continue; const inside = !q.line && inPoly(x, z, q.p), dd = nearest(x, z, q.p, !q.line); if (!inside && dd >= r) continue;
          let ux = x - np[0], uz = z - np[1]; const l = hypot(ux, uz) || 1e-6; ux /= l; uz /= l; if (inside) { ux = -ux; uz = -uz; } x = np[0] + ux * (r + 0.001); z = np[1] + uz * (r + 0.001); hit.nx += ux; hit.nz += uz; hit.n++; any = true; if (q.line) hit.soft = 1; }
        if (!any) break; }
      hit.x = x; hit.z = z; const l = hypot(hit.nx, hit.nz); if (l > 1e-6) { hit.nx /= l; hit.nz /= l; }
      return hit.n > 0;
    }
    const EDGES = [['x', 'vx', SX], ['z', 'vz', SZ]];
    function collide(r, duck) { // returns the speed of the blow
      let blow = 0; if (room) return 0; feetY = s.y;
      if (push(s.x, s.z, r, duck)) { s.x = hit.x; s.z = hit.z; const vn = s.vx * hit.nx + s.vz * hit.nz; if (vn < 0) { blow = -vn; s.vx -= vn * hit.nx; s.vz -= vn * hit.nz; } }
      const E = 14; // soft edge of the world
      for (const [k, v, S] of EDGES) { const lo = E - s[k], hi = s[k] - (S - 1 - E); if (lo > 0) s[v] += (lo * 6 - min(0, s[v]) * 4) * DT; if (hi > 0) s[v] -= (hi * 6 + max(0, s[v]) * 4) * DT; if (s[k] < 6 || s[k] > S - 7) { s[k] = clamp(s[k], 6, S - 7); s[v] = 0; } }
      return blow;
    }

    // ---------- up and down: follow the snow, leave it over rolls, land again
    function vertical(stick, reach) {
      const g = surf(s.x, s.z), vyS = g.gx * s.vx + g.gz * s.vz, was = air; let blow = 0;
      if (skisOn && !air) s.kneeV -= clamp(vyS - s.vy, -0.12, 0.12) * 0.55; // legs give in the dips and float over the rolls
      s.vy -= G * (air ? 1 : stick) * DT; s.y += s.vy * DT;
      if (s.y <= g.y) { blow = max(0, vyS - s.vy); s.y = g.y; s.vy = vyS; air = false; } else if (s.y - g.y > reach) air = true;
      if (air) { airT += DT; }
      else if (was) { emit('land', blow / 6); kick(min(3.6, blow * 0.75)); if (skisOn && airT > skier.stats.airBest) skier.stats.airBest = airT; if (skisOn) { const k = 1 - min(0.12, blow * 0.015); s.vx *= k; s.vz *= k; } }
      if (!air && !was) airT = 0;
      return blow;
    }
    const surfaceFriction = (x, z) => { const c = clsAt(x, z); if (alpine) { if (room || (decks.length && deckAt(x, z) > hAt(x, z))) return 0.045; if (c === 7) return P.muRock; if (c === 6) return 0.05; if (c === 1) return 0.055; } if (c === 1 && glades.length && gladeAt(x, z)) return T.muGlade; return c === 5 ? T.muGroomed : c === 0 ? T.muSnow : c === 1 ? T.muWoods : c === 4 ? T.muIce : T.muPaved; };

    // ---------- deep snow and cliffs (Snowbird)
    // how soft it is: groomed runs 0, wind-packed ribs 0.4, sheltered powder 1. Patches some 40 m across, the same every time
    const h2 = (i, j) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    function softness(x, z) { const c = clsAt(x, z); if (c !== 0 && c !== 1) return 0; const u = x / 41, v = z / 41, i = floor(u), j = floor(v), a = smooth(0, 1, u - i), b = smooth(0, 1, v - j), n = mix(mix(h2(i, j), h2(i + 1, j), a), mix(h2(i, j + 1), h2(i + 1, j + 1), a), b); return c === 1 ? 0.75 + 0.25 * n : 0.4 + 0.6 * smooth(0.25, 0.65, n); }
    function powder() { const soft = mode === 'ski' && !air && !room && !(decks.length && deckAt(s.x, s.z) > -1e8) ? softness(s.x, s.z) : 0, v = speed(); pow += (soft - pow) * (1 - exp(-(air ? 2 : 5) * DT)); const deep = mode === 'fall' ? 0.13 * softness(s.x, s.z) : skisOn ? pow * P.sink * (1 - 0.6 * smooth(3, 13, v)) : 0; sink += ((air ? 0 : deep) - sink) * (1 - exp(-5 * DT)); }
    function touch(blow, wasAir, flew) { // the snow turns the speed instead of eating it; a hard landing is a wipeout
      if (!wasAir) blow -= G * T.stick * DT; if (blow <= 0) return false; const g = surf(s.x, s.z), D = 1 + g.gx * g.gx + g.gz * g.gz, k = wasAir ? 0.8 : 1; s.vx -= (g.gx * blow * k) / D; s.vz -= (g.gz * blow * k) / D; s.vy = g.gx * s.vx + g.gz * s.vz;
      const n = blow / sqrt(D), rock = clsAt(s.x, s.z) === 7; if (!wasAir || n < (rock ? P.landRock : mix(P.land, P.landSoft, softness(s.x, s.z))) || flew < 0.25) return false;
      emit('crash', n / 16); emit('fall', n / 14); setMode('fall'); fallT = 0; fallAmp = 1.15; fallMin = 3.4; knocked = false; fallSide = lastSide; hs = 0; held = false; s.vx *= 0.7; s.vz *= 0.7; kick(1.6); return true; }

    // ---------- on foot
    function walkStep() {
      const yaw = s.cam, auto = mode === 'tram' && ride.go ? tramLead() : null, f = auto ? 1 : inp.fwd, r = auto ? 0 : inp.right, l = max(1, hypot(f, r)), fast = auto ? auto.fast : inp.sprint;
      let wx = (sin(yaw) * f + cos(yaw) * r) / l, wz = (-cos(yaw) * f + sin(yaw) * r) / l; if (auto) { wx = auto.x; wz = auto.z; }
      const g = surf(s.x, s.z), want = hypot(wx, wz), climb = want > 0.01 ? (g.gx * wx + g.gz * wz) / want : 0, sp = (fast ? T.run : T.walk) * clamp(1 - max(0, climb) * 1.5 - max(0, -climb) * 0.4, 0.4, 1) * (f < 0 ? 0.75 : 1);
      if (!air) { const k = 1 - exp(-(want > 0.01 ? 8 : 11) * DT); s.vx += (wx * sp - s.vx) * k; s.vz += (wz * sp - s.vz) * k; if (want < 0.01 && speed() < 0.02) s.vx = s.vz = 0; }
      if (inp.jump && !held && !air && mode !== 'tram') { s.vy = max(0, s.vy) + 2.7; air = true; airT = 0; s.y += 0.001; emit('jump', 0.3); }
      held = inp.jump;
      s.x += s.vx * DT; s.z += s.vz * DT; if (!air && belts.length && beltAt(s.x, s.z) > 0.5) { const q = T.belt * DT; for (const k of ['x', 'fx0', 'fx1']) s[k] += belt.dx * q; for (const k of ['z', 'fz0', 'fz1']) s[k] += belt.dz * q; }
      if (mode === 'tram') tramWalls(); else collide(0.35, true); vertical(3, 0.3);
      const v = speed();
      // body turns toward where you look when you move, or when you look far round
      const d = wrap(yaw - s.h); s.h = near(s.h, s.h); if (v > 0.2) s.h += d * (1 - exp(-9 * DT)); else if (abs(d) > 0.7) s.h += (d - sign(d) * 0.7) * (1 - exp(-7 * DT));
      ease('run', clamp((v - 1.7) / 1.6, 0, 1), 6); ease('amp', air ? 0 : clamp(v / 1.4, 0, 1), 7);
      // feet: planted on the ground through each stance, swung to where the body is going to be
      const cycle = 0.9 + 0.42 * v, period = cycle / max(v, 0.3), old = s.walk;
      if (v > 0.25 && !air) s.walk = (s.walk + (v / cycle) * DT) % 1;
      for (let i = 0; i < 2; i++) { const side = i * 2 - 1, k = i ? '1' : '0', rx = s.x + cos(s.h) * side * 0.12, rz = s.z + sin(s.h) * side * 0.12;
        const lift = () => { swing[i] = 0; from[i].x = s['fx' + k]; from[i].z = s['fz' + k]; from[i].h = s['fh' + k]; };
        if (air) { const e = 1 - exp(-18 * DT); s['fx' + k] += (rx - s['fx' + k]) * e; s['fz' + k] += (rz - s['fz' + k]) * e; swing[i] = -1; ease('fl' + k, 0.05, 10); continue; }
        if (v > 0.25) { const start = i * 0.5; if (swing[i] < 0 && ((old <= start && s.walk > start) || (start === 0 && s.walk < old)) ) lift(); }
        else if (swing[i] < 0 && swing[1 - i] < 0 && (hypot(rx - s['fx' + k], rz - s['fz' + k]) > 0.16 || abs(wrap(s.h - s['fh' + k])) > 0.45)) lift();
        if (hypot(rx - s['fx' + k], rz - s['fz' + k]) > 1.3 && swing[i] < 0) lift(); // fell behind
        if (swing[i] >= 0) { swing[i] += DT / (v > 0.25 ? min(0.5, period * 0.42) : 0.3); const q = min(1, swing[i]), e = q * q * (3 - 2 * q), lead = v > 0.25 ? min(period * 0.27, 0.34) : 0, tx = rx + s.vx * lead, tz = rz + s.vz * lead;
          s['fx' + k] = mix(from[i].x, tx, e); s['fz' + k] = mix(from[i].z, tz, e); s['fh' + k] = from[i].h + wrap(s.h - from[i].h) * e; s['fl' + k] = sin(PI * q) * (0.09 + 0.1 * s.run);
          if (q >= 1) { swing[i] = -1; s['fl' + k] = 0; emit('step', 0.35 + 0.5 * s.run); kick(0.05 + 0.1 * s.run); } }
        else ease('fl' + k, 0, 30); }
      ease('edge', 0, 10); s.edgeV = 0; ease('tuck', 0, 6); ease('brake', 0, 8); ease('wedge', 0, 8); ease('crouch', 0, 8); ease('skid', 0, 8); ease('carve', 0, 8); s.pole = s.skate = 0; s.w = 0;
      spring('eh', T.eyeWalk, 7); spring('fo', 0.07, 8); spring('so', 0, 8); spring('roll', 0, 8);
      const gs = surf(s.x, s.z); spring('bp', clamp((gs.gx * sin(yaw) - gs.gz * cos(yaw)) * 0.3, -0.2, 0.2), 3); spring('fov', T.fov + 0.04 * s.run, 5);
    }

    // ---------- on skis
    function skiStep() {
      const g = surf(s.x, s.z), gx = g.gx, gz = g.gz, D = 1 + gx * gx + gz * gz, st = inp.right, on = !air;
      let v = speed(); const dir = v > 0.05 ? near(s.h, atan2(s.vx, -s.vz)) : s.h; let slip = v > 0.6 ? s.h - dir : 0;
      const back = sin(s.h) * s.vx - cos(s.h) * s.vz < -0.05;
      // how the legs are set
      const braking = inp.fwd < -0.2, steep = max(0, (G * hypot(gx, gz)) / D - 3.5); // beyond about 23 degrees a wedge no longer holds: turn across the hill sooner and bite harder
      if (braking && !hs && v > max(1.6, T.hockeyFrom - steep * 9) && !back) { const fall = near(dir, atan2(-gx, gz)), lean = abs(st) > 0.2 ? st : abs(slip) > 0.12 ? slip : abs(s.edge) > 0.15 ? s.edge : hypot(gx, gz) > 0.06 && abs(dir - fall) > 0.12 && abs(dir - fall) < 2 ? dir - fall : lastSide; hs = lastSide = sign(lean) || 1; }
      if (hs && (!braking || v < 0.5)) hs = 0;
      ease('brake', hs ? 1 : 0, hs ? 9 : 6); ease('wedge', braking && !hs && on ? 1 : 0, 7);
      ease('tuck', inp.fwd > 0 && !hs ? inp.fwd * smooth(4.6, 7.5, v) * (1 - 0.35 * abs(s.edge)) : 0, inp.fwd > 0 ? 3.2 : 5);
      const e = s.edge; spring('edge', hs ? hs * 0.85 : st, abs(st) > abs(e) && st * e >= 0 ? T.edgeIn : T.edgeOut);
      // a pole touch as the skis roll from one side to the other
      if (e * s.edge < 0 && abs(s.edgeV) > 1.5 && v > 4 && on && !hs && !shot) { shot = 1; s.pole = 0.001; emit('pole', 0.3); }
      ease('mu', surfaceFriction(s.x, s.z) + pow * P.mu, 6); const ice = clsAt(s.x, s.z) === 4 ? 0.4 : 1;

      // turning: the edged ski bends into an arc; when the snow cannot hold it, the tails wash out
      const E = s.edge * (0.72 + 0.28 * abs(s.edge)), fwdV = sin(s.h) * s.vx - cos(s.h) * s.vz;
      let want;
      if (air) want = s.w * 0.4 + st * 1.1;
      else if (hs) want = clamp((hs * 1.36 - slip) * 6.5, -4.6, 4.6);
      else { const R = (T.radius + T.radiusV * v) * (1 + 0.35 * s.tuck) * (1 - 0.3 * s.wedge) * (1 + P.wide * pow); want = (E * fwdV) / R + E * 1.7 * clamp(1 - v / 4.5, 0, 1) - 1.6 * clamp(slip, -1.2, 1.2) * smooth(1, 4, v); }
      s.w += (want - s.w) * (1 - exp(-(air ? 3 : pow > 0 ? mix(20, P.w, pow) : 20) * DT)); s.h += s.w * DT;

      if (on) {
        s.vx -= ((G * gx) / D) * DT; s.vz -= ((G * gz) / D) * DT;
        const fx = sin(s.h), fz = -cos(s.h), rx = cos(s.h), rz = sin(s.h); let vf = s.vx * fx + s.vz * fz, vr = s.vx * rx + s.vz * rz;
        // sideways hold
        const base = hs ? T.gripStop + steep * 0.9 : mix(T.grip, T.gripEdge, abs(s.edge)), hold = base * ice * (abs(vr) > 1.6 && !hs ? 0.85 : 1) * (hs ? 1 : 1 - P.loose * pow); const cut = clamp(vr, -hold * DT, hold * DT); vr -= cut;
        ease('skid', smooth(0.25, 4.5, abs(vr)), 14); ease('carve', abs(s.edge) * smooth(3, 8, v) * (1 - smooth(0.3, 2.5, abs(vr))), 9);
        // skating and poling
        let push = 0; const down0 = (-(gx * fx + gz * fz) * G) / D, top = T.skateTop + (dense ? T.skateLong : 0) * smooth(8, 15, skateT), go = inp.fwd > 0 && v < top && !hs; skateT = go ? min(15, skateT + DT) : max(0, skateT - DT * 2); // on a long flat you find your rhythm
        if (go) { const flat = v > 1.3 ? 'skate' : 'pole', other = flat === 'skate' ? 'pole' : 'skate', was = s[flat]; s[flat] = (was + DT * (flat === 'skate' ? 0.95 : 1.25)) % 1; if (s[flat] < was || was === 0 || (flat === 'skate' && was < 0.5 && s[flat] >= 0.5)) emit(flat, 0.5); s[other] = 0; shot = 0;
          const c = s[flat]; push = T.skate * inp.fwd * clamp((top - v) / 1.4, 0, 1) * (flat === 'skate' ? 0.55 + 0.9 * sin(TAU * c) ** 2 : 0.35 + 1.3 * sin(PI * min(1, c * 1.6)) ** 2); push += (s.mu * G + max(0, -down0)) * inp.fwd * clamp((1.2 - v) / 0.5, 0, 1); vf += push * DT; } // a slow shuffle works anywhere, even uphill or on tarmac
        else for (const k of CYC) if (k !== 'walk' && s[k] > 0) { s[k] += DT * (shot && k === 'pole' ? 2 : 1.4); if (s[k] >= 1) { s[k] = 0; if (k === 'pole') shot = 0; } }
        // glide friction, drag, wedge; edges stop you from running backwards
        const k = mix(T.drag, T.dragTuck, max(s.tuck, s.crouch * 0.4)); let dec = s.mu * G + k * v * v + T.dragFast * max(0, v - T.fast) * v * v + P.drag * pow * v * v + (alpine ? P.fast * max(0, hypot(v, s.vy) - 19) * v * v : 0) + T.dragEdge * abs(E) * smooth(1, 6, v) + s.wedge * T.wedge * smooth(0, 1, v + 0.4) * ice;
        if (!go && v < 1.6 && down0 > 0) dec += down0 * 0.4 * (1 - v / 1.6); // creep away gently
        if (vf < 0) dec += 6.5; const df = min(abs(vf), dec * DT); vf -= sign(vf) * df;
        s.vx = fx * vf + rx * vr; s.vz = fz * vf + rz * vr;
      } else { const k = exp(-(alpine ? T.dragTuck * hypot(v, s.vy) + P.fast * max(0, hypot(v, s.vy) - 19) * v : T.dragTuck * v) * DT); if (alpine) s.vy *= k; s.vx *= k; s.vz *= k; ease('skid', 0, 8); ease('carve', 0, 8); }

      if (on && belts.length && v < 3 && beltAt(s.x, s.z) > 0.5 && sin(s.h) * belt.dx - cos(s.h) * belt.dz > 0.5) { const q = 1 - exp(-25 * DT); s.vx += (belt.dx * T.belt - s.vx) * q; s.vz += (belt.dz * T.belt - s.vz) * q; }

      // crouch and pop
      ease('crouch', inp.jump ? 1 : 0, inp.jump ? 7 : 12);
      if (held && !inp.jump && on) { const c = s.crouch; s.vy += 1.5 + 1.9 * c; s.y += 0.002; air = true; airT = 0; emit('jump', 0.35 + 0.5 * c); s.kneeV += 1.2 + c; }
      held = inp.jump;

      const ox = s.vx, oz = s.vz; s.x += s.vx * DT; s.z += s.vz * DT; const y0 = s.y, blow = collide(0.4);
      if (blow > (hit.soft ? 8.5 : T.crash)) return tumble(blow, ox, oz); if (blow > 1.2) { emit('crash', blow / 14); kick(blow * 0.15); s.vx *= 0.9; s.vz *= 0.9; }
      if (hit.n && v < 4) { const ta = atan2(hit.nz, hit.nx), a = near(s.h, ta), b = near(s.h, ta + PI), c = abs(a - s.h) < abs(b - s.h) ? a : b; s.h += clamp(c - s.h, -1, 1) * (1 - exp(-3 * DT)); // leaning on something: the tips turn to slide past it
        if (dense && v < 1.5 && inp.fwd > 0 && (pastT += DT * 2) > 1.5) { if (!pastS) pastS = sign(cos(s.h - ta)) || 1; pastT = min(pastT, 4); s.vx += (hit.nz * pastS * 9 + hit.nx * 3) * DT; s.vz += (hit.nz * 3 - hit.nx * pastS * 9) * DT; } } // and pushing on works you round it
      if (pastT > 0) { pastT -= DT; if (pastT <= 0) pastS = 0; }
      if (alpine) { const was = air, flew = airT, b = vertical(T.stick, 0.06); if (touch(b, was, flew)) return; if (pow > 0.1 && on) s.kneeV += pow * smooth(4, 12, v) * 0.9 * sin(time * 5.1 + 0.02 * s.x) * DT; stuckT = v < 0.35 && inp.fwd > 0 ? stuckT + DT : 0; if (stuckT > 0 && v < 0.2 && stuckT > 2.5) { const g = surf(s.x, s.z), l = hypot(g.gx, g.gz) || 1, e = 3 * DT; s.vx += (sin(s.h) - (0.4 * g.gx) / l) * e; s.vz += (-cos(s.h) - (0.4 * g.gz) / l) * e; } }
      else vertical(T.stick, 0.06);
      const dy = y0 - s.y; if (dy > 0) { skier.stats.vertical += dy; runDrop += dy; }
      v = speed(); const v3 = hypot(v, s.vy); if (v3 > skier.stats.topSpeed) skier.stats.topSpeed = v3;
      if (runDrop > 30 && s.y < lowest + 12 && v < 3) { skier.stats.runs++; runDrop = 0; }
      stillT = v < 0.3 ? stillT + DT : 0;

      // the view: rides with the direction of travel, looks a little into the turn, never whips round
      const vd = v > 0.05 && !back ? near(s.h, atan2(s.vx, -s.vz)) : s.h; slip = s.h - vd; const mv = back ? 0 : smooth(0.8, 3, v);
      const aim = mix(s.h, vd + 0.3 * clamp(slip, -1.4, 1.4), mv) + (s.edge * 0.1 * smooth(3, 9, v) + (hs || air ? 0 : clamp(s.w, -1.2, 1.2) * 0.2)) * mv, gate = max(clamp(v / 2.5, 0, 1), min(1, abs(st)), max(0, inp.fwd)), t = near(s.cam, aim);
      spring('cam', s.cam + (t - s.cam) * gate, 8.5);
      const cx = sin(s.cam), cz = -cos(s.cam), gg = surf(s.x, s.z), along = gg.gx * cx + gg.gz * cz;
      spring('bp', (air ? s.vy / max(6, v) * 0.35 : clamp(atan(along) * 0.6, -0.35, 0.3)) - 0.05 - 0.03 * s.brake, air ? 2.5 : 5);
      const lat = air ? 0 : clamp((s.w * v) / 9.5, -1.15, 1.15) * (hs ? 0.35 : 1), slope = clamp(-(gg.gx * cos(s.cam) + gg.gz * sin(s.cam)), -0.4, 0.4); // carving force; the hill falling to one side
      spring('roll', 0.17 * sin(clamp(lat * 1.3, -PI / 2, PI / 2)) + slope * 0.06 - (hs ? hs * 0.05 * smooth(2, 8, v) : 0), 8); spring('so', lat * 0.16, 7);
      spring('eh', mix(T.eyeSki + 0.13 * (1 - smooth(0.5, 5, v)), T.eyeTuck, s.tuck) - 0.34 * s.crouch * (1 - 0.6 * s.tuck) - 0.1 * s.brake - 0.06 * s.wedge - 0.09 * abs(s.edge) * smooth(3, 9, v) + (air ? 0.05 : 0), 7.5);
      spring('fo', 0.1 + 0.32 * s.tuck + 0.12 * s.crouch - 0.05 * s.brake, 7); spring('fov', T.fov + (T.fovFast - T.fov) * smooth(5, 19, v), 3);
      ease('run', 0, 8); ease('amp', 0, 8);
    }

    // ---------- falls
    function tumble(blow, ox, oz) {
      emit('crash', blow / 15); emit('fall', blow / 15); setMode('fall'); fallT = 0; fallAmp = 1; fallMin = 3.4; knocked = false; fallSide = sign(ox * hit.nz - oz * hit.nx) || 1; hs = 0; air = false; s.vx = s.vx * 0.45 + hit.nx * blow * 0.22; s.vz = s.vz * 0.45 + hit.nz * blow * 0.22; kick(1.5); held = false;
    }
    // Somebody ran into you, or you into them. x, y, z: the change of velocity in m/s; force 0..1 how hard it looks; the same fall as hitting a tree, only softer for a soft hit
    function knock(q) {
      if (!skier.active || mode === 'lift' || mode === 'fall' || safe > 0 || room) return false;
      const ix = clamp(num(q.x), -14, 14), iz = clamp(num(q.z), -14, 14), iy = clamp(num(q.y), 0, 1.5), f = clamp(Number.isFinite(q.force) ? q.force : hypot(ix, iz) / 10, 0, 1), v = speed(), ox = v > 0.4 ? s.vx : sin(s.h), oz = v > 0.4 ? s.vz : -cos(s.h);
      emit('crash', 0.25 + 0.5 * f); emit('fall', 0.3 + 0.6 * f); setMode('fall'); fallT = 0; fallAmp = mix(0.55, 1.1, f); fallMin = mix(2.5, 3.4, f); knocked = true; fallSide = sign(ox * iz - oz * ix) || 1; hs = 0; held = false; s.run = s.amp = 0;
      s.vx = (s.vx + ix) * 0.6; s.vz = (s.vz + iz) * 0.6; s.vy += iy * 0.6; kick(0.7 + 0.8 * f); skier.who = q.who === undefined ? null : q.who; return true;
    }
    function nudge(dx, dz, dvx, dvz) { // a shoulder against yours: moved a little, still on your feet
      if (!skier.active || mode === 'lift' || room) return; dx = clamp(num(dx), -0.6, 0.6); dz = clamp(num(dz), -0.6, 0.6);
      s.x += dx; s.z += dz; if (push(s.x, s.z, 0.35, mode === 'walk')) { dx += hit.x - s.x; dz += hit.z - s.z; s.x = hit.x; s.z = hit.z; } p.x += dx; p.z += dz; skier.at.x += dx; skier.at.z += dz; s.vx += num(dvx); s.vz += num(dvz);
    }
    function fallStep() {
      fallT += DT; const v = speed(), g = surf(s.x, s.z), steep = alpine ? 1 + g.gx * g.gx + g.gz * g.gz : 1, rock = alpine && clsAt(s.x, s.z) === 7; s.vx -= ((G * g.gx) / steep) * DT; s.vz -= ((G * g.gz) / steep) * DT; const k = max(0, 1 - (((alpine ? (air ? 0 : rock ? 1.2 : 4.2 + 2.6 * smooth(2, 7, fallT)) : 5.5) + (knocked ? 9 * smooth(1.8, 4, fallT) : 0)) * DT) / max(v, 1e-3)); s.vx *= k; s.vz *= k; s.x += s.vx * DT; s.z += s.vz * DT; collide(0.45); const y0 = s.y; if (alpine) { const b = vertical(1.5, 0.15) - 1.6 * G * DT; if (b > 0) { const g2 = surf(s.x, s.z), D = 1 + g2.gx * g2.gx + g2.gz * g2.gz; s.vx -= (g2.gx * b * 0.6) / D; s.vz -= (g2.gz * b * 0.6) / D; } if (y0 > s.y) { skier.stats.vertical += y0 - s.y; runDrop += y0 - s.y; } } else vertical(1.5, 0.15);
      ease('fall', 1, 6); for (const q of ['tuck', 'crouch', 'brake', 'wedge', 'carve']) ease(q, 0, 8); ease('edge', 0, 8); s.edgeV = 0; s.pole = s.skate = 0; ease('skid', v > 0.5 ? 0.7 : 0, 8); s.w *= exp(-3 * DT); s.h += (s.w + fallSide * 1.6 * exp(-2.2 * fallT)) * DT;
      const a = exp(-2.3 * fallT) * fallAmp; spring('eh', 0.55, 7); spring('fo', 0.25, 6); spring('so', fallSide * 0.2, 6); spring('roll', fallSide * (0.95 + 0.55 * a * sin(9 * fallT)), 7); spring('bp', -0.12 - 0.5 * a * sin(7 * fallT + 0.5), 7); let see = s.h; const o = knocked ? skier.who : null; if (o && Number.isFinite(o.x) && fallT > 0.35 && hypot(o.x - s.x, o.z - s.z) < 14) see = atan2(o.x - s.x, -(o.z - s.z)); // on the snow you look for the one you ran into
      spring('cam', near(s.cam, see), 3); spring('fov', T.fov, 4);
      if (alpine && ((rock && fallT > 9) || fallT > 25)) { const [x, z] = safeSnow(s.x, s.z), w = skisOn; place(x, z, across(x, z, s.cam), w ? 'ski' : 'walk', w); safe = 2; return; } // nobody is left lying on a cliff
      if (fallT > fallMin && speed() < 0.6 && !(rock && fallT < 9)) standUp();
    }
    function standUp() { safe = 2; knocked = false; setMode(skisOn ? 'ski' : 'walk'); s.vx = s.vz = 0; s.w = 0; s.h = across(s.x, s.z, s.h);
      if (!skisOn) for (let i = 0; i < 2; i++) { const sd = i * 2 - 1; s['fx' + i] = s.x + cos(s.h) * sd * 0.13; s['fz' + i] = s.z + sin(s.h) * sd * 0.13; s['fh' + i] = s.h; s['fl' + i] = 0; }
      sync(); stillT = 0; }

    // ---------- the lift
    function nearLift() { let b = null, m = T.reach; for (const l of lifts) { const d = hypot(s.x - l.lx, s.z - l.lz); if (d < m) { m = d; b = l; } } return b; }
    function startLift(l) {
      L = l; const on = skisOn; setMode('lift'); if (!on) setSkis(true); stage = 'guide'; hs = 0; const d = hypot(s.x - l.lx, s.z - l.lz), t = clamp(0.8 + d / 3.6, 1, 3.2);
      guide = { x: s.x, z: s.z, vx: s.vx * t, vz: s.vz * t, h: s.h, y: s.y, k: 0, T: t }; scoop = 0; pull = lastPull = 0; exitEase = 1; rideT = 0; air = false; held = false; guide.b = guide.px = guide.pz = 0; slot = null; arrived = false; seatIn = wantIn = 0; skipped = 0;
      for (let j = 0; j < 27; j++) { const b = (j & 1 ? -1 : 1) * ((j + 1) >> 1) * 0.4; let c = 9; for (let k = 0.08; k < 0.99; k += 0.04) { guidePos(k, b); c = min(c, clearance(gp.x, gp.z, 1)); } if (c > 0.5) { guide.b = b; break; } } // bow round the lift mast if it is in the way
      if (runDrop > 30) skier.stats.runs++; runDrop = 0; if (book()) reserve(L.load - A - 0.8, clock + t); // hold a seat before anybody else does
    }
    const gp = { x: 0, z: 0 };
    function guidePos(k, b) { const k2 = k * k, k3 = k2 * k, a = 2 * k3 - 3 * k2 + 1, v = k3 - 2 * k2 + k, dx = L.lx - guide.x, dz = L.lz - guide.z, l = hypot(dx, dz) || 1, w = b * sin(PI * k) ** 2; gp.x = a * guide.x + v * guide.vx + (1 - a) * L.lx - (dz / l) * w; gp.z = a * guide.z + v * guide.vz + (1 - a) * L.lz + (dx / l) * w; }
    const wrapD = (d) => d - L.len * Math.round(d / L.len), chairD = (t, by) => by + wrapD(L.m.slotAt(slot, t) - by); // where our chair is, on the lap nearest to `by`
    const pickSlot = (t, d) => { slot = L.m.nextChair(d, t).i; };
    // Seats are shared with everybody else through NV.seatBook: seat 0 is the left one, the last is the right (outside) one, 0.5 m apart. Without a book the whole hill is yours
    const book = () => (NV.seatBook && NV.seatBook.free && NV.seatBook.take ? NV.seatBook : null);
    function unbook() { if (booked && NV.seatBook && NV.seatBook.release) NV.seatBook.release(booked.lift, booked.slot, booked.seat, 'player'); booked = null; }
    function reserve(d, t) { // the next chair to reach d at clock t with a free seat, the outside one if possible
      pickSlot(t, d); skipped = 0; seatI = L.seats - 1; unbook(); const B = book(), n = L.m.n;
      if (B) { const first = slot; let ok = false;
        for (let k = 0; k < min(16, max(1, n >> 1)) && !ok; k++) { const i = (first - k + n) % n; for (let q = L.seats - 1; q >= 0 && !ok; q--) if (B.free(L.name, i, q)) { slot = i; seatI = q; skipped = k; ok = true; } }
        if (ok) { B.take(L.name, slot, seatI, 'player'); booked = { lift: L.name, slot, seat: seatI }; } }
      wantIn = (L.seats - 1 - seatI) * 0.5; skier.chair = { lift: L.name, slot, seat: seatI, on: false };
    }
    const A = 0.5; // the seat scoops you up over 2A metres of chair travel
    function liftFrame(dt, t) { // exact placement for this frame; the springs run in liftStep
      if (stage === 'guide') return;
      inward = seatIn;
      const base = surf(L.lx, L.lz).y;
      if (stage === 'wait') { const ready = L.load - A - 0.8; if (slot === null || (!arrived && chairD(t, L.load) > ready)) reserve(ready, t); arrived = true; const d = chairD(t, L.load); if (d > L.load + 4 || (d < ready && L.m.timeTo(L.m.slotAt(slot, t), ready) > L.m.headway * (1.5 + skipped))) reserve(ready, t); if (seatIn !== wantIn) { seatIn += (wantIn - seatIn) * (1 - exp(-dt * 3)); if (abs(seatIn - wantIn) < 0.002) seatIn = wantIn; } rideD = lastD = chairD(t, L.load);
        if (rideD < L.load - A) { s.x = L.lx; s.z = L.lz; s.y = base; if (seatIn) { s.x -= cos(L.yaw0) * seatIn; s.z -= sin(L.yaw0) * seatIn; s.y = surf(s.x, s.z).y; } inward = 0; return; }
        skier.chair.on = true;
        stage = 'ride'; emit('load', 0.8); kick(1.1); s.swayV -= 0.13; rideT = 0; towerI = 0; while (towerI < L.towers.length && L.towers[towerI] < rideD) towerI++; }
      if (stage === 'ride') {
        let d = chairD(t, lastD); if (abs(d - lastD) > 9) { reserve(lastD, t); skier.chair.on = true; d = chairD(t, lastD); } // the clock was reset
        const v0 = L.m.speedAt(lastD), v1 = L.m.speedAt(clamp(d, 0, L.len)); if (d > lastD && L.slow) { const a = clamp(((v1 - v0) * v1) / (d - lastD), -1.6, 1.6); pull += (a - pull) * (1 - exp(-dt * 5)); s.swayV -= (pull - lastPull) * 0.09; lastPull = pull; } // the chair hangs back as the grip takes the line, and swings forward as it lets go
        lastD = d; rideD = clamp(d, 0, L.len); rideT += dt; const k = rideD - (L.load - A), at = k < 2 * A ? L.load + (k * k) / (4 * A) : rideD; // eased up to chair speed
        seatAt(L, at, rp); scoop = smooth(0, 1.6, k); s.x = rp.x; s.z = rp.z; s.y = mix(surf(rp.x, rp.z).y, rp.vy, scoop); s.h = near(s.h, atan2(rp.fx, -rp.fz));
        while (towerI < L.towers.length && rideD >= L.towers[towerI]) { towerI++; emit('tower', 0.6); s.rum = 1; s.swayV += 0.05 * (towerI % 2 ? 1 : -1); s.tiltV += 0.03; }
        if (rideD >= L.off) startUnload(dt);
      }
      inward = 0;
    }
    function startUnload(dt) { stage = 'unload'; unbook(); skier.chair = null; s.u = rideD; s.uv = L.m.speedAt(rideD) * clamp(skier.timeScale, 1, 1.6); exitEase = 0; emit('unload', 0.7); kick(-0.5); guide = { drop: s.y - surf(s.x, s.z).y }; for (const k of KEYS) if (k !== 'bar') p[k] = s[k]; }
    const track = (u) => { const P = L.exit, i = clamp((u - L.zone) * 10, 0, P.length - 1.001), j = floor(i), f = i - j, a = P[j], b = P[j + 1]; return [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], near(a[2], b[2]), f)]; };
    function liftStep() {
      const dir = atan2(L.d0[0], -L.d0[1]); let eye = T.eyeSeat + T.seatY, glance = 0, bp = 0.02;
      if (stage === 'guide') {
        guide.k = min(1, guide.k + DT / guide.T); const k = guide.k, x0 = s.x, z0 = s.z; guidePos(k, guide.b); let { x, z } = gp; const f = push(x, z, 0.4, true) ? 1 - smooth(0.85, 1, k) : 0, e = 1 - exp(-12 * DT); guide.px += ((f ? hit.x - x : 0) * f - guide.px) * e; guide.pz += ((f ? hit.z - z : 0) * f - guide.pz) * e; x += guide.px; z += guide.pz;
        s.x = x; s.z = z; s.vx = (x - x0) / DT; s.vz = (z - z0) / DT; const y = surf(x, z).y; s.y = mix(guide.y + (y - surf(guide.x, guide.z).y), y, smooth(0, 0.5, k)); s.h = guide.h + wrap(dir - guide.h) * smooth(0, 1, k); eye = T.eyeSki + 0.1; ease('mu', T.muSnow, 5);
        if (k >= 1) { stage = 'wait'; if (!booked) slot = null; s.vx = s.vz = 0; }
      } else if (stage === 'wait') { eye = T.eyeSki + 0.08 - 0.12 * smooth(L.load - 3.2, L.load - A, rideD); const q = ((L.load - rideD) * 2.3) / L.m.speedAt(L.load); if (idle > 0.6) glance = -0.75 * smooth(6.5, 4, q) * smooth(1, 2.2, q); }
      else if (stage === 'ride') { const left = L.off - rideD; ease('sit', 1, 6); ease('bar', rideD > L.load + 9 && left > 16 ? 1 : 0, 2.6); if (left < 5) { ease('sit', 0.85, 4); eye += 0.05; } bp += 0.045 * pull; }
      else { // unload: stand, let the chair push you off, glide clear
        exitEase = min(1, exitEase + DT / 0.7); const k = smooth(0, 1, exitEase), len = L.zone + (L.exit.length - 1) / 10; s.uv += (3 - s.uv) * (1 - exp(-(L.slow ? 1.5 : 2.2) * DT)); s.u = min(len, s.u + s.uv * DT); let [x, z, h] = track(s.u); s.vx = sin(h) * s.uv; s.vz = -cos(h) * s.uv; if (seatIn) { const q = seatIn * (1 - smooth(L.off, L.arc1 + 2, s.u)); x -= cos(h) * q; z -= sin(h) * q; } const g = surf(x, z); s.x = x; s.z = z; s.y = g.y + guide.drop * (1 - k); s.h = near(s.h, h); ease('sit', 0, 7); ease('bar', 0, 6); eye = T.eyeSki + 0.08 * (1 - k); ease('mu', surfaceFriction(x, z), 6);
        if (s.u >= len - s.uv * DT * 1.01) { s.vy = g.gx * s.vx + g.gz * s.vz; s.w = 0; stillT = 0; stage = ''; L = null; skier.liftInfo = null; mode = 'ski'; seatIn = wantIn = 0; safe = 1.5; melt.want = true; }
      }
      for (const q of ['tuck', 'crouch', 'brake', 'wedge', 'skid', 'carve', 'run', 'amp']) ease(q, 0, 6); ease('edge', 0, 8); s.edgeV = 0; s.skate = 0; s.pole = 0;
      spring('cam', near(s.cam, s.h) + glance, stage === 'wait' ? 4 : 6); spring('eh', eye, stage === 'ride' ? 6 : 7); spring('fo', stage === 'ride' ? 0.03 - 0.03 * pull : 0.1, 6); spring('so', 0, 6); spring('fov', T.fov, 4); spring('bp', bp, 3);
      const quiet = 0.006 * sin(time * 0.83) + 0.005 * sin(time * 1.31 + 1); spring('roll', stage === 'ride' ? quiet + s.tilt : 0, 7);
    }
    function pendulums() { // the hanging chair: slow, lightly damped
      s.swayV += (-3.6 * s.sway - 0.42 * s.swayV) * DT; s.sway += s.swayV * DT; s.tiltV += (-4.4 * s.tilt - 0.5 * s.tiltV) * DT; s.tilt += s.tiltV * DT; if (mode !== 'lift' || stage !== 'ride') { const k = exp(-5 * DT); s.sway *= k; s.swayV *= k; s.tilt *= k; s.tiltV *= k; }
      s.rum *= exp(-2.6 * DT);
      s.kneeV += (-140 * s.knee - 17 * s.kneeV) * DT; s.knee = clamp(s.knee + s.kneeV * DT, -0.42, 0.14); // legs as a spring
      const b = mode === 'ski' && !air ? clamp((hAt(s.x + sin(s.h) * 0.5, s.z - cos(s.h) * 0.5) + hAt(s.x - sin(s.h) * 0.5, s.z + cos(s.h) * 0.5)) / 2 - surf(s.x, s.z).y, -0.12, 0.12) : 0; spring('bump', b, 22);
    }

    const segT = world.trails.map((t) => box(t.pts)), WIDE = dense ? 30 : 18, FAR = WIDE + 5; let nextT = -1, nextN = 0, inGlade = false;
    // the many runs of a big mountain are looked up in 64 m squares; bowls have an outline
    const TC = 64, TW = Math.ceil(SX / TC), runsIn = new Map(), bowls = alpine ? world.bowls.map((b) => ({ ...box(b.pts), name: b.name || '' })) : [], bowlAt = (x, z) => { for (const g of bowls) if (x > g.x0 && x < g.x1 && z > g.z0 && z < g.z1 && inPoly(x, z, g.p)) return g.name; return ''; }, near22 = (i) => (world.trails[i].half || 11) + 12;
    if (alpine) segT.forEach((q, i) => { if (!world.trails[i].name) return; const R = near22(i) + 6; for (let k = 1; k < q.p.length; k++) { const a = q.p[k - 1], b = q.p[k]; for (let j = floor((min(a[1], b[1]) - R) / TC); j <= floor((max(a[1], b[1]) + R) / TC); j++) for (let c = floor((min(a[0], b[0]) - R) / TC); c <= floor((max(a[0], b[0]) + R) / TC); c++) { const id = j * TW + c; let l = runsIn.get(id); if (!l) runsIn.set(id, (l = [])); if (!l.length || l[l.length - 1] !== i) l.push(i); } } });
    function findRun() {
      const v = speed(), going = v > 2 && mode === 'ski', here = runsIn.get(floor(s.z / TC) * TW + floor(s.x / TC)) || NONE; let bi = -1, bd = 1e9; if (mode === 'lift' || room) { trailI = -1; skier.stats.trail = ''; return; }
      for (const i of here) { const d0 = nearest(s.x, s.z, segT[i].p), same = trailI >= 0 && world.trails[i].name === world.trails[trailI].name; if (d0 > near22(i) + (same ? 5 : 0)) continue; const d = d0 + (going ? 9 * (1 - abs(np[3] * s.vx + np[4] * s.vz) / v) : 0) - (same ? 5 : 0); if (d < bd) { bd = d; bi = i; } }
      if (going && trailI >= 0 && bi !== trailI && nextN < 2) { nextN = nextT === bi ? nextN + 1 : 0; nextT = bi; if (nextN < 2) return; }
      nextN = 0; trailI = bi; skier.stats.trail = bi < 0 ? bowlAt(s.x, s.z) : world.trails[bi].name;
      if (runDrop > 30 && v < 3) for (const l of lifts) if (abs(l.lx - s.x) < 45 && abs(l.lz - s.z) < 45) { skier.stats.runs++; runDrop = 0; break; } // a run ends at the foot of any lift
    }
    function findTrail() { if (alpine) return findRun(); // the mapped run you are on. Where many runs cross, the one that goes your way wins and the name changes only when it stays changed
      const v = speed(), tidy = dense && v > 2 && mode === 'ski'; let bi = -1, bd = WIDE;
      for (let i = 0; i < segT.length; i++) { const q = segT[i]; if (s.x < q.x0 - FAR || s.x > q.x1 + FAR || s.z < q.z0 - FAR || s.z > q.z1 + FAR) continue;
        let d = nearest(s.x, s.z, q.p); const same = trailI >= 0 && (dense ? world.trails[i].name === world.trails[trailI].name : i === trailI);
        if (tidy) d += 9 * (1 - abs(np[3] * s.vx + np[4] * s.vz) / v); if (d - (same ? 5 : 0) < bd) { bd = d - (same ? 5 : 0); bi = i; } }
      if (mode === 'lift') bi = -1;
      if (tidy && trailI >= 0 && bi !== trailI && nextN < 2) { nextN = nextT === bi ? nextN + 1 : 0; nextT = bi; if (nextN < 2) return; }
      nextN = 0; trailI = bi; const g = glades.length && bd > (inGlade ? 6 : 11) && mode !== 'lift' && clsAt(s.x, s.z) !== 5 ? gladeAt(s.x, s.z) : null; inGlade = !!g;
      skier.stats.trail = g ? g.name : bi < 0 ? '' : world.trails[bi].name || '';
    }

    // ---------- the tram: on foot, skis in hand. The hall, the platforms and the cabin are one floor; while the cabin travels you go on walking on the floor it had at the dock, and the picture is carried along
    // ride (tram): { dock, cabin (aboard: 0|1, else -1), go: null | { pts, i, then }, ... }     ride (tunnel): { s, v, u (speed), k (walking in) }
    if (tram) tram.plan.env.ground = (x, z, y) => { const u = s.y; s.y = y + 0.1; const d = decks.length ? deckAt(x, z) : -1e9; s.y = u; return max(hAt(x, z), d); };
    const TP = {}, FL = {}, hw = tram ? NV.TRAM.gauge / 2 : 0, sideOf = (c) => (c ? -1 : 1), mmss = (q) => { q = max(0, Math.ceil(q)); return floor(q / 60) + ':' + String(q % 60).padStart(2, '0'); };
    function nearRide() { // a tram door or the tunnel mouth close by
      if (tram && mode !== 'tram') for (const k of ['base', 'top']) for (const w of tram.docks[k].ways) if (hypot(s.x - w.enter.x, s.z - w.enter.z) < T.reach && abs(s.y - tram.docks[k].y) < 2) return { dock: k, way: w, text: 'Board the Aerial Tram' };
      if (tunnel) { const [a, v] = tunnel.sOf(s.x, s.z); if (a > -13 && a < 1.5 && abs(v) < 7 + a * 0.3 && abs(s.y - tunnel.enter.y) < 4) return { tunnel: true, text: 'Take the tunnel to Mineral Basin' }; }
      return null; }
    function endRun() { if (runDrop > 30) skier.stats.runs++; runDrop = 0; }
    function board(q) { if (!q) return; if (q.tunnel) return intoTunnel(false); const K = tram.docks[q.dock]; endRun(); setMode('tram'); setSkis(false); enterHall(q.dock);
      const w = q.way.local.slice().reverse(), [a0, v0] = K.toA(s.x, s.z); let i = 0; while (i < w.length - 2 && hypot(a0 - w[i][0], v0 - w[i][1]) > hypot(a0 - w[i + 1][0], v0 - w[i + 1][1])) i++; lead(w.slice(i), 'hall'); }
    const hallFloor = (x, z) => { const K = tram.docks[ride.dock], [a, v] = K.toA(x, z), y = K.heightAt(a, v); if (y !== null) return y; return abs(a) < 4 && abs(abs(v) - hw) < 3 ? K.y : max(hAt(x, z), decks.length ? deckAt(x, z) : -1e9); };
    function enterHall(dock) { ride = { dock, cabin: -1, go: null, was: [], out: false }; room = hallFloor; hs = 0; s.edge = 0; }
    function walkIn() { // strolling through the open door needs no key; skiing into the tunnel neither
      if (tram && mode === 'walk' && !air) for (const k of ['base', 'top']) { const K = tram.docks[k], dx = s.x - K.cx, dz = s.z - K.cz; if (dx * dx + dz * dz > 1200) continue; const [a, v] = K.toA(s.x, s.z), q = K.inside(a, v, 0.3); if (!q || abs(s.y - K.y) > 0.6 || (q.mouth && K.rects.every((r) => r.mouth || a < r.a0 || a > r.a1 || v < r.v0 || v > r.v1))) continue; endRun(); setMode('tram'); melt.want = false; enterHall(k); return; }
      if (tunnel && (mode === 'ski' || mode === 'walk') && !air) { const dx = s.x - tunnel.enter.x, dz = s.z - tunnel.enter.z; if (dx * dx + dz * dz < 16) { const [a, v] = tunnel.sOf(s.x, s.z); if (a > -0.9 && a < 1.6 && abs(v) < 1.45 && s.vx * tunnel.plan.dir[0] + s.vz * tunnel.plan.dir[1] > 0.1) intoTunnel(true); } } }
    // walking by itself along a few points given in the dock's frame
    const lead = (pts, then) => { ride.go = { pts, i: 0, then, t: 0 }; };
    function tramLead() { const g = ride.go, K = tram.docks[ride.dock], [a, v] = K.toA(s.x, s.z), q = g.pts[g.i], d = hypot(q[0] - a, q[1] - v); g.t += DT;
      if (d < (g.i < g.pts.length - 1 ? 0.5 : 0.18) || g.t > 9) { g.t = 0; if (++g.i >= g.pts.length) { ride.go = null; if (g.then === 'out' || g.then === 'skis') ride.out = g.then; return { x: 0, z: 0, fast: false }; } }
      const p2 = K.at(...g.pts[g.i]), dx = p2[0] - s.x, dz = p2[1] - s.z, l = hypot(dx, dz) || 1, far = l > 1.2 || g.i < g.pts.length - 1; if (idle > 0.4) s.cam += clamp(wrap(atan2(dx, -dz) - s.cam) * 2.6, -1.9, 1.9) * DT * (far ? 1 : 0.2); return { x: (dx / l) * min(1, l * 1.5 + 0.2), z: (dz / l) * min(1, l * 1.5 + 0.2), fast: far && ride.cabin < 0 }; }
    const inCabin = (a, v, c, m) => abs(a) < FL.halfL + m && abs(v - sideOf(c) * hw) < FL.halfW + m, inDoor = (a, v, c) => abs(a) < 0.85 && v * sideOf(c) > hw && v * sideOf(c) < hw + NV.TRAM.cabinW / 2 + 0.7;
    function allowed(a, v) { const K = tram.docks[ride.dock]; if (ride.cabin >= 0 && !ride.docked) return inCabin(a, v, ride.cabin, 0); if (K.inside(a, v, 0.3)) return true; for (let c = 0; c < 2; c++) if (ride.here[c] && (inCabin(a, v, c, 0) || (ride.here[c] > 0.5 && inDoor(a, v, c)))) return true; return false; }
    function tramWalls() { // you stay on the floor: slide along its edge, never over it
      const K = tram.docks[ride.dock]; if (ride.go || ride.out) { ride.a = undefined; return; }
      const [a, v] = K.toA(s.x, s.z); if (allowed(a, v)) { ride.a = a; ride.v = v; return; }
      const [va, vv] = [s.vx * K.out[0] + s.vz * K.out[1], s.vx * tram.plan.r[0] + s.vz * tram.plan.r[1]], a0 = ride.a, v0 = ride.v; let A = a, V = v, ka = va, kv = vv;
      if (a0 === undefined || !allowed(a0, v0)) { const o = ride.cabin >= 0 ? [clamp(a, -FL.halfL + 0.02, FL.halfL - 0.02), sideOf(ride.cabin) * hw + clamp(v - sideOf(ride.cabin) * hw, -FL.halfW + 0.02, FL.halfW - 0.02)] : nearestFloor(K, a, v), l = hypot(o[0] - a, o[1] - v) || 1, e = min(1, (3 * DT) / l); A = a + (o[0] - a) * e; V = v + (o[1] - v) * e; ka = kv = 0; } // a closing door, or left standing in the way: eased to the nearer side
      else if (allowed(a, v0)) { V = v0; kv = 0; } else if (allowed(a0, v)) { A = a0; ka = 0; } else { A = a0; V = v0; ka = kv = 0; }
      const q = K.at(A, V); s.x = q[0]; s.z = q[1]; s.vx = K.out[0] * ka + tram.plan.r[0] * kv; s.vz = K.out[1] * ka + tram.plan.r[1] * kv; ride.a = A; ride.v = V; }
    function nearestFloor(K, a, v) { let m = 1e9, o = [a, v]; for (const q of K.rects) { const x = clamp(a, q.a0 + 0.32, q.a1 - 0.32), y = clamp(v, q.v0 + 0.32, q.v1 - 0.32), d = hypot(x - a, y - v); if (d < m) { m = d; o = [x, y]; } } return o; }
    const cabinSpot = (dock, c) => { const K = tram.docks[dock], q = K.at(0, sideOf(c) * hw); return [q[0], K.y, q[1]]; };
    function shift(dx, dy, dz) { for (const q of [s, p]) { q.x += dx; q.y += dy; q.z += dz; for (const i of ['0', '1']) { q['fx' + i] += dx; q['fz' + i] += dz; } } for (const q of from) { q.x += dx; q.z += dz; } for (const q of last.a) { q[0] += dx; q[1] += dy; q[2] += dz; } }
    function rideFrame(dt, t) { if (mode !== 'tram') return;
      const K = tram.docks[ride.dock], [a, v] = K.toA(s.x, s.z), here = ride.here || (ride.here = [0, 0]); tram.floor(0, t, FL);
      for (let c = 0; c < 2; c++) { const q = tram.pose(c, t, TP), w = ride.was[c] || (ride.was[c] = { state: q.state, dock: q.dock, doors: q.doors, tower: q.tower }), mine = ride.cabin === c; here[c] = 0;
        if (q.state === 'docked' && w.state !== 'docked') { if (mine) { if (q.dock !== ride.dock) { const o = cabinSpot(ride.dock, c), n = cabinSpot(q.dock, c); shift(n[0] - o[0], n[1] - o[1], n[2] - o[2]); ride.dock = ride.rode = q.dock; ride.a = undefined; } ride.docked = true; } if (mine || q.dock === ride.dock) emit('tramArrive', mine ? 0.8 : 0.5); }
        if (q.state === 'docked' && q.dock === ride.dock) { here[c] = max(0.01, q.doors); if (mine) ride.docked = true; if ((w.doors < 0.02 && q.doors >= 0.02) || (w.doors >= 0.98 && q.doors < 0.98)) emit('tramDoors', mine ? 0.8 : 0.5); }
        if (q.state === 'moving' && w.state === 'docked') { if (ride.cabin < 0 && !(ride.go && ride.go.then !== 'in') && w.dock === ride.dock && v * sideOf(c) > 0 && inCabin(a, v, c, 0.3)) ride.cabin = c; if (ride.cabin === c) { ride.docked = false; ride.go = null; } if (ride.cabin === c || (ride.cabin < 0 && w.dock === ride.dock)) emit('tramDepart', ride.cabin === c ? 0.8 : 0.5); }
        if (mine && q.state === 'moving' && q.tower !== w.tower && q.tower >= 0 && w.state === 'moving') { emit('tramTower', 0.7); s.rum = 1; }
        w.state = q.state; w.dock = q.dock; w.doors = q.doors; w.tower = q.tower; }
      if (ride.cabin < 0) for (let c = 0; c < 2; c++) if (here[c] && inCabin(a, v, c, 0.1)) { ride.cabin = c; ride.docked = true; }
      if (ride.cabin >= 0 && ride.docked && !inCabin(a, v, ride.cabin, 0.25)) ride.cabin = -1;
      if (ride.go && ride.go.then === 'in' && !(here[ride.go.c] > 0.55) && ride.cabin < 0) { const q = nearestFloor(K, a, v); ride.a = undefined; lead([q], 'hall'); } // the doors closed in front of you
      if (!ride.go && (ride.out || !K.inside(a, v, -0.1)) && ride.cabin < 0 && !here.some((q, c) => q && (inCabin(a, v, c, 0.3) || inDoor(a, v, c)))) { const on = ride.out === 'skis', mouth = K.rects.some((q) => q.mouth && a > q.a0 - 6 && a < q.a1 + 6 && v > q.v0 - 6 && v < q.v1 + 6); if (mouth || ride.out) { ride = room = null; setMode('walk'); s.y = surfAt(s.x, s.z); p.y = s.y; if (on) { setMode('ski'); s.h = near(s.h, s.cam); p.h = s.h; setSkis(true); } } } }
    function openCabin() { const h = ride.here || []; for (let c = 0; c < 2; c++) if (h[c] > 0.9) { tram.pose(c, clock, TP); if (TP.left > 17) return c; } return -1; }
    function tramKey(key) { const K = tram.docks[ride.dock], [a, v] = K.toA(s.x, s.z); if (ride.go) return; const c = ride.cabin;
      if (key === 'E' && c < 0) { const b = openCabin(); if (b < 0) return; const e = sideOf(b), f = e * (hw + NV.TRAM.cabinW / 2 + 0.75), w = v * e > hw + 2 ? [] : [[-5, clamp(v, -7.4, 7.4)]]; lead([...w, ...(a < -4 || w.length ? [[-5, f]] : []), [0, f], [0, e * (hw + 0.6)], [ride.dock === 'top' ? -1.2 : 1.2, e * (hw - 0.9)]], 'in'); ride.go.c = b; }
      else if (key === 'F' && (c < 0 || (ride.docked && ride.here[c] > 0.55))) { const e = c < 0 ? 0 : sideOf(c), f = e * (hw + NV.TRAM.cabinW / 2 + 0.75), start = c < 0 ? [] : [[0, e * hw], [0, f], [-5, f]], ways = K.ways.map((w) => w.local), from2 = c < 0 ? [a, v] : [-5, f]; let best = ways[0], m = 1e9; for (const w of ways) { const z = w[w.length - 1], d = hypot(z[0] - from2[0], z[1] - from2[1]); if (d < m) { m = d; best = w; } }
        let i = best.length - 1; if (ride.dock === 'top') { i = 1; if (c < 0) while (i < best.length - 1 && best[i][0] > a - 0.5) i++; } else i = 1; if (c < 0 && ride.dock === 'base' && a > -4) start.push([-5, v]); lead([...start, ...best.slice(i)], 'skis'); } }
    function carried(e, at) { // from the floor at the dock to where the cabin is now, tilt and all
      if (ride.cabin < 0 || ride.docked) return; const q = tram.floor(ride.cabin, clock, FL), c = cabinSpot(ride.dock, ride.cabin), f = tram.plan.f, r = tram.plan.r;
      const move = (o) => { const dx = o.x - c[0], dy = o.y - c[1], dz = o.z - c[2], a = dx * f[0] + dz * f[1], b = dx * r[0] + dz * r[1]; o.x = q.x + q.F[0] * a + q.R[0] * b + q.U[0] * dy; o.y = q.y + q.F[1] * a + q.R[1] * b + q.U[1] * dy; o.z = q.z + q.F[2] * a + q.R[2] * b + q.U[2] * dy; };
      move(e); for (const g of skier.feet) move(g); move(at); const sy = sin(e.yaw), cy = -cos(e.yaw); e.pitch = clamp(e.pitch - (q.U[0] * sy + q.U[2] * cy), -1.5, 1.5); e.roll += -q.U[0] * cy + q.U[2] * sy; }
    // ---------- the tunnel: one way, on the belt, skis on
    const tunnelFloor = (x, z) => { const [a] = tunnel.sOf(x, z), g = hAt(x, z), k = smooth(-0.6, 0.4, a) * smooth(tunnel.length + 0.6, tunnel.length - 0.4, a), b = tunnel.plan.belt; return k > 0 ? mix(g, tunnel.plan.floor(a) + 0.07 * smooth(b[0] - 1.4, b[0] - 0.4, a) * smooth(b[1] + 1.4, b[1] + 0.4, a), k) : g; };
    function intoTunnel(moving) { const [a, v] = tunnel.sOf(s.x, s.z), u = s.vx * tunnel.plan.dir[0] + s.vz * tunnel.plan.dir[1]; setMode('tunnel'); setSkis(true); ride = { s: a, v, s0: a, v0: v, u: moving ? clamp(u, 0.8, 4) : 0.4, in: false, out: false }; room = tunnelFloor; hs = 0; s.skate = s.pole = 0; }
    function tunnelStep() { const R = ride, plan = tunnel.plan, b = plan.belt, on = R.s > b[0] && R.s < b[1], fwd = inp.fwd, want = on ? T.belt + 0.05 + max(0, fwd) * 1.3 : R.s < b[0] ? (R.s < -2 ? 2.4 : 1.5) + max(0, fwd) * 0.8 : 2.1 + max(0, fwd) * 0.8; R.u += (want - R.u) * (1 - exp(-(R.u > want ? 1.6 : 2.2) * DT)); R.s += R.u * DT;
      const k = smooth(R.s0, max(R.s0 + 1.5, -0.6), R.s), v1 = R.v0 * (1 - k); R.v = v1; const x0 = s.x, z0 = s.z, q = plan.at(R.s, R.v); s.x = q[0]; s.z = q[1]; s.vx = (s.x - x0) / DT; s.vz = (s.z - z0) / DT; if (hypot(s.vx, s.vz) > 6) { s.vx = plan.dir[0] * R.u; s.vz = plan.dir[1] * R.u; } s.y = room(s.x, s.z); s.vy = 0; air = false; airT = 0;
      const yaw = R.s < -1 && speed() > 0.3 ? atan2(s.vx, -s.vz) : tunnel.enter.yaw; s.h += wrap(yaw - s.h) * (1 - exp(-3.5 * DT)); s.w = 0;
      if (!R.in && R.s > 0) { R.in = true; emit('tunnelIn', 0.8); } if (!R.out && R.s > tunnel.length - 1) { R.out = true; emit('tunnelOut', 0.8); }
      const push = fwd > 0.1; if (push) { const w = s.pole; s.pole = (s.pole + DT * 0.8) % 1; if (s.pole < w || w === 0) emit('pole', 0.3); } else if (s.pole > 0) { s.pole += DT * 1.4; if (s.pole >= 1) s.pole = 0; } s.skate = 0;
      for (const q of ['tuck', 'crouch', 'brake', 'wedge', 'skid', 'carve', 'run', 'amp']) ease(q, 0, 6); ease('edge', 0, 8); s.edgeV = 0; ease('mu', T.muSnow, 5); held = inp.jump;
      spring('cam', near(s.cam, s.h), 3); spring('eh', T.eyeSki + 0.12, 6); spring('fo', 0.1, 6); spring('so', 0, 6); spring('roll', 0, 6); spring('bp', 0.01, 3); spring('fov', T.fov, 4);
      if (R.s > tunnel.length + 1.6) { ride = room = null; const g = surf(s.x, s.z); s.vx = plan.dir[0] * R.u; s.vz = plan.dir[1] * R.u; s.y = g.y; s.vy = g.gx * s.vx + g.gz * s.vz; s.h = near(s.h, tunnel.enter.yaw); s.w = 0; stillT = 0; skier.liftInfo = null; mode = 'ski'; safe = 1; melt.want = true; } }
    function mayHurry() { if (mode === 'tunnel') return ride.s > tunnel.plan.belt[0] && ride.s < tunnel.plan.belt[1] - 5 * T.belt * 1.6; if (ride.go) return false; if (ride.cabin >= 0) { tram.pose(ride.cabin, clock, TP); return TP.state === 'moving' ? TP.left > 14 && TP.t > 62 : TP.left < 45 && TP.left > 7; } const n = tram.next(ride.dock, clock); return n.wait > 14; }
    function rideWords() { const li = skier.liftInfo || (skier.liftInfo = { name: '', progress: 0, seconds: 0 });
      if (mode === 'tunnel') { const b = tunnel.plan.belt; li.name = tunnel.name; li.progress = clamp(ride.s / tunnel.length, 0, 1); li.seconds = max(0, b[1] - max(b[0], ride.s)) / tunnel.speed + max(0, tunnel.length - max(b[1], ride.s)) / 2; if (mayHurry()) say('Shift', 'Hold to speed up the ride'); else say(); return; }
      li.name = tram.name; const c = ride.cabin; if (c >= 0) { tram.pose(c, clock, TP); if (TP.state === 'moving') { li.progress = TP.dir > 0 ? TP.at : 1 - TP.at; li.seconds = TP.left; if (mayHurry()) say('Shift', 'Hold to speed up the ride'); else say(); return; } li.progress = ride.rode === ride.dock ? 1 : 0; li.seconds = TP.left; if (ride.go) say(); else if (ride.here[c] > 0.55 && ride.rode === ride.dock) say('F', 'Step off and put your skis on'); else say(); return; }
      li.progress = 0; const n = tram.next(ride.dock, clock), b = openCabin(); li.seconds = n.wait; if (ride.go) say(); else if (b >= 0) say('E', 'Walk into the ' + (b ? 'blue' : 'red') + ' tram'); else if (n.wait <= 0) say('Shift', 'Next tram in ' + mmss(n.leaves + tram.motion.ride + 4)); else say('Shift', 'Next tram in ' + mmss(n.wait)); }

    // ---------- one frame
    function step(input, dt, t) {
      if (!skier.active) return; input = input || {}; dt = clamp(num(dt), 0, 0.1); t = clock = num(t); if (safe > 0) safe = max(0, safe - dt);
      inp.fwd = clamp(num(input.fwd), -1, 1); inp.right = clamp(num(input.right), -1, 1); inp.jump = !!input.jump; inp.sprint = !!input.sprint;
      const dy = num(input.dyaw), dp = num(input.dpitch); idle = dy || dp ? 0 : idle + dt;
      if (afoot()) { s.cam += dy; p.cam += dy; } else lookY = clamp(lookY + dy, -2.7, 2.7);
      lookP = clamp(lookP + dp, -1.45 - s.bp, 1.45 - s.bp);
      if ((mode === 'ski' && speed() > 1.5) || (mode === 'lift' && stage === 'unload')) { const q = dt * smooth(1.2, 2, idle), k = exp(-3 * q); lookY -= clamp(lookY * (1 - k), -1.7 * q, 1.7 * q); lookP *= k; }
      // keys
      if (input.reset && room) { const d = ride.dock && tram.docks[ride.dock], e = d ? d.ways[0].enter : tunnel.enter, [x, z] = safeSnow(e.x, e.z); place(x, z, across(x, z, s.cam), 'ski', true); findTrail(); }
      else if (input.reset) { if (mode === 'fall' && fallT > 0.8 && snowy(s.x, s.z)) standUp(); else { const [x, z] = safeSnow(s.x, s.z); place(x, z, across(x, z, s.cam), 'ski', true); findTrail(); } }
      if (input.skis && !air) { if (mode === 'walk') { setMode('ski'); s.h = near(s.h, s.cam); p.h = s.h; setSkis(true); stillT = 0; } else if (mode === 'ski' && speed() < 3.5) { setSkis(false); setMode('walk'); } else if (mode === 'tram') tramKey('F'); }
      if (input.use) { if (mode === 'walk' || mode === 'ski') { const l = nearLift(); if (l && !air && speed() < 9) startLift(l); else if (alpine && !l && !air && speed() < 9) board(nearRide()); } else if (mode === 'tram') tramKey('E'); else if (mode === 'fall' && fallT > 1.6) standUp(); else if (mode === 'lift' && stage === 'ride' && rideD >= L.zone && rideD < L.off) startUnload(dt); }

      acc += dt; let n = 0;
      if (mode === 'lift') liftFrame(dt, t); else if (room) rideFrame(dt, t); else if (alpine) walkIn();
      while (acc >= DT - 1e-9 && n++ < 14) { acc -= DT; time += DT; sync();
        if (afoot()) walkStep(); else if (mode === 'tunnel') tunnelStep(); else if (mode === 'ski') skiStep(); else if (mode === 'fall') fallStep(); else liftStep();
        if (mode !== 'fall') { if (s.fall > 0) ease('fall', 0, 5); if (s.fall < 1e-4) s.fall = 0; }
        if (mode !== 'lift') { ease('sit', 0, 7); ease('bar', 0, 7); } pendulums(); if (alpine) powder(); }
      acc = max(0, acc); trailT -= dt; if (trailT <= 0) { trailT = 0.2; findTrail(); }

      const quick = room ? !!input.hurry && mayHurry() : false, fast = quick || (mode === 'lift' && stage === 'ride' && !!input.hurry && rideD > L.load + 5 && L.off - rideD > L.calm && (!L.slow || L.m.speedAt(rideD) > L.v * 0.9)), QK = quick ? (mode === 'tram' ? 8 : 5) : fast ? L.quick : 1; skier.timeScale += (QK - skier.timeScale) * (1 - exp(-dt * (fast ? (QK > 5 ? 1.5 : 2.2) : 3.4))); if (abs(skier.timeScale - 1) < 0.004 && !fast) skier.timeScale = 1;
      output(clamp(acc / DT, 0, 1), dt);
    }

    // ---------- everything other modules read
    const fs = { y: 0, pitch: 0, roll: 0 };
    function footSnow(x, z, yaw, half) { const fx = sin(yaw), fz = -cos(yaw), a = under(x + fx * half, z + fz * half), b = under(x - fx * half, z - fz * half), c = under(x, z),  rx = cos(yaw) * 0.25, rz = sin(yaw) * 0.25; fs.pitch = atan((a - b) / (2 * half)); fs.roll = atan((under(x - rx, z - rz) - under(x + rx, z + rz)) / 0.5); fs.y = max(c, (a + b) / 2) + 0.01; if (belts.length) fs.y += beltAt(x, z) * 0.24; if (sink > 0) fs.y -= sink; return fs; }
    let fresh = true; const zero = () => [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]], last = { a: zero(), v: zero() }, FK = ['x', 'y', 'z', 'yaw', 'pitch', 'roll'];
    const say = (key, text) => { const q = skier.prompt; if (!key) skier.prompt = null; else if (!q || q.key !== key || q.text !== text) skier.prompt = { key, text }; };
    function output(k, dt) {
      for (const q of KEYS) o[q] = mix(p[q], s[q], k);
      for (const q of CYC) if (s[q] < p[q] - 0.5) o[q] = (mix(p[q], s[q] + 1, k)) % 1; else if (s[q] === 0) o[q] = 0;
      const riding = mode === 'lift' && (stage === 'ride' || stage === 'wait'); if (riding) { o.x = s.x; o.y = s.y; o.z = s.z; o.h = s.h; }
      const v = hypot(o.vx, o.vz), ps = skier.pose, st = skier.stats; let v3 = mode === 'lift' && stage === 'ride' ? L.m.speedAt(clamp(rideD, 0, L.len)) * skier.timeScale : hypot(v, v > 0.01 ? o.vy : 0);
      const at = skier.at; at.px = fresh ? o.x : at.x; at.py = fresh ? o.y : at.y; at.pz = fresh ? o.z : at.z; at.x = o.x; at.y = o.y; at.z = o.z; at.vx = o.vx; at.vy = o.vy; at.vz = o.vz; at.dt = dt; at.t = clock; skier.safe = safe;
      // feet
      const hx = sin(o.h), hz = -cos(o.h), rx = cos(o.h), rz = sin(o.h);
      for (let i = 0; i < 2; i++) { const q = skier.feet[i], sd = i * 2 - 1;
        if (afoot()) { q.x = o['fx' + i]; q.z = o['fz' + i]; q.yaw = o['fh' + i] + sd * 0.12; footSnow(q.x, q.z, q.yaw, 0.14); const up = o['fl' + i]; q.y = fs.y + up + (air ? max(0, o.y - surf(o.x, o.z).y) : 0); q.pitch = fs.pitch * (1 - min(1, up * 8)) - up * 1.6; q.roll = fs.roll * 0.7 * (1 - min(1, up * 8)); q.down = up < 0.012 && !air; }
        else {
          const wide = 0.13 + 0.05 * o.carve + 0.05 * o.brake + 0.16 * o.wedge + 0.03 * o.tuck, inner = sd * o.edge > 0 ? 1 : -1; let side = sd * wide - o.so * 0.35, fore = 0.09 * abs(o.edge) * inner, up = 0, yaw = o.h - sd * 0.24 * o.wedge, roll = o.edge * 0.62 * (0.4 + 0.6 * smooth(1, 7, v)) - sd * 0.1 * o.wedge, pitch = 0;
          if (o.skate > 0) { const c = (o.skate + i * 0.5) % 1, sw = sin(PI * clamp((c - 0.5) * 2, 0, 1)), kick2 = sin(PI * clamp(c * 2, 0, 1)); yaw += sd * (0.16 + 0.2 * kick2); side += sd * 0.2 * kick2; fore += 0.16 * sw - 0.12 * kick2; up = 0.07 * sw; roll -= sd * 0.2 * kick2; }
          q.x = o.x + hx * fore + rx * side; q.z = o.z + hz * fore + rz * side; q.yaw = yaw; footSnow(q.x, q.z, yaw, 0.7);
          const gap = mode === 'lift' ? 0 : max(0, o.y - surf(o.x, o.z).y); q.y = fs.y + up + gap; q.pitch = mix(fs.pitch + pitch, o.crouch * 0.1 + 0.06, min(1, gap * 4)); q.roll = mix(clamp(fs.roll, -0.5, 0.5) + roll, roll * 0.6, min(1, gap * 4)); q.down = up < 0.015 && gap < 0.03;
          if (mode === 'fall' || o.fall > 0.01) { const f = o.fall; q.x += rx * sd * 0.16 * f + hx * 0.55 * f; q.z += rz * sd * 0.16 * f + hz * 0.55 * f; q.yaw += sd * 0.35 * f; footSnow(q.x, q.z, q.yaw, 0.7); q.y = max(q.y, fs.y + (i ? 0.16 : 0.03) * f); q.pitch = mix(q.pitch, fs.pitch + 0.22 * (i ? 1 : 0.3), f); q.roll += fallSide * 0.5 * f; q.down = f < 0.3 && q.down; }
          if (mode === 'lift' && (stage === 'ride' || stage === 'unload')) { // hang from the seat, rest on the bar's foot rail, tips up at the top
            const hang = stage === 'ride' ? scoop : 1 - smooth(0, 0.6, exitEase), dang = (1 - o.bar) * smooth(4, 9, rideD - L.load), tips = stage === 'ride' ? smooth(12, 4, L.off - rideD) : 1;
            if (hang > 0) { inward = seatIn; seatAt(L, stage === 'ride' ? rideD : o.u, rq); inward = 0; const f = 0.46 + 0.05 * dang * sin(time * 1.9 + i * 2.2) + o.sway * 0.4, lx = rx * sd * 0.13, lz = rz * sd * 0.13; const cx = o.x + lx + hx * f, cz = o.z + lz + hz * f, cy = rq.y + T.seat - 0.5 + 0.09 * o.bar + 0.03 * tips + 0.02 * dang * sin(time * 2.1 + i * 2);
              q.x = mix(q.x, cx, hang); q.z = mix(q.z, cz, hang); q.y = mix(q.y, cy, hang); q.pitch = mix(q.pitch, -0.05 + 0.16 * o.bar + 0.2 * tips + 0.05 * dang * sin(time * 1.7 + i), hang); q.roll = mix(q.roll, sd * 0.05, hang); q.down = hang < 0.1; } }
        }
      }
      // eye
      const e = skier.eye, cy = sin(o.cam), cz2 = -cos(o.cam), sx = cos(o.cam), sz = sin(o.cam), ph = o.walk * TAU, bob = o.amp;
      const swayOut = mode === 'lift' && stage === 'ride' ? o.sway * 0.28 : 0, rum = o.rum * sin(time * 58) * 0.006;
      e.x = o.x + cy * o.fo + sx * (o.so + sin(ph) * 0.014 * bob) + hx * swayOut; e.z = o.z + cz2 * o.fo + sz * (o.so + sin(ph) * 0.014 * bob) + hz * swayOut;
      e.y = o.y + o.eh + o.knee + o.bump * 0.35 - (0.5 - 0.5 * cos(2 * ph + 0.6)) * (0.026 + 0.02 * o.run) * bob + rum;
      e.yaw = o.cam + lookY; e.pitch = clamp(o.bp + lookP + o.sway * 0.55 + o.knee * 0.12, -1.5, 1.5); e.roll = o.roll + sin(ph) * 0.004 * bob; e.fov = o.fov;
      // melt away what is left of the last mode
      const now = [e, ...skier.feet], was = last.a, vel = last.v, off = [melt.eye, ...melt.feet];
      if (melt.want) { for (let i = 0; i < 3; i++) for (let j = 0; j < 6; j++) { const d = was[i][j] + vel[i][j] * dt - now[i][FK[j]]; off[i][j] = clamp(j > 2 ? wrap(d) : d, -1.6, 1.6); } melt.t = 0; melt.want = false; if (afoot() || !skisOn) melt.eye[3] = 0; }
      if (melt.t < 1) { melt.t = min(1, melt.t + dt / 0.45); const f = 1 - smooth(0, 1, melt.t); for (let i = 0; i < 3; i++) for (let j = 0; j < 6; j++) now[i][FK[j]] += off[i][j] * f; }
      if (mode !== 'lift' && !room && push(e.x, e.z, 0.24)) { e.x = hit.x; e.z = hit.z; } // the head stays out of trunks and walls
      if (sink > 0) e.y -= sink * 0.6;
      const floorY = under(e.x, e.z) + 0.38; if (e.y < floorY) e.y = floorY;
      for (const q of skier.feet) { // nothing under the snow
        if (skisOn) { const fx = sin(q.yaw) * 0.8, fz = -cos(q.yaw) * 0.8, tp = sin(q.pitch) * 0.8; const need = max(under(q.x, q.z), under(q.x + fx, q.z + fz) - tp - 0.05, under(q.x - fx, q.z - fz) + tp - 0.05) - sink; if (q.y < need) q.y = need; } else q.y = max(q.y, under(q.x, q.z)); }
      for (let i = 0; i < 3; i++) for (let j = 0; j < 6; j++) { const q = now[i][FK[j]]; if (dt > 1e-4) vel[i][j] = fresh ? 0 : clamp((q - was[i][j]) / dt, -30, 30); was[i][j] = q; }
      fresh = false; if (mode === 'tram') carried(e, at);
      // pose
      ps.skisOn = skisOn; ps.speed = v3; ps.heading = o.h; ps.edge = clamp(o.edge, -1, 1); ps.carve = o.carve; ps.skid = o.skid; ps.brake = o.brake; ps.wedge = o.wedge; ps.tuck = o.tuck; ps.crouch = clamp(o.crouch - min(0, o.knee) * 1.5, 0, 1); ps.air = air; ps.airTime = airT; ps.pole = o.pole; ps.skate = o.skate; ps.walk = o.walk; ps.run = o.run; ps.bar = o.bar; ps.sit = o.sit; ps.fall = o.fall; ps.lean = o.roll; ps.bump = o.bump + o.knee;
      // spray leaves the ski that is sliding, on the side it slides toward
      const vr = o.vx * rx + o.vz * rz, sp = skier.spray, side = abs(vr) > 0.2 ? sign(vr) : abs(o.edge) > 0.1 ? -sign(o.edge) : 0, onSnow = mode === 'ski' && !air && skisOn && surfaceFriction(o.x, o.z) < 0.2;
      sp.amount = onSnow || (mode === 'fall' && v > 1) ? clamp(o.skid * smooth(1.5, 9, v) * 1.25 + o.carve * smooth(6, 16, v) * 0.35 + o.wedge * smooth(1, 5, v) * 0.25, 0, 1) : 0; sp.side = side; if (pow > 0 && onSnow) sp.amount = min(1, sp.amount * (1 + 0.9 * pow) + pow * (0.05 + 0.3 * smooth(0.45, 0.9, hypot(srfOf(o.x, o.z).gx, srf.gz))) * smooth(2.5, 13, v)); // loose snow streams off the skis, more on the steeps
      const ff = skier.feet[side > 0 ? 1 : 0]; sp.x = ff.x + hx * 0.2 + rx * side * 0.05; sp.y = ff.y + 0.04; sp.z = ff.z + hz * 0.2 + rz * side * 0.05; const out = 1.2 + 2.4 * o.skid; sp.vx = o.vx * 0.55 + rx * side * out; sp.vy = 0.8 + 2.2 * sp.amount; sp.vz = o.vz * 0.55 + rz * side * out;
      st.speed = v3; skier.mode = mode;
      // words
      if (room) rideWords(); else if (mode === 'lift') { const pr = stage === 'ride' ? clamp((rideD - L.load) / (L.off - L.load), 0, 1) : stage === 'unload' ? 1 : 0; const li = skier.liftInfo || (skier.liftInfo = { name: '', progress: 0, seconds: 0 }); li.name = L.name; li.progress = pr; li.seconds = stage === 'unload' ? 0 : max(0, rideD >= L.off ? 0 : L.m.timeTo(stage === 'ride' ? rideD : L.load, L.off)) + (booked && stage === 'wait' ? min(99, L.m.timeTo(L.m.slotAt(slot, clock), L.load)) : 0);
        if (stage === 'ride' && rideD >= L.zone && rideD < L.off) say('E', 'Stand up and unload'); else if (stage === 'ride' && rideD > L.load + 5 && L.off - rideD > L.calm) say('Shift', 'Hold to speed up the ride'); else say(); }
      else { skier.liftInfo = null; if (mode === 'fall') { if (fallT > 1.8) say('R', 'Get back up'); else say(); }
        else { const l = v < 9 && nearLift(), q = alpine && !l && v < 9 ? nearRide() : null; if (q) say('E', q.text); else if (stuckT > 5) say('R', 'Back to open snow'); else if (l) say('E', 'Ride ' + (/^The /.test(l.name) ? l.name.replace('The ', 'the ') : 'the ' + l.name)); else if (mode === 'walk') { if (snowy(s.x, s.z)) say('F', 'Step into your skis'); else say(); } else if (stillT > 2.5) say('F', 'Take your skis off'); else say(); } }
    }
    return skier;
  };
})();
