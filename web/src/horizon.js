// Real mountains beyond the map edge (Attitash: 60 x 60 km of USGS elevation). Nashoba has no such data: buildHorizon returns null and
// the renderer keeps its own invented ring.
//
// NV.buildHorizon(world, engine) -> null | {
//   v:      Float32Array, stride 11 floats = 44 bytes: x,y,z (0) | nx,ny,nz (12) | forest (24) | alpine, rock, open, tint (28)
//   idx:    Uint32Array, counter-clockwise seen from above, so CULL_FACE BACK is safe; sorted roughly near to far
//   chunks: [{start, count, x, y, z, r}] index ranges with bounding spheres for frustum culling (near bands first), start in indices
//   trees:  Float32Array n*5 (x,y,z,height,type) like engine.trees, 1..430 m outside the map. Coordinates are negative or > W, D
//   far:    distance the camera far plane must reach, stats }
//   forest 0..1 tree cover; alpine 0..1 (up to .22 = rime and snow on trees near treeline, 1 = open wind-packed snow above treeline);
//   rock 0..1 cliffs and bare ledges; open 0..1 valley fields, frozen lakes, road corridor, river bars;
//   tint: under forest 0 = grey-brown hardwood .. 1 = dark conifer; where open 0 = snow field .. 1 = dark river water.
//
// FOR THE RENDERER
// 1. Upload:  attr(0,3,44,0) aPos, attr(1,4,44,12) aN = normal + forest, attr(2,4,44,28) aK = alpine,rock,open,tint.
//    Program: program(NV.buildHorizon.glsl.vs, NV.buildHorizon.glsl.fs); no uniforms besides those of COMMON (uNoise needs mipmaps and REPEAT).
// 2. Far plane: it must reach `far` (47 km). Depth precision depends on the near plane, so 0.2 / 0.5 can stay.
// 3. Haze: the shader calls the shared fog(), which has to be the clear-air version here (about 1/36000 per metre, less for red, more for blue; Mount
//    Washington at 23 km then keeps over half of its own light). Terrain, trees and horizon must share it or the map edge shows as a step in colour.
// 4. FS_SKY paints two invented "far ridges in haze" below d.y = .045. Skip them when a horizon is present.
// 5. The mesh starts exactly on the map's rectangle (0..W, 0..D) at terrain height, with a lip that dips 3 m under the map 8 m inside, so
//    the terrain chunks must END at x = W and z = D (D = 2750 may not be a multiple of the chunk size); a chunk that runs past covers it.
//    inWorld() must be the W x D rectangle; do not sample uBake / uLamp out here. Draw after the terrain, before the sky.
// 6. Trees: put them in the same instance cells as engine.trees; the cell grid must reach 440 m beyond the map on every side. The mesh rises to
//    canopy height from 90 to 320 m out while the trees thin, so no edge of trees is seen. The trees already stand on the unlifted ground.
(() => {
  const NV = (window.NV = window.NV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  const rngOf = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const N = 2048, N1 = N + 1, CELL = 15.625, BUDGET = 84000; // finest grid, its spacing at the map edge, vertex budget (about two triangles each)
  const DROP = 0.87 / (2 * 6371000);                          // earth curvature less refraction, per metre squared: 41 m at Mount Washington

  // Summits that are open rock and snow although they lie below the climatic treeline: x, z, radius, lowest elevation of the ledges
  const BALD = [
    [3362, 4862, 700, 850], [4562, 7112, 800, 720], [4900, 8300, 700, 640], // Moat Mountain: long ledgy ridge, burnt over in the 1800s
    [-1588, 14688, 700, 900],                                              // Mount Chocorua: bare rock cone
    [13188, -1812, 260, 950],                                              // Kearsarge North: fire tower on open ledge
    [14838, -15688, 900, 930], [14162, -17038, 900, 930],                  // South and North Baldface
  ];
  const presidential = (x, z) => smooth(-15500, -17000, z) * smooth(-10500, -8800, x) * smooth(3200, 1200, x); // where treeline is ~1400 m; Carter Dome and Carrigain are wooded to the top

  function noise(seed) { // smooth value noise, 0..1, one unit per lattice cell
    const n = 128, a = new Float32Array(n * n), R = rngOf(seed); for (let i = 0; i < n * n; i++) a[i] = R();
    return (x, z) => { const xf = Math.floor(x), zf = Math.floor(z), xi = xf & 127, zi = zf & 127, x1 = (xi + 1) & 127, z1 = ((zi + 1) & 127) * n; let u = x - xf, v = z - zf; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const p = a[zi * n + xi], q = a[zi * n + x1], r = a[z1 + xi], s = a[z1 + x1]; return p + (q - p) * u + (r - p) * v + (p - q - r + s) * u * v; };
  }

  // the stored grids were blurred slightly before packing: undo that so summits keep their height, and add slopes
  function sharpen(g) {
    const n = g.n, h = g.h, out = new Float32Array(h);
    for (let z = 1; z < n - 1; z++) for (let i = z * n + 1, e = i + n - 2; i < e; i++) out[i] = h[i] - 0.245 * (h[i - 1] + h[i + 1] + h[i - n] + h[i + n] - 4 * h[i]);
    return { n, x0: g.x0, z0: g.z0, cell: g.cell, h: out };
  }
  const at = (g, a, x, z) => { let u = clamp((x - g.x0) / g.cell - 0.5, 0, g.n - 1.001), v = clamp((z - g.z0) / g.cell - 0.5, 0, g.n - 1.001); const xi = u | 0, zi = v | 0, i = zi * g.n + xi; u -= xi; v -= zi; return (a[i] * (1 - u) + a[i + 1] * u) * (1 - v) + (a[i + g.n] * (1 - u) + a[i + g.n + 1] * u) * v; };
  const slope = (g, x, z, o) => { const u = clamp((x - g.x0) / g.cell - 0.5, 1, g.n - 2.001), v = clamp((z - g.z0) / g.cell - 0.5, 1, g.n - 2.001), xi = u | 0, zi = v | 0, fx = u - xi, fz = v - zi, h = g.h, n = g.n, i = zi * n + xi; // central differences, bilinear between cells
    const w0 = (1 - fx) * (1 - fz), w1 = fx * (1 - fz), w2 = (1 - fx) * fz, w3 = fx * fz, k = 0.5 / g.cell;
    o[0] = k * ((h[i + 1] - h[i - 1]) * w0 + (h[i + 2] - h[i]) * w1 + (h[i + n + 1] - h[i + n - 1]) * w2 + (h[i + n + 2] - h[i + n]) * w3);
    o[1] = k * ((h[i + n] - h[i - n]) * w0 + (h[i + n + 1] - h[i - n + 1]) * w1 + (h[i + 2 * n] - h[i]) * w2 + (h[i + 2 * n + 1] - h[i + 1]) * w3); };

  // grid lines: 15.6 m apart across the map and just outside it, stretching to about 46 m at the rim of the data
  function lines(size, lo, hi) {
    const inner = 2 * Math.round(size / CELL / 2), s = (N - inner) / 2, p = new Float64Array(N1);
    for (let i = 0; i <= inner; i++) p[s + i] = (i * size) / inner;
    const k0 = (-lo - CELL * s) / (s * s), k1 = (hi - size - CELL * s) / (s * s);
    for (let i = 1; i <= s; i++) { p[s - i] = -(CELL * i + k0 * i * i); p[s + inner + i] = size + CELL * i + k1 * i * i; }
    return { p, a: s, b: s + inner };
  }

  // Error of leaving a vertex out, as an angle seen from the map; parents always at least as large as their children, so the mesh has no cracks.
  // Then the tolerance that spends the vertex budget.
  function errors(H, C, gx, gz, W, D, xa, xb, za, zb) {
    const E = new Float32Array(N1 * N1), X = gx.p, Z = gz.p, near = (W + D) / 20;
    const off = (p, size) => Float64Array.from(p, (v) => (v < 0 ? -v : v > size ? v - size : 0)), ox = off(X, W), oz = off(Z, D);
    const own = (i, x, z, a, b) => { const dx = ox[x], dz = oz[z]; if (dx + dz === 0) return 0; const e = H[i] - (H[a] + H[b]) * 0.5, c = C[i] - (C[a] + C[b]) * 0.5; return ((e > 0 ? e * 1.7 : -e) + (c < 0 ? -c : c)) / (near + Math.sqrt(dx * dx + dz * dz)); }; // crests count for more than hollows: they are the skyline
    for (let s = 1; s < N; s *= 2) {
      const h = s >> 1, f = s === 1, z0 = f ? za : 0, z1 = f ? zb : N, x0 = f ? xa : 0, x1 = f ? xb : N, up = s * N1, u = h * N1;
      for (let z = z0; z <= z1; z += s) { const odd = (z / s) & 1; for (let x = x0 + (odd ? 0 : s); x <= x1; x += 2 * s) { // midpoints of the edges of squares of side 2s
        const i = z * N1 + x; let e = odd ? own(i, x, z, i - up, i + up) : own(i, x, z, i - s, i + s), q;
        if (h) { if (z > 0) { if (x > 0 && (q = E[i - u - h]) > e) e = q; if (x < N && (q = E[i - u + h]) > e) e = q; } if (z < N) { if (x > 0 && (q = E[i + u - h]) > e) e = q; if (x < N && (q = E[i + u + h]) > e) e = q; } }
        E[i] = e; } }
      if (f) { for (let x = gx.a; x <= gx.b; x++) E[gz.a * N1 + x] = E[gz.b * N1 + x] = 1e9; for (let z = gz.a; z <= gz.b; z++) E[z * N1 + gx.a] = E[z * N1 + gx.b] = 1e9; } // the border keeps every vertex
      for (let z = z0 + s; z < z1; z += 2 * s) for (let x = x0 + s; x < x1; x += 2 * s) { // centres of those squares; the diagonal runs through the centre of the parent square
        const i = z * N1 + x, d = ((((x - s) / (2 * s)) ^ ((z - s) / (2 * s))) & 1) ? up - s : up + s; let e = own(i, x, z, i - d, i + d), q;
        if ((q = E[i - s]) > e) e = q; if ((q = E[i + s]) > e) e = q; if ((q = E[i - up]) > e) e = q; if ((q = E[i + up]) > e) e = q; E[i] = e; }
    }
    const bits = new Int32Array(E.buffer), bins = new Uint32Array(32768); for (let i = 0; i < bits.length; i++) { const b = bits[i]; if (b) bins[b >> 16]++; } // float bits sort like the numbers, 128 bins per octave
    let q = 32767, sum = 0; while (q > 0 && sum + bins[q] < BUDGET) sum += bins[q--]; bits[0] = (q + 1) << 16; const tol = E[0]; E[0] = 0;
    return { E, tol };
  }
  function triangles(E, tol, gx, gz) { // longest-edge bisection from two triangles over the whole square
    const id = new Int32Array(N1 * N1), used = new Int32Array(BUDGET * 1.2), tri = new Uint32Array(BUDGET * 7.5), stack = new Int32Array(600); let nu = 0, n = 0, sp = 12; stack.set([0, 0, N, N, N, 0, N, N, 0, 0, 0, N]); // a, b = ends of the long side, c = right angle
    const vid = (i) => { if (!id[i]) { used[nu++] = i; id[i] = nu; } return id[i] - 1; };
    while (sp) {
      const cz = stack[--sp], cx = stack[--sp], bz = stack[--sp], bx = stack[--sp], az = stack[--sp], ax = stack[--sp], mx = (ax + bx) >> 1, mz = (az + bz) >> 1;
      if (Math.abs(ax - cx) + Math.abs(az - cz) > 1 && E[mz * N1 + mx] > tol) { stack[sp++] = cx; stack[sp++] = cz; stack[sp++] = ax; stack[sp++] = az; stack[sp++] = mx; stack[sp++] = mz; stack[sp++] = bx; stack[sp++] = bz; stack[sp++] = cx; stack[sp++] = cz; stack[sp++] = mx; stack[sp++] = mz; continue; }
      const sx = (ax + bx + cx) / 3, sz = (az + bz + cz) / 3; if (sx > gx.a && sx < gx.b && sz > gz.a && sz < gz.b) continue; // the map itself
      const a = vid(az * N1 + ax), b = vid(bz * N1 + bx), c = vid(cz * N1 + cx), ccw = (bz - az) * (cx - ax) - (bx - ax) * (cz - az) > 0;
      tri[n++] = a; tri[n++] = ccw ? b : c; tri[n++] = ccw ? c : b;
    }
    return { id, used: used.subarray(0, nu), tri, nt0: n };
  }

  // High mountains of the west (maps that start above 1500 m): treeline near 3150 m, avalanche paths, sunny slopes half bare, a wide dry valley.
  const drain = (g) => { let r; do r = g.next(); while (!r.done); return r.value; };
  NV.buildHorizon = (world, engine) => drain(NV.buildHorizon.steps(world, engine));
  NV.buildHorizon.steps = function* (world, engine) { // yields between pieces of work
    if (!engine.horizon) return null;
    const HIGH = (world.minElev || 0) > 1500;
    const W = engine.W, D = engine.D, cls = engine.cls, mid = sharpen(engine.horizon.mid), far = sharpen(engine.horizon.far), ext = (g) => g.n * g.cell;
    const n1 = noise(41), n2 = noise(77), sl = [0, 0];
    const outD = (x, z) => { const a = x < 0 ? -x : x > W ? x - W : 0, b = z < 0 ? -z : z > D ? z - D : 0; return Math.sqrt(a * a + b * b); };
    const mx1 = mid.x0 + ext(mid), mz1 = mid.z0 + ext(mid), midW = (x, z) => clamp((Math.min(x - mid.x0, mx1 - x, z - mid.z0, mz1 - z) - 60) / 600, 0, 1); // 1 = fine grid, fading to the coarse one near its rim
    // step between the 1 m survey and the 15 m grid along the border, closed over the first 200 m
    const seam = (x, z, d) => { const u = clamp(x, 0, W), v = clamp(z, 0, D); return (engine.heightAt(u, v) - at(mid, mid.h, u, v)) * (1 - smooth(0, 200, d)); };
    const ground = (x, z) => { const m = midW(x, z), d = outD(x, z); return (m > 0 ? at(mid, mid.h, x, z) * m : 0) + (m < 1 ? at(far, far.h, x, z) * (1 - m) : 0) + (d < 200 ? seam(x, z, d) : 0); };

    // ---------- clearings on the fine grid: river, road and railway from the map data, plus invented fields on the flat valley floor
    const mn = mid.n, open = new Float32Array(mn * mn), water = new Float32Array(mn * mn);
    for (let z = 1; z < mn - 1; z++) for (let x = 1; x < mn - 1; x++) {
      const i = z * mn + x, h = mid.h[i]; if (h > 225) continue;
      const a = mid.h[i + 1] - mid.h[i - 1], b = mid.h[i + mn] - mid.h[i - mn], s = Math.sqrt(a * a + b * b) / 30; if (s > 0.06) continue;
      open[i] = smooth(0.6, 0.68, n1(x / 17, z / 13) * 0.75 + n2(x / 5, z / 5) * 0.25) * (1 - smooth(0.03, 0.06, s)) * (1 - smooth(200, 225, h));
    }
    const stamp = (pts, R, f) => { const q = Math.ceil(R / mid.cell); let last = -1; for (let k = 1; k < pts.length; k++) { const [ax, az] = pts[k - 1], [bx, bz] = pts[k], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1, m = Math.max(1, Math.ceil(Math.sqrt(l2) / 30));
      for (let j = 0; j <= m; j++) { const cx = ((ax + (dx * j) / m - mid.x0) / mid.cell) | 0, cz = ((az + (dz * j) / m - mid.z0) / mid.cell) | 0; if (cz * mn + cx === last) continue; last = cz * mn + cx;
        for (let z = Math.max(0, cz - q); z <= Math.min(mn - 1, cz + q); z++) for (let x = Math.max(0, cx - q); x <= Math.min(mn - 1, cx + q); x++) { const px = mid.x0 + (x + 0.5) * mid.cell, pz = mid.z0 + (z + 0.5) * mid.cell, t = clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1), d = Math.hypot(px - ax - dx * t, pz - az - dz * t); if (d < R) f(z * mn + x, d, x, z); } } } };
    for (const s of world.streams || []) if (s.kind === 'river') stamp(s.pts, 85, (i, d, x, z) => { open[i] = Math.max(open[i], 1 - smooth(24, 46, d - 34 * n2(x / 7, z / 7))); water[i] = Math.max(water[i], 1 - smooth(13, 36, d)); });
    for (const r of world.roads || []) if (r.kind === 'primary') stamp(r.pts, 24, (i, d) => { open[i] = Math.max(open[i], 0.85 * (1 - smooth(9, 22, d))); });
    for (const r of world.rails || []) stamp(r.pts, 20, (i, d) => { open[i] = Math.max(open[i], 0.6 * (1 - smooth(6, 18, d))); });
    // a field that meets the map's edge carries on a little way outside
    const rim = (x, z) => { const u = clamp(x, 0, W - 1) | 0, v = clamp(z, 0, D - 1) | 0, ax = x < 0 || x > W; let c = 0; for (let k = -3; k <= 3; k++) { const a = ax ? u : clamp(u + k * 7, 0, W - 1), b = ax ? clamp(v + k * 7, 0, D - 1) : v; if (cls[b * W + a] !== 1) c++; } return smooth(0.45, 0.9, c / 7); };
    const openAt = (x, z, d) => { const m = midW(x, z); let o = m > 0 ? at(mid, open, x, z) * m : 0;
      if (m < 1) { slope(far, x, z, sl); const s = Math.hypot(sl[0], sl[1]), h = at(far, far.h, x, z); o += (1 - m) * Math.max(s < 0.0035 ? 1 - smooth(0.0015, 0.0035, s) : 0, h < 230 ? smooth(0.6, 0.68, n1(x / 255 + 7, z / 195 + 3) * 0.75 + n2(x / 75, z / 75) * 0.25) * (1 - smooth(0.03, 0.06, s)) * (1 - smooth(200, 230, h)) : 0); } // dead flat = a lake
      return d < 90 ? Math.max(o, rim(x, z) * (1 - smooth(25, 90, d))) : o; };

    yield;
    // ---------- sample the grid (one row at a time, weights shared per column)
    const gx = lines(W, far.x0, far.x0 + ext(far)), gz = lines(D, far.z0, far.z0 + ext(far)), X = gx.p, Z = gz.p, H = new Float32Array(N1 * N1);
    const col = (g) => { const i = new Int32Array(N1), f = new Float32Array(N1); for (let x = 0; x < N1; x++) { const u = clamp((X[x] - g.x0) / g.cell - 0.5, 0, g.n - 1.001); i[x] = u | 0; f[x] = u - i[x]; } return { i, f }; }, cf = col(far), cm = col(mid);
    // the finest lines (odd numbers) only matter where the 15 m data is: outside this window they are skipped
    const win = (p, a, b) => { let i = 0, j = N; while (p[i] < a) i++; while (p[j] > b) j--; return [i & ~1, Math.min(N, (j + 1) & ~1)]; }, [xa, xb] = win(X, mid.x0, mx1), [za, zb] = win(Z, mid.z0, mz1);
    for (let z = 0; z < N1; z++) {
      const zin = z >= za && z <= zb; if (z & 1 && !zin) continue;
      const row = (g) => { const v = clamp((Z[z] - g.z0) / g.cell - 0.5, 0, g.n - 1.001); return [(v | 0) * g.n, v - (v | 0)]; }, [r, v] = row(far), [r2, v2] = row(mid), inZ = Z[z] > mid.z0 + 60 && Z[z] < mz1 - 60, h = far.h, k = mid.h;
      for (let x = 0; x < N1; x += zin && x >= xa && x < xb ? 1 : 2) {
        const o = z * N1 + x; let m = 0, y = 0; if (inZ && X[x] > mid.x0 + 60 && X[x] < mx1 - 60) m = midW(X[x], Z[z]);
        if (m < 1) { const i = r + cf.i[x], f = cf.f[x], a = h[i] + (h[i + 1] - h[i]) * f, b = h[i + far.n] + (h[i + far.n + 1] - h[i + far.n]) * f; y = (a + (b - a) * v) * (1 - m); }
        if (m > 0) { const i = r2 + cm.i[x], f = cm.f[x], a = k[i] + (k[i + 1] - k[i]) * f, b = k[i + mn] + (k[i + mn + 1] - k[i + mn]) * f; y += (a + (b - a) * v2) * m; }
        H[o] = y;
      }
    }
    const nr = Math.ceil(200 / CELL) + 1; // seam correction
    for (let z = gz.a - nr; z <= gz.b + nr; z++) for (let x = gx.a - nr; x <= gx.b + nr; x++) { if (x > gx.a && x < gx.b && z > gz.a && z < gz.b) continue; const d = outD(X[x], Z[z]); if (d < 200) H[z * N1 + x] += seam(X[x], Z[z], d); }
    // cover as a height-like quantity, so that field and river edges near the map also get vertices
    const C = new Float32Array(N1 * N1); for (let z = za; z <= zb; z++) for (let x = xa; x <= xb; x++) { const m = midW(X[x], Z[z]); if (m > 0) C[z * N1 + x] = at(mid, open, X[x], Z[z]) * 7 * m; }

    yield; const { E, tol } = errors(H, C, gx, gz, W, D, xa, xb, za, zb);

    yield;
    // ---------- triangles
    const { id, used, tri, nt0 } = triangles(E, tol, gx, gz);
    const lip = 2 * (gx.b - gx.a + gz.b - gz.a), nv = used.length + lip, v = new Float32Array(nv * 11);
    // how thick the forest is, 0..1: thickest on shaded slopes, cut by avalanche paths, thin above 3000 m, scrub oak instead of trees below 2000 m
    const woods = (x, z, h, gx, gz) => { const g = Math.hypot(gx, gz), north = clamp(gz * 1.1 - gx * 0.25, -0.8, 0.8), line = 3140 + (n1(x / 310, z / 310) - 0.5) * 190 + (n2(x / 90, z / 90) - 0.5) * 80;
      const path = smooth(0.62, 0.74, n1(x / 170 + 11 + z / 900, z / 520 - x / 1500)) * smooth(0.3, 0.55, g); // slides run down the steep ones
      return smooth(0.30, 0.54, n1(x / 420 + 31, z / 420) * 0.55 + n2(x / 120, z / 120) * 0.45 + north * 0.34) * (1 - smooth(line - 230, line + 10, h)) * smooth(1800, 2200, h + north * 350) * (1 - smooth(0.95, 1.25, g)) * (1 - 0.85 * path); };
    const coverHigh = (x, z, h, d, o) => { const g = Math.hypot(sl[0], sl[1]), m = midW(x, z), rock = smooth(lerp(0.62, 0.92, m), lerp(1.0, 1.4, m), g), flat = (1 - smooth(0.03, 0.09, g)) * (1 - smooth(1560, 1800, h)), f = woods(x, z, h, sl[0], sl[1]);
      v[o + 6] = f * (1 - flat) * (1 - rock); v[o + 7] = smooth(2950, 3250, h + (n1(x / 310, z / 310) - 0.5) * 150); v[o + 8] = rock; v[o + 9] = Math.max(flat, d < 300 ? openAt(x, z, 1e3) : 0); // valley floor; the road
      v[o + 10] = flat > 0.5 ? (g < 0.004 && h < 1374 ? 1 : 0) : clamp(0.75 + 0.5 * (n1(x / 420 + 31, z / 420) - 0.5) + clamp(sl[1], -0.4, 0.3), 0.15, 1); }; // Utah Lake; share of conifers, aspen on sunny sides
    const cover = (x, z, h, d, o) => { // o: gradient in, attributes at o+6..10 of v
      const g = Math.hypot(sl[0], sl[1]), m = midW(x, z), p = presidential(x, z), wob = (n1(x / 310, z / 310) - 0.5) * 130 + (n2(x / 90, z / 90) - 0.5) * 60 + clamp(sl[1] * 90, -45, 45); // trees climb higher on south slopes
      const line = lerp(1640, 1390, p); let alp = smooth(line - 90, line + 60, h + wob), rock = smooth(lerp(0.85, 1.0, m), lerp(1.25, 1.55, m), g) * 0.9, bald = 0;
      for (const [bx, bz, r, lo] of BALD) { const q = Math.hypot(x - bx, z - bz); if (q < r) bald = Math.max(bald, (1 - smooth(r * 0.35, r, q)) * smooth(lo - 20, lo + 90, h + wob) * smooth(0.15, 0.6, n2(x / 85 + 5, z / 85))); }
      rock = Math.max(rock, bald * smooth(0.35, 0.75, n2(x / 60 + 9, z / 60) * 0.6 + g * 0.7)) * (1 - 0.75 * alp); // the ravine headwalls hold snow
      const op = openAt(x, z, d) * (1 - alp), rime = 0.07 * smooth(400, 680, h + wob * 0.5) + 0.15 * smooth(800, 1300, h + wob);
      v[o + 6] = (1 - alp) * (1 - op) * (1 - rock) * (1 - bald * 0.7); v[o + 7] = Math.max(alp, rime, bald * 0.5 * (1 - rock)); v[o + 8] = rock; v[o + 9] = op;
      const north = clamp(-sl[1] * 0.9, -0.25, 0.25), con = clamp(smooth(480, 820, h + wob * 1.6 + north * 500) * 0.65 + smooth(0.55, 0.8, n1(x / 420 + 31, z / 420)) * 0.45 + 0.32 + (n2(x / 130, z / 130) - 0.5) * 0.3, 0, 1); // spruce and fir high up, hardwoods on the middle slopes, pine and hemlock stands low down
      const wt = m > 0 ? at(mid, water, x, z) * m : 0; v[o + 10] = op > 0.5 ? Math.max(wt, con * (1 - smooth(0.5, 0.8, op))) : con;
    };
    const coverOf = HIGH ? coverHigh : cover, vertex = (o, x, z, h, lift) => {
      const d = outD(x, z), m = midW(x, z); let a = 0, b = 0; if (m > 0) { slope(mid, x, z, sl); a = sl[0] * m; b = sl[1] * m; } if (m < 1) { slope(far, x, z, sl); a += sl[0] * (1 - m); b += sl[1] * (1 - m); } sl[0] = a; sl[1] = b;
      const l = 1 / Math.sqrt(1 + a * a + b * b); v[o + 3] = -a * l; v[o + 4] = l; v[o + 5] = -b * l; coverOf(x, z, h, d, o); sl[0] = a; sl[1] = b;
      v[o] = x; v[o + 1] = h - DROP * d * d + (lift ? smooth(90, 320, d) * v[o + 6] * (h > 600 ? 6.5 : 9.5) : 0); v[o + 2] = z;
      v[o + 6] *= lerp(HIGH ? 0.25 : 0.42, 1, smooth(30, 300, d + (n2(x / 60, z / 60) - 0.5) * 90)); // among the real trees the ground shows snow, like the forest floor inside the map
    };
    yield; for (let i = 0; i < used.length; i++) { const k = used[i], x = k % N1; vertex(i * 11, X[x], Z[(k - x) / N1], H[k], true); }
    // lip under the map
    const loop = []; for (let x = gx.a; x < gx.b; x++) loop.push([x, gz.a]); for (let z = gz.a; z < gz.b; z++) loop.push([gx.b, z]); for (let x = gx.b; x > gx.a; x--) loop.push([x, gz.b]); for (let z = gz.b; z > gz.a; z--) loop.push([gx.a, z]);
    loop.forEach(([x, z], i) => { const px = clamp(X[x], 8, W - 8), pz = clamp(Z[z], 8, D - 8), a = id[z * N1 + x] - 1, nx = loop[(i + 1) % lip], b = id[nx[1] * N1 + nx[0]] - 1, c = used.length + i, e = used.length + ((i + 1) % lip); vertex(c * 11, px, pz, engine.heightAt(px, pz) - 3, false); tri.set([a, c, b, b, c, e], nt0 + i * 6); });

    yield;
    // ---------- order near to far in 16 sectors
    const nt = nt0 / 3 + lip * 2, SEC = 16, band = [900, 3500, 11000, 1e9], key = new Uint8Array(nt), cnt = new Uint32Array(band.length * SEC + 1);
    for (let t = 0; t < nt; t++) { const o = tri[t * 3] * 11, x = v[o], z = v[o + 2], d = outD(x, z); let b = 0; while (d > band[b]) b++; key[t] = b * SEC + ((((Math.atan2(x - W / 2, z - D / 2) / Math.PI + 1) * SEC * 0.5) | 0) % SEC); cnt[key[t] + 1]++; }
    for (let i = 1; i < cnt.length; i++) cnt[i] += cnt[i - 1];
    const idx = new Uint32Array(nt * 3), w = cnt.slice(), chunks = []; for (let t = 0; t < nt; t++) { const p = w[key[t]]++ * 3; idx[p] = tri[t * 3]; idx[p + 1] = tri[t * 3 + 1]; idx[p + 2] = tri[t * 3 + 2]; }
    for (let c = 0; c + 1 < cnt.length; c++) { if (cnt[c] === cnt[c + 1]) continue; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = cnt[c] * 3; i < cnt[c + 1] * 3; i++) for (let k = 0; k < 3; k++) { const q = v[idx[i] * 11 + k]; if (q < lo[k]) lo[k] = q; if (q > hi[k]) hi[k] = q; }
      chunks.push({ start: cnt[c] * 3, count: (cnt[c + 1] - cnt[c]) * 3, x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2, r: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 }); }

    // ---------- trees round the edge: as dense as the map's own forest at first, thinning as the lifted canopy takes over
    const R = rngOf(19), trees = [], G = 11.8, B = 430;
    yield;
    if (HIGH) for (let z = -B, q = 9; z < D + B; z += q) for (let x = -B; x < W + B; x += q) { // spruce and fir, aspen on the sunny lower slopes, scrub at treeline
      const px = x + R() * q, pz = z + R() * q, k = R(), r1 = R(), r2 = R(), r3 = R(), d = outD(px, pz); if (d < 2 || d > B) continue;
      const h = ground(px, pz); slope(mid, px, pz, sl); const f = woods(px, pz, h, sl[0], sl[1]), g = Math.hypot(sl[0], sl[1]); if (g > 1.2 || k > (0.035 * (1 - smooth(3150, 3260, h)) + f * 0.9) * lerp(1, 0.22, smooth(140, 340, d)) || openAt(px, pz, 1e3) > 0.3) continue;
      const top = smooth(2980, 3180, h + (r3 - 0.5) * 120), asp = r1 < 0.55 * smooth(0.0, 0.35, -sl[1] + sl[0] * 0.3) * (1 - smooth(2550, 2800, h)), type = asp ? 4 : r2 < top * 0.7 ? 7 : r2 < 0.62 ? 5 : 6;
      trees.push(px, h - 0.25, pz, type === 7 ? 1.6 + 2.4 * r3 : (type === 4 ? 10 : lerp(17, 7, smooth(2500, 3150, h))) * (0.62 + 0.7 * r3), type);
    } else for (let z = -B; z < D + B; z += G) for (let x = -B; x < W + B; x += G) {
      const px = x + R() * G, pz = z + R() * G, k = R(), r1 = R(), r2 = R(), r3 = R(), d = outD(px, pz); if (d < 2 || d > B || k > lerp(1, 0.12, smooth(60, 200, d)) * (1 - smooth(380, B, d) * 0.6)) continue;
      if (openAt(px, pz, d) > 0.25 + r3 * 0.3) continue; // both margins of a clearing are ragged
      const h = ground(px, pz); slope(mid, px, pz, sl); if (Math.hypot(sl[0], sl[1]) > 1.35) continue;
      const con = r1 < clamp((h < 320 ? lerp(0.4, 0.34, smooth(180, 320, h)) : h < 520 ? lerp(0.34, 0.5, smooth(320, 520, h)) : lerp(0.5, 0.88, smooth(520, 720, h))) + (n1(px / 420 + 31, pz / 420) - 0.5) * 0.4, 0.05, 0.97); // same species mix by elevation as inside the map
      const type = con ? (r2 < (h < 330 ? lerp(0.55, 0.2, smooth(200, 330, h)) : 0.2 * (1 - smooth(330, 480, h))) ? 1 : 2) : r2 < lerp(0.18, 0.6, smooth(200, 600, h)) ? 3 : 0;
      const ht = (h < 400 ? lerp(18.5, 17, smooth(180, 400, h)) : h < 600 ? lerp(17, 12.5, smooth(400, 600, h)) : lerp(12.5, 7, smooth(600, 780, h))) * (0.78 + 0.44 * r3) * (type === 1 ? 1.18 : 1);
      trees.push(px, h - 0.25, pz, clamp(ht, 3.5, 28), type);
    }
    return { v, idx, chunks, trees: new Float32Array(trees), stride: 11, far: 47000, ...(HIGH ? { glsl: { vs, fs: fsHigh }, mid: { n: mid.n, x0: mid.x0, z0: mid.z0, size: ext(mid), map: (sun) => reliefMap(mid, sun) } } : null), stats: { vertices: nv, triangles: idx.length / 3, trees: trees.length / 5, tolerance: tol } };
  };

  // ---------- shading, written against COMMON + FRAG of renderer.js. Every pattern is read through uNoise's mip levels, so it melts into its average with
  // distance instead of shimmering; there is no specular, no step() and no hash on world position.
  const vs = `layout(location=0) in vec3 aPos;layout(location=1) in vec4 aN;layout(location=2) in vec4 aK;uniform mat4 uVP;out vec3 vP;out vec4 vN,vK;
void main(){vP=aPos;vN=aN;vK=aK;gl_Position=uVP*vec4(aPos,1.);}`;
  // the Wasatch: the same rock, brush and snow as inside the map (rockAt, brushAt in COMMON of renderer.js)
  const fsHigh = `uniform sampler2D uMid;uniform vec4 uMidR;in vec3 vP;in vec4 vN,vK;out vec4 o;
void main(){
 vec3 V=uCam-vP;float d=length(V);V/=d;vec3 N0=normalize(vN.xyz);vec2 q=vP.xz,mu=(q-uMidR.xy)*uMidR.z,me=.5-abs(mu-.5);float in1=smoothstep(.0,.03,min(me.x,me.y)),sunny=1.,ridge=.5;
 if(in1>0.){vec4 m=texture(uMid,mu);vec2 n=m.rg*2.-1.;N0=normalize(mix(N0,vec3(n.x,sqrt(max(.02,1.-dot(n,n))),n.y),in1));sunny=mix(1.,m.b,in1);ridge=mix(.5,m.a,in1);}
 vec4 n0=texture(uNoise,q/1650.+.21),na=texture(uNoise,q/61.),n1=texture(uNoise,mat2(.80,.60,-.60,.80)*q/430.),n2=texture(uNoise,mat2(.42,-.91,.91,.42)*q/118.+.37),n3=texture(uNoise,mat2(.94,.34,-.34,.94)*q/37.+.71);
 n2=.5+(n2+texture(uNoise,mat2(.17,.985,-.985,.17)*q/191.+.13)-1.)*.72;n3=.5+(n3+texture(uNoise,mat2(.64,-.77,.77,.64)*q/61.+.55)-1.)*.72*mix(1.,.12,smoothstep(700.,2600.,d)); // small patterns repeat: from afar they would stand in rows
 float alp=vK.x,open=vK.z,f=smoothstep(.30,.60,vN.w+((n1.r-.5)*.5+(n2.g-.5)*.6+(n3.r-.5)*.5)*smoothstep(.02,.2,vN.w)*.9)*(1.-smoothstep(.2,.7,open));
 vec3 snow=vec3(.86,.885,.915)*(.955+.09*na.r)*(.97+.06*n3.g);snow*=mix(vec3(1.),vec3(.95,.965,.985),smoothstep(.05,.45,length(N0.xz)));snow*=mix(.86,1.05,smoothstep(.34,.64,ridge));
 // rock where it is steep, most on the ribs, least in the gullies
 vec3 rb;vec4 rc=vec4(0.);float bare=smoothstep(.02,.18,.715-N0.y+(n1.r-.5)*.20+(n2.r-.5)*.22+(n3.g-.5)*.16+(ridge-.5)*.75);bare=max(bare,smoothstep(.45,.9,vK.y+(n2.r-.5)*.6)*.8);
 if(bare>.01){rc=rockAt(vP,N0,d,rb);rc.rgb=mix(rc.rgb,vec3(dot(rc.rgb,vec3(.34)))*vec3(1.04,1.,.95),1.-.75*smoothstep(-200.,300.,q.y)); // grey ribs north of the canyon
  bare*=1.-smoothstep(-.10,.14,rc.a+(N0.y-.60)*.75)*.88;}else rb=vec3(0.);
 float brush=brushAt(N0,vP,n0)*(1.-bare)*(1.-smoothstep(.42,.70,n2.r*.45+n3.g*.25+(1.-ridge)*.42));
 float line=smoothstep(.50,.59,ridge+(n2.g-.5)*.16+(n3.r-.5)*.14)*smoothstep(.36,.58,n1.g*.5+n2.b*.5+.10)*smoothstep(.0,.25,N0.z)*(1.-smoothstep(2950.,3180.,vP.y))*smoothstep(1900.,2300.,vP.y)*(1.-open);f=max(f,line*.88);
 float down=clamp(dot(N0,V),0.,1.),con=smoothstep(.22,.70,vK.w+(n1.g-.5)*.5+(n2.r-.5)*.6);
 vec3 hw=mix(vec3(.21,.185,.16),vec3(.30,.27,.235),n2.b)*(.6+.7*n3.r);hw=mix(hw,snow*.82,.15+.35*down*down);
 vec3 cf=mix(vec3(.026,.040,.034),vec3(.054,.071,.056),n2.b)*(.5+n3.r);cf=mix(cf,snow*.80,(.17+.40*alp)*(.35+1.3*n3.g)+.16*smoothstep(.55,.72,n3.r*.6+n2.g*.4)*down);
 vec3 al=mix(snow,brushCol(n2,n3),brush*.86);al=mix(al,mix(hw,cf,con),f);al=mix(al,rc.rgb,bare*(1.-f*.6));
 // the wide valley: town, dry fields and patches of old snow; the lake
 vec3 val=mix(vec3(.21,.19,.165),vec3(.36,.345,.32),n1.r*.5+n3.r*.5);val=mix(val,vec3(.60,.62,.64),smoothstep(.58,.72,n2.g*.6+n1.g*.4)*.6);val=mix(val,vec3(.24,.29,.34),step(.5,vK.w));al=mix(al,val,smoothstep(.35,.65,open));
 float rough=mix(.18,1.3,max(f,bare*.4));vec3 N=normalize(N0+vec3(n2.b-.5,0.,n2.a-.5)*rough*.7+vec3(n3.b-.5,0.,n3.a-.5)*rough+rb*bare*.6);
 float self=smoothstep(-.06,.16,dot(N0,uSun));
 vec3 c=al*(uSunCol*max(dot(N,uSun),0.)*self*sunny*mix(1.,.78,f)+amb(N)*mix(.98,.80,f)*(.86+.28*ridge));
 c=fog(c,vP);
 // the haze that lies in the Salt Lake Valley in winter, flat on top
 float hz=(1.-smoothstep(1450.,2050.,vP.y))*(1.-exp(-max(d-3500.,0.)/8000.));c=mix(c,mix(fogCol(-V),vec3(dot(uHorizon,vec3(.333)))*1.02,.55),hz*.82);
 o=finish(c,1.);}`;
  const fs = `in vec3 vP;in vec4 vN,vK;out vec4 o;
void main(){
 vec3 V=normalize(uCam-vP),N0=normalize(vN.xyz);
 // four sizes of pattern, each turned a different way so that no grid shows: 200 m stands, 50 m patches, groups of trees, single crowns
 vec2 q=vP.xz;
 vec4 n0=texture(uNoise,q/1650.+.21),n1=texture(uNoise,mat2(.80,.60,-.60,.80)*q/430.),n2=texture(uNoise,mat2(.42,-.91,.91,.42)*q/118.+.37),n3=texture(uNoise,mat2(.94,.34,-.34,.94)*q/37.+.71);
 // a second copy of the small ones at an unrelated size, or the repeats would line up as rows on the hillsides
 n2=.5+(n2+texture(uNoise,mat2(.17,.985,-.985,.17)*q/191.+.13)-1.)*.72;n3=.5+(n3+texture(uNoise,mat2(.64,-.77,.77,.64)*q/61.+.55)-1.)*.72;
 float alp=vK.x,rock=vK.y,open=vK.z;
 // cover, with ragged edges
 float rag=(n1.r-.5)*.5+(n2.g-.5)*.6+(n3.r-.5)*.4;
 float f=smoothstep(.32,.62,vN.w+rag*.75);
 float con=smoothstep(.22,.78,vK.w+(n0.r-.5)*.5+(n1.g-.5)*.6+(n2.r-.5)*.75+(n3.g-.5)*.9);
 // open snow: wind-packed and bright up high, a little duller in the valley
 vec3 snow=mix(vec3(.84,.87,.905),vec3(.93,.945,.965),alp)*(.95+.07*n1.r+.05*n2.g);
 float scour=smoothstep(.56,.8,n1.b*.5+n2.r*.35+n3.g*.15+(1.-N0.y)*.35)*alp;
 snow=mix(snow,vec3(.34,.335,.34),scour*.42);                      // wind-scoured rock and krummholz showing through
 // hardwoods: grey-brown twigs with the snow under them showing when you look down into them; conifers: dark, dusted
 float down=clamp(dot(N0,V),0.,1.);
 vec3 hw=mix(vec3(.150,.124,.112),vec3(.205,.178,.168),n2.b)*(.62+.76*n3.r);hw=mix(hw,snow*.80,(.07+.30*down*down)*smoothstep(.25,.75,n3.b*.35+n2.g*.4+.12));
 vec3 cf=mix(vec3(.040,.058,.046),vec3(.066,.084,.066),n2.b)*(.5+n3.r);cf=mix(cf,snow*.86,(.09+.8*alp)*(.35+1.3*n3.g));
 vec3 wood=mix(hw,cf,con);
 wood=mix(wood,snow*.92,clamp(alp*1.35-.05,0.,.75)*(.5+n2.g));      // rime and snow-loaded trees below treeline
 vec3 al=mix(snow,wood,f);
 // valley: snow fields, dark river between snowy bars
 float river=smoothstep(.30,.60,vK.w+(n3.r-.5)*.3)*smoothstep(.45,.75,open)*(1.-f);
 al=mix(al,vec3(.055,.075,.09),river*.85);
 // cliffs: grey granite with snow on the ledges
 float rk=smoothstep(.22,.62,rock+(n2.r-.5)*.45+(n3.g-.5)*.3);
 vec3 gr=mix(vec3(.17,.165,.165),vec3(.30,.285,.275),n2.a)*(.8+.4*n3.b);gr=mix(gr,snow*.9,smoothstep(.52,.7,n3.r*.5+n2.g*.5)*.65);
 al=mix(al,gr,rk);
 float rough=mix(.20,1.5,max(f,rk));
 vec3 N=normalize(N0+vec3(n2.b-.5,0.,n2.a-.5)*rough*.7+vec3(n3.b-.5,0.,n3.a-.5)*rough);
 float nl=max(dot(N,uSun),0.);
 // the relief shades itself: ground turned from a low sun is in the shadow of its own ridge
 float self=smoothstep(-.06,.16,dot(N0,uSun));
 vec3 c=al*(uSunCol*nl*self*mix(1.,.78,f)+amb(N)*mix(.98,.80,f));
 o=finish(fog(c,vP),1.);}`;
  NV.buildHorizon.glsl = { vs, fs };

  // the 15 m grid as a picture for the shader: normal x and z, sun or shadow of other ridges, ridge or hollow. Finer than the triangles
  function reliefMap(g, sun) {
    const n = g.n, h = g.h, out = new Uint8Array(n * n * 4), byte = (v) => (v < 0 ? 0 : v > 1 ? 255 : v * 255 + 0.5);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const i = z * n + x, l = x ? i - 1 : i, r = x < n - 1 ? i + 1 : i, u = z ? i - n : i, d = z < n - 1 ? i + n : i, a = (h[r] - h[l]) / (2 * g.cell), b = (h[d] - h[u]) / (2 * g.cell), k = 1 / Math.sqrt(1 + a * a + b * b), o = i * 4;
      out[o] = byte(0.5 - a * k * 0.5); out[o + 1] = byte(0.5 - b * k * 0.5); const w = 3, X0 = Math.max(0, x - w), X1 = Math.min(n - 1, x + w), Z0 = Math.max(0, z - w), Z1 = Math.min(n - 1, z + w); out[o + 3] = byte(0.5 + (h[i] - (h[z * n + X0] + h[z * n + X1] + h[Z0 * n + x] + h[Z1 * n + x]) / 4) * 0.022); }
    const ax = Math.abs(sun[0]) >= Math.abs(sun[2]), maj = ax ? sun[0] : sun[2], k = (ax ? sun[2] : sun[0]) / Math.abs(maj), drop = (sun[1] / Math.hypot(sun[0], sun[2])) * Math.sqrt(1 + k * k) * g.cell, L = 2 * n + 8, ray = new Float32Array(L).fill(-1e6), base = k >= 0 ? 2 : n + 4, sM = ax ? 1 : n, sm = ax ? n : 1;
    for (let i = 0; i < n; i++) { const m = maj > 0 ? n - 1 - i : i, sh = Math.round(i * k); for (let j = 0, p = m * sM, q = base + sh; j < n; j++, p += sm, q++) { const y = h[p], u = ray[q] - drop; out[p * 4 + 2] = byte(1 - (u - y + 6) / 18); ray[q] = u > y ? u : y; } }
    return out;
  }
})();
