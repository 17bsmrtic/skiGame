// Terrain, trees and flight camera. Interim JavaScript version: the Bloodlang module replaces this file and keeps the same interface.
(() => {
  const NV = (window.NV = window.NV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // long jobs stop for breath now and then, so that the page keeps painting and answering
  const nowMs = () => performance.now();
  const yieldNow = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });
  function pacer(ms = 24) { let t = nowMs(); return async () => { if (nowMs() - t > ms) { await yieldNow(); t = nowMs(); } }; }

  function bytesOf(b64) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64);
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  // parts: how many pieces of text, take(i) hands one over (and lets go of it); size: unpacked bytes
  async function inflate(parts, take, size, tell) {
    const out = new Uint8Array(size), z = new DecompressionStream('deflate'), w = z.writable.getWriter(), r = z.readable.getReader(), rest = pacer();
    const feed = (async () => { for (let i = 0; i < parts; i++) { await w.write(bytesOf(take(i))); if (tell) tell((i + 1) / parts); await rest(); } await w.close(); })();
    feed.catch(() => { /* the reader below reports it */ });
    let at = 0; for (;;) { const { done, value } = await r.read(); if (done) break; out.set(value, at); at += value.length; await rest(); }
    await feed; if (at !== size) throw new Error(`The terrain is incomplete: ${at} of ${size} bytes`);
    return out;
  }

  async function decodeHeights(raw, [off, len], min, unit, W) {
    // two byte planes of a 2D second difference, 16-bit wrap-around
    const n = len / 2, out = new Float32Array(n), up = new Int32Array(W), D = n / W, rest = pacer();
    const rows = (z0, z1) => {
      for (let z = z0, i = z0 * W; z < z1; z++) {
        let run = 0;
        for (let x = 0; x < W; x++, i++) {
          up[x] = (up[x] + (raw[off + i] | (raw[off + n + i] << 8))) & 0xffff; // undo row difference
          run = (run + up[x]) & 0xffff;                                        // undo column difference
          out[i] = min + run * unit;
        }
      }
    };
    for (let z = 0; z < D; z += 256) { rows(z, Math.min(D, z + 256)); await rest(); }
    return out;
  }

  // the packed bytes -> plain arrays; nothing here holds on to the bytes afterwards
  async function unpack(world, raw) {
    const sec = world.sections, W = world.W || 2000, rest = pacer(), horizon = {};
    const heights = await decodeHeights(raw, sec.height, world.minElev, world.unit, W), cls = raw.slice(sec.cls[0], sec.cls[0] + sec.cls[1]); await rest();
    const tr = new Uint16Array(raw.slice(sec.trees[0], sec.trees[0] + sec.trees[1]).buffer);
    // real mountains around the map: { mid, far } each { n, x0, z0, cell, h: Float32Array(n*n) } in this map's metres (not at Nashoba)
    for (const [k, g] of Object.entries(world.horizon || {})) horizon[k] = { ...g, h: await decodeHeights(raw, sec[k], g.min, g.unit, g.n) };
    return { heights, cls, tr, horizon: world.horizon ? horizon : null };
  }

  function createEngine(world, { heights, cls, tr, horizon }) {
    const W = world.W || 2000, D = world.D || 2000, Q = world.treeScale || 32;
    const heightAt = (x, z) => {
      x = clamp(x, 0, W - 1.001); z = clamp(z, 0, D - 1.001);
      const xi = x | 0, zi = z | 0, fx = x - xi, fz = z - zi, i = zi * W + xi;
      const a = heights[i], b = heights[i + 1], c = heights[i + W], d = heights[i + W + 1];
      return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
    };
    const tn = world.treeCount;
    const trees = new Float32Array(tn * 5);
    for (let i = 0; i < tn; i++) {
      const x = tr[i * 4] / Q, z = tr[i * 4 + 1] / Q;
      const o = i * 5; trees[o] = x; trees[o + 1] = heightAt(x, z) - 0.15; trees[o + 2] = z; trees[o + 3] = tr[i * 4 + 2] / 100; trees[o + 4] = tr[i * 4 + 3];
    }

    function gridMesh(x0, z0, size, step, skirt) {
      const n = Math.round(size / step), w = n + 1, ring = skirt > 0 ? 4 * n : 0;
      const pos = new Float32Array((w * w + ring) * 3), idx = new Uint32Array(n * n * 6 + ring * 6);
      let p = 0, k = 0;
      for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
        const x = x0 + i * step, z = z0 + j * step;
        pos[p++] = x; pos[p++] = heightAt(x, z); pos[p++] = z;
      }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
      if (ring) {
        const edge = [];
        for (let i = 0; i < n; i++) edge.push(i);
        for (let i = 0; i < n; i++) edge.push(i * w + n);
        for (let i = n; i > 0; i--) edge.push(n * w + i);
        for (let i = n; i > 0; i--) edge.push(i * w);
        const base = w * w;
        edge.forEach((e) => { pos[p++] = pos[e * 3]; pos[p++] = pos[e * 3 + 1] - skirt; pos[p++] = pos[e * 3 + 2]; });
        for (let i = 0; i < ring; i++) {
          const j = (i + 1) % ring, a = edge[i], b = edge[j], c = base + i, d = base + j;
          idx[k++] = a; idx[k++] = b; idx[k++] = c; idx[k++] = b; idx[k++] = d; idx[k++] = c;
        }
      }
      return { pos, idx };
    }

    let peak = 0; for (let i = 0; i < heights.length; i++) if (heights[i] > peak) peak = heights[i];
    const ceiling = peak > 800 ? peak + 900 : 1600; // how high you may fly: the two low mountains keep their old limit
    const camera = { x: 1130, y: 175, z: 760, yaw: -2.25, pitch: -0.2 }, v = [0, 0, 0];
    function step(inp, dt) {
      dt = Math.min(dt, 0.1);
      camera.yaw += inp.dyaw || 0;
      camera.pitch = clamp(camera.pitch + (inp.dpitch || 0), -1.54, 1.54);
      const cy = Math.cos(camera.yaw), sy = Math.sin(camera.yaw), cp = Math.cos(camera.pitch), sp = Math.sin(camera.pitch);
      const f = inp.fwd || 0, r = inp.right || 0, u = inp.up || 0;
      let wx = sy * cp * f + cy * r, wy = sp * f + u, wz = -cy * cp * f + sy * r;
      const l = Math.hypot(wx, wy, wz), s = l > 1 ? inp.speed / l : inp.speed, k = 1 - Math.exp(-dt * 6);
      v[0] += (wx * s - v[0]) * k; v[1] += (wy * s - v[1]) * k; v[2] += (wz * s - v[2]) * k;
      camera.x = clamp(camera.x + v[0] * dt, 5, W - 6);
      camera.z = clamp(camera.z + v[2] * dt, 5, D - 6);
      camera.y = clamp(camera.y + v[1] * dt, heightAt(camera.x, camera.z) + 2, ceiling);
    }
    return { W, D, horizon, heights, cls, trees, heightAt, gridMesh, camera, step };
  }

  // ---------- map data
  // The page puts the code first and the maps last, so the menu shows while maps are still coming in (tools/build.py).
  // NV.expect = { id: { name, parts } } is known at once, in the order of arrival. Each map is a row of text blocks (base64, class "map-id")
  // followed by a script that calls NV.land(id, world). NV.data[id] = { world, bin }: bin is one base64 string, or null when it sits in the blocks.
  const waiting = [], blocks = (id) => (typeof document === 'undefined' ? [] : document.getElementsByClassName('map-' + id));
  let taken = ''; // the mountain in use; the text of the others is let go
  NV.data = NV.data || {};
  const dropText = (id) => { for (const b of [...blocks(id)]) b.remove(); if (NV.data[id]) NV.data[id].bin = null; };
  const wake = () => { for (const f of waiting.splice(0)) f(); };
  NV.land = (id, world, bin) => { NV.data[id] = { world, bin: bin || null }; if (taken && taken !== id) dropText(id); wake(); };
  // has(id): is it here? resolves false once the page has ended without it. tell(0..1): how much of the page up to and including this map is in
  NV.arrived = async (id, tell) => {
    if (NV.data[id]) return true;
    const list = Object.keys(NV.expect || {}), need = list.slice(0, list.indexOf(id) + 1), total = need.reduce((s, k) => s + NV.expect[k].parts, 0);
    let on = true, timer = 0; const ended = () => { on = false; wake(); };
    if (typeof document === 'undefined' || document.readyState !== 'loading') return false;
    document.addEventListener('DOMContentLoaded', ended);
    const look = () => { if (tell && total) tell(Math.min(0.99, need.reduce((s, k) => s + (NV.data[k] ? NV.expect[k].parts : Math.max(0, blocks(k).length - 1)), 0) / total)); };
    look(); timer = setInterval(look, 250);
    while (on && !NV.data[id]) await new Promise((ok) => waiting.push(ok));
    clearInterval(timer); document.removeEventListener('DOMContentLoaded', ended); return !!NV.data[id];
  };
  // one mountain is unpacked per page load. tell(stage, 0..1), stage 'arrive' or 'unpack'
  NV.boot = async (id, tell = () => {}) => {
    if (!(await NV.arrived(id, (q) => tell('arrive', q)))) { const e = new Error(`The map of ${(NV.expect && NV.expect[id] && NV.expect[id].name) || id} is not in this page`); e.missing = true; throw e; }
    taken = id; for (const k of Object.keys(NV.data)) if (k !== id) dropText(k);
    const pack = NV.data[id], world = (NV.world = pack.world), STEP = 1 << 19; // a multiple of 4, so every slice of the text can be read by itself
    const size = Math.max(...Object.values(world.sections).map(([a, n]) => a + n)), text = [...blocks(id)]; let bin = pack.bin; pack.bin = null;
    const raw = bin ? await inflate(Math.ceil(bin.length / STEP), (i) => bin.slice(i * STEP, (i + 1) * STEP), size, (q) => tell('unpack', q * 0.7))
      : await inflate(text.length, (i) => { const s = text[i].textContent; text[i].remove(); text[i] = null; return s; }, size, (q) => tell('unpack', q * 0.7));
    bin = null; world.site = (NV.sites || {})[id] || {};
    const parts = await unpack(world, raw); tell('unpack', 0.95); await yieldNow();
    return { world, engine: (NV.engine = createEngine(world, parts)) };
  };
})();
