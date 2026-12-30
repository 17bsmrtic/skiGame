// How the crowd holds itself: turns one NPC's state into bone matrices for the skin in npc_body.js.
//
// NV.npcPose(npc, t, dt, out Float32Array(BONES*12))   row-major 3x4 matrices, rest space -> world. dt = time since this NPC was last posed (may skip frames)
// NV.npcPalette(npc, out Float32Array(SLOTS*4))
//
// The way from state to skeleton:
//   aim()    writes the pose somebody of this age, style and mood wants into a list of channels (how deep the legs, how far the trunk leans, where the hands are ...)
//   springs  every channel follows its aim on its own spring, which gives inertia and makes every change of mode a blend
//   solve    skis come from npc.feet; the pelvis goes where the weight is over the boots (or on the seat, or in the snow), legs and arms by two-bone IK
// All state lives in npc._pose. Lengths in the aims are those of a 1.75 m adult and are scaled per person. Reads only the npc (and NV.engine.heightAt for pole tips).
// Extras it understands when somebody sets them: sk.nod 0..1, sk.five 0..1 (high five), sk.cheer 0..1, npc.bump {t, side, force}, npc.seatY, p.board, feet[0] behind feet[1] = goofy.
(() => {
  const NV = (window.NV = window.NV || {});
  const { sin, cos, abs, min, max, hypot, sqrt, exp, atan2, floor, PI } = Math, TAU = PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k, sat = (v) => (v > 0 ? (v < 1 ? v : 1) : 0), wrap = (a) => a - TAU * Math.round(a / TAU);
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); }, bump = (v) => (v > 0 && v < 1 ? sin(PI * v) : 0);
  const hash = (a, b) => { let h = Math.imul((a | 0) ^ 0x5bd1e995, 0x9e3779b1) ^ Math.imul((b | 0) + 11, 0x85ebca6b); h = Math.imul(h ^ (h >>> 15), h | 1); h ^= h + Math.imul(h ^ (h >>> 7), h | 61); return ((h ^ (h >>> 14)) >>> 0) / 4294967296; };

  // ================================================================= channels
  // hands: out, up, forward from the own shoulder to the wrist, in a frame that turns with the chest but stays nearly level; pole: direction from grip to tip in the same frame
  const NAMES = ['ext', 'tp', 'cr', 'cy', 'py', 'pp', 'pr', 'want', 'side', 'lean', 'hy', 'hp', 'hr', 'shrug',
    'Lx', 'Ly', 'Lz', 'La', 'Lb', 'Lc', 'Le', 'Rx', 'Ry', 'Rz', 'Ra', 'Rb', 'Rc', 'Re', 'knee', 'fwd', 'up', 'sep', 'fp', 'tum', 'sit', 'back', 'low', 'press', 'Ls', 'Rs', 'tk'];
  const N = NAMES.length, C = {}; NAMES.forEach((n, i) => (C[n] = i));
  const { ext, tp, cr, cy, py, pp, pr, want, side, lean, hy, hp, hr, shrug, Lx, Ra, Rx, knee, fwd, up, sep, fp, tum, sit, back, low, press, Ls, tk } = C;
  const W = new Float64Array(N).fill(8), Q = new Float64Array(N).fill(0.9); // spring speed (1/s) and damping
  const set = (l, w, q) => { for (const n of l.split(' ')) { W[C[n]] = w; Q[C[n]] = q; } };
  set('ext tp', 10, 0.8); set('cr cy', 8, 0.75); set('py pp pr', 10, 0.9); set('lean', 16, 1); set('side', 9, 0.9); set('hy', 9, 0.95); set('hp hr', 9, 0.85); set('Lx Ly Lz Rx Ry Rz', 12, 0.68); set('La Lb Lc Ra Rb Rc', 12, 0.6); set('Le Re', 9, 0.9); set('sit low', 22, 1); set('tum', 14, 1); set('fwd up sep fp', 9, 0.9); set('press', 11, 0.55); set('Ls Rs', 10, 1); set('tk', 10, 1); // Ls, Rs: how far the pole hangs free from its strap
  const A = new Float64Array(N); // the aim being written

  // ================================================================= little vector kit (flat arrays, nothing allocated per call)
  const V = (n = 3) => new Float64Array(n);
  // frame = [R, U, F]. yaw + turns right, roll + drops the right side, bend + folds forward
  function turn(B, y, r, b, O) {
    const a = cos(y), s = sin(y), c = cos(r), d = sin(r), e = cos(b), f = sin(b);
    for (let i = 0; i < 3; i++) { const R = B[i], Up = B[i + 3], F = B[i + 6], f1 = F * a + R * s, r1 = R * a - F * s, u2 = Up * c + r1 * d; O[i] = r1 * c - Up * d; O[i + 3] = u2 * e + f1 * f; O[i + 6] = f1 * e - u2 * f; }
    return O;
  }
  function level(y, pitch, roll, O) { // yaw, pitch up +, roll right side down +
    const a = cos(y), s = sin(y), e = cos(pitch), f = sin(pitch), c = cos(roll), d = sin(roll), ux = -s * f, uz = a * f;
    O[0] = a * c - ux * d; O[1] = -e * d; O[2] = s * c - uz * d; O[3] = ux * c + a * d; O[4] = e * c; O[5] = uz * c + s * d; O[6] = s * e; O[7] = f; O[8] = -a * e; return O;
  }
  const at = (F, p, x, y, z, O) => { O[0] = p[0] + F[0] * x + F[3] * y + F[6] * z; O[1] = p[1] + F[1] * x + F[4] * y + F[7] * z; O[2] = p[2] + F[2] * x + F[5] * y + F[8] * z; return O; };
  function spin(v, o, x, y, z, c, s) { // rotate v[o..] about a unit axis
    const a = v[o], b = v[o + 1], d = v[o + 2], k = (x * a + y * b + z * d) * (1 - c); v[o] = a * c + (y * d - z * b) * s + x * k; v[o + 1] = b * c + (z * a - x * d) * s + y * k; v[o + 2] = d * c + (x * b - y * a) * s + z * k;
  }
  // matrix of a bone: frame axes X right, Y up, Z back at joint p, scales, rest position
  function put(o, k, Xx, Xy, Xz, Yx, Yy, Yz, Zx, Zy, Zz, p, S, r) {
    const a = S[k * 3], b = S[k * 3 + 1], c = S[k * 3 + 2], x = r[k * 3], y = r[k * 3 + 1], z = r[k * 3 + 2]; k *= 12;
    o[k] = Xx * a; o[k + 1] = Yx * b; o[k + 2] = Zx * c; o[k + 3] = p[0] - o[k] * x - o[k + 1] * y - o[k + 2] * z;
    o[k + 4] = Xy * a; o[k + 5] = Yy * b; o[k + 6] = Zy * c; o[k + 7] = p[1] - o[k + 4] * x - o[k + 5] * y - o[k + 6] * z;
    o[k + 8] = Xz * a; o[k + 9] = Yz * b; o[k + 10] = Zz * c; o[k + 11] = p[2] - o[k + 8] * x - o[k + 9] * y - o[k + 10] * z;
  }
  const putF = (o, k, F, p, S, r) => put(o, k, F[0], F[1], F[2], F[3], F[4], F[5], -F[6], -F[7], -F[8], p, S, r);
  const hide = (o, k, p) => { k *= 12; for (let i = 0; i < 12; i++) o[k + i] = 0; o[k + 3] = p[0]; o[k + 7] = p[1]; o[k + 11] = p[2]; };

  // ================================================================= who holds themselves how
  // e legs (share of full length), b bend of the trunk, w weight over the boots (+ toes, - heels, m), k how much the chest looks down the hill, a angulation (share of the lean the chest does not take), o u f hands
  const STYLE = {
    wedge: { e: 0.87, b: 0.38, w: 0.0, k: 0.08, a: 0.35, o: 0.21, u: -0.27, f: 0.34 },
    'wedge-christie': { e: 0.89, b: 0.40, w: 0.03, k: 0.2, a: 0.42, o: 0.19, u: -0.27, f: 0.35 },
    cautious: { e: 0.93, b: 0.17, w: -0.115, k: 0.05, a: 0.12, o: 0.27, u: -0.24, f: 0.31 },
    parallel: { e: 0.87, b: 0.50, w: 0.06, k: 0.5, a: 0.55, o: 0.15, u: -0.27, f: 0.38 },
    carver: { e: 0.82, b: 0.62, w: 0.06, k: 0.35, a: 0.62, o: 0.18, u: -0.26, f: 0.38 },
    bomber: { e: 0.80, b: 0.72, w: 0.05, k: 0.2, a: 0.3, o: 0.12, u: -0.26, f: 0.38 },
    senior: { e: 0.93, b: 0.27, w: 0.045, k: 0.45, a: 0.5, o: 0.11, u: -0.30, f: 0.33 },
    kid: { e: 0.85, b: 0.52, w: -0.03, k: 0.0, a: 0.12, o: 0.22, u: -0.22, f: 0.30 },
    board: { e: 0.85, b: 0.36, w: 0.02, k: 0, a: 0.5, o: 0.26, u: -0.30, f: 0.20 },
  };

  let BO, REST, NB, D, B; // the body, once it is there
  function bind() { BO = NV.npcBody; const b = BO.BONES; NB = b.length; B = BO.bone; REST = V(NB * 3); b.forEach((q, i) => REST.set(q.rest, i * 3)); D = BO.len; }

  function person(npc) {
    const p = npc.p, S = Float64Array.from(BO.shape(p)), y = (n) => S[B[n] * 3 + 1], x = (n) => S[B[n] * 3], r = (n, k) => REST[B[n] * 3 + k], l = p.look || {}, seed = npc.seed | 0, kid = p.h < 1.4, h = (k) => hash(seed, k);
    const st = npc.type === 'senior' && p.style !== 'carver' ? STYLE.senior : p.board ? STYLE.board : kid && p.style === 'wedge' ? STYLE.kid : STYLE[p.style] || STYLE.parallel;
    const q = {
      who: p, S, st, seed, kid, board: !!p.board, poles: p.poles !== false && !p.board, k: p.h / 1.75, ph: h(1) * TAU, own: [h(2) - 0.5, h(3) - 0.5, h(4) - 0.5, h(5) - 0.5, h(6) - 0.5],
      th: D.thigh * y('thighL'), sh: D.shin * y('shinL'), an: r('footL', 1) * y('footL'), az: r('footL', 2) * S[B.footL * 3 + 2], ua: D.upper * y('armL'), fa: D.fore * y('foreL'), fi: D.fist * y('handL'), po: D.pole * S[B.poleL * 3 + 2],
      hx: abs(r('thighL', 0)) * x('pelvis'), wy: (r('chest', 1) - r('pelvis', 1)) * y('pelvis'), ny: (r('head', 1) - r('chest', 1)) * y('chest'), sy: (r('armL', 1) - r('chest', 1)) * y('chest'), sx: abs(r('armL', 0)) * x('chest'), bum: 0.115 * S[B.pelvis * 3 + 2],
      x: new Float64Array(N), v: new Float64Array(N), fresh: true, mode: '', off: V(12), was: V(12), num: V(6), plant: 1, push: false, goofy: !!(npc.ai && npc.ai.goofy), free: h(6) - 0.5 > 0.35 ? 0 : 1, // free: the hand that waves and talks; the other one keeps the poles on the chair
      kn: V(6), kd: V(6), hold: 0, // num: last x, y, z, vertical speed, pole phase, shuffle phase; numbers live in arrays so that the shape of this object never changes
      isB: !!p.board, free0: 1, hide: [], small: smooth(-1.55, -1.25, -p.h), fists: 0.5, // small: 1 = tucks like a child, higher and looser
    };
    q.free0 = q.free; q.sk = min(1, S[B.foreL * 3 + 1] * 1.02); // hand distances follow the length of the arms
    q.fists = (mix(0.066, 0.095, q.small) * q.k - q.sx) / q.sk; // wrists this far from the middle in a tuck: the gloves just touch
    const no = q.hide; if (!q.poles) no.push(B.poleL, B.poleR); if (p.board) no.push(B.skiL, B.skiR); else no.push(B.board); if (l.helmetOn === false) no.push(B.helmet); else no.push(B.hat); if (!l.backpack) no.push(B.pack);
    if (p.fat) { S[B.skiL * 3] *= p.fat; S[B.skiR * 3] *= p.fat; }
    if (!(p.sex === 'f' && npc.type !== 'senior' ? h(8) < 0.72 : h(8) < 0.03)) no.push(B.hair);
    return q;
  }

  // ================================================================= what the body wants
  const hand = (s, x, y, z, k) => { const i = s ? Rx : Lx; A[i] = mix(A[i], x, k); A[i + 1] = mix(A[i + 1], y, k); A[i + 2] = mix(A[i + 2], z, k); };
  const pole = (s, x, y, z, k) => { const i = s ? Ra : Lx + 3; A[i] = mix(A[i], x, k); A[i + 1] = mix(A[i + 1], y, k); A[i + 2] = mix(A[i + 2], z, k); };
  const elbow = (s, v, k) => { const i = (s ? Rx : Lx) + 6; A[i] = mix(A[i], v, k); };

  function aim(npc, q, t, dt, slope) {
    const k = npc.sk, st = q.st, o = q.own, m = npc.mode, v = npc.v || 0, f = npc.fall, kid = q.kid, T = t + q.ph * 3, sitting = sat(k.sit), down = f ? sat(f.down) : 0;
    const go = smooth(0.4, 2.4, v) * (1 - sitting), rest = 1 - go, edge = clamp(k.edge || 0, -1, 1), ae = abs(edge), wedge = sat(k.wedge), brake = sat(k.brake), tuck = sat(k.tuck), cr0 = sat(k.crouch), air = npc.air && m !== 'fall' ? 1 : 0, ln = clamp(k.lean || 0, -0.95, 0.95);
    A.fill(0); A[tum] = 0; A[sit] = sitting; A[low] = down;

    // ---- skiing and standing, blended by speed
    const fast = smooth(4, 13, v);
    A[ext] = mix(0.965, st.e - 0.02 * fast - 0.05 * ae + 0.05 * wedge * (kid ? 0.3 : 0) + o[0] * 0.03, go) - 0.17 * (cr0 - 0.12 * go) * (st === STYLE.kid ? 0.6 : 1) - 0.05 * brake;
    A[tp] = mix(0.09 + o[1] * 0.05, st.b + 0.06 * fast + o[1] * 0.14, go) + 0.32 * cr0 + 0.1 * brake; A[pp] = 0;
    A[want] = mix(0.035, st.w + o[2] * 0.02 - 0.03 * brake, go) * (kid && !q.board ? 0.7 : 1);
    A[lean] = clamp(ln * (st === STYLE.carver ? 1.12 : 1), -0.92, 0.92) * mix(1, 0.92, wedge);
    A[cr] = ln * (1 - st.a); A[pr] = ln * mix(1, 0.55, st.a) * 0.75;
    const face = clamp(slope, -1.35, 1.35) * go * (1 - 0.55 * sat(k.carve)); A[cy] = clamp(face * st.k * (1 + 0.45 * brake), -0.75, 0.75); A[py] = A[cy] * 0.35;
    A[hy] = clamp((k.look || 0) + edge * 0.22 * go, -1.45, 1.45); A[hp] = mix(0.03, 0.10, go) + (st === STYLE.cautious ? 0.22 * go : 0) + (k.nod ? 0.32 * k.nod : 0); A[hr] = ln * 0.18;
    A[knee] = kid ? 0.62 * wedge : 0.25 * wedge; A[press] = 0;
    for (let s = 0; s < 2; s++) { const w = o[3] * 0.05, z = o[(s + 2) % 5] * 0.05; // quiet hands in front, poles trailing
      hand(s, mix(0.10, st.o + w, go), mix(-0.31, st.u + z, go), mix(0.27, st.f + z, go), 1); pole(s, mix(0.06, 0.20, go), mix(-1, -0.58, go), mix(0.10, -0.80 - 0.15 * fast, go), 1); elbow(s, mix(0.28, 0.75, go), 1); }

    if (q.board) { // sideways: arms along the board, low at the back; toe side leans in, heel side sits down
      const g = q.goofy ? 1 : 0, toe = (q.goofy ? -1 : 1) * ln, w = go; A[cr] = 0; A[pr] = 0; A[tp] += (0.10 * max(0, toe) + 0.45 * max(0, -toe)) * w; A[ext] -= 0.05 * ae * w; A[cy] = (q.goofy ? 1 : -1) * 0.42 * (1 - sitting); A[py] = A[cy] * 0.45; A[hy] = clamp((k.look || 0), -1, 1);
      hand(g, 0.34, -0.17 + 0.06 * sin(T * 1.7) * w, 0.16, w); hand(1 - g, 0.27, -0.26 + 0.05 * sin(T * 1.3 + 1) * w, 0.05, w); elbow(0, 0.6, w); elbow(1, 0.6, w);
      if (rest > 0.5) { hand(0, 0.03, -0.43, 0.14, rest); hand(1, 0.03, -0.43, 0.14, rest); }
    } else if (!q.poles) { // small children without poles: arms like wings, hands on the knees, or steering an aeroplane
      const c = floor(T / 8.5 + o[1]), a = hash(q.seed, c + 40), w = sin(T * 2.3), u = sin(T * 3.1 + 1), g = go;
      if (a < 0.45) { hand(0, 0.36, -0.10 + 0.09 * w + 0.12 * ln, 0.13, g); hand(1, 0.36, -0.10 - 0.09 * w - 0.12 * ln, 0.13, g); elbow(0, 0.5, g); elbow(1, 0.5, g); }
      else if (a < 0.72) { A[tp] += 0.14 * g; hand(0, 0.02, -0.40, 0.25, g); hand(1, 0.02, -0.40, 0.25, g); q.hold = 1; elbow(0, 0.9, g); elbow(1, 0.9, g); }
      else { hand(0, 0.16, -0.16 + 0.05 * u, 0.40, g); hand(1, 0.16, -0.16 - 0.05 * u, 0.40, g); }
      hand(0, 0.10, -0.44, 0.06 + 0.04 * u, rest); hand(1, 0.10, -0.44, 0.06 - 0.04 * u, rest);
    }
    if (go > 0) { // life in the legs: little corrections, much more of them in beginners
      const nerve = (st === STYLE.kid ? 1 : st === STYLE.cautious ? 0.7 : st === STYLE.wedge ? 0.6 : 0.22) * go, w1 = sin(T * 4.1) * sin(T * 1.37 + 2), w2 = sin(T * 3.3 + 1) * sin(T * 0.93);
      A[side] += 0.028 * nerve * w1; A[cr] += 0.075 * nerve * w2; A[tp] += 0.06 * nerve * w1; A[ext] += 0.012 * nerve * w2; A[Lx + 1] += 0.05 * nerve * w2; A[Rx + 1] -= 0.05 * nerve * w1; if (st === STYLE.kid) { A[hy] += 0.32 * sin(T * 0.8) * sin(T * 0.31) * go; A[hr] += 0.07 * w2; }
      if (v > 5) { const c = sin(T * 17 + ae) * 0.006 * fast; A[ext] += c; }
    }
    if (ae > 0.2 && !q.board && go > 0) { // the outside hand rides a little higher and forward; in a deep carve the inside hand comes near the snow
      const w = smooth(0.25, 0.9, ae) * go * (1 - wedge), i = edge > 0 ? 1 : 0, deep = st === STYLE.carver ? smooth(0.42, 0.8, abs(ln)) : 0, u = i ? Rx : Lx, d = i ? Lx : Rx;
      A[u + 1] -= 0.04 * w + 0.17 * deep; A[u] += 0.14 * deep; A[u + 2] -= 0.10 * deep; A[d + 1] += 0.05 * w + 0.10 * deep; A[d] += 0.05 * w + 0.13 * deep; A[d + 2] += 0.03 * w;
    }
    if (brake > 0.02) { for (let s = 0; s < 2; s++) { hand(s, 0.27, -0.17, 0.36, brake * 0.8 * go); pole(s, 0.45, -0.72, -0.5, brake * 0.7 * go); } }
    if (tuck > 0.02 && !q.board) { // a real tuck: hips low, back flat, fists together ahead of the chin, elbows in front of the knees, poles under the arms, along the ribs (on the way there they dip, to pass between arm, ribs and thigh). Bombers only reach 0.7, so most of it is there by then. Children: higher and looser
      const w = tuck * (2 - tuck), c = q.small; A[ext] = mix(A[ext], mix(0.645, 0.73, c) + o[0] * 0.03, w); A[tp] = mix(A[tp], mix(1.33, 1.12, c) + o[1] * 0.06, w); A[want] = mix(A[want], mix(0.05, 0.03, c), w); A[hp] = mix(A[hp], mix(0.10, 0.06, c), w); A[cy] *= 1 - w; A[py] *= 1 - w; A[knee] = mix(A[knee], 0.12, w); A[tk] = w;
      for (let s = 0; s < 2; s++) { hand(s, q.fists, mix(0.05, 0.0, c) + o[4] * 0.02, mix(0.385, 0.36, c), w); pole(s, mix(0.31, 0.35, c), mix(-0.62, -0.73, c) - 1.1 * w * (1 - w), -0.90, w); elbow(s, 0.87, w); }
    } else if (tuck > 0.02) { A[ext] -= 0.12 * tuck; A[tp] += 0.25 * tuck; }

    // ---- skating and pushing along
    const sk = k.skate || 0; if (sk > 0 && sitting < 0.5) {
      const a = sin(sk * TAU), e = min(1, 0.35 + v * 0.5) * (kid ? 0.7 : 1); A[side] += -0.075 * a * e; A[cr] += -0.10 * a * e; A[cy] += -0.18 * a * e; A[ext] = mix(A[ext], 0.90 - 0.05 * cos(sk * TAU * 2), 0.8); A[tp] = max(A[tp], 0.36) + 0.06 * cos(sk * TAU * 2);
      if (q.poles) { const c = cos(sk * TAU * 2 + 0.4); for (let s = 0; s < 2; s++) { hand(s, 0.15, -0.30 + 0.06 * c, 0.20 + 0.20 * c, 0.9); pole(s, 0.14, -0.80, -0.55 + 0.35 * c, 0.9); } } else if (!q.board) for (let s = 0; s < 2; s++) { const c = (s ? 1 : -1) * a; hand(s, 0.17, -0.28 + 0.05 * abs(c), 0.12 + 0.24 * c, 0.85); elbow(s, 0.3, 0.8); }
    }
    const pc = k.pole || 0; if (pc > 0 && q.poles && sitting < 0.5) {
      if (q.num[4] === 0 || pc < q.num[4] - 0.3) { q.plant = ae > 0.08 ? (edge > 0 ? 0 : 1) : 1 - q.plant; q.push = v < 2; }
      if (q.push) { const r = smooth(0, 0.16, pc) * (1 - smooth(0.80, 1, pc)), d = smooth(0.16, 0.62, pc), e = r * (kid ? 0.8 : 1) * (m === 'queue' || m === 'board' ? 0.6 : 1); A[tp] += 0.30 * bump(clamp(pc * 1.3, 0, 1)) * e; A[ext] -= 0.05 * bump(clamp(pc * 1.3, 0, 1)) * e; for (let s = 0; s < 2; s++) { hand(s, mix(0.10, 0.15, d), mix(-0.16, -0.48, d), mix(0.44, -0.10, d), e); pole(s, 0.06, -0.95, mix(-0.12, -0.95, d), e); } }
      else { const s = q.plant, r = bump(clamp(pc / 0.82, 0, 1)), d = smooth(0.32, 0.72, pc); hand(s, 0.17, -0.25, mix(0.47, 0.34, d), r); pole(s, 0.10, -0.97, mix(0.42, -0.45, d), min(1, r * 1.3)); A[cy] += (s ? -0.06 : 0.06) * r; }
    }
    q.num[4] = pc;
    if (air) { const w = kid ? 1 : 0.8, a = sin(T * 7) * (st === STYLE.parallel || st === STYLE.carver ? 0.03 : 0.12); A[ext] = 0.80; A[tp] = mix(A[tp], 0.55, 0.6); hand(0, 0.36, -0.10 + a, 0.24, w); hand(1, 0.36, -0.10 - a, 0.24, w); pole(0, 0.4, -0.6, -0.6, w); pole(1, 0.4, -0.6, -0.6, w); A[hp] = 0.2; }

    // ---- standing about: shifting weight, looking after the goggles, leaning on the poles, talking with the hands
    const calm = rest * (1 - sitting) * (1 - down) * (m === 'getup' || sk > 0 || v > 0.35 ? 0 : 1), talk = sat(k.talk);
    if (calm > 0.01) {
      const c = floor(T / 6.5), u = T / 6.5 - c, a = hash(q.seed, c), e = smooth(0.08, 0.2, u) * smooth(0.95, 0.8, u) * calm, sd = sin(T * 0.42) + 0.5 * sin(T * 0.23 + 2), g = clamp(sd * 1.6, -1, 1); A[side] += 0.042 * g * calm * (q.board ? 0.4 : 1); A[pr] += 0.07 * g * calm; A[cr] -= 0.05 * g * calm; A[ext] -= 0.012 * (1 - abs(g)); A[cy] += 0.10 * sin(T * 0.31) * calm;
      if (a < 0.13 && !kid) { hand(1, -0.13, 0.15, 0.26, e); pole(1, 0.7, -0.3, 0.45, e); elbow(1, 0.75, e); A[hp] += 0.16 * e; } // goggles
      else if (a < 0.30 && q.poles && !kid) { A[tp] += 0.30 * e; A[want] += 0.05 * e; hand(0, -0.04, -0.27, 0.40, e); hand(1, -0.04, -0.27, 0.40, e); pole(0, 0.02, -1, 0.02, e); pole(1, 0.02, -1, 0.02, e); A[hp] -= 0.03 * e; } // leaning on the poles
      else if (a < 0.40) { const w = sin(T * 13) * 0.02; hand(0, -0.14, -0.24 + w, 0.26, e); hand(1, -0.14, -0.24 - w, 0.26, e); pole(0, 0.7, -0.6, -0.3, e); pole(1, 0.7, -0.6, -0.3, e); A[shrug] += 0.02 * e; } // rubbing cold hands
      else if (a < 0.50 && !kid) { hand(1, 0.11, -0.44, -0.08, e); elbow(1, 0.95, e); pole(1, 0.3, -0.6, -0.8, e); } // hand on the hip
      else if (kid && a < 0.72) { const w = sin(T * 5); A[ext] -= 0.05 * e * (0.5 + 0.5 * w); A[cy] += 0.25 * w * e; hand(0, 0.24, -0.33 + 0.05 * w, 0.05 - 0.13 * w, e); hand(1, 0.24, -0.33 - 0.05 * w, 0.05 + 0.13 * w, e); } // cannot stand still
      else if (a > 0.86) { A[tp] -= 0.13 * e; A[hp] -= 0.22 * e; A[hy] += 0.4 * e * (o[2] > 0 ? 1 : -1); } // look at that sky
    }
    if (talk > 0.02) { const w = talk * (1 - down) * (0.55 + 0.45 * rest), g = sin(T * 3.7) * 0.6 + sin(T * 5.9 + 1) * 0.4, one = smooth(-0.2, 0.3, sin(T * 0.7)); A[hp] += 0.07 * g * w; A[hr] += 0.07 * sin(T * 2.1) * w; A[tp] += 0.03 * g * w;
      hand(1, 0.10, -0.17 + 0.09 * g, 0.31 + 0.05 * sin(T * 4.3), w * (sitting ? 0.8 * one : 0.9)); pole(1, 0.5, -0.75, 0.15 * g - 0.2, w * 0.9); if (one > 0.02 && !sitting) { hand(0, 0.12, -0.20 - 0.08 * g, 0.29, w * one * 0.8); pole(0, 0.5, -0.75, -0.2, w * one * 0.8); } }

    // ---- on the chair
    if (sitting > 0.01) {
      const w = sitting, bar = sat(k.bar), u = smooth(0.03, 0.35, bar) * (1 - smooth(0.55, 1, bar)); A[tp] = mix(A[tp], mix(-0.05, 0.07, bar) + 0.04 * sin(T * 0.4) + o[1] * 0.08, w); A[pp] = -0.12 * w; A[ext] = mix(A[ext], 0.9, w); A[lean] *= 1 - w; A[cr] = mix(A[cr], 0.03 * sin(T * 0.33) + (k.look || 0) * 0.05, w); A[cy] = mix(A[cy], (k.look || 0) * 0.30, w); A[py] *= 1 - w; A[knee] *= 1 - w; A[hp] = mix(A[hp], 0.08, w);
      for (let s = 0; s < 2; s++) { const lap = hash(q.seed, 70 + s) - 0.5; const keep = q.poles && s !== q.free; hand(s, keep ? -0.17 : -0.07 + lap * 0.05, keep ? -0.40 : -0.36, 0.22, w); pole(s, 0, -0.27, 0.96, w); elbow(s, 0.45, w); }
      if (bar > 0.02) q.hold = 2;
      if (u > 0.01) for (let s = 0; s < 2; s++) if (!q.poles || s === q.free) hand(s, 0.02, 0.08, 0.40, u * w);
      if (talk > 0.02) hand(q.free, 0.05, -0.14 + 0.07 * sin(T * 3.9), 0.32, talk * w * 0.8 * smooth(-0.2, 0.3, sin(T * 0.7)));
    }

    // ---- greetings
    const wv = sat(k.wave), ch = max(sat(k.cheer), npc.bark && (npc.bark.kind === 'cheer' || npc.bark.kind === 'wheee') && t - npc.bark.t < 1.6 && t >= npc.bark.t ? 1 : 0) * (1 - down), five = sat(k.five);
    if (wv > 0.01) { const w = wv * (1 - down), g = sin(T * 9.5), h = kid ? 0.44 : 0.36, s = q.free; hand(s, 0.17 + 0.13 * g, h, 0.12, w); pole(s, 0.6, -0.6, -0.3, w); A[Ls + s] = max(A[Ls + s], w); elbow(s, 0.85, w); A[cr] -= (s ? 1 : -1) * 0.06 * w; if (kid) A[ext] += 0.02 * g * w * rest; q.hold = 0; }
    if (ch > 0.01) { const g = abs(sin(T * 6.5)); for (let s = 0; s < 2; s++) { if (!kid && s === (o[4] > 0 ? 0 : 1) && o[0] < 0.2) continue; if (sitting > 0.3 && q.poles && s !== q.free) continue; hand(s, 0.13, 0.12 + 0.30 * g, 0.16, ch); pole(s, 0.6, -0.6, -0.3, ch); A[Ls + s] = max(A[Ls + s], ch); elbow(s, 0.6, ch); } A[hp] -= 0.10; if (!sitting) A[ext] -= 0.04 * (1 - g) * ch; q.hold = 0; }
    if (five > 0.01) { hand(1, 0.02, 0.24, 0.40, five); pole(1, 0.6, -0.6, -0.3, five); A[Ls + 1] = max(A[Ls + 1], five); }

    // ---- a shoulder bump, nearly over
    const bm = npc.bump; if (bm && bm.t !== undefined) { const u = t - bm.t; if (u >= 0 && u < 1.1) { const e = exp(-3 * u) * smooth(0, 0.08, u) * (0.5 + (bm.force || 0.5)), w = sin(u * 12) * (bm.side || 1); A[cr] += 0.42 * w * e; A[side] += 0.05 * w * e; hand(0, 0.40, 0.0 + 0.15 * w, 0.18, e); hand(1, 0.40, 0.0 - 0.15 * w, 0.18, e); A[tp] += 0.12 * e; } }

    // ---- falling over, lying there, getting up
    if (f) {
      const s = f.side || 1, i = s > 0 ? 1 : 0, kind = f.style === 'sit' || (f.turns === 0 && f.force < 0.75) ? 2 : f.style === 'flop' ? 1 : (kid ? hash(q.seed, 90 + (npc.falls | 0)) < 0.6 : hash(q.seed, 90 + (npc.falls | 0)) < 0.35) ? 1 : 0; // 0 on the side, 1 starfish on the back, 2 sat down
      const lie = f.stage === 'lie' ? smooth(0.12, 0.6, f.k) : f.stage === 'up' ? 1 : 0, w = smooth(0, 0.35, down), ups = f.stage === 'up' ? 1 : 0, S1 = (1 - lie) * w, S2 = lie * smooth(0.45, 0.95, down) * w;
      A[tum] = f.stage === 'tumble' ? (f.turns >= 1 ? 1 : f.turns ? 0.55 : 0.35) * smooth(0, 0.2, f.t) : 0; const fl = A[tum], a = T * 9;
      if (S1 > 0) {
        const X = kind === 1 ? [-1.22, -1.0, 0.16, 0.30] : kind === 0 ? [-0.62, -0.5, 1.0, 0.85] : [-0.55, -0.35, 0.30, 0.25]; A[tp] = mix(A[tp], X[0], S1); A[pp] = mix(A[pp], X[1], S1); A[cr] = mix(A[cr], X[2] * s, S1); A[pr] = mix(A[pr], X[3] * s, S1); A[cy] *= 1 - S1; A[py] *= 1 - S1; A[hy] = mix(A[hy], 0.25 * s, S1); A[hp] = mix(A[hp], X[0] + 0.45, S1); A[hr] = mix(A[hr], X[2] * s * 0.6, S1);
        A[back] = mix(A[back], kind === 1 ? 0.10 : 0.06, S1); A[side] = mix(A[side], kind === 0 ? 0.16 * s : 0.04 * s, S1); A[fwd] = (kind === 1 ? 0.30 : 0.20) * S1; A[up] = (kind === 1 ? 0.24 : 0.05) * S1; A[fp] = (kind === 1 ? 0.55 : 0.12) * S1; A[sep] = (kind === 1 ? 0.10 : 0.03) * S1;
        if (kind === 1) { hand(0, 0.40, 0.13, 0.0, S1); hand(1, 0.38, 0.17, 0.02, S1); } else if (kind === 0) { hand(i, 0.20, 0.36, 0.10, S1); hand(1 - i, 0.30, -0.08, 0.26, S1); } else { hand(0, 0.24, -0.34, -0.18, S1); hand(1, 0.24, -0.34, -0.18, S1); }
        pole(0, 0.8, 0.25, -0.45, S1); pole(1, 0.8, 0.1, -0.6, S1); const j = sat(f.slide * 2) * S1; if (j > 0) { A[Lx + 1] += 0.09 * j * sin(T * 11); A[Rx + 1] += 0.09 * j * sin(T * 12.3 + 2); A[Lx + 2] += 0.06 * j * sin(T * 8); A[hp] += 0.05 * j * sin(T * 14); A[up] += 0.03 * j * sin(T * 13); }
      }
      if (fl > 0.01) { // arms and legs all over the place
        for (let j = 0; j < 2; j++) { hand(j, 0.30 + 0.12 * sin(a + j * 2), 0.10 + 0.27 * sin(a * 0.9 + j * 2.6), 0.14 + 0.24 * cos(a * 0.8 + j), fl * 0.85); pole(j, 0.7, 0.8 * sin(a * 0.7 + j * 3), -0.7 * cos(a * 0.6 + j), fl); }
        A[tp] += 0.55 * fl * sin(a * 0.45); A[hp] += 0.3 * fl * sin(a * 0.6); A[fwd] += 0.12 * fl; A[up] += 0.22 * fl; A[sep] += 0.14 * fl; A[fp] += 0.4 * fl * sin(a * 0.5);
      }
      if (S2 > 0) { // sits up, shakes the snow out of the helmet
        A[tp] = mix(A[tp], 0.34, S2); A[pp] = mix(A[pp], -0.30, S2); A[cr] = mix(A[cr], 0.10 * s, S2); A[pr] = mix(A[pr], 0.12 * s, S2); A[hr] = mix(A[hr], 0.08 * s, S2); A[hp] = mix(A[hp], 0.24, S2); A[fwd] = mix(A[fwd], 0.22, S2); A[up] = mix(A[up], 0.015, S2); A[back] = mix(A[back], 0.05, S2);
        hand(i, 0.26, -0.36, -0.10, S2); hand(1 - i, 0.02, -0.33, 0.28, S2); pole(0, 0.8, 0.02, -0.5, S2); pole(1, 0.8, 0.02, -0.5, S2);
      }
      const shk = sat(f.shake); if (shk > 0) { A[hy] += 0.62 * shk * sin(t * 15); A[hr] += 0.14 * shk * sin(t * 15 + 0.8); if (kid) A[cr] += 0.05 * shk * sin(t * 15 + 0.4); }
      if (ups) { const e = bump(clamp((f.k - 0.06) / 0.62, 0, 1)); A[tp] = mix(A[tp], 0.95, e * 0.8); A[ext] -= 0.16 * e; A[want] += 0.02 * e; A[hp] = mix(A[hp], 0.25, e); // over the skis, then a push on the poles or on the knees
        if (q.poles) { hand(0, 0.12, -0.24, 0.30, e); hand(1, 0.12, -0.24, 0.30, e); pole(0, 0.12, -1, -0.10, e); pole(1, 0.12, -1, -0.10, e); } else { hand(0, 0.03, -0.44, 0.22, e); hand(1, 0.03, -0.44, 0.22, e); }
        const du = sat(f.dust); if (du > 0) { const g = sin(t * 13), g2 = sin(t * 13 + 2.4); A[tp] += 0.30 * du; A[cy] += 0.20 * sin(t * 4) * du; A[hp] += 0.35 * du; hand(0, -0.02, -0.46 + 0.09 * g, 0.16, du); hand(1, -0.02, -0.46 + 0.09 * g2, 0.16, du); pole(0, 0.7, -0.45, -0.6, du); pole(1, 0.7, -0.45, -0.6, du); } }
    }
    if (k.carry > 0.5) { const w = 1 - down; q.hold = 0; hand(1, 0.05, -0.17, 0.30, w); elbow(1, 0.35, w); // the right hand holds the skis against the shoulder
      if (k.hold > 0.01) { const g = 0.012 * sin(T * 2.7); hand(0, 0.12, (hash(q.seed, 71) < 0.5 ? 0.16 : -0.06) + g, 0.36, k.hold * w * (1 - max(wv, 0.7 * talk))); elbow(0, 0.5, k.hold); A[side] += 0.02 * sin(T * 0.9) * k.hold; } }
    if (A[tk] > 0) A[tk] *= (1 - down) * (1 - sitting) * (1 - air) * (1 - brake) * (1 - max(wv, ch, five)) * (sk > 0 ? 0.1 : 1) * (pc > 0 && q.poles ? 1 - bump(clamp(pc / 0.82, 0, 1)) : 1);
    // breathing, deeper after some work
    const br = sin(T * (kid ? 2.6 : 1.9)); A[tp] += 0.010 * br; A[shrug] += 0.005 * br + (rest > 0.5 ? 0.004 : 0);
  }

  // ================================================================= the skeleton
  const fA = V(9), fB = V(9), fT = V(9), fP = V(9), fC = V(9), fH = V(9), fM = V(9), fF = [V(9), V(9)], foot = [V(6), V(6)], sole = [V(), V()], ank = [V(), V()], hip = V(), pel = V(), chest = V(), head = V(), sh = V(), el = V(), wr = V(), gr = V(), gp = [V(9), V(9)], tmp = V(), bp = V(), want3 = V(), now = V(12);
  const len3 = (x, y, z) => sqrt(x * x + y * y + z * z);

  function legs(q, out, wSit, wLow) {
    const X = q.x, S = q.S, leg = q.th + q.sh;
    // ---- legs
    for (let i = 0; i < 2; i++) {
      const sd = i * 2 - 1, F = fF[i], n = ank[i]; at(fP, pel, sd * q.hx, 0, 0, hip);
      let x = n[0] - hip[0], y = n[1] - hip[1], z = n[2] - hip[2], l = len3(x, y, z) || 1e-4; const L = clamp(l, abs(q.th - q.sh) + 0.10 * leg, leg * 0.997); // too far: the ski comes along
      if (L !== l) { const c = L / l - 1; n[0] += x * c; n[1] += y * c; n[2] += z * c; if (L < l || wLow > 0.3) { sole[i][0] += x * c; sole[i][1] += y * c; sole[i][2] += z * c; if (q.board) { bp[0] += x * c * 0.5; bp[1] += y * c * 0.5; bp[2] += z * c * 0.5; } } x *= L / l; y *= L / l; z *= L / l; l = L; }
      x /= l; y /= l; z /= l;
      const kn = X[knee], w = min(1, wLow * 1.6), sf = 1 - w, ks = sd * (kn - (q.board ? 0.25 : 0.10) * (1 - kn)) * sf, ed = X[lean] * 0.55 * (q.board ? 0 : 1) * sf, fw = 0.35 + 0.25 * w, u = 0.95 * w, si = sd * 0.25 * w; // down in the snow the knees follow the hips, not the boots
      const K = q.kd, o = i * 3, kp = 0.8 * w, h0 = (fP[0] * K[o] + fP[3] * K[o + 1] + fP[6] * K[o + 2]) * kp, h1 = (fP[1] * K[o] + fP[4] * K[o + 1] + fP[7] * K[o + 2]) * kp, h2 = (fP[2] * K[o] + fP[5] * K[o + 1] + fP[8] * K[o + 2]) * kp; // and do not flip over
      const hx = h0 + F[6] * sf - fP[0] * (ks - si) + fT[0] * ed + fP[6] * fw + fP[3] * u, hyy = h1 + F[7] * sf + 0.05 + 0.5 * wSit - fP[1] * (ks - si) + fP[7] * w * 0.6 + fP[4] * u, hz = h2 + F[8] * sf - fP[2] * (ks - si) + fT[2] * ed + fP[8] * fw + fP[5] * u;
      let dd = hx * x + hyy * y + hz * z, ex = hx - x * dd, ey = hyy - y * dd, ez = hz - z * dd, m = len3(ex, ey, ez); if (m < 1e-3) { ex = F[6]; ey = F[7]; ez = F[8]; dd = ex * x + ey * y + ez * z; ex -= x * dd; ey -= y * dd; ez -= z * dd; m = len3(ex, ey, ez) || 1; } ex /= m; ey /= m; ez /= m;
      K[o] = ex * fP[0] + ey * fP[1] + ez * fP[2]; K[o + 1] = ex * fP[3] + ey * fP[4] + ez * fP[5]; K[o + 2] = ex * fP[6] + ey * fP[7] + ez * fP[8];
      const g = (q.th * q.th - q.sh * q.sh + l * l) / (2 * l), h = sqrt(max(0, q.th * q.th - g * g)), kx = hip[0] + x * g + ex * h, ky = hip[1] + y * g + ey * h, kz = hip[2] + z * g + ez * h; tmp[0] = kx; tmp[1] = ky; tmp[2] = kz; q.kn[i * 3] = kx; q.kn[i * 3 + 1] = ky; q.kn[i * 3 + 2] = kz;
      const sx = y * ez - z * ey, sy = z * ex - x * ez, sz = x * ey - y * ex; // the hinge of hip and knee
      let ux = (hip[0] - kx) / q.th, uy = (hip[1] - ky) / q.th, uz = (hip[2] - kz) / q.th; put(out, i ? B.thighR : B.thighL, sx, sy, sz, ux, uy, uz, sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux, hip, S, REST);
      ux = (kx - n[0]) / q.sh; uy = (ky - n[1]) / q.sh; uz = (kz - n[2]) / q.sh; put(out, i ? B.shinR : B.shinL, sx, sy, sz, ux, uy, uz, sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux, tmp, S, REST);
      putF(out, i ? B.footR : B.footL, F, n, S, REST); putF(out, i ? B.skiR : B.skiL, F, sole[i], S, REST);
    }
  }
  let floorY = 0; const onFloor = () => floorY; // in a tunnel or a cabin the snow is somewhere else
  function arms(npc, q, t, out, wSit, wLow, bend) {
    const X = q.x, S = q.S, k = q.k, hAt = npc.floor === npc.floor ? (floorY = npc.floor, onFloor) : NV.engine && NV.engine.heightAt, follow = max(wLow, 0.32), tuk = sat(X[tk]);
    // ---- arms. The hands live in a frame that turns with the chest but stays more level than it
    turn(fB, X[cy], X[cr] * mix(0.55, 1, wLow), bend * follow, fM);
    for (let i = 0; i < 2; i++) {
      const sd = i * 2 - 1, c = i ? Rx : Lx; at(fC, chest, sd * q.sx, q.sy + X[shrug] * k, 0, sh); let from = sh; if (tuk > 0) { at(fC, chest, 0, q.sy + X[shrug] * k, 0, tmp); for (let j = 0; j < 3; j++) tmp[j] = mix(sh[j], tmp[j] + fM[j] * sd * q.sx, tuk); from = tmp; } // in a tuck both fists are measured from the middle, so they stay together when the chest leans
      at(fM, from, sd * X[c] * q.sk, X[c + 1] * q.sk, X[c + 2] * q.sk, wr);
      if (q.hold === 1) { const g = 0.86 * (1 - tuk) * (1 - wLow) * smooth(0.3, 0.1, abs(X[c] - 0.02)); for (let j = 0; j < 3; j++) wr[j] = mix(wr[j], q.kn[i * 3 + j] + fB[3 + j] * 0.075 * k - fT[j] * sd * 0.01, g); }
      else if (q.hold === 2) { // the bar: closed at the lap, open above the head
        const b1 = sat(npc.sk.bar), an = 1.95 * (1 - b1), y = -0.33 * cos(an) + 0.69 * sin(an), z = 0.69 * cos(an) + 0.33 * sin(an), g = wSit * smooth(0.55, 0.95, b1) * (q.poles && i !== q.free ? 0 : 1) * (1 - sat(npc.sk.talk) * (i === q.free ? 1 : 0) * smooth(-0.2, 0.3, sin((t + q.ph * 3) * 0.7))) * (1 - (npc.sk.wave || 0)) * (q.k < 0.78 ? smooth(0.62, 0.78, q.k) : 1); if (g > 0) { const s = sin(npc.yaw), cc = -cos(npc.yaw), u = -0.27 + z - 0.055, l = sd * 0.15; wr[0] = mix(wr[0], npc.x + s * u - cc * l, g); wr[1] = mix(wr[1], npc.seatY + 0.71 + y + 0.05, g); wr[2] = mix(wr[2], npc.z + cc * u + s * l, g); } }
      if (wLow > 0.01 && hAt) { const g = hAt(wr[0], wr[2]) + 0.05 * k; if (wr[1] < g) wr[1] = mix(wr[1], g, wLow); }
      let x = wr[0] - sh[0], y = wr[1] - sh[1], z = wr[2] - sh[2], l = len3(x, y, z) || 1e-4; const am = q.ua + q.fa, L = clamp(l, am * 0.38, am * 0.988); x /= l; y /= l; z /= l; l = L; wr[0] = sh[0] + x * l; wr[1] = sh[1] + y * l; wr[2] = sh[2] + z * l;
      const eo = X[c + 6], hx = fM[0] * sd * eo - fM[3] - fM[6] * 0.42, hyy = fM[1] * sd * eo - fM[4] - fM[7] * 0.42, hz = fM[2] * sd * eo - fM[5] - fM[8] * 0.42; let dd = hx * x + hyy * y + hz * z, ex = hx - x * dd, ey = hyy - y * dd, ez = hz - z * dd, m = len3(ex, ey, ez); if (m < 0.02) { ex = -fM[6]; ey = -fM[7]; ez = -fM[8]; dd = ex * x + ey * y + ez * z; ex -= x * dd; ey -= y * dd; ez -= z * dd; m = len3(ex, ey, ez) || 1; } ex /= m; ey /= m; ez /= m;
      const g = (q.ua * q.ua - q.fa * q.fa + l * l) / (2 * l), h = sqrt(max(0, q.ua * q.ua - g * g)); el[0] = sh[0] + x * g + ex * h; el[1] = sh[1] + y * g + ey * h; el[2] = sh[2] + z * g + ez * h;
      const sx = -(y * ez - z * ey), sy = -(z * ex - x * ez), sz = -(x * ey - y * ex); // hinge: up x elbow, up = -(x, y, z)
      let ux = (sh[0] - el[0]) / q.ua, uy = (sh[1] - el[1]) / q.ua, uz = (sh[2] - el[2]) / q.ua; put(out, i ? B.armR : B.armL, sx, sy, sz, ux, uy, uz, sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux, sh, S, REST);
      ux = (el[0] - wr[0]) / q.fa; uy = (el[1] - wr[1]) / q.fa; uz = (el[2] - wr[2]) / q.fa;
      // hand: the pole wants a direction, the wrist gives way by at most 45 degrees
      let px = fM[0] * sd * X[c + 3] + fM[3] * X[c + 4] + fM[6] * X[c + 5], pyy = fM[1] * sd * X[c + 3] + fM[4] * X[c + 4] + fM[7] * X[c + 5], pz = fM[2] * sd * X[c + 3] + fM[5] * X[c + 4] + fM[8] * X[c + 5], pl = len3(px, pyy, pz) || 1; px /= pl; pyy /= pl; pz /= pl;
      if (q.poles && hAt && wSit < 0.5) { const gx = wr[0] - ux * q.fi, gy = wr[1] - uy * q.fi, gz = wr[2] - uz * q.fi, s = hAt(gx + px * q.po, gz + pz * q.po) + 0.015 - gy; if (pyy * q.po < s) { const n = clamp(s / q.po, -1, 0.9), o = hypot(px, pz), w = sqrt(1 - n * n); if (o > 0.02) { px *= w / o; pz *= w / o; } else { px = fM[0] * sd * w; pz = fM[2] * sd * w; } pyy = n; } }
      // In a tuck the shaft runs back almost along the forearm and says nothing about how the fist is turned. So the fist follows the forearm, thumb up, and the shaft lies slantwise in it.
      const dn = 1.4 * tuk, ax = px - fM[3] * dn, ay = pyy - fM[4] * dn, az = pz - fM[5] * dn;
      let s = ax * ux + ay * uy + az * uz, zx = ax - ux * s, zy = ay - uy * s, zz = az - uz * s, zl = len3(zx, zy, zz); if (zl < 0.08) { const w = zl / 0.08; zx += (sy * uz - sz * uy) * (1 - w) * 0.08; zy += (sz * ux - sx * uz) * (1 - w) * 0.08; zz += (sx * uy - sy * ux) * (1 - w) * 0.08; zl = len3(zx, zy, zz) || 1; } zx /= zl; zy /= zl; zz /= zl;
      s = clamp(s, -0.7, 0.7) * (1 - tuk); const co = sqrt(1 - s * s), Zx = zx * co + ux * s, Zy = zy * co + uy * s, Zz = zz * co + uz * s, Yx = ux * co - zx * s, Yy = uy * co - zy * s, Yz = uz * co - zz * s, Hx = Yy * Zz - Yz * Zy, Hy = Yz * Zx - Yx * Zz, Hz = Yx * Zy - Yy * Zx;
      // the forearm turns half way with the hand
      let fx = sx + Hx, fy = sy + Hy, fz = sz + Hz; s = fx * ux + fy * uy + fz * uz; fx -= ux * s; fy -= uy * s; fz -= uz * s; s = len3(fx, fy, fz); if (s < 0.2) { fx = sx; fy = sy; fz = sz; s = 1; } fx /= s; fy /= s; fz /= s;
      put(out, i ? B.foreR : B.foreL, fx, fy, fz, ux, uy, uz, fy * uz - fz * uy, fz * ux - fx * uz, fx * uy - fy * ux, el, S, REST);
      put(out, i ? B.handR : B.handL, Hx, Hy, Hz, Yx, Yy, Yz, Zx, Zy, Zz, wr, S, REST);
      gr[0] = wr[0] - Yx * q.fi; gr[1] = wr[1] - Yy * q.fi; gr[2] = wr[2] - Yz * q.fi; { const g = gp[i]; g[0] = gr[0]; g[1] = gr[1]; g[2] = gr[2]; g[3] = Yx; g[4] = Yy; g[5] = Yz; g[6] = Zx; g[7] = Zy; g[8] = Zz; if (tuk > 0) { const e = smooth(0, 0.16, tuk), a = mix(Zx, px, e), b = mix(Zy, pyy, e), c = mix(Zz, pz, e), l = len3(a, b, c) || 1; g[6] = a / l; g[7] = b / l; g[8] = c / l; } }
    }
    if (!q.poles) return;
    const ride = smooth(0.1, 0.8, wSit), fx = sin(npc.yaw), fz = -cos(npc.yaw), keep = gp[1 - q.free];
    for (let i = 0; i < 2; i++) { // a raised hand lets its pole dangle outwards from the strap; on the chair both lie side by side in one hand, between the knees and pointing ahead
      const g = gp[i], sd = i * 2 - 1, st = sat(X[Ls + i]) * (1 - ride), a = 0.34 + 0.05 * sin(t * 9.5 - 1.2), m = 1 - max(st, ride);
      let zx = g[6] * m + (fM[0] * sd * a) * st + (fx * 0.965) * ride, zy = g[7] * m - 0.94 * st - 0.26 * ride, zz = g[8] * m + (fM[2] * sd * a) * st + (fz * 0.965) * ride, l = len3(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
      let d = g[3] * zx + g[4] * zy + g[5] * zz, yx = g[3] - zx * d, yy = g[4] - zy * d, yz = g[5] - zz * d; l = len3(yx, yy, yz); if (l < 0.05) { yx = -zy * fx; yy = zx * fx + zz * fz; yz = -zy * fz; l = len3(yx, yy, yz) || 1; } yx /= l; yy /= l; yz /= l;
      for (let j = 0; j < 3; j++) gr[j] = i === q.free ? mix(g[j], keep[j], ride) : g[j]; if (i === q.free) { gr[0] -= fz * 0.03 * ride * sd; gr[2] += fx * 0.03 * ride * sd; }
      put(out, i ? B.poleR : B.poleL, yy * zz - yz * zy, yz * zx - yx * zz, yx * zy - yy * zx, yx, yy, yz, zx, zy, zz, gr, S, REST);
    }
  }

  // skis (or the board) stand on their tails beside the boots, sole to sole, the poles with them; lifted a hand's breadth while he walks
  let TAIL = 0; function carried(npc, q, out) {
    if (!TAIL) { const m = BO.lods[2], s = m.skin; TAIL = 0.5; for (let i = 0; i < m.pos.length / 3; i++) if (s[i * 4] === B.skiL && s[i * 4 + 2] > 0.5) TAIL = max(TAIL, m.pos[i * 3 + 2]); }
    const S = q.S, k = q.k, g = gp[1], u = min(1, npc.v0 / 0.6 || 0), y = npc.y + 0.02 + 0.10 * u, fx = fT[6], fz = fT[8], rx = fT[0], rz = fT[2], half = q.isB ? 0.77 * S[B.board * 3] : TAIL * S[B.skiL * 3 + 2], bx = npc.x + rx * 0.27 * k + fx * 0.26 * k, bz = npc.z + rz * 0.27 * k + fz * 0.26 * k;
    let ax = g[0] - bx + rx * 0.05, ay = max(0.4, g[1] - y), az = g[2] - bz + rz * 0.05, l = len3(ax, ay, az); ax /= l; ay /= l; az /= l; // from the tails through the fist
    let d = fx * ax + fz * az, ux = fx - ax * d, uy = -ay * d, uz = fz - az * d; l = len3(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l; const px = uy * az - uz * ay, py2 = uz * ax - ux * az, pz = ux * ay - uy * ax; tmp[0] = bx + ax * half; tmp[1] = y + ay * half; tmp[2] = bz + az * half;
    if (q.isB) { put(out, B.board, -ax, -ay, -az, ux, uy, uz, -ay * uz + az * uy, -az * ux + ax * uz, -ax * uy + ay * ux, tmp, S, REST); return; }
    for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, o = 0.004 * s; bp[0] = tmp[0] + ux * o; bp[1] = tmp[1] + uy * o; bp[2] = tmp[2] + uz * o; const X = -px * s, Y = -py2 * s, Z = -pz * s; put(out, i ? B.skiR : B.skiL, X, Y, Z, ux * s, uy * s, uz * s, -ax, -ay, -az, bp, S, REST); } // tips up
    if (q.poles) for (let i = 0; i < 2; i++) { const s = i * 2 - 1; bp[0] = g[0] + px * (0.05 + 0.02 * i) + ux * 0.03 * s; bp[1] = g[1] + 0.06; bp[2] = g[2] + pz * (0.05 + 0.02 * i) + uz * 0.03 * s; put(out, i ? B.poleR : B.poleL, px, py2, pz, ux, uy, uz, -ax, -ay, -az, bp, S, REST); }
  }
  function stance(gs) { for (let j = 0; j < 3; j++) { fM[j] = -gs * fA[6 + j]; fM[3 + j] = fA[3 + j]; fM[6 + j] = gs * fA[j]; } turn(fM, -0.22, 0, 0, fF[0]); turn(fM, 0.22, 0, 0, fF[1]); } // boots across the board, toes a little out

  // Everything needed from an NPC is copied into one record first. Other modules hang their own fields on NPCs, so these come in many object shapes; the big functions only ever see this one and stay fast.
  const SK = ['edge', 'carve', 'brake', 'wedge', 'tuck', 'crouch', 'pole', 'skate', 'lean', 'look', 'wave', 'sit', 'bar', 'talk', 'nod', 'five', 'cheer', 'carry', 'hold'], FN = ['t', 'side', 'spin', 'ax', 'ay', 'az', 'slide', 'k', 'down', 'shake', 'dust', 'force', 'turns'], h5 = 0.5;
  const half = () => ({ x: h5, y: h5, z: h5, yaw: h5, pitch: h5, roll: h5 }), rec = (l) => { const o = {}; for (const n of l) o[n] = h5; return o; };
  const I = { mode: '', x: h5, y: h5, z: h5, vx: h5, vy: h5, vz: h5, v: h5, v0: h5, yaw: h5, seatY: h5, floor: h5, falls: h5, air: false, sk: rec(SK), feet: [half(), half()], fall: null, bark: null, bump: null }, Fl = { stage: '', style: '', ...rec(FN) }, Bk = { kind: '', t: h5 }, Bm = rec(['t', 'side', 'force']);
  const num = (v) => (v === v && v ? +v : 0);
  function read(n) {
    I.mode = n.mode; I.x = n.x; I.y = n.y; I.z = n.z; I.vx = num(n.vx); I.vy = num(n.vy); I.vz = num(n.vz); I.v = I.v0 = num(n.v); I.yaw = num(n.yaw); I.falls = num(n.falls); I.air = !!n.air; I.seatY = n.seatY === undefined ? n.y + 0.72 : n.seatY; I.floor = n.floor === undefined ? NaN : n.floor;
    const a = n.sk, b = I.sk; b.edge = num(a.edge); b.carve = num(a.carve); b.brake = num(a.brake); b.wedge = num(a.wedge); b.tuck = num(a.tuck); b.crouch = num(a.crouch); b.pole = num(a.pole); b.skate = num(a.skate); b.lean = num(a.lean); b.look = num(a.look); b.wave = num(a.wave); b.sit = num(a.sit); b.bar = num(a.bar); b.talk = num(a.talk); b.nod = num(a.nod); b.five = num(a.five); b.cheer = num(a.cheer); b.carry = num(a.carry); b.hold = num(a.hold); if (b.carry > 0.5) I.v = 0;
    for (let i = 0; i < 2; i++) { const f = n.feet[i], g = I.feet[i]; g.x = f.x; g.y = f.y; g.z = f.z; g.yaw = num(f.yaw); g.pitch = num(f.pitch); g.roll = num(f.roll); }
    const f = n.fall; if (f) { Fl.stage = f.stage; Fl.t = num(f.t); Fl.side = num(f.side); Fl.spin = num(f.spin); Fl.ax = num(f.ax); Fl.ay = num(f.ay); Fl.az = num(f.az); Fl.slide = num(f.slide); Fl.k = num(f.k); Fl.down = f.stage === 'up' ? num(f.down) : max(num(f.down), smooth(0, 0.35, num(f.t))); Fl.style = f.style || ''; Fl.shake = num(f.shake); Fl.dust = num(f.dust); Fl.force = num(f.force); Fl.turns = num(f.turns); I.fall = Fl; } else I.fall = null;
    const k = n.bark; if (k) { Bk.kind = k.kind; Bk.t = num(k.t); I.bark = Bk; } else I.bark = null;
    const m = n.bump; if (m && m.t !== undefined) { Bm.t = num(m.t); Bm.side = num(m.side) || 1; Bm.force = num(m.force) || h5; I.bump = Bm; } else I.bump = null;
    return I;
  }

  NV.npcPose = function (who, t, dt, out) {
    if (!BO) bind();
    let q = who._pose; if (!q || q.who !== who.p) q = who._pose = person(who);
    return solve(read(who), q, t, dt, out);
  };
  function solve(npc, q, t, dt, out) {
    dt = dt > 0 ? min(dt, 0.2) : 0; const X = q.x, S = q.S, k = q.k, mode = npc.mode, jump = abs(npc.x - q.num[0]) + abs(npc.y - q.num[1]) + abs(npc.z - q.num[2]);
    if (jump > 5 + 45 * dt) q.fresh = true;
    const own = npc.sk.carry > 0.5; q.board = q.isB && !own; q.free = own ? 0 : q.free0;
    // ---- the skis, as given; when another module takes over, what is left of the old place melts away
    let y0 = npc.yaw || 0; for (let i = 0; i < 2; i++) { const g = npc.feet[i], o = i * 6; now[o] = g.x; now[o + 1] = g.y; now[o + 2] = g.z; now[o + 3] = g.yaw || 0; now[o + 4] = g.pitch || 0; now[o + 5] = g.roll || 0; }
    if (q.board) { // both feet across the board, whoever placed them
      const s = sin(y0), c = -cos(y0), along = (now[0] - now[6]) * s + (now[2] - now[8]) * c; if (mode === 'ski' && abs(along) > 0.12 * k) q.goofy = along < 0; const mx = (now[0] + now[6]) / 2, my = (now[1] + now[7]) / 2, mz = (now[2] + now[8]) / 2, d = 0.245 * k * (q.goofy ? -1 : 1), pi = (now[4] + now[10]) / 2, ro = (now[5] + now[11]) / 2;
      for (let i = 0; i < 2; i++) { const o = i * 6, e = i ? -d : d; now[o] = mx + s * e * cos(pi); now[o + 1] = my + e * sin(pi); now[o + 2] = mz + c * e * cos(pi); now[o + 3] = y0; now[o + 4] = pi; now[o + 5] = ro; }
    } else if ((mode === 'queue' || mode === 'board' || mode === 'stand') && (npc.v || 0) > 0.06) { // shuffle: one ski past the other
      q.num[5] += npc.v * dt * 4.2 / k; const e = smooth(0.06, 0.4, npc.v), s = sin(y0), c = -cos(y0), big = npc.sk.skate > 0 ? 1 : 0.65; for (let i = 0; i < 2; i++) { const o = i * 6, a = q.num[5] + i * PI, d = 0.15 * k * e * big * sin(a), sd = i * 2 - 1, h = max(0, cos(a)); now[o] += s * d; now[o + 2] += c * d; now[o + 1] += tanP(now[o + 4]) * d + 0.025 * k * e * h; now[o + 3] += sd * 0.13 * e * (big > 0.9 ? 1 : 0) * (1 - h * 0.6); }
    }
    if (!q.fresh) for (let i = 0; i < 12; i++) { // only what really jumped is held back, the rest runs on
      const j = i % 6, d = j < 3 ? q.was[i] - now[i] + (j === 0 ? npc.vx : j === 1 ? npc.vy : npc.vz) * dt : wrap(q.was[i] - now[i]);
      if (mode !== q.mode || abs(d - q.off[i]) > (j < 3 ? 0.25 + 12 * dt : 0.25 + 9 * dt)) q.off[i] = j > 2 ? d : abs(d) > 1.6 ? 0 : clamp(d, -0.7, 0.7);
    }
    if (q.fresh) q.off.fill(0); const melt = exp(-9 * dt); for (let i = 0; i < 12; i++) { now[i] += q.off[i]; q.off[i] *= melt; q.was[i] = now[i]; }
    q.mode = mode; for (let i = 0; i < 2; i++) for (let j = 0; j < 6; j++) foot[i][j] = now[i * 6 + j];
    const yL = foot[0][3], yR = foot[1][3], head0 = q.board ? y0 + wrap(yL - y0) : yL + wrap(yR - yL) * 0.5, slopeP = (foot[0][4] + foot[1][4]) / 2;
    // where downhill is, seen from the skis
    let fall = 0; if (npc.v > 0.4 && !npc.sk.sit) { const c = cos(head0), s = sin(head0), a = sin(slopeP), dx = foot[1][0] - foot[0][0], dz = foot[1][2] - foot[0][2], w = dx * c + dz * s, l = w > 0.05 ? clamp((foot[1][1] - foot[0][1] - a * (dx * s - dz * c)) / w, -0.6, 0.6) : 0; fall = hypot(a, l) > 0.05 ? atan2(-l, -a) * smooth(0.05, 0.14, hypot(a, l)) : 0; if (abs(fall) > 2.2) fall *= (PI - abs(fall)) / 0.94; }

    // ---- aims and springs
    q.hold = 0; aim(npc, q, t, dt, fall);
    const vy = dt > 0 ? (npc.y - q.num[1]) / dt : 0; if (q.fresh || dt <= 0) { if (q.fresh) q.num[3] = 0; } else { const j = clamp(q.num[3] - vy, -9, 9); if (mode === 'ski' || mode === 'fall' || mode === 'stand') q.v[press] += clamp(j, 0, 6) * 0.30 - clamp(-j, 0, 3) * 0.08; q.num[3] = vy; }
    q.num[0] = npc.x; q.num[1] = npc.y; q.num[2] = npc.z;
    if (q.fresh) { X.set(A); q.v.fill(0); q.fresh = false; }
    else { const Y = q.v; for (let i = 0; i < N; i++) { const w = W[i] * dt, a = (Y[i] + w * W[i] * (A[i] - X[i])) / (1 + 2 * Q[i] * w + w * w); Y[i] = a; X[i] += a * dt; } }

    // ---- frames: T along the travel, B the way the body faces
    const wSit = sat(X[sit]), wLow = sat(X[low]), ground = (1 - wSit) * (1 - wLow), moving = smooth(0.5, 4, npc.v || 0), gs = q.goofy ? -1 : 1, tilt = slopeP * 0.62 * moving * ground;
    const face = q.board ? gs * (1.22 * (1 - wSit)) : 0; level(head0, tilt * (1 - wSit), 0, fT); if (q.board) level(head0 + face, 0, 0, fB); else fB.set(fT);
    if (wLow > 0.001) { // lying down the body follows the lie of the snow
      level(npc.yaw + face, slopeP * wLow, 0, fM); if (!q.board) fB.set(fM); }
    // skis lifted, spread or tipped in a fall
    const sp = sin(head0), cp = -cos(head0), spread = q.board ? 0 : X[sep];
    for (let i = 0; i < 2; i++) { const p = foot[i], sd = i * 2 - 1; if (abs(X[fwd]) + abs(X[up]) + abs(spread) > 1e-3) { p[0] += (sp * X[fwd] - cp * sd * spread) * k; p[2] += (cp * X[fwd] + sp * sd * spread) * k; p[1] += X[up] * k * (1 + (q.board ? 0 : 0.35 * sd * sin(q.ph))); } p[4] += X[fp] * (1 + (q.board ? 0 : 0.3 * sd * cos(q.ph))); level(p[3], p[4], p[5], fF[i]); sole[i][0] = p[0]; sole[i][1] = p[1]; sole[i][2] = p[2]; }
    if (q.board) { // the board bone takes the travel frame, the boots stand across it
      const f = fF[0]; if (wSit > 0.001) { level(head0 - gs * 0.9 * wSit, foot[0][4], foot[0][5], f); }
      fA.set(f); // board: x back along the travel (regular) and z away from the toes
      for (let j = 0; j < 3; j++) bp[j] = (sole[0][j] + sole[1][j]) / 2; stance(gs);
      if (wSit > 0.001) { const l = gs > 0 ? 0 : 1, r = 1 - l; at(fA, sole[l], 0, -0.03 * k * wSit, -0.245 * k * wSit, tmp); for (let j = 0; j < 3; j++) bp[j] = mix(bp[j], tmp[j], wSit); level(head0, foot[r][4], 0, fM); if (wSit > 0.5) { fF[r].set(fM); } } // riding up: one foot out, the board hangs across under the other
    }
    const lift = q.board ? 0.034 * k : 0;
    for (let i = 0; i < 2; i++) at(fF[i], sole[i], 0, q.an + lift, -q.az, ank[i]);

    // ---- pelvis: over the boots with the weight in the right place, or on the seat, or in the snow
    const leg = q.th + q.sh, bend = X[tp], e = clamp(X[ext] - clamp(X[press], -0.05, 0.22), 0.62, 0.985), ln = X[lean], hf = ((X[want] - 0.62 * 0.36 * sin(max(bend, 0)) - 0.02) / 0.77) * k + 0.04 * k, hl = e * leg, a = cos(ln) * hl, b = sin(ln) * hl + X[side] * k;
    for (let j = 0; j < 3; j++) pel[j] = (ank[0][j] + ank[1][j]) / 2 + fB[6 + j] * hf + fT[3 + j] * a + fT[j] * b;
    if (wLow < 0.5 && wSit < 0.5) for (let n = 0; n < 2; n++) for (let i = 0; i < 2; i++) { // the long leg may be straight, never stretched
      const sd = i * 2 - 1, x = pel[0] + fB[0] * sd * q.hx - ank[i][0], y = pel[1] + fB[1] * sd * q.hx - ank[i][1], z = pel[2] + fB[2] * sd * q.hx - ank[i][2], l = len3(x, y, z), m = leg * 0.985; if (l > m) { const c = 1 - m / l; pel[0] -= x * c; pel[1] -= y * c; pel[2] -= z * c; } }
    if (wSit > 0.001) { const s = sin(npc.yaw), c = -cos(npc.yaw), kn = min(1, k), y = (npc.seatY !== undefined && npc.seatY === npc.seatY ? npc.seatY : npc.y + 0.72) + 0.105 * S[B.pelvis * 3 + 1], g = -0.145 + 0.03 * (1 - kn); pel[0] = mix(pel[0], npc.x + s * g, wSit); pel[1] = mix(pel[1], y, wSit); pel[2] = mix(pel[2], npc.z + c * g, wSit); }
    if (wLow > 0.001) { const s = sin(npc.yaw), c = -cos(npc.yaw), u = -X[back] * k, l = X[side] * k, x = npc.x + s * u - c * l, z = npc.z + c * u + s * l, y = npc.y + tanP(slopeP) * u + q.bum * 0.82; pel[0] = mix(pel[0], x, wLow); pel[1] = mix(pel[1], y, wLow) - 0.10 * k * bump(wLow) * (npc.mode === 'getup' ? 0.4 : 0); pel[2] = mix(pel[2], z, wLow); }

    // ---- over and over: everything turns together about the hips
    const fl = npc.fall, sn = fl && fl.spin ? (fl.spin * smooth(0, 0.3, fl.t)) % TAU : 0; if (sn > 0.001 && sn < TAU - 0.001) {
      const x = fl.ax || 0, y = fl.ay || 0, z = fl.az || 0, l = len3(x, y, z) || 1, c = cos(sn), s = sin(sn), h = (0.20 * (1 - c)) * k, cx = npc.x, cyy = npc.y + 0.24 * k, cz = npc.z; for (const v of [pel, ank[0], ank[1], sole[0], sole[1], bp]) { v[0] -= cx; v[1] -= cyy; v[2] -= cz; spin(v, 0, x / l, y / l, z / l, c, s); v[0] += cx; v[1] += cyy + h; v[2] += cz; }
      for (const F of [fB, fF[0], fF[1], fA]) for (let j = 0; j < 9; j += 3) spin(F, j, x / l, y / l, z / l, c, s);
    }

    // the boot is stiff: when the leg lies further over than the ski, the ski goes up on its edge
    if (!q.board && ground > 0.5 && !npc.air) for (let i = 0; i < 2; i++) { const F = fF[i], n = ank[i], x = pel[0] - n[0], y = pel[1] - n[1], z = pel[2] - n[2], l = atan2(x * F[0] + y * F[1] + z * F[2], x * F[3] + y * F[4] + z * F[5]), e = l > 0.12 ? min(0.55, (l - 0.12) * 0.8) : l < -0.12 ? max(-0.55, (l + 0.12) * 0.8) : 0; if (e) { turn(F, 0, e * ground, 0, F); at(F, sole[i], 0, q.an, -q.az, n); } }

    if (q.board && ground > 0.5) { const x = pel[0] - (ank[0][0] + ank[1][0]) / 2, y = pel[1] - (ank[0][1] + ank[1][1]) / 2, z = pel[2] - (ank[0][2] + ank[1][2]) / 2, l = atan2(x * fA[0] + y * fA[1] + z * fA[2], x * fA[3] + y * fA[4] + z * fA[5]) * gs, e = l > 0.22 ? min(0.8, l - 0.22) : l < -0.32 ? max(-0.8, l + 0.32) : 0; if (e) { turn(fA, 0, e * gs * ground, 0, fA); stance(gs); for (let i = 0; i < 2; i++) at(fF[i], sole[i], 0, q.an + lift, -q.az, ank[i]); } }

    // ---- trunk and head
    const pBend = X[pp] + max(bend, 0) * 0.62 * (1 - wLow) * (1 - wSit); turn(fB, X[py], X[pr], pBend, fP); turn(fB, X[cy], X[cr], bend * (bend > 0 ? 1.06 : 1), fC); at(fP, pel, 0, q.wy, 0, chest); at(fC, chest, 0, q.ny, 0, head); const hAt = NV.engine && NV.engine.heightAt;
    if (wLow > 0.01 && hAt) { // nobody sinks into the snow, however they roll
      const m = 0.13 * k; let u = hAt(head[0], head[2]) + m - head[1]; u = max(u, hAt(chest[0], chest[2]) + m - chest[1], hAt(pel[0], pel[2]) + m * 0.8 - pel[1]); if (u > 0) { u *= min(1, wLow * 4); pel[1] += u; chest[1] += u; head[1] += u; } if (sn) for (let i = 0; i < 2; i++) { const g = hAt(ank[i][0], ank[i][2]) + 0.08 * k - ank[i][1]; if (g > 0) { ank[i][1] += g; sole[i][1] += g; bp[1] += g / 2; } } }
    let hyw = X[hy] - (q.board ? face * (1 - wLow) : 0); hyw = clamp(hyw, X[cy] - 1.3, X[cy] + 1.3); const hb = clamp(X[hp] - (q.board ? 0 : tilt * 0.2), bend - 1.05, bend + 0.7); turn(fB, hyw, clamp(X[hr], X[cr] - 0.6, X[cr] + 0.6), hb, fH);
    putF(out, B.pelvis, fP, pel, S, REST); putF(out, B.chest, fC, chest, S, REST); putF(out, B.head, fH, head, S, REST);
    { const h = B.head * 12; for (const n of [B.helmet, B.hat, B.hair]) for (let j = 0; j < 12; j++) out[n * 12 + j] = out[h + j]; } // same joint, same scale: they are part of the head
    at(fC, chest, 0, (REST[B.pack * 3 + 1] - REST[B.chest * 3 + 1]) * S[B.chest * 3 + 1], -(REST[B.pack * 3 + 2] - REST[B.chest * 3 + 2]) * S[B.chest * 3 + 2], tmp); putF(out, B.pack, fC, tmp, S, REST);

    legs(q, out, wSit, wLow);
    if (q.board) put(out, B.board, -gs * fA[6], -gs * fA[7], -gs * fA[8], fA[3], fA[4], fA[5], -gs * fA[0], -gs * fA[1], -gs * fA[2], bp, S, REST);

    arms(npc, q, t, out, wSit, wLow, bend);
    if (own) carried(npc, q, out);
    for (const n of q.hide) hide(out, n, n >= B.helmet && n <= B.pack ? head : pel);
    return out;
  }
  function tanP(a) { const c = cos(a); return c > 0.2 ? sin(a) / c : 0; }

  NV.npcPalette = (npc, out) => NV.npcBody.paint(npc.p, out);
  NV.npcPose.channels = NAMES;
})();
