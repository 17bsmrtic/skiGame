// Where the other skiers go: lift queues, ways off the lifts and whole runs from every summit to a lift line, stitched from the mapped trails.
//
// const r = NV.npcRoutes(world, engine, models)      after NV.buildModels (it grades the ground at the lift stations)
//   r.lifts[] {i, name, seats, motion (NV.liftMotion), path (chairPath), level (easiest way down from its top that stays easy), detachable,
//      load {x,z,yaw,d}      ground under the grip where people sit down, d = distance round the loop
//      line [[x,z,yaw]...]   queue spots, [0] is the front: just behind the bottom wheel, outside the swing of the chairs. The last one is the back, where runs end
//      board [[x,z]...]      from line[0] to load
//      unload {x,z,yaw,d,exit:[[x,z]...]}   where people stand up, then the way they slide clear; every run from this lift starts at the end of exit
//      runs [i...]           runs that start at its top}
//   r.runs[] {i, names, level, from, to, len, n, pts, climb (longest uphill, m), steep (steepest 24 m), pop, trails [indices in world.trails], carpet}
//      pts: 5 floats every 4 m (the last step is a little shorter or longer): x, z, free metres to the left, to the right, slope (drop per metre, > 0 downhill).
//      Free means the body can be there: trees, posts, fences, houses and woods are already another metre further out.
//   r.choose(rng, liftI, npc) -> run      by level, skill, style and how popular the trails are
//   r.at(run, s, out) -> {x,z,yaw,wl,wr,slope}      r.nearest(run, x, z, sHint) -> s   (without a hint the whole run is searched)
//   r.free(x, z, bits = 255) -> can a body be there: bits 1 snow (not woods, road, water), 2 nothing solid within about a metre, 4 no low chairs, 8 nobody queueing
//   r.stops[] {x, z, yaw, kind:'edge'|'summit'|'base', run, s, lift, room}      places to stand about, off everybody's line
//   r.slow[] {x, z, r, v}, r.slowAt(x, z) -> speed limit near lifts (99 = none)
//   r.carpets[] {i, name, speed, up [[x,z]...] belt from bottom to top, line, board, unload {x,z,yaw,exit}, runs}      magic carpets with their own little runs (run.carpet, from = to = -1 - i), for the smallest
(() => {
  const NV = (window.NV = window.NV || {});
  const { min, max, abs, hypot, sin, cos, atan2, floor, ceil, sqrt, PI } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, t) => a + (b - a) * t, wrap = (a) => atan2(sin(a), cos(a));
  const STEP = 4, GAP = 1.0, RANK = { novice: 0, intermediate: 1, advanced: 2, expert: 3 }, LEVELS = ['novice', 'intermediate', 'advanced', 'expert'];
  const inPoly = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
  const segDist = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1); return hypot(x - a[0] - dx * k, z - a[1] - dz * k); };
  const polyDist = (x, z, p, closed) => { if (closed && inPoly(x, z, p)) return 0; let m = 1e9; for (let i = 0; i < p.length - (closed ? 0 : 1); i++) m = min(m, segDist(x, z, p[i], p[(i + 1) % p.length])); return m; };
  const segLen = (a, b) => hypot(a[0] - b[0], a[1] - b[1]);
  const yawTo = (a, b) => atan2(b[0] - a[0], a[1] - b[1]);
  function resample(p, step) { // even spacing, both ends kept
    const S = [0]; for (let i = 1; i < p.length; i++) S.push(S[i - 1] + hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    const L = S[S.length - 1], n = max(1, Math.round(L / step)), out = []; let k = 0;
    for (let i = 0; i <= n; i++) { const d = (i / n) * L; while (k < p.length - 2 && S[k + 1] < d) k++; const t = clamp((d - S[k]) / (S[k + 1] - S[k] || 1), 0, 1); out.push([mix(p[k][0], p[k + 1][0], t), mix(p[k][1], p[k + 1][1], t)]); }
    return out;
  }

  // bridges and platforms (models.decks): floor(x, z, y) = what feet at height y stand on there, the snow or a deck they are not below. null when there are none
  const floors = new WeakMap(); NV.npcFloor = function (engine, models) {
    const L = (models && models.decks) || []; if (!L.length) return null; let f = floors.get(models); if (f) return f;
    const N = Math.ceil(engine.W / 16) + 1, near = new Uint8Array(N * (Math.ceil(engine.D / 16) + 1)), D = L.map((d) => { const X = d.pts.map((q) => q[0]), Z = d.pts.map((q) => q[1]); return { p: d.pts, y: d.y, x0: min(...X), x1: max(...X), z0: min(...Z), z1: max(...Z) }; });
    for (const d of D) for (let j = d.z0 >> 4; j <= d.z1 >> 4; j++) for (let i = d.x0 >> 4; i <= d.x1 >> 4; i++) near[j * N + i] = 1; const G = engine.heightAt;
    f = (x, z, y) => { let g = G(x, z); if (!near[(z >> 4) * N + (x >> 4)]) return g; for (const d of D) if (x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1 && inPoly(x, z, d.p)) { const h = typeof d.y === 'function' ? d.y(x, z) : d.y; if (h > g && h < y + 0.6) g = h; } return g; };
    for (const d of D) { // the long ones are bridges: middle line from a along u
      const p = d.p; if (p.length !== 4) continue; const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], l1 = segLen(p[0], p[1]), l2 = segLen(p[1], p[2]), [a, b] = l1 > l2 ? [mid(p[3], p[0]), mid(p[1], p[2])] : [mid(p[0], p[1]), mid(p[2], p[3])], wide = min(l1, l2), long = max(l1, l2); if (long > 9 && wide < 6.5 && wide > 3.5) d.axis = { a, u: [(b[0] - a[0]) / long, (b[1] - a[1]) / long], long, wide }; }
    const on = { x: 0, z: 0 }; f.middle = (x, z, m = 3.5) => { let hit = null; for (const d of D) if (d.axis) { const { a, u, long } = d.axis, s = (x - a[0]) * u[0] + (z - a[1]) * u[1], w = abs(-(x - a[0]) * u[1] + (z - a[1]) * u[0]); if (s > -2 && s < long + 2 && w < m) { m = w; on.x = a[0] + u[0] * s; on.z = a[1] + u[1] * s; hit = on; } } return hit; }; // the middle of the bridge he is on
    f.decks = D; floors.set(models, f); return f; };

  NV.npcRoutes = function (world, engine, models) {
    const W = engine.W, D = engine.D, G = engine.heightAt, H = engine.heights, cls = engine.cls, tr = engine.trees, trails = world.trails;
    const ALP = !!(world.bowls && world.bowls.length), WIDE = ALP ? 42 : 24, hypot = ALP ? (a, b) => sqrt(a * a + b * b) : Math.hypot; // above the trees: bowls to spread out in, cliffs, chutes, stations that are mapped as buildings

    // ---------- where nobody can ski. block, 1 m cells: 1 woods, road or water, 2 something solid within reach of a body, 4 chairs swing low here, 8 people are queueing here
    // Only the 32 m tiles near a trail or the end of a lift are looked at; the rest stays closed.
    const block = new Uint8Array(W * D).fill(1), TW = ceil(W / 32), TD = ceil(D / 32), live = new Uint8Array(TW * TD);
    const wake = (x, z, r) => { for (let j = max(0, floor((z - r) / 32)); j <= min(TD - 1, floor((z + r) / 32)); j++) for (let i = max(0, floor((x - r) / 32)); i <= min(TW - 1, floor((x + r) / 32)); i++) live[j * TW + i] = 1; };
    for (const l of world.lifts) if (ALP || !/tub/i.test(l.name)) { wake(...l.pts[0], 110); wake(...l.pts[l.pts.length - 1], 90); }
    for (const t of trails) if (t.level !== 'sled') for (let i = 1; i < t.pts.length; i++) for (let a = t.pts[i - 1], b = t.pts[i], n = ceil(hypot(b[0] - a[0], b[1] - a[1]) / 16) || 1, k = 0; k <= n; k++) wake(mix(a[0], b[0], k / n), mix(a[1], b[1], k / n), ALP ? 60 : 34);
    for (let j = 0; j < D; j++) for (let q = (j >> 5) * TW, t = 0; t < TW; t++) if (live[q + t]) for (let i = j * W + t * 32, e = min(j * W + W, i + 32); i < e; i++) { const c = cls[i]; block[i] = c === 0 || c === 5 ? 0 : 1; }
    if (ALP) for (let j = 2; j < D - 3; j += 2) for (let q = (j >> 5) * TW, t = 0; t < TW; t++) if (live[q + t]) for (let i = max(2, t * 32), e = min(W - 3, t * 32 + 32), k = j * W + i; i < e; i += 2, k += 2) { const a = H[k + 3] - H[k - 2], b = H[k + 3 * W] - H[k - 2 * W]; if (a * a + b * b > 45) block[k] = block[k + 1] = block[k + W] = block[k + W + 1] = 1; } // steeper than 53 degrees: that is a cliff, whatever lies on it
    for (const t of trails) if (t.level !== 'sled') for (let i = 1; i < t.pts.length; i++) for (let a = t.pts[i - 1], b = t.pts[i], n = ceil(hypot(b[0] - a[0], b[1] - a[1]) / 1.5) || 1, k = 0; k <= n; k++) { // a mapped trail may squeeze through a stand of trees
      const x = Math.round(mix(a[0], b[0], k / n)), z = Math.round(mix(a[1], b[1], k / n)); for (let j = -2; j <= 2; j++) for (let e = -2; e <= 2; e++) { const q = (z + j) * W + x + e, c = cls[q]; if (c === 1 || (ALP && (c === 0 || c === 5 || c === 7))) block[q] = 0; } }
    const floor3 = ALP && NV.npcFloor ? NV.npcFloor(engine, models) : null, deckY = new Map(); // the bridges are part of the way
    if (floor3) for (const d of floor3.decks) for (let j = ceil(d.z0); j <= d.z1; j++) for (let i = ceil(d.x0); i <= d.x1; i++) if (inPoly(i, j, d.p)) { block[j * W + i] = 0; const k = (j >> 1) * (W >> 1) + (i >> 1), h = floor3(i, j, 1e9); if (!(deckY.get(k) > h)) deckY.set(k, h); }
    if (floor3) for (const d of floor3.decks) for (let j = ceil(d.z0) - 2; j <= d.z1 + 2; j++) for (let i = ceil(d.x0) - 2; i <= d.x1 + 2; i++) { const g = G(i, j); if (floor3(i, j, 1e9) > g + 0.05) continue; let drop = false; for (let e = 0; e < 8 && !drop; e++) drop = floor3(i + sin(e * 0.785) * 1.5, j + cos(e * 0.785) * 1.5, 1e9) > g + 1; if (drop) block[j * W + i] |= 2; } // beside a platform it goes down
    const awake = (x, z) => live[clamp(floor(z / 32), 0, TD - 1) * TW + clamp(floor(x / 32), 0, TW - 1)];
    const things = []; // solid things near lift bottoms, exact, for the queues
    const disc = (x, z, r, bit) => { const R = r + 0.45, z0 = max(0, ceil(z - R)), z1 = min(D - 1, z + R); for (let j = z0; j <= z1; j++) { const w = sqrt(max(0, R * R - (j - z) * (j - z))); for (let i = max(0, ceil(x - w)), e = min(W - 1, x + w); i <= e; i++) block[j * W + i] |= bit; } };
    const poly = (p, closed, r, bit) => { // every cell nearer than R to the outline, or inside: edge by edge, so that a long thin thing costs little
      const R = r + 0.45, m = p.length, M = R + 0.01; for (let e = 0; e < m - (closed ? 0 : 1); e++) { const a = p[e], b = p[(e + 1) % m]; for (let j = max(0, floor(min(a[1], b[1]) - M)), j1 = min(D - 1, max(a[1], b[1]) + M); j <= j1; j++) for (let i = max(0, floor(min(a[0], b[0]) - M)), i1 = min(W - 1, max(a[0], b[0]) + M), q = j * W + i; i <= i1; i++, q++) if (!(block[q] & bit) && segDist(i, j, a, b) < R) block[q] |= bit; }
      if (!closed) return; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of p) { x0 = min(x0, q[0]); x1 = max(x1, q[0]); z0 = min(z0, q[1]); z1 = max(z1, q[1]); }
      const X = []; for (let j = max(0, floor(z0)); j <= min(D - 1, z1 + 1); j++) { X.length = 0; for (let i = 0, k = m - 1; i < m; k = i++) if (p[i][1] > j !== p[k][1] > j) X.push(((p[k][0] - p[i][0]) * (j - p[i][1])) / (p[k][1] - p[i][1]) + p[i][0]); if (X.length) for (let i = max(0, floor(x0)); i <= min(W - 1, x1 + 1); i++) { let c = false; for (const x of X) if (i < x) c = !c; if (c) block[j * W + i] |= bit; } } };
    for (const b of (world.site && world.site.bases) || []) disc(b.x, b.z, 3.5, 4); // the player starts here
    const bottoms = [], near = (x, z) => bottoms.some((b) => abs(b[0] - x) < 60 && abs(b[1] - z) < 60);
    for (const l of world.lifts) if (l.type !== 'rope_tow') bottoms.push(l.pts[0], l.pts[l.pts.length - 1]);
    for (let i = 0; i < tr.length; i += 5) { const x = tr[i], z = tr[i + 2]; if (!awake(x, z)) continue; const k = (z | 0) * W + (x | 0); if ((block[k] & 1) && (block[k + 3] & 1) && (block[k - 3] & 1) && (block[k + 3 * W] & 1) && (block[k - 3 * W] & 1)) continue; // deep in the woods: closed already
      const r = 0.18 + tr[i + 3] * 0.007; disc(x, z, r + GAP, 2); if (near(x, z)) things.push({ x, z, r }); }
    const ends2 = world.lifts.filter((l) => l.type === 'chair_lift').flatMap((l) => [l.pts[0], l.pts[l.pts.length - 1]]);
    for (const b of world.buildings) { const p = b.pts; if (!p.some((q) => awake(q[0], q[1])) || b.kind === 'station' || b.solid === false) continue; if (!b.name && ends2.some((t) => polyDist(t[0], t[1], p, true) < 2.5)) { let a = 0; p.forEach((q, i) => { const s = p[(i + 1) % p.length]; a += q[0] * s[1] - s[0] * q[1]; }); if (abs(a) < 120) continue; } // raised drive housing
      poly(p, true, GAP, 2); if (near(...p[0])) things.push({ p, c: true }); if (b.name === 'Main Lodge') { const d = [[945, 954], [940.1, 952.9], [935.9, 971.1], [957, 976], [958, 971], [942, 967]]; poly(d, true, GAP, 2); things.push({ p: d, c: true }); } }
    const seen = new Set();
    for (const q of models.solids || []) {
      if (q.kind === 'car') continue; // parked on lots, which are closed to skiers anyway
      const p = Array.isArray(q) ? q : q.pts || q.p, key = p ? p[0][0] + ',' + p[0][1] + ',' + p[p.length - 1][0] + ',' + p.length : q.x + ',' + q.z; if (seen.has(key) || !(p ? p.some((a) => awake(a[0], a[1])) : awake(q.x, q.z))) continue; seen.add(key);
      if (p) { if (p.length < 2) continue; poly(p, !q.line, q.line ? 0.8 : GAP, 2); if (near(...p[0])) things.push({ p, c: !q.line, fence: q.kind === 'fence' }); }
      else if (q.r > 0) { const person = !q.kind && q.r <= 0.36; disc(q.x, q.z, q.r + (person ? 1.6 : GAP), 2); if (near(q.x, q.z)) things.push({ x: q.x, z: q.z, r: q.r, person }); }
    }
    for (const l of world.lifts) { if (l.type === 'tram' || l.type === 'tunnel') continue; // towers, for models without solids; belts and tows are not for crossing
      if (l.type === 'chair_lift') { if (!(models.solids || []).some((q) => q.kind === 'tower')) for (const q of l.pts) disc(q[0], q[1], 0.6 + GAP, 2); }
      else poly(l.pts, false, l.type === 'rope_tow' ? 0.8 : 1.1, 2);
    }
    if (floor3) for (const d of floor3.decks) { // between the rails of a bridge there is always a way
      if (!d.axis) continue; const { a, u, long } = d.axis; for (let s = -2.5; s <= long + 2.5; s += 0.5) for (let w = -1.8; w <= 1.8; w += 0.45) block[Math.round(a[1] + u[1] * s + u[0] * w) * W + Math.round(a[0] + u[0] * s - u[1] * w)] = 0; }
    if (ALP && models.tram && models.tram.docks) for (const k of ['base', 'top']) { const K = models.tram.docks[k]; if (K.rects) for (const q of K.rects) { const e = q.mouth ? 0 : 0.4; for (let a = q.a0 - e; a <= q.a1 + e; a += 0.6) for (let v = q.v0 - e; v <= q.v1 + e; v += 0.6) { const p = K.at(a, v); block[Math.round(p[1]) * W + Math.round(p[0])] |= 3; } } } // nobody skis through the tram halls
    const free = (x, z, bits = 255) => { const i = (x + 0.5) | 0, j = (z + 0.5) | 0; return i >= 0 && j >= 0 && i < W && j < D && !(block[j * W + i] & bits); };
    const sees = (ax, az, bx, bz) => { const l = hypot(bx - ax, bz - az), n = ceil(l); for (let k = 0; k <= n; k++) if (!free(mix(ax, bx, k / (n || 1)), mix(az, bz, k / (n || 1)))) return false; return true; };
    for (const q of things) if (q.p) { const X = q.p.map((a) => a[0]), Z = q.p.map((a) => a[1]); q.x = (min(...X) + max(...X)) / 2; q.z = (min(...Z) + max(...Z)) / 2; q.r = hypot(max(...X) - q.x, max(...Z) - q.z); }
    let close = things; const focus = (x, z, r) => { close = things.filter((q) => hypot(q.x - x, q.z - z) < r + q.r); };
    const room = (x, z, far, people = true) => { let m = far; for (const q of close) { if (q.person && !people) continue; let d = hypot(q.x - x, q.z - z) - q.r; if (d >= m) continue; if (q.p) d = polyDist(x, z, q.p, q.c); if (d < m) m = d; } return m; };

    // ---------- lifts: loading, queue, unloading
    const lifts = !NV.liftMotion ? [] : models.chairPaths.map((cp, i) => {
      const m = NV.liftMotion(cp), base = world.lifts.find((l) => l.name === cp.name) || {}, dB = m.wheel.upStart + (cp.detachable ? 2.5 : 0.9), dT = m.wheel.upEnd - (cp.detachable ? 2 : 1); // the same marks as ski.js
      const a = m.pose(dB, {}), b = m.pose(dT, {});
      const L = { i, name: cp.name || base.name, seats: +cp.seats || 2, detachable: !!cp.detachable, motion: m, path: cp, level: 'advanced', load: { x: a.x, z: a.z, yaw: a.yaw, d: dB }, line: [], board: [], unload: { x: b.x, z: b.z, yaw: b.yaw, d: dT, exit: [] }, runs: [] };
      const o0 = m.pose(0, {}), oT = m.pose(m.upLen, {}), HG = hypot(o0.x - a.x, o0.z - a.z); L.f = [sin(a.yaw), -cos(a.yaw)]; L.r = [-L.f[1], L.f[0]]; L.HG = abs((a.x - o0.x) * L.r[0] + (a.z - o0.z) * L.r[1]); if (!(L.HG > 1 && L.HG < 5)) L.HG = min(3, HG);
      L.o = [a.x - L.r[0] * L.HG - L.f[0] * (cp.detachable ? 2.5 : 0.9), a.z - L.r[1] * L.HG - L.f[1] * (cp.detachable ? 2.5 : 0.9)]; // centre of the bottom wheel
      // keep other people out from under low chairs
      for (const side of [cp.up, cp.down]) for (const q of side) if (q[1] - G(q[0], q[2]) < 5.5) disc(q[0], q[2], 2, 4);
      for (const e of [o0, oT]) disc(e.x, e.z, 3.4, 4);
      return L;
    });
    if (ALP) carriers();
    for (const L of lifts) if (!L.kind) { focus(L.load.x, L.load.z, 52); queue(L); }
    for (const L of lifts) { for (const q of L.line.slice(0, -1)) disc(q[0], q[1], 1.1, 8); if (!L.kind) disc((L.line[0][0] + L.load.x) / 2, (L.line[0][1] + L.load.z) / 2, 3.2, 8); }
    for (const L of lifts) if (!L.kind) { focus(L.unload.x, L.unload.z, 34); leave(L); }

    // the tram, the tunnel and the long conveyor: lifts without chairs. kind 'tram' (one entry up, one down) | 'belt'. npc_lift.js carries people along
    //   way {line [[x,y,z]...] from the gate back to the snow, half (free half width), out [[x,y,z]...] from the door to the snow, path [[x,y,z]...] of the belt}
    function carriers() {
      const flat = (P) => P.map((q) => (q.length > 2 ? [q[0], q[2]] : [q[0], q[1]])), high = (P, y) => P.map((q, i) => (q.length > 2 ? q.slice(0, 3) : [q[0], i === P.length - 1 ? G(q[0], q[1]) : y, q[1]]));
      const add = (name, kind, load, line, out, way, n, len, more) => { const q = flat(line), e = flat(out), a = e[max(0, e.length - 2)], b = e[e.length - 1], y1 = e.length > 1 ? yawTo(a, b) : load.yaw; way.line = line; way.out = out;
        lifts.push({ i: lifts.length, name, kind, seats: 1, detachable: true, path: null, level: 'advanced', load: { ...load, d: 0 }, line: q.map((p, i) => [p[0], p[1], i ? yawTo(p, q[i - 1]) : load.yaw]), board: [q[0], [load.x, load.z]], unload: { x: e[0][0], z: e[0][1], yaw: y1, d: len, exit: e.length > 1 ? e.slice(1) : e, exitYaw: y1 }, runs: [], way,
          motion: { n, upLen: len, len, pose: (d, o = {}) => { const k = clamp(d / len, 0, 1), P = way.path || [line[0], out[0]], u = k * (P.length - 1), i = min(P.length - 2, floor(u)), f = u - i; o.x = mix(P[i][0], P[i + 1][0], f); o.y = mix(P[i][1], P[i + 1][1], f); o.z = mix(P[i][2], P[i + 1][2], f); o.yaw = yawTo([P[i][0], P[i][2]], [P[i + 1][0], P[i + 1][2]]); return o; } }, ...more }); };
      const T = models.tram, tl = world.lifts.find((l) => l.type === 'tram');
      if (T && T.docks && tl && T.docks.base.ways) { const pts = (K, w) => w.local.map((q) => { const p = K.at(q[0], q[1]), h = K.heightAt(q[0], q[1]); return [p[0], h === null ? G(p[0], p[1]) : h, p[1]]; }), B = T.docks.base, P = T.docks.top, len = hypot(B.cx - P.cx, B.cz - P.cz); // in and out by the first way, on the side of the runs
        for (const [K, E, dock, n] of [[B, P, 'base', 230], [P, B, 'top', 26]]) { const out2 = 0; add(tl.name, 'tram', { x: K.board.x, y: K.board.y, z: K.board.z, yaw: K.board.yaw }, pts(K, K.ways[0]), pts(E, E.ways[out2]), { dock, inn: 0, out2 }, n, len, dock === 'top' ? { ride: 'down' } : {}); } }
      for (const l of world.lifts) { const tun = l.type === 'tunnel', M = tun && models.tunnel, z = l.pts[l.pts.length - 1]; if (!(tun ? M : l.type === 'magic_carpet' && hypot(l.pts[0][0] - z[0], l.pts[0][1] - z[1]) > 110)) continue;
        const o = {}, len = tun ? M.length : l.pts.reduce((a, q, i) => a + (i ? hypot(q[0] - l.pts[i - 1][0], q[1] - l.pts[i - 1][1]) : 0), 0), n = max(2, Math.round(len / 3)); let path;
        if (tun && M.pose) { path = []; M.pose(0, o); for (let i = 0; i <= n; i++) { M.pose((i / n) * len, o); path.push([o.x, o.y + 0.06, o.z]); } } else path = resample(l.pts, len / n).map((q) => [q[0], G(q[0], q[1]) + 0.24, q[1]]);
        const a = path[0], a2 = path[1], b = path[path.length - 1], b2 = path[path.length - 2], ya = tun && M.enter ? M.enter.yaw : yawTo([a[0], a[2]], [a2[0], a2[2]]), yb = tun && M.exit ? M.exit.yaw : yawTo([b2[0], b2[2]], [b[0], b[2]]);
        const go = (p, yaw, s, far) => { let best = null, bs = -1e9; for (let k = -6; k <= 6; k++) { const h = yaw + k * 0.16, x = p[0] + sin(h) * s * far, z = p[2] - cos(h) * s * far; let v = -abs(k) * 0.5; for (let d = 3; d <= far; d += 1) if (!free(p[0] + sin(h) * s * d, p[2] - cos(h) * s * d, 3)) v -= 2; const y = G(x, z) - p[1]; v -= s < 0 ? max(0, -y) * 2 : max(0, y) * 2; if (v > bs) { bs = v; best = [x, G(x, z), z]; } } return best; };
        const back = go(a, ya, -1, 13), line = resample([[a[0] - sin(ya) * 0.8, a[2] + cos(ya) * 0.8], [back[0], back[2]]], 1.5).map((q) => [q[0], G(q[0], q[1]), q[1]]), e1 = [b[0] + sin(yb) * 3, 0, b[2] - cos(yb) * 3], e = go(b, yb, 1, 11); e1[1] = G(e1[0], e1[2]);
        add(l.name, 'belt', { x: a[0], z: a[2], yaw: ya }, line, [b, e1, e], { half: 0, path, tunnel: tun, speed: tun ? M.speed || 0.75 : ((world.site && world.site.lifts && world.site.lifts[l.name]) || {}).speed || 0.7 }, 10, len, {}); }
    }

    function queue(L) { // through the rope maze beside the lift if there is one, else straight back
      const P = (u, w) => [L.o[0] + L.f[0] * u + L.r[0] * w, L.o[1] + L.f[1] * u + L.r[1] * w], U = (x, z) => [(x - L.o[0]) * L.f[0] + (z - L.o[1]) * L.f[1], (x - L.o[0]) * L.r[0] + (z - L.o[1]) * L.r[1]];
      const all = []; for (const t of things) if (t.fence) { const a = U(...t.p[0]), b = U(...t.p[t.p.length - 1]); if (abs(a[1] - b[1]) < 0.6 && abs(a[0] - b[0]) > 4 && hypot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) < 26) all.push({ u0: min(a[0], b[0]), u1: max(a[0], b[0]), w: (a[1] + b[1]) / 2 }); }
      all.sort((a, b) => a.w - b.w); const sets = []; // ropes side by side make one maze
      for (const f of all) { const s = sets.find((q) => { const g = q[q.length - 1]; return f.w - g.w < 2.8 && f.w - g.w > 0.8 && min(f.u1, g.u1) - max(f.u0, g.u0) > 3; }); if (s) s.push(f); else sets.push([f]); }
      let best = null;
      const good = (pts, minRoom) => { const q = resample(pts, 0.5); let k = 0; while (k < q.length && room(q[k][0], q[k][1], 1, false) > minRoom) k++; return q.slice(0, k); };
      const side = (w) => (w > 3 ? L.HG + 0.7 : L.HG - 1.7), len = (q) => (q.length - 1) * 0.5;
      for (const F of sets) { if (F.length < 2) continue; const mid = F.reduce((s, f) => s + f.w, 0) / F.length, uc = (F[0].u0 + F[0].u1) / 2, dist = hypot(uc, mid), front = [-L.HG - 2.4, side(mid)], behind = max(...F.map((f) => f.u1)) < -7;
        for (const flip of [0, 1]) { const f = flip ? F.slice().reverse() : F; if (!behind && abs(f[0].w) > abs(f[f.length - 1].w)) continue; // start in the lane next to the lift
          for (let k = 0; k < f.length - 1; k++) { let end = behind ? 1 : 0; const c = (j) => (f[j].w + f[j + 1].w) / 2, E = (g, e) => (e ? g.u1 : g.u0), out = (e, d) => (e ? d : -d);
            const pts = [front, [E(f[k], end) + out(end, 0.6), c(k)]]; if (!behind) { const e = min(...f.slice(0, k + 2).map((g) => g.u0)) - 0.75; pts.splice(1, 1, [e, mix(front[1], f[0].w, 0.7)], [e, k ? f[k].w : f[0].w], [f[k].u0 - 0.1, c(k)]); }
            for (let j = k; j < f.length - 1; j++) { end = 1 - end; if (j === f.length - 2) { const e = end ? max(f[j].u1, f[j + 1].u1) : min(f[j].u0, f[j + 1].u0); pts.push([e + out(end, 2.2), c(j)]); } else { const g = f[j + 1], y = Math.sign(c(j) - g.w) * 0.5; pts.push([E(g, end) - out(end, 1), c(j)], [E(g, end) + out(end, 0.12), g.w + y], [E(g, end) + out(end, 0.65), g.w], [E(g, end) + out(end, 0.12), g.w - y], [E(g, end) - out(end, 1), c(j + 1)]); } }
            const q = good(pts.map((p) => P(...p)), 0.36), whole = len(q) > len(resample(pts, 0.5)) - 0.6, sc = min(len(q), 44) - max(0, len(q) - 46) - dist * 0.6 - k * 3 + (whole ? 8 : 0); if (!best || sc > best.sc) best = { sc, q, whole }; } } }
      if (!best || len(best.q) < 10) for (let a = -8; a <= 8; a++) for (const s of [-1, 1]) { // no maze: a line of people behind the wheel, bent toward where there is room
        const h = (a / 8) * 1.45, front = [-L.HG - 2.4, side(s * 4)], pts = [front, [front[0] - 1.5, front[1]]]; for (let d = 1; d < 24; d++) { const k = h * min(1, d / 6), p = pts[pts.length - 1]; pts.push([p[0] - cos(k), p[1] + sin(k)]); }
        const q = good(pts.map((p) => P(...p)), 0.9); let k = 0; while (k < q.length && free(q[k][0], q[k][1], 1)) k++; q.length = max(2, k); const sc = len(q) - abs(h) * 2 - 6; if (!best || sc > best.sc) best = { sc, q }; }
      const full = best.q, step = max(1.75, min(2.4, len(full) / 19)), keep = [];
      for (let d = 0; d <= len(full) + 0.01 && keep.length < 20; d += step) { const p = full[min(full.length - 1, Math.round(d * 2))]; if (!keep.length || room(p[0], p[1], 2) > 0.38) keep.push(p); }
      if (!full.length) { full.push(P(-L.HG - 2.4, side(4)), P(-L.HG - 6, side(4))); keep.push(...full); } const last = full[full.length - 1]; if (keep.length < 20 && hypot(last[0] - keep[keep.length - 1][0], last[1] - keep[keep.length - 1][1]) > 1.2) keep.push(last); else if (best.whole) keep[keep.length - 1] = last;
      L.line = keep.map((p, i) => [p[0], p[1], i ? yawTo(p, keep[i - 1]) : L.load.yaw]); L.maze = !!best.whole;
      L.board = [keep[0], P(-L.HG * 0.55, mix(U(...keep[0])[1], L.HG, 0.8)), [L.load.x, L.load.z]];
    }

    function leave(L) { // straight past the wheel, then a gentle bend to open snow, as the player does
      const u = L.unload, st = ALP ? ((world.site && world.site.lifts) || {})[L.name] || {} : 0, given = ALP ? L.path.exitYaw ?? st.exitYaw : undefined; let best = null; // on a sharp ridge they leave to the side
      for (const straight of ALP ? [1.5, 3, 4.5] : [3, 4.5, 6]) for (let k = ALP ? -9 : -5; k <= (ALP ? 9 : 7); k++) { const bend = given !== undefined && given !== null ? wrap(given - u.yaw) + (k * PI) / 90 : (k * PI) / 12, P = [[u.x, u.z]]; let x = u.x, z = u.z, m = 3, h = u.yaw;
        for (let d = 0.5; d <= straight + 6; d += 0.5) { h = u.yaw + bend * clamp((d - straight) / 6, 0, 1); x += sin(h) * 0.5; z -= cos(h) * 0.5; m = min(m, d > 3 ? solid(x, z) : 3); if (d % 1 === 0) P.push([x, z]); }
        let open = 0; while (open < 40 && free(x + sin(h) * open, z - cos(h) * open)) open += 2;
        const fall = G(x, z) - G(x + sin(h) * 14, z - cos(h) * 14), climb = max(0, G(x, z) - G(u.x, u.z));
        const sc = -abs(bend) * 5 - straight * 0.4 + min(open, 24) * 0.35 + (ALP ? -60 * max(0, fall / 14 - 0.3) - 2.5 * max(0, G(x + sin(h) * 12, z - cos(h) * 12) - G(x, z)) - 1.5 * max(0, G(x + sin(h) * 24, z - cos(h) * 24) - G(x, z)) : 0) + clamp(fall * 1.5, -5, 4) - climb * 4 - (m < 1.05 ? 40 * (1.05 - m) + 8 : 0) - (free(x, z) ? 0 : 30); if (!best || sc > best.sc) best = { sc, P, h }; }
      u.exit = best.P.slice(1); u.exitYaw = best.h;
      function solid(x, z) { return room(x, z, 3); }
    }

    // ---------- distance to the nearest closed cell, 2 m cells
    const w2 = W >> 1, d2 = D >> 1, room2 = new Uint8Array(w2 * d2); // in quarter metres, capped
    for (let j = 0; j < d2; j++) for (let q = (j >> 4) * TW, t = 0; t < TW; t++) if (live[q + t]) for (let i = t * 16, e = min(w2, i + 16), a = 2 * (j * W + i); i < e; i++, a += 2) room2[j * w2 + i] = block[a] || block[a + 1] || block[a + W] || block[a + W + 1] ? 0 : 80;
    for (let j = 1; j < d2; j++) for (let q = (j >> 4) * TW, t = 0; t < TW; t++) if (live[q + t]) for (let k = j * w2 + max(1, t * 16), e = j * w2 + min(w2 - 1, t * 16 + 16); k < e; k++) { let v = room2[k]; if (v) { v = min(v, room2[k - 1] + 8, room2[k - w2] + 8, room2[k - w2 - 1] + 11, room2[k - w2 + 1] + 11); room2[k] = v; } }
    for (let j = d2 - 2; j >= 0; j--) for (let q = (j >> 4) * TW, t = TW - 1; t >= 0; t--) if (live[q + t]) for (let e = j * w2 + max(1, t * 16), k = j * w2 + min(w2 - 1, t * 16 + 16) - 1; k >= e; k--) { let v = room2[k]; if (v) { v = min(v, room2[k + 1] + 8, room2[k + w2] + 8, room2[k + w2 + 1] + 11, room2[k + w2 - 1] + 11); room2[k] = v; } }
    const gap = (x, z) => { const i = clamp(floor(x / 2), 1, w2 - 2), j = clamp(floor(z / 2), 1, d2 - 2); return room2[j * w2 + i] / 4; }, grad = [0, 0];
    const gradAt = (x, z) => { const gx = gap(x + 2, z) - gap(x - 2, z), gz = gap(x, z + 2) - gap(x, z - 2), l = hypot(gx, gz); grad[0] = l ? gx / l : 0; grad[1] = l ? gz / l : 0; return l; };

    // ---------- mapped trails, moved to the middle of their open snow. One node every 4 m
    const X = [], Z = [], T = [], first = [], last = [];
    trails.forEach((t, ti) => { first[ti] = X.length; last[ti] = X.length - 1; if (t.level === 'sled' || t.pts.length < 2) return;
      let p = t.pts; if (G(...p[0]) < G(...p[p.length - 1]) - 0.5) p = p.slice().reverse();
      p = centre(resample(p, STEP)); for (const q of p) { X.push(q[0]); Z.push(q[1]); T.push(ti); } last[ti] = X.length - 1; });
    function centre(p) { // cheapest chain of sideways shifts, metre by metre: enough room, close to the map, no zigzag
      const n = p.length, HALF = 20, K = 2 * HALF + 1, cost = new Float32Array(n * K), from = new Int8Array(n * K), nx = [], nz = [];
      for (let i = 0; i < n; i++) { const a = p[max(0, i - 2)], b = p[min(n - 1, i + 2)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1; nx.push(-(b[1] - a[1]) / l); nz.push((b[0] - a[0]) / l);
        for (let k = 0; k < K; k++) { const o = k - HALF, x = p[i][0] + nx[i] * o, z = p[i][1] + nz[i] * o, g = gap(x, z); let c = abs(o) * 0.08 + (g < 9 ? (9 - g) * 0.2 : 0) + (free(x, z) ? (cls[Math.round(z) * W + Math.round(x)] === 1 ? 6 : 0) : 16), m = 1e9, w = 0;
          if (g < 3 && i) { const q = p[i - 1], X1 = (x + q[0] + nx[i - 1] * o) / 2, Z1 = (z + q[1] + nz[i - 1] * o) / 2; if (!free(X1, Z1)) c += 12; }
          if (i) for (let e = -3; e <= 3; e++) { const q = k + e; if (q < 0 || q >= K) continue; const v = cost[(i - 1) * K + q] + e * e * 0.4; if (v < m) { m = v; w = e; } } else m = 0;
          cost[i * K + k] = c + m; from[i * K + k] = w; } }
      let k = 0, m = 1e9; for (let q = 0; q < K; q++) if (cost[(n - 1) * K + q] < m) { m = cost[(n - 1) * K + q]; k = q; }
      const out = new Array(n); for (let i = n - 1; i >= 0; i--) { const o = k - HALF; out[i] = [p[i][0] + nx[i] * o, p[i][1] + nz[i] * o]; k += from[i * K + k]; }
      for (let it = 0; it < 4; it++) for (let i = 1; i < n - 1; i++) { const x = (out[i - 1][0] + 2 * out[i][0] + out[i + 1][0]) / 4, z = (out[i - 1][1] + 2 * out[i][1] + out[i + 1][1]) / 4; if (free(x, z) || !free(out[i][0], out[i][1])) { out[i][0] = x; out[i][1] = z; } }
      return out;
    }
    const N = X.length, Y = new Float32Array(N), hash = new Map(), HC = 12, key = (x, z) => floor(z / HC) * 4096 + floor(x / HC);
    for (let i = 0; i < N; i++) { Y[i] = G(X[i], Z[i]); const k = key(X[i], Z[i]); let l = hash.get(k); if (!l) hash.set(k, (l = [])); l.push(i); }
    const around = (x, z, r, f) => { const r2 = r * r * 1.001; for (let j = floor((z - r) / HC); j <= floor((z + r) / HC); j++) for (let i = floor((x - r) / HC); i <= floor((x + r) / HC); i++) { const l = hash.get(j * 4096 + i); if (l) for (const k of l) { const dx = X[k] - x, dz = Z[k] - z; if (dx * dx + dz * dz > r2) continue; const d = hypot(dx, dz); if (d <= r) f(k, d); } } };
    const tan = (i) => { const a = max(first[T[i]], i - 2), b = min(last[T[i]], i + 2); return [X[b] - X[a], Z[b] - Z[a]]; };

    // edges: on along the trail, or across to another trail where they meet
    const eTo = [], eCost = [], eAt = new Int32Array(N + 1), backTo = Array.from({ length: N }, () => []);
    for (let i = 0; i < N; i++) { eAt[i] = eTo.length; const t = T[i], add = (j, c) => { eTo.push(j); eCost.push(c); backTo[j].push(i, c); };
      if (i < last[t]) { const up = Y[i + 1] - Y[i]; add(i + 1, STEP * (1 + (up > 0.1 ? up * 4 : 0) + (gap(X[i], Z[i]) < 0.5 ? 2 : 0))); }
      const [ax, az] = tan(i), al = hypot(ax, az) || 1, atEnd = last[t] - i < 5, R = atEnd ? 40 : 14, pick = new Map(); if (!atEnd && (i & 1)) continue;
      around(X[i], Z[i], R, (j, d) => { const u = T[j]; if (u === t || Y[j] > Y[i] + 0.6 || d < 5) return; const dx = (X[j] - X[i]) / d, dz = (Z[j] - Z[i]) / d, [bx, bz] = tan(j), bl = hypot(bx, bz) || 1; if (last[u] - j < 6 && !atEnd) return;
        const t0 = (ax * dx + az * dz) / al, t1 = (bx * dx + bz * dz) / bl; if (t0 < (atEnd ? 0.1 : 0.55) || t1 < (atEnd || j - first[u] < 5 ? 0.1 : 0.55)) return;
        const c = d + 8 + (2 - t0 - t1) * 22; const o = pick.get(u); if (!o || c < o[1]) pick.set(u, [j, c]); });
      for (const [j, c] of pick.values()) if (sees(X[i], Z[i], X[j], Z[j])) add(j, c); }
    eAt[N] = eTo.length;

    // ---------- shortest ways. A small binary heap serves both the snow grid and the trail graph
    const hk = new Float32Array(400000), hv = new Int32Array(400000); let hn = 0;
    const put = (c, v) => { if (hn >= hk.length) return; let i = hn++; while (i) { const p = (i - 1) >> 1; if (hk[p] <= c) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = c; hv[i] = v; };
    const take = () => { const r = hv[0], c = hk[--hn], v = hv[hn]; let i = 0; for (;;) { let k = 2 * i + 1; if (k >= hn) break; if (k + 1 < hn && hk[k + 1] < hk[k]) k++; if (hk[k] >= c) break; hk[i] = hk[k]; hv[i] = hv[k]; i = k; } hk[i] = c; hv[i] = v; return r; };
    // open snow round a point, `out` = going away from it, else coming to it. Costs grow uphill and close to things
    function field(x, z, reach, out, head) {
      const over = deckY.size > 0;
      const n = ceil(reach) | 1, h = n >> 1, i0 = floor(x / 2) - h, j0 = floor(z / 2) - h, cost = new Float32Array(n * n).fill(1e9), prev = new Int32Array(n * n).fill(-1), ground = new Float32Array(n * n), s = h * n + h, done = new Uint8Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = i0 + i, b = j0 + j; ground[j * n + i] = a < 1 || b < 1 || a >= w2 - 1 || b >= d2 - 1 ? 1e9 : over && deckY.has(b * w2 + a) ? deckY.get(b * w2 + a) : H[(b * 2 + 1) * W + a * 2 + 1]; }
      hn = 0; cost[s] = 0; put(0, s); const DX = [1, 1, 0, -1, -1, -1, 0, 1], DZ = [0, 1, 1, 1, 0, -1, -1, -1];
      while (hn) { const k = take(); if (done[k]) continue; done[k] = 1; if (cost[k] > 420) break; const ci = k % n, cj = (k / n) | 0, near = hypot(ci - h, cj - h) < 3.1;
        if (ci < 1 || cj < 1 || ci >= n - 1 || cj >= n - 1) continue;
        for (let e = 0; e < 8; e++) { const q = k + DX[e] + DZ[e] * n; if (done[q] || ground[q] > 1e8 || (over && abs(ground[q] - ground[k]) > 1.2 && deckY.has((j0 + cj) * w2 + i0 + ci) !== deckY.has((j0 + cj + DZ[e]) * w2 + i0 + ci + DX[e]))) continue; const g = room2[(j0 + cj + DZ[e]) * w2 + i0 + ci + DX[e]] / 4; if (g <= 0 && !near) continue;
          const l = e & 1 ? 2.83 : 2, up = (out ? ground[q] - ground[k] : ground[k] - ground[q]) / l; let c = l * (1 + (g < 6 ? (6 - g) * 0.16 : 0) + (up > 0 ? up * 40 : 0)) + (near && head !== undefined ? (1 - (out ? 1 : -1) * (sin(head) * DX[e] - cos(head) * DZ[e]) / (e & 1 ? 1.414 : 1)) * 3 : 0);
          c += cost[k]; if (c < cost[q]) { cost[q] = c; prev[q] = k; put(c, q); } } }
      const dir = (X, Z) => { let k = (floor(Z / 2) - j0) * n + floor(X / 2) - i0, q = k; for (let e = 0; e < 5 && prev[q] >= 0; e++) q = prev[q]; const dx = (k % n) - (q % n), dz = ((k / n) | 0) - ((q / n) | 0), l = hypot(dx, dz) || 1; return out ? [dx / l, dz / l] : [-dx / l, -dz / l]; }; // travel direction where this way meets (X, Z)
      const by = (X, Z) => { let m = 1e9, b = -1; const i0b = floor(X / 2) - i0, j0b = floor(Z / 2) - j0; for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) { const a = i0b + i, c = j0b + j; if (a < 0 || c < 0 || a >= n || c >= n) continue; const v = cost[c * n + a] + hypot(i, j) * 4; if (v < m) { m = v; b = c * n + a; } } return b < 0 ? null : [m, (i0 + (b % n)) * 2 + 1, (j0 + ((b / n) | 0)) * 2 + 1]; }; // the nearest place that can be reached: a queue is in the way of itself
      return { by, dir, x, z, cost: (X, Z) => { const i = floor(X / 2) - i0, j = floor(Z / 2) - j0; return i < 0 || j < 0 || i >= n || j >= n ? 1e9 : cost[j * n + i]; },
        way(X, Z) { let k = (floor(Z / 2) - j0) * n + floor(X / 2) - i0; const p = []; while (k >= 0 && k !== s) { p.push([(i0 + (k % n)) * 2 + 1, (j0 + ((k / n) | 0)) * 2 + 1]); k = prev[k]; } p.push([x, z]); return out ? p.reverse() : p; } };
    }
    const hush = ALP && Float32Array.from(trails, (t) => 1 + 2.5 * max(0, (RANK[t.level] || 0) - 1)); // the gentle way round: steeper trails count for more
    function flow(seedCost, back, mild) { // over the trail graph from many starts at once
      const c = new Float32Array(N).fill(1e9), p = new Int32Array(N).fill(-1), done = new Uint8Array(N); hn = 0;
      for (let i = 0; i < N; i++) if (seedCost[i] < 1e8) { c[i] = seedCost[i]; put(c[i], i); }
      while (hn) { const k = take(); if (done[k]) continue; done[k] = 1; if (back) { const l = backTo[k]; for (let e = 0; e < l.length; e += 2) { const q = l[e], v = c[k] + (mild ? l[e + 1] * hush[T[q]] : l[e + 1]); if (v < c[q]) { c[q] = v; p[q] = k; put(v, q); } } } else for (let e = eAt[k]; e < eAt[k + 1]; e++) { const q = eTo[e], v = c[k] + (mild ? eCost[e] * hush[T[q]] : eCost[e]); if (v < c[q]) { c[q] = v; p[q] = k; put(v, q); } } }
      return { c, p };
    }
    const seeds = (f, reach, x, z, k) => { const s = new Float32Array(N).fill(1e9); around(x, z, reach, (i) => { const c = f.cost(X[i], Z[i]); if (c < 1e8) { const [dx, dz] = f.dir(X[i], Z[i]), [tx, tz] = tan(i), a = c < 8 ? 1 : (dx * tx + dz * tz) / (hypot(tx, tz) || 1); s[i] = c * k + 4 + (1 - a) * 30; } }); return s; }; // no hairpins onto a trail

    for (const L of lifts) {
      const e = L.unload.exit[L.unload.exit.length - 1], q = L.line[L.line.length - 1];
      L.out = field(e[0], e[1], 84, true, L.unload.exitYaw); { const sd = seeds(L.out, 82, e[0], e[1], 1.5); L.down = flow(sd, false); if (ALP) L.easy = flow(sd, false, true); }
      L.in = field(q[0], q[1], 124, false); { const sd = seeds(L.in, 122, q[0], q[1], 1.5); L.up = flow(sd, true); if (ALP) L.soft = flow(sd, true, true); }
    }

    // ---------- runs: for every lift and every trail the best way down that includes that trail; then a choice of those with all trails in it
    const runs = [], POP = { novice: 1.25, intermediate: 1.1, advanced: 0.7 }, REACH = 3;
    const label = (t) => trails[t].name || '', count = (t) => last[t] - first[t] + 1;
    const hits = (P, m) => { let c = 0; for (let i = 0; i < min(P.length, m); i++) if (!free(P[i][0], P[i][1], i < 16 ? 3 : 7)) c++; return c; };
    const all = [];
    for (const L of lifts) { const found = new Set(); L.found = [];
      for (const mild of ALP ? [0, 1] : [0]) for (let t = 0; t < trails.length; t++) { if (last[t] < first[t]) continue; const down = mild ? L.easy : L.down, gone = mild ? 'soft' : 'up'; if (mild && hush[t] > 1) continue;
        let a = -1; for (let i = first[t]; i <= last[t]; i++) if (down.c[i] < 1e8) { a = i; break; } if (a < 0) continue;
        let m = 1e9; for (let i = a, e = min(last[t], a + 14); i <= e; i++) { const c = down.c[i] - (i - a) * STEP * 0.5; if (c < m) { m = c; a = i; } } // onto the trail at the cheapest place near its start
        const ends = []; for (const E of lifts) { if (E.ride === 'down') continue; const up = E[gone]; let k = -1, bc = 1e9; for (let i = last[t]; i > a; i--) { const c = up.c[i] + (last[t] - i) * STEP * 1.5; if (c < bc) { bc = c; k = i; } } if (k > a && bc < 1e8) ends.push([bc + (E === L ? 0 : 25), k, E]); }
        ends.sort((p, q) => p[0] - q[0]);
        for (const [c, k, E] of ends.slice(0, REACH)) { if (c > ends[0][0] + 420) break; if (k - a < 0.3 * count(t) && count(t) > 12) continue; if (mild && L.easy.c[a] === L.down.c[a] && E.soft.c[k] === E.up.c[k]) continue;
          const nodes = []; for (let i = a; i >= 0; i = down.p[i]) nodes.push(i); nodes.reverse(); for (let i = a + 1; i <= k; i++) nodes.push(i); for (let i = E[gone].p[k]; i >= 0; i = E[gone].p[i]) nodes.push(i);
          const seq = []; for (const i of nodes) { const s = seq[seq.length - 1]; if (s && s[0] === T[i]) s[1]++; else seq.push([T[i], 1]); }
          const sig = E.i + ':' + seq.filter((s) => s[1] > 9).map((s) => s[0]).join(); if (found.has(sig)) continue; found.add(sig);
          let climb = 0, low = G(L.out.x, L.out.z), turn = 0; for (let j = 0; j < nodes.length; j++) { const y = Y[nodes[j]]; if (y < low) low = y; else if (y - low > climb) climb = y - low; if (j > 1 && j < nodes.length - 1 && T[nodes[j]] !== T[nodes[j - 1]]) { const a = nodes[j - 2], b = nodes[j - 1], d = nodes[j + 1], ux = X[b] - X[a], uz = Z[b] - Z[a], vx = X[d] - X[b], vz = Z[d] - Z[b]; if ((ux * vx + uz * vz) / (hypot(ux, uz) * hypot(vx, vz) || 1) < -0.2) turn++; } }
          climb = max(climb, G(E.line[E.line.length - 1][0], E.line[E.line.length - 1][1]) - low);
          let hard = 0; for (const [q, n] of seq) if (counts(q, n)) hard = max(hard, RANK[trails[q].level] || 0);
          L.found.push({ L, E, nodes, seq, climb, turn, hard, cost: down.c[a] + c, bad: (climb > 4.5 ? (climb - 4) * 12 : 0) + turn * 40 }); } } }
    function counts(t, n, steep = 0) { return n * STEP > 110 || n > 0.4 * count(t) || (steep > 0.3 && n > 5); }
    const shown = new Set(), tos = new Map(), take2 = (c) => { const L = c.L; if (c.used) return; c.used = true; all.push(c); for (const [t, n] of c.seq) if (n > 0.5 * count(t) || n > 60) { L.has.add(t); shown.add(t); } const k = L.i + '>' + c.E.i; tos.set(k, (tos.get(k) || 0) + 1); };
    for (const L of lifts) { L.has = new Set(); const rise = G(L.unload.x, L.unload.z) - G(L.load.x, L.load.z), cap = ALP ? (rise > 400 ? 21 : rise > 200 ? 14 : 10) : rise > 400 ? 13 : rise > 200 ? 11 : L.found.length > 25 ? 11 : 9, ok = L.found.filter((c) => c.bad < 30);
      for (let k = 0; k < cap; k++) { let best = null, bg = 90; for (const c of ok) { if (c.used) continue; let g = 0; for (const [t, n] of c.seq) if (!L.has.has(t) && n > 9) g += min(n * STEP, 500) * (shown.has(t) ? 1 : 1.6); g = g / (1 + 0.25 * (tos.get(L.i + '>' + c.E.i) || 0)) * (c.hard > 1 ? 0.75 : 1) - c.bad - c.seq.length * 6; if (g > bg) { bg = g; best = c; } } if (!best) break; take2(best); }
      const easy = ok.slice().sort((p, q) => p.hard - q.hard || p.cost - q.cost); if (easy[0] && !all.some((c) => c.L === L && c.hard <= easy[0].hard)) take2(easy[0]);
      for (const E of lifts) if (!tos.has(L.i + '>' + E.i) || E === L) { const c = easy.find((q) => q.E === E && !q.used); if (c && (c.cost < easy[0].cost * 1.8 + 300)) take2(c); } } // somebody goes over to every other lift in reach
    for (let t = 0; t < trails.length; t++) if (last[t] >= first[t] && !shown.has(t) && count(t) > 14) { // nobody there yet
      let best = null, bs = 1e9; for (const L of lifts) for (const c of L.found) { if (c.used) continue; const s = c.seq.find((q) => q[0] === t); if (!s || s[1] < 0.3 * count(t)) continue; const v = c.bad * 5 + c.cost * 0.2 - 200 * (s[1] / count(t)); if (v < bs) { bs = v; best = c; } } if (best) take2(best); }
    all.sort((p, q) => p.L.i - q.L.i || p.hard - q.hard || p.cost - q.cost);
    for (const c of all) stitch(c);
    if (ALP) for (const L of lifts) for (const E of lifts) if (E !== L && E.ride !== 'down' && !(L.ride && E.kind === 'tram')) { // the next lift starts right here
      const q = E.line[E.line.length - 1], by = L.out.by(q[0], q[1]), c = by ? by[0] : 1e9, e = L.unload.exit[L.unload.exit.length - 1]; if (c > 260 || hypot(q[0] - e[0], q[1] - e[1]) > 80 || (floor3 || G)(q[0], q[1], 1e9) > (floor3 || G)(e[0], e[1], 1e9) + 3) continue;
      const w = L.out.way(by[1], by[2]); w.push([q[0], q[1]]); if (w.length < 5) continue; const run = finish({ i: runs.length, from: L.i, to: E.i, seq: [] }, w, L.unload.exitYaw); run.hop = true; run.names.push(E.name); if (!under(run, E)) runs.push(run); }
    const shifts = []; if (ALP) for (const T of lifts) if (T.kind === 'tram' && T.ride !== 'down') for (const E of lifts) { // off the hill at one lift, over the flat to the tram
      const q = E.line[E.line.length - 1], by = T.in.by(q[0], q[1]); if (E.kind || !by || by[0] > 380) continue; const w = [[q[0], q[1]], ...T.in.way(by[1], by[2])]; if (w.length < 6) continue; const run = finish({ i: runs.length, from: E.i, to: T.i, seq: [] }, w); run.hop = run.shift = true; run.names.push(T.name); runs.push(run); shifts[E.i] = run; }

    function under(run, E) { return ALP && E.kind === 'tram' && run.end < E.load.y - 1.3; } // came out below the platform instead of on it
    function stitch({ L, E, nodes, seq }) {
      const a = nodes[0], b = nodes[nodes.length - 1], p = L.out.way(X[a], Z[a]); p.pop(); for (const i of nodes) p.push([X[i], Z[i]]); p.push(...E.in.way(X[b], Z[b]).slice(1));
      const run = finish({ i: runs.length, from: L.i, to: E.i, seq }, p, L.unload.exitYaw); if (!under(run, E)) runs.push(run);
    }

    // ski the raw line with skis that cannot turn on the spot: bends get a radius, corners get cut
    function follow(raw, yaw0, first) {
      const q = resample(raw, 2), n = q.length, end = q[n - 1], P = [q[0]]; let [x, z] = q[0], h = yaw0, i = 0; if (h === undefined) { const e = q[min(n - 1, 4)]; h = yawTo(q[0], e); }
      for (let g = 0; g < n * 2 + 60; g++) { const left = hypot(end[0] - x, end[1] - z); if (i >= n - 1 && left < 3) break; const last = left < 12 && i > n - 12, look = last ? 4 : clamp(2.5 + gap(x, z) * 1.3, 4, 9), bend = last || look < 7 ? 0.5 : g < 22 ? 0.32 : 0.26;
        for (let k = min(n - 1, i + 12), l2 = look * look * 1.001; k > i; k--) { const dx = q[k][0] - x, dz = q[k][1] - z; if (dx * dx + dz * dz < l2 && hypot(dx, dz) < look) { i = k; break; } } const t = q[min(n - 1, i + 1)];
        let d = wrap(atan2(t[0] - x, z - t[1]) - h); if (first && g < 14 && abs(d) > 1) d = abs(d) * first; if (g > 1 || yaw0 === undefined) h += clamp(d, -bend, bend); x += sin(h) * 2; z -= cos(h) * 2; P.push([x, z]); }
      P.push(end); return P;
    }

    function finish(run, raw, yaw0) {
      let path = follow(raw, yaw0, 0); if (yaw0 !== undefined && raw.length > 3 && abs(wrap(yawTo(raw[0], raw[min(raw.length - 1, 4)]) - yaw0)) > 1) { let c = hits(path, 45) * 8 + path.length; for (const s of [-1, 1]) { const q = follow(raw, yaw0, s), v = hits(q, 45) * 8 + q.length; if (v < c) { c = v; path = q; } } } // turn round on the side with room
      let p = resample(path, STEP); const n0 = p.length;
      // an elastic band: straightens corners, keeps off the trees. The first and last steps keep their direction
      const x = new Float64Array(n0), z = new Float64Array(n0); p.forEach((q, i) => { x[i] = q[0]; z[i] = q[1]; }); const ox = x.slice(), oz = z.slice();
      for (let it = 0; it < 6; it++) for (let i = 2; i < n0 - 1; i++) { const mx = (x[i - 1] + x[i + 1]) / 2, mz = (z[i - 1] + z[i + 1]) / 2, c4 = i > 1 && i < n0 - 2 ? 1 : 0;
        let tx = mx, tz = mz; if (c4) { tx = (4 * (x[i - 1] + x[i + 1]) - x[i - 2] - x[i + 2]) / 6; tz = (4 * (z[i - 1] + z[i + 1]) - z[i - 2] - z[i + 2]) / 6; tx = mix(tx, mx, 0.12); tz = mix(tz, mz, 0.12); }
        const hold = i < 9 ? 0.3 : 0.03; let nx = x[i] + (tx - x[i]) * 0.6 + (ox[i] - x[i]) * hold, nz = z[i] + (tz - z[i]) * 0.6 + (oz[i] - z[i]) * hold; const g = gap(nx, nz);
        const bits = i < 8 && yaw0 !== undefined ? 3 : 7; if (g < 5 && (bits === 7 || !free(nx, nz, 3)) && gradAt(nx, nz)) { const k = min(1.2, (5 - g) * 0.16); nx += grad[0] * k; nz += grad[1] * k; }
        if (g > 1 || free(nx, nz, bits) || !free(x[i], z[i], bits)) { x[i] = nx; z[i] = nz; } }
      for (let i = 2; i < n0 - 1; i++) if (!free(x[i], z[i], i < 8 ? 3 : 7)) { let m = 100, b = null; for (const q of raw) { const d = (q[0] - x[i]) ** 2 + (q[1] - z[i]) ** 2; if (d < m && free(q[0], q[1], 3)) { m = d; b = q; } } if (b) { x[i] = b[0]; z[i] = b[1]; } } // back onto the way that is known to be free
      p = resample(Array.from(x, (v, i) => [v, z[i]]), STEP);
      const mid = (a, b) => free((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 2); // last look: any point or half-way point too close to something steps aside
      const clear = () => {
        for (let it = 0; it < 4; it++) for (let i = 2; i < p.length - 1; i++) { const a = p[i - 1], b = p[i + 1], c = p[i]; if (free(c[0], c[1], 2) && mid(a, c) && mid(c, b)) continue; let best = c, bs = 1e9;
        for (let u = -4; u <= 4; u++) for (let v = -4; v <= 4; v++) { const q = [c[0] + u * 0.9, c[1] + v * 0.9], sc = (free(q[0], q[1], 2) ? 0 : 300) + (mid(a, q) ? 0 : 150) + (mid(q, b) ? 0 : 150) + (free(q[0], q[1], 1) ? 0 : 4) + (q[0] - (a[0] + b[0]) / 2) ** 2 + (q[1] - (a[1] + b[1]) / 2) ** 2 + (u * u + v * v) * 0.1; if (sc < bs) { bs = sc; best = q; } } p[i] = best; } };
      clear();
      for (let it = 0; it < 8; it++) { let any = false; for (let i = 1; i < p.length - 1; i++) { const a = p[i - 1], b = p[i], c = p[i + 1], ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1]; if (ux * vx + uz * vz > 0.8 * hypot(ux, uz) * hypot(vx, vz)) continue; // round off what is left of a corner
          const q = [(a[0] + c[0] + 0.6 * b[0]) / 2.6, (a[1] + c[1] + 0.6 * b[1]) / 2.6]; if (free(q[0], q[1], 2) && mid(a, q) && mid(q, c)) { p[i] = q; any = true; } } if (!any) break; }
      clear();
      const n = p.length, F = new Float32Array(n * 5), h = new Float32Array(n);
      let len = 0; for (let i = 0; i < n; i++) { F[i * 5] = p[i][0]; F[i * 5 + 1] = p[i][1]; h[i] = floor3 ? floor3(p[i][0], p[i][1], i ? h[i - 1] : 1e9) : G(p[i][0], p[i][1]); if (i) len += hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); }
      const ds = len / (n - 1), side = (i, t, s) => { const j = min(n - 2, i), px = mix(p[j][0], p[j + 1][0], t), pz = mix(p[j][1], p[j + 1][1], t), a = p[max(0, j - 1)], b = p[min(n - 1, j + 2)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (-(b[1] - a[1]) / l) * s, nz = ((b[0] - a[0]) / l) * s; let d = 0; while (d < WIDE && free(px + nx * (d + 1.5), pz + nz * (d + 1.5), 7)) d += 1.5; while (d < WIDE && free(px + nx * (d + 0.5), pz + nz * (d + 0.5), 7)) d += 0.5; return d; };
      for (const s of [0, 1]) { const w = new Float32Array(2 * n); for (let k = 0; k < 2 * n; k++) w[k] = side(k >> 1, (k & 1) / 2, s ? 1 : -1);
        const o = 2 + s; for (let i = 0; i < n; i++) F[i * 5 + o] = min(w[max(0, 2 * i - 1)], w[2 * i], w[min(2 * n - 1, 2 * i + 1)]);
        for (let i = 1; i < n; i++) F[i * 5 + o] = min(F[i * 5 + o], F[i * 5 - 5 + o] + 2.4); for (let i = n - 2; i >= 0; i--) F[i * 5 + o] = min(F[i * 5 + o], F[i * 5 + 5 + o] + 2.4); }
      let climb = 0, low = 1e9, steep = 0; for (let i = 0; i < n; i++) { const a = max(0, i - 1), b = min(n - 1, i + 1); F[i * 5 + 4] = (h[a] - h[b]) / ((b - a) * ds); if (h[i] < low) low = h[i]; climb = max(climb, h[i] - low); if (i >= 6) steep = max(steep, (h[i - 6] - h[i]) / (6 * ds)); }
      run.len = len; run.n = n; run.ds = ds; run.pts = F; run.climb = climb; run.steep = steep; run.drop = h[0] - h[n - 1]; if (ALP) run.end = h[n - 1];
      const names = [], tr2 = []; let lv = 0, pw = 0, pl = 0; for (const [t, c] of run.seq || []) { if (counts(t, c)) { lv = max(lv, RANK[trails[t].level] || 0); tr2.push(t); if (label(t) && !names.includes(label(t))) names.push(label(t)); } pw += (POP[trails[t].level] || 1) * c; pl += c; }
      run.names = names; run.trails = tr2; run.level = LEVELS[lv]; run.pop = pl ? pw / pl : 1; delete run.seq; return run;
    }

    // ---------- looking things up
    function at(run, s, out = {}) {
      const F = run.pts, u = clamp(s / run.ds, 0, run.n - 1), i = min(run.n - 2, floor(u)), t = u - i, a = i * 5, b = a + 5; out.x = mix(F[a], F[b], t); out.z = mix(F[a + 1], F[b + 1], t); out.wl = mix(F[a + 2], F[b + 2], t); out.wr = mix(F[a + 3], F[b + 3], t); out.slope = mix(F[a + 4], F[b + 4], t);
      const p = max(0, a - 5), q = min((run.n - 1) * 5, b + 5), dx = mix(F[b] - F[p], F[q] - F[a], t), dz = mix(F[b + 1] - F[p + 1], F[q + 1] - F[a + 1], t); out.yaw = atan2(dx, -dz); return out; // heading turns evenly from point to point
    }
    function nearest(run, x, z, hint) {
      const F = run.pts, n = run.n; let a = 0, b = n - 2, bd = 1e18, bs = 0; const h = Number.isFinite(hint); if (h) { const c = floor(hint / run.ds); a = clamp(c - 6, 0, n - 2); b = clamp(c + 9, 0, n - 2); }
      const scan = () => { for (let i = a; i <= b; i++) { const k = i * 5, ax = F[k], az = F[k + 1], dx = F[k + 5] - ax, dz = F[k + 6] - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1), ex = ax + dx * t - x, ez = az + dz * t - z, d = ex * ex + ez * ez; if (d < bd) { bd = d; bs = (i + t) * run.ds; } } };
      scan(); if (h && bd > 3600) { a = 0; b = n - 2; scan(); } return bs;
    }

    // levels: a lift is novice if a novice can ski from its top to a lift that is novice too
    for (const r of runs) if (!r.shift) lifts[r.from].runs.push(r.i);
    for (const v of [0, 1]) { const ok = new Set(lifts.filter((l) => l.level === 'advanced').map((l) => l.i)); for (let ch = true; ch; ) { ch = false; for (const i of ok) if (!lifts[i].runs.some((k) => RANK[runs[k].level] <= v && ok.has(runs[k].to))) { ok.delete(i); ch = true; } } for (const i of ok) lifts[i].level = LEVELS[v]; }

    function choose(rng, liftI, npc) {
      const L = lifts[liftI] || lifts[0], p = (npc && npc.p) || {}, cap = p.maxLevel in RANK ? RANK[p.maxLevel] : 2, sk = Number.isFinite(p.skill) ? p.skill : cap / 2; if (!L || !L.runs.length) return runs[0] || null;
      let sum = 0; const w = L.runs.map((k) => { const r = runs[k], v = RANK[r.level], over = max(0, v - cap), stay = max(0, RANK[lifts[r.to].level] - cap); let q = r.pop * (r.weight || 1); if (r.hop) return sum; if (ALP && lifts[r.to].kind === 'tram') q *= 2.5;
        q *= over ? 0.05 ** over * Math.exp(-r.steep * 6) : 1; q *= stay ? 0.05 : 1; const like = clamp(sk * (ALP ? 3.2 : 2.2), 0, cap); q *= Math.exp(-0.55 * (v - like) * (v - like)); if (p.style === 'bomber' && v >= 2) q *= 1.6; if ((p.style === 'cautious' || p.style === 'wedge') && v) q *= Math.exp(-r.steep * 3); return (sum += q); });
      if (ALP) { const ok = (r) => r.hop && RANK[lifts[r.to].level] <= cap; let h = 0, add = 0; const all = sum || 1; for (const k of L.runs) if (ok(runs[k])) h++; if (h) { L.runs.forEach((k, i) => { const r = runs[k]; if (ok(r)) add += (all * (lifts[r.to].kind ? 0.5 : 0.25)) / h; w[i] += add; }); sum = w[w.length - 1]; } }
      const u = clamp(typeof rng === 'function' ? rng() : 0.5, 0, 0.999999) * sum; let i = 0; while (i < w.length - 1 && w[i] <= u) i++; return runs[L.runs[i]];
    }

    // ---------- magic carpets: up the belt, a wide easy loop down one side or the other
    const carpets = []; world.lifts.forEach((l) => { if (l.type === 'chair_lift' || /tub/i.test(l.name) || l.name === 'Wow' || l.type === 'tram' || l.type === 'tunnel') return; // Pow and Wow share one track
      const up = l.pts.map((q) => q.slice()); if (G(...up[0]) > G(...up[up.length - 1])) up.reverse(); const a = up[0], b = up[up.length - 1], len = hypot(b[0] - a[0], b[1] - a[1]), f = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], r = [-f[1], f[0]], yaw = atan2(f[0], -f[1]), P = (u, w) => [a[0] + f[0] * u + r[0] * w, a[1] + f[1] * u + r[1] * w];
      focus(a[0], a[1], 40); const C = { i: carpets.length, name: l.name, type: l.type, speed: l.type === 'rope_tow' ? 1.3 : 0.7, up, line: [], board: [], unload: { x: b[0], z: b[1], yaw, exit: [] }, runs: [] }; let best = -1;
      for (const s of [-1, 1, 0]) for (const w of [0.3, 0.9, 1.5]) { const q = []; for (let d = 1.3; d < 14 && q.length < 7; d += 1.35) { const p = P(-d, s * w * max(0, d - 1.3) * 0.8); if (room(p[0], p[1], 2) < 0.6 || !free(p[0], p[1], 1)) break; q.push(p); } if (q.length > best) { best = q.length; C.line = q.length ? q : [P(-1, 0)]; } }
      C.line = C.line.map((p, i) => [p[0], p[1], i ? yawTo(p, C.line[i - 1]) : yaw]); C.board = [C.line[0], a]; const tail = C.line[C.line.length - 1], tops = [0, -0.6, 0.6, -1.2, 1.2, -1.7, 1.7].map((h) => { const o = P(len + 1 + cos(h) * 4.5, sin(h) * 4.5); return { o, v: gap(o[0], o[1]) - abs(h) * 0.5 - (free(o[0], o[1]) ? 0 : 9) }; }).sort((p, q) => q.v - p.v), e = tops[0].o; if (tops[0].v < -5) return; C.unload.exit = [P(len + 1, 0), e];
      const F = field(tail[0], tail[1], 90, false); // down one side of the belt or the other, by a point out on the snow
      const done = (run) => { run.level = 'novice'; if (run.climb > 2.5 || run.drop < 3) return false; C.runs.push(run.i); runs.push(run); return true; }, id = () => ({ i: runs.length, from: -1 - C.i, to: -1 - C.i, carpet: C.name, seq: [] });
      for (let t = 0; t < trails.length; t++) if (last[t] >= first[t] && trails[t].level === 'novice' && count(t) < 30) { const i = first[t], k = last[t]; if (hypot(X[i] - e[0], Z[i] - e[1]) > 32 || F.cost(X[k], Z[k]) > 160) continue; const raw = [e]; let j = i; while (j < k - 4 && (hypot(X[j] - e[0], Z[j] - e[1]) < 5 || (X[j] - e[0]) * (X[k] - X[i]) + (Z[j] - e[1]) * (Z[k] - Z[i]) < 0)) j++; for (let q = j; q <= k; q++) raw.push([X[q], Z[q]]); // the mapped beginner trail beside it
        const run = finish(id(), [...raw, ...F.way(X[k], Z[k]).slice(1)]); run.trails.push(t); if (label(t)) run.names.push(label(t)); done(run); }
      for (const s of [-1, 1]) for (const w of [15, 11, 7]) { const m = P(len * 0.62, s * w), m2 = P(len * 0.25, s * w), t = P(len * 0.9, s * w * 0.8); if (![m, m2].every((q) => free(q[0], q[1])) || !sees(...e, ...m) || !sees(...m, ...m2) || F.cost(...m2) > 1e8) continue;
        const run = finish(id(), [e, ...(free(t[0], t[1]) ? [t] : []), m, m2, ...F.way(m2[0], m2[1]).slice(1)]);
        if (!run.names.length) run.names.push(C.name); done(run); break; }
      if (C.runs.length) carpets.push(C); });

    // ---------- slow down near lifts, more the closer you get
    const slow = []; for (const L of lifts) { const e = L.unload.exit[L.unload.exit.length - 1], q = L.line[L.line.length - 1]; slow.push({ x: L.load.x, z: L.load.z, r: 16, v: 4 }, { x: q[0], z: q[1], r: 9, v: 3 }, { x: e[0], z: e[1], r: 10, v: 3.5 }); } for (const C of carpets) slow.push({ x: C.up[0][0], z: C.up[0][1], r: 12, v: 2.5 });
    const slowAt = (x, z) => { let v = 99; for (const q of slow) { const d = hypot(q.x - x, q.z - z) - q.r; if (d < 70) v = min(v, q.v + max(0, d) * 0.22); } return v; };

    // ---------- places to stand about: at trail edges, at the tops and the bases, clear of every line
    const stops = [], busy = new Uint8Array(ceil(W / 2) * ceil(D / 2)), BW = ceil(W / 2);
    for (const r of runs) for (let i = 0; i < r.n; i++) { const x = r.pts[i * 5], z = r.pts[i * 5 + 1], b = min(r.n - 1, i + 1) * 5; for (const t of [0, 0.5]) { const cx = floor(mix(x, r.pts[b], t) / 2), cz = floor(mix(z, r.pts[b + 1], t) / 2); for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) busy[(cz + j) * BW + cx + k] = 1; } }
    const calm = (x, z) => free(x, z) && !busy[floor(z / 2) * BW + floor(x / 2)], apart = (x, z, d) => !stops.some((q) => abs(q.x - x) < d && hypot(q.x - x, q.z - z) < d), o = {};
    for (const L of lifts) for (const [kind, c, yaw, face] of [['summit', L.unload.exit[L.unload.exit.length - 1], L.unload.exitYaw, 0], ['base', L.line[L.line.length - 1], 0, 1]]) for (let k = 0, got = 0; k < 90 && got < 8; k++) { const a = yaw + k * 2.4, d = 6 + k * 0.22, x = c[0] + sin(a) * d, z = c[1] - cos(a) * d;
      if (!calm(x, z) || !apart(x, z, 1.7) || !sees(c[0], c[1], x, z) || abs(G(x, z) - G(c[0], c[1])) > d * 0.3) continue; stops.push({ x, z, yaw: face ? yawTo([x, z], [L.unload.x, L.unload.z]) : atan2(G(x - 5, z) - G(x + 5, z), -(G(x, z - 5) - G(x, z + 5))), kind, run: -1, s: 0, lift: L.i, room: 1.5 }); got++; }
    for (const r of runs) if (!r.carpet) for (let s = 90 + (r.i % 5) * 22, k = r.i; s < r.len - 90; s += 65, k++) { at(r, s, o); const side = k & 1 ? 1 : -1, w = (side > 0 ? o.wr : o.wl) - 0.7; if (w < 4.5 || o.wl + o.wr < 9) continue; const off = min(w, 13) * side, x = o.x + cos(o.yaw) * off, z = o.z + sin(o.yaw) * off;
      if (calm(x, z) && apart(x, z, 75)) stops.push({ x, z, yaw: o.yaw - side * 0.9, kind: 'edge', run: r.i, s, lift: r.to, room: w - 3 }); }

    for (const L of lifts) { for (const k of ['found', 'has', 'f', 'r', 'o', 'HG']) delete L[k]; delete L.out; delete L.in; delete L.up; delete L.down; if (ALP) { delete L.easy; delete L.soft; } }
    return { lifts, runs, shifts, carpets, stops, slow, slowAt, choose, at, nearest, free };
  };
})();
