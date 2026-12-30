// When skiers meet: who touches whom, and the wipeout that follows. Slapstick only: everybody gets up again.
//
// const c = NV.npcCrash(world, engine)
//   c.player(npc, skier, t) -> bool     true = a wipeout. Swept over the time since the last t, so nobody is skipped at any speed or frame rate; call it for everyone within about 3 m + one frame of travel
//   c.pair(a, b, t)         -> bool     two NPCs: nearly always a shoulder bump, now and then a mild tumble
//   c.knock(npc, {x, y, z, force, who}, t) -> bool   start a fall; x, y, z = change of velocity in m/s. {} = they simply lose it
//   c.step(npc, dt, t)                  moves someone in mode 'fall' or 'getup'; ends in fall.back === 'ski' ? 'ski' : 'stand', at rest, facing across the hill
// Voices go out as npc.bark {kind: 'oof'|'ow'|'whoa'|'hey'|'sorry', t, force}; a light touch also leaves npc.bump {t, side, force} for a wobble.
//
// npc.fall while down (x, y, z stays the point on the snow under the hips, higher while they fly):
//   t, dur            seconds since the blow, expected total
//   stage, k          'tumble' (over and over) -> 'slide' -> 'lie' -> 'up' (mode 'getup'), and 0..1 within the stage
//   ax, ay, az, spin  level tumble axis and the angle turned about it (right-hand rule, radians: + rolls the way they travel); always comes to rest on whole turns
//   style, turns      'roll' whole turns | 'flop' down with the skis kicked up | 'whirl' the same, spinning round on the snow | 'sit' on the seat, spinning if it was firm. turns: 1, 2; 0.5 for flop and whirl (they rock and come back to spin 0); 0 for sit
//   side, down        the side they lie on (+1 right), 0 upright .. 1 flat on the snow
//   slide             speed over the snow 0..1 (for spray);  shake, dust 0..1  shaking the head while down, dusting off at the end
//   v0, force, who, back
(() => {
  const NV = (window.NV = window.NV || {});
  const { sin, cos, abs, hypot, exp, min, max, atan, atan2, floor, ceil, round, sqrt, PI } = Math, TAU = PI * 2, G = 9.81;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k, wrap = (a) => a - TAU * round(a / TAU), num = (v) => (Number.isFinite(v) ? v : 0);
  const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const C = {
    touch: 1.6, trip: 4.5, foot: 4,           // m/s: below this only a bump; into someone who is down (NPCs); to bowl over someone on foot
    mass: 78, tall: 1.75, bounce: 0.12,       // the player
    calm: 3, whoa: 7, miss: 1.45, again: 5,   // s nobody can be felled twice; m/s and m of a near miss; s between two shouts at a touch
    pairFall: 4.2, pairWait: 25,              // m/s, s between two NPC tumbles anywhere on the hill
    stop: 2.25,                               // s: everybody has come to rest by now
  };
  const FIXED = { queue: 1, board: 1, unload: 1, tram: 1, tunnel: 1 }; // the lift code places them: they may be leaned on, not moved

  NV.npcCrash = function (world, engine, models) {
    const HIGH = !!(world && world.bowls && world.bowls.length), deck = NV.npcFloor ? NV.npcFloor(engine, models) : null, W = engine.W || 2000, D = engine.D || 2000, out = { x: 0, z: 0, nx: 0, nz: 0 }; let refY = -1e9; const hAt = deck ? (x, z) => deck(x, z, refY) : engine.heightAt;
    let lastPair = -99, lastWhoa = -99, now = 0, before = 0, who = null; // who: the player's skier, once met
    const tick = (t) => { if (t !== now) { before = now; now = t; } };
    const rnd = (n, k) => { let a = (Math.imul((n.seed | 0) + 17, 0x9e3779b1) ^ Math.imul((n.falls | 0) * 7 + k + 1, 0x85ebca6b)) >>> 0; a = Math.imul(a ^ (a >>> 15), a | 1); a ^= a + Math.imul(a ^ (a >>> 7), a | 61); return ((a ^ (a >>> 14)) >>> 0) / 4294967296; };
    const P = (n) => n.p || (n.p = { h: 1.7, w: 1, mass: 70 }), massOf = (n) => clamp(num(P(n).mass) || 22 * P(n).h ** 2 * (P(n).w || 1), 12, 130), small = (n) => P(n).h < 1.4;
    const isCalm = (n, t) => t < num(n.calm) && num(n.calm) - t <= C.calm; // (the clock may have started again)
    const slowed = (n) => { n.v = hypot(n.vx, n.vz); if (n.ai && n.ai.v > n.v) n.ai.v = n.v; };
    const shout = (n, kind, force, t) => { n.bark = { kind, t, force }; };

    // trunks, posts and walls: the skier's own list; without it, the trees
    let grid = null;
    function solid(x, z, r) {
      if (engine.pushOut) return deck ? engine.pushOut(x, z, r, out, refY) : engine.pushOut(x, z, r, out);
      const T = engine.trees; if (!grid) { grid = new Map(); for (let i = 0; i < T.length; i += 5) { const k = floor(T[i + 2] / 4) * 4096 + floor(T[i] / 4), l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); } }
      let hit = false; out.x = x; out.z = z; const a = floor(x / 4), b = floor(z / 4);
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) for (const q of grid.get((b + j) * 4096 + a + i) || []) { const dx = out.x - T[q], dz = out.z - T[q + 2], d = hypot(dx, dz) || 1e-6, R = r + 0.18 + T[q + 3] * 0.007; if (d < R) { hit = true; out.nx = dx / d; out.nz = dz / d; out.x = T[q] + out.nx * R; out.z = T[q + 2] + out.nz * R; } }
      return hit;
    }
    const grad = { x: 0, z: 0 }, slope = (x, z) => { grad.x = (hAt(x + 0.8, z) - hAt(x - 0.8, z)) / 1.6; grad.z = (hAt(x, z + 0.8) - hAt(x, z - 0.8)) / 1.6; return grad; };

    // ---------- the fall
    const offSeat = (n) => !!n.sk && num(n.sk.sit) > 0.06; // still sliding off the chair
    function knock(n, q, t) {
      const m = n.mode; if (m === 'tram' || m === 'tunnel' || m === 'lift' || m === 'board' || (m === 'unload' && offSeat(n)) || m === 'fall' || m === 'getup') return false;
      q = q || {}; t = num(t); const ix = num(q.x), iz = num(q.z), iy = clamp(num(q.y), 0, 2.4), dv = hypot(ix, iz), f = clamp(Number.isFinite(q.force) ? q.force : dv / 8, 0, 1), was = hypot(num(n.vx), num(n.vz));
      n.falls = (n.falls | 0) + 1; n.vx = num(n.vx) + ix; n.vz = num(n.vz) + iz; n.vy = clamp(num(n.vy), -12, 1.5) + iy; n.mode = 'fall'; n.air = iy > 0.2;
      const v = hypot(n.vx, n.vz), dx = v > 0.3 ? n.vx / v : sin(num(n.yaw)), dz = v > 0.3 ? n.vz / v : -cos(num(n.yaw)), kid = small(n), side = (sin(n.yaw) * dz + cos(n.yaw) * dx) * (rnd(n, 1) < 0.85 ? 1 : -1) >= 0 ? 1 : -1; // over the shoulder that leads
      // which wipeout: hard ones go over and over, middling ones are drawn from the hat, soft ones mostly sit down
      const hard = kid ? f > 0.6 : f >= 0.5 && v + iy > 3.4, r = rnd(n, 4), firm = f >= 0.25 || v > 3.4, style = hard ? 'roll' : !firm ? (r < 0.35 ? 'flop' : 'sit') : kid ? (r < 0.25 ? 'roll' : r < 0.62 ? 'flop' : r < 0.88 ? 'whirl' : 'sit') : r < 0.45 ? 'roll' : r < 0.66 ? 'flop' : r < 0.88 ? 'whirl' : 'sit';
      const turns = style === 'roll' ? (!kid && v + iy > 9 ? 2 : 1) : style === 'sit' ? 0 : 0.5, whirl = side * (style === 'whirl' ? 4.5 + 2.5 * rnd(n, 5) : style === 'sit' && firm ? 3.4 + 1.6 * rnd(n, 5) : (0.5 + 1.1 * f) * (kid ? 0.7 : 1));
      const roll = turns >= 1 ? 0.5 + 0.32 * turns + 0.03 * v : turns ? 0.85 + 0.25 * rnd(n, 6) : 0.45, up = (n.type === 'senior' ? 1.55 : kid ? 1.25 : 1.4) + 0.15 * rnd(n, 3), lie = 0.45 + 0.3 * f + 0.25 * rnd(n, 2);
      n.fall = { t: 0, dur: roll + lie + up + min(1.6, v / 5), side, spin: 0, ax: dz, ay: 0, az: -dx, slide: 0, stage: 'tumble', k: 0, down: 0, shake: 0, dust: 0, v0: v, force: f, who: q.who === undefined ? null : q.who, back: m, style, turns, rock: turns === 0.5 ? (style === 'flop' ? 0.9 : 0.55) * (kid ? 1.15 : 1) * (firm ? 1 : 0.6) : 0, roll, lie, up, at: 0, yaw0: num(n.yaw), yaw1: num(n.yaw), twist: whirl, was };
      return true;
    }
    // on really steep ground the snow lets go again: they slide on, slowed, until it eases
    function hold(n, g, f) { const s = hypot(g.x, g.z), k = 1 - smooth(0.78, 1.0, s); if (k < 0.5 && f.t < 9) f.held = f.t + 0.5; return n.air ? 1 : f.t > 9 ? 1 : max(k, 0.24 * clamp(hypot(n.vx, n.vz) / 5, 0, 1.6)); }
    const across = (n) => { const g = slope(n.x, n.z); if (hypot(g.x, g.z) < 0.04) return n.yaw; const a = atan2(-g.z, -g.x), b = a + PI; return n.yaw + (abs(wrap(a - n.yaw)) < abs(wrap(b - n.yaw)) ? wrap(a - n.yaw) : wrap(b - n.yaw)); };
    const next = (n, stage) => { const f = n.fall; f.stage = stage; f.at = f.t; f.k = 0; };

    function step(n, dt, t) {
      if (n.mode !== 'fall' && n.mode !== 'getup') return; tick(t);
      if (!n.fall) { const b = n.mode; n.mode = 'ski'; knock(n, null, t); if (b === 'getup') { n.vx = n.vz = 0; Object.assign(n.fall, { style: 'sit', turns: 0, rock: 0, twist: 0 }); } }
      refY = n.y; dt = clamp(num(dt), 0, 1); const c = max(1, ceil(dt * 60 - 1e-6)); for (let i = 0; i < c && n.fall; i++) sub(n, dt / c);
      const f = n.fall; if (f) { apart(n, dt); legs(n, f, dt); } else legs(n, null, dt);
    }
    function sub(n, h) {
      refY = n.y;
      const f = n.fall; f.t += h; let v = hypot(n.vx, n.vz); const moving = f.stage === 'tumble' || f.stage === 'slide';
      if (moving) {
        const g = slope(n.x, n.z), dd = 1 + g.x * g.x + g.z * g.z;
        if (!n.air) { n.vx -= ((G * g.x) / dd) * h; n.vz -= ((G * g.z) / dd) * h; v = hypot(n.vx, n.vz); const mu = (f.style !== 'roll' ? 2.4 : f.stage === 'tumble' ? 3.6 : 4.6) + 24 * smooth(1.2, C.stop, f.t) * (HIGH ? hold(n, g, f) : 1), k = max(0, 1 - (mu * h + 0.02 * v * v * h) / max(v, 1e-3)); n.vx *= k; n.vz *= k; } // snow piles up under them
        const x = n.x + n.vx * h, z = n.z + n.vz * h; n.x = clamp(x, 8, W - 9); n.z = clamp(z, 8, D - 9); if (n.x !== x) n.vx = 0; if (n.z !== z) n.vz = 0;
        if (solid(n.x, n.z, 0.42)) { n.x = out.x; n.z = out.z; const vn = n.vx * out.nx + n.vz * out.nz; if (vn < 0) { n.vx = (n.vx - vn * out.nx) * 0.7; n.vz = (n.vz - vn * out.nz) * 0.7; } }
        const y = hAt(n.x, n.z), vs = g.x * n.vx + g.z * n.vz; if (n.air) n.vy -= G * h; else n.vy = vs;
        n.y += n.vy * h; if (!n.air && y - n.y < -0.25) n.air = true; if (n.y <= y || !n.air) { n.y = y; if (n.air) { const c = HIGH && n.vy < -7 ? 0.7 : 0.92; n.vx *= c; n.vz *= c; if (HIGH && n.vy < -7) f.dust0 = f.t; } n.vy = vs; n.air = false; }
        v = hypot(n.vx, n.vz); n.yaw += f.twist * exp(-1.6 * f.t) * h; f.yaw0 = f.yaw1 = n.yaw;
      } else { n.vx = n.vz = n.vy = v = 0; n.air = false; n.y = hAt(n.x, n.z); }
      n.v = v; f.slide = n.air || !moving ? 0 : clamp(v / 6, 0, 1);
      const q = clamp(f.t / (f.roll + 0.35), 0, 1); if (f.rock) { f.spin = f.rock * sin(TAU * q) ** 2 * (1 - 0.5 * q); f.ax = cos(n.yaw); f.az = sin(n.yaw); } else f.spin = f.turns * TAU * (1 - (1 - q) * (1 - q)); // rocking: head back and skis up, twice
      f.down = max(f.down, smooth(0, f.turns ? 0.3 : 0.45, f.t));
      if (f.stage === 'tumble') { f.k = clamp(f.t / f.roll, 0, 1); if (f.k >= 1 && !n.air) next(n, 'slide'); }
      else if (f.stage === 'slide') { f.k = clamp((f.t - f.at) / max(0.2, C.stop - f.at), 0, 1); if (HIGH && (n.air || (f.t < 9 && hold(n, slope(n.x, n.z), f) < 0.5))) { /* still going: nobody lies down in the air or on a cliff */ } else if ((v < 0.35 && q >= 1) || f.t > (HIGH ? max(C.stop, f.held || 0) : C.stop) + 0.1) { next(n, 'lie'); f.dur = f.t + f.lie + f.up; } }
      else if (f.stage === 'lie') { f.k = clamp((f.t - f.at) / f.lie, 0, 1); f.shake = sin(PI * smooth(0.25, 1, f.k)); if (f.k >= 1) { next(n, 'up'); n.mode = 'getup'; f.shake = 0; f.yaw0 = n.yaw; f.yaw1 = across(n); } }
      else { f.k = clamp((f.t - f.at) / f.up, 0, 1); f.down = 1 - smooth(0.05, 0.68, f.k); n.yaw = mix(f.yaw0, f.yaw1, smooth(0, 0.6, f.k)); f.dust = smooth(0.62, 0.72, f.k) * (1 - smooth(0.9, 1, f.k));
        if (f.k >= 1) { n.yaw = wrap(n.yaw); n.mode = f.back === 'ski' ? 'ski' : 'stand'; n.fall = null; n.v = 0; n.calm = now + C.calm; if (n.ai) { n.ai.mode = ''; n.ai.v = 0; } } }
    }
    function apart(n, dt) { // nobody comes to rest in somebody else's lap: they roll off each other
      if (!who || !who.active || who.mode === 'lift') return; const a = who.at || who.eye, dx = n.x - a.x, dz = n.z - a.z, d = hypot(dx, dz), R = 0.5 + 0.28 * P(n).h; if (d >= R || abs(n.y - (who.at ? a.y : a.y - 1.4)) > 1.5) return;
      const m = min(R - d, 1.8 * dt), ux = d > 1e-4 ? dx / d : cos(n.yaw), uz = d > 1e-4 ? dz / d : sin(n.yaw);
      for (const [px, pz] of [[ux, uz], [ux * 0.5 - uz * 0.87, uz * 0.5 + ux * 0.87], [ux * 0.5 + uz * 0.87, uz * 0.5 - ux * 0.87]]) if (!solid(n.x + px * m, n.z + pz * m, 0.42)) { n.x += px * m; n.z += pz * m; const y = hAt(n.x, n.z); if (!n.air || n.y < y) n.y = y; break; } // straight away, or past the tree
    }
    function legs(n, f, dt) { // skis lie on the snow beside them, a little askew; the pose code lifts them while they roll
      const k = n.sk, e = 1 - exp(-7 * dt); if (k) { for (const q of ['edge', 'carve', 'brake', 'wedge', 'tuck', 'crouch', 'lean', 'look', 'wave', 'talk', 'sit', 'bar']) if (k[q]) k[q] -= k[q] * e; k.pole = k.skate = 0; k.skid = f ? f.slide : 0; }
      if (!n.feet) return; const down = f ? f.down : 0, s = P(n).h / 1.75; for (let i = 0; i < 2; i++) { const q = n.feet[i]; if (!q) continue; const sd = i * 2 - 1, yaw = n.yaw + sd * 0.3 * down, w = (0.13 + 0.12 * down) * s, fw = 0.35 * down * s, fx = sin(yaw), fz = -cos(yaw);
        q.x = n.x + cos(n.yaw) * sd * w + sin(n.yaw) * fw; q.z = n.z + sin(n.yaw) * sd * w - cos(n.yaw) * fw; const g = slope(q.x, q.z); q.y = hAt(q.x, q.z) + 0.01 + (n.y - hAt(n.x, n.z)); q.yaw = yaw; q.pitch = atan(g.x * fx + g.z * fz) + 0.12 * down * (i ? 1 : 0.3); q.roll = atan(g.x * fz - g.z * fx) + (f ? f.side : 0) * 0.4 * down; }
    }

    // ---------- touching. Seen from above a skier is a short thick line along the skis: elbows and shoulders are wide, ski tips count only a little
    const seg = { d: 0 };
    function gap(rx, rz, ax, az, la, bx, bz, lb) { // distance between two centred lines, a (direction ax,az, half length la) displaced from b by rx,rz
      const p = (x, z, ux, uz, l) => { const k = clamp(x * ux + z * uz, -l, l); return hypot(x - ux * k, z - uz * k); };
      const den = ax * bz - az * bx; if (abs(den) > 1e-6) { const s = (rz * bx - rx * bz) / den, q = (rz * ax - rx * az) / den; if (abs(s) <= la && abs(q) <= lb) return 0; }
      return min(p(rx + ax * la, rz + az * la, bx, bz, lb), p(rx - ax * la, rz - az * la, bx, bz, lb), p(bx * lb - rx, bz * lb - rz, ax, az, la), p(-bx * lb - rx, -bz * lb - rz, ax, az, la));
    }
    // sweep: a moves relative to b from (x0,z0) to (x1,z1). -> first k 0..1 of contact or -1; seg.d = closest approach of the bodies
    function sweep(x0, z0, x1, z1, ay, la, by, lb, R) {
      const dx = x1 - x0, dz = z1 - z0, l2 = dx * dx + dz * dz, m = l2 > 1e-9 ? clamp(-(x0 * dx + z0 * dz) / l2, 0, 1) : 1; seg.d = hypot(x0 + dx * m, z0 + dz * m); if (seg.d > R + la + lb) return -1;
      const ax = sin(ay), az = -cos(ay), bx = sin(by), bz = -cos(by), c = max(1, ceil(sqrt(l2) / 0.12)); for (let i = 0; i <= c; i++) { const k = i / c; if (gap(x0 + dx * k, z0 + dz * k, ax, az, la, bx, bz, lb) < R) return k; }
      return -1;
    }
    const J = { ax: 0, az: 0, bx: 0, bz: 0, up: 0, power: 0 };
    // a hits b: (nx,nz) points from b to a. Fills J with the change of velocity of both and how high b hops. The sum of their energies never grows
    function blow(nx, nz, avx, avz, ma, bvx, bvz, mb, capA, capB) {
      const rx = avx - bvx, rz = avz - bvz, un = -(rx * nx + rz * nz), tx = rx + un * nx, tz = rz + un * nz, ut = hypot(tx, tz), mu = 1 / (1 / ma + 1 / mb), N = max(0, un) * (1 + C.bounce) * mu + 0.12 * ut * mu, F = min(0.35 * N, 0.5 * ut * mu), fx = ut > 1e-6 ? tx / ut : 0, fz = ut > 1e-6 ? tz / ut : 0;
      let ix = N * nx - F * fx, iz = N * nz - F * fz; J.ax = ix / ma; J.az = iz / ma; J.bx = -ix / mb; J.bz = -iz / mb;
      const soft = (k, l, cap) => { const d = hypot(J[k], J[l]), s = d > 1e-6 ? (cap * (1 - exp(-d / cap))) / d : 0; J[k] *= s; J[l] *= s; return d * s; }; soft('ax', 'az', capA); const db = soft('bx', 'bz', capB); J.up = min(2.2, db * 0.24);
      const E0 = (ma * (avx * avx + avz * avz) + mb * (bvx * bvx + bvz * bvz)) * 0.98; for (let i = 0; i < 40; i++) { if (ma * ((avx + J.ax) ** 2 + (avz + J.az) ** 2) + mb * ((bvx + J.bx) ** 2 + (bvz + J.bz) ** 2 + J.up * J.up) <= E0) break; for (const k in J) if (k !== 'power') J[k] *= 0.8; }
      return J;
    }
    const capOf = (n) => (P(n).h < 1.15 ? 2.6 : small(n) ? 3.2 : P(n).h < 1.52 ? 5 : n.type === 'senior' ? 5 : 8); // m/s: children are tipped over, never thrown
    const wobble = (n, side, force, t) => { n.bump = { t, side, force }; if (n.sk && !FIXED[n.mode]) n.sk.lean = clamp(num(n.sk.lean) + side * 0.12, -0.6, 0.6); };

    function player(n, skier, t) {
      t = num(t); tick(t); who = skier; if (t < lastWhoa) lastWhoa = -99; if (!skier || !skier.active || skier.mode === 'lift' || n.mode === 'lift' || skier.mode === 'tram' || skier.mode === 'tunnel' || (n.lc && n.lc.st === 'ride')) return false;
      const A = skier.at, e = A || skier.eye, dt = A ? A.dt : 1 / 60; let h = now - before; if (!(h > 0 && h <= dt * 1.01)) h = dt; if (!(h > 0)) return false;
      const pvx = num(A ? A.vx : skier.pose.speed * sin(skier.pose.heading)), pvz = num(A ? A.vz : -skier.pose.speed * cos(skier.pose.heading)), nvx = num(n.vx), nvz = num(n.vz);
      // both at the start and at the end of this slice of time
      const from = (k) => (A ? A.px + (A.x - A.px) * k : e.x - pvx * dt * (1 - k)), fromZ = (k) => (A ? A.pz + (A.z - A.pz) * k : e.z - pvz * dt * (1 - k)), k1 = A && A.t !== undefined ? clamp((t - A.t) / dt + 1, 0, 1) : 1, k0 = max(0, k1 - h / dt);
      const x1 = from(k1) - n.x, z1 = fromZ(k1) - n.z, x0 = from(k0) - (n.x - nvx * h), z0 = fromZ(k0) - (n.z - nvz * h); if (min(x0 * x0 + z0 * z0, x1 * x1 + z1 * z1) > 36 && hypot(x1 - x0, z1 - z0) < 4) return false;
      const hgt = P(n).h, w = P(n).w || 1, s = hgt / C.tall, rel = hypot(pvx - nvx, pvz - nvz), down = n.mode === 'fall' || n.mode === 'getup', walk = skier.mode === 'walk', yawP = skier.pose ? skier.pose.heading : 0;
      const body = 0.26 * w * mix(0.8, 1, s), R = body + (skier.radius || 0.3) * 0.87, lp = walk ? 0.02 : 0.4, ln = down ? 0.38 * hgt : n.mode === 'stand' ? 0.12 : 0.3 * hgt, k = sweep(x0, z0, x1, z1, yawP, lp, n.yaw, ln, R);
      const py = A ? A.py + (A.y - A.py) * clamp(k0 + max(0, k) * (k1 - k0), 0, 1) : e.y - 1.45, high = py - num(n.y), top = down ? 0.42 : hgt * 0.92; // you can fly over people
      if (k < 0 || high > top || high < -1.6) {
        if (!down && seg.d < C.miss && rel > C.whoa && high < hgt + 0.6 && high > -1.6 && skier.mode === 'ski' && x1 * (pvx - nvx) + z1 * (pvz - nvz) > 0 && t - lastWhoa > 6 && !(t - num(n.whoa) < 20 && n.whoa)) { lastWhoa = t; n.whoa = t; shout(n, 'whoa', clamp(rel / 16, 0.3, 1), t); }
        return false; }
      const cx = x0 + (x1 - x0) * k, cz = z0 + (z1 - z0) * k, cd = hypot(cx, cz), rx = pvx - nvx, rz = pvz - nvz; let nx = cd > 1e-3 ? cx / cd : rel > 1e-3 ? -rx / rel : 1, nz = cd > 1e-3 ? cz / cd : rel > 1e-3 ? -rz / rel : 0;
      const un = -(rx * nx + rz * nz), power = max(0, un) + 0.25 * sqrt(max(0, rel * rel - un * un)), safe = skier.safe > 0 || skier.mode === 'fall', calm = isCalm(n, t);
      if (down) { // over somebody's legs
        if (safe || walk || (n.fall && n.fall.who === 'player') || rel < C.touch || un <= 0) return false;
        const f = clamp(rel / 13, 0.15, 0.9); if (!skier.knock || !skier.knock({ x: -rx * 0.3 + nz * 0.6, y: 0.4, z: -rz * 0.3 - nx * 0.6, force: f, who: n })) return false; shout(n, 'ow', f * 0.7, t); return true; }
      if (skier.mode === 'fall') { // the one lying there is you: they stumble if they come in fast, otherwise they are turned aside
        if (n.mode === 'ski' && !calm && power > C.trip) { blow(nx, nz, pvx, pvz, C.mass * 3, nvx, nvz, massOf(n), 1, min(3, capOf(n))); if (knock(n, { x: J.bx, y: J.up, z: J.bz, force: clamp(power / 16, 0.1, 0.6), who: 'player' }, t)) { shout(n, 'oof', clamp(power / 14, 0.2, 0.8), t); return true; } }
        shove(n, skier, nx, nz, R, x1, z1, 0, t); return false; }
      const mine = -(pvx * nx + pvz * nz), own = nvx * nx + nvz * nz, hard = power >= C.touch && un > 0 && (!walk || own > C.foot);
      if (!hard || safe) { shove(n, skier, nx, nz, R, x1, z1, un, t, mine >= own ? 'hey' : 'sorry'); return false; }
      const f = clamp(power / 13, 0.15, 1), held = calm || n.mode === 'board' || n.mode === 'tram' || n.mode === 'tunnel' || (n.mode === 'unload' && offSeat(n)); blow(nx, nz, pvx, pvz, C.mass, nvx, nvz, held ? 400 : massOf(n), 9, capOf(n));
      const sx = -nz, sz = nx, sg = (pvx * sx + pvz * sz) - (nvx * sx + nvz * sz) >= 0 ? 1 : -1, part = min(0.9, power * 0.12); // they come off on different sides
      if (!skier.knock || !skier.knock({ x: J.ax + sx * sg * part, y: J.up * 0.5, z: J.az + sz * sg * part, force: f, who: n })) { shove(n, skier, nx, nz, R, x1, z1, un, t, 'hey'); return false; }
      if (held) { shout(n, 'hey', f, t); wobble(n, sg, f, t); return true; }
      knock(n, { x: J.bx - sx * sg * part * (small(n) ? 0.5 : 0.8), y: J.up, z: J.bz - sz * sg * part * (small(n) ? 0.5 : 0.8), force: small(n) ? min(f, 0.6) : f, who: 'player' }, t); shout(n, 'oof', f, t); return true;
    }
    function shove(n, skier, nx, nz, R, dx, dz, un, t, word) { refY = n.y; // shoulder to shoulder: parted, slowed, still standing
      const d = hypot(dx, dz); if (d >= R) { if (un > 0.5 && word && d < R + 0.4) speak(n, word, un, t, nx, nz); return; } if (d > 1e-3) { nx = dx / d; nz = dz / d; }
      const o = min(R - d, 0.25), fixed = FIXED[n.mode] === 1, mp = C.mass, mn = massOf(n), a = fixed ? 0.5 : skier.mode === 'fall' ? 0 : mn / (mn + mp), b = fixed ? 0 : 1 - a; // a queue gives way a little
      if (skier.nudge && a) { const c = max(0, un) * (fixed ? 0.8 : a); skier.nudge(nx * o * a, nz * o * a, nx * c, nz * c); }
      if (b && !solid(n.x - nx * o * b, n.z - nz * o * b, 0.3)) { n.x -= nx * o * b; n.z -= nz * o * b; if (!n.air) n.y = hAt(n.x, n.z); const c = max(0, un) * b; if (n.mode === 'ski') { n.vx = num(n.vx) - nx * c; n.vz = num(n.vz) - nz * c; slowed(n); } }
      if (un > 0.35 && word) speak(n, word, un, t, nx, nz);
    }
    function speak(n, word, un, t, nx, nz) { if (n.bump && t - n.bump.t < C.again && t >= n.bump.t) return; wobble(n, nx * cos(n.yaw) + nz * sin(n.yaw) > 0 ? -1 : 1, clamp(un / 3, 0.2, 1), t); shout(n, word, 0.4, t); }

    function pair(a, b, t) {
      t = num(t); tick(t); if (t < lastPair) lastPair = -99; if (a === b || a.mode === 'lift' || b.mode === 'lift') return false; const down = (n) => n.mode === 'fall' || n.mode === 'getup'; if (down(a) && down(b)) return false; if (down(a)) { const c = a; a = b; b = c; }
      const dx = a.x - b.x, dz = a.z - b.z, d = hypot(dx, dz), R = 0.25 * ((P(a).w || 1) * mix(0.8, 1, P(a).h / C.tall) + (P(b).w || 1) * mix(0.8, 1, P(b).h / C.tall)) + (down(b) ? 0.3 : 0.06); if (d > R || abs(num(a.y) - num(b.y)) > 1.4) return false;
      const nx = d > 1e-3 ? dx / d : cos(a.yaw), nz = d > 1e-3 ? dz / d : sin(a.yaw), avx = num(a.vx), avz = num(a.vz), bvx = num(b.vx), bvz = num(b.vz), un = -((avx - bvx) * nx + (avz - bvz) * nz), ma = massOf(a), mb = massOf(b);
      const free = a.mode === 'ski' && (b.mode === 'ski' || b.mode === 'stand' || down(b)) && t - lastPair > C.pairWait && !isCalm(a, t) && !isCalm(b, t);
      if (free && un > C.pairFall) { lastPair = t; const f = clamp(un / 20, 0.12, 0.5); blow(nx, nz, avx, avz, ma, bvx, bvz, mb, min(3, capOf(a)), min(2.5, capOf(b)));
        const ax = J.ax, az = J.az, bx = J.bx, bz = J.bz, up = J.up * 0.6; knock(a, { x: ax, y: 0, z: az, force: f, who: b }, t); shout(a, 'oof', f, t); if (!down(b)) { knock(b, { x: bx, y: up, z: bz, force: f, who: a }, t); shout(b, 'oof', f * 0.8, t); } return true; }
      // otherwise they slide off each other
      const o = min(R - d, 0.2), fa = FIXED[a.mode] || down(a) ? 0 : 1, fb = FIXED[b.mode] || down(b) ? 0 : 1; if (!fa && !fb) return false; const ka = fa ? (fb ? mb / (ma + mb) : 1) : 0, kb = fb ? 1 - ka : 0, c = max(0, un) * 0.9;
      for (const [n, k, g] of [[a, ka, 1], [b, kb, -1]]) if (k && !solid(n.x + nx * o * k * g, n.z + nz * o * k * g, 0.3)) { refY = n.y; n.x += nx * o * k * g; n.z += nz * o * k * g; if (!n.air) n.y = hAt(n.x, n.z); if (n.mode === 'ski') { n.vx = num(n.vx) + nx * c * k * g; n.vz = num(n.vz) + nz * c * k * g; slowed(n); } }
      if (un > 1) speak(a, 'sorry', un, t, nx, nz); return false;
    }
    return { step, knock, pair, player, tuning: C };
  };
})();
