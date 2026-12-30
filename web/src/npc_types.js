// Who is on the hill: the crowd's people. Age, body, ability, temperament, voice, clothes and the groups they come in.
// Pure data, seeded: the same rng gives the same crowd. Colours are linear rgb.
//
// NV.npcTypes.make(i, rng, worldId, opts?) -> { type, p }       opts {type, age, sex, style, board, bib} force a trait
// NV.npcTypes.groups(rng, n, worldId) -> exactly n people in
//   [{ kind, members:[{type,p}...] in skiing order (leader first), pace m/s, level, gap m (behind the one in front), spread m (sideways), snake bool, wait m (the leader stops when the last is further back) }]
//   Any prefix of the list is a fair sample of the whole, so a smaller crowd may simply stop early.
// Profile fields beyond the contract:
//   age, sex 'f'|'m', head (multiplies the head AFTER the body was scaled to h: adult 1, small child up to 1.45), leg (leg length as a share of a grown-up's at the same h, 0.88..1.03)
//   vCruise = pace on a mid slope, vMax = brakes above this. turnR = radius at the bottom of a turn, turnAmp = half width of the track, turnPeriod = seconds for a left AND a right turn
//     (always consistent: turnPeriod = 2 pi sqrt(turnR * turnAmp) / vCruise, steepest heading across the hill = atan(sqrt(turnAmp / turnR)))
//   rhythm 0..1 regularity of turns, lean 0..1 how far the body goes into a turn, line -1..1 favourite part of the run (0 middle, +-1 edges), courage 0..1 (steep, bumps, close passing), patience 0..1 (queues, slow people ahead)
//   minLevel easiest run they enjoy, glades bool, air 0..1 love of little jumps
//   fallRate spontaneous falls per minute of skiing, getup = seconds lying and sorting out before standing, restRate stops per minute, restFor seconds, chat 0..1, wave 0..1 friendliness
//   ski = ski (or board) length m, leash bool (tiny child on a harness, parent behind)
//   look.pattern 0 plain | 1 shoulder yoke in accent | 2 chest and arm band in accent | 3 body in jacket, sleeves in accent | 4 lower half in accent | 5 slanting retro stripes in accent
//   look.bib null | rgb, look.backpack null | rgb, look.onePiece bool, look.boots, look.skin, look.hair, look.mark null | 'patrol' (plain white band, no cross) | 'school'
(() => {
  const NV = (window.NV = window.NV || {});
  const { PI, sqrt, min, max, round, abs, floor } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)), C = (h) => [lin((h >> 16) / 255), lin(((h >> 8) & 255) / 255), lin((h & 255) / 255)];
  const LEVELS = ['novice', 'intermediate', 'advanced', 'expert'];
  const seeded = (s) => () => { s = (s + 0x6d2b79f5) | 0; let q = Math.imul(s ^ (s >>> 15), 1 | s); q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q; return ((q ^ (q >>> 14)) >>> 0) / 4294967296; };
  const dice = (rng) => {
    const u = (a, b) => a + (b - a) * rng(), bell = (a, b) => a + ((b - a) * (rng() + rng() + rng())) / 3, is = (q) => rng() < q, of = (L) => L[min(L.length - 1, floor(rng() * L.length))];
    const by = (W) => { let s = 0; for (const k in W) s += W[k]; s *= rng(); for (const k in W) if ((s -= W[k]) < 0) return k; return Object.keys(W)[0]; };
    return { u, bell, is, of, by };
  };
  // hands out kinds so that the running shares stay close to the weights, whatever the crowd's size
  const deck = (W, rng) => { let sum = 0; for (const k in W) sum += W[k]; const had = {}, off = {}; let n = 0; for (const k in W) { had[k] = 0; off[k] = rng() * 0.5; }
    return (cost, ok) => { let b = null, bs = -1e9; for (const k in W) { if (ok && !ok(k)) continue; const s = ((W[k] / sum) * (n + cost(k)) - had[k]) / cost(k) + off[k] * 0.4; if (s > bs) { bs = s; b = k; } } if (b) { had[b] += cost(b); n += cost(b); } return b; }; };

  // ================================================================= clothes (sRGB hex, turned into linear when used)
  // [jacket, trousers, accents, helmets, skis]
  const W = { ink: 0x23262d, char: 0x3a3e47, navy: 0x25345a, grey: 0x858b93, stone: 0xb0a58f, khaki: 0xa38a5f, cream: 0xe4ddcb, snow: 0xe9e8e4, wine: 0x6d2738, rust: 0xa5502a, olive: 0x5f6239, teal: 0x1d6f78, plum: 0x55345f, cobalt: 0x2a5cad, slate: 0x4f6b86, coral: 0xe0694f, orange: 0xdd7327, yellow: 0xf0c12f, lime: 0xa3cc38, mint: 0x86cfb4, sky: 0x62aede, aqua: 0x1fa6b4, pink: 0xe25a92, magenta: 0xb2307c, purple: 0x7646ab, red: 0xd1402f, green: 0x3a9852, lilac: 0xa48fc6, sage: 0x90a287, tan: 0xb8986c, rose: 0xc4788a, brick: 0xaf4a30 };
  const GROWN = [
    ['navy', ['stone', 'wine', 'grey', 'khaki'], ['orange', 'sky', 'cream', 'coral'], ['snow', 'navy', 'grey'], ['orange', 'sky', 'snow']],
    ['wine', ['char', 'stone', 'navy', 'grey'], ['rose', 'cream', 'char'], ['snow', 'char', 'wine'], ['cream', 'rose', 'char']],
    ['teal', ['ink', 'stone', 'char', 'wine'], ['coral', 'cream', 'lime'], ['snow', 'char', 'teal'], ['coral', 'snow', 'aqua']],
    ['cobalt', ['ink', 'grey', 'navy', 'char'], ['snow', 'orange', 'sky'], ['char', 'snow', 'cobalt'], ['snow', 'red', 'sky']],
    ['brick', ['navy', 'char', 'khaki', 'ink'], ['cream', 'navy', 'tan'], ['char', 'cream', 'navy'], ['navy', 'cream', 'orange']],
    ['slate', ['navy', 'ink', 'rust', 'cream'], ['cream', 'coral', 'navy'], ['navy', 'snow', 'slate'], ['coral', 'navy', 'snow']],
    ['olive', ['tan', 'ink', 'char'], ['orange', 'tan', 'ink'], ['ink', 'tan', 'orange'], ['orange', 'lime', 'ink']],
    ['char', ['cobalt', 'rust', 'grey', 'teal', 'wine'], ['lime', 'orange', 'sky', 'red'], ['char', 'snow', 'orange', 'lime'], ['lime', 'red', 'orange']],
    ['ink', ['tan', 'grey', 'olive', 'wine', 'cobalt'], ['snow', 'aqua', 'coral', 'grey'], ['snow', 'red', 'aqua', 'grey'], ['red', 'aqua', 'snow']],
    ['cream', ['wine', 'navy', 'rust', 'teal', 'ink'], ['tan', 'navy', 'coral'], ['cream', 'tan', 'navy'], ['tan', 'coral', 'navy']],
    ['plum', ['char', 'cream', 'ink', 'grey'], ['lilac', 'coral', 'mint'], ['snow', 'plum', 'char'], ['lilac', 'coral', 'snow']],
    ['coral', ['navy', 'char', 'cream', 'slate'], ['cream', 'navy', 'wine'], ['snow', 'navy', 'char'], ['navy', 'snow', 'coral']],
    ['rose', ['wine', 'char', 'navy', 'cream'], ['cream', 'wine', 'plum'], ['snow', 'wine', 'char'], ['cream', 'wine', 'rose']],
    ['rust', ['ink', 'navy', 'olive', 'stone'], ['cream', 'ink', 'slate'], ['ink', 'cream', 'rust'], ['ink', 'cream', 'slate']],
    ['orange', ['ink', 'navy', 'char', 'slate'], ['ink', 'cream', 'navy'], ['ink', 'snow', 'orange'], ['ink', 'cobalt', 'orange']],
    ['sage', ['cream', 'char', 'plum', 'ink'], ['cream', 'rust', 'char'], ['snow', 'char', 'tan'], ['rust', 'cream', 'char']],
    ['sky', ['navy', 'ink', 'grey', 'cream'], ['snow', 'navy', 'coral'], ['snow', 'navy', 'char'], ['navy', 'coral', 'snow']],
    ['tan', ['navy', 'ink', 'wine', 'olive'], ['cream', 'rust', 'navy'], ['cream', 'ink', 'navy'], ['rust', 'navy', 'ink']],
    ['red', ['navy', 'grey', 'char', 'stone'], ['navy', 'char', 'sky'], ['char', 'navy', 'red'], ['navy', 'char', 'red']],
    ['yellow', ['navy', 'char', 'slate'], ['navy', 'grey', 'char'], ['navy', 'char', 'snow'], ['navy', 'cobalt', 'char']],
    ['green', ['navy', 'char', 'ink', 'stone'], ['snow', 'navy', 'lime'], ['snow', 'char', 'navy'], ['lime', 'snow', 'navy']],
  ];
  const YOUTH = [
    ['ink', ['tan', 'cream', 'olive', 'lilac'], ['snow', 'lime', 'pink'], ['ink', 'snow', 'lime'], ['lime', 'pink', 'snow']],
    ['sage', ['ink', 'tan', 'cream'], ['ink', 'cream'], ['ink', 'cream'], ['ink', 'cream', 'orange']],
    ['lilac', ['ink', 'cream', 'plum', 'char'], ['snow', 'plum', 'mint'], ['snow', 'ink', 'lilac'], ['mint', 'plum', 'snow']],
    ['tan', ['ink', 'olive', 'navy'], ['ink', 'cream', 'rust'], ['ink', 'cream'], ['rust', 'ink', 'aqua']],
    ['cream', ['olive', 'ink', 'purple', 'rust', 'aqua'], ['ink', 'aqua', 'coral'], ['ink', 'cream'], ['aqua', 'coral', 'ink']],
    ['mint', ['ink', 'char', 'cream', 'plum'], ['snow', 'purple', 'ink'], ['snow', 'ink', 'mint'], ['purple', 'pink', 'snow']],
    ['rust', ['ink', 'tan', 'cream'], ['cream', 'ink'], ['ink', 'cream'], ['cream', 'aqua', 'ink']],
    ['lime', ['ink', 'char', 'navy', 'purple'], ['ink', 'char', 'cobalt'], ['ink', 'char'], ['ink', 'magenta', 'cobalt']],
    ['pink', ['ink', 'char', 'cream', 'navy'], ['snow', 'ink', 'purple'], ['snow', 'ink'], ['snow', 'purple', 'aqua']],
    ['aqua', ['ink', 'plum', 'char', 'tan'], ['ink', 'pink', 'snow'], ['ink', 'snow'], ['pink', 'orange', 'snow']],
    ['orange', ['ink', 'olive', 'slate'], ['ink', 'snow'], ['ink', 'snow'], ['ink', 'cobalt', 'snow']],
    ['purple', ['ink', 'tan', 'char'], ['lime', 'ink', 'mint'], ['ink', 'snow', 'lime'], ['lime', 'mint', 'ink']],
    ['char', ['orange', 'mint', 'red', 'lime'], ['orange', 'mint', 'snow'], ['char', 'ink', 'snow'], ['orange', 'mint', 'red']],
    ['cobalt', ['tan', 'ink', 'cream'], ['yellow', 'snow', 'ink'], ['ink', 'snow', 'yellow'], ['yellow', 'red', 'snow']],
  ];
  const SMALL = [
    ['aqua', ['navy', 'char', 'purple', 'ink'], ['yellow', 'pink', 'snow'], ['yellow', 'aqua', 'pink', 'snow'], ['yellow', 'pink', 'orange']],
    ['pink', ['purple', 'navy', 'char', 'aqua'], ['yellow', 'purple', 'snow'], ['purple', 'snow', 'pink'], ['purple', 'aqua', 'yellow']],
    ['lime', ['navy', 'char', 'cobalt', 'ink'], ['cobalt', 'navy', 'orange'], ['cobalt', 'ink', 'orange'], ['orange', 'cobalt', 'ink']],
    ['yellow', ['navy', 'cobalt', 'char', 'aqua'], ['cobalt', 'red', 'navy'], ['red', 'cobalt', 'ink'], ['red', 'cobalt', 'green']],
    ['orange', ['navy', 'char', 'cobalt', 'teal'], ['navy', 'yellow', 'aqua'], ['ink', 'cobalt', 'aqua'], ['aqua', 'cobalt', 'yellow']],
    ['cobalt', ['ink', 'red', 'grey', 'navy'], ['lime', 'red', 'yellow'], ['red', 'lime', 'cobalt', 'yellow'], ['red', 'lime', 'yellow']],
    ['purple', ['ink', 'pink', 'char', 'aqua'], ['pink', 'mint', 'yellow'], ['pink', 'snow', 'mint'], ['pink', 'mint', 'yellow']],
    ['red', ['navy', 'char', 'cobalt', 'grey'], ['yellow', 'navy', 'sky'], ['yellow', 'ink', 'cobalt'], ['yellow', 'cobalt', 'sky']],
    ['mint', ['purple', 'navy', 'char', 'magenta'], ['magenta', 'purple', 'snow'], ['snow', 'purple', 'pink'], ['magenta', 'purple', 'pink']],
    ['sky', ['navy', 'magenta', 'char', 'purple'], ['pink', 'navy', 'yellow'], ['pink', 'snow', 'yellow'], ['pink', 'yellow', 'red']],
    ['magenta', ['navy', 'char', 'ink', 'sky'], ['sky', 'yellow', 'orange'], ['sky', 'snow', 'orange'], ['sky', 'yellow', 'orange']],
    ['green', ['navy', 'char', 'ink', 'orange'], ['yellow', 'orange', 'lime'], ['orange', 'yellow', 'ink'], ['orange', 'yellow', 'red']],
    ['navy', ['red', 'green', 'grey', 'orange'], ['red', 'lime', 'sky'], ['red', 'lime', 'sky'], ['red', 'lime', 'sky']],
  ];
  const RETRO = [[0x178f96, 0xe0508e, 0xf0c12f], [0x5b3aa0, 0xf08a2c, 0x35c0b8], [0xe04a3a, 0xf2efe6, 0x274a9c], [0xf0bf2c, 0x2b54a8, 0xd83f34], [0x2b54a8, 0xf2efe6, 0xd83f34], [0xc72f7c, 0x35c0b8, 0xf3ec62], [0x3fa9d8, 0xf5f0e4, 0xe25a92]];
  const BIBS = [0xf5d21c, 0xff7a14, 0x7fd62a, 0xe83f9a, 0x2fb4ee, 0xa05ae0];
  const SKIN = [0xf0c8a8, 0xe8b894, 0xdba67e, 0xe9bfa2, 0xc98f66, 0xa56d47, 0x7d4e33, 0x5d3a28], HAIR = [0x2a1d16, 0x4a3020, 0x6b4527, 0x9a6a38, 0xc79a56, 0x1a1615, 0x8c3f22];
  const GOGGLE = [0x1a1c22, 0x1a1c22, 0x2f6fb0, 0xd07a2a, 0x8a3f9c, 0x2c8f7c, 0xb8862c, 0xa33a3a], GLOVE = [0x1d1f25, 0x1d1f25, 0x33373f, 0x6b4a2e, 0x7d8288, 0x25345a], BOOT = [0x1f2127, 0x2b2f38, 0xd8d8d4, 0x9c2f2a, 0x30507f, 0x74787e];
  // each school and patrol wears one uniform per mountain
  const UNIFORM = { nashoba: { instructor: [0x1f55b5, 0x20232a, 0xf0c12f], patrol: [0xc4161c, 0x1c1e23, 0xf4f4f1] }, attitash: { instructor: [0x0f8a8d, 0x20232a, 0xf4f4f1], patrol: [0xc4161c, 0x1c1e23, 0xf4f4f1] }, snowbird: { instructor: [0x3a4a5e, 0x20232a, 0xdd7327], patrol: [0xc4161c, 0x1c1e23, 0xf4f4f1] } };
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const spruce = C(0x25463f), nearPlayer = (c) => { const q = (v) => Math.cbrt(v); return abs(q(c[0]) - q(spruce[0])) + abs(q(c[1]) - q(spruce[1])) + abs(q(c[2]) - q(spruce[2])) < 0.16; };

  function dress(D, type, p, o) {
    const { of, is, u, by } = D, age = p.age, big = o.world === 'snowbird', uni = (UNIFORM[o.world] || UNIFORM.nashoba)[type];
    const fade = u(0.86, 1.1), hue = (h, k = 1) => { const c = C(h), g = lum(c); return c.map((v) => clamp(lerp(v, g, 0.04) * k * u(0.95, 1.05), 0.008, 0.86)); };
    const look = { pattern: 0, bib: null, backpack: null, onePiece: false, mark: null, goggles: C(of(GOGGLE)), gloves: C(of(GLOVE)), boots: C(of(BOOT)), skin: C(of(SKIN)), hair: C(age > 62 ? of([0xc9c7c2, 0x9d9a94, 0xe2dfd8]) : of(HAIR)) };
    if (uni) { const s = type === 'patrol'; look.jacket = C(uni[0]); look.pants = C(uni[1]); look.accent = C(uni[2]); look.pattern = s ? 2 : 1; look.mark = s ? 'patrol' : 'school'; look.helmet = C(s ? of([0xf0f0ec, 0x1c1e23]) : of([0x1c1e23, 0xf0f0ec, uni[0]])); look.hat = C(uni[0]); look.skis = C(of([0x1c1e23, 0xf0f0ec, 0xd13a2c, 0x2a5cad])); look.gloves = C(0x24262c); look.backpack = s ? C(0x24262c) : is(0.3) ? C(0x3a3e47) : null; look.helmetOn = true; return look; }
    if (type !== 'kid' && is(type === 'senior' ? 0.07 : type === 'teen' ? 0.04 : 0.045)) { const r = of(RETRO); look.onePiece = true; look.jacket = C(r[0]); look.pants = C(r[0]); look.accent = C(r[1]); look.pattern = is(0.7) ? 5 : 2; look.hat = C(r[2]); look.helmet = C(of([r[2], 0xf0f0ec])); look.skis = C(of([r[1], r[2]])); look.gloves = C(r[1]); look.helmetOn = is(0.35); look.key = 'retro' + r[0]; return look; }
    const L = type === 'kid' ? SMALL : type === 'teen' ? YOUTH : is(0.1) && age < 32 ? YOUTH : GROWN, used = o.used || [];
    let c = null; for (let k = 0; k < 8; k++) { c = of(L); if (!used.includes(c[0])) break; }
    used.push(c[0]); if (used.length > 7) used.shift(); // no two neighbours in a queue in the same coat
    look.jacket = hue(W[c[0]], fade); look.pants = hue(W[of(c[1])], u(0.9, 1.08)); look.accent = hue(W[of(c[2])]); look.helmet = hue(W[of(c[3])]); look.hat = hue(W[of(is(0.5) ? c[2] : c[4])]); look.skis = hue(W[of(c[4])]); look.key = c[0];
    if (is(0.25)) look.gloves = look.accent.slice(); // matching mittens
    look.pattern = +by(type === 'kid' ? { 0: 20, 1: 22, 2: 14, 3: 18, 4: 18, 5: 8 } : type === 'teen' ? { 0: 40, 1: 12, 2: 10, 3: 14, 4: 20, 5: 4 } : type === 'senior' ? { 0: 38, 1: 26, 2: 24, 3: 4, 4: 6, 5: 2 } : { 0: 42, 1: 22, 2: 10, 3: 10, 4: 14, 5: 2 });
    if (nearPlayer(look.jacket)) look.jacket = C(W.slate);
    // read against snow and against dark trees: never white from head to toe, never black from head to toe
    const lj = lum(look.jacket), lp = lum(look.pants); if (lj > 0.45 && lp > 0.4) look.pants = C(W.navy); if (max(lj, lp) < 0.06) { look.helmet = C(W[of(['snow', 'orange', 'lime', 'red'])]); look.accent = look.helmet.slice(); if (!look.pattern) look.pattern = of([1, 2]); }
    look.helmetOn = is(type === 'kid' ? 1 : big ? 0.95 : type === 'teen' ? 0.9 : type === 'senior' ? 0.68 : 0.84);
    if (type !== 'kid' && is(big ? (p.skill > 0.6 ? 0.48 : 0.25) : type === 'teen' ? 0.1 : 0.14)) look.backpack = C(W[of(['char', 'ink', 'slate', 'orange', 'olive'])]);
    if (o.bib) look.bib = C(o.bib); else if (type === 'teen' && !p.board && p.skill > 0.6 && is(0.12)) look.bib = C(of([0xf4f4f1, 0xe8452f, 0x2f7fd8])); // race team training
    return look;
  }

  // ================================================================= bodies
  const GROW = [[4, 1.02], [5, 1.09], [6, 1.15], [7, 1.21], [8, 1.27], [9, 1.33], [10, 1.38], [11, 1.43], [12, 1.5], [13, 1.57], [14, 1.63], [15, 1.67], [16, 1.7], [18, 1.71]];
  const grow = (a) => { for (let i = 1; i < GROW.length; i++) if (a <= GROW[i][0]) { const p = GROW[i - 1], q = GROW[i]; return lerp(p[1], q[1], clamp((a - p[0]) / (q[0] - p[0]), 0, 1)); } return 1.71; };
  function body(D, type, o) {
    const { u, bell, is } = D, sex = o.sex || (is(type === 'patrol' ? 0.3 : 0.48) ? 'f' : 'm'), f = sex === 'f';
    const age = o.age || (type === 'kid' ? (is(0.68) ? u(4, 8.4) : u(8.4, 11.8)) : type === 'teen' ? u(13, 18.5) : type === 'senior' ? u(62, 79) : type === 'instructor' ? u(20, 60) : type === 'patrol' ? u(24, 58) : is(0.4) ? u(19, 32) : u(32, 61));
    let h, w, head, leg, bmi;
    if (type === 'kid') { h = clamp(grow(age) + bell(-0.075, 0.075), 0.95, 1.48); const k = clamp((h - 0.95) / 0.5, 0, 1); head = lerp(1.44, 1.14, k) + u(-0.025, 0.025); leg = lerp(0.88, 0.98, k); w = lerp(1.14, 1.0, k) + bell(-0.09, 0.09); bmi = u(15.5, 18); }
    else if (type === 'teen') { h = clamp(grow(age) + (f ? -0.05 : 0.02 + 0.03 * clamp((age - 14) / 3, 0, 1)) + bell(-0.1, 0.1), 1.5, 1.86); head = u(1.02, 1.08); leg = u(0.99, 1.03); w = bell(0.85, 1.06); bmi = 18 + (w - 0.85) * 25; }
    else { h = clamp((f ? bell(1.52, 1.76) : bell(1.64, 1.93)) - (type === 'senior' ? 0.03 : 0), 1.52, 1.95); head = u(0.97, 1.03); leg = u(0.97, 1.02); w = clamp((f ? bell(0.83, 1.12) : bell(0.9, 1.22)) + (age > 40 ? 0.03 : 0), 0.85, 1.2); if (type === 'patrol' || type === 'instructor') w = clamp(w, 0.92, 1.1); bmi = 20 + (w - 0.85) * 30; }
    return { age, sex, h, w: clamp(w, 0.85, 1.2), head, leg, mass: bmi * h * h * 1 + (type === 'kid' ? 4 : 9) }; // clothes, boots and skis
  }

  // ================================================================= ability and temperament
  const STYLE = { // v cruise, extra to vMax, radius, half width of the track, rhythm, lean
    wedge: { v: [1.8, 3.9], x: [0.8, 1.6], R: [3.2, 5.5], A: [1.2, 3.8], y: [0.3, 0.65], n: [0.1, 0.25] },
    'wedge-christie': { v: [3.4, 5.6], x: [1.5, 2.6], R: [5, 8], A: [2.5, 5], y: [0.45, 0.75], n: [0.2, 0.4] },
    cautious: { v: [3.6, 6.2], x: [1.4, 2.4], R: [5, 8], A: [6, 10], y: [0.35, 0.7], n: [0.2, 0.4] },
    parallel: { v: [6.8, 10.8], x: [2.5, 4.5], R: [8, 14], A: [3, 6.5], y: [0.6, 0.9], n: [0.45, 0.7] },
    carver: { v: [9, 13], x: [3, 5], R: [11, 18], A: [5, 9.5], y: [0.85, 0.98], n: [0.75, 1] },
    bomber: { v: [12.5, 17.5], x: [3, 5.5], R: [24, 42], A: [0.8, 2.4], y: [0.3, 0.7], n: [0.35, 0.6] },
  };
  const SKILL = { wedge: [0.05, 0.25], 'wedge-christie': [0.25, 0.42], cautious: [0.28, 0.5], parallel: [0.5, 0.78], carver: [0.8, 0.98], bomber: [0.52, 0.82] };
  const pickStyle = (D, type, p, site) => { const att = site === 'attitash';
    if (site === 'snowbird') { // the steep ones come here for a reason
      if (type === 'kid' && p.age > 8.5) return D.by({ parallel: 48, 'wedge-christie': 24, bomber: 16, wedge: 8, cautious: 4 }); if (type === 'teen') return D.by({ parallel: 42, bomber: 34, carver: 21, cautious: 3 }); if (type === 'senior') return D.by({ carver: 60, parallel: 34, cautious: 6 });
      if (type === 'adult') return D.by({ parallel: 45, carver: 35, bomber: 12, cautious: 5, 'wedge-christie': 2, wedge: 1 }); }
    if (type === 'kid') return p.age < 6.5 ? (D.is(0.95) ? 'wedge' : 'wedge-christie') : p.age < 8.5 ? D.by({ wedge: att ? 60 : 68, 'wedge-christie': 27, parallel: 8 }) : D.by({ wedge: 18, 'wedge-christie': 36, parallel: att ? 34 : 28, bomber: 12, cautious: 6 });
    if (type === 'teen') return D.by({ bomber: 40, parallel: 32, carver: att ? 14 : 8, cautious: att ? 8 : 14, 'wedge-christie': att ? 2 : 6 });
    if (type === 'senior') return D.by({ carver: 55, parallel: 27, cautious: 18 });
    if (type === 'instructor') return 'carver'; if (type === 'patrol') return D.by({ carver: 60, parallel: 40 });
    return D.by(att ? { carver: 27, parallel: 41, cautious: 14, 'wedge-christie': 7, wedge: 2, bomber: 9 } : { carver: 16, parallel: 38, cautious: 23, 'wedge-christie': 12, wedge: 5, bomber: 6 }); };
  // keeps radius, width, speed and period telling the same story, and the sideways pull within what the skier can hold
  const turns = (p) => { p.turnR = max(p.turnR, (p.vCruise * p.vCruise) / (9.81 * lerp(0.3, 0.92, p.skill))); const T = clamp((2 * PI * sqrt(p.turnR * p.turnAmp)) / p.vCruise, 2.2, 14); p.turnAmp = ((T * p.vCruise) / (2 * PI)) ** 2 / p.turnR; p.turnPeriod = T; return p; };

  function make(i, rng, site = 'nashoba', o = {}) {
    rng = rng || seeded(i * 7919 + 17); const D = dice(rng), { u, bell, is } = D, big = site === 'snowbird', att = site === 'attitash' || big;
    const type = o.type || D.by(big ? { kid: 11, teen: 13, adult: 63, senior: 9, instructor: 2.2, patrol: 1.8 } : att ? { kid: 27, teen: 14, adult: 44, senior: 10.5, instructor: 2.5, patrol: 2 } : { kid: 34, teen: 24, adult: 32, senior: 4.5, instructor: 3, patrol: 2.5 });
    const p = body(D, type, o), kid = type === 'kid', pro = type === 'instructor' || type === 'patrol';
    p.board = o.board !== undefined ? o.board : !pro && type !== 'senior' && p.age > 8 && is(type === 'teen' ? 0.34 : kid ? 0.07 : p.age < 36 ? 0.24 : 0.07);
    let st = o.style || pickStyle(D, type, p, site); if (p.board && (st === 'wedge' || st === 'wedge-christie')) st = 'cautious'; // no pizza on a board
    p.style = st; const S = STYLE[st], q = clamp(bell(0, 1) + (pro ? 0.25 : 0), 0, 1); p.skill = lerp(SKILL[st][0], SKILL[st][1], q);
    const small = kid ? clamp((p.age - 4) / 4.5, 0, 1) : 1;
    p.vCruise = lerp(S.v[0], S.v[1], clamp(q * 0.6 + u(0, 0.4), 0, 1)) * (att ? 1.04 : 1); if (type === 'senior') p.vCruise *= 0.86; if (kid && st !== 'wedge') p.vCruise = min(p.vCruise * 0.88, 11);
    if (st === 'wedge' && kid) p.vCruise = clamp(p.vCruise * lerp(0.82, 1.04, small), 1.8, 4);
    p.vMax = p.vCruise + u(...S.x); p.turnR = u(...S.R) * (kid ? 0.85 : 1); p.turnAmp = u(...S.A); p.rhythm = u(...S.y); p.lean = u(...S.n); if (type === 'senior' && st === 'carver') { p.rhythm = u(0.93, 1); p.lean = u(0.7, 0.88); } turns(p);
    // how steep: Attitash's blacks are for the strong, a few brave teens overreach
    const nerve = p.skill + (type === 'teen' ? 0.1 : type === 'senior' ? -0.04 : 0) + u(-0.07, 0.07); p.courage = clamp(nerve * 0.9 + (st === 'bomber' ? 0.2 : 0) - (st === 'cautious' ? 0.15 : 0), 0.03, 1);
    const lv = nerve < 0.2 ? 0 : big ? (nerve < 0.5 ? 1 : nerve < 0.74 ? 2 : 3) : nerve < 0.62 ? 1 : 2; p.maxLevel = LEVELS[lv]; p.minLevel = LEVELS[lv >= 2 && p.skill > 0.72 && is(0.6) ? 1 : 0]; p.glades = att && lv >= 2 && !pro && is(0.3); p.air = type === 'teen' ? u(0.3, 0.9) : kid ? u(0, 0.4) * p.skill * 2 : u(0, 0.25);
    p.line = st === 'wedge' ? u(-0.55, 0.55) : clamp((is(0.5) ? 1 : -1) * (st === 'cautious' ? u(0.4, 0.8) : u(0, 0.75)), -1, 1);
    p.patience = clamp(type === 'teen' ? u(0.1, 0.5) : kid ? u(0.2, 0.7) : type === 'senior' ? u(0.7, 1) : pro ? u(0.85, 1) : u(0.35, 0.95), 0, 1);
    p.fallRate = pro ? 0.004 : (kid ? lerp(0.62, 0.22, small) : 0.03) * u(0.6, 1.4) + (st === 'wedge' && !kid ? 0.3 : 0) + (st === 'wedge-christie' ? 0.12 : 0) + (st === 'cautious' ? (p.board ? 0.3 : 0.09) : 0) + (st === 'bomber' ? 0.09 : 0); if (st === 'carver' && !pro) p.fallRate = u(0.008, 0.02);
    p.getup = kid ? u(3, 6.5) : type === 'senior' ? u(5, 8) : lerp(6, 2.2, p.skill) + u(0, 1.2);
    p.restRate = (st === 'cautious' ? 0.9 : st === 'wedge' ? 0.55 : st === 'wedge-christie' ? 0.5 : type === 'senior' ? 0.45 : st === 'bomber' ? 0.08 : 0.25) * u(0.7, 1.3); if (pro) p.restRate = type === 'patrol' ? 0.35 : 0.2;
    p.restFor = (st === 'cautious' || type === 'senior' ? u(8, 20) : kid ? u(4, 10) : u(5, 13)); p.chat = kid ? u(0.45, 1) : type === 'teen' ? u(0.3, 1) : pro ? u(0.6, 0.9) : u(0.1, 0.85); p.wave = pro ? u(0.6, 1) : kid ? u(0.4, 1) : u(0.1, 0.7);
    p.poles = !p.board && (kid ? p.age > 8 || (p.age > 7 && is(0.3)) : !(st === 'wedge' && is(0.4)) && !(type === 'teen' && is(0.06))); p.leash = !!o.leash;
    p.ski = clamp(p.h * (p.board ? 0.88 : st === 'carver' ? 0.97 : st === 'wedge' ? 0.8 : 0.92) + (p.board && kid ? 0 : u(-0.03, 0.03)), 0.7, 1.88);
    if (big && !p.board) p.fat = kid ? 1.05 : st === 'carver' && p.skill < 0.86 ? 1.08 : u(1.12, 1.42); // width of the skis, 1 = narrow piste skis
    p.voice = kid ? { kind: 'kid', pitch: clamp(lerp(2.15, 1.65, clamp((p.h - 0.95) / 0.5, 0, 1)) + u(-0.07, 0.07), 1.55, 2.2) } : p.sex === 'f' ? { kind: 'f', pitch: clamp((type === 'teen' ? 1.5 : type === 'senior' ? 1.18 : 1.34) - (p.h - 1.64) * 0.7 - (p.w - 0.98) * 0.35 + u(-0.06, 0.06), 1.05, 1.62) } : { kind: 'm', pitch: clamp((type === 'teen' ? (p.age < 14.5 ? 1.3 : 1.06) : 0.92) - (p.h - 1.78) * 0.7 - (p.w - 1.05) * 0.5 + u(-0.05, 0.05), 0.7, 1.4) };
    p.look = dress(D, type, p, { world: site, used: o.used, bib: o.bib });
    return { type, p };
  }

  // someone skiing below their own ability to stay with the others
  const hold = (m, v, level, amp) => { const p = m.p; p.vOwn = p.vCruise; if (p.vCruise > v) { p.vCruise = v; p.vMax = min(p.vMax, v * 1.35 + 0.8); p.turnR = min(p.turnR, max(3.5, v * 1.6)); p.turnAmp = amp || clamp(p.turnAmp, 1, 3.5); turns(p); } if (LEVELS.indexOf(p.maxLevel) > level) p.maxLevel = LEVELS[level]; if (LEVELS.indexOf(p.minLevel) > level) p.minLevel = LEVELS[level]; return m; };
  const lvl = (m) => LEVELS.indexOf(m.p.maxLevel);

  function groups(rng, n, site = 'nashoba') {
    const D = dice(rng), { u, is, of, by } = D, big = site === 'snowbird', att = site === 'attitash' || big, out = [], used = []; if (att) rng(); let left = n, id = 0;
    const SIZE = { solo: () => 1, pair: () => 2, family: () => +by({ 2: 22, 3: 38, 4: 40 }), friends: () => +by({ 3: 60, 4: 30, 5: 10 }), class: () => 1 + +by({ 3: 20, 4: 35, 5: 30, 6: 15 }) };
    const kinds = deck(big ? { solo: 31, pair: 27, family: 13, friends: 21, class: 8 } : att ? { solo: 24, pair: 18, family: 34, friends: 11, class: 13 } : { solo: 19, pair: 13, family: 31, friends: 21, class: 16 }, rng);
    const lone = deck(big ? { adult: 72, senior: 11, teen: 8, patrol: 9 } : att ? { adult: 55, senior: 20, teen: 11, patrol: 9, kid: 5 } : { adult: 42, teen: 27, senior: 9, patrol: 12, kid: 10 }, rng), duo = deck(big ? { couple: 46, seniors: 13, teens: 10, mates: 31 } : att ? { couple: 52, seniors: 28, teens: 12, mates: 8 } : { couple: 38, seniors: 16, teens: 34, mates: 12 }, rng), one = () => 1;
    const bibs = BIBS.map((b) => [rng(), b]).sort((a, b) => a[0] - b[0]).map((b) => b[1]); let classes = 0;
    const mk = (type, o = {}) => make(id++, rng, site, { type, used, ...o });
    while (left > 0) {
      const size = {}; for (const k in SIZE) size[k] = SIZE[k](); if (size.class > left) size.class = left; if (size.family > left) size.family = left; if (size.friends > left) size.friends = left;
      const kind = kinds((k) => size[k], (k) => size[k] <= left && (k !== 'class' || size[k] >= 4) && (k !== 'family' || size[k] >= 2) && (k !== 'friends' || size[k] >= 3)), k = size[kind]; let m = [], g;
      if (kind === 'solo') { const t = lone(one); m = [mk(t, t === 'kid' ? { age: u(9.5, 11.8), style: by({ parallel: 6, bomber: 4 }) } : {})]; g = { pace: m[0].p.vCruise, level: lvl(m[0]), gap: 0, spread: 0, wait: 0 }; }
      else if (kind === 'pair') { const t = duo(one);
        if (t === 'teens') m = [mk('teen'), mk('teen')]; else if (t === 'mates') { const sex = of(['f', 'm']); m = [mk('adult', { sex }), mk('adult', { sex })]; }
        else { const a = t === 'couple' ? u(20, 58) : u(62, 77), T = t === 'couple' ? 'adult' : 'senior'; m = [mk(T, { sex: 'm', age: a }), mk(T, { sex: 'f', age: clamp(a + u(-5, 4), T === 'senior' ? 62 : 19, T === 'senior' ? 79 : 60) })]; if (is(0.45)) m.reverse(); } }
      else if (kind === 'family') { const kids = k < 3 ? 1 : k === 3 ? (is(0.55) ? 1 : 2) : 2, base = big ? u(5.5, 10.6) : u(4.2, 9.6), ch = [], pa = []; // one parent leads, the children follow, the other parent sweeps
        for (let j = 0; j < k - kids; j++) pa.push(mk('adult', { sex: (j === 0) === is(0.5) ? 'm' : 'f', age: base + u(26, 38), style: by(att ? { parallel: 50, carver: 28, cautious: 22 } : { parallel: 50, carver: 14, cautious: 36 }), board: is(0.07) })); if (pa[1] && pa[0].p.sex === pa[1].p.sex && is(0.9)) { pa[1] = mk('adult', { sex: pa[0].p.sex === 'm' ? 'f' : 'm', age: pa[0].p.age + u(-4, 4), style: 'parallel', board: false }); }
        for (let j = 0; j < kids; j++) { const age = min(11.8, base + j * u(1.6, 3)); ch.push(mk('kid', { age, leash: age < 5.6 && j === 0 && is(0.35) })); }
        if (kids === 2 && is(0.2)) for (const c of ['jacket', 'pants', 'accent']) ch[1].p.look[c] = ch[0].p.look[c].slice(); // hand-me-down twins: same shop, same coat
        const kin = pa[0].p.look; for (const q of [...ch, ...pa]) if (is(0.88)) { q.p.look.skin = kin.skin.slice(); if (is(0.6)) q.p.look.hair = kin.hair.slice(); }
        ch.sort((a, b) => a.p.vCruise - b.p.vCruise); const tow = ch[0].p.leash; m = pa.length > 1 ? [pa[0], ...ch, pa[1]] : tow || is(0.35) ? [...ch, pa[0]] : [pa[0], ...ch]; }
      else if (kind === 'friends') { const T = is(big ? 0.24 : att ? 0.45 : 0.72) ? 'teen' : 'adult', age = T === 'teen' ? u(13, 17.5) : u(20, 45), sex = is(0.55) ? of(['f', 'm']) : undefined; for (let j = 0; j < k; j++) m.push(mk(T, { sex, age: clamp(age + u(-1.2, 1.2), 13, 60) })); m.sort((a, b) => b.p.vCruise - a.p.vCruise); }
      else { const bib = bibs[classes++ % bibs.length], tots = is(0.6), age = tots ? u(4.4, 6.2) : u(6.8, 8.8); m = [mk('instructor')]; const ch = []; for (let j = 1; j < k; j++) ch.push(mk('kid', { age: max(4, age + u(-0.8, 0.8)), style: tots || is(0.6) ? 'wedge' : 'wedge-christie', board: false, bib })); ch.sort((a, b) => a.p.skill - b.p.skill); m.push(...ch); } // the most timid right behind the instructor
      if (!g) { // the slowest sets the pace and the group's hill
        const lo = min(...m.map((q) => q.p.vCruise)), hi = max(...m.map((q) => q.p.vCruise)), level = min(...m.map(lvl)), snake = kind === 'class', fam = kind === 'family' || snake, pace = fam ? lo : lo + (hi - lo) * 0.25, amp = snake ? u(3.2, 4.8) : 0;
        m.forEach((q) => { const kid = q.type === 'kid'; hold(q, snake ? pace * (kid ? 1.05 : 1) : fam ? pace * (kid ? 1.08 : 1.15) : pace * 1.12, level, amp); if (snake) { q.p.turnR = 5; q.p.turnPeriod = min(14, (2 * PI * sqrt(5 * amp)) / pace); q.p.turnAmp = ((q.p.turnPeriod * pace) / (2 * PI)) ** 2 / 5; q.p.vMax = max(q.p.vMax, pace * 1.35); q.p.line = m[0].p.line; } if (!kid && fam) { q.p.patience = max(q.p.patience, 0.8); q.p.chat = max(q.p.chat, 0.5); } });
        g = { pace, level, gap: snake ? 3.2 : fam ? 5 : 8, spread: snake ? 0 : fam ? 1.5 : 5, wait: snake ? 24 : fam ? 26 : 60 }; }
      out.push({ kind, members: m, pace: g.pace, level: LEVELS[g.level], gap: g.gap, spread: g.spread, snake: kind === 'class', wait: g.wait }); left -= m.length;
    }
    return out;
  }
  NV.npcTypes = { make, groups, seeded, LEVELS };
})();
