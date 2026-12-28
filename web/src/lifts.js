// Where every chair is at every moment. One closed loop per lift, shared by the renderer, the skier and the sound.
//
// const m = NV.liftMotion(chairPath)   cached per chairPath, so calling it again is free
//   m.n, m.len, m.upLen, m.seats       chairs on the loop, loop length, loop distance where the up side ends (middle of the top bullwheel); 0 = middle of the bottom bullwheel
//   m.period, m.headway                seconds for one lap, seconds between two chairs passing the same spot
//   m.slotAt(i, t)  -> d               loop distance of chair i at clock t; continuous in t apart from the wrap len -> 0, which is the same place
//   m.pose(d, out)  -> {x,y,z,yaw}     grip position; yaw as the camera: forward = (sin yaw, -cos yaw)
//   m.speedAt(d)    -> m/s
//   m.timeTo(d0, d1)                   seconds a chair needs from d0 forward to d1 (0 <= result < period)
//   m.ahead(d, dt)  -> d               where a chair now at d is dt seconds later
//   m.nextChair(d, t) -> {i, wait, t}  soonest chair to reach d: slot, seconds to wait, clock time then
//   m.wheel {upStart, upEnd, downStart, downEnd}   loop distances where the rope leaves the bottom wheel, meets the top wheel, leaves it, comes back
//   m.slow [[a, b] ...]                loop stretches run below line speed (a may be negative: before the wrap); [] on fixed-grip lifts
// chairPath in: {up, down, spacing, speed, seats, detachable, slowSpeed?, station?: [bottom, top] metres of station from wheel to line, radius?}
(() => {
  const NV = (window.NV = window.NV || {});
  const cache = new WeakMap();
  const RAMP = 11; // metres a detachable chair needs to go from line speed to walking pace
  NV.liftMotion = function (cp) {
    let m = cache.get(cp); if (!m) cache.set(cp, (m = make(cp))); return m;
  };

  function make(cp) {
    // ---------- closed polyline
    const P = [], push = (p) => { const q = P[P.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-4) P.push(p); };
    cp.up.forEach(push); const top = P.length - 1; cp.down.forEach(push);
    const a = P[0], b = P[P.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 1e-4) P.push(a); // close it even when the ends do not meet
    const n = P.length, X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n), S = new Float64Array(n);
    for (let i = 0; i < n; i++) { X[i] = P[i][0]; Y[i] = P[i][1]; Z[i] = P[i][2]; if (i) S[i] = S[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1], Z[i] - Z[i - 1]); }
    const len = S[n - 1], upLen = S[top], wrap = (d) => (d %= len) < 0 ? d + len : d;
    const find = new Uint16Array(Math.ceil(len) + 1); for (let i = 0, k = 0; k < find.length; k++) { while (i < n - 2 && S[i + 1] <= k) i++; find[k] = i; } // one bucket per metre
    const at = { x: 0, y: 0, z: 0 };
    function point(d, o) {
      d = wrap(d); let i = find[Math.floor(d)]; while (i < n - 2 && S[i + 1] < d) i++;
      const f = (d - S[i]) / (S[i + 1] - S[i]); o.x = X[i] + (X[i + 1] - X[i]) * f; o.y = Y[i] + (Y[i + 1] - Y[i]) * f; o.z = Z[i] + (Z[i + 1] - Z[i]) * f; return o;
    }
    const pose = (d, o = {}) => { point(d - 1.5, at); const x = at.x, z = at.z; point(d + 1.5, at); o.yaw = Math.atan2(at.x - x, z - at.z); return point(d, o); };

    // ---------- speed along the loop: line speed, easing to walking pace through the stations of a detachable
    const v = cp.speed || 2.3, vs = Math.min(v, cp.slowSpeed || 1.05), half = Math.PI * (cp.radius || 2.3) / 2, st = cp.station || [20, 20], slow = [];
    if (cp.detachable) slow.push([-half - st[0], half + st[0]], [upLen - half - st[1], upLen + half + st[1]]);
    const speedAt = (d) => {
      d = wrap(d);
      for (const [p, q] of slow) for (const e of [d, d - len]) if (e > p && e < q) { const u = Math.min(1, Math.min(e - p, q - e) / Math.min(RAMP, (q - p) / 2 - 1)); return v + (vs - v) * u * u * (3 - 2 * u); }
      return v;
    };
    // Time as a function of distance is stored as straight pieces, fine only where the speed changes; the same pieces answer both ways, so the two are exact inverses.
    const cut = [0, len]; for (const [p, q] of slow) for (let e = p; e <= q + 1e-9; e += (q - p) / Math.ceil((q - p) / 0.1)) cut.push(wrap(e));
    cut.sort((x, y) => x - y); const D = [0]; for (const c of cut) if (c - D[D.length - 1] > 1e-6) D.push(c);
    if (len - D[D.length - 1] < 1e-6) D[D.length - 1] = len;
    const T = new Float64Array(D.length); for (let i = 1; i < D.length; i++) T[i] = T[i - 1] + (D[i] - D[i - 1]) / speedAt((D[i] + D[i - 1]) / 2);
    const period = T[T.length - 1];
    const seek = (A, B, x) => { let l = 0, h = A.length - 1; while (h - l > 1) { const k = (l + h) >> 1; if (A[k] <= x) l = k; else h = k; } return B[l] + ((B[h] - B[l]) * (x - A[l])) / (A[h] - A[l]); };
    const mod = (x, k) => { x %= k; if (x < 0) x += k; return x >= k ? 0 : x; };
    const timeOf = (d) => seek(D, T, wrap(d)), distOf = (t) => seek(T, D, mod(t, period));

    const N = Math.max(1, Math.round(period / ((cp.spacing || 16) / v))), headway = period / N; // even in time
    const m = {
      n: N, len, upLen, seats: cp.seats, period, headway, slow, pose, speedAt, detachable: !!cp.detachable, line: v,
      wheel: { upStart: half, upEnd: upLen - half, downStart: upLen + half, downEnd: len - half },
      slotAt: (i, t) => distOf(t + i * headway),
      timeTo: (d0, d1) => mod(timeOf(d1) - timeOf(d0), period),
      ahead: (d, dt) => distOf(timeOf(d) + dt),
      nextChair(d, t) { const u = mod(timeOf(d) - t, period); let i = Math.floor(u / headway + 1e-9); if (i >= N) i = N - 1; const wait = Math.max(0, u - i * headway); return { i, wait, t: t + wait }; },
    };
    return m;
  }
})();
