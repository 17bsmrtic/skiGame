// Terrain, trees and flight camera. Interim JavaScript version: the Bloodlang module replaces this file and keeps the same interface.
(() => {
  const NV = (window.NV = window.NV || {});
  const S = 2000, clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  async function inflate(b64) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const s = new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  function decodeHeights(raw, [off, len], min, unit) {
    // two byte planes of a 2D second difference, 16-bit wrap-around
    const n = len / 2, out = new Float32Array(n), up = new Int32Array(S);
    for (let z = 0, i = 0; z < S; z++) {
      let run = 0;
      for (let x = 0; x < S; x++, i++) {
        up[x] = (up[x] + (raw[off + i] | (raw[off + n + i] << 8))) & 0xffff; // undo row difference
        run = (run + up[x]) & 0xffff;                                        // undo column difference
        out[i] = min + run * unit;
      }
    }
    return out;
  }

  function createEngine(world, raw) {
    const sec = world.sections;
    const heights = decodeHeights(raw, sec.height, world.minElev, world.unit);
    const cls = raw.slice(sec.cls[0], sec.cls[0] + sec.cls[1]);
    const heightAt = (x, z) => {
      x = clamp(x, 0, S - 1.001); z = clamp(z, 0, S - 1.001);
      const xi = x | 0, zi = z | 0, fx = x - xi, fz = z - zi, i = zi * S + xi;
      const a = heights[i], b = heights[i + 1], c = heights[i + S], d = heights[i + S + 1];
      return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
    };
    const tn = world.treeCount, tr = new Uint16Array(raw.slice(sec.trees[0], sec.trees[0] + sec.trees[1]).buffer);
    const trees = new Float32Array(tn * 5);
    for (let i = 0; i < tn; i++) {
      const x = tr[i * 4] / 32, z = tr[i * 4 + 1] / 32;
      trees.set([x, heightAt(x, z) - 0.15, z, tr[i * 4 + 2] / 100, tr[i * 4 + 3]], i * 5);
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
      camera.x = clamp(camera.x + v[0] * dt, 5, S - 6);
      camera.z = clamp(camera.z + v[2] * dt, 5, S - 6);
      camera.y = clamp(camera.y + v[1] * dt, heightAt(camera.x, camera.z) + 2, 900);
    }
    return { heights, cls, trees, heightAt, gridMesh, camera, step };
  }

  NV.createEngine = createEngine;
  NV.boot = async () => {
    const world = NV.world, raw = await inflate(NV.worldBin);
    NV.worldBin = null;
    return { world, engine: (NV.engine = createEngine(world, raw)) };
  };
})();
