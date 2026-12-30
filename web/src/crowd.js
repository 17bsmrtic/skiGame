// The conductor of the crowd: who is on the hill, what each of them is doing now and what comes next.
// npc_types says who they are, npc_routes where they can go, npc_lift, npc_ai and npc_crash move them; this file owns the day:
//   ski -> queue -> board -> lift -> unload -> stand (regroup, chat, choose a run) -> ski ...   and   fall -> getup -> what they did before
// People within about 260 m of the player are simulated in small steps, the rest glide along their run cheaply and a few at a time.
// Pure logic: seeded randomness, no DOM, no WebGL; after the first second nothing here allocates per frame.
//
// const crowd = NV.createCrowd(world, engine, models, skier)
//   crowd.list                  the NPCs (see CONTRACT.md); the array itself never changes, only its contents
//   crowd.step(dt, t)           t = the shared clock AFTER this frame, as skier.step
//   crowd.events                {type, npc, x, y, z, force}; drain it every frame. The objects are reused: read them, do not keep them
//   crowd.setLevel('off'|'quiet'|'normal'|'busy'), crowd.level, crowd.stats {total, skiing, riding, queueing, down, standing, near, hits}, crowd.reset()
(() => {
  const NV = (window.NV = window.NV || {});
  const { sin, cos, abs, hypot, min, max, atan, atan2, floor, ceil, round, sqrt } = Math, TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), wrap = (a) => a - TAU * round(a / TAU);
  const COUNTS = { nashoba: { off: 0, quiet: 40, normal: 130, busy: 200 }, attitash: { off: 0, quiet: 110, normal: 260, busy: 400 }, snowbird: { off: 0, quiet: 130, normal: 330, busy: 480 } };
  const NEAR_IN = 245, NEAR_OUT = 280, STEP = 1 / 30, CLEAR = 6; // m, m, s, m kept free in front of a player who has just appeared
  const LEVELS = { novice: 0, intermediate: 1, advanced: 2, expert: 3 };
  const TALK = { chat: 1, laugh: 1, hey: 1, chatter: 1, swish: 1 }, REACH = { chat: 28, chatter: 28, laugh: 40, hey: 45, sorry: 40, swish: 45, load: 70, wheee: 80, whoa: 90, cheer: 90, oof: 110, ow: 90, crash: 130 };
  const rngOf = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

  NV.createCrowd = function (world, engine, models, skier) {
    const id = world.id || 'nashoba', counts = COUNTS[id] || COUNTS.nashoba, W = engine.W || 2000, D = engine.D || 2000, deck = NV.npcFloor ? NV.npcFloor(engine, models) : null; let refY = -1e9; const hAt = deck ? (x, z) => deck(x, z, refY) : engine.heightAt;
    const make = (name, ...a) => { try { return NV[name] ? NV[name](...a) : null; } catch (e) { if (typeof console !== 'undefined') console.warn('crowd: ' + name, e); return null; } };
    const routes = make('npcRoutes', world, engine, models), lift = routes && make('npcLift', world, engine, models, routes, skier), ai = routes && make('npcAI', world, engine, routes, models), crash = make('npcCrash', world, engine, models);
    const list = [], events = [], groups = [], stats = { total: 0, skiing: 0, riding: 0, queueing: 0, down: 0, standing: 0, near: 0, hits: 0, freed: 0 };
    const crowd = { list, events, groups, stats, level: 'normal', step, setLevel, reset, routes, lift, ai, crash, profile: null };
    const ready = !!(lift && ai && crash && routes.lifts && routes.lifts.length && routes.runs && routes.runs.length && NV.npcTypes);
    const cars = (lift && lift.cars) || [], tramUp = cars.findIndex((c) => c && c.kind === 'tram' && !c.home), tramDown = cars.findIndex((c) => c && c.home), high = cars.length > 0; // a mountain with a tram
    let rng = rngOf(0), serial = 0, clock = 0, frame = 0, want = 0, started = false;

    // ---------- what is in the way: trees, posts and walls, asked only when picking places to stand
    const cell = 8, grid = new Map(), file = (x, z, o) => { const k = floor(z / cell) * 4096 + floor(x / cell); const l = grid.get(k); if (l) l.push(o); else grid.set(k, [o]); };
    const tr = engine.trees; for (let i = 0; i < tr.length; i += 5) file(tr[i], tr[i + 2], [tr[i], tr[i + 2], 0.5]);
    const poly = (p) => { for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], n = ceil(hypot(b[0] - a[0], b[1] - a[1])) || 1; for (let k = 0; k < n; k++) { const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n; file(x, z, [x, z, 0.6]); } } };
    for (const b of world.buildings) if (b.solid !== false) poly(b.pts);
    for (const q of models.solids || []) { const p = Array.isArray(q) ? q : q.pts || q.p; if (p) poly(p); else if (q.r > 0) file(q.x, q.z, [q.x, q.z, q.r]); }
    const halls = models.tram && models.tram.docks && models.tram.docks.base.inside ? [models.tram.docks.base, models.tram.docks.top] : []; // not in the way of those who walk to the tram
    function open(x, z, r) {
      if (x < 8 || z < 8 || x > W - 8 || z > D - 8) return false;
      const c = engine.cls[round(z) * W + round(x)]; if (c === 4 || c === 6 || c === 2) return false; for (const K of halls) if (abs(x - K.cx) < 45 && abs(z - K.cz) < 45 && K.inside(...K.toA(x, z), -0.6)) return false;
      for (let j = floor((z - r - 2) / cell); j <= floor((z + r + 2) / cell); j++) for (let i = floor((x - r - 2) / cell); i <= floor((x + r + 2) / cell); i++) { const l = grid.get(j * 4096 + i); if (l) for (const o of l) if (hypot(o[0] - x, o[1] - z) < o[2] + r) return false; }
      return true;
    }
    const lane = (x0, z0, x1, z1) => { const n = ceil(hypot(x1 - x0, z1 - z0)); for (let i = 0; i <= n; i++) if (!open(x0 + ((x1 - x0) * i) / (n || 1), z0 + ((z1 - z0) * i) / (n || 1), 0.7)) return false; return true; };

    // ---------- places to stand: beside the way out at the top of every lift, and in front of the lodges
    const tops = [], lodges = [];
    if (ready) {
      const runs = routes.runs;
      for (const L of routes.lifts) {
        const u = L.unload, ex = u.exit && u.exit.length ? u.exit[u.exit.length - 1] : [u.x + sin(u.yaw) * 12, u.z - cos(u.yaw) * 12], spots = [];
        for (const q of routes.stops || []) if (q.kind === 'summit' && q.lift === L.i && open(q.x, q.z, 0.5)) spots.push({ x: q.x, z: q.z, who: null });
        const starts = runs.filter((r) => r.from === L.i).map((r) => r.pts);
        const free = (x, z) => open(x, z, 0.8) && !spots.some((q) => hypot(q.x - x, q.z - z) < 1.5) && hypot(x - u.x, z - u.z) > 5 && !starts.some((p) => { for (let k = 0; k < min(p.length, 60); k += 5) if (hypot(p[k] - x, p[k + 1] - z) < (k < 15 ? 2.2 : 3.2)) return true; return false; });
        for (let ring = 0; ring < 7 && spots.length < 40; ring++) for (let a = 0; a < 14; a++) {
          const r = 3 + ring * 2.3, b = (a / 14) * TAU + ring * 0.37, x = ex[0] + cos(b) * r, z = ex[1] + sin(b) * r;
          if (free(x, z) && !routes.lifts.some((o) => hypot(o.load.x - x, o.load.z - z) < 9) && lane(ex[0], ex[1], x, z) && abs(hAt(x, z) - hAt(ex[0], ex[1])) < r * 0.3) spots.push({ x, z, who: null });
        }
        tops[L.i] = spots;
      }
      for (const b of (world.site && world.site.bases) || []) {
        const peak = high && routes.lifts.find((l) => { const e = l.unload.exit[l.unload.exit.length - 1]; return l.ride !== 'down' && l.runs.length > 4 && hypot(e[0] - b.x, e[1] - b.z) < 75; }), L = peak || routes.lifts.filter((l) => l.ride !== 'down').reduce((m, o) => (hypot(o.load.x - b.x, o.load.z - b.z) < hypot(m.load.x - b.x, m.load.z - b.z) ? o : m)), q = peak ? peak.unload.exit[peak.unload.exit.length - 1] : L.line && L.line.length ? L.line[L.line.length - 1] : [L.load.x, L.load.z], spots = [];
        for (let ring = 0; ring < 9 && spots.length < 30; ring++) for (let a = 0; a < 16; a++) {
          const r = 9 + ring * 2.6, c = (a / 16) * TAU + ring * 0.29, x = b.x + cos(c) * r, z = b.z + sin(c) * r, fx = x - b.x, fz = z - b.z;
          if ((fx * sin(b.yaw) - fz * cos(b.yaw)) / r > 0.8 && r < 16) continue; // leave the view from the front door open
          if (open(x, z, 0.9) && !routes.lifts.some((o) => hypot(o.load.x - x, o.load.z - z) < 10 || (o.line || []).some((p) => hypot(p[0] - x, p[1] - z) < 3)) && lane(x, z, q[0], q[1])) spots.push(peak ? { x, z, who: null, peak: peak.i } : { x, z, who: null });
        }
        if (spots.length) lodges.push({ lift: L, spots, peak: !!peak });
      }
    }
    const halts = []; // beside the other lifts: where a class ends its lesson
    for (const q of (ready && routes.stops) || []) if (q.kind === 'base' && open(q.x, q.z, 0.5)) (halts[q.lift] = halts[q.lift] || { lift: routes.lifts[q.lift], spots: [] }).spots.push({ x: q.x, z: q.z, who: null });
    const holdSpot = (n, spots, k) => { dropSpot(n); for (let i = 0; i < spots.length; i++) { const s = spots[(i + k) % spots.length]; if (!s.who) { s.who = n; n.day.spot = s; return s; } } return null; };
    const dropSpot = (n) => { if (n.day.spot) { n.day.spot.who = null; n.day.spot = null; } };

    // ---------- one person
    const foot = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
    function person(type, p, group, seed) {
      return { i: 0, seed, type, p, mode: 'stand', near: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, v: 0, air: false,
        sk: { edge: 0, carve: 0, skid: 0, brake: 0, wedge: 0, tuck: 0, crouch: 0, pole: 0, skate: 0, lean: 0, look: 0, wave: 0, sit: 0, bar: 0, talk: 0, five: 0 },
        feet: [foot(), foot()], fall: null, route: { run: null, s: 0, off: 0, lift: 0 }, chair: null, group: group.id, bark: null,
        day: { group, at: 0, state: 'wait', spot: null, tx: 0, tz: 0, face: null, go: 0, dist: 0, age: 0, was: 'stand', back: 'stand', gaze: 0, u: 0, look1: 0, mate: null, yaw: 0, five: -9, crumbs: 0, dry: 0, paused: 0, bark: null, barkT: -99, barkAt: 0, talkT: -99, hx: 0, hz: 0, idle: 0, leave: false, wave: 0, hit: -99, runs: 0, run: null } };
    }
    const idOf = () => { for (let i = 0; ; i++) if (!list.some((n) => n.i === i)) return i; };
    function remove(n) {
      lift.leave(n); if (ai.forget) ai.forget(n); dropSpot(n); const g = n.day.group, k = g.members.indexOf(n); if (g.belt) { const j = g.belt.line.indexOf(n); if (j >= 0) g.belt.line.splice(j, 1); } if (k >= 0) g.members.splice(k, 1); if (!g.members.length) { const j = groups.indexOf(g); if (j >= 0) groups.splice(j, 1); }
      const i = list.indexOf(n); if (i >= 0) list.splice(i, 1);
    }

    // ---------- skis flat on the snow
    function feet(n) {
      const f = sin(n.yaw), g = -cos(n.yaw), e = 0.6, slope = atan((hAt(n.x + f * e, n.z + g * e) - hAt(n.x - f * e, n.z - g * e)) / (2 * e)), tilt = atan((hAt(n.x + g * -e, n.z + f * e) - hAt(n.x + g * e, n.z - f * e)) / (2 * e)), w = 0.075 * n.p.h;
      for (let i = 0; i < 2; i++) { const q = n.feet[i], s = i ? w : -w; q.x = n.x - g * s; q.z = n.z + f * s; q.y = hAt(q.x, q.z); q.yaw = n.yaw; q.pitch = slope; q.roll = -tilt; }
    }
    const calm = (n, dt) => { const k = n.sk, e = Math.exp(-dt * 5); k.edge *= e; k.carve *= e; k.skid *= e; k.brake *= e; k.wedge *= e; k.tuck *= e; k.crouch *= e; k.lean *= e; k.sit *= e; k.bar *= e; };

    // ---------- the day
    const L = (i) => routes.lifts[i], R = (n) => (typeof n.route.run === 'number' ? routes.runs[n.route.run] : n.route.run), lenOf = (r) => r.len || (r.pts.length / 5 - 1) * 4, at = { x: 0, z: 0, yaw: 0, wl: 0, wr: 0, slope: 0 };
    const say = (n, kind, force) => { n.bark = { kind, t: clock, force: force || 0.5 }; };
    function startRun(n, run) {
      dropSpot(n); n.day.state = 'ski'; n.day.at = clock; n.day.idle = 0; n.sk.five = 0; n.day.mate = null; n.chair = null; n.sk.talk = n.sk.wave = n.sk.five = 0; n.sk.look = 0; n.day.mate = null; n.route.run = run; n.route.lift = max(0, run.to); n.route.s = 0; n.route.off = 0; n.mode = 'ski';
      ai.start(n, run);
    }
    function queueUp(n, li) { dropSpot(n); n.mode = 'queue'; n.day.state = 'queue'; n.day.at = clock; n.day.idle = 0; n.route.lift = li; n.sk.talk = n.sk.wave = 0; }
    function standAt(n, spot, state, until) { n.mode = 'stand'; n.day.state = state; n.day.at = clock; n.day.go = until; n.day.tx = spot ? spot.x : n.x; n.day.tz = spot ? spot.z : n.z; n.day.idle = 0; n.v = min(n.v, 3); }
    const far2 = (n, s) => hypot(n.x - s.x, n.z - s.z);
    function uncross(n) { // friends on their way to their places swap them rather than ski through each other
      for (let k = 0; k < 2; k++) for (const m of n.day.group.members) { const a = n.day.spot, b = m.day.spot; if (m === n || !a || !b || m.mode !== 'stand' || m.day.state !== n.day.state || far2(m, b) < 1.2) continue; if (far2(n, a) + far2(m, b) > far2(n, b) + far2(m, a) + 0.05) { a.who = m; b.who = n; n.day.spot = b; m.day.spot = a; n.day.tx = b.x; n.day.tz = b.z; m.day.tx = a.x; m.day.tz = a.z; } }
    }
    const teach = (g) => g.kind === 'class', nursery = high ? routes.lifts.map((l) => l.level === 'novice' && l.runs.length > 0 && l.runs.every((k) => routes.runs[k].to === l.i)) : []; // a lift that only serves its own little slope is for beginners
    function ability(g) { let m = g.members[0]; for (const n of g.members) if (LEVELS[n.p.maxLevel] < LEVELS[m.p.maxLevel]) m = n; return m; }
    const busyOn = new Int16Array((world.trails || []).length + 1), RUNOF = (r) => (typeof r === 'number' ? routes.runs[r] : r);
    const bound = new Int16Array(ready ? routes.lifts.length : 1), riding = new Int16Array(bound.length); // on their way to a lift, and on it
    function tally() { busyOn.fill(0); if (high) { bound.fill(0); riding.fill(0); } for (const n of list) { if (n.mode === 'ski') { const r = R(n); if (r && r.trails) for (const t of r.trails) busyOn[t]++; if (high && r && r.to >= 0 && (r.to !== tramUp || lenOf(r) - n.route.s < 1100)) bound[r.to]++; } else if (high && (n.mode === 'lift' || n.mode === 'tunnel')) riding[n.route.lift]++; } }
    // no line longer than this: about 25, half of that where the chairs are far apart
    const most = high ? routes.lifts.map((l) => (l.kind === 'tram' ? 46 : l.kind ? 14 : l.motion.headway > 7.5 ? 12 : 25)) : [], full = (i, more = 0) => high && lift.waiting(i) + more >= most[i];
    const crowded = (r) => { let a = 0, c = 0; for (const t of r.trails || []) { a += busyOn[t]; c++; } return c ? (a / c) * (800 / (400 + lenOf(r))) : 0; }; // skiers per trail on the way, roughly by length
    const pull = (i) => { const l = lift.waiting(i) + 0.5 * bound[i]; return routes.lifts[i].kind === 'tram' && l < 40 ? l / 40 : l >= most[i] ? 6 : (4 * l) / most[i] - (l + riding[i] < 9 && !nursery[i] ? 2 : 0); }; // busy lifts put people off, empty ones draw them
    function pick(li, g, k = 4) { // what they like (npc_routes knows), and of a few such runs the emptiest
      const who = ability(g); let b = null, bs = 1e9; tally(); for (let i = 0; i < k; i++) { const r = RUNOF(routes.choose(rng, li, who)); if (!r) break; if (r.hop) { if (!i) return r; continue; } const q = crowded(r) + rng() * 2 + (high ? pull(r.to) : 0); if (r !== b && q < bs) { bs = q; b = r; } }
      return b || routes.runs.find((o) => o.from === li) || null;
    }
    // off the chair: glide to a free place beside the way out and wait for the others there
    function arrive(n) {
      lift.leave(n); const g = n.day.group, spots = tops[n.route.lift] || [], mate = g.members.find((m) => m !== n && m.day.state === 'top' && m.day.spot && m.route.lift === n.route.lift);
      standAt(n, holdSpot(n, spots, mate ? spots.indexOf(mate.day.spot) : floor(rng() * min(12, spots.length))), 'top', 0);
      uncross(n); if (!g.top || g.topLift !== n.route.lift) { g.top = clock; g.topLift = n.route.lift; g.run = null; }
    }
    // the end of a run: usually straight back in line, sometimes a break by the lodge
    function finish(n) {
      const run = R(n), g = n.day.group, to = run.to; n.day.runs++; if (g.belt) { toBelt(n); return; } n.route.lift = to;
      const lodge = lodges.find((o) => !o.peak && (o.lift.i === to || hypot(o.lift.load.x - L(to).load.x, o.lift.load.z - L(to).load.z) < 45)) || (teach(g) ? halts[to] : undefined); if (g.rest === undefined || g.restRun !== run) { g.restRun = run; g.rest = lodge && (lodge.lift.i === to || (LEVELS[lodge.lift.level] || 0) <= LEVELS[ability(g).p.maxLevel]) && rng() < (teach(g) ? 0.45 : 0.16); }
      if (g.rest && lodge) { const s = holdSpot(n, lodge.spots, g.id * 3); if (s) { standAt(n, s, 'lodge', clock + 25 + rng() * 70); uncross(n); if (!g.cheer && !g.next && (teach(g) || (g.kind === 'friends' && rng() < 0.4))) g.cheer = clock; return; } }
      const over = high && routes.shifts[to]; // some of those who end up by the tram take it
      if (over) { if (g.shiftRun !== run || clock - g.shiftAt > 200) { g.shiftRun = run; g.shiftAt = clock; g.shift = LEVELS[ability(g).p.maxLevel] > 0 && lift.waiting(over.to) + g.members.length < 44 && rng() < 0.6; } if (g.shift || (full(to) && lift.waiting(over.to) < 40)) { startRun(n, over); return; } }
      if (full(to)) { if (elsewhere(g)) return; const near = lodge || halts[to], s = near && holdSpot(n, near.spots, g.id * 3); if (s) { standAt(n, s, 'lodge', clock + 25 + rng() * 45); uncross(n); return; } } // too long a line: a break first
      queueUp(n, to);
    }
    // nobody is looking: a group that would only stand in a long line spends its day on another side of the hill
    function elsewhere(g) { if (!high || g.belt || g.members.some((n) => (n.mode !== 'ski' && n.mode !== 'stand') || !unseen(n.x, n.z, 60))) return false; for (const n of g.members) { lift.leave(n); lift.upright(n); dropSpot(n); } g.top = 0; const was = shy; shy = true; let ok = false; for (let a = 0; a < 3 && !ok; a++) ok = place(g, 170); shy = was; if (!ok) { const n0 = g.members[0], l = routes.lifts[floor(rng() * routes.lifts.length)], r = l.runs.length ? pick(l.i, g) : null, len = r ? lenOf(r) : 0; if (len > 150) { const q = len * (0.1 + 0.5 * rng()); routes.at(r, q, at); if (unseen(at.x, at.z, 170)) { strew(g, r, q); ok = true; } } if (!ok) for (const n of g.members) standAt(n, null, 'lodge', clock + 5 + rng() * 5); return true; } return true; }
    const chairBy = (n) => routes.lifts.reduce((m, o) => (!o.kind && far2(n, o.load) < far2(n, m.load) ? o : m), routes.lifts[0]).i;
    function plan(g) { // a group: go when everybody is up, or when waiting gets silly
      if (g.top === 0) return; let up = 0, coming = 0, still = true;
      for (const n of g.members) if (n.day.state === 'top' && n.mode === 'stand' && n.route.lift === g.topLift) { up++; if (hypot(n.x - n.day.tx, n.z - n.day.tz) > 1.5) still = false; } else if (n.mode === 'lift' || n.mode === 'unload' || n.mode === 'board' || n.mode === 'fall' || n.mode === 'getup' || n.mode === 'queue' || n.mode === 'tram' || n.mode === 'tunnel') { if (n.route.lift === g.topLift) coming++; }
      if (!up) { g.top = 0; return; }
      const waited = clock - g.top; if ((coming && waited < (teach(g) ? 45 : 32)) || waited < g.pause || (!still && waited < 20)) return;
      if (high && ((g.topLift === tramUp && tramDown >= 0 && g.members.length < 3 && rng() < 0.05) || !L(g.topLift).runs.length)) { const down = g.topLift === tramUp; g.top = 0; for (const n of g.members) if (n.day.state === 'top' && n.mode === 'stand') queueUp(n, down ? tramDown : chairBy(n)); return; } // only up for the view
      const run = pick(g.topLift, g); if (!run) return; let k = 0; g.top = 0; g.pause = 3 + rng() * 9;
      for (const n of g.members) if (n.day.state === 'top' && n.mode === 'stand' && n.route.lift === g.topLift) { n.day.state = 'off'; n.day.go = clock + 0.4 + k * (teach(g) ? 1.9 : 0.8 + rng() * 0.9); n.day.run = run; k++; }
    }
    function stand(n, dt) {
      const d = n.day, k = n.sk; let dx = d.tx - n.x, dz = d.tz - n.z, r = hypot(dx, dz); calm(n, dt); n.air = false;
      if (d.group.belt && (d.state === 'bline' || d.state === 'belt') && onBelt(n, dt)) return;
      if (d.state === 'boff' && (r < 1.2 || clock - d.at > 12)) { const c = d.group.belt.c; startRun(n, routes.runs[c.runs[(d.group.id + d.runs) % c.runs.length]]); return; }
      if (d.state === 'off' && clock >= d.go) { startRun(n, d.run); return; }
      if (d.state === 'lodge' && clock >= d.go && high && d.spot && d.spot.peak !== undefined) { const g = d.group; if (!(clock - g.offAt < 60)) { g.offAt = clock; g.off = pick(d.spot.peak, g); } d.run = g.off; n.route.lift = d.spot.peak; if (d.run) { d.state = 'off'; return; } }
      if (d.state === 'lodge' && clock >= d.go && full(n.route.lift) && (d.waits = (d.waits || 0) + 1) < 9) { d.go = clock + 12 + rng() * 20; elsewhere(d.group); return; }
      if (d.state === 'lodge' && clock >= d.go) { d.waits = 0; queueUp(n, n.route.lift); return; }
      wave(n, dt); let to = n.yaw; const five = clock - d.five; k.five = five > 0 && five < 1.2 ? min(1, five * 4, (1.2 - five) * 4) : 0;
      if (d.mate && r < 0.45) { const e = min(1, 3 * dt); n.x += dx * e; n.z += dz * e; n.v = n.vx = n.vz = 0; k.skate = 0; k.talk = 0; k.look *= 1 - e; to = d.yaw; }
      else if (r > 0.35) { // skate over there
        to = atan2(dx, -dz); const a = abs(wrap(to - n.yaw)), v = min(2.4, r * 0.9 + 0.3) * (a > 0.5 ? max(0.15, 1.2 - a * 0.6) : 1); n.v += clamp(v - n.v, -5 * dt, 1.8 * dt); k.skate = (k.skate + dt * 0.75) % 1;
        const m = min(r, n.v * dt), f = sin(n.yaw), g = -cos(n.yaw); n.vx = f * n.v; n.vz = g * n.v; n.x += f * m; n.z += g * m;
      } else {
        n.v = n.vx = n.vz = 0; k.skate = 0;
        const g = d.group; let mx = 0, mz = 0, c = 0; for (const m of g.members) if (m !== n && m.mode === 'stand' && abs(m.x - n.x) + abs(m.z - n.z) < 14) { mx += m.x; mz += m.z; c++; }
        if (c) to = atan2(mx / c - n.x, -(mz / c - n.z)); else if (d.face === null) d.face = n.yaw + (rng() - 0.5) * 2; else to = d.face;
        const slot = floor(clock / 3.2 + n.seed % 7); k.talk = c && (slot * 7 + n.seed) % (c + 1) === 0 ? min(1, k.talk + dt * 3) : max(0, k.talk - dt * 3);
        if (k.talk > 0.9 && n.near && clock - d.talkT > 5 && rng() < dt * 0.25) { d.talkT = clock; emit(rng() < 0.3 ? 'laugh' : 'chat', n, 0.4); }
        k.look += clamp(sin(clock * 0.37 + n.seed) * sin(clock * 0.13 + n.seed * 3) * 1.1 - k.look, -dt * 1.5, dt * 1.5);
      }
      n.yaw += clamp(wrap(to - n.yaw), -2.4 * dt, 2.4 * dt); n.y = hAt(n.x, n.z); n.vy = 0; feet(n);
    }

    // ---------- magic carpets: the smallest ones ride the belt up and slide back down beside it, all day
    const belts = ready ? (routes.carpets || []).filter((c) => c.type === 'magic_carpet' && c.runs.length && c.line.length > 2).map((c) => { const s = [0]; for (let i = 1; i < c.up.length; i++) s.push(s[i - 1] + hypot(c.up[i][0] - c.up[i - 1][0], c.up[i][1] - c.up[i - 1][1])); return { c, s, len: s[s.length - 1], line: [], last: -99, near: routes.lifts.reduce((m, o) => (hypot(o.load.x - c.up[0][0], o.load.z - c.up[0][1]) < hypot(m.load.x - c.up[0][0], m.load.z - c.up[0][1]) ? o : m)).i }; }) : [];
    function toBelt(n) { const B = n.day.group.belt; dropSpot(n); standAt(n, null, 'bline', 0); n.route.lift = B.near; if (!B.line.includes(n)) B.line.push(n); }
    function onBelt(n, dt) { // true while the belt carries them
      const d = n.day, B = d.group.belt, c = B.c;
      if (d.state === 'bline') { const k = B.line.indexOf(n), q = c.line[min(max(k, 0), c.line.length - 1)], over = max(0, k - c.line.length + 1); d.tx = q[0] - sin(q[2]) * over * 1.5; d.tz = q[1] + cos(q[2]) * over * 1.5;
        if (k === 0 && clock - B.last > 3.4 / c.speed && hypot(n.x - d.tx, n.z - d.tz) < 0.6) { B.line.shift(); B.last = clock; d.state = 'belt'; d.u = -hypot(n.x - c.up[0][0], n.z - c.up[0][1]); } else return false; }
      d.u += c.speed * dt; if (d.u >= B.len + 0.6) { const e = c.unload.exit[c.unload.exit.length - 1]; d.state = 'boff'; d.at = clock; d.tx = e[0]; d.tz = e[1]; return false; }
      let i = 0; while (i < B.s.length - 2 && B.s[i + 1] < d.u) i++; const a = c.up[i], b = c.up[i + 1], l = B.s[i + 1] - B.s[i] || 1, k = (d.u - B.s[i]) / l, x = a[0] + (b[0] - a[0]) * k, z = a[1] + (b[1] - a[1]) * k, y = atan2(b[0] - a[0], a[1] - b[1]), e = 1 - Math.exp(-dt * 3);
      n.x += (x - n.x) * (d.u < 1 ? e : 1); n.z += (z - n.z) * (d.u < 1 ? e : 1); n.yaw += clamp(wrap(y - n.yaw) * e, -2.4 * dt, 2.4 * dt); n.v = c.speed; n.vx = sin(y) * n.v; n.vz = -cos(y) * n.v; n.sk.skate = 0; n.y = hAt(n.x, n.z); feet(n); const up = 0.24 * clamp(d.u + 1, 0, 1) * clamp((B.len + 0.6 - d.u) * 2, 0, 1); n.y += up; for (let j = 0; j < 2; j++) n.feet[j].y += up; return true;
    }
    function staffBelts() { // a class or a family with little ones for each belt
      for (const B of belts) { if (groups.some((g) => g.belt === B)) continue; let k = 0; for (const g of groups) { if (g.belt || k > 5 || !(g.kind === 'class' || g.kind === 'family') || LEVELS[ability(g).p.maxLevel] > 0 || !g.members.some((n) => n.p.h < 1.22)) continue;
        g.belt = B; g.top = 0; g.members.forEach((n) => { lift.leave(n); n.fall = null; toBelt(n); const q = B.c.line[min(B.line.length - 1, B.c.line.length - 1)]; n.x = q[0]; n.z = q[1]; n.yaw = q[2]; n.v = n.vx = n.vz = n.vy = 0; n.y = hAt(n.x, n.z); feet(n); }); k += g.members.length; } }
    }

    // ---------- small signs of life
    const wave = (n, dt) => { const d = n.day, k = n.sk; k.wave = clamp(k.wave + (clock < d.wave && clock > d.wave - 2.6 ? 4 : -4) * dt, 0, 1); };
    let lifeT = 0, cheerT = -99, cheerAt = 0, cheerX = 0, cheerZ = 0, airT = 0;
    function life(dt) {
      const p = skier && player.on ? skier.pose : null; // a big jump that ends well gets a cheer from whoever saw it
      if (p) { if (p.air && player.mode === 'ski') airT = max(airT, p.airTime || airT + dt); else { if (airT > 0.95 && player.mode === 'ski' && clock - cheerT > 12) { cheerAt = clock + 0.35; cheerX = player.x; cheerZ = player.z; } airT = 0; } }
      if (cheerAt && clock >= cheerAt) { cheerAt = 0; let c = 0; if (player.mode === 'ski') for (const n of list) { const dx = n.x - cheerX, dz = n.z - cheerZ; if (n.near && dx * dx + dz * dz < 1800 && (n.mode === 'stand' || n.mode === 'queue' || n.mode === 'lift' || (n.mode === 'ski' && n.v < 4))) { n.day.wave = clock + 2.2 + c * 0.2; if (c < 3) emit('cheer', n, 0.9 - c * 0.2); if (++c > 5) break; } } if (c) cheerT = clock; }
      if ((lifeT -= dt) > 0) return; lifeT = 2 + rng() * 5;
      if (!player.on || !list.length) return; const from = floor(rng() * list.length); // someone on a chair, or a child waiting, sees you and waves
      for (let i = 0; i < list.length; i++) { const n = list[(from + i) % list.length], dx = player.x - n.x, dz = player.z - n.z, r = hypot(dx, dz); if (!n.near || r > 42 || r < 4 || clock < n.day.wave + 25 || !(n.mode === 'lift' || (n.mode === 'stand' && n.type === 'kid'))) continue; const a = wrap(atan2(dx, -dz) - n.yaw); if (abs(a) > 1.3) continue; n.day.wave = clock + 2.6; n.day.face = n.yaw; n.day.gaze = clamp(a, -1.1, 1.1); if (rng() < 0.45) emit('hey', n, 0.5); break; }
    }
    function party(g) { // the end of a lesson: once everyone is down, high fives all round
      if (!g.cheer) return; let on = 0, all = 0; for (const n of g.members) { if (n.day.state === 'lodge') { all++; if (hypot(n.x - n.day.tx, n.z - n.day.tz) < 1.5) on++; } }
      if (on > 1 && (on === g.members.length || clock - g.cheer > 25)) { g.cheer = 0; g.members.forEach((n, i) => { n.day.wave = clock + 2.6 + i * 0.15; }); emit(teach(g) ? 'cheer' : 'laugh', g.members[0], 0.6); g.next = 1; g.meet = 0; for (const n of g.members) n.day.go = max(n.day.go, clock + 5 + g.members.length * 5); } else if (clock - g.cheer > 80 || !all) g.cheer = 0;
    }
    function fives(g) { // the instructor stays put, the others come by one after the other
      const a = g.members[0], b = g.members[g.next]; if (!b || !a) { g.next = 0; if (a) a.day.mate = null; return; }
      const ok = a.mode === 'stand' && b.mode === 'stand' && a.day.state === 'lodge' && b.day.state === 'lodge', p = a.day, q = b.day, home = () => { p.mate = q.mate = null; if (q.spot) { q.tx = q.spot.x; q.tz = q.spot.z; } g.meet = 0; g.next++; };
      if (!ok) { home(); return; }
      if (!g.meet) { const l = hypot(b.x - a.x, b.z - a.z) || 1, f = (b.x - a.x) / l, h = (b.z - a.z) / l, e = (0.8 * (a.p.h + b.p.h)) / 3.5, o = 0.45 * e; g.meet = clock; p.mate = b; q.mate = a; p.yaw = atan2(f, -h); q.yaw = p.yaw + Math.PI; q.tx = a.x + f * e - h * o; q.tz = a.z + h * e + f * o; p.five = q.five = -9; } // right hand to right hand, skis side by side
      else if (p.five < 0) { if (hypot(b.x - q.tx, b.z - q.tz) < 0.12 && abs(wrap(b.yaw - q.yaw)) < 0.15 && abs(wrap(a.yaw - p.yaw)) < 0.15) { p.five = q.five = clock; if (g.next === 1) emit('laugh', b, 0.5); } else if (clock - g.meet > 9) home(); }
      else if (clock - p.five > 1.4) home();
    }
    const RESTS = { rest: 1, check: 1, pull: 1 };
    function unstick(n) { // once a second or so: nobody stays in one place for ever
      const d = n.day; if (n.mode === 'stand' && d.state === 'top' && clock - d.at > 48) { const run = pick(n.route.lift, d.group); if (run) { d.state = 'off'; d.go = clock; d.run = run; } } if (hypot(n.x - d.hx, n.z - d.hz) > 1.2) { d.hx = n.x; d.hz = n.z; d.idle = clock; } if (d.idle === 0 || d.idle > clock) d.idle = clock; const w = clock - d.idle;
      if (n.mode === 'ski' && n.v > 2 && d.dist < 250000 && clock - d.hit > 20 && rng() < ((n.p.fallRate || 0) / 60) * min(2, clock - d.look1)) { crash.knock(n, { x: 0, y: 0.3, z: 0, force: 0.3 }, clock); if (n.mode === 'fall') { say(n, 'whoa', 0.4); turned(n, 'ski'); } } d.look1 = clock;
      const m = n.mode, seen = n.near && d.dist < 14400 && player.on && (n.x - player.x) * sin(player.yaw) - (n.z - player.z) * cos(player.yaw) > 0;
      const lead = d.group.members[0], pause = m === 'ski' && ((n.ai && RESTS[n.ai.act]) || (teach(d.group) && lead !== n && lead.mode === 'ski' && lead.ai && RESTS[lead.ai.act])); if (pause) { d.paused = clock; if (w > 48 && n.ai) n.ai.wait = min(n.ai.wait, 0); } // stopped on purpose: a breather, or waiting for a friend
      if (m === 'ski' && (pause ? w > 75 : min(w, clock - d.paused) > (seen ? 25 : 15)) && R(n)) { d.idle = clock; const run = R(n); routes.at(run, n.route.s, at); const far = hypot(at.x - n.x, at.z - n.z); if (!seen || far > 25 || w > 45) { n.route.s = min(lenOf(run) - 6, n.route.s + 10); routes.at(run, n.route.s, at); n.route.off = 0; n.x = at.x; n.z = at.z; n.y = hAt(n.x, n.z); } n.yaw = at.yaw; n.v = 1.5; n.vx = sin(n.yaw) * 1.5; n.vz = -cos(n.yaw) * 1.5; stats.freed++; }
      else if ((m === 'fall' || m === 'getup') && w > 14) { n.mode = 'stand'; n.fall = null; turned(n, m); stats.freed++; }
      else if ((m === 'unload' || m === 'board') && w > 25) { if (m === 'unload') { n.mode = 'stand'; arrive(n); } else { lift.leave(n); queueUp(n, n.route.lift); } stats.freed++; }
      else if (m === 'stand' && d.state === 'boff' && w > 20) startRun(n, routes.runs[d.group.belt.c.runs[0]]);
    }

    // ---------- neighbours: everybody on the snow near the player, in 4 m cells
    const HASH = 1024, head = new Int32Array(HASH), next = new Int32Array(512), hashed = [], key = (i, j) => ((i * 73856093) ^ (j * 19349663)) & (HASH - 1);
    function sort() { head.fill(-1); hashed.length = 0; for (const n of list) if (n.near && n.mode !== 'lift' && n.mode !== 'board' && n.mode !== 'tunnel' && !(n.lc && n.lc.st === 'ride') && hashed.length < 512) { const i = hashed.length, k = key(floor(n.x / 4), floor(n.z / 4)); hashed.push(n); next[i] = head[k]; head[k] = i; } }
    function neighbours(x, z, r, out) {
      out = out || []; out.length = 0; const i1 = floor((x + r) / 4), j1 = floor((z + r) / 4), rr = r * r;
      for (let j = floor((z - r) / 4); j <= j1; j++) for (let i = floor((x - r) / 4); i <= i1; i++) for (let k = head[key(i, j)]; k >= 0; k = next[k]) { const n = hashed[k], dx = n.x - x, dz = n.z - z; if (floor(n.x / 4) === i && floor(n.z / 4) === j && dx * dx + dz * dz <= rr) out.push(n); }
      return out;
    }
    const player = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mode: 'fly', on: false, yaw: 0, skier }, ctx = { player, neighbours, groups, crowd, say };

    // ---------- things people hear
    const pool = Array.from({ length: 48 }, () => ({ type: '', npc: null, x: 0, y: 0, z: 0, force: 0 })); let poolAt = 0, chatT = -9;
    function emit(type, n, force) {
      const r = REACH[type] || 60, dx = n.x - player.x, dy = n.y - player.y, dz = n.z - player.z; if (dx * dx + dy * dy + dz * dz > r * r) return false;
      if (TALK[type]) { if (clock - chatT < 1.6) return false; chatT = clock; }
      if (events.length >= 32) events.length = 0; // nobody is listening
      const e = pool[poolAt = (poolAt + 1) % pool.length]; e.type = type; e.npc = n; e.x = n.x; e.y = n.y + n.p.h * 0.9; e.z = n.z; e.force = force; events.push(e); return true;
    }
    function listen(n) { // whatever the other modules made this person shout
      const b = n.bark, d = n.day; if (!b) return; if (b !== d.bark) { d.bark = b; d.barkAt = clock; const gap = clock - d.barkT; if (gap > (b.kind === 'oof' ? 0.8 : 3.5) || (b.kind === 'oof' && d.barkKind !== 'oof')) { d.barkT = clock; d.barkKind = b.kind; emit(b.kind, n, b.force || 0.6); } }
      if (clock - d.barkAt > 2.5 || clock < d.barkAt) { n.bark = null; d.bark = null; }
    }

    // ---------- one step of whatever they are doing
    function act(n, h, t) {
      const was = n.mode; refY = n.y;
      switch (was) {
        case 'ski': // (far away an instructor may leave no trail: then the class finds its own way down)
          if (n.near) ai.step(n, h, t, ctx); else { ai.far(n, h, t); const q = n.ai && n.ai.grp; if (q && q.lead === n && q.kind === 'class' && q.n) { if (q.n !== n.day.crumbs || n.v < 1) { n.day.crumbs = q.n; n.day.dry = 0; } else if (++n.day.dry > 12) q.n = 0; } } if (n.mode === 'ski' && (n.route.done || n.route.s >= lenOf(R(n)) - 5)) { finish(n); return; } break;
        case 'queue': lift.queueStep(n, h, t); break;
        case 'board': lift.boardStep(n, h, t); break;
        case 'lift': lift.rideStep(n, h, t); if (n.near && n.day.wave > clock - 1) { wave(n, h); n.sk.look = (n.day.gaze || 0) * n.sk.wave; } break;
        case 'unload': lift.unloadStep(n, h, t); break;
        case 'fall': case 'getup': crash.step(n, h, t); break;
        case 'tram': case 'tunnel': lift.carStep(n, h, t); break;
        default: stand(n, h);
      }
      if (n.mode !== was) turned(n, was);
    }
    function turned(n, was) { // somebody else moved them on
      const d = n.day, m = n.mode; d.at = clock; d.idle = 0;
      if (m === 'fall') { if (was !== 'getup') d.back = was; d.hit = clock + 60; dropSpot(n); return; }
      if (was === 'fall' || was === 'getup') { if (m === 'getup') return; d.hit = clock; const b = d.back; if (b === 'ski' && R(n)) { n.mode = 'ski'; d.state = 'ski'; } else if (b === 'unload') { n.mode = 'stand'; arrive(n); } else if (b === 'stand' && d.state === 'belt') n.mode = 'stand'; else if (b === 'stand' && d.state !== 'ski') { const go = max(d.go, clock + 3); standAt(n, null, d.state, go); } else if (d.group.belt) { n.mode = 'stand'; toBelt(n); } else queueUp(n, n.route.lift); return; }
      if (m === 'queue' && was === 'ski' && d.state === 'ski') finish(n);
      if (m === 'tram' || m === 'tunnel') { d.state = 'lift'; return; }
      if (m === 'lift') { d.state = 'lift'; emit('load', n, 0.4); }
      if (m === 'stand' && (was === 'unload' || was === 'lift')) arrive(n);
      if (m === 'ski' && (was === 'tram' || was === 'tunnel' || was === 'unload' || was === 'lift' || was === 'board' || was === 'queue')) { n.mode = 'stand'; arrive(n); }
    }

    // ---------- filling the hill
    let shy = false; // true while people are added or moved with the player watching
    const away = (x, z, r) => { if (shy) return hidden(x, z, r); const dx = x - player.x, dz = z - player.z; return dx * dx + dz * dz > r * r; };
    function strew(g, run, s) { // down a run, the leader first
      let q = s;
      for (const n of g.members) { startRun(n, run); routes.at(run, q, at); const o = clamp((teach(g) ? 0.15 : rng() - 0.5) * 0.9, -1, 1), w = (o < 0 ? at.wl : at.wr) * o; n.route.s = q; n.route.off = w; n.x = at.x + cos(at.yaw) * w; n.z = at.z + sin(at.yaw) * w; n.y = hAt(n.x, n.z); n.yaw = at.yaw; n.v = (n.p.vCruise || 6) * 0.8; n.vx = sin(at.yaw) * n.v; n.vz = -cos(at.yaw) * n.v; feet(n); if (n.ai) { n.ai.s = q; n.ai.lastX = NaN; } q = max(1, q - 3.5 - rng() * 3); }
    }
    function place(g, clear) { // drop a whole group into the middle of its day
      const u = rng(), all = local || routes.lifts, cap = LEVELS[ability(g).p.maxLevel], fit = all.filter((l) => (LEVELS[l.level] || 0) <= cap), lifts = fit.length ? fit : all; if (local && !fit.length) return false;
      if (high) { const own = lifts.filter((l) => (nursery[l.i] ? cap < 1 : cap < 2 || l.level !== 'novice' || rng() < 0.2) && lift.waiting(l.i) + (local ? 0.5 * bound[l.i] : 0) < min(most[l.i], local ? 16 : 22)); if (!own.length) return false; return settleIn(g, clear, u, cap, own, own); } return settleIn(g, clear, u, cap, fit, lifts); }
    function settleIn(g, clear, u, cap, fit, lifts) { const some = () => { let w = 0; for (const l of lifts) w += size(l); w *= rng(); for (const l of lifts) if ((w -= size(l)) <= 0) return l; return lifts[0]; }, size = (l) => l.motion.n * (high && !l.kind && !nursery[l.i] && riding[l.i] + lift.waiting(l.i) < 10 ? 3 : 1), there = (T) => !T.kind || !(shy || local);
      if (u < 0.42) for (let k = 0; k < 14; k++) { // somewhere down a run, strung out behind the leader
        const run = pick(some().i, g); if (!run) continue; const len = lenOf(run); if (len < 90) continue; const s = 20 + rng() * (len - 60); routes.at(run, s, at); if (!away(at.x, at.z, clear)) continue; strew(g, run, s);
        return true; }
      if (u < 0.82) for (let k = 0; k < 14; k++) { // on a chair, side by side
        const T = some(), v = 0.03 + rng() * 0.92, m = T.motion; if (!there(T)) continue; m.pose(v * m.upLen, at); if (!away(at.x, at.z, clear)) continue;
        for (let i = 0; i < g.members.length; i += T.seats) { const part = g.members.slice(i, i + T.seats); if (lift.seat(part, T.i, clock, clamp(v - i * 0.01, 0, 1)) || (!shy && lift.seat(part, T.i, clock, rng()))) for (const n of part) n.day.state = 'lift'; else if (!i && !away(T.load.x, T.load.z, clear)) return false; else for (const n of part) { n.route.lift = T.i; if (i && shy) { const m = g.members[0]; n.x = m.x; n.z = m.z; standAt(n, null, 'top', 0); arrive(n); n.x = n.day.tx; n.z = n.day.tz; n.y = hAt(n.x, n.z); feet(n); } else wait(n, T.i); } }
        return true; }
      if (u < 0.93 || !lodges.length) { const T = some(); if (!there(T) || !away(T.load.x, T.load.z, shy ? clear : min(clear, 60)) || lift.waiting(T.i) > 14) return false; for (const n of g.members) wait(n, T.i); return true; }
      const o = lodges[floor(rng() * lodges.length)], k = floor(rng() * o.spots.length), go = clock + 10 + rng() * 80; if (((LEVELS[o.lift.level] || 0) > cap && fit.length) || (shy && !away(o.spots[k].x, o.spots[k].z, clear))) return false;
      for (const n of g.members) { const s = holdSpot(n, o.spots, k); if (!s) { wait(n, o.lift.i); continue; } n.x = s.x; n.z = s.z; n.yaw = rng() * TAU; n.route.lift = o.lift.i; standAt(n, s, 'lodge', go + rng() * 4); if (s.peak !== undefined) n.day.spot = s; n.y = hAt(n.x, n.z); feet(n); } return true;
    }
    const wait = (n, li) => { n.route.lift = li; queueUp(n, li); lift.line(n, li, clock); };
    function add(k, clear) { // k more people, in the groups they came with
      const made = NV.npcTypes.groups(rng, k, id) || [];
      for (const q of made) { if (list.length >= want) break; const g = { id: ++serial, kind: q.kind, members: [], top: 0, topLift: -1, pause: 2 + rng() * 8, run: null, rest: undefined, restRun: null, cheer: 0, next: 0, meet: 0 }; for (const m of q.members) { const n = person(m.type, m.p || m.profile || m, g, floor(rng() * 1e9)); n.i = idOf(); g.members.push(n); list.push(n); } groups.push(g); let ok = false; for (let a = 0; a < 6 && !ok; a++) ok = place(g, clear); if (!ok) for (const n of g.members.slice()) remove(n); }
    }

    // ---------- where the player is; a sudden move or a clock jump needs some tidying
    let px = 0, pz = 0;
    function look(dt) {
      const on = !!(skier && skier.active), e = on ? skier.eye : engine.camera, x = e.x, z = e.z, k = dt > 1e-4 ? 1 / dt : 0; player.on = on; player.mode = !on ? 'fly' : skier.mode === 'tram' || skier.mode === 'tunnel' ? 'lift' : skier.mode; player.yaw = e.yaw || 0;
      const jump = !started || hypot(x - px, z - pz) > 12 + 60 * dt; player.vx = jump ? 0 : (x - px) * k; player.vz = jump ? 0 : (z - pz) * k; player.x = px = x; player.z = pz = z; player.y = on ? e.y - 1.5 : e.y; return jump && on;
    }
    function clearFor() { // the player has just appeared: nobody within arm's reach, and an open view ahead
      const fx = sin(player.yaw), fz = -cos(player.yaw);
      for (const n of list) { if (n.mode === 'lift' || n.mode === 'board' || n.mode === 'tram' || n.mode === 'tunnel') continue; const dx = n.x - player.x, dz = n.z - player.z, r = hypot(dx, dz); if (r > CLEAR * 1.6) continue; const ahead = dx * fx + dz * fz, side = abs(dx * -fz + dz * fx); if (r > 2.5 && !(ahead > 0 && ahead < CLEAR && side < 3)) continue;
        if (n.mode === 'ski' && R(n)) { n.route.s = min(lenOf(R(n)) - 8, n.route.s + 35); routes.at(R(n), n.route.s, at); n.x = at.x; n.z = at.z; } else { const s = (dx * -fz + dz * fx) >= 0 ? 1 : -1; for (let q = 4; q < 14; q++) { const x = player.x - fz * s * q - fx * 2, z = player.z + fx * s * q - fz * 2; if (open(x, z, 0.6)) { n.x = x; n.z = z; break; } } n.day.tx = n.x; n.day.tz = n.z; if (n.mode === 'fall' || n.mode === 'getup') { n.mode = 'stand'; n.fall = null; } }
        n.y = hAt(n.x, n.z); feet(n); }
    }
    function reseat() { // the clock moved without us: riders whose chair has been to the top meanwhile got off and are waiting there
      for (const n of list) if ((n.mode === 'lift' || n.mode === 'unload') && !(n.chair && n.chair.tOff > clock)) { const e = L(n.route.lift).unload, q = e.exit && e.exit.length ? e.exit[e.exit.length - 1] : [e.x, e.z]; n.x = q[0]; n.z = q[1]; n.mode = 'stand'; n.v = n.vx = n.vz = 0; arrive(n); if (n.day.spot) { n.x = n.day.tx; n.z = n.day.tz; } n.y = hAt(n.x, n.z); feet(n); }
    }

    // ---------- a big mountain and one pair of eyes: people nobody can see drift to the side of the hill where the player is
    const mid = (l) => { const a = l.load, b = l.unload, dx = b.x - a.x, dz = b.z - a.z, k = clamp(((player.x - a.x) * dx + (player.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1); return hypot(a.x + dx * k - player.x, a.z + dz * k - player.z); };
    const hidden = (x, z, r) => { const dx = x - player.x, dz = z - player.z, d = hypot(dx, dz); return d > 380 || (d > r && dx * sin(player.yaw) - dz * cos(player.yaw) < d * 0.35); };
    let local = null;
    function gather(cut, tries) { // cut: the player has just jumped here, so nothing can be seen to change
      if (!player.on || W * D < 6e6) return; let c = 0; for (const n of list) { const dx = n.x - player.x, dz = n.z - player.z; n.day.dist = dx * dx + dz * dz; if (n.day.dist < 490000) c++; }
      local = routes.lifts.filter((l) => !l.kind && mid(l) < 420); if (!local.length) { local = null; return; } shy = !cut; if (high) tally();
      for (let k = 0; k < tries && c < list.length * (high ? 0.45 : 0.62); k++) { const g = groups[floor(rng() * groups.length)]; if (!g || g.belt || !g.members.length || g.members.some((n) => n.day.dist < 810000 || n.mode === 'tram' || n.mode === 'board' || n.mode === 'unload' || n.mode === 'fall')) continue;
        const home = g.members[0].route.lift; for (const n of g.members) { lift.leave(n); if (high) lift.upright(n); dropSpot(n); } g.top = 0; let ok = false; for (let a = 0; a < 3 && !ok; a++) ok = place(g, cut ? 25 : 170); if (!ok) { const m = shy; shy = false; const r = high ? pick(home, g) : null, l = r ? lenOf(r) : 0; if (l > 150) strew(g, r, 30 + rng() * (l - 90)); else for (const n of g.members) wait(n, home); shy = m; } else for (const n of g.members) n.day.dist = 0; c += g.members.length; if (!cut) break; }
      local = null; shy = false;
    }

    function blocked(x, z) { // a roll of the hill or a stand of trees between the player's eye and that place
      const dx = x - player.x, dz = z - player.z, d = hypot(dx, dz), n = floor(d / 8), y0 = player.y + 1.5, y1 = hAt(x, z) + 1.8; let wood = 0;
      for (let i = 2; i < n; i++) { const k = i / n, a = player.x + dx * k, b = player.z + dz * k, h = y0 + (y1 - y0) * k - hAt(a, b); if (h < 0) return true; if (h < 8 && engine.cls[round(b) * W + round(a)] === 1 && ++wood > 3) return true; }
      return false;
    }
    const unseen = (x, z, r) => { const dx = x - player.x, dz = z - player.z, d = hypot(dx, dz); return d > 420 || (d > r && (dx * sin(player.yaw) - dz * cos(player.yaw) < d * 0.3 || blocked(x, z))); };
    function company(cut) { // on a big mountain: see to it that there is somebody on the run the player is on, further down or coming from behind
      if (!player.on || W * D < 6e6 || (!cut && player.mode !== 'ski')) return; const v = hypot(player.vx, player.vz), dirX = cut || v < 2 ? sin(player.yaw) : player.vx / v, dirZ = cut || v < 2 ? -cos(player.yaw) : player.vz / v;
      for (let go = 0; go < (cut ? 5 : 1); go++) {
        let run = null, best = 1e9, s0 = 0;
        for (const r of routes.runs) { if (r.carpet) continue; const F = r.pts, m = F.length; for (let i = 0; i < m - 10; i += 15) { const d = hypot(F[i] - player.x, F[i + 1] - player.z); if (d > 30) continue; if ((F[i + 5] - F[i]) * dirX + (F[i + 6] - F[i + 1]) * dirZ < 0 && !cut) continue; const q = d + (((r.i * 7 + go * 13 + frame) % 11) * 2); if (q < best) { best = q; run = r; s0 = (i / 5) * 4; } } }
        if (!run) return; const len = lenOf(run); let c = 0; for (let s = s0 - 60; s < min(s0 + 520, len); s += 60) { if (s < 0) continue; routes.at(run, s, at); for (const n of list) if (n.mode === 'ski' && abs(n.x - at.x) < 32 && abs(n.z - at.z) < 32) c++; } if (c > 11) return;
        const cap = LEVELS[run.level] || 0; let g = null;
        for (let k = 0; k < 40 && !g; k++) { const q = groups[floor(rng() * groups.length)]; if (q && !q.belt && q.members.length && q.members.length < 6 && LEVELS[ability(q).p.maxLevel] >= cap && q.members.every((n) => (n.mode === 'ski' || n.mode === 'lift' || n.mode === 'stand' || n.mode === 'queue') && n.day.dist > 160000 && (cut || unseen(n.x, n.z, 400)))) g = q; }
        if (!g) return; const tail = g.members.length * 6; let s = -1;
        if (cut) s = s0 + 25 + tail + rng() * min(420, len - s0 - 90 - tail); else if (rng() < 0.3 && s0 > 90 && ability(g).p.vCruise > v * 0.9) { const q = s0 - 55; routes.at(run, q, at); if (unseen(at.x, at.z, 45)) s = q; }
        if (s < 0) for (let q = s0 + 130 + tail; q < min(s0 + 640, len - 60); q += 35) { routes.at(run, q, at); if (!unseen(at.x, at.z, 110)) continue; routes.at(run, q - tail, at); if (unseen(at.x, at.z, 90)) { s = q; break; } }
        if (s < 5 || s > len - 50) continue; for (const n of g.members) { lift.leave(n); if (high) lift.upright(n); } g.top = 0; strew(g, run, s); for (const n of g.members) n.day.dist = 0;
      }
    }

    // whoever waits for the tram or comes to it does not ride alone: people from the far side of the hill turn up in time
    const docks = tramUp < 0 ? null : [cars[tramUp], cars[tramDown]].map((c) => { const q = c.L.load; return { x: q.x, z: q.z, i: c.L.i }; }), feeders = tramUp < 0 ? [] : routes.runs.filter((r) => r.to === tramUp && lenOf(r) > 700);
    const stranger = (min2) => { for (let k = 0; k < 30; k++) { const g = groups[floor(rng() * groups.length)]; if (g && !g.belt && g.members.length && g.members.length < 6 && LEVELS[ability(g).p.maxLevel] > 0 && g.members.every((n) => (n.mode === 'ski' || n.mode === 'lift' || n.mode === 'stand' || n.mode === 'queue') && n.day.dist > min2 && unseen(n.x, n.z, 400))) return g; } return null; };
    const fetch = (g) => { for (const n of g.members) { lift.leave(n); lift.upright(n); dropSpot(n); n.day.dist = 0; } g.top = 0; };
    function company2(cut) {
      if (!docks || !player.on || !want) return; const all = Math.min(46, want * 0.16), [base, top] = docks, a = hypot(player.x - base.x, player.z - base.z), b = hypot(player.x - top.x, player.z - top.z); if (a > 420 && b > 260) return;
      if (a < 420) { if (!cut && cars[tramUp].calling >= 0) return; tally(); // not while they are boarding
        const hidden2 = cut || unseen(base.x, base.z, 45); for (let k = 0; k < (hidden2 ? 14 : 1) && lift.waiting(tramUp) + 0.8 * bound[tramUp] < all; k++) { const g = stranger(250000); if (!g) return; // out of sight straight into the hall, otherwise in from the slope
          if (hidden2) { fetch(g); for (const n of g.members) wait(n, tramUp); tally(); continue; } let ok = false; for (let j = 0; j < 8 && !ok && feeders.length; j++) { const r = feeders[floor(rng() * feeders.length)], s = lenOf(r) - 90 - rng() * 330; routes.at(r, s, at); if (!unseen(at.x, at.z, 60)) continue; fetch(g); strew(g, r, s); ok = true; } if (!ok) return; } }
      else { const w = lift.seatsIn(tramUp, clock); for (let k = 0; k < 10 && w && w.n + k < all && hypot(w.x - player.x, w.z - player.z) > 480; k++) { const g = stranger(250000); if (!g) return; fetch(g); if (!lift.seat(g.members, tramUp, clock, 0)) { strew(g, feeders[0], 60); return; } for (const n of g.members) n.day.state = 'lift'; w.n += g.members.length - 1; } // on its way up, still far off
        if (lift.waiting(tramDown) < 9 && unseen(top.x, top.z, 60)) { const g = stranger(250000); if (g) { fetch(g); for (const n of g.members) wait(n, tramDown); } } }
    }

    function topUp() { // a chairlift that has run almost empty, out of the player's sight, gets a group from where there are plenty
      if (!player.on) return; tally(); const L0 = routes.lifts.filter((l) => !l.kind && !nursery[l.i] && riding[l.i] + lift.waiting(l.i) < 9); if (!L0.length) return; const l = L0[floor(rng() * L0.length)], v = 0.05 + 0.6 * rng(); l.motion.pose(v * l.motion.upLen, at); if (hypot(at.x - player.x, at.z - player.z) < 420) return;
      const g = stranger(160000); if (!g || g.members.length > l.seats || (LEVELS[l.level] || 0) > LEVELS[ability(g).p.maxLevel]) return; const i = g.members[0].route.lift; if (g.members[0].mode === 'lift' && riding[i] < 16) return; fetch(g); if (lift.seat(g.members, l.i, clock, v)) for (const n of g.members) n.day.state = 'lift'; else for (const n of g.members) wait(n, l.i); }

    // ---------- the frame
    const prof = (k, t0) => { const p = crowd.profile, t1 = crowd.now(); if (p) p[k] = (p[k] || 0) + t1 - t0; return t1; };
    function step(dt, t) {
      if (!ready) return; dt = Number.isFinite(dt) ? max(0, dt) : 0; const skip = started && abs(t - clock - dt) > 0.3; if (!started) clock = t;
      const landed = look(dt); if (!started) { started = true; want = counts[crowd.level]; fill(player.on ? 14 : 30); }
      if (started && t < clock - 0.3 && list.length) { const hits = stats.hits; reset(); stats.hits = hits; step(dt, t); return; } // the clock was set back: a new day
      if (skip) { clock = t; reseat(); } if (landed) { gather(true, 160); company(true); if (high) company2(true); clearFor(); }
      if (dt > 0.7) { let left = min(dt, 20); if (dt > 20) { clock = t - 20; reseat(); } else clock = t - dt; for (const n of list) n.near = false; while (left > 1e-6) { const h = min(0.5, left); clock += h; left -= h; for (const n of list) act(n, h, clock); if (left < 0.01) break; } think(h0); clock = t; return; }
      if (!list.length && !want) { clock = t; if (stats.total) think(0); stats.near = 0; return; }
      const from = t - dt; frame++;
      let near = 0; for (const n of list) { const dx = n.x - player.x, dz = n.z - player.z, r = dx * dx + dz * dz; n.day.dist = r; n.near = r < (n.near ? NEAR_OUT * NEAR_OUT : NEAR_IN * NEAR_IN); if (n.near) near++; }
      stats.near = near; sort();
      const fx = sin(player.yaw), fz = -cos(player.yaw), steps = clamp(ceil(dt / STEP - 1e-6), 1, 8), h = dt / steps; hot.length = 0;
      for (const n of list) { const d = n.day; d.age += dt; if (n.near && !ROPE[n.mode] && ((d.dist < 12100 && (n.x - player.x) * fx + (n.z - player.z) * fz > -25) || d.dist < 400)) hot.push(n); }
      for (let i = 1; i <= steps; i++) { clock = i === steps ? t : from + h * i; if (i > 1) sort(); for (let k = 0; k < hot.length; k++) { const n = hot[k]; if (ROPE[n.mode]) continue; act(n, i === 1 ? max(h, n.day.age - dt + h) : h, clock); n.day.age = 0; } touch(clock, dt); } // those close by, in small steps
      lift.tick(dt, t, skier, list); // the lift code works on the clock itself: once a frame, never backwards
      for (const n of list) { const d = n.day; if (d.age === 0) continue; const lim = n.near ? (ROPE[n.mode] && d.dist < 14400 ? 0 : 0.03) : d.dist < 360000 ? 0.066 : 0.15; if (d.age >= lim || n.mode === 'fall' || n.mode === 'getup') { act(n, d.age, t); d.age = 0; } else drift(n, dt); }
      clock = t; for (let k = 0; k < list.length; k++) { const n = list[k]; if (n.day.dist < 40000) listen(n); else n.bark = null; }
      if (warm < routes.runs.length && frame % 5 === 0 && ai.pathOf) ai.pathOf(routes.runs[warm++]); // get the runs ready one by one, not at the moment someone picks one
      think(dt);
    }
    let warm = 0; const ROPE = { queue: 1, board: 1, lift: 1, unload: 1, tram: 1, tunnel: 1 }; const h0 = 0.5;
    const mates = [], hot = [];
    function drift(n, dt) { const x = n.vx * dt, y = n.vy * dt, z = n.vz * dt; n.x += x; n.y += y; n.z += z; for (let i = 0; i < 2; i++) { const f = n.feet[i]; f.x += x; f.y += y; f.z += z; } if (n.seatY !== undefined) n.seatY += y; } // between two updates: straight on
    function touch(t, dt) {
      if (player.on && player.mode !== 'lift') { neighbours(player.x, player.z, 3.5 + (hypot(player.vx, player.vz) + 12) * dt, mates); for (const n of mates) { const m = n.mode; if (crash.player(n, skier, t)) stats.hits++; if (n.mode !== m) turned(n, m); } }
      for (let i = 0; i < hashed.length; i++) { const a = hashed[i]; if (a.mode === 'fall' || a.mode === 'getup' || a.v < 0.8) continue; for (let q = -1; q < 2; q++) for (let p = -1; p < 2; p++) for (let k = head[key(floor(a.x / 4) + p, floor(a.z / 4) + q)]; k >= 0; k = next[k]) { const b = hashed[k]; if (b === a) continue; const dx = b.x - a.x, dz = b.z - a.z, r = 0.6 + 0.2 * (a.p.w + b.p.w); if (dx * dx + dz * dz > r * r || abs(a.y - b.y) > 1.5) continue; const ma = a.mode, mb = b.mode; crash.pair(a, b, t); if (a.mode !== ma) turned(a, ma); if (b.mode !== mb) turned(b, mb); if (a.mode === 'fall') { p = q = 2; break; } } }
    }
    function think(dt) {
      life(dt); if (list.length) for (let i = frame % 60; i < list.length; i += 60) unstick(list[i]);
      let ski = 0, ride = 0, q = 0, down = 0, st = 0; for (const n of list) { const m = n.mode; if (m === 'ski') ski++; else if (m === 'lift' || m === 'board' || m === 'unload') ride++; else if (m === 'queue') q++; else if (m === 'tunnel' || (m === 'tram' && n.lc && n.lc.st === 'ride')) ride++; else if (m === 'tram') q++; else if (m === 'stand') st++; else down++; n.day.was = m; }
      stats.total = list.length; stats.skiing = ski; stats.riding = ride; stats.queueing = q; stats.down = down; stats.standing = st;
      for (let i = frame % 12; i < groups.length; i += 12) { plan(groups[i]); party(groups[i]); if (groups[i] && groups[i].next) fives(groups[i]); }
      if (list.length < want && frame % 20 === 0) { shy = player.on; add(4, player.on ? 110 : 160); shy = false; }
      if (list.length > want && frame % 10 === 0) thin(); else if (frame % 150 === 75) gather(false, 12); if (frame % 80 === 30) company(false); if (high && frame % 200 === 130) company2(false); if (high && frame % 300 === 170) topUp();
    }
    function thin() { const fx = sin(player.yaw), fz = -cos(player.yaw); for (let i = list.length - 1; i >= 0 && list.length > want; i--) { const n = list[i], dx = n.x - player.x, dz = n.z - player.z, r = hypot(dx, dz); if (r > 320 || (r > 45 && dx * fx + dz * fz < -5)) remove(n); } }
    function fill(clear) { for (let a = 0; a < 8 && list.length < want; a++) add(want - list.length, clear); staffBelts(); }
    function clearAll() { while (list.length) remove(list[list.length - 1]); groups.length = 0; if (lift) lift.reset(); }
    function setLevel(v) { if (!counts.hasOwnProperty(v)) v = 'normal'; crowd.level = v; want = counts[v]; if (!started || !ready) return; if (!want) clearAll(); else if (!list.length) fill(player.on ? 30 : 60); }
    function reset() { clearAll(); events.length = 0; rng = rngOf(id.length * 7919 + 17); serial = 0; stats.hits = 0; for (const B of belts) { B.line.length = 0; B.last = -99; } started = false; frame = 0; }
    crowd.now = () => 0; crowd.neighbours = neighbours; crowd.player = player; reset(); return crowd;
  };
})();
