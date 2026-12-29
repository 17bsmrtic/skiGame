// Voices of the other skiers, synthesised: a pulse train and breath through five moving formants (a small Klatt-style vocal tract), no recordings.
// Every phrase is worked out once into an AudioBuffer in small idle slices, so saying something costs one buffer source.
// NV.npcVoice(ctx, out, noise) -> { say(kind, voice{pitch,kind}, gain, pan, seed, opts), ready, prepare() }     NV.npcVoice.demo(audio) plays all of them in order.
(() => {
  const NV = (window.NV = window.NV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), PI = Math.PI;
  const rng = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

  // f0 = speaking pitch in Hz, tract = how much shorter than a man's (scales the formants), breath = air in the voice, tilt = brightness of the cords in Hz
  const VOICES = {
    deep: { f0: 92, tract: 0.95, breath: 0.05, tilt: 3000 }, man: { f0: 120, tract: 1, breath: 0.06, tilt: 3500 }, teen: { f0: 172, tract: 1.09, breath: 0.07, tilt: 3900 },
    woman: { f0: 208, tract: 1.17, breath: 0.09, tilt: 3800 }, kid: { f0: 290, tract: 1.33, breath: 0.08, tilt: 4600 }, tiny: { f0: 350, tract: 1.44, breath: 0.08, tilt: 5000 },
  };

  // ---- phrases: tracks of [seconds, value]. f0 is a factor on the voice; f1..f3 are a man's formants in Hz; av voice, ah breath, af "f", as "s", pb puff of a "p"
  const TINY = { deep: 1, man: 1, teen: 0.96, woman: 0.98, kid: 0.94, tiny: 0.9 };
  const WORDS = {
    oof(r, v) { // the wind knocked out: a rounded "oo" that drops in pitch and closes into a puff of "f"
      const k = TINY[v] * (0.94 + 0.14 * r()), a = 0.185 * k, z = 0.36 * k, top = 1.5 + 0.2 * r(), one = 325 + 40 * r(), two = 810 + 60 * r();
      return { dur: z, f0: [[0, top * 0.94], [0.025, top], [a * 0.55, top * 0.8], [a + 0.03, top * 0.58]], f1: [[0, one + 30], [a * 0.6, one], [a + 0.02, one - 45]], f2: [[0, two + 70], [a * 0.5, two], [a + 0.02, two - 90]], f3: [[0, 2300], [a, 2200]],
        av: [[0, 0], [0.012, 1], [a * 0.45, 0.9], [a * 0.85, 0.55], [a + 0.025, 0]], ah: [[0, 0.5], [0.03, 0.12], [a * 0.8, 0.3], [a + 0.05, 0.1], [z, 0]], af: [[a * 0.9, 0], [a + 0.025, 1], [a + 0.075, 0.8], [z, 0]] };
    },
    uff(r, v) {
      const k = TINY[v] * (0.95 + 0.1 * r()), a = 0.15 * k, z = 0.32 * k, top = 1.4 + 0.15 * r();
      return { dur: z, f0: [[0, top], [0.03, top], [a + 0.03, top * 0.6]], f1: [[0, 560], [a * 0.6, 590], [a + 0.02, 400]], f2: [[0, 1150], [a * 0.6, 1120], [a + 0.02, 900]], f3: [[0, 2390]],
        av: [[0, 0], [0.012, 1], [a * 0.8, 0.6], [a + 0.025, 0]], ah: [[0, 0.5], [0.03, 0.15], [a, 0.3], [z, 0]], af: [[a * 0.9, 0], [a + 0.025, 1], [a + 0.07, 0.8], [z, 0]] };
    },
    oomph(r, v) { // "oo", hum through closed lips, little pop, puff
      const k = TINY[v] * (0.95 + 0.1 * r()), a = 0.15 * k, m = a + 0.075 * k, p = m + 0.03, z = p + 0.14 * k, top = 1.42 + 0.18 * r();
      return { dur: z, f0: [[0, top], [0.03, top], [m, top * 0.58]], f1: [[0, 400], [a * 0.7, 380], [a + 0.015, 260]], f2: [[0, 920], [a * 0.7, 840], [a + 0.015, 1050]], f3: [[0, 2250]],
        av: [[0, 0], [0.012, 1], [a * 0.8, 0.8], [a + 0.02, 0.3], [m - 0.01, 0.2], [m + 0.01, 0]], ah: [[0, 0.4], [0.03, 0.12], [a, 0.1], [m, 0], [p, 0], [p + 0.008, 0.5], [z, 0]], af: [[p, 0], [p + 0.012, 1], [p + 0.05, 0.7], [z, 0]], pb: [[p - 0.001, 0], [p + 0.001, 1], [p + 0.014, 0]] };
    },
    ow(r, v) { // more surprised than sore
      const k = TINY[v] * (0.95 + 0.1 * r()), z = 0.33 * k, top = 1.5 + 0.15 * r();
      return { dur: z, f0: [[0, top * 0.88], [0.05, top], [z, top * 0.6]], f1: [[0, 700], [z * 0.35, 690], [z * 0.8, 420]], f2: [[0, 1300], [z * 0.35, 1180], [z * 0.8, 820]], f3: [[0, 2450]], av: [[0, 0], [0.015, 1], [z * 0.5, 0.85], [z * 0.85, 0.3], [z, 0]], ah: [[0, 0.3], [0.04, 0.12], [z * 0.8, 0.25], [z, 0]] };
    },
    ugh(r, v) {
      const k = TINY[v] * (0.95 + 0.1 * r()), z = 0.3 * k, top = 1.22 + 0.12 * r();
      return { dur: z, f0: [[0, top], [0.03, top * 1.02], [z, top * 0.6]], f1: [[0, 580], [z * 0.6, 560], [z, 480]], f2: [[0, 1180], [z, 1080]], f3: [[0, 2390]], av: [[0, 0], [0.014, 1], [z * 0.45, 0.8], [z * 0.75, 0.25], [z * 0.9, 0]], ah: [[0, 0.6], [0.04, 0.2], [z * 0.7, 0.55], [z, 0]] };
    },
    whoa(r) {
      const z = 0.6 + 0.12 * r(), top = 1.75 + 0.2 * r();
      return { dur: z, f0: [[0, 1.15], [z * 0.38, top], [z * 0.6, top * 0.92], [z, 0.95]], f1: [[0, 300], [0.07, 330], [0.19, 580], [z * 0.6, 540], [z, 400]], f2: [[0, 620], [0.07, 680], [0.19, 980], [z * 0.6, 900], [z, 780]], f3: [[0, 2250], [0.2, 2400]],
        av: [[0, 0], [0.04, 0.55], [0.15, 1], [z * 0.6, 0.9], [z * 0.88, 0.35], [z, 0]], ah: [[0, 0.1], [z * 0.8, 0.2], [z, 0]] };
    },
    wheee(r) {
      const z = 0.95 + 0.25 * r(), top = 1.95 + 0.2 * r();
      return { dur: z, f0: [[0, 1.25], [0.2, top], [z * 0.6, top * 1.04], [z, 1.3]], vib: 0.022, f1: [[0, 300], [0.18, 310]], f2: [[0, 700], [0.06, 800], [0.19, 2250], [z, 2200]], f3: [[0, 2250], [0.19, 2950]],
        av: [[0, 0], [0.04, 0.5], [0.16, 0.95], [z * 0.7, 0.9], [z, 0]], ah: [[0, 0.3], [0.08, 0.1], [z, 0.15]] };
    },
    sorry(r) { // sing-song and apologetic: s-o-rr-y
      const s = 0.1, z = 0.56 + 0.06 * r(), top = 1.35 + 0.15 * r();
      return { dur: z, f0: [[0, 1.2], [s + 0.06, top], [0.3, top * 0.8], [0.4, top * 0.94], [z, 0.9]], f1: [[0, 500], [s, 560], [s + 0.05, 620], [0.27, 450], [0.33, 400], [0.42, 300]], f2: [[0, 1150], [s, 1050], [s + 0.05, 930], [0.27, 1150], [0.33, 1350], [0.42, 2200]], f3: [[0, 2500], [s + 0.05, 2400], [0.26, 1650], [0.31, 1680], [0.42, 2850]],
        av: [[s, 0], [s + 0.02, 0.95], [0.2, 1], [0.28, 0.65], [0.36, 0.8], [z * 0.85, 0.5], [z, 0]], ah: [[s - 0.02, 0], [s, 0.3], [s + 0.03, 0.1], [z * 0.9, 0.18], [z, 0]], as: [[0, 0], [0.035, 1], [s - 0.02, 0.9], [s + 0.012, 0]] };
    },
    hey(r) {
      const h = 0.06, z = 0.38 + 0.06 * r(), top = 1.5 + 0.2 * r();
      return { dur: z, f0: [[0, 1.2], [h + 0.09, top], [z, 1.0]], f1: [[0, 520], [h + 0.08, 540], [z * 0.8, 340]], f2: [[0, 1750], [h + 0.08, 1840], [z * 0.8, 2200]], f3: [[0, 2550], [z, 2850]], av: [[h - 0.02, 0], [h + 0.015, 0.9], [h + 0.1, 1], [z * 0.75, 0.6], [z, 0]], ah: [[0, 0], [0.025, 1], [h, 0.7], [h + 0.03, 0.1], [z, 0]] };
    },
    cheer(r) { // "woo!"
      const z = 0.5 + 0.12 * r(), top = 2.05 + 0.25 * r();
      return { dur: z, f0: [[0, 1.2], [z * 0.45, top], [z * 0.75, top * 0.97], [z, top * 0.72]], f1: [[0, 290], [0.12, 340]], f2: [[0, 600], [0.1, 720], [0.2, 850], [z, 800]], f3: [[0, 2240]], av: [[0, 0], [0.05, 0.6], [0.15, 1], [z * 0.75, 0.85], [z, 0]], ah: [[0, 0.1], [z * 0.8, 0.15], [z, 0]] };
    },
    laugh(r) { // he-he-he, each one a little lower and quieter
      const n = 4 + (r() * 2 | 0), step = 0.145 + 0.02 * r(), z = n * step + 0.05, o = { dur: z, f0: [], f1: [[0, 560]], f2: [[0, 1450]], f3: [[0, 2500]], av: [[0, 0]], ah: [[0, 0]] };
      for (let i = 0; i < n; i++) { const t = i * step, g = 1 - 0.13 * i, p = (1.62 - 0.12 * i) * (0.97 + 0.06 * r()); o.f0.push([t + 0.045, p * 1.05], [t + step * 0.85, p * 0.9]); o.ah.push([t + 0.005, 0.1], [t + 0.025, 0.7 * g], [t + 0.05, 0.12], [t + step - 0.02, 0.2 * g]); o.av.push([t + 0.03, 0], [t + 0.048, g], [t + 0.085, 0.8 * g], [t + step - 0.01, 0]); }
      o.ah.push([z, 0]); return o;
    },
    chatter(r) { // friendly nothing: syllables from a hat, no words
      const VOWELS = [[640, 1190], [530, 1840], [390, 1990], [570, 840], [440, 1020], [490, 1350], [730, 1090], [310, 2100]], o = { dur: 0, f0: [], f1: [], f2: [], f3: [[0, 2500]], av: [[0, 0]], ah: [[0, 0.08]], as: [[0, 0]] }, n = 6 + (r() * 5 | 0);
      let t = 0.02;
      for (let i = 0; i < n; i++) {
        const V = VOWELS[(r() * VOWELS.length) | 0], c = 0.045 + 0.04 * r(), l = 0.085 + 0.09 * r() + (i === n - 1 ? 0.08 : 0), p = (1.22 - 0.3 * i / n) * (0.9 + 0.24 * r()), lab = r();
        if (r() < 0.22) o.as.push([t, 0], [t + c * 0.4, 0.35], [t + c, 0]);
        o.f1.push([t, 300], [t + c + 0.03, V[0]], [t + c + l, V[0]]); o.f2.push([t, lab < 0.4 ? 900 : lab < 0.75 ? 1700 : 1350], [t + c + 0.035, V[1]], [t + c + l, V[1]]);
        o.av.push([t + c * 0.3, r() < 0.5 ? 0.25 : 0.02], [t + c + 0.015, 0.7 + 0.3 * r()], [t + c + l * 0.7, 0.75], [t + c + l, 0.2]); o.f0.push([t, p], [t + c + l * 0.5, p * (1 + 0.15 * r())]); t += c + l;
        if (r() < 0.12) { o.av.push([t + 0.02, 0], [t + 0.12, 0]); t += 0.12; }
      }
      o.dur = t + 0.05; o.av.push([o.dur, 0]); o.f0.push([o.dur, 0.85]); return o;
    },
  };
  const HOT = { chatter: 0.7 }; // softer than a shout

  const HISS = { oof: 0.21, uff: 0.2, oomph: 0.22, sorry: 0.26, chatter: 0.12 }; // consonant noise against the vowel (0.2 = 14 dB down)
  const strongest = (d, m) => { let sum = 0, top = 0; for (let j = 0; j < d.length; j++) { sum += d[j] * d[j]; if (j >= m) sum -= d[j - m] * d[j - m]; if (sum > top) top = sum; } return top; };

  // ---- the vocal tract. returns { data, step(n) -> true when finished }
  function synth(word, voice, seed, fs, probe) { // probe: a click every 40 ms instead of the voice, to measure the formants (tests)
    const V = VOICES[voice], r = rng(seed), w = WORDS[word](r, voice), n = Math.ceil(w.dur * fs), data = new Float32Array(n), air = new Float32Array(n), HOP = Math.max(16, Math.round(fs * 0.001));
    const at = {}, track = (k, t, none) => { const q = w[k]; if (!q || !q.length) return none; let i = at[k] || 0; while (i < q.length - 1 && q[i + 1][0] <= t) i++; at[k] = i; const a = q[i], b = q[i + 1]; if (!b || t <= a[0]) return a[1]; const x = (t - a[0]) / (b[0] - a[0]); return a[1] + (b[1] - a[1]) * x * x * (3 - 2 * x); };
    const F = 6, A = new Float64Array(F), B = new Float64Array(F), C = new Float64Array(F), y1 = new Float64Array(F), y2 = new Float64Array(F), freq = [0, 0, 0, 3400 * V.tract, 4300 * V.tract, 5600 * V.tract], band = [80, 95, 130, 220, 300, 500];
    const set = (i, f, b) => { f = Math.min(f, fs * 0.46); const e = Math.exp(-PI * b / fs); C[i] = -e * e; B[i] = 2 * e * Math.cos(2 * PI * f / fs); A[i] = 1 - B[i] - C[i]; };
    for (let i = 3; i < F; i++) set(i, freq[i], band[i]);
    const biq = (type, f, q) => { f = Math.min(f, fs * 0.45); const o = 2 * PI * f / fs, c = Math.cos(o), s = Math.sin(o) / (2 * q), a = 1 + s, b = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [s, 0, -s], k = [b[0] / a, b[1] / a, b[2] / a, -2 * c / a, (1 - s) / a]; let u1 = 0, u2 = 0; return (x) => { const y = k[0] * x + u1; u1 = k[1] * x - k[3] * y + u2; u2 = k[2] * x - k[4] * y; return y; }; };
    const fh = biq('hp', 2200, 0.6), fl = biq('lp', 10500, 0.7), sb = biq('bp', 5600 * (0.8 + 0.2 * V.tract), 1.6), pl = biq('lp', 1100, 0.7), dc = biq('hp', 65, 0.7);
    let i = 0, ph = 0, amp = 1, jit = 1, drift = 0, lp = 0, f0 = 0, av = 0, ah = 0, af = 0, as = 0, pb = 0, dv = 0, dh = 0, df = 0, ds = 0, dp = 0, step = 0;
    const tilt = 1 - Math.exp(-2 * PI * V.tilt / fs), OQ = 0.62;
    const pulse = (p) => (p < OQ ? (p / OQ) * (2 - 3 * p / OQ) : 0); // slope of the air flow through the cords; it snaps shut at OQ
    function frame() {
      const t = i / fs, t1 = (i + HOP) / fs; drift += (r() - 0.5) * 0.004 - drift * 0.02;
      f0 = V.f0 * track('f0', t, 1) * (1 + drift + (w.vib || 0) * Math.sin(2 * PI * 5.8 * t)); step = f0 / fs;
      const f1 = Math.max(track('f1', t, 500) * V.tract, f0 * 1.04), loss = track('af', t, 0);
      set(0, f1, band[0] + 90 * loss); set(1, Math.max(f1 + 150, track('f2', t, 1500) * V.tract), band[1] + 60 * loss); set(2, track('f3', t, 2500) * V.tract, band[2]);
      const g = (k) => track(k, t1, 0); dv = (g('av') - av) / HOP; dh = (g('ah') - ah) / HOP; df = (loss - af) / HOP; ds = (g('as') - as) / HOP; dp = (g('pb') - pb) / HOP;
    }
    function finish() { // even loudness: the loudest 30 ms of every phrase is equally strong, and no peak passes 0.9
      const m = Math.round(fs * 0.03); const top = strongest(data, m) || 1e-9; let peak = 1e-9; for (let j = 0; j < n; j++) peak = Math.max(peak, Math.abs(data[j]));
      const q = strongest(air, m); if (q > 1e-6) { const s = HISS[word] * Math.sqrt(top / q); peak = 1e-9; for (let j = 0; j < n; j++) { data[j] += air[j] * s; peak = Math.max(peak, Math.abs(data[j])); } }
      const k = Math.min(0.26 / Math.sqrt(top / m), 0.9 / peak) * (HOT[word] || 1), out = Math.round(fs * 0.012);
      for (let j = 0; j < n; j++) data[j] *= k * Math.min(1, (n - 1 - j) / out);
    }
    return { data, spec: w, step(count) {
      const end = Math.min(n, i + count);
      while (i < end) {
        if (i % HOP === 0) frame();
        av += dv; ah += dh; af += df; as += ds; pb += dp;
        const inc = step * jit; ph += inc;
        if (ph >= 1) { ph -= 1; jit = 1 + (r() - 0.5) * 0.022; amp = 1 + (r() - 0.5) * 0.11; }
        let s = pulse(ph); const d = (ph - OQ) / inc; // round the snap over two samples so it does not alias
        if (d >= 0 && d < 1) s -= 0.5 * (1 - d) * (1 - d); else if (d < 0 && d > -1) s += 0.5 * (1 + d) * (1 + d);
        const white = r() * 2 - 1, open = ph < OQ ? 1 : 0.45;
        lp += tilt * (s * amp - lp);
        let x = probe ? (i % Math.round(fs / 25) ? 0 : 1) : lp * av + white * (ah * 0.17 + av * V.breath) * (av > 0.05 ? open : 1);
        for (let q = 0; q < F; q++) { const y = A[q] * x + B[q] * y1[q] + C[q] * y2[q]; y2[q] = y1[q]; y1[q] = y; x = y; }
        x += white * open * av * V.breath * 0.012; // a trace of air past the teeth
        if (af > 1e-4 || as > 1e-4 || pb > 1e-4) air[i] = fl(fh(white)) * af + sb(white) * as * 1.4 + pl(white) * pb * 3;
        data[i++] = dc(x);
      }
      if (i < n) return false;
      finish(); return true;
    } };
  }

  // body meeting snow: a soft round thump and a puff of powder under it (mixed in by force, so a light bump is all voice)
  function thump(seed, fs) {
    const r = rng(seed), n = Math.round(fs * 0.34), data = new Float32Array(n); let ph = 0, a = 0, b = 0;
    return { data, step() {
      for (let i = 0; i < n; i++) { const t = i / fs, w = r() * 2 - 1; ph += (52 + 88 * Math.exp(-t / 0.028)) / fs; a += 0.06 * (w - a); b += 0.3 * (w - b); const on = Math.min(1, t / 0.004);
        data[i] = on * (0.62 * Math.sin(2 * PI * ph) * Math.exp(-t / 0.055) + 1.1 * a * Math.exp(-t / 0.05) + 0.3 * b * Math.exp(-t / 0.1)) * Math.min(1, (n - 1 - i) / (fs * 0.02)); }
      return true; } };
  }

  // ---- what gets prepared, most wanted first
  const ALL = ['man', 'kid', 'woman', 'teen', 'tiny', 'deep'], BANK = [];
  const add = (word, voices, seed) => { for (const v of voices) BANK.push({ word, voice: v, seed: seed * 977 + BANK.length * 131 + 7, buf: null }); };
  add('oof', ALL, 1); add('oof', ALL, 2); add('uff', ['man', 'woman', 'kid', 'teen'], 3); add('oomph', ['deep', 'man', 'woman', 'kid'], 4); add('ow', ['teen', 'woman', 'tiny'], 5); add('ugh', ['deep', 'man', 'teen'], 6);
  add('whoa', ['man', 'woman', 'kid', 'teen'], 7); add('sorry', ALL, 8); add('hey', ['man', 'woman', 'teen', 'kid'], 9); add('wheee', ['kid', 'tiny'], 10); add('laugh', ['man', 'woman', 'kid', 'teen'], 11); add('cheer', ['teen', 'man', 'woman', 'kid'], 12);
  add('chatter', ['man', 'woman', 'teen', 'kid', 'woman', 'man'], 13);
  const ALIAS = { whee: 'wheee', woo: 'cheer', chat: 'chatter', ouch: 'ow', umph: 'oomph', haha: 'laugh' };
  const KNOCK = ['oof', 'oof', 'oof', 'oof', 'oof', 'uff', 'oomph', 'oomph', 'ow', 'ugh']; // 'oof' said by itself is half the time truly an oof

  const wanted = (v) => { const p = clamp((v && v.pitch) || 1, 0.5, 3), k = v && v.kind; return k === 'kid' ? 118 * p * 1.38 : k === 'f' ? clamp(118 * (0.6 + 0.9 * p), 165, 250) : 118 * p; };
  function classOf(v) { const f = wanted(v), k = v && v.kind; return k === 'kid' ? (f > 322 ? 'tiny' : 'kid') : k === 'f' ? 'woman' : f < 105 ? 'deep' : f < 144 ? 'man' : 'teen'; }
  const NEAR = { deep: ['deep', 'man', 'teen'], man: ['man', 'deep', 'teen'], teen: ['teen', 'man', 'woman'], woman: ['woman', 'teen', 'kid'], kid: ['kid', 'tiny', 'woman'], tiny: ['tiny', 'kid', 'woman'] };

  NV.npcVoice = (ctx, out, noise, lazy) => {
    const fs = ctx.sampleRate > 50000 ? ctx.sampleRate / 2 : ctx.sampleRate, bank = BANK.map((b) => Object.assign({}, b)), thud = [{ thud: 1, seed: 5, buf: null }, { thud: 1, seed: 6, buf: null }], jobs = [...thud, ...bank]; let turn = 0;
    const make = (b) => (b.job = b.job || (b.thud ? thump(b.seed, fs) : synth(b.word, b.voice, b.seed, rate(b))));
    const rate = (b) => (b.word === 'chatter' ? fs / 2 : fs); // a murmur needs no treble
    const keep = (b) => { const d = b.job.data, q = ctx.createBuffer(1, d.length, rate(b)); q.getChannelData(0).set(d); b.buf = q; b.job = null; };
    const whole = (b) => { if (!b.buf) { make(b).step(1e9); keep(b); } return b.buf; };
    // a millisecond or so at a time, whenever the page has a moment
    let at = 0; const later = (fn) => { const w = window; if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 250 }); else setTimeout(fn, 20); };
    function slice() {
      if (ctx.state === 'closed') return;
      const t0 = performance.now(); try { while (at < jobs.length && performance.now() - t0 < 1.5) { const b = jobs[at]; if (b.buf) { at++; continue; } if (make(b).step(1500)) { keep(b); at++; } } } catch (e) { at = jobs.length; console.warn('Voices are off:', e.message || e); }
      if (at < jobs.length) later(slice);
    }
    if (!lazy) later(slice);

    function pick(word, cls, seed) { // the right voice if it is ready, otherwise the closest that is
      for (const c of NEAR[cls]) { const q = bank.filter((b) => b.word === word && b.voice === c && (lazy || b.buf)); if (q.length) return q[seed % q.length]; }
      return null;
    }
    function play(buf, gain, pan, o, rate) {
      const t = ctx.currentTime + 0.004 + (o.delay || 0), src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), e = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain(), len = buf.duration / rate;
      src.buffer = buf; src.playbackRate.value = rate; f.type = 'lowpass'; f.Q.value = 0.5; f.frequency.value = clamp(o.lowpass || 16000, 300, ctx.sampleRate * 0.45); e.gain.value = gain; if (p.pan) p.pan.value = clamp(pan || 0, -1, 1);
      src.connect(f); f.connect(e); e.connect(p); p.connect(o.out || out); src.start(t);
      src.onended = () => p.disconnect();
      return { start: t, end: t + len, stop() { try { e.gain.setTargetAtTime(0, ctx.currentTime, 0.012); src.stop(ctx.currentTime + 0.07); } catch (_) { /* over already */ } } };
    }
    return {
      // opts { force 0..1 (for knocks: louder, a touch higher, more thump), delay s, lowpass Hz, exact (say precisely this word), out }  -> { start, end, stop() } or null when it is not ready yet
      say(kind, voice, gain, pan, seed, opts) {
        const o = opts || {}, r = rng((seed === undefined ? ++turn * 7919 : seed) >>> 0); r(); let word = ALIAS[kind] || kind, force = o.force === undefined ? 0.6 : clamp(o.force, 0, 1);
        const cls = VOICES[voice && voice.kind] ? voice.kind : classOf(voice), knock = word === 'oof', vol = gain === undefined ? 1 : gain;
        if (!WORDS[word]) return null;
        if (knock && !o.exact) word = KNOCK[(r() * KNOCK.length) | 0];
        const b = pick(word, cls, (r() * 64) | 0) || (knock && pick('oof', cls, 0)); if (!b) return null;
        const own = VOICES[voice && voice.kind] ? VOICES[cls].f0 : wanted(voice), rate = clamp(own / VOICES[b.voice].f0, 0.88, 1.14) * (0.975 + 0.05 * r()) * (knock ? 0.97 + 0.07 * force : 1);
        return play(whole(b), vol * (knock ? 0.55 + 0.45 * force : 1), pan, o, rate);
      },
      thump(gain, pan, opts) { const b = thud[turn++ & 1]; return b.buf || lazy ? play(whole(b), gain, pan, opts || {}, 0.92 + 0.16 * ((turn * 0.37) % 1)) : null; },
      // everything once, in order (debug): returns [{ word, voice, at }]
      demo(to, gap) { let t = 0.1; const rows = []; for (const b of bank) { play(whole(b), 0.8, 0, { delay: t, out: to }, 1); rows.push({ word: b.word, voice: b.voice, at: +t.toFixed(2) }); t += b.buf.duration + (gap || 0.25); } rows.seconds = t; return rows; },
      get ready() { return at / jobs.length; }, bank,
    };
  };
  Object.assign(NV.npcVoice, { VOICES, WORDS, BANK, synth, thump, classOf, demo: (audio) => (audio && audio.voiceDemo ? audio.voiceDemo() : null) });
})();
