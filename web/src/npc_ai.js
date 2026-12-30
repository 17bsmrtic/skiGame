// How the other skiers ski. Pure logic: no DOM, no WebGL, no Math.random; every skier carries his own seeded dice.
//
// const ai = NV.npcAI(world, engine, routes, models?)   models only adds solids (cars, huts, terminals) to keep clear of
//   ai.start(npc, run)          put him at the top of `run` (npc.x, z, yaw, v are kept: he pushes off from where he stands)
//   ai.step(npc, dt, t, ctx)    near: turns, edges, wedges, stops and looks out for others on the real snow. ctx {player, neighbours(x, z, r, out)}
//   ai.far(npc, dt, t)          far: the same skier as an S-curve along the run at the same average speed
//   Both keep npc.route.s / off up to date and set npc.route.done near the end of the run; calling either after the other is smooth.
//   ai.clear(x, z)              metres to the nearest tree or solid thing (0..25)
//   npc.ai is private to this file. npc.ai.act: 'go' | 'pull' (pulling over) | 'rest' | 'check' (looking uphill before going)
//
// Near model: a direction of travel and a speed on the surface. The skis are edged to one side until the direction has swung far enough
// away from the way down the run, then rolled over: that alone gives round, linked turns. How far he lets it swing is how he controls his speed.
(() => {
  const NV = (window.NV = window.NV || {});
  const G = 9.81, PI = Math.PI, TAU = PI * 2;
  const { sin, cos, abs, hypot, exp, min, max, atan2, atan, floor, sign, sqrt, round } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k;
  const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const wrap = (a) => a - TAU * round(a / TAU), fin = (v, d) => (Number.isFinite(v) ? v : d);

  // A swing away from the run (rad), Amax when he must slow down, lat sideways hold m/s2, roll seconds edge to edge, skid 0..1 how much he smears, sC slope he is happy on
  const STYLE = {
    wedge:            { A: 0.72, Amax: 1.05, lat: 2.4, roll: 0.60, skid: 0.15, v: 2.6, R: 5, rest: 55 },
    'wedge-christie': { A: 0.86, Amax: 1.15, lat: 3.4, roll: 0.48, skid: 0.45, v: 4.4, R: 7, rest: 80 },
    cautious:         { A: 1.00, Amax: 1.25, lat: 3.4, roll: 0.50, skid: 0.50, v: 4.6, R: 7.5, rest: 80 },
    parallel:         { A: 0.84, Amax: 1.22, lat: 6.0, roll: 0.32, skid: 0.28, v: 7.5, R: 9, rest: 110 },
    carver:           { A: 0.88, Amax: 1.18, lat: 9.0, roll: 0.30, skid: 0.04, v: 10, R: 14, rest: 150 },
    bomber:           { A: 0.17, Amax: 1.05, lat: 8.0, roll: 0.34, skid: 0.10, v: 14, R: 22, rest: 210 },
  };
  const MU = 0.035, SUB = 1 / 28;

  NV.npcAI = function (world, engine, routes, models) {
    const W = engine.W || 2000, D = engine.D || 2000, deck = NV.npcFloor ? NV.npcFloor(engine, models) : null; let refY = 1e9; const hAt = deck ? (x, z) => deck(x, z, refY) : engine.heightAt; // refY: where his feet are, to tell a bridge from what is under it

    // ---------- distance to the nearest tree, tower or wall: one byte per 2 m cell, in 0.1 m
    const CELL = 2, NX = Math.ceil(W / CELL), NZ = Math.ceil(D / CELL), field = new Uint8Array(NX * NZ).fill(255);
    (() => {
      const put = (x, z, r) => { const i0 = max(0, floor((x - r) / CELL - 1)), i1 = min(NX - 1, floor((x + r) / CELL + 1)), j0 = max(0, floor((z - r) / CELL - 1)), j1 = min(NZ - 1, floor((z + r) / CELL + 1));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const d = max(0, hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z) - r) * 10, k = j * NX + i; if (d < field[k]) field[k] = d; } };
      const T = engine.trees; for (let i = 0; i < T.length; i += 5) put(T[i], T[i + 2], 0.18 + T[i + 3] * 0.007);
      const edge = (a, b) => { const n = Math.ceil(hypot(b[0] - a[0], b[1] - a[1]) / 1.5) || 1; for (let i = 0; i <= n; i++) put(mix(a[0], b[0], i / n), mix(a[1], b[1], i / n), 0.3); };
      const poly = (p, open) => { for (let i = 0; i < p.length - (open ? 1 : 0); i++) edge(p[i], p[(i + 1) % p.length]); };
      for (const l of world.lifts || []) if (l.type === 'chair_lift') for (const q of l.pts) put(q[0], q[1], 0.6);
      for (const b of world.buildings || []) if (b.solid !== false) poly(b.pts);
      if (deck && models.tram && models.tram.docks) for (const k of ['base', 'top']) { const K = models.tram.docks[k]; for (const q of K.rects || []) if (!q.mouth) for (let x = q.a0; x <= q.a1; x += 1) for (let v = q.v0; v <= q.v1; v += 1) { const p = K.at(x, v); put(p[0], p[1], 0.3); } } // the tram halls are for walking
      for (const q of (models && models.solids) || []) { const p = Array.isArray(q) ? q : q.pts || q.p; if (p) poly(p, q.line); else if (q.r > 0) put(q.x, q.z, q.r); }
      for (let j = 0, k = 0; j < NZ; j++) for (let i = 0; i < NX; i++, k++) { let v = field[k]; if (i && field[k - 1] + 20 < v) v = field[k - 1] + 20; if (j) { const u = k - NX; if (field[u] + 20 < v) v = field[u] + 20; if (i && field[u - 1] + 28 < v) v = field[u - 1] + 28; if (i < NX - 1 && field[u + 1] + 28 < v) v = field[u + 1] + 28; } field[k] = v; }
      for (let j = NZ - 1, k = NX * NZ - 1; j >= 0; j--) for (let i = NX - 1; i >= 0; i--, k--) { let v = field[k]; if (i < NX - 1 && field[k + 1] + 20 < v) v = field[k + 1] + 20; if (j < NZ - 1) { const u = k + NX; if (field[u] + 20 < v) v = field[u] + 20; if (i && field[u - 1] + 28 < v) v = field[u - 1] + 28; if (i < NX - 1 && field[u + 1] + 28 < v) v = field[u + 1] + 28; } field[k] = v; }
    })();
    if (deck) for (const d of deck.decks) if (d.axis) { const { a, u, long, wide } = d.axis; for (let s = 0; s <= long; s += 0.7) for (let w = -wide / 2; w <= wide / 2; w += 0.7) { const k = floor((a[1] + u[1] * s + u[0] * w) / CELL) * NX + floor((a[0] + u[0] * s - u[1] * w) / CELL), v = max(8, (wide / 2 - abs(w)) * 10); if (field[k] < v) field[k] = v; } } // on a bridge the rails are close: that is all right
    const cg = { x: 0, z: 0 }; // way out of the trees, set by clear()
    function clear(x, z) {
      const u = clamp(x / CELL - 0.5, 0, NX - 1.01), v = clamp(z / CELL - 0.5, 0, NZ - 1.01), i = floor(u), j = floor(v), fx = u - i, fz = v - j, k = j * NX + i, a = field[k], b = field[k + 1], c = field[k + NX], d = field[k + NX + 1];
      cg.x = (b - a) * (1 - fz) + (d - c) * fz; cg.z = (c - a) * (1 - fx) + (d - b) * fx;
      return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz) * 0.1;
    }

    // ---------- runs: a smooth centre line with the free width on both sides (lo < 0 < hi, + = right looking down)
    const paths = new WeakMap(), EMPTY = { pts: [], len: 0 };
    const runOf = (r) => (typeof r === 'number' ? routes && routes.runs && routes.runs[r] : r) || EMPTY;
    function pathOf(run) {
      let p = paths.get(run); if (p) return p;
      const q = run.pts, n = max(2, floor(q.length / 5)), F = () => new Float32Array(n), X = F(), Z = F(), TX = F(), TZ = F(), LO = F(), HI = F(), SL = F(), S = F();
      for (let i = 0; i < n; i++) { X[i] = fin(q[i * 5], 0); Z[i] = fin(q[i * 5 + 1], 0); }
      for (let k = 0; k < 3; k++) { let px = X[0], pz = Z[0]; for (let i = 1; i < n - 1; i++) { const x = X[i], z = Z[i]; X[i] = (px + 2 * x + X[i + 1]) / 4; Z[i] = (pz + 2 * z + Z[i + 1]) / 4; px = x; pz = z; } }
      for (let i = 1; i < n; i++) S[i] = S[i - 1] + hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]);
      for (let i = 0; i < n; i++) { const a = max(0, i - 2), b = min(n - 1, i + 2), dx = X[b] - X[a], dz = Z[b] - Z[a], l = hypot(dx, dz) || 1; TX[i] = dx / l; TZ[i] = dz / l; }
      const len = run.len > 0 ? run.len : S[n - 1] || 1, step = len / (n - 1); // s counts metres along the run as given; smoothing the line shortens it by a hair
      for (let i = 0; i < n; i++) { // scan sideways for the widest free stretch near the middle
        const more = (w) => clamp(w < 6 ? w + 1.8 : w + 0.5, 1.5, 40), wl = more(fin(q[i * 5 + 2], 8)), wr = more(fin(q[i * 5 + 3], 8)); /* in the woods the last metre before the trees counts too */ let lo = 0, hi = 0, on = null, best = -1e9;
        for (const room of [1.5, 0.55]) { if (best > 6.5) break; on = null; best = -1e9; for (let u = -wl; u <= wr + 1; u += 1) { const ok = u <= wr && clear(X[i] - TZ[i] * u, Z[i] + TX[i] * u) > room; if (ok && on === null) on = u; if (!ok && on !== null) { const e = u - 1, sc = e - on - (on > 0 ? on * 2 : e < 0 ? -e * 2 : 0); if (sc > best) { best = sc; lo = on; hi = e; } on = null; } } }
        if (best < 1) { lo = -min(wl, 2); hi = min(wr, 2); } LO[i] = lo; HI[i] = hi;
      }
      const shrink = (A, s) => { const B = A.slice(); for (let i = 0; i < n; i++) for (let j = max(0, i - 2); j <= min(n - 1, i + 2); j++) { const v = A[j] - s * max(0, abs(i - j) - 1) * 1.2; if (s * v < s * B[i]) B[i] = v; } return B; }; // see a narrowing coming
      const lo = shrink(LO, -1), hi = shrink(HI, 1); for (let i = 0; i < n; i++) if (hi[i] - lo[i] < 2) { const m = (LO[i] + HI[i]) / 2; lo[i] = m - 1; hi[i] = m + 1; }
      if (deck) for (let i = 0; i < n; i++) { const M = deck.middle(X[i], Z[i], 3); if (!M) continue; const c = -(M.x - X[i]) * TZ[i] + (M.z - Z[i]) * TX[i]; // a bridge: one behind the other over the middle, and lined up before it begins
        for (let j = max(0, i - 14); j <= min(n - 1, i + 3); j++) { const w = 1 + max(0, abs(i - j) - 4) * 0.8; lo[j] = max(lo[j], c - w); hi[j] = min(hi[j], c + w); if (hi[j] - lo[j] < 1.8) { lo[j] = c - 0.9; hi[j] = c + 0.9; } } }
      const H = F(); for (let i = 0; i < n; i++) { const m = (lo[i] + hi[i]) / 2; refY = i ? H[i - 1] : 1e9; H[i] = hAt(X[i] - TZ[i] * m, Z[i] + TX[i] * m); }
      for (let i = 0; i < n; i++) { const a = max(0, i - 2), b = min(n - 1, i + 2); SL[i] = (H[a] - H[b]) / ((b - a) * step || 1); }
      p = { n, X, Z, TX, TZ, LO: lo, HI: hi, SL, len, step }; paths.set(run, p); return p;
    }
    const P = { x: 0, z: 0, tx: 0, tz: 1, lo: -1, hi: 1, sl: 0 }, Q = { ...P };
    function at(p, s, o) {
      const u = clamp(s / p.step, 0, p.n - 1.0001), i = floor(u), f = u - i, L = (A) => A[i] + (A[i + 1] - A[i]) * f;
      o.x = p.X[i] + (p.X[i + 1] - p.X[i]) * f; o.z = p.Z[i] + (p.Z[i + 1] - p.Z[i]) * f; let tx = p.TX[i] + (p.TX[i + 1] - p.TX[i]) * f, tz = p.TZ[i] + (p.TZ[i + 1] - p.TZ[i]) * f; const l = sqrt(tx * tx + tz * tz) || 1; o.tx = tx / l; o.tz = tz / l;
      o.lo = L(p.LO); o.hi = L(p.HI); o.sl = L(p.SL); return o;
    }
    function locate(p, a, x, z, wide) {
      if (wide) { let m = 1e18; for (let i = 0; i < p.n; i++) { const d = (p.X[i] - x) ** 2 + (p.Z[i] - z) ** 2 + (a.s >= 0 ? (i * p.step - a.s) ** 2 * 0.02 : 0); if (d < m) { m = d; a.s = i * p.step; } } }
      for (let k = wide ? 4 : 2; k > 0; k--) /* only ever onward: some runs double back on themselves */ { at(p, a.s, P); a.s = clamp(a.s + clamp((x - P.x) * P.tx + (z - P.z) * P.tz, wide ? -6 : 0, 6), 0, p.len); }
      at(p, a.s, P); a.off = -(x - P.x) * P.tz + (z - P.z) * P.tx;
    }

    // ---------- who he is, and his groups
    const rnd = (a) => { let t = (a.dice = (a.dice + 0x6d2b79f5) | 0); t = Math.imul(t ^ (t >>> 15), 1 | t); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const groups = new Map();
    const foot = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
    const SK = ['edge', 'carve', 'skid', 'brake', 'wedge', 'tuck', 'crouch', 'pole', 'skate', 'lean', 'look', 'wave', 'sit', 'bar', 'talk'];
    function mind(npc) {
      let a = npc.ai; if (a) return a;
      const p = npc.p || {}, board = !!p.board, S = STYLE[p.style] || STYLE.parallel;
      a = npc.ai = { dice: (fin(npc.seed, npc.i || 0) * 2654435761) | 0, S, board, kid: npc.type === 'kid' && S === STYLE.wedge, h: fin(p.h, 1.7), skill: clamp(fin(p.skill, 0.5), 0, 1), vC: fin(p.vCruise, S.v), vM: 0, R: fin(p.turnR, S.R), per: fin(p.turnPeriod, 0), poles: p.poles !== false && !board, goofy: false,
        run: null, act: 'go', d: 0, v: 0, ts: 1, e: 0, ev: 0, slip: 0, sk: 0, wd: 0, w: 0, turnT: 0, s: -1, off: 0, line: 0, lane: 0, segEnd: 0, sA: 1, sR: 1, pat: 'S', phase: 0, amp: 0, rx: 0, rz: 0, fresh: false, lastX: NaN, lastZ: NaN, lastY: 0, mode: '', far: false, vy: 0, dip: 0,
        think: 0, cap: 99, av: NaN, avT: 0, avN: -1, em: 0, chk: 0, tired: 0, side: 1, stopS: 0, wait: 0, why: '', actT: 0, checkT: 0, glance: 0, glanceT: 0, va: 0, stuck: 0, stuckS: 0, freeT: 0, air: 0, pole: 0, skate: 0, Dx: 0, Dz: 1, grp: null, u: 0, odo: 0, race: 0, rel: 0, hold: 0, jit: 1 };
      a.vM = fin(p.vMax, a.vC * 1.5); a.rhythm = clamp(fin(p.rhythm, 0.7), 0, 1); a.leanK = 0.7 + 0.45 * clamp(fin(p.lean, 0.6), 0, 1); a.fav = clamp(fin(p.line, 0), -1, 1); a.dare = clamp(fin(p.courage, a.skill), 0, 1); a.every = p.restRate > 0 ? clamp(60 / p.restRate, 35, 420) : S.rest; a.pause = clamp(fin(p.restFor, 12), 4, 40);
      a.A0 = S === STYLE.bomber || !(p.turnAmp > 0) ? S.A : clamp(mix(S.A, atan(sqrt(p.turnAmp / a.R)), 0.6), 0.6, 1.1); a.goofy = rnd(a) < 0.3; a.tired = a.every * (0.3 + rnd(a)); a.ts = rnd(a) < 0.5 ? -1 : 1; a.glanceT = 3 + rnd(a) * 8;
      if (!npc.sk) npc.sk = {}; for (const k of SK) npc.sk[k] = fin(npc.sk[k], 0);
      if (!npc.feet || npc.feet.length < 2) npc.feet = [foot(), foot()];
      join(npc, a); return a;
    }
    function join(npc, a) { // the crowd keeps groups in skiing order in npc.day.group; a bare id works too
      const G = npc.day && npc.day.group, g = npc.group; if (g === null || g === undefined) return; const id = typeof g === 'object' ? (g.id !== undefined ? g.id : g) : g; let q = groups.get(id);
      if (!q || (G && q.src !== G)) groups.set(id, (q = { id, src: G || null, list: (G && G.members) || [], lead: null, kind: (G && G.kind) || g.kind || '', gap: 3.6, run: null, trail: null, n: 0 }));
      if (!G && !q.list.includes(npc)) q.list.push(npc); a.grp = q; sort(q);
    }
    function sort(q) { // the instructor or a grown-up leads; the others keep their places behind
      if (!q.src) { const rank = (n) => (n.type === 'instructor' ? 0 : n.type === 'adult' || n.type === 'senior' ? 1 : 2) * 1e6 + n.i; q.list.sort((a, b) => rank(a) - rank(b)); }
      q.lead = q.list[0]; if (!q.lead) return; if (q.list.some((n) => n.type === 'instructor') || (q.src && q.src.snake)) q.kind = 'class'; else if (!q.kind || q.kind === 'class') q.kind = q.list.some((n) => n.type === 'kid') ? 'family' : 'friends';
      if (q.kind === 'class' && !q.trail) q.trail = new Float32Array(1024); if (q.src && q.src.gap > 0) q.gap = clamp(q.src.gap, 2.6, 5); q.wait = q.src && q.src.wait > 0 ? clamp(q.src.wait, 16, 90) : 0;
    }

    function segment(a, p) { // every so often people change their mind: other side of the run, longer or shorter turns
      const S = a.S; a.segEnd = a.s + 45 + 90 * rnd(a); const r = rnd(a), w = rnd(a); a.lane = clamp(a.fav * 0.7 + (rnd(a) + rnd(a) - 1) * 0.8, -1, 1); const loose = 1.3 - 0.8 * a.rhythm; a.sR = 1 + (rnd(a) - 0.45) * 0.7 * loose; a.sA = 1 + (rnd(a) - 0.5) * 0.3 * loose; a.pat = 'S'; a.race = 0;
      if (a.kid) { if (r < 0.3) { a.pat = 'pizza'; a.sA = 0.28; } else if (r < 0.45) { a.pat = 'wander'; a.sA = 1.15; a.sR = 1.5; a.segEnd = a.s + 25 + 25 * w; a.lane = w < 0.5 ? -0.95 : 0.95; } else a.sR = 0.9 + 0.8 * w; }
      else if (S === STYLE.wedge && r < 0.2) { a.pat = 'pizza'; a.sA = 0.35; }
      else if (S === STYLE.parallel && r < 0.28) { a.sR = 0.5; a.sA = 0.72; } // short swing
      else if (S === STYLE.carver && r < 0.3) a.sR = 1.45;
      else if (S === STYLE.bomber && r < 0.35) { a.sA = 2.6; a.sR = 1.3; } // a few big fast arcs
      if (a.grp && a.grp.kind === 'friends' && w < 0.35 && S !== STYLE.wedge) a.race = 1;
      if (a.grp && a.grp.kind === 'class') { a.pat = 'S'; a.sA = 1.05; a.sR = 1; a.lane *= 0.4; }
    }

    // the speed he wants here
    function wish(npc, a, o, left) {
      const over = max(0, o.sl - (0.10 + 0.32 * a.skill + 0.10 * a.dare)), room = o.hi - o.lo; let v = a.vC * (1 + 0.07 * sin(a.s * 0.021 + (npc.i || 0))) / (1 + 3.4 * over) * mix(0.7, 1, smooth(0.02, 0.12, o.sl)) * mix(0.72, 1, smooth(2, 4 + a.vC, room));
      if (a.grp && a.grp.kind === 'class' && a.grp.lead === npc) v = min(v, 3.1); if (a.race) v *= 1.15;
      if (left < 70) v = min(v, 1.3 + left * 0.085);
      return clamp(v, 1.1, a.vM);
    }
    const radius = (a, v) => { const A = max(0.35, a.A0 * a.sA), r0 = a.R * (0.55 + 0.45 * v / a.vC); return clamp((a.per > 0 ? sqrt(r0 * max(1, v * max(0.6, a.per - a.S.roll * 2) / (4 * A))) : r0) * a.sR, 2.2, 45); };

    // ---------- pulling over, resting, waiting for each other. Called a few times a second, near and far
    function social(npc, a, p, dt, ctx) {
      const q = a.grp, act = a.act, narrow = P.hi - P.lo < 7, left = p.len - a.s; a.tired -= dt; a.actT += dt;
      const cls = q && q.kind === 'class', follow = cls && q.lead !== npc && q.n && q.run === a.run;
      let last = 1e9, first = -1, mates = 0; if (q) for (const n of q.list) if (n !== npc && n.ai && n.ai.run && n.route && n.ai.run === a.run && (n.mode === 'ski' || n.mode === 'fall' || n.mode === 'getup')) { mates++; last = min(last, n.ai.s); first = max(first, n.ai.s); }
      if (act === 'go') {
        if (follow || left < 55 || a.s < 12) return;
        const snake = cls ? q.gap * q.list.length * 1.25 + 22 : 0; if (mates && a.s - last > max(snake, q.wait || (cls ? 24 : q.kind === 'family' ? 38 : 60)) * (a.race ? 1.6 : 1)) return over(a, p, 'wait');
        if (a.tired < 0) return over(a, p, 'rest');
      } else if (act === 'pull') { if (a.actT > 25) { a.act = 'go'; a.tired = 20; } }
      else if (act === 'rest') {
        a.wait -= dt; if (narrow) a.wait -= dt * 2;
        if (a.why === 'wait') { if (!mates || last > a.s - (cls ? q.gap * q.list.length * 1.25 + 9 : 9)) { if (a.wait > 6) a.wait = 2.5 + rnd(a) * 5; } }
        if (a.wait < 0) { a.act = 'check'; a.actT = 0; a.checkT = 1 + rnd(a) * 0.8; }
      } else if (act === 'check') { a.checkT -= dt; if (a.checkT < 0 && (a.actT > 9 || !ctx || !coming(npc, a, ctx))) { a.act = 'go'; a.actT = 0; a.tired = a.every * (0.55 + 0.9 * rnd(a)); a.ts = wrap(a.d - atan2(a.Dx, -a.Dz)) > 0 ? -1 : 1; a.turnT = 0; } }
    }
    function over(a, p, why) { // choose a wide place a little further on, never the middle and never a squeeze
      const ahead = clamp(a.v * a.v / 3 + 7, 9, 45); let best = 0, bs = 5; for (let d = ahead; d < ahead + 36; d += 6) { at(p, a.s + d, Q); const w = Q.hi - Q.lo - d * 0.05; if (w > bs) { bs = w; best = a.s + d; } }
      if (!best) { a.tired = 8; return; } a.act = 'pull'; a.actT = 0; a.why = why; a.stopS = best; a.side = a.off > (P.lo + P.hi) / 2 ? 1 : -1; if (rnd(a) < 0.15) a.side = -a.side; a.wait = why === 'wait' ? 70 : a.pause * (0.6 + 0.8 * rnd(a)); a.face = rnd(a) < 0.7 ? -a.side : a.side;
    }
    const near = [];
    function others(ctx, x, z, r) { near.length = 0; if (!ctx || !ctx.neighbours) return near; const q = ctx.neighbours(x, z, r, near); return Array.isArray(q) ? q : near; }
    function coming(npc, a, ctx) { // anybody bearing down on this spot?
      const hit = (n) => { const dx = n.x - npc.x, dz = n.z - npc.z, al = dx * a.Dx + dz * a.Dz, la = dx * -a.Dz + dz * a.Dx, v = (n.vx || 0) * a.Dx + (n.vz || 0) * a.Dz; return al < -1 && al > -32 && v > 1.5 && abs(la) < 5 && -al / v < 3.2; };
      for (const n of others(ctx, npc.x, npc.z, 32)) if (n !== npc && hit(n)) return true; const q = ctx.player; return !!(q && q.mode !== 'lift' && Number.isFinite(q.x) && hit(q));
    }

    // ---------- looking out: those below have the right of way, so change the line early, or wait behind them
    function lookOut(npc, a, ctx) {
      a.cap = 99; const mate = a.grp && a.grp.kind === 'class', rx = -a.Dz, rz = a.Dx, mc = a.line - a.off; let worst = 4.2;
      const see = (n, who, big) => {
        if (n === npc || n.mode === 'lift' || n.mode === 'board' || !Number.isFinite(n.x)) return;
        const dx = n.x - npc.x, dz = n.z - npc.z, al = dx * a.Dx + dz * a.Dz, la = dx * rx + dz * rz, nvx = n.vx || 0, nvz = n.vz || 0, va = nvx * a.Dx + nvz * a.Dz, vl = nvx * rx + nvz * rz;
        if (abs(al) + abs(la) > 60 || abs(n.y - npc.y) > 25) return; const same = mate && n.ai && n.ai.grp === a.grp;
        // about to touch, whoever is to blame
        const ux = nvx - npc.vx, uz = nvz - npc.vz, uu = ux * ux + uz * uz; if (uu > 0.4 && a.act === 'go') { const tc = -(dx * ux + dz * uz) / uu; if (tc > 0 && tc < (big ? 1.7 : 1.4)) { const cx = dx + ux * tc, cz = dz + uz * tc; if (cx * cx + cz * cz < (big ? 2.6 : 1.7) && (al > -0.6 || n.ai)) { const c = cx * cos(a.d) + cz * sin(a.d), sd = abs(c) > 0.15 ? -sign(c) : la > 0 ? -1 : 1; if (al > -0.6) { a.em = 0.45; a.ts = sd; } a.cap = min(a.cap, max(1, a.v * 0.6)); if (big && tc < 1 && a.v > 4 && !npc.bark && a.hold <= 0) { npc.bark = { kind: 'whoa', t: 0 }; a.hold = 12; } } } }
        if (same) { if (npc !== a.grp.lead && al > 0 && al < 2.2 && abs(la) < 1) a.cap = min(a.cap, max(0.3, va)); return; }
        if (al < -1) return;
        const close = a.va - va, tt = al < 2 ? 0 : close > 0.15 ? (al - 1.5) / close : 99; if (tt > 4.2) return;
        const pl = la + 0.4 * vl * min(tt, 1.5), stands = abs(va) + abs(vl) < 0.5, need = (big ? 2.6 : 1.7) + (stands ? 0.4 : 0.9) + 0.09 * a.v + (n.type === 'kid' ? 0.6 : 0);
        if (abs(pl - mc) > need) return; const c = a.off + pl, right = P.hi - c, left = c - P.lo; let sd = a.avN === who && a.avT > 0 ? (a.av > c ? 1 : -1) : 0;
        if (!sd) { const cr = abs(pl + need - mc) + (right < need * 0.8 ? 30 : 0), cl = abs(pl - need - mc) + (left < need * 0.8 ? 30 : 0); sd = min(cr, cl) > 28 ? 0 : cr < cl ? 1 : -1; }
        if (!sd) { a.cap = min(a.cap, max(stands ? 1 : 0.5, va + (al - 5) * 0.35)); return; }
        if (tt < worst) { worst = tt; a.av = c + sd * need; a.avT = 1.3; a.avN = who; }
        if (tt < 1.6 && abs(pl) < 1.8) a.cap = min(a.cap, max(1.2, va + al * 0.6));
      };
      for (const n of others(ctx, npc.x, npc.z, 8 + a.v * 2.6)) see(n, n.i, false);
      const pl = ctx && ctx.player; if (pl && pl.mode !== 'lift') see(pl, -7, true);
    }

    // ---------- the snow under him
    const g = { y: 0, x: 0, z: 0 };
    function surf(x, z) { const r = 1.3, a = hAt(x - r, z), b = hAt(x + r, z), c = hAt(x, z - r), d = hAt(x, z + r); g.x = (b - a) / (2 * r); g.z = (d - c) / (2 * r); g.y = (a + b + c + d) / 4; return g; }

    function enter(npc, a, dt) { // first time, or something else moved him in the meantime (lift, fall, reset)
      const run = runOf(npc.route && npc.route.run); if (!npc.route) npc.route = { run, s: 0, off: 0, lift: 0 };
      if (run !== a.run) { a.run = run; a.s = -1; a.segEnd = 0; a.act = 'go'; npc.route.done = false; a.tired = max(a.tired, 25); a.stuck = 0; if (a.grp && a.grp.lead === npc) { a.grp.run = run; a.grp.n = 0; } }
      // between two updates the crowd slides people straight on at their velocity: take that back, or they would cover the ground twice
      if (dt && a.mode === 'ski' && a.v > 0.01) { const dx = npc.x - a.lastX, dz = npc.z - a.lastZ, ux = npc.vx / a.v, uz = npc.vz / a.v, k = clamp(dx * ux + dz * uz, 0, a.v * dt * 1.05); if (k > 1e-6 && abs(dx * uz - dz * ux) < 0.6) { npc.x -= ux * k; npc.z -= uz * k; npc.y = a.lastY; } }
      const p = pathOf(run), moved = !(hypot(npc.x - a.lastX, npc.z - a.lastZ) < 1.5) || a.mode !== 'ski';
      if (moved) { npc.x = clamp(fin(npc.x, p.X[0]), 3, W - 4); npc.z = clamp(fin(npc.z, p.Z[0]), 3, D - 4); a.d = fin(npc.yaw, 0); a.v = clamp(fin(npc.v, 0), 0, 25); a.e = fin(npc.sk.edge, 0); a.ev = a.slip = a.sk = a.w = a.em = a.chk = a.vy = 0; a.air = 0; a.u = 0; a.far = false; if (a.act === 'pull') a.act = 'go'; if (a.s < 0) a.s = fin(npc.route.s, 0) || -1; locate(p, a, npc.x, npc.z, true); a.line = a.off; a.va = a.v * 0.7; a.stuckS = a.s; a.ts = wrap(a.d - atan2(P.tx, -P.tz)) > 0 ? -1 : 1; a.turnT = 0; if (a.act === 'rest' && a.v > 0.5) a.act = 'go'; a.lastX = npc.x; a.lastZ = npc.z; a.lastY = npc.y; }
      a.mode = 'ski'; return p;
    }
    function start(npc, run) { const a = mind(npc); if (!npc.route) npc.route = { run, s: 0, off: 0, lift: 0 }; npc.route.run = run; npc.route.s = 0; npc.route.off = 0; npc.route.done = false; a.run = null; a.mode = ''; a.act = 'go'; a.v = fin(npc.v, 0); enter(npc, a); if (!a.grp || a.grp.lead !== (a.grp.list[0] || null)) { a.grp = null; join(npc, a); } return npc; }

    // the instructor leaves a trail of crumbs, one a metre; the class skis from crumb to crumb
    const crumb = { x: 0, z: 0 }, CR = 512;
    function drop(q, x, z) { const T = q.trail, i = ((q.n - 1 + CR) % CR) * 2; if (!q.n || hypot(x - T[i], z - T[i + 1]) >= 1) { const k = (q.n % CR) * 2; T[k] = x; T[k + 1] = z; q.n++; } }
    function crumbAt(q, u) { u = clamp(u, max(0, q.n - CR + 2), q.n - 1); const i = floor(u), j = min(q.n - 1, i + 1), f = u - i, T = q.trail, A = (i % CR) * 2, B = (j % CR) * 2; crumb.x = mix(T[A], T[B], f); crumb.z = mix(T[A + 1], T[B + 1], f); return crumb; }
    function tail(npc, a) { // his place in the snake, or null when he has to find his own way
      const q = a.grp; if (!q || !q.trail || !q.lead || q.kind !== 'class' || q.lead === npc || q.run !== a.run || q.n < 6 || q.lead.mode !== 'ski' || a.act !== 'go') return null;
      if (!a.u || a.u < q.n - CR + 4) { let m = 36; a.u = 0; for (let i = max(0, q.n - CR + 4); i < q.n - 1; i += 2) { crumbAt(q, i); const d = hypot(crumb.x - npc.x, crumb.z - npc.z); if (d < m) { m = d; a.u = i; } } if (!a.u) return null; }
      for (let k = 0; k < 3; k++) { crumbAt(q, a.u); const d0 = hypot(crumb.x - npc.x, crumb.z - npc.z); crumbAt(q, a.u + 0.5); if (hypot(crumb.x - npc.x, crumb.z - npc.z) < d0) a.u += 0.5; else { if (d0 > 16) a.u = 0; break; } }
      return a.u ? q : null;
    }

    // ==================== near
    function step(npc, dt, t, ctx) {
      if (!(dt > 0)) return; const a = mind(npc); dt = min(dt, 0.6); const p = enter(npc, a, dt); refY = npc.y; const n = Math.ceil(dt / SUB), h = dt / n;
      a.think -= dt; if (a.think <= 0) { const e = 0.17 + 0.06 * rnd(a); a.think = e; locate(p, a, npc.x, npc.z); social(npc, a, p, e, ctx); if (a.act !== 'rest' && a.act !== 'check') lookOut(npc, a, ctx); if (a.s > a.segEnd) segment(a, p); }
      for (let k = 0; k < n; k++) move(npc, a, p, h);
      a.far = false; a.lastX = npc.x; a.lastZ = npc.z; a.lastY = npc.y; if (a.grp && a.grp.lead === npc && a.grp.kind === 'class') drop(a.grp, npc.x, npc.z);
      const r = npc.route; r.s = a.s; r.off = a.off; if (a.s > p.len - 2.5) r.done = true;
      dress(npc, a, dt); feet(npc, a);
    }

    function move(npc, a, p, h) {
      refY = npc.y; const S = a.S, v = a.v; locate(p, a, npc.x, npc.z); surf(npc.x, npc.z);
      const slope = hypot(g.x, g.z), left = p.len - a.s; let half = radius(a, v); at(p, a.s + 6 + v * 0.8, Q);
      const lo = max(P.lo, Q.lo), hi = min(P.hi, Q.hi), mid = (P.lo + P.hi) / 2, slim = P.hi - P.lo < 2.6 && Q.hi - Q.lo < 2.6, lost = a.off < P.lo - 5 || a.off > P.hi + 5, pull = a.act === 'pull', still = a.act === 'rest' || a.act === 'check';
      a.avT -= h; a.em -= h; a.hold -= h; a.turnT += h;
      // which line
      const inn = min(2 + half * 0.35, (P.hi - P.lo) * 0.35); let line = a.avT > 0 ? a.av : mix(mid, a.lane > 0 ? P.hi - inn : P.lo + inn, abs(a.lane)); if (left < 60) line = mix(0, line, left / 60);
      if (pull) line = a.side > 0 ? min(Q.hi, P.hi) - 0.8 : max(Q.lo, P.lo) + 0.8; line = clamp(line, P.lo + 0.6, P.hi - 0.6); if (deck && slim) line = mid; a.line += clamp(line - a.line, -3.2 * h, 3.2 * h) * (pull ? 1.8 : 1);
      const L = 9 + v * 1.6, q = still ? null : tail(npc, a); at(p, a.s + L, Q); let tx = Q.x - Q.tz * a.line - npc.x, tz = Q.z + Q.tx * a.line - npc.z; if (a.s + L > p.len) { const e = a.s + L - p.len; tx += Q.tx * e; tz += Q.tz * e; }
      const l = hypot(tx, tz) || 1; a.Dx = tx / l; a.Dz = tz / l; const Dy = atan2(a.Dx, -a.Dz), rel = wrap(a.d - Dy); a.rel = rel;

      // how fast, and so how far across
      let vT = min(wish(npc, a, P, left), a.cap); if (pull) vT = min(vT, sqrt(3 * max(0, a.stopS - a.s)) + 0.5); if (lost) vT = min(vT, 2.5);
      const bend = abs(wrap(atan2(Q.tx, -Q.tz) - atan2(P.tx, -P.tz))), tight = smooth(0.75, 1.5, abs(rel)); if (bend > 0.5) vT = min(vT, max(2, sqrt((S.lat * 0.45 * L) / bend))); if (abs(rel) > 1.3) vT = min(vT, max(1.6, a.vC * 0.45)); // sharp corners: slow down first, then skid round
      const steep = smooth(0.035, 0.115, max(P.sl, 0)), ex = (v - vT) / max(2, vT); let A = min(S.Amax, (a.A0 * a.sA + (ex > 0 ? min(ex, 1) * 0.85 : max(ex, -0.5) * 0.24)) * steep), edge, skid = 0, hard = 0;
      A = min(S.Amax, A * a.jit); if (a.pat === 'pizza') A = min(A, 0.42); if (lost) A = 0; if (pull) A = min(A, 0.5);
      { const w = max(1.2, hi - lo - 1.2), low = max((v * v) / S.lat, 0.4 * a.R); if (half > w * 1.5) half = max(min(half, low), w * 1.5); const b = v * S.roll, m = (sqrt(b * b + 3.4 * half * w) - b) / (2 * half); A = m < 0.3 && v > 3 || hi - lo < 3.6 ? min(A, 0.1) : min(A, m); } // a narrow trail wants short, quick turns, or hardly any
      if (S === STYLE.bomber && a.chk <= -6 && v > vT * 1.08 && steep > 0.5 && !a.air) { a.chk = 1; a.ts = rnd(a) < 0.5 ? 1 : -1; } a.chk -= h;
      const roll = S.roll;
      if (q) { // in the snake
        const k = q.list.indexOf(npc), gap = q.n - 1 - a.u - k * q.gap; crumbAt(q, a.u + 2 + v * 0.45); const r = wrap(atan2(crumb.x - npc.x, npc.z - crumb.z) - a.d); edge = clamp(r * 2.6, -1, 1); vT = clamp(min(a.cap, q.lead.v + gap * 0.5), 0, a.vC * 1.35 + 0.6); if (gap < 0.6 && q.lead.v < 0.4) vT = 0; }
      else if (A > 0.13 && !a.chkOn) {
        const soon = abs(a.w) * roll * 0.62, x = a.off + sin(rel) * v * roll * 0.8 + sign(rel) * half * (1 - cos(rel)), out = a.ts * rel > 0.1 && (a.ts > 0 ? x > hi - 0.7 : x < lo + 0.7);
        if (a.em <= 0 && a.turnT > roll * (out ? 1.6 : 1.3) && (a.ts * rel > A - soon || out)) { a.ts = -a.ts; a.turnT = 0; if (a.poles && v > 2.6 && S !== STYLE.wedge && !pull) a.pole = 0.001; if (a.pat === 'S') a.jit = 1 + (rnd(a) - 0.5) * 0.5 * (1.15 - a.rhythm); }
        edge = a.ts;
      } else { edge = clamp(-rel * 2.4 + 0.16 * sin(a.s * 0.13 + a.phase), -1, 1); if (a.pat === 'pizza') edge += 0.35 * sin(a.s * 0.9); a.ts = edge > 0 ? 1 : -1; }
      if (a.em > 0) edge = a.ts * rel > 1.35 ? 0 : a.ts;
      // trees and towers ahead win over everything
      const ahead = 1.4 + v * 0.95, sx = sin(a.d) * ahead, sz = -cos(a.d) * ahead; let c = clear(npc.x + sx * 0.45, npc.z + sz * 0.45); if (c > 1.3) c = clear(npc.x + sx, npc.z + sz); if (c < 1.5 && !still) { const sd = cg.x * cos(a.d) + cg.z * sin(a.d) || -a.off; const k = smooth(1.5, 0.5, c), way = sd > 0 ? 1 : -1; edge = way * rel > 1.5 ? mix(edge, 0, k) : mix(edge, way, k); if (k > 0.5 && way !== a.ts && way * rel < 1) { a.ts = way; a.turnT = 0; } vT = min(vT, mix(vT, max(1.4, v * 0.6), k)); }

      a.vT = vT; a.Au = A;
      // edges and direction
      { const w = 3.4 / roll, d = a.e - edge, k = (a.ev + w * d) * h, f = exp(-w * h); a.e = edge + (d + k) * f; a.ev = (a.ev - w * k) * f; }
      const ap = abs(wrap(a.d - atan2(-g.x, g.z))), R = q ? 3.2 : half; // angle from the fall line
      const want = still ? 0 : a.e * (min(v / (R * (1 - 0.6 * tight)), S.lat / max(v, 1)) + 1.25 * clamp(1 - v / 2.6, 0, 1)); a.w += (want - a.w) * (1 - exp(-14 * h)); if (!a.air) a.d = wrap(a.d + a.w * h);
      // slowing down: wedge for some, smearing the end of the turn for others
      const need = max(0, (v - vT) * 1.1), fin2 = 0.35 + 0.65 * smooth(-0.1, 0.7, a.ts * rel), stopping = pull && (a.halt || a.stopS - a.s < v * v / 7 + 1); a.halt = stopping;
      let wd = 0; if (S === STYLE.wedge) wd = a.pat === 'pizza' ? 1 : min(1, 0.74 + 0.26 * smooth(0.10, 0.28, P.sl) + need * 0.4); else if (S === STYLE['wedge-christie']) wd = clamp(0.75 * smooth(0.1, -0.7, a.ts * rel) * smooth(1, 2.5, v) + (v < 3 ? need * 0.3 : 0), 0, 1); else if (S === STYLE.cautious) wd = clamp(need * 0.35 * smooth(5, 3, v), 0, 0.7);
      if (steep < 0.2 && v < vT && S !== STYLE.wedge) wd *= 0.35 + steep; if (a.board || still && S !== STYLE.wedge) wd = 0;
      if (S !== STYLE.wedge) { skid = S.skid * steep * fin2 * 0.55 + clamp(need / max(1.6, vT * 0.32), 0, 1) * fin2; if (a.chk > 0) skid = hard = 1; if (stopping || (a.em > 0 && v > vT)) skid = hard = 1; }
      const ez = (k) => 1 - exp(-k * h); a.wd += (wd - a.wd) * ez(4.5); a.sk += (clamp(skid, 0, 1) - a.sk) * ez(hard ? 8 : 4); if (!hard) a.hs = 0; else if (!a.hs) a.hs = stopping ? a.face : a.ts; const side = a.hs || a.ts; a.slip += clamp((a.sk * (hard ? 1.25 : a.board ? 0.65 : 0.5) * side * smooth(0.3, 1.6, v) - a.slip) * ez(hard ? 7 : 5), -4.2 * h, 4.2 * h);

      // along the snow
      const fx = sin(a.d), fz = -cos(a.d), up = g.x * fx + g.z * fz, dn = 1 + up * up; let acc = 0;
      const y0 = npc.y; if (!a.air) {
        const pullG = (-G * up) / dn; acc = pullG - MU * G - (mix(0.0078, 0.0042, npc.sk.tuck) * (a.kid ? 1.5 : 1) + 0.0035 * abs(a.e)) * v * v - 0.35 * abs(a.e) * smooth(1, 6, v);
        acc -= a.sk * (hard ? 5.2 : 3.6) * smooth(0, 1, v); if (a.wd > 0) acc -= min(a.wd * 5.5, max(0, pullG + (v - vT) * 1.3)) * smooth(0, 0.6, v);
        // skating, poling, shuffling when the hill does not do the work
        const top = a.kid ? 1.7 : 2.2 + 2.2 * a.skill, go = !still && !stopping && v < min(vT, top) * (a.skate > 0 ? 1 : 0.86) && (acc < 0.45 || v < 0.8) && vT > 0.4;
        if (go) { const r = (a.board ? 0.7 : a.kid ? 1.15 : 0.92) * h; if (a.poles && v < 1.3 && !a.skate) a.pole = max(a.pole, 0.001); else if (a.pole === 0) a.skate = (a.skate + r) % 1 || 0.001; acc = max(acc + 2.6 * clamp(1.3 - v / top, 0.15, 1) * (0.55 + 0.9 * sin(TAU * a.skate) ** 2), v < 1 ? 1.1 : 0.12); }
        else if (a.skate > 0) { a.skate += h * 1.1; if (a.skate >= 1) a.skate = 0; }
        if (still) acc = min(acc, 0) - 4;
      }
      if (a.pole > 0) { a.pole += h / (v < 1.6 ? 0.95 : 0.62); if (a.pole >= 1) a.pole = 0; }
      a.v = clamp(v + acc * h, 0, 27); if (pull && a.v < 0.35 && a.actT > 0.6) { a.act = 'rest'; a.actT = 0; a.v = 0; a.d = wrap(a.d + a.slip); a.slip = 0; a.w = 0; } if (still && v < 0.3) a.v = 0;
      const x0 = npc.x, z0 = npc.z; npc.vx = fx * a.v; npc.vz = fz * a.v; npc.x = clamp(npc.x + npc.vx * h, 6, W - 7); npc.z = clamp(npc.z + npc.vz * h, 6, D - 7);
      a.va += (a.v * cos(rel) - a.va) * ez(1.2); if (still || pull) a.va = min(a.va, a.v);

      // never inside a tree
      const cc = clear(npc.x, npc.z); if (cc < 0.42) { const m = hypot(cg.x, cg.z) || 1, k = 0.46 - cc; npc.x += (cg.x / m) * k; npc.z += (cg.z / m) * k; const into = max(0, -(cg.x * sin(a.d) - cg.z * cos(a.d)) / m); a.v *= exp(-(0.6 + 5 * into) * h); const s2 = cg.x * cos(a.d) + cg.z * sin(a.d); a.d = wrap(a.d + (s2 > 0 ? 1 : -1) * 2.4 * h); a.touch = (a.touch || 0) + 1; }
      // stuck: side-step back to the run
      if (!still && !pull) { a.stuck += h; if (abs(a.s - a.stuckS) > 1.5) { a.stuckS = a.s; a.stuck = 0; a.freeT = 0; } if (a.stuck > (vT > 0.7 ? 5 : 12) && !(q && q.lead.v < 0.4)) { a.freeT += h; at(p, a.s + 3, Q); const m = (Q.lo + Q.hi) / 2, X = Q.x - Q.tz * m - npc.x, Z = Q.z + Q.tx * m - npc.z, e = hypot(X, Z) || 1, k = min(1, a.freeT) * (0.9 + 0.1 * a.freeT) * h; npc.x += (X / e) * k; npc.z += (Z / e) * k; a.d = wrap(a.d + clamp(wrap(atan2(X, -Z) - a.d), -1.4 * h, 1.4 * h)); a.skate = a.skate || 0.001; } } else a.stuck = 0;

      if (deck && P.hi - P.lo < 2.6) { const M = deck.middle(npc.x, npc.z, 4.5); if (M) { const X = M.x - npc.x, Z = M.z - npc.z, e = hypot(X, Z); if (e > 1.2) { const k = min(e - 1.2, 1.7 * h) / e; npc.x += X * k; npc.z += Z * k; if (e > 1.9) a.v = min(a.v, max(1.2, a.v * (1 - 2 * h))); } } }
      if (deck && !a.air && y0 - engine.heightAt(x0, z0) > 0.4 && hAt(npc.x, npc.z) < y0 - 0.5) { const M = deck.middle(x0, z0) || P, X = M.x - x0, Z = M.z - z0, e = hypot(X, Z) || 1, k = min(e, 1.6 * h); npc.x = x0 + (X / e) * k + P.tx * 0.6 * h; npc.z = z0 + (Z / e) * k + P.tz * 0.6 * h; if (hAt(npc.x, npc.z) < y0 - 0.5) { npc.x = x0 + (X / e) * k; npc.z = z0 + (Z / e) * k; } a.v *= 1 - 3 * h; a.d = wrap(a.d + clamp(wrap(atan2(P.tx + X * 0.4, -P.tz - Z * 0.4) - a.d), -4 * h, 4 * h)); } // the rail of a bridge
      // up and down: over a sharp roll at speed the skis leave the snow for a moment
      const y = max(hAt(npc.x, npc.z), g.y + g.x * npc.vx * h + g.z * npc.vz * h - 0.25), vs = (y - y0) / h;
      if (a.v > 7.5 && a.lift !== 0 && abs(y - y0) < 3) { a.vy = max(a.vy - G * h, a.air ? -30 : -99); const fly = y0 + a.vy * h; if (fly > y + (a.air ? 0 : 0.05)) { npc.y = fly; a.air += h; } else { if (a.air > 0.12) a.dip = min(1, a.dip + 0.35 + a.air * 0.6); npc.y = y; a.vy = mix(a.vy < vs ? vs : a.vy, vs, 0.5); a.air = 0; } }
      else { npc.y = y; a.vy = 0; a.air = 0; }
      a.lift = 1; npc.vy = clamp(a.air ? a.vy : vs, -20, 20); npc.air = a.air > 0.06; a.dip *= exp(-3.5 * h); npc.v = a.v; a.gx = g.x; a.gz = g.z; a.hard = hard && a.v > 0.8 ? 1 : 0;
    }

    const turnTo = (a, b, dt) => wrap(a + clamp(wrap(b - a), -5.5 * dt, 5.5 * dt)); // nobody's skis spin faster than this
    // ---------- what the body shows
    function dress(npc, a, dt) {
      const k = npc.sk, v = a.v, S = a.S, still = a.act === 'rest' || a.act === 'check', go = (n, to, r) => { k[n] += (to - k[n]) * (1 - exp(-r * dt)); }, load = clamp((v * abs(a.w)) / 6.5, 0, 1), ae = abs(a.e);
      go('edge', a.hard ? a.hs * 0.75 : clamp(a.e * (0.28 + 0.72 * load) * smooth(0.2, 2, v), -1, 1), a.hard ? 9 : 14); go('lean', clamp(atan((v * a.w) / G) * a.leanK * (S === STYLE.wedge ? 0.6 : 1) * (a.hard ? 0.25 : 1), -0.95, 0.95) + (a.hard ? a.hs * 0.2 * smooth(1, 6, v) : 0), 10);
      go('skid', clamp(a.sk * smooth(0.8, 3, v), 0, 1), 9); go('carve', ae * (1 - clamp(a.sk * 1.6, 0, 1)) * smooth(3, 7.5, v) * (S === STYLE.wedge ? 0 : 1), 8); go('brake', a.hard, 7);
      go('wedge', still ? (S === STYLE.wedge ? 0.8 : 0) : a.wd, S === STYLE.wedge ? 9 : 6);
      const slack = a.wd < 0.1 && a.sk < 0.35 && ae < 0.75 && !still && a.act !== 'pull', tuck = S === STYLE.wedge ? 0 : S === STYLE.bomber ? 0.75 * smooth(5, 9, v) : a.race ? 0.8 * smooth(5, 9, v) : a.skill > 0.55 && P.sl < 0.11 ? 0.55 * smooth(4, 6.5, v) : 0; go('tuck', slack && a.skate === 0 ? tuck : 0, slack ? 1.6 : 4.5);
      const base = still ? 0 : S === STYLE.wedge ? 0.10 : a.board ? 0.28 : 0.14; go('crouch', clamp(base + 0.3 * load + 0.25 * a.hard + a.dip + (npc.air ? 0.15 : 0) - (a.turnT < S.roll && v > 3 && !a.board ? 0.1 : 0), 0, 1), 9);
      k.pole = a.pole; k.skate = a.skate; k.sit = 0; k.bar = 0;
      // eyes: into the next turn; a glance about now and then; up the hill before setting off
      a.glanceT -= dt; if (a.glanceT < 0) { a.glance = (rnd(a) - 0.5) * (still ? 2 : 1.3); a.glanceT = a.glance && rnd(a) < 0.5 ? 0.9 + rnd(a) : 2 + rnd(a) * 7; if (rnd(a) < 0.4) a.glance = 0; }
      const body = wrap(a.d + a.slip), upHill = wrap(atan2(-a.Dx, a.Dz) - body); let look = still ? a.glance : clamp(-a.rel * 0.55 - a.slip * 0.7, -1, 1) * smooth(0.5, 2.5, v) + a.glance * 0.45; if (a.act === 'check') look = clamp(upHill, -1.35, 1.35);
      go('look', look, a.act === 'check' ? 5 : 3.5); const mates = a.grp && a.act === 'rest' ? 1 : 0; go('talk', mates && a.wait > 1 ? (sin(a.wait * 0.7 + (npc.i || 0) * 2) > -0.1 ? 1 : 0) : 0, 5); go('wave', a.act === 'rest' && a.why === 'wait' && a.wait > 5 && sin(a.wait * 0.43 + a.phase + (npc.i || 0)) > 0.86 ? 1 : 0, 6);
      npc.yaw = turnTo(npc.yaw, body, dt);
    }
    // skis on the snow: along the slope under each one, tips together in a wedge
    function feet(npc, a) {
      const k = npc.sk, y = npc.yaw, hx = sin(y), hz = -cos(y), rx = -hz, rz = hx, sz = a.h / 1.75, gap = max(0, npc.y - max(hAt(npc.x, npc.z), 0)), f = npc.feet;
      if (a.board) { const nose = 0.26 * sz * (a.goofy ? -1 : 1), up = -(a.gx * hx + a.gz * hz), across = -(a.gx * rx + a.gz * rz), roll = clamp(atan(across), -0.6, 0.6) + k.edge * 0.55, pitch = -atan(up); for (let i = 0; i < 2; i++) { const o = f[i], s = i ? -nose : nose; o.x = npc.x + hx * s; o.z = npc.z + hz * s; o.yaw = y; o.pitch = pitch; o.roll = roll; o.y = hAt(o.x, o.z) + 0.01 + (npc.air ? gap : 0); } return; }
      const wide = (0.115 + 0.04 * k.carve + 0.17 * k.wedge + 0.03 * k.tuck) * sz, half = 0.62 * sz, skate = k.skate, toe = (a.kid ? 0.38 : 0.29) * k.wedge;
      for (let i = 0; i < 2; i++) {
        const o = f[i], sd = i * 2 - 1, inner = sd * k.edge > 0 ? 1 : -1; let side = sd * wide, fore = 0.09 * abs(k.edge) * inner * sz, yaw = y - sd * toe, up = 0, roll = k.edge * 0.58 - sd * 0.12 * k.wedge;
        if (skate > 0) { const c = (skate + i * 0.5) % 1, sw = sin(PI * clamp((c - 0.5) * 2, 0, 1)), out = sin(PI * clamp(c * 2, 0, 1)), m = (a.kid ? 0.6 : 1) * (1 - 0.75 * k.wedge); yaw += sd * (0.16 + 0.2 * out) * m; side += sd * 0.2 * out * sz * m; fore += (0.16 * sw - 0.12 * out) * sz; up = 0.07 * sw * sz; roll -= sd * 0.18 * out; }
        o.x = npc.x + hx * fore + rx * side; o.z = npc.z + hz * fore + rz * side; const ux = sin(yaw) * half, uz = -cos(yaw) * half, A = hAt(o.x + ux, o.z + uz), B = hAt(o.x - ux, o.z - uz), c = hAt(o.x, o.z);
        o.yaw = wrap(yaw); o.y = max(c, (A + B) / 2) + 0.01 + up + (npc.air ? gap : 0); o.pitch = npc.air ? 0.05 : atan((A - B) / (2 * half)); o.roll = clamp(atan(-(a.gx * rx + a.gz * rz)), -0.5, 0.5) * (npc.air ? 0.3 : 1) + roll;
      }
    }

    // ==================== far
    function far(npc, dt, t) {
      if (!(dt > 0)) return; const a = mind(npc); dt = min(dt, 1); const p = enter(npc, a, dt); refY = npc.y; const S = a.S; if (a.s > a.segEnd) segment(a, p); at(p, a.s, P);
      if (!a.far) { a.far = true; a.d = fin(npc.yaw, a.d); const am = swing(a, P), s = clamp((a.off - a.line) / (am || 1), -1, 1), f = Math.asin(s); a.phase = cos(a.d - atan2(P.tx, -P.tz)) > 0 && wrap(a.d - atan2(P.tx, -P.tz)) < 0 ? PI - f : f; a.fresh = true; a.amp = am; a.vf = a.v; a.em = 0; a.air = 0; npc.air = false; }
      a.think -= dt; if (a.think <= 0) { const e = 0.5 + 0.2 * rnd(a); social(npc, a, p, e - a.think, null); a.think = e; }
      const left = p.len - a.s, still = a.act === 'rest' || a.act === 'check', mid = (P.lo + P.hi) / 2, inn = (P.hi - P.lo) * 0.25, q = still ? null : tail(npc, a), sl = max(P.sl, 0);
      let vT = min(wish(npc, a, P, left), max(a.kid ? 1.3 : 1.7 + 1.7 * a.skill, sqrt((G * max(0, sl - MU)) / (S === STYLE.bomber ? 0.006 : 0.0105)))); if (a.act === 'pull') { const d = a.stopS - a.s; vT = min(vT, sqrt(3 * max(0, d)) + 0.4); if (d < 0.6) { a.act = 'rest'; a.actT = 0; } } if (still) vT = 0;
      a.v += (vT - a.v) * (1 - exp(-dt * (still ? 3 : 0.45)));
      if (q) { // slide along the instructor's trail
        const i = q.list.indexOf(npc), to = q.n - 1 - i * q.gap, du = clamp(to - a.u, 0, a.vC * 1.3 * dt); a.u += du; crumbAt(q, a.u); const x = crumb.x, z = crumb.z; crumbAt(q, a.u + 1); const y = atan2(crumb.x - x, z - crumb.z), e = 1 - exp(-3 * dt); a.v = du / dt; if (du > 0) a.d = wrap(a.d + wrap(y - a.d) * e); npc.x += (x - npc.x) * e; npc.z += (z - npc.z) * e; locate(p, a, npc.x, npc.z); a.line = a.off; a.far = false; }
      else {
        const am = swing(a, P), A = a.A, R = radius(a, a.v), k = PI / (2 * R * sin(max(0.2, A)) + 1.5), ds = a.v * (sin(A) / (A || 1)) * dt, e = 1 - exp(-dt * 0.5); a.amp += (am - a.amp) * e; const melt = exp(-dt / 3); a.rx *= melt; a.rz *= melt; a.s = min(p.len, a.s + ds); a.phase = (a.phase + ds * k) % TAU;
        const line = a.act !== 'go' ? (a.side > 0 ? P.hi - 0.9 : P.lo + 0.9) : left < 60 ? mix(0, mix(mid, a.lane > 0 ? P.hi - inn : P.lo + inn, abs(a.lane)), left / 60) : mix(mid, a.lane > 0 ? P.hi - inn : P.lo + inn, abs(a.lane)); if (!still) a.line += clamp(line - a.line, -0.3 * ds, 0.3 * ds);
        at(p, a.s, P); const o = a.line + a.amp * sin(a.phase), x = P.x - P.tz * o, z = P.z + P.tx * o; if (a.fresh) { a.fresh = false; a.rx = npc.x - x; a.rz = npc.z - z; } // whatever he is away from the curve melts away
        a.off = o - a.rx * P.tz + a.rz * P.tx; npc.x = x + a.rx; npc.z = z + a.rz;
        a.e = clamp(-sin(a.phase) * 1.3, -1, 1) * min(1, a.amp); a.ts = a.e > 0 ? 1 : -1; a.w = still ? 0 : (a.e * a.v) / R; a.rel = atan(a.amp * k * cos(a.phase)); const y = still ? atan2(P.tx, -P.tz) + (a.face || 1) * (a.kid ? 0.3 : 1.3) : atan2(P.tx, -P.tz) + a.rel; a.d = wrap(a.d + wrap(y - a.d) * (1 - exp(-7 * dt))); }
      a.Dx = P.tx; a.Dz = P.tz; a.slip = 0; a.turnT = 1; a.chk = -9; a.va = a.v * 0.7; a.pole = 0; a.dip = 0; a.stuck = 0; a.stuckS = a.s; a.hard = 0; a.sk = S.skid * 0.4; a.wd = S === STYLE.wedge ? 0.74 + 0.26 * smooth(0.10, 0.28, P.sl) : 0; a.skate = 0;
      const r = npc.route; r.s = a.s; r.off = a.off; if (a.s > p.len - 2.5) r.done = true; npc.v = a.v; const fx = sin(a.d), fz = -cos(a.d); npc.vx = fx * a.v; npc.vz = fz * a.v; npc.y = hAt(npc.x, npc.z); a.vy = 0; a.lastX = npc.x; a.lastZ = npc.z; a.lastY = npc.y;
      a.gx = -P.sl * P.tx; a.gz = -P.sl * P.tz; npc.vy = -P.sl * a.v; const s = npc.sk, z = 1 - exp(-6 * dt); npc.yaw = turnTo(npc.yaw, a.d, dt);
      s.edge += (a.e * 0.6 * smooth(1, 4, a.v) - s.edge) * z; s.lean += (clamp((a.v * a.w) / G, -0.8, 0.8) - s.lean) * z; s.wedge += (a.wd - s.wedge) * z; s.skid += (a.sk - s.skid) * z; s.tuck += ((S === STYLE.bomber ? 0.7 * smooth(5, 9, a.v) : 0) - s.tuck) * z; s.crouch += (0.15 - s.crouch) * z; s.look *= 1 - z; s.brake = s.carve = s.pole = s.skate = s.sit = s.bar = s.wave = 0; s.talk = still && a.grp ? 1 : 0;
      const sz = a.h / 1.75, wide = (0.12 + 0.17 * s.wedge) * sz, pitch = -atan(P.sl * (fx * P.tx + fz * P.tz)), rl = atan(P.sl * (-fz * P.tx + fx * P.tz)); for (let i = 0; i < 2; i++) { const o = npc.feet[i], sd = i * 2 - 1, fw = a.board ? -sd * 0.26 * sz * (a.goofy ? -1 : 1) : 0, sw = a.board ? 0 : sd * wide; o.x = npc.x - fz * sw + fx * fw; o.z = npc.z + fx * sw + fz * fw; o.y = npc.y + 0.01 - rl * sw + pitch * fw; o.yaw = npc.yaw - (a.board ? 0 : sd * (a.kid ? 0.38 : 0.29) * s.wedge); o.pitch = pitch; o.roll = rl + s.edge * 0.58; }
    }
    function swing(a, o) { const steep = smooth(0.035, 0.115, max(o.sl, 0)), A = (a.A = max(0.02, min(a.S.Amax, a.A0 * a.sA * steep * (a.act === 'pull' ? 0.4 : 1)))); return min(radius(a, a.v) * (1 - cos(A)), max(0.2, (o.hi - o.lo) / 2 - 0.8)); }

    return { step, far, start, clear, pathOf, groups, forget(npc) { const a = npc.ai; if (a && a.grp) { const q = a.grp, i = q.list.indexOf(npc); if (i >= 0 && !q.src) q.list.splice(i, 1); if (q.list.length > (q.src && i >= 0 ? 1 : 0)) sort(q); else groups.delete(q.id); } npc.ai = null; } };
  };
})();
