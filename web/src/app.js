// Interface, input, labels, map and frame loop.
(() => {
  const NV = (window.NV = window.NV || {});
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const FT = 3.28084, MPH = 2.23694, FOV = Math.PI / 3, S = 2000, TAU = Math.PI * 2, HALF_FOV = Math.tan(Math.PI / 6);
  const wrap = (a) => a - TAU * Math.round(a / TAU);
  const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const still = /\bstill\b/.test(location.hash);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const LEVEL = { novice: '#16834a', intermediate: '#1c5dc0', advanced: '#0c1114', sled: '#c25414' };

  const canvas = $('view');
  const opts = { time: 'day', trailLines: false, snow: false, quality: 'high' };
  let world, engine, renderer, skier = null, body = null, audio = null, cam, labelsOn = true, speed = 25, clock = 0, running = false, failed = false;
  let auto = null; // scripted camera move: { kind: 'goto' | 'tour' | 'ski', update(dt) -> finished }

  // ---------------------------------------------------------------- loading
  function progress(part, text) {
    $('bar').firstElementChild.style.transform = `scaleX(${part})`;
    if (text) $('loadText').textContent = text;
  }
  function fail(title, text, err) {
    if (failed) return;
    failed = true; running = false;
    if (document.pointerLockElement) document.exitPointerLock();
    if (err) console.error(err);
    $('load').hidden = false; $('load').classList.add('failed');
    $('loadTitle').textContent = title; $('loadText').textContent = text;
    $('detail').hidden = !err; if (err) $('detail').textContent = 'Details: ' + (err.message || err);
    $('retry').hidden = false; $('retry').focus();
  }
  $('retry').onclick = () => location.reload();
  // let the browser paint; the timer covers background tabs, where animation frames stop
  const paint = () => new Promise((ok) => { requestAnimationFrame(() => setTimeout(ok, 0)); setTimeout(ok, 120); });

  function hasWebGL2() {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return false;
      const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext();
      return true;
    } catch (e) { return false; }
  }

  async function start() {
    if (!hasWebGL2()) return fail('This browser can’t draw the mountain', 'The page needs WebGL 2. Update your browser, or turn on hardware acceleration in its settings, then reload.');
    if (typeof DecompressionStream === 'undefined') return fail('This browser is too old', 'The terrain can’t be unpacked here. Use Chrome 80, Safari 16.4, Firefox 113 or anything newer.');
    try {
      progress(0.05, 'Unpacking the terrain'); await paint();
      ({ world, engine } = await NV.boot()); cam = engine.camera;
      progress(0.4, 'Building lifts and lodges'); await paint();
      const models = NV.buildModels(world, engine);
      progress(0.55, 'Planting the trees'); await paint();
      renderer = NV.createRenderer(canvas, world, engine, models);
      if (NV.createSkier && NV.createBody) { skier = NV.createSkier(world, engine, models); body = NV.createBody(); }
      if (NV.createAudio) audio = NV.createAudio();
      $('ski').hidden = !skier;
      progress(0.85, 'Drawing the map'); await paint();
      buildMap(); buildSkyline(); buildPlaces(); buildSigns(models.labels || []); buildTour();
      setCam(overview());
      progress(0.95, 'Taking the first look'); await paint();
      bindInput(); syncButtons(); resize();
      renderOnce();
      NV.app = { renderer, engine, setView, setTime, renderOnce, startSki, stopSki, skier, body, audio, tick: tickSki, get mode() { return mode; } };
      progress(1); $('load').hidden = true;
      canvas.focus({ preventScroll: true });
      if (!still) { running = true; last = performance.now(); requestAnimationFrame(frame); }
    } catch (e) { fail('The mountain didn’t load', 'Something went wrong while building the scene. Reload to try again.', e); }
  }

  // ---------------------------------------------------------------- camera
  function setCam(v) { cam.x = v.x; cam.y = v.y; cam.z = v.z; cam.yaw = v.yaw; cam.pitch = v.pitch; cam.roll = v.roll || 0; cam.fov = v.fov || FOV; }
  function rest() { // bleed off the engine's leftover speed without moving
    const v = { ...cam };
    for (let i = 0; i < 14; i++) engine.step({ fwd: 0, right: 0, up: 0, dyaw: 0, dpitch: 0, speed: 0 }, 0.1);
    setCam(v);
  }
  function lookAt(x, y, z, tx, ty, tz) {
    const dx = tx - x, dy = ty - y, dz = tz - z;
    return { x, y, z, yaw: Math.atan2(dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  }
  function overview() { // from the lodge side, backed off until the whole front face fits the window
    const aspect = innerWidth / Math.max(1, innerHeight), tx = 795, tz = 975, ty = 84;
    const pts = [[560, 1050], [610, 760], [650, 1160], [690, 1200], [985, 1095], [890, 760]];
    // the open board covers the left edge on wide screens
    const margin = aspect > 1.2 ? 0.82 : aspect < 0.8 ? 1.35 : 1;
    let v;
    for (let d = 300; d <= 1000; d += 20) {
      const x = clamp(tx + d * 0.86, 20, S - 20), z = clamp(tz - d * 0.51, 20, S - 20);
      v = lookAt(x, ty + 20 + d * 0.12, z, tx, ty, tz);
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
      if (pts.every(([px, pz]) => {
        const ax = px - x, az = pz - z, f = s * ax - c * az, r = c * ax + s * az;
        return f > 0 && Math.abs(r) / f < HALF_FOV * aspect * margin;
      })) break;
    }
    return v;
  }
  function viewOf(pts) { // stand off the downhill end, high enough to see over the trees
    let a = pts[0], b = pts[pts.length - 1];
    if (engine.heightAt(a[0], a[1]) < engine.heightAt(b[0], b[1])) [a, b] = [b, a];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, off = len * 0.5 + 45 + len * 0.18;
    const x = clamp(mx + (dx / len) * off, 10, S - 10), z = clamp(mz + (dz / len) * off, 10, S - 10);
    return lookAt(x, Math.max(engine.heightAt(x, z), engine.heightAt(mx, mz) - 8) + 30 + len * 0.13, z, mx, engine.heightAt(mx, mz), mz);
  }
  function viewOfBuilding(pts) {
    let x = 0, z = 0; for (const p of pts) { x += p[0] / pts.length; z += p[1] / pts.length; }
    const cx = x + 62, cz = z - 46, g = engine.heightAt(x, z);
    return lookAt(cx, Math.max(engine.heightAt(cx, cz), g) + 32, cz, x, g + 4, z);
  }

  function stopAuto(force) {
    if (!auto || (auto.kind === 'ski' && !force)) return; // the short glide into and out of the skier plays to its end
    if (auto.kind === 'tour') { note(''); $('tour').textContent = 'Tour'; }
    auto = null; markPlace(null); rest();
  }
  function flyTo(v, done, kind) {
    stopAuto(true);
    const from = { roll: 0, fov: FOV, ...cam }, dist = Math.hypot(v.x - from.x, v.y - from.y, v.z - from.z), turn = wrap(v.yaw - from.yaw);
    if (calm.matches || still) { setCam(v); rest(); if (done) done(); if (still) renderOnce(); return; }
    const dur = clamp(0.9 + Math.sqrt(dist) * 0.085 + Math.abs(turn) * 0.6, 0.9, 5.5), arch = Math.min(60, dist * 0.09), over = (p) => clamp(p.y - engine.heightAt(p.x, p.z), 0, 2);
    const low0 = over(from), low1 = over(v), hop = Math.min(24, dist * 0.3), roll = v.roll || 0, fov = v.fov || FOV;
    let t = 0;
    auto = { kind: kind || 'goto', update(dt) {
      t = Math.min(1, t + dt / dur);
      const k = smooth(t);
      cam.x = from.x + (v.x - from.x) * k; cam.z = from.z + (v.z - from.z) * k;
      // the clearance fades in and out so the start and end stay exact
      const y = from.y + (v.y - from.y) * k + arch * Math.sin(Math.PI * k), g = engine.heightAt(cam.x, cam.z);
      cam.y = Math.max(y, g + low0 + (low1 - low0) * k + hop * Math.min(1, 6 * k * (1 - k)));
      cam.yaw = from.yaw + turn * k; cam.pitch = from.pitch + (v.pitch - from.pitch) * k;
      cam.roll = from.roll * (1 - k) + roll * k; cam.fov = from.fov + (fov - from.fov) * k;
      if (t < 1) return false;
      setCam(v); return true;
    }, done };
  }
  function setView(x, y, z, yaw, pitch) { if (mode !== 'fly') endSki(); stopAuto(true); setCam({ x, y, z, yaw, pitch }); rest(); if (still) renderOnce(); }

  // ---------------------------------------------------------------- tour
  // camera x, z, metres above ground, look-at x, z, caption
  const STOPS = [
    [600, 1235, 38, 860, 930, 'The summit'],
    [648, 1105, 16, 755, 860, 'Down Nashoba Slope'],
    [700, 985, 14, 790, 770, 'Down Nashoba Slope'],
    [765, 850, 16, 880, 850, 'Down Nashoba Slope'],
    [880, 795, 26, 950, 950, 'The lodge'],
    [1015, 850, 26, 955, 980, 'The lodge'],
    [1050, 960, 32, 860, 1020, 'Up Wardance'],
    [880, 1015, 20, 720, 1095, 'Up Wardance'],
    [775, 1068, 20, 640, 1130, 'Up Wardance'],
    [660, 1135, 34, 420, 1060, 'Over the back'],
    [440, 1040, 50, 160, 1010, 'The tubing park'],
    [270, 880, 40, 130, 1040, 'The tubing park'],
    [330, 640, 75, 560, 960, 'The whole hill'],
    [750, 470, 95, 740, 960, 'The whole hill'],
  ];
  let tour;
  function buildTour() {
    const o = overview(), keys = STOPS.map(([x, z, h, tx, tz]) => [x, engine.heightAt(x, z) + h, z, tx, engine.heightAt(tx, tz) + 3, tz]);
    keys.push([o.x, o.y, o.z, 795, 84, 975]);
    const pts = [], n = keys.length;
    for (let i = 0; i < n - 1; i++) {
      const p = [keys[Math.max(0, i - 1)], keys[i], keys[i + 1], keys[Math.min(n - 1, i + 2)]];
      for (let s = 0; s < 60; s++) {
        const t = s / 60, q = [];
        for (let c = 0; c < 6; c++) {
          const [a, b, d, e] = p.map((k) => k[c]);
          q.push(0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t));
        }
        q.stop = i; pts.push(q);
      }
    }
    const end = keys[n - 1].slice(); end.stop = n - 2; pts.push(end);
    for (const q of pts) q[1] = Math.max(q[1], engine.heightAt(q[0], q[2]) + 11);
    const ys = pts.map((q) => q[1]);
    pts.forEach((q, i) => { const r = Math.min(12, i, pts.length - 1 - i); let s = 0; for (let k = -r; k <= r; k++) s += ys[i + k]; q[1] = s / (2 * r + 1); });
    let d = 0; pts.forEach((q, i) => { if (i) d += Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1], q[2] - pts[i - 1][2]); q.dist = d; });
    tour = { pts, length: d };
  }
  const tourView = (q) => lookAt(q[0], q[1], q[2], q[3], q[4], q[5]);
  function startTour() {
    const { pts, length } = tour;
    if (mode !== 'fly') return;
    let dist = 0, v = 0, i = 0, caption = '', hold = 0, stop = -1;
    const say = (q) => { const c = STOPS[q.stop][5]; if (c !== caption) note((caption = c), true); };
    const glide = { kind: 'tour', update(dt) {
      if (calm.matches) { // no gliding: show each stop as a still
        hold -= dt; if (hold > 0) return false;
        if (++stop >= STOPS.length) { setCam(overview()); return true; }
        while (stop + 1 < STOPS.length && STOPS[stop + 1][5] === STOPS[stop][5]) stop++;
        hold = 5; const q = pts[stop * 60]; setCam(tourView(q)); say(q); return false;
      }
      const target = Math.min(27, 2 + dist * 0.6, 1.5 + (length - dist) * 0.45);
      v += (target - v) * (1 - Math.exp(-dt * 2)); dist = Math.min(length, dist + v * dt);
      while (i < pts.length - 2 && pts[i + 1].dist < dist) i++;
      const a = pts[i], b = pts[i + 1], k = clamp((dist - a.dist) / (b.dist - a.dist || 1), 0, 1);
      const next = tourView(a.map((c, j) => c + (b[j] - c) * k)), ease = 1 - Math.exp(-dt * 1.4), most = 0.55 * dt;
      next.yaw = cam.yaw + clamp(wrap(next.yaw - cam.yaw) * ease, -most, most); // swing the view gently
      next.pitch = cam.pitch + (next.pitch - cam.pitch) * ease;
      setCam(next); say(a);
      return dist >= length - 0.05 && Math.abs(wrap(overview().yaw - cam.yaw)) < 0.01;
    }, done: () => { note(''); $('tour').textContent = 'Tour'; } };
    const begin = () => { auto = glide; $('tour').textContent = 'Stop tour'; };
    if (calm.matches) { stopAuto(); begin(); return; }
    flyTo(tourView(pts[0]), begin);
    if (auto) { auto.kind = 'tour'; $('tour').textContent = 'Stop tour'; }
  }

  // ---------------------------------------------------------------- notes
  let noteTimer = 0;
  function note(text, stay, ms) {
    clearTimeout(noteTimer);
    if (text) $('note').textContent = text;
    $('note').classList.toggle('show', !!text);
    if (text && !stay) noteTimer = setTimeout(() => $('note').classList.remove('show'), ms || 3200);
  }

  // ---------------------------------------------------------------- buttons
  function syncButtons() {
    root.dataset.time = opts.time;
    document.querySelectorAll('#tools [data-time]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.time === opts.time));
    document.querySelectorAll('[data-quality]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.quality === opts.quality));
    document.querySelectorAll('[data-opt]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.opt === 'labels' ? labelsOn : opts[b.dataset.opt]));
    $('sound').setAttribute('aria-pressed', !!audio && !audio.muted);
    dirty = true; if (still && NV.app) renderOnce();
  }
  function setTime(t) { // 'day' | 'dusk' | 'night', or a number of seconds for the animation clock
    if (typeof t === 'number') clock = t; else if (t === 'day' || t === 'dusk' || t === 'night') opts.time = t;
    syncButtons();
  }
  function setPlaces(open) {
    $('places').hidden = !open; $('board').classList.toggle('open', open); $('placesBtn').setAttribute('aria-expanded', open); measureUI(); buildSkyline();
  }
  function setTools(open) { $('tools').classList.toggle('open', open); $('viewBtn').setAttribute('aria-expanded', open); measureUI(); }
  function setMap(open) {
    $('map').hidden = $('profile').hidden = !open; $('mapBtn').setAttribute('aria-expanded', open); dirty = true; measureUI(); if (still && NV.app) renderOnce();
  }
  const narrow = () => innerWidth <= 620;

  function toggleSound() { if (!audio) return; audio.start(); audio.setMuted(!audio.muted); syncButtons(); note(audio.muted ? 'Sound off' : 'Sound on'); }
  let userQuality = false;
  function setQuality(q) { opts.quality = q; renderer.resize(); syncButtons(); }

  // ---------------------------------------------------------------- places
  let currentPlace = null, wholeRow = null;
  function markPlace(b) {
    if (currentPlace) currentPlace.removeAttribute('aria-current');
    currentPlace = b; if (b) b.setAttribute('aria-current', 'true');
  }
  function buildPlaces() {
    const trails = (lv) => world.trails.filter((t, i, a) => t.level === lv && a.findIndex((o) => o.name === t.name) === i);
    const groups = [
      ['Easier', 'novice', trails('novice'), viewOf], ['More difficult', 'intermediate', trails('intermediate'), viewOf],
      ['Most difficult', 'advanced', trails('advanced'), viewOf], ['Tubing', 'sled', trails('sled'), viewOf],
      ['Chairlifts', '', world.lifts.filter((l) => l.type === 'chair_lift'), viewOf],
      ['Carpets and rope tows', '', world.lifts.filter((l) => l.type !== 'chair_lift'), viewOf],
      ['Buildings', '', world.buildings.filter((b) => b.name), viewOfBuilding],
    ];
    const add = (tag, parent, text) => { const e = document.createElement(tag); if (text) e.textContent = text; parent.append(e); return e; };
    const row = (ul, name, view, spot) => { // spot: where a skier is put down
      const b = add('button', add('li', ul), name);
      b.onclick = () => {
        if (mode !== 'fly') { putSkier(spot(), name); return b; }
        flyTo(view()); markPlace(b); if (narrow()) setPlaces(false);
      };
      return b;
    };
    const first = add('div', $('places')); first.className = 'group'; first.style.paddingTop = '8px';
    wholeRow = row(add('ul', first), 'Whole hill', overview, () => undefined);
    for (const [title, level, items, view] of groups) {
      if (!items.length) continue;
      const g = add('div', $('places')), h = add('h2', g); g.className = 'group';
      const m = add('span', h); m.className = 'mark ' + level; h.append(title);
      const ul = add('ul', g);
      for (const it of items) row(ul, it.name, () => view(it.pts), () => (it.type ? liftSpot(it.pts) : it.level ? trailSpot(it.pts) : buildingSpot(it.pts)));
    }
  }
  function hiDPI(c, w, h) {
    const r = Math.min(3, devicePixelRatio || 1), W = Math.round(w * r), H = Math.round(h * r);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); return g;
  }
  function buildSkyline() { // the hill's real outline as seen from the lots
    const c = $('skyline'), w = c.clientWidth || 230, h = c.clientHeight || 30, g = hiDPI(c, w, h);
    g.beginPath(); g.moveTo(0, h);
    for (let i = 0; i <= w; i++) {
      const across = 1 - i / w * 2; let top = 0;
      for (let d = -350; d < 420; d += 14) top = Math.max(top, engine.heightAt(700 - d * 0.86 + across * 0.51 * 560, 1010 + d * 0.51 + across * 0.86 * 560));
      g.lineTo(i, h - 2 - clamp((top - 66) / 66, 0, 1) * (h - 5));
    }
    g.lineTo(w, h); g.closePath(); g.fillStyle = '#f5f9fa'; g.fill();
  }

  // ---------------------------------------------------------------- map
  let mapBase, dirty = true;
  let SPAN = 1000; // metres across
  function buildMap() {
    const n = 1000, H = engine.heights, C = engine.cls, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d'), im = g.createImageData(n, n), px = im.data;
    const col = [[232, 240, 241], [126, 163, 146], [139, 148, 152], [170, 178, 182], [164, 203, 222], [255, 255, 255]];
    for (let j = 0, p = 0; j < n; j++) for (let i = 0; i < n; i++, p += 4) {
      const x = clamp(i * 2, 2, S - 3), z = clamp(j * 2, 2, S - 3), k = z * S + x;
      const sx = (H[k + 2] - H[k - 2]) / 4, sz = (H[k + 2 * S] - H[k - 2 * S]) / 4;
      const l = clamp(1 + (sx + sz) * 0.8, 0.62, 1.1), q = col[C[k]] || col[0];
      px[p] = q[0] * l; px[p + 1] = q[1] * l; px[p + 2] = q[2] * l; px[p + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    mapBase = document.createElement('canvas'); mapBase.width = mapBase.height = S;
    const m = mapBase.getContext('2d'); m.imageSmoothingQuality = 'high'; m.drawImage(c, 0, 0, S, S);
    m.lineJoin = m.lineCap = 'round';
    const path = (pts, close) => { m.beginPath(); pts.forEach((q, i) => (i ? m.lineTo(q[0], q[1]) : m.moveTo(q[0], q[1]))); if (close) m.closePath(); };
    for (const t of world.trails) { path(t.pts); m.lineWidth = 11; m.strokeStyle = '#fff'; m.stroke(); m.lineWidth = 6.5; m.strokeStyle = LEVEL[t.level] || '#333'; m.stroke(); }
    for (const l of world.lifts) {
      m.strokeStyle = m.fillStyle = '#a83226'; m.lineWidth = 4; path(l.pts); m.stroke();
      if (l.type === 'chair_lift') for (const q of [l.pts[0], l.pts[l.pts.length - 1]]) { m.beginPath(); m.arc(q[0], q[1], 9, 0, TAU); m.fill(); }
    }
    m.fillStyle = '#15262c'; for (const b of world.buildings) { path(b.pts, true); m.fill(); }
  }
  const mapView = { x: 0, z: 0 };
  function mapOrigin(v) {
    if (mode !== 'fly') return clamp(v - SPAN / 2, 0, S - SPAN);
    let c = clamp(v, 500, 900); if (v - c > 460) c = v - 460;
    return clamp(c, 500, 1500) - 500;
  }
  let lastDraw = '';
  function drawMap() {
    if ($('map').hidden) return;
    const heading = mode === 'ski' && skier.pose ? skier.pose.heading : cam.yaw;
    const key = [cam.x.toFixed(1), cam.y.toFixed(1), cam.z.toFixed(1), cam.yaw.toFixed(2), heading.toFixed(2)].join();
    if (key === lastDraw && !dirty) return;
    lastDraw = key;
    const c = $('map'), w = c.clientWidth, g = hiDPI(c, w, w), k = w / SPAN, night = opts.time === 'night';
    mapView.x = mapOrigin(cam.x); mapView.z = mapOrigin(cam.z);
    g.imageSmoothingQuality = 'high';
    g.drawImage(mapBase, mapView.x, mapView.z, SPAN, SPAN, 0, 0, w, w);
    if (night) { g.globalCompositeOperation = 'multiply'; g.fillStyle = '#b4c3cf'; g.fillRect(0, 0, w, w); g.globalCompositeOperation = 'source-over'; }
    g.save(); g.translate(clamp((cam.x - mapView.x) * k, 8, w - 8), clamp((cam.z - mapView.z) * k, 8, w - 8)); g.save(); g.rotate(cam.yaw);
    const fan = Math.min(0.95, Math.atan(HALF_FOV * innerWidth / innerHeight));
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 40, -Math.PI / 2 - fan, -Math.PI / 2 + fan); g.closePath(); g.fillStyle = 'rgba(243,184,51,.42)'; g.fill(); g.restore(); g.rotate(heading);
    g.beginPath(); g.moveTo(0, -10); g.lineTo(6.5, 7); g.lineTo(0, 3.5); g.lineTo(-6.5, 7); g.closePath();
    g.fillStyle = '#f3b833'; g.strokeStyle = '#15262c'; g.lineWidth = 1.5; g.fill(); g.stroke(); g.restore();
    // north pointer
    g.fillStyle = '#15262c'; g.beginPath(); g.moveTo(14, 6); g.lineTo(18, 15); g.lineTo(10, 15); g.fill();
    g.font = '600 12px Futura, "Century Gothic", sans-serif'; g.textAlign = 'center'; g.fillText('N', 14, 27);
    drawProfile();
  }
  function drawProfile() { // ground along the heading, 60 m behind to 540 m ahead, you as the marker
    const c = $('profile'), w = c.clientWidth, h = c.clientHeight; if (!w) return;
    const g = hiDPI(c, w, h), sx = Math.sin(cam.yaw), sz = -Math.cos(cam.yaw), css = getComputedStyle(root);
    g.clearRect(0, 0, w, h);
    const lo = 50, hi = Math.max(150, cam.y + 12), Y = (e) => h - 1 - ((e - lo) / (hi - lo)) * (h - 4);
    g.beginPath(); g.moveTo(0, h);
    for (let i = 0; i <= w; i += 2) { const d = (i / w) * 600 - 60; g.lineTo(i, Y(engine.heightAt(cam.x + sx * d, cam.z + sz * d))); }
    g.lineTo(w, h); g.closePath(); g.fillStyle = opts.time === 'night' ? '#8fb0a6' : css.getPropertyValue('--spruce'); g.fill();
    const x = w * 0.1, y = Y(cam.y), gy = Y(engine.heightAt(cam.x, cam.z));
    g.strokeStyle = css.getPropertyValue('--text'); g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x, gy); g.stroke();
    g.fillStyle = '#f3b833'; g.beginPath(); g.arc(x, y, 4, 0, TAU); g.fill(); g.stroke();
  }
  const texts = {};
  function setText(id, s) { if (texts[id] !== s) $(id).textContent = texts[id] = s; }
  function readout() {
    if (mode !== 'fly') return;
    const f = (m) => Math.round(m * FT).toLocaleString('en-US') + ' ft';
    setText('rElev', f(cam.y)); setText('rAgl', f(Math.max(0, cam.y - engine.heightAt(cam.x, cam.z))));
    setText('rSpd', Math.round(speed * MPH) + ' mph');
  }

  // ---------------------------------------------------------------- signs
  const REACH = { trail: 1000, lift: 850, building: 480 }, WEIGHT = { trail: 1, lift: 1.35, building: 1.15, head: 0.8 };
  const REACH_SKI = { head: 130, base: 230, building: 110 }; // on the snow, only what you could walk or ski to
  let signs = [], uiRects = [], tick = 0;
  function buildSigns(list) {
    const seen = new Set(), heads = []; // a sign where each trail begins, shown while skiing
    for (const t of world.trails) if (t.level !== 'sled' && !seen.has(t.name)) {
      seen.add(t.name); const q = trailSpot(t.pts, 20); heads.push({ name: t.name, level: t.level, kind: 'head', x: q.x, y: engine.heightAt(q.x, q.z) + 3.2, z: q.z });
    }
    for (const l of world.lifts) if (l.type === 'chair_lift') { // and one over each loading station, not halfway up the line
      const a = l.pts[0], b = l.pts[l.pts.length - 1], q = engine.heightAt(...a) <= engine.heightAt(...b) ? a : b; heads.push({ name: l.name, kind: 'base', x: q[0], y: engine.heightAt(...q) + 8.5, z: q[1] });
    }
    for (const l of list.concat(heads)) {
      if (!l.name) continue;
      const el = document.createElement('div'), b = document.createElement('b');
      el.className = 'sign ' + (l.kind === 'base' ? 'lift' : l.kind);
      if (l.level !== undefined) { const m = document.createElement('span'); m.className = 'mark ' + (l.level || ''); b.append(m); }
      b.append(l.name); el.append(b); $('labels').append(el);
      signs.push({ l, el, w: 0, clear: false, shown: false, sx: 0, sy: 0, d: 0 });
    }
    for (const s of signs) { const r = s.el.firstChild; s.w = r.offsetWidth / 2 + 4; s.h = r.offsetHeight; }
  }
  function measureUI() {
    uiRects = ['board', 'tools', 'inst', 'credits', 'lift', 'hud', 'act', 'centre'].concat($('summary').classList.contains('show') ? 'summary' : []).map((id) => $(id).getBoundingClientRect()).filter((r) => r.width);
  }
  function sees(l, d) { // march the ground between eye and sign
    const n = Math.ceil(d / 12), dx = (l.x - cam.x) / n, dy = (l.y - cam.y) / n, dz = (l.z - cam.z) / n;
    for (let i = 1; i < n - 1; i++) if (engine.heightAt(cam.x + dx * i, cam.z + dz * i) > cam.y + dy * i + 0.5) return false;
    return true;
  }
  function placeSigns(all) {
    const m = renderer.viewProj, W = innerWidth, H = innerHeight, live = [], fly = mode === 'fly', reach = fly ? REACH : REACH_SKI, far = fly && W < H ? 1.3 : 1;
    tick++;
    if (labelsOn) signs.forEach((s, i) => {
      const { x, y, z, kind } = s.l;
      s.d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      if (s.d > (reach[kind] || 0) * far || s.d < 6) { s.near = false; return; }
      const w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w < 1) return;
      s.sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * W;
      s.sy = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * H;
      if (s.sx < s.w || s.sx > W - s.w || s.sy < 40 || s.sy > H - 4) return;
      if (all || (tick + i) % 5 === 0 || !s.near) s.clear = sees(s.l, s.d);
      s.near = true;
      if (s.clear) { s.rank = s.d * (WEIGHT[kind] || 1) * (s.shown ? 0.75 : 1); live.push(s); }
    });
    live.sort((a, b) => a.rank - b.rank);
    const taken = uiRects.map((r) => [r.left, r.top, r.right, r.bottom]), keep = new Set();
    const cap = fly ? (W < 620 ? 9 : 22) : (W < 620 ? 3 : 6);
    for (const s of live) {
      if (keep.size >= cap) break;
      const r = [s.sx - s.w, s.sy - 12 - s.h - 3, s.sx + s.w, s.sy + 2];
      if (taken.some((t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1])) continue;
      taken.push(r); keep.add(s);
    }
    for (const s of signs) {
      const on = keep.has(s);
      if (on) { s.el.style.transform = `translate(${s.sx.toFixed(1)}px,${s.sy.toFixed(1)}px)`; s.el.style.zIndex = 5000 - Math.round(s.d); }
      if (on !== s.shown) { s.shown = on; s.el.classList.toggle('show', on); }
    }
  }

  // ---------------------------------------------------------------- where to put a skier down
  let mode = 'fly'; // 'fly', 'in' (gliding into the skier's eyes) or 'ski'
  const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  function free(x, z) { // open snow with elbow room: no wall, trunk, road or pond
    const c = engine.cls[Math.round(z) * S + Math.round(x)]; if (c !== 0 && c !== 5) return false;
    for (const [dx, dz] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) for (const b of world.buildings) if (inside(b.pts, x + dx, z + dz)) return false;
    const T = engine.trees; for (let i = 0; i < T.length; i += 5) if (Math.abs(T[i] - x) < 2 && Math.abs(T[i + 2] - z) < 2) return false;
    return true;
  }
  function clearSpot(x, z) { // nearest free spot, searching outward
    for (let r = 0; r <= 90; r += r < 12 ? 2 : 5) for (let i = 0, n = r ? Math.max(8, Math.round(r * 1.5)) : 1; i < n; i++) {
      const a = (i / n) * TAU, px = clamp(x + Math.cos(a) * r, 8, S - 9), pz = clamp(z + Math.sin(a) * r, 8, S - 9);
      if (free(px, pz)) return [px, pz];
    }
    return [x, z];
  }
  const facing = (x, z, tx, tz) => Math.atan2(tx - x, z - tz);
  function trailSpot(pts, along = 6) { // just below the top of a trail, looking down it
    const top = engine.heightAt(...pts[0]) >= engine.heightAt(...pts[pts.length - 1]) ? pts : pts.slice().reverse();
    const at = (d) => { for (let i = 1; i < top.length; i++) { const a = top[i - 1], b = top[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d <= l || i === top.length - 1) { const k = Math.min(1, d / (l || 1)); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; } d -= l; } return top[0]; };
    const [x, z] = clearSpot(...at(along)), t = at(along + 25);
    return { x, z, yaw: facing(x, z, t[0], t[1]), skis: true };
  }
  function liftSpot(pts) { // on foot behind the loading end, facing up the line
    const up = engine.heightAt(...pts[0]) <= engine.heightAt(...pts[pts.length - 1]) ? pts : pts.slice().reverse(), a = up[0], b = up[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [x, z] = clearSpot(a[0] - ((b[0] - a[0]) / l) * 7, a[1] - ((b[1] - a[1]) / l) * 7);
    return { x, z, yaw: facing(x, z, a[0], a[1]), skis: false };
  }
  function buildingSpot(pts) {
    let x = 0, z = 0; for (const p of pts) { x += p[0] / pts.length; z += p[1] / pts.length; }
    const r = Math.max(...pts.map((p) => Math.hypot(p[0] - x, p[1] - z))) + 9, l = Math.hypot(700 - x, 1050 - z) || 1; // on the side toward the hill
    const [px, pz] = clearSpot(x + ((700 - x) / l) * r, z + ((1050 - z) / l) * r);
    return { x: px, z: pz, yaw: facing(px, pz, x, z), skis: false };
  }
  function groundSpot(x, z) { // anywhere on the map, facing downhill where there is a hill
    const [px, pz] = clearSpot(x, z), h = engine.heightAt, dx = h(px + 6, pz) - h(px - 6, pz), dz = h(px, pz + 6) - h(px, pz - 6);
    return { x: px, z: pz, yaw: Math.hypot(dx, dz) > 0.4 ? Math.atan2(-dx, dz) : cam.yaw, skis: true };
  }
  function spotBelow() { // the snow under a low-flying camera, if there is any
    if (cam.y - engine.heightAt(cam.x, cam.z) >= 60) return null;
    const near = world.trails.concat(world.lifts).some((t) => t.pts.some((p, i) => { // distance to each segment
      if (!i) return false; const a = t.pts[i - 1], dx = p[0] - a[0], dz = p[1] - a[1], k = clamp(((cam.x - a[0]) * dx + (cam.z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      return Math.hypot(a[0] + dx * k - cam.x, a[1] + dz * k - cam.z) < 60;
    }));
    return near && free(clamp(cam.x, 8, S - 9), clamp(cam.z, 8, S - 9)) ? groundSpot(cam.x, cam.z) : null;
  }

  // ---------------------------------------------------------------- ski mode
  const IDLE = { fwd: 0, right: 0, dyaw: 0, dpitch: 0, jump: false, sprint: false, use: false, skis: false, reset: false, hurry: false };
  const press = { use: false, skis: false, reset: false }, holdBtn = { jump: false, hurry: false };
  let paused = false, pausedAt = 0, draws = [], terminals = [], wantSkis = false, run = null, down = 0, runs = 0, base = { vertical: 0, runs: 0 }, simTime = 0, still4 = 0;
  const frozen = () => paused || $('helpBox').open;
  const levelOf = (name) => { const t = world.trails.find((o) => o.name === name); return t ? t.level : ''; };
  const say = (text) => { $('say').textContent = text; };
  const usesTouch = () => document.body.classList.contains('touch');

  function openSkiMenu(open) {
    const m = $('skiMenu'); m.hidden = !open; $('ski').setAttribute('aria-expanded', open); if (!open) return;
    const r = $('ski').getBoundingClientRect(); m.style.top = r.bottom + 6 + 'px'; m.style.left = clamp(r.left, 8, innerWidth - m.offsetWidth - 8) + 'px';
    m.querySelector('[data-from=here]').focus();
  }
  function toggleSki(lock) { // the Ski / Fly button and G
    if (!skier) return;
    if (mode !== 'fly') return stopSki();
    if (audio) audio.start();
    if (!$('skiMenu').hidden) return openSkiMenu(false);
    stopAuto(true); setTools(false);
    if (spotBelow()) return openSkiMenu(true);
    startSki({ lock });
  }
  function setMode(m) {
    mode = m; const on = m !== 'fly';
    document.body.classList.toggle('skiing', on); peek(false); setTools(false);
    $('ski').textContent = on ? 'Fly' : 'Ski'; $('ski').title = on ? 'Back to flying (G)' : 'Ski the mountain (G)';
    $('hud').hidden = m !== 'ski'; if (wholeRow) wholeRow.textContent = on ? 'Lodge start' : 'Whole hill';
    $('places').setAttribute('aria-label', on ? 'Ski from a place' : 'Fly to a place');
    $('map').setAttribute('aria-label', 'Map of the ski area, north up, showing where you are. Click to ' + (on ? 'ski from' : 'fly to') + ' a spot.');
    if (!on) { $('prompt').hidden = $('ride').hidden = true; $('summary').classList.remove('show'); markPlace(null); }
    SPAN = on ? 560 : 1000; signs.forEach((s) => { s.near = false; }); shown = {}; dirty = true; measureUI(); buildSkyline(); fpsReset();
  }
  function peek(open) { // the trail board, tucked away while skiing
    $('board').classList.toggle('peek', open); document.body.classList.toggle('peek', open); $('trailsBtn').setAttribute('aria-expanded', open);
    if (mode !== 'fly') { if (open) setTools(false); setPlaces(open); } else { setPlaces(!!wasWide); }
  }
  function place(at) {
    skier.begin(at ? { x: at.x, z: at.z, yaw: at.yaw === undefined ? cam.yaw : at.yaw, skis: !!at.skis } : undefined);
    wantSkis = !!(at && at.skis); run = null; still4 = 0; base = { vertical: skier.stats.vertical || 0, runs: skier.stats.runs || 0 }; skier.events.length = 0; Object.assign(press, { use: false, skis: false, reset: false });
  }
  function startSki(o = {}) { // o: { x, z, yaw, skis } or nothing for the lodge; lock grabs the mouse; instant skips the glide
    if (!skier) return null;
    openSkiMenu(false); release(); stopAuto(true); paused = false; $('pause').hidden = true;
    const at = o.x === undefined ? undefined : { x: o.x, z: o.z, yaw: o.yaw, skis: o.skis !== false };
    place(at); if (mode === 'fly') { down = runs = 0; }
    setMode('in'); note('');
    if (audio) audio.start();
    if (o.lock) grabMouse();
    const arrive = () => { setMode('ski'); advance(1 / 120, { ...IDLE }); if (still) draw(true); say(at ? 'Skiing. ' : 'Standing at the lodge. '); };
    if (o.instant) arrive(); else flyTo(skier.eye, arrive, 'ski');
    return skier;
  }
  function endSki() { skier.end(); if (audio) audio.update(null, 0, {}); paused = false; $('pause').hidden = true; note(''); setMode('fly'); release(); }
  function stopSki() { // pull out of the skier's eyes, up and back
    if (mode === 'fly') return;
    const e = { ...skier.eye }, was = mode, hx = Math.sin(e.yaw), hz = -Math.cos(e.yaw);
    if (was === 'in') stopAuto(true);
    endSki(); if (was === 'in') return;
    const x = clamp(e.x - hx * 34, 10, S - 10), z = clamp(e.z - hz * 34, 10, S - 10); let y = Math.max(e.y + 17, engine.heightAt(x, z) + 14);
    const T = engine.trees; for (let i = 0; i < T.length; i += 5) if (Math.hypot(T[i] - x, T[i + 2] - z) < 7) y = Math.max(y, T[i + 1] + T[i + 3] + 3);
    setCam(e); flyTo(lookAt(x, y, z, e.x + hx * 12, e.y, e.z + hz * 12), null, 'ski'); say('Flying');
  }
  function putSkier(at, name) { // already skiing: cut to another spot
    stopAuto(true); place(at); peek(false); setMode('ski'); resume(false); grabMouse();
    const f = $('flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
    advance(1 / 120, { ...IDLE }); if (name) say(name); if (still) draw(true);
  }

  function pause() {
    if (paused || mode === 'fly') return;
    paused = true; pausedAt = performance.now(); release(); $('pause').hidden = false; $('resume').focus({ preventScroll: true });
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function resume(lock) {
    if (!paused) return;
    paused = false; $('pause').hidden = true; peek(false); release(); canvas.focus({ preventScroll: true }); if (audio) audio.start();
    if (lock) grabMouse();
  }

  function skiInput(dt) {
    const shift = keys.has('ShiftLeft') || keys.has('ShiftRight'), onSkis = skier.mode === 'ski', full = Math.hypot(stick.fx, stick.fy) > 0.93;
    const dead = onSkis ? 0.35 : 0, sy = Math.abs(stick.fy) <= dead ? 0 : (stick.fy - Math.sign(stick.fy) * dead) / (1 - dead); // steering with a thumb should not also brake
    const i = {
      fwd: clamp(axis('KeyW', 1, 'ArrowUp', 1, 'KeyS', -1, 'ArrowDown', -1) + sy, -1, 1),
      right: clamp(axis('KeyD', 1, 'ArrowRight', 1, 'KeyA', -1, 'ArrowLeft', -1) + stick.fx, -1, 1),
      dyaw: look.x + axis('KeyL', 1, 'KeyJ', -1) * 1.7 * dt, dpitch: look.y + axis('KeyI', 1, 'KeyK', -1) * 1.1 * dt,
      jump: keys.has('Space') || holdBtn.jump, sprint: shift || (full && !onSkis), hurry: shift || holdBtn.hurry, ...press,
    };
    look.x = look.y = 0; press.use = press.skis = press.reset = false;
    return i;
  }
  function advance(dt, input) { // one frame of skiing
    if (wantSkis) { wantSkis = false; if (!(skier.pose && skier.pose.skisOn)) input.skis = true; }
    const rate = skier.timeScale || 1, c = dt * rate; clock += c; simTime += c;
    skier.step(input, dt, clock);
    if (calm.matches) { skier.eye.roll *= 0.15; skier.eye.fov = 1.13 + (skier.eye.fov - 1.13) * 0.15; }
    draws = body.update(skier, dt) || draws;
    for (const e of skier.events.splice(0)) { if (audio) audio.event(e); track(e); }
    if (audio) audio.update(skier, dt, { time: opts.time, terminals });
    const st = skier.stats; // the skier may restart its own count when put somewhere new
    down += Math.max(0, st.vertical - base.vertical); const more = st.runs > base.runs; base = { vertical: st.vertical, runs: st.runs };
    follow(dt, more); hints(dt);
    setCam(skier.eye);
  }
  function tickSki(dt = 1 / 60, input) { // tests: exactly one frame, no real time involved
    if (mode === 'fly' || !skier) return skier;
    if (mode === 'in') { stopAuto(true); setMode('ski'); }
    advance(dt, { ...IDLE, ...input }); draw(false); return skier;
  }

  // a run lasts from the first slide to the lift line
  function track(e) { if (e.type === 'load' || e.type === 'skisOff') endRun(); }
  function follow(dt, finished) {
    const st = skier.stats, v = Math.abs(st.speed || 0);
    if (skier.mode === 'ski' && v > 1.5 && !run) run = { time: 0, top: 0, down, trails: {} };
    if (run) {
      run.time += dt; run.top = Math.max(run.top, v); still4 = v < 0.4 ? still4 + dt : 0;
      if (st.trail) run.trails[st.trail] = (run.trails[st.trail] || 0) + v * dt;
      if (finished || (v < 3 && down - run.down > 30 && skier.eye.y < 71.5)) endRun(); // counted here so that a fall on the way down does not lose the run
    }
  }
  const clockText = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  let summaryTimer = 0;
  function mark(el, level) { el.className = 'mark ' + level; el.hidden = !level; }
  function endRun() {
    const r = run; run = null; if (!r || down - r.down < 12) return;
    if (down - r.down > 30) runs++;
    const name = Object.keys(r.trails).sort((a, b) => r.trails[b] - r.trails[a])[0] || 'Open slope', box = $('summary'), b = document.createElement('b'), m = document.createElement('span');
    mark(m, levelOf(name)); b.append(m, name);
    box.replaceChildren(b, `${clockText(Math.max(0, r.time - still4))}, top speed ${Math.round(r.top * MPH)} mph, ${Math.round((down - r.down) * FT).toLocaleString('en-US')} ft vertical`);
    box.classList.add('show'); clearTimeout(summaryTimer); summaryTimer = setTimeout(() => { box.classList.remove('show'); measureUI(); }, 7000); measureUI();
  }

  // each hint shows once, ever
  let told = {}, hintGap = 0, slid = 0;
  try { told = JSON.parse(localStorage.getItem('nashoba.hints') || '{}') || {}; } catch (_) { /* storage blocked */ }
  function hint(id, text, ms) {
    if (told[id] || hintGap > 0 || still) return;
    told[id] = 1; hintGap = ms / 1000 + 2; note(text, false, ms);
    try { localStorage.setItem('nashoba.hints', JSON.stringify(told)); } catch (_) { /* storage blocked */ }
  }
  function hints(dt) {
    hintGap = Math.max(0, hintGap - dt); const p = skier.pose || {}, t = usesTouch(), v = p.speed || 0;
    if (skier.mode === 'walk') hint('walk', t ? 'Walk to a lift with your left thumb, look with your right' : 'Walk to a lift with W A S D. Move the mouse to look. Esc pauses.', 6000);
    if (skier.mode !== 'ski') return;
    slid += v > 2 ? dt : 0;
    hint('turn', t ? 'Steer with your left thumb. Pull it back to stop.' : 'A and D turn. Hold S to slow down and stop.', 6500);
    if (slid > 9) hint('push', t ? 'Push your thumb up to pole along or tuck' : 'W pushes on the flat and tucks at speed', 5000);
    if (slid > 26) hint('jump', t ? 'Hold Jump, then let go to pop' : 'Hold Space to crouch, let go to jump', 5000);
  }

  let shown = {}, trailHeld = '', trailAge = 0, promptAge = 0, spoken = '';
  const show = (id, on) => { if (shown[id] !== on) { shown[id] = on; $(id).hidden = !on; return true; } return false; };
  function hud(dt) {
    const p = skier.pose || {}, st = skier.stats, m = skier.mode, info = skier.liftInfo;
    let q = skier.prompt; if (q && info && q.key === 'Shift') q = null; // the ride line already says so
    if (st.trail) { trailHeld = st.trail; trailAge = 0; } else if ((trailAge += dt) > 1.2 || !p.skisOn) trailHeld = '';
    const name = m === 'lift' ? 'On the lift' : trailHeld || (p.skisOn ? 'Open slope' : 'On foot');
    if (shown.name !== name) { shown.name = name; $('hName').textContent = name; mark($('hTrail').firstElementChild, m === 'lift' ? '' : levelOf(name)); }
    setText('hMph', String(Math.round(Math.abs(st.speed || 0) * MPH))); setText('hDown', Math.round(down * FT).toLocaleString('en-US') + ' ft'); setText('hRuns', String(runs));
    let moved = show('prompt', !!q);
    if (q) { setText('pKey', q.key); setText('pText', q.text); promptAge += dt; if (promptAge > 0.8 && spoken !== q.text) { spoken = q.text; say(q.text + (usesTouch() ? '' : ', ' + q.key)); } } else promptAge = 0;
    moved = show('ride', !!info) || moved;
    if (info) {
      setText('rName', info.name); setText('rLeft', clockText(Math.ceil(Math.max(0, info.seconds || 0))) + ' left'); $('rBar').style.transform = `scaleX(${clamp(info.progress, 0, 1).toFixed(3)})`;
      setText('rHint', usesTouch() ? 'Hold Faster to speed up' : 'Hold Shift to speed up');
    }
    if (usesTouch()) {
      const key = q && q.key;
      const acts = { use: key === 'E', skis: m === 'walk' || (m === 'ski' && Math.abs(st.speed || 0) < 1.5), jump: m === 'ski', hurry: m === 'lift', reset: m === 'fall' || key === 'R' };
      for (const b of $('act').children) {
        const a = b.dataset.act; if (b.hidden === !acts[a]) continue;
        b.hidden = !acts[a]; moved = true; if (b.hidden && a in holdBtn) { holdBtn[a] = false; b.classList.remove('held'); }
      }
      const label = p.skisOn ? 'Skis off' : 'Skis on'; if (shown.skis !== label) { shown.skis = label; $('act').querySelector('[data-act=skis]').textContent = label; }
      const ride = m === 'lift' ? 'Get off' : 'Lift'; if (shown.use !== ride) { shown.use = ride; $('act').querySelector('[data-act=use]').textContent = ride; }
    }
    if (moved) measureUI();
  }

  // ---------------------------------------------------------------- input
  const keys = new Set(), look = { x: 0, y: 0 }, stick = { id: null, x: 0, y: 0, fx: 0, fy: 0 };
  let touchLook = null, drag = null, lift = 0, lockWorks = true;
  const KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Space: 1, KeyE: 1, KeyQ: 1, KeyC: 1, ShiftLeft: 1, ShiftRight: 1, KeyJ: 1, KeyL: 1, KeyI: 1, KeyK: 1 };
  const EDGE = { KeyE: 'use', KeyF: 'skis', KeyR: 'reset' };
  const PAGE_KEYS = /^(Space|Arrow|Shift)/;
  function release() {
    keys.clear(); look.x = look.y = 0; lift = 0; drag = null; touchLook = null; stick.id = null; stick.fx = stick.fy = 0;
    $('stick').hidden = true; canvas.classList.remove('dragging');
    holdBtn.jump = holdBtn.hurry = false; press.use = press.skis = press.reset = false;
    document.querySelectorAll('.held').forEach((b) => b.classList.remove('held'));
  }
  const endTour = () => { if (auto && auto.kind === 'tour') stopAuto(); };
  function setSpeed(v) { speed = clamp(v, 2, 120); }

  // mouse capture. Browsers refuse for about a second after Esc, so one quiet retry
  const locked = () => document.pointerLockElement === canvas;
  let freedAt = -1e9, retry = 0, asked = 0;
  function refused() {
    if (!lockWorks || locked()) return;
    if (performance.now() - freedAt < 1700) { clearTimeout(retry); retry = setTimeout(() => { if (mode !== 'fly' && !frozen()) grabMouse(); }, 1400); return; }
    if (performance.now() - asked > 3000) return;
    lockWorks = false; note('Drag to look around');
  }
  function grabMouse() {
    if (!lockWorks || locked() || usesTouch()) return;
    asked = performance.now();
    if (!canvas.requestPointerLock) return refused();
    try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch((err) => { if (err.name !== 'AbortError') refused(); }); } catch (_) { refused(); }
  }

  function bindInput() {
    addEventListener('keydown', (e) => {
      if (e.metaKey) return keys.clear(); // macOS never sends keyup for keys held with Command
      if (e.ctrlKey || e.altKey || $('helpBox').open) return;
      const onPage = document.activeElement && document.activeElement !== canvas && document.activeElement !== document.body;
      if (onPage && PAGE_KEYS.test(e.code)) return; // Space presses the button, arrows scroll the list
      if (e.code === 'KeyG' || e.code === 'KeyM') { if (!e.repeat) { if (e.code === 'KeyG') toggleSki(true); else toggleSound(); } return; }
      if (e.key === 'Escape' && !$('skiMenu').hidden) { openSkiMenu(false); $('ski').focus(); return; }
      if (mode !== 'fly') {
        if (e.key === 'Escape') {
          if (mode === 'in') stopSki(); else if (document.body.classList.contains('peek')) peek(false); else if (!paused) pause(); else if (performance.now() - pausedAt > 300) resume(false);
          return;
        }
        const edge = EDGE[e.code]; if (!edge && !KEYS[e.code]) return;
        e.preventDefault(); if (e.repeat || frozen()) return; // a held key counts once
        if (edge) press[edge] = true; else keys.add(e.code);
        return;
      }
      if (e.key === '-' || e.key === '=' || e.key === '+') { endTour(); setSpeed(speed * (e.key === '-' ? 1 / 1.2 : 1.2)); return; }
      if (e.key === 'Escape') { stopAuto(); return; }
      if (!KEYS[e.code]) return;
      e.preventDefault(); if (e.repeat && !keys.has(e.code)) return;
      keys.add(e.code); stopAuto();
    });
    addEventListener('keyup', (e) => { keys.delete(e.code); if (e.key === 'Meta') keys.clear(); });
    addEventListener('blur', release);
    document.addEventListener('visibilitychange', () => { release(); fpsReset(); if (document.hidden && mode !== 'fly' && audio) audio.update(skier, 0, { paused: true }); });

    // mouse: a click locks the pointer, a drag looks around without it
    document.addEventListener('pointerlockerror', refused);
    document.addEventListener('pointerlockchange', () => {
      drag = null; look.x = look.y = 0;
      if (locked()) { if (mode === 'fly') note('Press Esc to get the mouse back'); return; }
      freedAt = performance.now(); if (mode === 'ski' && !$('helpBox').open) pause();
    });
    canvas.addEventListener('pointerdown', (e) => {
      canvas.focus({ preventScroll: true });
      openSkiMenu(false); if (mode !== 'fly') { peek(false); setTools(false); } else if (narrow()) { setPlaces(false); setTools(false); }
      if (e.pointerType === 'mouse') {
        endTour();
        if (locked()) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 };
        try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* pointer already gone */ }
        return;
      }
      showTouch(); endTour(); e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* pointer already gone */ }
      if (e.clientX < innerWidth * 0.45 && stick.id === null) {
        Object.assign(stick, { id: e.pointerId, x: e.clientX, y: e.clientY, fx: 0, fy: 0 });
        const s = $('stick'); s.hidden = false; s.style.left = e.clientX + 'px'; s.style.top = e.clientY + 'px'; s.firstElementChild.style.transform = '';
      } else if (!touchLook) touchLook = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (stick.id === e.pointerId) {
        let dx = e.clientX - stick.x, dy = e.clientY - stick.y; const l = Math.hypot(dx, dy), k = l > 48 ? 48 / l : 1;
        dx *= k; dy *= k; $('stick').firstElementChild.style.transform = `translate(${dx}px,${dy}px)`;
        stick.fx = l < 6 ? 0 : dx / 48; stick.fy = l < 6 ? 0 : -dy / 48;
        if (l >= 6) stopAuto();
        return;
      }
      const d = drag && drag.id === e.pointerId ? drag : touchLook && touchLook.id === e.pointerId ? touchLook : null;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y; d.x = e.clientX; d.y = e.clientY;
      if (d === drag) { d.far += Math.abs(dx) + Math.abs(dy); if (d.far < 4) return; canvas.classList.add('dragging'); }
      const k = d === drag ? 0.0032 : 0.0048;
      look.x += dx * k; look.y -= dy * k; stopAuto();
    });
    const up = (e) => {
      if (stick.id === e.pointerId) { stick.id = null; stick.fx = stick.fy = 0; $('stick').hidden = true; }
      if (touchLook && touchLook.id === e.pointerId) touchLook = null;
      if (drag && drag.id === e.pointerId) {
        const click = drag.far < 4 && e.type === 'pointerup' && e.button === 0; drag = null; canvas.classList.remove('dragging');
        if (click) { if (paused) resume(true); else grabMouse(); }
      }
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    document.addEventListener('mousemove', (e) => {
      if (!locked() || !(e.movementX || e.movementY)) return;
      look.x += clamp(e.movementX, -250, 250) * 0.0021; look.y -= clamp(e.movementY, -250, 250) * 0.0021; stopAuto();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault(); if (e.ctrlKey || mode !== 'fly') return;
      endTour(); const px = e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 200 : 1);
      setSpeed(speed * Math.exp(-clamp(px, -200, 200) * 0.0014)); if (still) readout();
    }, { passive: false });

    const showTouch = () => { if (!document.body.classList.contains('touch')) { document.body.classList.add('touch'); measureUI(); dirty = true; } };
    if (matchMedia('(hover: none) and (pointer: coarse)').matches) showTouch();
    document.querySelectorAll('#lift button').forEach((b) => {
      const on = (e) => { e.preventDefault(); if (b.setPointerCapture && e.pointerId !== undefined) b.setPointerCapture(e.pointerId); lift = +b.dataset.up; b.classList.add('held'); stopAuto(); };
      const off = () => { if (b.classList.contains('held')) { lift = 0; b.classList.remove('held'); } };
      b.addEventListener('pointerdown', on); b.addEventListener('contextmenu', (e) => e.preventDefault());
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) b.addEventListener(t, off);
      b.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') on(e); }); b.addEventListener('keyup', off);
    });

    document.querySelectorAll('#act button').forEach((b) => {
      const a = b.dataset.act, hold = a in holdBtn;
      const on = (e) => { e.preventDefault(); if (frozen()) return; if (hold) { if (b.setPointerCapture && e.pointerId !== undefined) b.setPointerCapture(e.pointerId); holdBtn[a] = true; } else press[a] = true; b.classList.add('held'); };
      const off = () => { if (hold) holdBtn[a] = false; b.classList.remove('held'); };
      b.addEventListener('pointerdown', on); b.addEventListener('contextmenu', (e) => e.preventDefault());
      for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture', 'blur']) b.addEventListener(t, off);
      b.addEventListener('keydown', (e) => { if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) on(e); }); b.addEventListener('keyup', off);
    });
    $('skiMenu').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) startSki({ ...(b.dataset.from === 'here' ? spotBelow() || {} : {}), lock: e.detail > 0 }); });
    document.addEventListener('pointerdown', (e) => { if (!$('skiMenu').hidden && !e.target.closest('#skiMenu, #ski')) openSkiMenu(false); });
    $('resume').onclick = (e) => resume(e.detail > 0);
    $('pickTrail').onclick = () => { peek(true); const b = $('places').querySelector('button'); if (b) b.focus(); };
    $('restart').onclick = () => putSkier(undefined, 'Lodge');
    $('leave').onclick = stopSki;
    for (const l of world.lifts) if (l.type === 'chair_lift') terminals.push(l.pts[0], l.pts[l.pts.length - 1]);

    $('tools').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.time) setTime(d.time);
      else if (d.quality) { userQuality = true; setQuality(d.quality); }
      else if (d.opt === 'labels') { labelsOn = !labelsOn; syncButtons(); }
      else if (d.opt) { opts[d.opt] = !opts[d.opt]; syncButtons(); }
      else if (b === $('ski')) toggleSki(e.detail > 0);
      else if (b === $('sound')) toggleSound();
      else if (b === $('trailsBtn')) peek(!document.body.classList.contains('peek'));
      else if (b === $('viewBtn')) setTools(!$('tools').classList.contains('open'));
      else if (b === $('help')) { release(); stopAuto(); $('helpBox').showModal(); }
      else if (b === $('tour')) { if (auto && auto.kind === 'tour') stopAuto(); else { if (narrow()) { setPlaces(false); setTools(false); } startTour(); } }
    });
    $('helpClose').onclick = () => $('helpBox').close();
    $('helpBox').addEventListener('click', (e) => { if (e.target === $('helpBox')) $('helpBox').close(); });
    $('placesBtn').onclick = () => { if (mode !== 'fly') return peek(false); setPlaces($('places').hidden); if (narrow()) setTools(false); };
    $('mapBtn').onclick = () => setMap($('map').hidden);
    $('map').addEventListener('click', (e) => {
      const r = $('map').getBoundingClientRect(), x = clamp(mapView.x + ((e.clientX - r.left) / r.width) * SPAN, 10, S - 10), z = clamp(mapView.z + ((e.clientY - r.top) / r.height) * SPAN, 10, S - 10);
      if (mode !== 'fly') { putSkier(groundSpot(x, z), 'New spot'); return; }
      const agl = clamp(cam.y - engine.heightAt(cam.x, cam.z), 35, 150);
      flyTo({ x, z, y: engine.heightAt(x, z) + agl, yaw: cam.yaw, pitch: cam.pitch });
    });
    // after a mouse press on a control, hand the keyboard back to flying; keyboard users keep their place
    document.addEventListener('click', (e) => {
      if (e.detail > 0 && e.target.closest('button') && !$('helpBox').open && $('skiMenu').hidden && !document.body.classList.contains('peek')) canvas.focus({ preventScroll: true });
    });
    addEventListener('resize', resize);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fail('The graphics card stopped responding', 'Reload the page to go back to the mountain. Choosing Low quality can help.'); });
  }

  let wasWide = null;
  function resize() {
    renderer.resize();
    const wide = innerWidth > 1000 && innerHeight > 520;
    if (wide !== wasWide) { if (mode === 'fly') setPlaces(wide); setTools(false); if (wasWide === null) setMap(innerHeight > 520); wasWide = wide; }
    dirty = true; measureUI(); if (still && NV.app) renderOnce();
  }

  // ---------------------------------------------------------------- frames
  let last = 0, frames = 0, span = 0;
  function fpsReset() { frames = 0; span = -2; last = performance.now(); } // ignore the first two seconds
  fpsReset();
  function watchSpeed(dt) {
    span += dt; if (span <= 0) return;
    frames++;
    if (span < 4) return;
    if (frames / span < 28 && opts.quality === 'high' && !userQuality) { setQuality('low'); if (!auto || auto.kind !== 'tour') note('Switched to Low quality for smoother motion'); }
    frames = span = 0;
  }
  let frameDt = 1 / 60;
  function draw(all) {
    if (mode === 'ski') { renderer.render(skier.eye, clock, { ...opts, fp: { skier, draws } }); hud(frameDt); } else renderer.render(cam, clock, opts);
    placeSigns(all); drawMap(); readout(); dirty = false;
  }
  function renderOnce() { draw(true); }
  const axis = (...a) => { let v = 0; for (let i = 0; i < a.length; i += 2) if (keys.has(a[i])) v += a[i + 1]; return clamp(v, -1, 1); };
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const real = Math.max(0, (now - last) / 1000), dt = Math.min(real, 0.1); last = now;
    if (real < 5) watchSpeed(real);
    if (mode !== 'ski' && (!calm.matches || opts.snow || mode === 'in')) clock += dt;
    frameDt = dt;
    try {
      if (mode === 'ski') {
        if (!frozen()) advance(dt, skiInput(dt)); else { look.x = look.y = 0; if (audio) audio.update(skier, dt, { paused: true }); }
      } else if (auto) {
        const a = auto; look.x = look.y = 0;
        if (a.update(dt) && auto === a) { auto = null; rest(); if (a.done) a.done(); }
      } else {
        if (cam.roll || cam.fov !== FOV) { const k = Math.exp(-dt * 5); cam.roll = Math.abs(cam.roll) < 1e-3 ? 0 : cam.roll * k; cam.fov = Math.abs(cam.fov - FOV) < 1e-3 ? FOV : FOV + (cam.fov - FOV) * k; }
        if (currentPlace && (keys.size || look.x || look.y || lift || stick.fx || stick.fy)) markPlace(null);
        engine.step({
          fwd: clamp(axis('KeyW', 1, 'ArrowUp', 1, 'KeyS', -1, 'ArrowDown', -1) + stick.fy, -1, 1),
          right: clamp(axis('KeyD', 1, 'ArrowRight', 1, 'KeyA', -1, 'ArrowLeft', -1) + stick.fx, -1, 1),
          up: clamp(axis('Space', 1, 'KeyE', 1, 'ShiftLeft', -1, 'ShiftRight', -1, 'KeyQ', -1, 'KeyC', -1) + lift, -1, 1),
          dyaw: look.x + axis('KeyL', 1, 'KeyJ', -1) * 1.3 * dt, dpitch: look.y + axis('KeyI', 1, 'KeyK', -1) * dt, speed,
        }, dt);
        look.x = look.y = 0;
      }
      if (mode === 'fly' && audio) audio.update(null, dt, {});
      draw(false);
    } catch (e) { fail('The mountain stopped', 'Something went wrong while drawing. Reload to start again.', e); }
  }

  start();
})();
