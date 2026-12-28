// All sound is synthesised here with WebAudio: wind, snow, edges, boots and lift machinery. Nothing in this file may ever stop the game.
(() => {
  const NV = (window.NV = window.NV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const KEY = 'nashoba.muted', LEVEL = 0.8;

  NV.createAudio = () => {
    let ctx = null, broken = false, muted = false, g = null, noise = null, idle = 0, time = 0, bar = 0, stepSide = 1, gust = 0.5, gustTo = 0.5;
    try { muted = localStorage.getItem(KEY) === '1'; } catch (_) { /* storage blocked */ }
    const guard = (fn) => (...a) => { if (broken) return undefined; try { return fn(...a); } catch (e) { broken = true; try { if (ctx) ctx.close(); } catch (_) { /* already closed */ } console.warn('Sound is off:', e.message || e); return undefined; } };

    // ---- building blocks
    function makeNoise() { // six seconds of softened noise whose end is blended into its start, so the loop has no seam
      const n = Math.floor(ctx.sampleRate * 6), f = Math.floor(ctx.sampleRate * 0.25), raw = new Float32Array(n + f), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
      let a = 0, b = 0;
      for (let i = 0; i < n + f; i++) { const w = Math.random() * 2 - 1; a = 0.985 * a + 0.12 * w; b = 0.8 * b + 0.25 * w; raw[i] = (a + b + w * 0.25) * 0.5; }
      for (let i = 0; i < n; i++) { const k = i < f ? i / f : 1; d[i] = raw[i] * Math.sqrt(k) + (k < 1 ? raw[n + i] * Math.sqrt(1 - k) : 0); }
      return buf;
    }
    function node(type, props) { const n = ctx['create' + type](); for (const k in props) { if (n[k] instanceof AudioParam) n[k].value = props[k]; else n[k] = props[k]; } return n; }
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
    function envelope(at, attack, peak, decay) {
      const e = node('Gain', { gain: 0 }); e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(peak, at + attack); e.gain.setTargetAtTime(0, at + attack, decay / 4); return e;
    }
    function burst(delay, type, freq, q, peak, decay, pan) { // a puff of filtered noise
      const at = ctx.currentTime + 0.005 + delay, src = node('BufferSource', { buffer: noise }), f = node('BiquadFilter', { type, frequency: freq, Q: q });
      chain(src, f, envelope(at, 0.004, peak, decay), panner(pan || 0), g.master);
      src.start(at, Math.random() * 5); src.stop(at + decay * 2 + 0.05);
    }
    function tone(delay, from, till, peak, decay, pan, type) { // a struck, falling tone
      const at = ctx.currentTime + 0.005 + delay, o = node('Oscillator', { type: type || 'sine', frequency: from });
      o.frequency.setValueAtTime(from, at); if (till !== from) o.frequency.exponentialRampToValueAtTime(till, at + decay);
      chain(o, envelope(at, 0.003, peak, decay), panner(pan || 0), g.master); o.start(at); o.stop(at + decay * 2 + 0.05);
    }

    function build() {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) { broken = true; return; }
      ctx = new AC({ latencyHint: 'interactive' }); noise = makeNoise(); g = {};
      g.master = node('Gain', { gain: 0 }); g.out = node('Gain', { gain: muted ? 0 : 1 });
      const limit = node('DynamicsCompressor', { threshold: -12, knee: 6, ratio: 16, attack: 0.003, release: 0.2 });
      chain(g.master, limit, g.out, ctx.destination);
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
    }

    const start = guard(() => {
      if (!ctx) build();
      if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') { idle = 0; const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    });

    // ---- continuous voices, called every frame. skier null = silent; opts.paused = hold; opts.terminals = [[x, z], ...]
    const update = guard((skier, dt, opts) => {
      if (!ctx || !g) return;
      const on = !!skier && !(opts && opts.paused);
      to(g.master.gain, on ? LEVEL : 0, on ? 0.4 : 0.12);
      idle = on ? 0 : idle + dt;
      if (idle > 2 && ctx.state === 'running') ctx.suspend(); // no reason to keep the sound card busy while flying
      if (!on) return;
      if (ctx.state === 'suspended' && !document.hidden) ctx.resume();
      time += dt;
      const p = skier.pose || {}, eye = skier.eye || {}, v = Math.max(0, p.speed || 0), s = clamp(v / 22, 0, 1.2);
      const snow = skier.mode === 'ski' && !p.air ? 1 : 0, edge = clamp(p.edge || 0, -1, 1), riding = skier.mode === 'lift' ? 1 : 0, rate = skier.timeScale || 1;
      if (Math.random() < dt * 0.5) gustTo = Math.random();
      gust += (gustTo - gust) * (1 - Math.exp(-dt * 0.7));

      to(g.air.gain.gain, 0.05 + 0.06 * gust + 0.03 * riding, 0.4); to(g.air.filters[0].frequency, 300 + 260 * gust, 0.5); to(g.air.pan.pan, (gust - 0.5) * 0.7, 0.6);
      const rush = Math.pow(s, 1.7) * (p.tuck ? 1 + 0.15 * p.tuck : 1);
      to(g.wind.gain.gain, 0.44 * rush * (0.85 + 0.3 * gust), 0.12); to(g.wind.filters[0].frequency, 340 + 620 * s, 0.15);
      to(g.whistle.gain.gain, 0.1 * Math.pow(clamp(s - 0.45, 0, 1), 1.6) + (p.air ? 0.03 * s : 0), 0.2); to(g.whistle.filters[0].frequency, 900 + 500 * s + 160 * gust, 0.3);

      const run = Math.pow(clamp(v / 14, 0, 1), 0.8) * snow;
      to(g.glide.gain.gain, 0.12 * run * (1 - 0.4 * (p.skid || 0)), 0.05); to(g.glide.filters[1].frequency, 2600 + 3600 * clamp(v / 20, 0, 1), 0.1);
      const carve = clamp((p.carve || 0) * Math.abs(edge), 0, 1) * run;
      to(g.carve.gain.gain, 0.3 * carve, 0.045); to(g.carve.filters[0].frequency, 1050 + 900 * Math.abs(edge) + 500 * clamp(v / 20, 0, 1), 0.06); to(g.carve.pan.pan, edge * 0.45, 0.08);
      const scrape = clamp(Math.max(p.skid || 0, (p.brake || 0) * 0.8, (p.wedge || 0) * 0.45), 0, 1) * Math.sqrt(run);
      const chatter = 1 + 0.22 * Math.sin(time * 61) * scrape; // skis judder when they scrape
      to(g.skid.gain.gain, 0.46 * scrape * chatter, 0.022); to(g.skid.filters[0].frequency, 520 + 760 * clamp(v / 16, 0, 1) + 160 * scrape, 0.05); to(g.skid.pan.pan, edge * 0.3, 0.08);

      let near = 0;
      for (const q of (opts && opts.terminals) || []) near = Math.max(near, 1 / (1 + Math.pow(Math.hypot(q[0] - eye.x, q[1] - eye.z) / 11, 2)));
      near = Math.max(0, near - 0.03);
      const pitch = 1 + (rate - 1) * 0.09;
      to(g.hum.gain, 0.1 * near, 0.15); to(g.wheels.gain.gain, 0.08 * near, 0.15); for (const [o, f] of g.motor) to(o.frequency, f * pitch, 0.3);
      to(g.cable.gain.gain, riding * 0.14, 0.25); to(g.cable.filters[0].frequency, 130 + 45 * rate, 0.3);

      const b = p.bar || 0; // safety bar meets its stop at either end
      if ((b >= 0.95 && bar < 0.95) || (b <= 0.05 && bar > 0.05)) clunk(0.5);
      bar = b;
    });

    function clunk(k, low, at = 0) {
      const f = low ? 0.62 : 1;
      tone(at, 210 * f, 165 * f, 0.2 * k, 0.16); tone(at, 545 * f, 540 * f, 0.07 * k, 0.22); tone(at, 1310 * f, 1300 * f, 0.025 * k, 0.16); burst(at, 'bandpass', 900 * f, 1, 0.16 * k, 0.05);
    }
    function crunch(k, pan) { for (let i = 0; i < 4; i++) burst(i * 0.021 + Math.random() * 0.008, 'bandpass', 1500 + Math.random() * 1500 - i * 220, 1.2, k * (0.26 - i * 0.045), 0.045, pan); burst(0, 'lowpass', 220, 0.7, k * 0.28, 0.07, pan); }

    const event = guard((e) => {
      if (!ctx || !g || ctx.state !== 'running' || !e) return;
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
        case 'tower': burst(0, 'lowpass', 320, 0.7, 0.35, 0.4); for (let i = 0; i < 4; i++) clunk((i % 2 ? 0.32 : 0.45) * (0.6 + 0.4 * f), true, i * 0.085); break; // the grip rolls over each sheave
        case 'skisOn': clunk(0.5); burst(0.004, 'bandpass', 2600, 3, 0.2, 0.03, -0.2); tone(0.26, 1900, 1850, 0.03, 0.05, 0.2); burst(0.26, 'bandpass', 2500, 3, 0.24, 0.03, 0.2); break;
        case 'skisOff': burst(0, 'bandpass', 2100, 3, 0.22, 0.03, -0.2); burst(0.22, 'bandpass', 2000, 3, 0.2, 0.03, 0.2); burst(0.27, 'lowpass', 500, 0.7, 0.2, 0.08); break;
        default:
      }
    });

    return {
      start, update, event,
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
