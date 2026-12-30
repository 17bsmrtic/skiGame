// All sound is synthesised here with WebAudio: wind, snow, edges, boots and lift machinery. Nothing in this file may ever stop the game.
// Mountains with real relief (over 200 m) also get the big-mountain layers: exposure, forest, snow surfaces, detachable lifts and quiet places.
// A mountain with a tram also has its hum, chime and towers, the belt and the echo of the tunnel, thinner wind up high and deep snow off the runs.
// world.site.audio may override: { big, wind, forest, surface, trees, birds, lodge, road, guns } (big: true/false, the others are levels, 1 = normal, 0 = off).
(() => {
  const NV = (window.NV = window.NV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const KEY = 'nashoba.muted', LEVEL = 0.8;

  const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

  // Where am I? Exposure, forest, surface and distances to things that make a noise, looked up a few times a second.
  function createPlace(world, engine, models, site) {
    const { W, D, heights, cls, trees, heightAt } = engine, deep = !!(world.bowls && world.bowls.length), CELL = 6, nx = Math.ceil(W / CELL), nz = Math.ceil(D / CELL), head = new Int32Array(nx * nz).fill(-1), next = new Int32Array(trees.length / 5);
    for (let i = 0; i < next.length; i++) { const k = clamp(trees[i * 5 + 2] / CELL | 0, 0, nz - 1) * nx + clamp(trees[i * 5] / CELL | 0, 0, nx - 1); next[i] = head[k]; head[k] = i; }
    let low = 1e9, high = -1e9; for (let i = 0; i < heights.length; i += 37) { const h = heights[i]; if (h < low) low = h; if (h > high) high = h; }
    const at = (x, z) => cls[clamp(Math.round(z), 0, D - 1) * W + clamp(Math.round(x), 0, W - 1)];
    const ring = []; for (const [r, n] of [[5, 5], [14, 7], [27, 8]]) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + r; ring.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const xy = (q) => (Array.isArray(q) ? (q.length > 2 ? [q[0], q[2]] : q) : [q.x, q.z]);
    const roads = []; for (const r of world.roads || []) if (/^(motorway|trunk|primary)$/.test(r.kind)) for (let i = 1; i < r.pts.length; i++) roads.push([...r.pts[i - 1], ...r.pts[i]]);
    const guns = (Array.isArray(models && models.guns) ? models.guns : []).map(xy).filter((q) => isFinite(q[0]) && isFinite(q[1]));
    const inns = (site.bases || []).map(xy); for (const b of world.buildings || []) if (/lodge/i.test(b.name || '')) inns.push([b.pts.reduce((a, q) => a + q[0], 0) / b.pts.length, b.pts.reduce((a, q) => a + q[1], 0) / b.pts.length]);
    const stations = []; for (const l of world.lifts || []) if (l.type === 'chair_lift') for (const q of [l.pts[0], l.pts[l.pts.length - 1]]) stations.push({ x: q[0], z: q[1], lift: l.name, detachable: !!((site.lifts || {})[l.name] || {}).detachable });
    // chairs change speed where the grip opens and closes: those spots clack each time one goes through
    const grips = [];
    for (const cp of (models && models.chairPaths) || []) if (cp.detachable && NV.liftMotion) {
      const mo = NV.liftMotion(cp), o = {}; let top = 0; for (let d = 0; d < mo.len; d += 4) top = Math.max(top, mo.speedAt(d));
      if (!mo.nextChair) continue; let was = mo.speedAt(mo.len - 0.5) > top * 0.6; for (let d = 0.5; d < mo.len; d += 1) { const fast = mo.speedAt(d) > top * 0.6; if (fast !== was) { mo.pose(d, o); grips.push({ mo, d, x: o.x, z: o.z, fast }); } was = fast; }
    }
    const nearest = (list, x, z, far) => { let m = far; for (const q of list) m = Math.min(m, Math.hypot(q[0] - x, q[1] - z)); return m; };
    const P = { low, high, stations, grips, forest: 0, expo: 0, soft: 0, groomed: 0, steep: 0, lodge: 0, road: 0, guns: 0,
      look(eye, feet) {
        const x = eye.x, z = eye.z, g = heightAt(x, z), up = (eye.y || g) - g; let wood = 0, count = 0;
        for (const q of ring) if (at(x + q[0], z + q[1]) === 1) wood += 1 / ring.length;
        const cx = x / CELL | 0, cz = z / CELL | 0; for (let j = Math.max(0, cz - 2); j <= Math.min(nz - 1, cz + 2); j++) for (let i = Math.max(0, cx - 2); i <= Math.min(nx - 1, cx + 2); i++) for (let k = head[j * nx + i]; k >= 0; k = next[k]) count++;
        P.forest = clamp((0.55 * wood + 0.45 * Math.min(1, count / 7)) * smooth(17, 5, up), 0, 1);
        P.expo = clamp(smooth(0.12, 0.92, (g + up - low) / Math.max(1, high - low)) * (1 - 0.8 * P.forest) + 0.012 * clamp(up - 2, 0, 14), 0, 1);
        const f = (feet && feet[0]) || eye, fx = f.x || x, fz = f.z || z, c = at(fx, fz);
        P.soft = c === 1 ? 1 : c === 0 ? (deep ? 0.88 : 0.35) : 0; P.groomed = c === 5 ? 1 : 0;
        P.steep = P.soft === 1 ? 0 : smooth(0.4, 0.68, Math.hypot(heightAt(fx + 3, fz) - heightAt(fx - 3, fz), heightAt(fx, fz + 3) - heightAt(fx, fz - 3)) / 6) * smooth(0.25, 0.6, (g - low) / Math.max(1, high - low));
        if (deep) { P.steep = c === 7 ? 1 : P.steep * 0.25; P.alt = smooth(2850, 3340, eye.y || g); if (P.docks) { let m = 99; for (const q of P.docks) m = Math.min(m, Math.hypot(q[0] - x, q[1] - z)); P.dock = 1 / (1 + Math.pow(m / 14, 2)); } }
        P.lodge = smooth(75, 12, nearest(inns, x, z, 99) + Math.max(0, up - 4));
        P.guns = smooth(48, 4, nearest(guns, x, z, 60));
        let rd = 420; for (const s of roads) { const dx = s[2] - s[0], dz = s[3] - s[1], k = clamp(((x - s[0]) * dx + (z - s[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1); rd = Math.min(rd, Math.hypot(x - s[0] - dx * k, z - s[1] - dz * k)); }
        P.road = smooth(400, 25, rd) * smooth(90, 25, g - low) * (1 - 0.5 * P.forest);
      },
      // the closest tree passed between two positions: { d, side } or null
      passed(x0, z0, x1, z1) {
        const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz), cx = x1 / CELL | 0, cz = z1 / CELL | 0; let best = null; if (l < 0.02 || l > 5) return best;
        for (let j = Math.max(0, cz - 1); j <= Math.min(nz - 1, cz + 1); j++) for (let i = Math.max(0, cx - 1); i <= Math.min(nx - 1, cx + 1); i++) for (let k = head[j * nx + i]; k >= 0; k = next[k]) {
          const tx = trees[k * 5], tz = trees[k * 5 + 2], a = ((tx - x0) * dx + (tz - z0) * dz) / l; if (a <= 0 || a > l) continue; // came abeam during this frame
          const side = (dx * (tz - z0) - dz * (tx - x0)) / l, d = Math.abs(side); if (d < 4.5 && (!best || d < best.d)) best = { d, side: Math.sign(side) };
        }
        return best;
      } };
    return P;
  }

  // everything is optional. test = { ctx (an OfflineAudioContext), seed } renders the same sound every time
  NV.createAudio = (world, engine, models, test) => {
    let ctx = null, broken = false, muted = false, g = null, noise = null, idle = 0, time = 0, bar = 0, stepSide = 1, gust = 0.5, gustTo = 0.5;
    let place = null, mix = null, tram = null, room = 0, near2 = 0, tramV = 0, tickT = 0, env = 0, blow = 0.4, blowTo = 0.4, hush = 0, stationAt = 0, last = null, lineV = 0, gripped = 2, gripWait = 0, whoosh = 0, bird = 25, clink = 3, car = 0, carTo = 0, seed = ((test && test.seed) || 1) >>> 0, folk = null, demoTill = 0;
    const rnd = test ? () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } : Math.random;
    const live = () => !!test || ctx.state === 'running';
    try { muted = localStorage.getItem(KEY) === '1'; } catch (_) { /* storage blocked */ }
    const guard = (fn) => (...a) => { if (broken) return undefined; try { return fn(...a); } catch (e) { broken = true; try { if (ctx) ctx.close(); } catch (_) { /* already closed */ } console.warn('Sound is off:', e.message || e); return undefined; } };

    // ---- building blocks
    function makeNoise() { // six seconds of softened noise whose end is blended into its start, so the loop has no seam
      const n = Math.floor(ctx.sampleRate * 6), f = Math.floor(ctx.sampleRate * 0.25), raw = new Float32Array(n + f), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
      let a = 0, b = 0;
      for (let i = 0; i < n + f; i++) { const w = rnd() * 2 - 1; a = 0.985 * a + 0.12 * w; b = 0.8 * b + 0.25 * w; raw[i] = (a + b + w * 0.25) * 0.5; }
      for (let i = 0; i < n; i++) { const k = i < f ? i / f : 1; d[i] = raw[i] * Math.sqrt(k) + (k < 1 ? raw[n + i] * Math.sqrt(1 - k) : 0); }
      return buf;
    }
    // filters and panners follow their (already smoothed) controls once per 3 ms block instead of once per sample: same sound, a fraction of the work
    const calm = (n) => { for (const k of ['frequency', 'Q', 'gain', 'detune', 'pan']) if (n[k] instanceof AudioParam) try { n[k].automationRate = 'k-rate'; } catch (_) { /* older browser */ } return n; };
    function node(type, props) { const n = ctx['create' + type](); if (type === 'BiquadFilter' || type === 'StereoPanner') calm(n); for (const k in props) { if (n[k] instanceof AudioParam) n[k].value = props[k]; else n[k] = props[k]; } return n; }
    function chain(...n) { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; }
    const panner = (pan) => (ctx.createStereoPanner ? node('StereoPanner', { pan }) : ctx.createGain());
    function hiss(rate, ...filters) { // a looping noise voice, silent until its gain is raised
      const src = node('BufferSource', { buffer: noise, loop: true, playbackRate: rate }), gain = node('Gain', { gain: 0 }), pan = panner(0);
      chain(src, ...filters, gain, pan, g.master); src.start(0, rate * 2.3 % 5);
      return { src, gain, pan, filters };
    }
    // move a parameter without zipper noise, and leave it alone when it is already there
    const goal = new WeakMap();
    function to(param, v, tau) {
      const was = goal.get(param); if (was !== undefined && Math.abs(v - was) <= Math.max(1e-4, Math.abs(was) * 0.015)) return;
      goal.set(param, v); param.setTargetAtTime(v, ctx.currentTime, tau || 0.08);
    }
    const rest = {}; // rest[name]: undefined = in use, a number = clock time to unplug it, true = unplugged
    function level(name, v, tau) { // set a voice's gain; one that has been silent for a while is unplugged so it costs nothing
      const h = g[name]; if (v < 0.0003) v = 0;
      if (v) { if (rest[name] === true) h.pan.connect(g.master); rest[name] = undefined; } else if (rest[name] === undefined) rest[name] = time + 0.4 + tau * 9; else if (rest[name] !== true && time > rest[name]) { h.pan.disconnect(); rest[name] = true; }
      to(h.gain.gain, v, tau);
    }
    function envelope(at, attack, peak, decay) {
      const e = node('Gain', { gain: 0 }); e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(peak, at + attack); e.gain.setTargetAtTime(0, at + attack, decay / 4); return e;
    }
    function burst(delay, type, freq, q, peak, decay, pan) { // a puff of filtered noise
      const at = ctx.currentTime + 0.005 + delay, src = node('BufferSource', { buffer: noise }), f = node('BiquadFilter', { type, frequency: freq, Q: q });
      chain(src, f, envelope(at, 0.004, peak, decay), panner(pan || 0), g.master);
      src.start(at, rnd() * 5); src.stop(at + decay * 2 + 0.05);
    }
    function tone(delay, from, till, peak, decay, pan, type) { // a struck, falling tone
      const at = ctx.currentTime + 0.005 + delay, o = node('Oscillator', { type: type || 'sine', frequency: from });
      o.frequency.setValueAtTime(from, at); if (till !== from) o.frequency.exponentialRampToValueAtTime(till, at + decay);
      chain(o, envelope(at, 0.003, peak, decay), panner(pan || 0), g.master); o.start(at); o.stop(at + decay * 2 + 0.05);
    }

    function build() {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC && !test) { broken = true; return; }
      ctx = (test && test.ctx) || new AC({ latencyHint: 'interactive' }); noise = makeNoise(); g = {};
      g.master = node('Gain', { gain: 0 }); g.out = node('Gain', { gain: muted ? 0 : 1 });
      const limit = node('DynamicsCompressor', { threshold: -12, knee: 6, ratio: 16, attack: 0.003, release: 0.2 });
      // the limiter lets the first milliseconds of a hard hit through: round off whatever is left above -5 dBFS, never past -3.5
      const curve = new Float32Array(2049); for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.56 ? a : 0.56 + 0.105 * Math.tanh((a - 0.56) / 0.105)); }
      g.limit = limit; chain(g.master, limit, node('WaveShaper', { curve }), g.out, ctx.destination);
      const bq = (type, frequency, Q) => node('BiquadFilter', { type, frequency, Q: Q || 0.7 });
      g.air = hiss(0.7, bq('lowpass', 420), bq('highpass', 70));                 // the hill, always there
      g.wind = hiss(1, bq('bandpass', 420, 0.55), bq('lowpass', 1500));         // rushing past the ears
      g.whistle = hiss(0.93, bq('bandpass', 1150, 5));                          // only when really moving
      g.glide = hiss(1.13, bq('highpass', 1700), bq('lowpass', 5200));          // ski bases on snow
      g.carve = hiss(1.07, bq('bandpass', 1500, 1.3));                          // a clean edge
      g.skid = hiss(0.87, bq('bandpass', 780, 0.6), bq('highpass', 260));       // scraping sideways
      g.cable = hiss(0.55, bq('lowpass', 150));                                 // rope over the hangers
      g.hum = node('Gain', { gain: 0 }); g.motor = [];
      const low = bq('lowpass', 260);
      for (const [f, v, type] of [[49, 0.5, 'triangle'], [98.6, 0.32, 'sine'], [147.4, 0.16, 'triangle']]) { const o = node('Oscillator', { frequency: f, type }), a = node('Gain', { gain: v }); chain(o, a, low); o.start(); g.motor.push([o, f]); }
      chain(low, g.hum, g.master);
      g.wheels = hiss(0.8, bq('bandpass', 330, 2.5));                           // bullwheel and tires
      try { if (NV.npcVoice) folk = createFolk(NV.npcVoice(ctx, g.master, noise, !!test)); } catch (e) { folk = null; console.warn('Voices are off:', e.message || e); }
      try { buildPlace(bq); } catch (e) { place = null; console.warn('Mountain sounds are off:', e.message || e); }
    }

    function buildPlace(bq) {
      const w = world || NV.world, e = engine || NV.engine; if (!w || !e || !e.heights || !e.cls || !e.trees) return;
      const site = w.site || {}, a = site.audio || {}; if (a.big === false) return;
      let lo = 1e9, hi = -1e9; for (let i = 0; i < e.heights.length; i += 997) { lo = Math.min(lo, e.heights[i]); hi = Math.max(hi, e.heights[i]); }
      if (!a.big && hi - lo < 200) return; // a small hill keeps the plain sound
      const p = createPlace(w, e, models || {}, site); mix = Object.assign({ wind: 1, forest: 1, surface: 1, trees: 1, birds: 1, lodge: 1, road: 1, guns: 1 }, a);
      g.gale = hiss(0.83, bq('bandpass', 360, 0.6), bq('lowpass', 1100));       // open ridge and summit
      g.moan = hiss(0.71, bq('bandpass', 520, 8));                              // the edge of a hard gust
      g.sigh = hiss(0.91, bq('bandpass', 850, 0.6), bq('lowpass', 1800));       // wind up in the crowns
      g.cord = hiss(1.21, bq('bandpass', 1400, 3));                             // groomer ridges under the bases
      g.powder = hiss(0.77, bq('lowpass', 620), bq('highpass', 130));           // soft snow against the shins
      g.pack = hiss(1.27, bq('bandpass', 2100, 1.1), bq('lowpass', 4200));      // wind-packed, scraped-off snow
      g.tyres = hiss(0.67, bq('bandpass', 210, 5));                             // rows of station tyres
      g.murmur = hiss(0.61, bq('bandpass', 430, 1.1), bq('lowpass', 900));      // people behind a door, no words
      g.guns = hiss(1.33, bq('highpass', 2300), bq('lowpass', 6500));
      g.road = hiss(0.49, bq('lowpass', 340), bq('highpass', 70));
      const drive = bq('lowpass', 700); g.whine = node('Gain', { gain: 0 }); g.drive = [];
      for (const [f, v, type] of [[58.5, 0.6, 'triangle'], [117.3, 0.3, 'sine'], [351, 0.05, 'sine']]) { const o = node('Oscillator', { frequency: f, type }), k = node('Gain', { gain: v }); chain(o, k, drive); o.start(); g.drive.push([o, f]); }
      chain(drive, g.whine, g.master);
      for (const n of LAYERS) { g[n].pan.disconnect(); rest[n] = true; }
      place = p; const lift = (w.lifts || []).find((l) => l.type === 'tram'); if (lift) buildTram(bq, lift);
    }
    // the tram and the tunnel: heard only on a mountain that has them
    function buildTram(bq, lift) {
      const M = (models && models.tram) || null; place.docks = [lift.pts[0], lift.pts[lift.pts.length - 1]]; tram = { M, o: {}, near: 0 };
      g.track = hiss(0.43, bq('lowpass', 190), bq('highpass', 38));              // carriage wheels on the track ropes, through the roof
      g.pane = hiss(0.79, bq('bandpass', 480, 0.7), bq('lowpass', 1300));        // wind on the cabin's windows
      g.belt = hiss(0.57, bq('bandpass', 170, 2.2), bq('lowpass', 420));         // rubber over rollers
      const low = bq('lowpass', 520); g.sing = node('Gain', { gain: 0 }); g.singers = [];
      for (const [f, v, type] of [[61.7, 0.5, 'triangle'], [92.6, 0.24, 'sine'], [185.3, 0.1, 'sine'], [247, 0.03, 'triangle']]) { const o = node('Oscillator', { frequency: f, type }), k = node('Gain', { gain: v }); chain(o, k, low); o.start(); g.singers.push([o, f]); }
      chain(low, g.sing, g.master);
      const motor = bq('lowpass', 300); g.roll = node('Gain', { gain: 0 }); for (const [f, v] of [[50, 0.6], [100.4, 0.35], [149.2, 0.1]]) { const o = node('Oscillator', { frequency: f, type: 'triangle' }), k = node('Gain', { gain: v }); chain(o, k, motor); o.start(); } chain(motor, g.roll, g.master);
      // an echo between bare walls: two loops of different length, darker every time round
      g.echo = node('Gain', { gain: 0 }); for (const [t, k, pan] of [[0.083, 0.55, -0.6], [0.127, 0.5, 0.6]]) { const d = ctx.createDelay(0.5); d.delayTime.value = t; const f = bq('lowpass', 1900), b = node('Gain', { gain: k }); chain(g.echo, d, f, b, d); chain(f, panner(pan), g.wet || (g.wet = node('Gain', { gain: 0.7 }))); }
      g.master.connect(g.echo); chain(g.wet, g.limit);
      for (const n of ['track', 'pane', 'belt']) { g[n].pan.disconnect(); rest[n] = true; }
    }
    function chime(k, up) { const n = up ? [659.3, 880] : [880, 659.3]; n.forEach((f, i) => { tone(i * 0.32, f, f, 0.075 * k, 1.1); tone(i * 0.32, f * 2.003, f * 2.003, 0.02 * k, 0.6); tone(i * 0.32, f * 3.01, f * 3.01, 0.007 * k, 0.3); }); }
    function gong(k) { [523.3, 659.3, 784].forEach((f, i) => { tone(i * 0.24, f, f, 0.06 * k, 1.5); tone(i * 0.24, f * 2.004, f * 2.004, 0.014 * k, 0.8); }); } // before it leaves: three soft notes, no voice
    function tower(k) { // eight carriage wheels climb over the saddle, the cabin drops a little and swings
      burst(0, 'lowpass', 210, 0.7, 0.62 * k, 2.2); burst(0.25, 'lowpass', 90, 0.8, 0.6 * k, 1.7); for (let i = 0; i < 16; i++) { const u = i / 15, a = (0.3 + 0.7 * Math.sin(Math.PI * u)) * k; clunk(0.3 * a * (i % 2 ? 0.7 : 1), true, 0.05 + i * 0.085 + 0.012 * rnd()); }
      tone(1.45, 64, 41, 0.3 * k, 0.9); for (let i = 0; i < 3; i++) creak(1.5 + i * (0.75 + 0.2 * rnd()), 0.05 * k * (1 - i * 0.28)); } // and the hanger creaks as it settles
    function creak(at, k) { const f = 300 + 90 * rnd(); for (let i = 0; i < 7; i++) burst(at + i * 0.034 + 0.006 * rnd(), 'bandpass', f * (1 + i * 0.035), 9, k * (1 + 0.5 * Math.sin(i)), 0.045, 0.3); }
    function doors(k) { burst(0, 'highpass', 2600, 0.6, 0.2 * k, 0.35); burst(0.08, 'bandpass', 900, 0.8, 0.14 * k, 0.9); burst(0.95, 'lowpass', 500, 0.7, 0.3 * k, 0.14); clunk(0.4 * k, true, 0.96); }
    function aboard(skier, dt, rate, opts) { // every frame on a mountain with a tram
      const m = skier.mode, inTram = m === 'tram', inTun = m === 'tunnel', E = place, clock = opts && isFinite(opts.t) ? opts.t : null, k = 1 - Math.exp(-dt * 2.5); room += ((inTram ? 0.6 : inTun ? 0.96 : 0) - room) * k;
      let v = 0; if (tram.M && clock !== null) { const q = tram.M.pose(0, clock, tram.o); v = Math.abs(q.v || 0); } tramV += (v - tramV) * k; const riding = inTram && lineV > 0.35 ? 1 : 0; near2 += ((riding ? 1 : 0) - near2) * k;
      const s = clamp(tramV / 10, 0, 1.1), alt = E.alt || 0;
      level('track', near2 * (0.06 + 0.17 * s) * (1 + 0.15 * Math.sin(time * 5.1) * s), 0.2); to(g.track.filters[0].frequency, 110 + 130 * s, 0.3);
      level('pane', near2 * (0.02 + 0.08 * s + 0.08 * alt * blow) * (0.8 + 0.4 * gust), 0.3); to(g.pane.filters[0].frequency, 330 + 300 * s + 160 * blow, 0.4);
      to(g.sing.gain, near2 * 0.034 * Math.pow(s, 0.8), 0.25); for (const [o, f] of g.singers) to(o.frequency, f * (0.55 + 0.5 * s) * (1 + (rate - 1) * 0.03), 0.3); // the haul rope sings with its speed
      to(g.roll.gain, 0.05 * (E.dock || 0) * (1 - near2) * smooth(0, 0.35, s), 0.4); // the machine room, from the platform
      const tun = inTun ? 1 : 0; level('belt', 0.32 * tun * (0.85 + 0.15 * Math.sin(time * 7.3)), 0.3); to(g.echo.gain, tun * 0.75, 0.25);
      if (tun && (tickT -= dt * rate) <= 0) { tickT = 0.4; burst(0, 'lowpass', 300, 0.8, 0.05 + 0.02 * rnd(), 0.05, 0.25 * (rnd() - 0.5)); if (rnd() < 0.07) { const f = 1500 + 900 * rnd(); tone(0.1, f, f * 1.25, 0.018, 0.05, rnd() - 0.5); } } // rollers, now and then a drop of water
    }
    const LAYERS = ['gale', 'moan', 'sigh', 'cord', 'powder', 'pack', 'tyres', 'murmur', 'guns', 'road'];
    function quiet() { if (tram) { for (const n of ['track', 'pane', 'belt']) if (g[n]) level(n, 0, 0.3); for (const n of ['sing', 'roll', 'echo']) if (g[n]) to(g[n].gain, 0, 0.2); }  for (const n of LAYERS) if (g[n]) level(n, 0, 0.3); if (g.whine) to(g.whine.gain, 0, 0.3); to(g.wind.filters[1].frequency, 1500, 0.3); }

    const start = guard(() => {
      if (!ctx) build();
      if (ctx && !test && ctx.state !== 'running' && ctx.state !== 'closed') { idle = 0; const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    });

    // ---- continuous voices, called every frame. skier null = silent; opts.paused = hold; opts.terminals = [[x, z], ...]
    const update = guard((skier, dt, opts) => {
      if (!ctx || !g) return;
      const on = !!skier && !(opts && opts.paused);
      to(g.master.gain, on ? LEVEL : 0, on ? 0.4 : 0.12);
      idle = on ? 0 : idle + dt;
      if (!on) last = null;
      if (test) { if (!on) return; } else if (idle > 2 && ctx.state === 'running' && ctx.currentTime > demoTill) ctx.suspend(); // no reason to keep the sound card busy while flying
      if (!on) return;
      if (!test && ctx.state === 'suspended' && !document.hidden) ctx.resume();
      time += dt;
      const p = skier.pose || {}, eye = skier.eye || {}, v = tram && (skier.mode === 'tram' || skier.mode === 'tunnel') ? 0 : Math.min(Math.max(0, p.speed || 0), place && skier.mode === 'lift' ? 11.5 : 99); // hurrying a 5 m/s lift is not a storm
      const snow = skier.mode === 'ski' && !p.air ? 1 : 0, edge = clamp(p.edge || 0, -1, 1), riding = skier.mode === 'lift' ? 1 : 0, rate = skier.timeScale || 1;
      if (rnd() < dt * 0.5) gustTo = rnd();
      gust += (gustTo - gust) * (1 - Math.exp(-dt * 0.7));

      const was = place, wood = was ? hush * mix.forest : 0; if (was) try { mountain(skier, p, eye, dt, v, snow, edge, riding, rate, opts); if (tram) aboard(skier, dt, rate, opts); } catch (e) { place = null; quiet(); console.warn('Mountain sounds are off:', e.message || e); }
      const E = place, fast = E ? clamp((v - 20) / 10, 0, 1) : 0, s = E ? Math.min(clamp(v / 22, 0, 1.2), 0.91 + 0.24 * fast) : clamp(v / 22, 0, 1.2); // past 20 m/s it deepens more than it shouts
      const shut = tram ? 1 - room : 1; to(g.air.gain.gain, (0.05 + 0.06 * gust + 0.03 * riding) * (1 - 0.35 * wood) * shut, 0.4); to(g.air.filters[0].frequency, (300 + 260 * gust) * (1 - 0.35 * wood), 0.5); to(g.air.pan.pan, (gust - 0.5) * 0.7, 0.6);
      const rush = Math.pow(s, 1.7) * (p.tuck ? 1 + 0.15 * p.tuck : 1);
      to(g.wind.gain.gain, 0.44 * rush * (0.85 + 0.3 * gust), 0.12); to(g.wind.filters[0].frequency, (340 + 620 * s) * (1 - 0.12 * fast), 0.15); if (E) to(g.wind.filters[1].frequency, 1500 * (1 - 0.35 * wood), 0.3);
      level('whistle', 0.1 * (1 - 0.5 * fast) * Math.pow(clamp(s - 0.45, 0, 1), 1.6) + (p.air ? 0.03 * s : 0), 0.2); to(g.whistle.filters[0].frequency, 900 + 500 * s + 160 * gust, 0.3);

      const run = Math.pow(clamp(v / 14, 0, 1), 0.8) * snow;
      const soft = E ? E.softNow * mix.surface : 0;
      level('glide', 0.12 * run * (1 - 0.4 * (p.skid || 0)) * (1 - 0.45 * soft), 0.05); to(g.glide.filters[1].frequency, (2600 + 3600 * clamp(v / 20, 0, 1)) * (1 - 0.42 * soft) * (1 - 0.15 * fast), 0.1);
      const carve = clamp((p.carve || 0) * Math.abs(edge), 0, 1) * run;
      level('carve', 0.3 * carve * (1 - 0.5 * soft), 0.045); to(g.carve.filters[0].frequency, 1050 + 900 * Math.abs(edge) + 500 * clamp(v / 20, 0, 1), 0.06); to(g.carve.pan.pan, edge * 0.45, 0.08);
      const scrape = clamp(Math.max(p.skid || 0, (p.brake || 0) * 0.8, (p.wedge || 0) * 0.45), 0, 1) * Math.sqrt(run);
      const chatter = 1 + 0.22 * Math.sin(time * 61) * scrape; // skis judder when they scrape
      level('skid', 0.46 * scrape * chatter * (1 - 0.35 * soft), 0.022); to(g.skid.filters[0].frequency, 520 + 760 * clamp(v / 16, 0, 1) + 160 * scrape, 0.05); to(g.skid.pan.pan, edge * 0.3, 0.08);

      let near = 0;
      if (E) near = E.fixed; else for (const q of (opts && opts.terminals) || []) near = Math.max(near, 1 / (1 + Math.pow(Math.hypot(q[0] - eye.x, q[1] - eye.z) / 11, 2)));
      near = Math.max(0, near - 0.03);
      const pitch = 1 + (rate - 1) * 0.09;
      to(g.hum.gain, 0.1 * near, 0.15); level('wheels', 0.08 * near, 0.15); for (const [o, f] of g.motor) to(o.frequency, f * pitch, 0.3);
      level('cable', riding * (E && E.riding ? 0.07 : 0.14), 0.25); to(g.cable.filters[0].frequency, 130 + 45 * rate, 0.3);

      if (folk) try { folk.update(skier, eye, dt, opts); } catch (e) { folk = null; console.warn('Voices are off:', e.message || e); }

      const b = p.bar || 0; // safety bar meets its stop at either end
      if ((b >= 0.95 && bar < 0.95) || (b <= 0.05 && bar > 0.05)) clunk(0.5);
      bar = b;
    });

    // ---- the big-mountain layers
    function mountain(skier, p, eye, dt, v, snow, edge, riding, rate, opts) {
      const E = place, day = !(opts && opts.time === 'night'), k = (r) => 1 - Math.exp(-dt * r);
      if ((env -= dt) <= 0) {
        env = 0.16; E.look(eye, skier.feet);
        E.fixed = 0; E.det = 0; const name = riding && skier.liftInfo ? skier.liftInfo.name : ''; E.riding = false;
        for (const q of E.stations) { const d = Math.hypot(q.x - eye.x, q.z - eye.z), n = 1 / (1 + Math.pow(d / (q.detachable ? 14 : 11), 2)), f = q.detachable ? 'det' : 'fixed'; if (n > E[f]) E[f] = n; if (q.detachable && q.lift === name) E.riding = true; }
        if (E.softNow === undefined) { E.softNow = E.soft; E.packNow = E.steep; E.groomNow = E.groomed; E.expoNow = E.expo; hush = E.forest; }
      }
      hush += (E.forest - hush) * k(1.6); E.expoNow += (E.expo - E.expoNow) * k(0.8); E.softNow += (E.soft - E.softNow) * k(5); E.packNow += (E.steep - E.packNow) * k(4); E.groomNow += (E.groomed - E.groomNow) * k(5);

      // gusts come up quickly and die away slowly
      if (rnd() < dt * 0.45) blowTo = Math.pow(rnd(), 1.5); blow += (blowTo - blow) * k(blowTo > blow ? 1.3 : 0.5);
      const x = E.expoNow * mix.wind * (tram ? (1 + 0.3 * (E.alt || 0)) * (1 - 0.75 * room) : 1), clear = tram ? 1 - room : 1;
      level('gale', 0.25 * Math.pow(x, 1.5) * (0.3 + 1.0 * blow), 0.3); to(g.gale.filters[0].frequency, 290 + 290 * blow * E.expoNow, 0.4); to(g.gale.pan.pan, Math.sin(time * 0.23) * 0.45, 0.5);
      level('moan', 0.055 * smooth(0.55, 1, E.expoNow) * mix.wind * blow * blow * (tram ? (1 + 0.8 * (E.alt || 0)) * clear : 1), 0.4); to(g.moan.filters[0].frequency, 430 + 190 * blow, 0.5); to(g.moan.pan.pan, Math.sin(time * 0.31 + 2) * 0.6, 0.5);
      level('sigh', 0.035 * hush * mix.forest * (0.35 + 0.9 * blow) * clear, 0.5); to(g.sigh.pan.pan, Math.sin(time * 0.17 + 1) * 0.5, 0.5);

      // what the bases are running on
      const run = Math.pow(clamp(v / 14, 0, 1), 0.8) * snow * mix.surface, skid = clamp(p.skid || 0, 0, 1);
      level('cord', 0.13 * run * E.groomNow * (1 - E.packNow) * (1 - 0.7 * skid) * (1 - 0.35 * clamp((v - 14) / 16, 0, 1)), 0.08); to(g.cord.filters[0].frequency, 620 + 1000 * clamp(v / 22, 0, 1), 0.12);
      level('powder', (tram ? 0.27 : 0.2) * run * E.softNow * (0.75 + 0.25 * Math.sin(time * 4.3) + 0.3 * Math.max(skid, Math.abs(edge))), 0.07); to(g.powder.pan.pan, edge * 0.25, 0.1);
      level('pack', run * E.packNow * (0.08 + 0.24 * Math.max(skid, 0.5 * Math.abs(edge), 0.8 * (p.brake || 0))) * (1 + 0.2 * Math.sin(time * 47)), 0.03); to(g.pack.pan.pan, edge * 0.35, 0.08);

      // close trees
      if (last && dt > 0 && !riding && v > 6 && mix.trees && (whoosh -= dt) <= 0) {
        const t = E.passed(last.x, last.z, eye.x, eye.z);
        if (t) { const f = smooth(5, 20, v) * (1 - t.d / 5.2) * mix.trees; if (f > 0.04) { whoosh = 0.11; swish(f, v, clamp(t.side * (0.35 + t.d * 0.12), -0.8, 0.8)); } }
      }

      // detachable lifts: the rider's own speed gives the grip away, whatever the lift code calls its stages
      const real = last && dt > 0 ? Math.hypot(eye.x - last.x, eye.y - last.y, eye.z - last.z) / dt / Math.max(1, rate) : 0;
      if (real < 12) lineV += (real - lineV) * k(7); last = last || {}; last.x = eye.x; last.y = eye.y; last.z = eye.z;
      gripWait -= dt;
      if (E.riding && skier.liftInfo && p.sit > 0.5) {
        if (gripped === 0 && lineV > 2.4) { gripped = 1; attach(1); } else if (gripped === 1 && lineV < 3 && (skier.liftInfo.progress || 0) > 0.6) { gripped = 2; detach(1); }
      } else if (!riding) gripped = 0;
      const line = E.riding ? clamp(lineV / 5, 0.15, 1.15) : 0.5, dn = Math.max(0, E.det - 0.03);
      level('tyres', 0.24 * dn, 0.18); to(g.tyres.filters[0].frequency, 130 + 210 * line * (1 + (rate - 1) * 0.04), 0.18);
      to(g.whine.gain, 0.06 * dn, 0.18); for (const [o, f] of g.drive) to(o.frequency, f * (1 + (rate - 1) * 0.06), 0.3);
      const clock = opts && isFinite(opts.t) ? opts.t : null; // other people's chairs going through
      if (dn > 0.05) {
        stationAt -= dt;
        if (clock !== null && E.grips.length) {
          for (const q of E.grips) { const d = Math.hypot(q.x - eye.x, q.z - eye.z); if (d > 45) { q.was = undefined; continue; }
            const id = q.mo.nextChair(q.d, clock).i;
            if (q.was !== undefined && q.was !== id && stationAt <= 0 && !(E.riding && d < 5)) { stationAt = 0.3; clack(1 / (1 + Math.pow(d / 13, 2)), q.fast, q.x - eye.x, q.z - eye.z, eye.yaw || 0); } q.was = id; }
        } else if (stationAt <= 0) { stationAt = 3.4 / rate + 0.1; stepSide = -stepSide; clack(dn, stepSide > 0, 0, 0, 0); }
      }

      // the valley and the base, by day
      const lodge = day ? E.lodge * mix.lodge * clear : 0, talk = 0.55 + 0.25 * Math.sin(time * 11.3 + 2 * Math.sin(time * 1.7)) + 0.2 * Math.sin(time * 17.9 + 3 * Math.sin(time * 0.9));
      level('murmur', 0.05 * lodge * talk * (0.6 + 0.4 * Math.sin(time * 0.47)), 0.05); to(g.murmur.filters[0].frequency, 430 + 130 * Math.sin(time * 2.9) * Math.sin(time * 1.3), 0.1);
      if (lodge > 0.15 && (clink -= dt) <= 0) { clink = 2.5 + 7 * rnd(); const f = 2100 + 1500 * rnd(), q = rnd() * 1.4 - 0.7; tone(0, f, f, 0.012 * lodge, 0.12, q); tone(0.004, f * 2.71, f * 2.71, 0.005 * lodge, 0.07, q); if (rnd() < 0.4) tone(0.11, f * 1.12, f * 1.12, 0.007 * lodge, 0.1, q); }
      level('guns', day ? 0.05 * E.guns * mix.guns : 0, 0.3);
      if (rnd() < dt * 0.09) carTo = rnd() < 0.5 ? 1 : 0; car += (carTo - car) * k(0.35);
      level('road', day ? 0.16 * E.road * mix.road * (0.35 + 0.65 * car) : 0, 0.5);
      if (day && mix.birds && hush > 0.35 && v < 12 && !(E.riding && dn > 0.1)) { if ((bird -= dt) <= 0) { bird = 50 + 110 * rnd(); call(mix.birds); } }
    }
    function swish(f, v, pan) { // air squeezed between you and the trunk
      const at = ctx.currentTime + 0.005, len = clamp(2.6 / v, 0.09, 0.3), src = node('BufferSource', { buffer: noise }), b = node('BiquadFilter', { type: 'bandpass', frequency: 520 + 26 * v, Q: 0.8 }), e = node('Gain', { gain: 0 });
      b.frequency.setValueAtTime(620 + 28 * v, at); b.frequency.exponentialRampToValueAtTime(330 + 10 * v, at + len * 2);
      e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(0.34 * f, at + len * 0.5); e.gain.setTargetAtTime(0, at + len * 0.5, len * 0.4);
      chain(src, b, e, panner(pan), g.master); src.start(at, rnd() * 5); src.stop(at + len * 4.5);
    }
    function clack(n, fast, dx, dz, yaw) { const l = Math.hypot(dx, dz) || 1, pan = clamp((dx * Math.cos(yaw) + dz * Math.sin(yaw)) / l, -1, 1) * 0.6, f = fast ? 1.12 : 0.9; burst(0, 'bandpass', 760 * f, 1.4, 0.13 * n, 0.05, pan); tone(0, 260 * f, 205 * f, 0.07 * n, 0.12, pan); tone(0.05, 690 * f, 684 * f, 0.022 * n, 0.16, pan); burst(0.07, 'lowpass', 420, 0.7, 0.1 * n, 0.12, pan); }
    function attach(k) { if (gripWait > 0) return; gripWait = 2.5; clunk(0.55 * k, true); clunk(0.3 * k, false, 0.07); burst(0.02, 'lowpass', 300, 0.7, 0.26 * k, 0.3); }
    function detach(k) { if (gripWait > 0) return; gripWait = 2.5; clunk(0.4 * k, false); clunk(0.42 * k, true, 0.1); burst(0.05, 'bandpass', 380, 0.9, 0.2 * k, 0.35); }
    function call(k) {
      const pan = rnd() * 1.4 - 0.7;
      if (rnd() < 0.4) { // a raven, a long way off
        const n = 2 + (rnd() * 2 | 0), f = 330 + 60 * rnd();
        for (let i = 0; i < n; i++) { const at = ctx.currentTime + 0.01 + i * 0.52, o = node('Oscillator', { type: 'sawtooth', frequency: f }), r = node('Oscillator', { type: 'triangle', frequency: 62 }), m = node('Gain', { gain: 0.5 }), d = node('Gain', { gain: 0.5 }), b = node('BiquadFilter', { type: 'bandpass', frequency: 1050, Q: 1.6 }), e = node('Gain', { gain: 0 });
          o.frequency.setValueAtTime(f, at); o.frequency.linearRampToValueAtTime(f * 1.1, at + 0.07); o.frequency.linearRampToValueAtTime(f * 0.84, at + 0.26); chain(r, d); d.connect(m.gain);
          e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(0.03 * k, at + 0.04); e.gain.setTargetAtTime(0, at + 0.18, 0.04); chain(o, m, b, e, panner(pan), g.master); for (const q of [o, r]) { q.start(at); q.stop(at + 0.5); } }
      } else { // two thin falling whistles, chickadee-like
        const f = 3650 + 300 * rnd(); [[0, f, 0.36], [0.44, f * 0.85, 0.42]].forEach(([d, h, len]) => { const at = ctx.currentTime + 0.01 + d, o = node('Oscillator', { type: 'sine', frequency: h }), e = node('Gain', { gain: 0 }); o.frequency.setValueAtTime(h, at); o.frequency.linearRampToValueAtTime(h * 0.985, at + len);
          e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(0.011 * k, at + 0.05); e.gain.setValueAtTime(0.011 * k, at + len - 0.1); e.gain.linearRampToValueAtTime(0, at + len); chain(o, e, panner(pan), g.master); o.start(at); o.stop(at + len + 0.05); });
      }
    }

    function clunk(k, low, at = 0) {
      const f = low ? 0.62 : 1;
      tone(at, 210 * f, 165 * f, 0.2 * k, 0.16); tone(at, 545 * f, 540 * f, 0.07 * k, 0.22); tone(at, 1310 * f, 1300 * f, 0.025 * k, 0.16); burst(at, 'bandpass', 900 * f, 1, 0.16 * k, 0.05);
    }
    function crunch(k, pan) { for (let i = 0; i < 4; i++) burst(i * 0.021 + rnd() * 0.008, 'bandpass', 1500 + rnd() * 1500 - i * 220, 1.2, k * (0.26 - i * 0.045), 0.045, pan); burst(0, 'lowpass', 220, 0.7, k * 0.28, 0.07, pan); }

    // ---- other people. Nothing here is heard, or even connected, until there is somebody to hear
    // the player speaks with a middling voice; prio decides who is heard when everybody shouts at once
    const SELF = { kind: 'teen' }, PRIO = { oof: 5, ow: 5, sorry: 3, whoa: 3, hey: 2, wheee: 2, whee: 2, cheer: 1.5, woo: 1.5, laugh: 1, chat: 0, chatter: 0 }, LOUD = { oof: 1, ow: 0.85, whoa: 0.8, wheee: 0.7, whee: 0.7, sorry: 0.7, hey: 0.75, cheer: 0.7, woo: 0.7, laugh: 0.5, chat: 0.42, chatter: 0.42 };
    function createFolk(voice) {
      const says = [], H = { d: 0, pan: 0, gain: 0, low: 0 }, pals = [], best = [], me = { x: 0, y: 0, z: 0, vx: 0, vz: 0, on: false };
      let look = 0, talkAt = 0.8, selfAt = -9, fx = 0, night = false, turn = 0, wasFall = false;
      function hear(x, y, z, ear) { // how something over there reaches the ears
        const dx = x - ear.x, dy = (isFinite(y) ? y : ear.y) - ear.y, dz = z - ear.z, d = Math.hypot(dx, dy, dz), yaw = ear.yaw || 0, r = Math.max(d, 1.6), ahead = (dx * Math.sin(yaw) - dz * Math.cos(yaw)) / r;
        H.d = d; H.pan = clamp((dx * Math.cos(yaw) + dz * Math.sin(yaw)) / r, -1, 1) * 0.75; H.gain = 1 / (1 + Math.pow(d / 5, 1.5)); H.low = 16000 / (1 + d / 22) * (ahead < 0 ? 1 + 0.35 * ahead : 1); return H;
      }
      function speak(kind, who, gain, pan, prio, o) { // six voices at most: the nearest and the most urgent win
        const now = ctx.currentTime, score = prio + clamp(gain, 0, 1); if (gain < 0.004) return null;
        for (let i = says.length - 1; i >= 0; i--) if (says[i].end < now) says.splice(i, 1);
        if (says.length >= 6) { let k = 0; for (let i = 1; i < says.length; i++) if (says[i].score < says[k].score) k = i; if (says[k].score >= score) return null; says[k].h.stop(); says.splice(k, 1); }
        const h = voice.say(kind, who, gain, pan, (++turn * 2654435761) >>> 0, o); if (h) says.push({ h, score, end: h.end, kind }); return h;
      }
      function self(force) { if (time - selfAt < 1.6) return; selfAt = time; speak('oof', SELF, 0.62, 0, 9, { force, delay: 0.1, lowpass: 7000 }); } // out of your own chest, just after theirs
      const byYou = (n) => !!(n && n.fall && n.fall.who === 'player' && !(n.fall.t > 0.6));
      function tick(k, pan) { if (fx > 5 || k < 0.03) return; fx += 1; tone(0, 2350, 2200, 0.035 * k, 0.05, pan); burst(0, 'bandpass', 2900, 2, 0.12 * k, 0.03, pan); }
      const glide = (n) => { // how loud their skis are
        const k = n.sk || {}, v = n.v || 0, run = Math.pow(clamp(v / 14, 0, 1), 0.8);
        return n.air ? 0 : n.mode === 'fall' ? 0.5 * clamp(v / 6, 0, 1) : n.mode === 'ski' ? 0.3 * run + 0.5 * Math.max(k.skid || 0, 0.8 * (k.brake || 0)) * Math.sqrt(run) + 0.24 * (k.wedge || 0) * clamp(v / 3, 0, 1) + 0.25 * (k.carve || 0) * Math.abs(k.edge || 0) * run : 0;
      };
      return { voice,
        event(e, ear) {
          if (!e || !ear || !isFinite(e.x) || !isFinite(e.z)) return;
          const n = e.npc || null, who = (n && n.p && n.p.voice) || (e.voice) || SELF, f = clamp(e.force === undefined ? 0.6 : e.force, 0, 1), h = hear(e.x, e.y, e.z, ear), gain = h.gain, pan = h.pan, o = { force: f, lowpass: h.low, delay: h.d / 343 };
          if (e.type in PRIO) {
            const chat = !PRIO[e.type]; speak(e.type, who, LOUD[e.type] * gain * (chat && night ? 0.6 : 1), pan, PRIO[e.type], o);
            if (e.type === 'oof') { if (gain * f > 0.02) voice.thump(0.75 * f * gain, pan, o); if (e.player || byYou(n)) self(f); }
            return;
          }
          if (fx > 6 || gain < 0.02) return; fx += 1;
          switch (e.type) {
            case 'crash': voice.thump((0.35 + 0.55 * f) * gain, pan, o); burst(o.delay, 'bandpass', 1500, 0.6, (0.12 + 0.3 * f) * gain, 0.32, pan); if (e.player || byYou(n)) self(f); break; // powder flying
            case 'fall': burst(o.delay, 'lowpass', 1300, 0.6, 0.35 * gain, 0.4, pan); break;
            case 'swish': if (!pals.some((q) => q.n === n && n)) burst(o.delay, 'bandpass', 1500, 0.7, 0.3 * gain * (0.4 + 0.6 * f), 0.35, pan); break;
            case 'pole': fx -= 1; tick(gain * (0.5 + 0.5 * f), pan); break;
            case 'load': tone(o.delay, 150, 95, 0.12 * gain, 0.1, pan); burst(o.delay, 'bandpass', 800, 1, 0.12 * gain, 0.06, pan); break; // sitting down on the bench
            case 'unload': burst(o.delay, 'bandpass', 1600, 0.8, 0.14 * gain, 0.18, pan); break;
            default: fx -= 1;
          }
        },
        update(skier, ear, dt, opts) {
          fx = Math.max(0, fx - dt * 14); night = !!opts && opts.time === 'night';
          const crowd = (opts && opts.crowd) || (NV.app && NV.app.crowd), list = (crowd && crowd.level !== 'off' && crowd.list) || null;
          if (!list || !list.length) { for (let i = 0; i < pals.length; i++) level('pal' + i, 0, 0.1); return; }
          const fell = skier.mode === 'fall'; if (fell && !wasFall) for (const n of list) if (byYou(n) && Math.hypot(n.x - ear.x, n.z - ear.z) < 6) { self(n.fall.force || 0.6); break; } wasFall = fell; // however it was reported: you went down together
          if (me.on && dt > 0) { const k = 1 - Math.exp(-dt * 8); me.vx += (clamp((ear.x - me.x) / dt, -40, 40) - me.vx) * k; me.vz += (clamp((ear.z - me.z) / dt, -40, 40) - me.vz) * k; } me.x = ear.x; me.y = ear.y; me.z = ear.z; me.on = true;

          if ((look -= dt) <= 0) { // who is close: three pairs of skis and the people standing about talking
            look = 0.1; best.length = 0; let talk = 0, chosen = null;
            for (let i = 0; i < list.length; i++) {
              const n = list[i], dx = n.x - ear.x, dz = n.z - ear.z, dd = dx * dx + dz * dz; if (dd > 1300 || Math.abs(n.y - ear.y) > 30) continue;
              const m = n.mode;
              if (m === 'ski' || m === 'fall') { const s = glide(n) / (1 + Math.pow(dd / 25, 0.75)); if (s > 0.004) { let k = best.length; while (k > 0 && best[k - 1].s < s) k--; if (k < 3) { best.splice(k, 0, { n, s }); if (best.length > 3) best.length = 3; } } }
              else if (dd < 600 && (m === 'queue' || m === 'stand' || m === 'tram' || m === 'tunnel' || (m === 'lift' && dd < 14))) { const w = (m === 'lift' ? 0.25 : 1) / (1 + dd / 60); talk += w; if (rnd() * talk < w) chosen = n; }
            }
            talkAt -= 0.1 * Math.min(2.2, talk) * (night ? 0.55 : 1);
            if (chosen && talkAt <= 0) { talkAt = 0.9 + 1.5 * rnd(); let busy = 0; for (const q of says) if (q.end > ctx.currentTime && (q.kind === 'chat' || q.kind === 'laugh')) busy++;
              if (busy < 3) { const h = hear(chosen.x, chosen.y + 1.3, chosen.z, ear), k = rnd() < 0.09 ? 'laugh' : 'chat'; speak(k, chosen.p && chosen.p.voice, LOUD[k] * h.gain * (night ? 0.6 : 1), h.pan, 0, { lowpass: Math.min(h.low, 3600) }); } }
            for (const b of best) if (!pals.some((q) => q.n === b.n)) {
              let q = pals.find((c) => !c.n || !best.some((a) => a.n === c.n));
              if (!q && pals.length < 3) { q = { n: null, pole: 0 }; g['pal' + pals.length] = hiss([1.03, 0.89, 1.17][pals.length], node('BiquadFilter', { type: 'bandpass', frequency: 1800, Q: 0.7 }), node('BiquadFilter', { type: 'lowpass', frequency: 6000, Q: 0.7 })); pals.push(q); }
              if (q) { q.n = b.n; q.pole = (b.n.sk && b.n.sk.pole) || 0; }
            }
          }
          for (let i = 0; i < pals.length; i++) {
            const q = pals[i], n = q.n, v = g['pal' + i]; if (!n) continue; const loud = glide(n), h = hear(n.x, n.y, n.z, ear), k = n.sk || {}; if (h.d > 40) { level('pal' + i, 0, 0.08); q.n = null; continue; }
            const ux = (n.x - ear.x) / Math.max(1, h.d), uz = (n.z - ear.z) / Math.max(1, h.d), rx = (n.vx || 0) - me.vx, rz = (n.vz || 0) - me.vz, rel = Math.hypot(rx, rz), bend = clamp(1 - 2.2 * (rx * ux + rz * uz) / 343, 0.82, 1.2); // coming towards you: up a little, going away: down
            const low = Math.max(k.wedge || 0, k.skid || 0, n.mode === 'fall' ? 1 : 0), size = clamp(1.7 / ((n.p && n.p.h) || 1.7), 0.9, 1.5);
            level('pal' + i, 0.75 * loud * h.gain * (1 + 0.8 * smooth(3, 10, rel) * smooth(9, 2, h.d)) * (1 + 0.14 * Math.sin(time * 43 + i * 2) * (k.wedge || 0)), 0.045);
            to(v.src.playbackRate, [1.03, 0.89, 1.17][i] * bend, 0.06); to(v.filters[0].frequency, (2300 + 90 * Math.min(20, n.v || 0) - 1300 * clamp(low, 0, 1)) * Math.sqrt(size) * bend, 0.07); to(v.filters[1].frequency, Math.min(7000, h.low), 0.1); to(v.pan.pan, h.pan, 0.05);
            const pole = k.pole || 0; if (pole > 0 && (q.pole <= 0 || pole < q.pole - 0.5)) tick(h.gain * 0.9, h.pan); q.pole = pole;
          }
        } };
    }
    const crowdHeard = (e, ear) => { if (broken || !ctx || !g || !folk || muted || idle > 0 || !live()) return; try { if (Array.isArray(e)) for (const q of e) folk.event(q, ear); else folk.event(e, ear); } catch (err) { folk = null; console.warn('Voices are off:', err.message || err); } };

    const event = guard((e) => {
      if (!ctx || !g || !live() || !e) return;
      const f = clamp(e.force === undefined ? 0.6 : e.force, 0, 1);
      switch (e.type) {
        case 'step': stepSide = -stepSide; crunch(0.45 + 0.4 * f, stepSide * 0.18); break;
        case 'pole': tone(0, 2350, 2200, 0.028 + 0.03 * f, 0.05, 0.35); burst(0, 'bandpass', 3100, 2, 0.1 + 0.1 * f, 0.03, 0.35); burst(0.02, 'bandpass', 1500, 1, 0.1 * f, 0.05, 0.35); break;
        case 'skate': stepSide = -stepSide; burst(0, 'bandpass', 1300, 0.8, 0.16 + 0.16 * f, 0.22, stepSide * 0.3); break;
        case 'jump': burst(0, 'bandpass', 1100, 0.7, 0.14 + 0.12 * f, 0.1); break;
        case 'land': tone(0, 105, 44, 0.25 + 0.5 * f, 0.17); burst(0, 'lowpass', 750, 0.7, 0.2 + 0.45 * f, 0.13); burst(0.015, 'bandpass', 2300, 0.7, 0.16 * f, 0.18); break;
        case 'fall': tone(0, 85, 42, 0.4, 0.2); burst(0, 'lowpass', 1300, 0.6, 0.4, 0.5); break;
        case 'crash': tone(0, 120, 38, 0.65, 0.26); burst(0, 'lowpass', 1700, 0.6, 0.6, 0.65); clunk(0.5); tone(0.09, 1750, 1720, 0.03, 0.12, -0.4); break;
        case 'load': tone(0, 120, 60, 0.35, 0.14); clunk(0.6); break;
        case 'unload': burst(0, 'bandpass', 1600, 0.8, 0.22, 0.2); clunk(0.3); break;
        case 'attach': case 'grip': if (place && place.riding) { gripped = 1; attach(1); } break;
        case 'detach': if (place && place.riding) { gripped = 2; detach(1); } break;
        case 'tower': if (place && place.riding) { burst(0, 'lowpass', 260, 0.7, 0.3, 0.75); for (let i = 0; i < 8; i++) clunk((i % 2 ? 0.17 : 0.25) * (0.6 + 0.4 * f), true, i * 0.052); break; } // more, smaller wheels at 5 m/s
          burst(0, 'lowpass', 320, 0.7, 0.35, 0.4); for (let i = 0; i < 4; i++) clunk((i % 2 ? 0.32 : 0.45) * (0.6 + 0.4 * f), true, i * 0.085); break; // the grip rolls over each sheave
        case 'tramDoors': if (tram) { doors(f); chime(f, true); } break;
        case 'tramArrive': if (tram) { burst(0, 'lowpass', 240, 0.7, 0.5 * f, 0.8); clunk(0.5 * f, true, 0.12); clunk(0.3 * f, true, 0.55); creak(0.7, 0.04 * f); } break;
        case 'tramDepart': if (tram) { gong(f); clunk(0.45 * f, true, 1.0); burst(1.0, 'lowpass', 180, 0.7, 0.4 * f, 1.4); } break;
        case 'tramTower': if (tram) tower(f); break;
        case 'tunnelIn': if (tram) { burst(0, 'lowpass', 260, 0.7, 0.3 * f, 0.9); clunk(0.25 * f, true, 0.1); } break;
        case 'tunnelOut': if (tram) burst(0, 'bandpass', 700, 0.5, 0.22 * f, 1.3); break;
        case 'skisOn': clunk(0.5); burst(0.004, 'bandpass', 2600, 3, 0.2, 0.03, -0.2); tone(0.26, 1900, 1850, 0.03, 0.05, 0.2); burst(0.26, 'bandpass', 2500, 3, 0.24, 0.03, 0.2); break;
        case 'skisOff': burst(0, 'bandpass', 2100, 3, 0.22, 0.03, -0.2); burst(0.22, 'bandpass', 2000, 3, 0.2, 0.03, 0.2); burst(0.27, 'lowpass', 500, 0.7, 0.2, 0.08); break;
        default:
      }
    });

    return {
      start, update, event,
      crowd: crowdHeard, // (event or events of NV.createCrowd, listener { x, y, z, yaw })
      voiceDemo() { start(); if (!folk) return null; const rows = folk.voice.demo(g.out); demoTill = ctx.currentTime + rows.seconds; return rows; }, // every voice in order, for a listen
      setMuted(m) {
        muted = !!m;
        try { localStorage.setItem(KEY, muted ? '1' : '0'); } catch (_) { /* storage blocked */ }
        guard(() => { if (g) to(g.out.gain, muted ? 0 : 1, 0.04); })();
      },
      get muted() { return muted; },
      get available() { return !broken; },
    };
  };
})();
