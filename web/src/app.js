// Interface, input, labels, map and frame loop.
(() => {
  const NV = (window.NV = window.NV || {});
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const FT = 3.28084, MPH = 2.23694, FOV = Math.PI / 3, TAU = Math.PI * 2, HALF_FOV = Math.tan(Math.PI / 6);
  const wrap = (a) => a - TAU * Math.round(a / TAU);
  const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const tags = location.hash.slice(1).split(','), still = tags.includes('still'); // '#attitash,still': one frame at a time, for tests
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const LEVEL = { novice: '#16834a', intermediate: '#1c5dc0', advanced: '#0c1114', expert: '#0c1114', sled: '#c25414' }, LEVELS = [['Easier', 'novice'], ['More difficult', 'intermediate'], ['Most difficult', 'advanced'], ['Experts only', 'expert']];

  const canvas = $('view');
  const opts = { time: 'day', trailLines: false, snow: false, quality: 'high' };
  let W, D, site, set, tall = false; // map size, sites.js entry, interface settings, and whether this is a big mountain
  // interface settings: map windows (m), flying speed (m/s), and how far signs carry (m)
  const SMALL = { span: [1000, 560], speed: 25, fastest: 120, line: 1, mapScale: 1, reach: { trail: 1000, lift: 850, building: 480 }, weight: { trail: 1, lift: 1.35, building: 1.15, head: 0.8 } };
  const BIG = { span: [1400, 640], speed: 45, fastest: 240, line: 1.45, mapScale: 0.6, reach: { trail: 1300, lift: 3200, building: 420, lodge: 2200, summit: 6500, place: 2600, far: 6e4 }, weight: { trail: 1, lift: 0.5, building: 1.6, lodge: 0.45, summit: 0.1, place: 0.4, far: 1, head: 0.8 } };
  const LOCAL = {
    nashoba: { valley: 71.5, hill: [700, 1050], mapHome: [500, 900], skyline: { x: 700, z: 1010, dx: 0.86, dz: -0.51, half: 560, from: -350, to: 420, lo: 66, span: 66 } },
    // Real summits, placed from latitude and longitude (UTM 19N) and moved to the top of the terrain model there, all within 500 m
    attitash: { split: 1580, peaks: [{ name: 'Attitash' }, { name: 'Bear Peak', west: true }], far: [['Mt. Washington', 6288, -3025, -20633], ['Mt. Adams', 5793, -2003, -26161], ['Mt. Jefferson', 5712, -4056, -24332], ['Carter Dome', 4832, 6885, -19985], ['Mt. Carrigain', 4700, -15213, -1230], ['Mt. Willey', 4285, -12747, -11239],
      ['Kearsarge North', 3268, 13121, -1859], ['North Moat Mountain', 3196, 3375, 4898], ['Mt. Chocorua', 3490, -1602, 14652], ['Mt. Passaconaway', 4043, -10250, 14277], ['Mt. Tripyramid', 4180, -15164, 12088]] },
    // Peaks named in work/sb/research/trails.md; each stands on the summit of the terrain model whose height fits its published one
    snowbird: { snap: 60, skyline: { x: 1900, z: 1700, dx: 0, dz: -1, half: 1950, from: -900, to: 1150, lo: 2820, span: 780 }, peaks: [{ name: 'Hidden Peak', x: 2779, z: 2774 }, { name: 'Mt. Baldy', x: 3375, z: 2015 }, { name: 'American Fork Twin Peaks', x: 1791, z: 3767 }],
      far: [['Mt. Superior', 11040, 946, -705], ['Monte Cristo', 11132, 590, -607], ['Dromedary Peak', 11107, -2354, -835], ['Broads Fork Twin Peaks', 11330, -3613, -935], ['Sugarloaf', 11051, 4502, 2252], ["Devil's Castle", 10920, 5512, 2314], ['Mt. Timpanogos', 11750, 2542, 21590],
        ['Box Elder Peak', 11101, -1600, 10550], ['Red Baldy', 11171, 909, 5051], ['White Baldy', 11321, -309, 5849], ['Pfeifferhorn', 11326, -2377, 5746], ['Lone Peak', 11253, -6534, 6499]] },
  };
  const expected = () => ({ ...NV.data, ...NV.expect }), nameOf = (id) => (NV.expect && NV.expect[id] || NV.data[id].world).name; // the mountains in this page, also those still coming in
  let tram = null; // the Aerial Tram, where there is one
  let world, engine, renderer, skier = null, body = null, audio = null, crowd = null, cam, labelsOn = true, speed = SMALL.speed, clock = 0, running = false, failed = false;
  let auto = null; // scripted camera move: { kind: 'goto' | 'tour' | 'ski', update(dt) -> finished }

  // ---------------------------------------------------------------- loading
  let menuUp = false, leaving = false, chosen = '';
  const keep = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (_) { /* storage blocked */ } return null; };
  function closeMenu() { if (menuUp && NV.menu && NV.menu.close) NV.menu.close(); menuUp = false; }
  function plainMenu(ids) { // stand-in when menu.js is missing
    return new Promise((ok) => {
      $('bar').hidden = true; $('loadText').textContent = 'Where do you want to ski?';
      for (const id of ids) {
        const b = document.createElement('button'); b.className = 'pick'; b.textContent = nameOf(id); $('retry').before(b);
        b.onclick = () => { document.querySelectorAll('.pick').forEach((o) => o.remove()); $('bar').hidden = false; ok(id); };
      }
      document.querySelector('.pick').focus();
    });
  }
  async function choose() { // the hash skips the menu
    const ids = Object.keys(expected()), asked = ids.find((id) => tags.includes(id)); if (asked) return asked;
    if (ids.length < 2) return ids[0];
    let id; const behind = [...document.body.children].filter((e) => /^(BUTTON|CANVAS|DIV|SECTION)$/.test(e.tagName) && e.id !== 'load'); behind.forEach((e) => { e.inert = true; }); // Tab stays in the menu
    if (NV.showMenu) { menuUp = true; const p = NV.showMenu({ mountains: ids, data: NV.data, sites: NV.sites || {}, last: keep('skigame.last') }); $('load').hidden = true; id = await p; if (!NV.menu || !NV.menu.progress) { $('load').hidden = false; } } else id = await plainMenu(ids);
    behind.forEach((e) => { e.inert = false; }); chosen = id; location.hash = id; return id; // reloading now stays on this mountain, and Back returns to the menu
  }
  function toMountains() {
    if (leaving) return; leaving = true; running = false; release();
    if (document.pointerLockElement) document.exitPointerLock();
    if (audio) try { audio.update(null, 0, {}); } catch (_) { /* leaving anyway */ }
    location.hash = ''; location.reload();
  }
  addEventListener('hashchange', () => { // Back and Forward, also while loading, or a hash typed by hand
    const now = location.hash.slice(1).split(','); if (!leaving && (chosen ? !now.includes(chosen) : Object.keys(expected()).some((id) => now.includes(id)))) { leaving = true; location.reload(); }
  });
  function progress(part, text) {
    $('bar').firstElementChild.style.transform = `scaleX(${part})`;
    if (text) $('loadText').textContent = text;
    if (menuUp && NV.menu && NV.menu.progress) NV.menu.progress(part, text);
  }
  function fail(title, text, err) {
    if (failed) return;
    failed = true; running = false;
    if (document.pointerLockElement) document.exitPointerLock();
    if (err) console.error(err);
    closeMenu();
    $('load').hidden = false; $('load').classList.add('failed');
    $('loadTitle').textContent = title; $('loadText').textContent = text;
    $('detail').hidden = !err; if (err) $('detail').textContent = 'Details: ' + (err.message || err);
    $('retry').hidden = false; $('retry').focus(); $('other').hidden = !location.hash || Object.keys(expected()).length < 2;
  }
  $('retry').onclick = () => location.reload();
  $('other').onclick = () => toMountains();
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

  // ---------------------------------------------------------------- full screen (V works on the mountain menu too)
  function toggleFull() {
    const lost = () => note('Full screen isn\u2019t available here');
    try { const p = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen({ navigationUI: 'hide' }); if (p && p.catch) p.catch(lost); } catch (_) { lost(); }
  }
  if (document.fullscreenEnabled) {
    for (const id of ['full', 'fullSmall']) { $(id).hidden = false; $(id).onclick = toggleFull; }
    addEventListener('keydown', (e) => { if (e.code === 'KeyV' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '')) toggleFull(); });
    document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; $('full').setAttribute('aria-pressed', on); $('full').title = (on ? 'Leave full screen' : 'Full screen') + ' (V)'; });
  }

  async function start() {
    if (!hasWebGL2()) return fail('This browser can’t draw the mountain', 'The page needs WebGL 2. Update your browser, or turn on hardware acceleration in its settings, then reload.');
    if (typeof DecompressionStream === 'undefined') return fail('This browser is too old', 'The terrain can’t be unpacked here. Use Chrome 80, Safari 16.4, Firefox 113 or anything newer.');
    try {
      const id = chosen = chosen || await choose(); keep('skigame.last', id);
      const name = nameOf(id); document.title = $('title').textContent = $('loadTitle').textContent = name;
      const waited = NV.data[id] ? 0 : 0.3; if (!waited) progress(0.05, 'Unpacking the terrain'); await paint();
      ({ world, engine } = await NV.boot(id, (stage, q) => (stage === 'arrive' ? progress(0.02 + 0.28 * q, `Still downloading the map, ${Math.floor(q * 100)}% so far`) : progress(Math.max(0.05, waited) + (0.4 - Math.max(0.05, waited)) * q, 'Unpacking the terrain')))); cam = engine.camera; settle(id);
      progress(0.4, 'Building lifts and lodges'); await paint();
      const models = NV.buildModels(world, engine); tram = models.tram || null;
      progress(0.55, 'Planting the trees'); await paint();
      renderer = await (NV.createRendererAsync || NV.createRenderer)(canvas, world, engine, models, (q) => progress(0.55 + 0.25 * clamp(+q || 0, 0, 1)));
      if (NV.createSkier && NV.createBody) { skier = NV.createSkier(world, engine, models); body = NV.createBody(); }
      if (NV.createAudio) audio = NV.createAudio(world, engine, models);
      $('ski').hidden = !skier;
      if (NV.createCrowd) { progress(0.8, 'Waking up the skiers'); await paint(); wakeCrowd(models); }
      progress(0.85, 'Drawing the map'); await paint();
      buildMap(); buildSkyline(); buildPlaces(); buildSigns(models.labels || []); buildTour();
      setCam(overview()); stepCrowd(1e-3);
      progress(0.95, 'Taking the first look'); await paint();
      bindInput(); syncButtons(); resize();
      renderOnce();
      NV.app = { renderer, engine, setView, setTime, renderOnce, startSki, stopSki, toMountains, world, skier, body, audio, tick: tickSki, get crowd() { return crowd; }, setSkiers, liveCrowd(dt = 1 / 60) { clock += dt; stepCrowd(dt); },  get mode() { return mode; }, get tour() { return tour; } };
      progress(1); $('load').hidden = true; closeMenu();
      canvas.focus({ preventScroll: true });
      if (!still) { running = true; last = performance.now(); requestAnimationFrame(frame); }
    } catch (e) { if (e.missing) fail('The map didn’t arrive', 'The page ended before this mountain was in. Check your connection and reload, or pick another mountain.'); else fail('The mountain didn’t load', 'Something went wrong while building the scene. Reload to try again.', e); }
  }

  const chairs = () => world.lifts.filter((l) => l.type === 'chair_lift'), rides = () => world.lifts.filter((l) => l.type === 'tram').concat(chairs()); // a tram counts as a way up like any chair
  const tunnelIn = (pts) => [pts[0], pts[1]]; // a tunnel is drawn from its entrance on the front side, whichever end is higher
  const ends = (pts) => { const a = pts[0], b = pts[pts.length - 1]; return engine.heightAt(...a) <= engine.heightAt(...b) ? [a, b] : [b, a]; }; // [bottom, top]
  function settle(id) { // everything the interface needs to know about the chosen mountain
    W = engine.W; D = engine.D; site = { ...(world.site || {}) };
    const lines = rides().map((l) => ends(l.pts)), lows = lines.map((l) => engine.heightAt(...l[0])), tops = lines.map((l) => engine.heightAt(...l[1]));
    const lo = Math.min(...lows), hi = Math.max(...tops);
    tall = hi - lo > 200; set = { ...(tall ? BIG : SMALL), ...LOCAL[id], lo, hi, stations: lines.map((l) => l[0]) };
    speed = set.speed; SPAN = set.span[0];
    document.body.classList.toggle('tall', tall);
    set.area = [0, 1].map((i) => { const v = world.trails.flatMap((t) => t.pts.map((p) => p[i])); return [Math.min(...v) - 300, Math.max(...v) + 300]; });
    if (tall) { // peaks: the top of the highest chairlift on each side
      set.split = set.split || W / 2; set.peaks = (set.peaks || [{ name: world.name }]).map((p) => {
        if (p.x !== undefined) return p;
        const mine = lines.filter((l) => (l[0][0] + l[1][0]) / 2 < set.split === !!p.west), l = (mine.length ? mine : lines).reduce((a, b) => (engine.heightAt(...b[1]) > engine.heightAt(...a[1]) ? b : a)); return { ...p, x: l[1][0], z: l[1][1] };
      });
    }
    if (set.snap) { // the highest ground near a surveyed position is where its label stands
      const top = (x, z, r) => { let b = [x, z, -1e9]; for (let j = -r; j <= r; j += 15) for (let i = -r; i <= r; i += 15) if (i * i + j * j <= r * r) { const y = landAt(x + i, z + j); if (y > b[2]) b = [x + i, z + j, y]; } return b; };
      set.peaks = (set.peaks || []).map((p) => { const b = top(p.x, p.z, set.snap); return { ...p, x: b[0], z: b[1] }; }); set.far = (set.far || []).map(([n, ft, x, z]) => { const b = top(x, z, set.snap); return [n, ft, b[0], b[1]]; });
    }
    if (!site.overview) { // no entry in sites.js: look at the lifts from their low side
      const pts = lines.flat(), mean = (list, i) => list.reduce((s, p) => s + p[i], 0) / list.length, low = lines.map((l) => l[0]), top = lines.map((l) => l[1]);
      const dx = mean(low, 0) - mean(top, 0), dz = mean(low, 1) - mean(top, 1), l = Math.hypot(dx, dz) || 1;
      site.overview = { tx: mean(pts, 0), tz: mean(pts, 1), ty: (lo + hi) / 2, dirX: dx / l, dirZ: dz / l, rise: 0.2, near: 300, far: 3000, pts };
    }
    if (!site.bases || !site.bases.length) site.bases = [{ name: 'the lodge' }];
    if (!site.tour) site.tour = [];
    if (!set.skyline) {
      const o = site.overview, across = o.pts.map((p) => (p[0] - o.tx) * -o.dirZ + (p[1] - o.tz) * o.dirX), deep = o.pts.map((p) => -((p[0] - o.tx) * o.dirX + (p[1] - o.tz) * o.dirZ));
      set.skyline = { x: o.tx, z: o.tz, dx: o.dirX, dz: o.dirZ, half: Math.max(...across.map(Math.abs)) * 1.12, from: Math.min(...deep) - 100, to: Math.max(...deep) + 100, lo: lo - 5, span: hi - lo + 40 };
    }
  }
  // height of the land here, on the map or in the mountains around it
  function landAt(x, z) {
    if (x >= 0 && z >= 0 && x < W && z < D) return engine.heightAt(x, z);
    const H = engine.horizon; if (!H) return -1e9;
    for (const g of [H.mid, H.far]) {
      const u = (x - g.x0) / g.cell, v = (z - g.z0) / g.cell, i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= g.n - 1 || j >= g.n - 1) continue;
      const a = u - i, b = v - j, k = j * g.n + i, h = g.h; return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + g.n] * (1 - a) + h[k + g.n + 1] * a) * b;
    }
    return -1e9;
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
    const aspect = innerWidth / Math.max(1, innerHeight), { tx, tz, ty, dirX, dirZ, rise, near, far, pts } = site.overview;
    // the open board covers the left edge on wide screens
    const margin = aspect > 1.2 ? 0.82 : aspect < 0.8 ? 1.35 : 1;
    let v;
    for (let d = near; d <= far; d += 20) {
      const x = clamp(tx + d * dirX, 20, W - 20), z = clamp(tz + d * dirZ, 20, D - 20);
      v = lookAt(x, ty + 20 + d * rise, z, tx, ty, tz);
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
      if (pts.every(([px, pz]) => {
        const ax = px - x, az = pz - z, f = s * ax - c * az, r = c * ax + s * az;
        return f > 0 && Math.abs(r) / f < HALF_FOV * aspect * margin;
      })) break;
    }
    return v;
  }
  function viewOf(pts) { // stand off the downhill end, high enough to see over the trees
    const [b, a] = ends(pts);
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, off = len * 0.5 + 45 + len * 0.18, g = engine.heightAt(mx, mz);
    const x = clamp(mx + (dx / len) * off, 10, W - 10), z = clamp(mz + (dz / len) * off, 10, D - 10), low = Math.max(engine.heightAt(x, z), g - 8) + 30;
    if (!tall) return lookAt(x, low + len * 0.13, z, mx, g, mz);
    // a steep run already leans toward you, so stay lower for it; then rise until nothing blocks the middle of it
    const steep = Math.abs(engine.heightAt(...a) - engine.heightAt(...b)) / len, d = Math.hypot(x - mx, z - mz);
    let y = low + len * Math.max(0.03, 0.16 - steep * 0.4);
    for (let tries = 0; tries < 40; tries++) {
      let hit = false;
      for (let s = 15; s < d - 45 && !hit; s += 15) { const k = s / d, px = x + (mx - x) * k, pz = z + (mz - z) * k; hit = canopy(px, pz) > y + (g - y) * k; }
      if (!hit) break; y += 10;
    }
    return lookAt(x, y, z, mx, g, mz);
  }
  const canopy = (x, z) => engine.heightAt(x, z) + (engine.cls[Math.round(clamp(z, 0, D - 1)) * W + Math.round(clamp(x, 0, W - 1))] === 1 ? 20 : 1);
  function viewOfTunnel(pts) { // the entrance, seen from the slope in front of it
    const [a, b] = tunnelIn(pts), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, x = clamp(a[0] - ((b[0] - a[0]) / l) * 70, 10, W - 10), z = clamp(a[1] - ((b[1] - a[1]) / l) * 70, 10, D - 10), g = engine.heightAt(...a);
    return lookAt(x, Math.max(canopy(x, z) + 4, g + 22), z, a[0], g + 3, a[1]);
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
    const dur = clamp(0.9 + Math.sqrt(dist) * 0.085 + Math.abs(turn) * 0.6, 0.9, tall ? 8 : 5.5), arch0 = Math.min(tall ? 160 : 60, dist * 0.09), over = (p) => clamp(p.y - engine.heightAt(p.x, p.z), 0, 2);
    const low0 = over(from), low1 = over(v), hop = Math.min(tall ? 34 : 24, dist * 0.3), roll = v.roll || 0, fov = v.fov || FOV;
    let t = 0, arch = arch0;
    if (tall && dist > 150) for (let k = 0.06; k < 0.95; k += 0.02) { // curve over ridges instead of scraping along them
      const e = smooth(k), g = engine.heightAt(from.x + (v.x - from.x) * e, from.z + (v.z - from.z) * e) + 34 * Math.min(1, 6 * e * (1 - e));
      arch = Math.min(420, Math.max(arch, (g - from.y - (v.y - from.y) * e) / Math.max(0.12, Math.sin(Math.PI * e))));
    }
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
  let tour;
  function buildTour() {
    const o = overview(), at = site.overview, keys = site.tour.map(([x, z, h, tx, tz]) => [x, engine.heightAt(x, z) + h, z, tx, engine.heightAt(tx, tz) + 3, tz]);
    keys.push([o.x, o.y, o.z, at.tx, at.ty, at.tz]);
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
    for (const q of pts) q[1] = Math.max(q[1], tall ? overTrees(q[0], q[2]) : engine.heightAt(q[0], q[2]) + 11);
    let ys = pts.map((q) => q[1]);
    if (tall) ys = ys.map((_, i) => Math.max(...ys.slice(Math.max(0, i - 12), i + 13))); // so that smoothing never dips below what it has to clear
    pts.forEach((q, i) => { const r = Math.min(12, i, pts.length - 1 - i); let s = 0; for (let k = -r; k <= r; k++) s += ys[i + k]; q[1] = s / (2 * r + 1); });
    let d = 0; pts.forEach((q, i) => { if (i) d += Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1], q[2] - pts[i - 1][2]); q.dist = d; });
    tour = { pts, length: d, top: site.tourSpeed || Math.max(27, d / 230) };
  }
  let treeTops = null; // highest tree top in each 10 m square
  function overTrees(x, z) {
    const n = Math.ceil(W / 10), m = Math.ceil(D / 10);
    if (!treeTops) { treeTops = new Float32Array(n * m); const T = engine.trees; for (let i = 0; i < T.length; i += 5) { const k = Math.min(m - 1, (T[i + 2] / 10) | 0) * n + Math.min(n - 1, (T[i] / 10) | 0); treeTops[k] = Math.max(treeTops[k], T[i + 1] + T[i + 3]); } }
    let y = engine.heightAt(x, z) + 11; const a = (x / 10) | 0, b = (z / 10) | 0;
    for (let j = Math.max(0, b - 1); j <= Math.min(m - 1, b + 1); j++) for (let i = Math.max(0, a - 1); i <= Math.min(n - 1, a + 1); i++) y = Math.max(y, treeTops[j * n + i] + 4);
    return y;
  }
  const tourView = (q) => lookAt(q[0], q[1], q[2], q[3], q[4], q[5]);
  function startTour() {
    const { pts, length, top } = tour, STOPS = site.tour;
    if (mode !== 'fly' || !STOPS.length) return;
    let dist = 0, v = 0, i = 0, caption = '', hold = 0, stop = -1;
    const say = (q) => { const c = STOPS[q.stop][5]; if (c !== caption) note((caption = c), true); };
    const glide = { kind: 'tour', update(dt) {
      if (calm.matches) { // no gliding: show each stop as a still
        hold -= dt; if (hold > 0) return false;
        if (++stop >= STOPS.length) { setCam(overview()); return true; }
        while (stop + 1 < STOPS.length && STOPS[stop + 1][5] === STOPS[stop][5]) stop++;
        hold = 5; const q = pts[stop * 60]; setCam(tourView(q)); say(q); return false;
      }
      const target = Math.min(top, 2 + dist * 0.6, 1.5 + (length - dist) * 0.45);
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
    document.querySelectorAll('[data-crowd]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.crowd === crowdLevel));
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

  let soundOn = false; // true once a press or click has started the sound
  function startSound() { if (audio) { audio.start(); soundOn = true; } }
  function toggleSound() { if (!audio) return; startSound(); audio.setMuted(!audio.muted); syncButtons(); note(audio.muted ? 'Sound off' : 'Sound on'); }
  let userQuality = false;
  function setQuality(q) { opts.quality = q; renderer.resize(); syncButtons(); }

  // ---------------------------------------------------------------- the other skiers
  let crowdLevel = 'normal', userCrowd = false; // 'off', 'quiet' (Few) or 'normal' (Many)
  const people = () => (crowd && crowdLevel !== 'off' ? crowd : null);
  let crowdFell = false;
  function loseCrowd(e) { console.error('The other skiers went home:', e); crowd = null; $('crowdSet').hidden = true; dirty = true; } // the mountain works without them
  function wakeCrowd(models) {
    const was = keep('skigame.skiers'); if (/^(off|quiet|normal)$/.test(was)) { crowdLevel = was; userCrowd = true; }
    try { crowd = NV.createCrowd(world, engine, models, skier); crowd.setLevel(crowdLevel); $('crowdSet').hidden = false; } catch (e) { loseCrowd(e); }
  }
  function setSkiers(level) { crowdLevel = level; if (crowd) try { crowd.setLevel(level); crowd.events.length = 0; } catch (e) { loseCrowd(e); } stepCrowd(1e-3); syncButtons(); } // the tiny step fills the hill at once, also when the clock stands still
  function stepCrowd(dt) { // dt on the clock that moves the chairs
    const c = people(); if (!c || !(dt > 0)) return;
    try {
      const ear = mode === 'ski' ? skier.eye : cam, hits = c.stats.hits; c.step(dt, clock);
      if (mode === 'ski' && c.stats.hits > hits) bumped(c.list);
      if (c.events.length) for (const e of c.events.splice(0)) { // read at once: the crowd reuses these
        if (audio && audio.crowd && soundOn && (mode === 'ski' || Math.hypot(e.x - ear.x, e.y - ear.y, e.z - ear.z) < 70)) audio.crowd(e, ear);
      }
    } catch (e) { // once: send everybody back to the start; twice: the mountain goes on without them
      if (crowdFell || !c.reset) return loseCrowd(e); crowdFell = true; console.warn('The other skiers start over:', e); try { c.reset(); c.events.length = 0; } catch (e2) { loseCrowd(e2); }
    }
  }
  const OOF = { grown: ['Oof! You took out a skier.', 'Oof! Snow down the neck for two.', 'Whoops! That one came out of nowhere.', 'Oof! Two skiers, one snowball.', 'Yard sale! Everybody is fine.', 'Oof! Nice to meet you too.', 'Whoops! Hugs are for the lodge.'],
    kid: ['Oof! Watch out for the little ones.', 'Oof! That pizza had the right of way.', 'Whoops! Small skier, big bump.', 'Oof! The little one wants a rematch.', 'Whoops! Hot chocolate is on you.', 'Oof! They bounce back fast at that size.'] };
  let lastOof = '', oofAt = -1e9; // on the skiing clock
  function bumped(all) { // you ran into somebody: a word about it if they went down
    let npc = null, near = 6; for (const n of all) { const d = Math.hypot(n.x - skier.eye.x, n.z - skier.eye.z); if (n.mode === 'fall' && d < near) { near = d; npc = n; } }
    if (!npc || simTime - oofAt < 4) return; oofAt = simTime; // a pile-up counts once
    if (run && (skier.mode === 'fall' || skier.events.some((e) => e.type === 'fall'))) run.bumps = (run.bumps || 0) + 1;
    const list = OOF[npc.type === 'kid' ? 'kid' : 'grown'].filter((s) => s !== lastOof);
    lastOof = list[Math.floor(Math.random() * list.length)]; hintGap = Math.max(hintGap, 4); note(lastOof, false, 2800);
  }

  // ---------------------------------------------------------------- places
  let currentPlace = null, wholeRow = null;
  function markPlace(b) {
    if (currentPlace) currentPlace.removeAttribute('aria-current');
    currentPlace = b; if (b) b.setAttribute('aria-current', 'true');
  }
  const add = (tag, parent, text) => { const e = document.createElement(tag); if (text) e.textContent = text; parent.append(e); return e; };
  function placeRow(ul, name, view, spot) { // spot: where a skier is put down
    const b = add('button', add('li', ul), name);
    b.onclick = () => {
      if (mode !== 'fly') { putSkier(spot(), name); resetSearch(); return b; }
      flyTo(view()); markPlace(b); if (narrow()) setPlaces(false);
    };
    return b;
  }
  function placeGroup(parent, title, level, items, view) {
    if (!items.length) return;
    const g = add('div', parent), h = add('h2', g); g.className = 'group';
    const m = add('span', h); m.className = 'mark ' + level; h.append(title);
    const ul = add('ul', g);
    for (const it of items) placeRow(ul, it.name, () => (it.type === 'tunnel' ? viewOfTunnel(it.pts) : view(it.pts)), () => (it.type ? liftSpot(it.pts, it.type) : it.glade ? gladeSpot(it.pts) : it.level ? (skier && skier.trailhead && world.id !== 'nashoba' && skier.trailhead(it.name) ? { ...skier.trailhead(it.name), skis: true } : trailSpot(it.pts)) : buildingSpot(it.pts)));
  }
  const lengthOf = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
  const middleX = (pts) => pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const areaOf = (pts) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const notable = (b) => !!b.name && (world.id === 'snowbird' ? areaOf(b.pts) > 350 && !/Access$/.test(b.name) && !world.lifts.some((l) => b.name.startsWith(l.name)) && zoneOf(b) : !tall || (!b.name.startsWith('#') && (areaOf(b.pts) > 1100 || b.pts.some((p) => set.stations.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 160)))));
  let resetSearch = () => {};
  function buildPlaces() {
    const first = add('div', $('places')); first.className = 'group'; first.style.paddingTop = '8px';
    if (tall) return buildBigPlaces(first);
    const trails = (lv) => world.trails.filter((t, i, a) => t.name && t.level === lv && a.findIndex((o) => o.name === t.name) === i), box = $('places');
    wholeRow = placeRow(add('ul', first), 'Whole hill', overview, () => undefined);
    for (const [title, level] of [...LEVELS, ['Tubing', 'sled']]) placeGroup(box, title, level, trails(level), viewOf);
    placeGroup(box, 'Chairlifts', '', chairs(), viewOf);
    placeGroup(box, 'Carpets and rope tows', '', world.lifts.filter((l) => l.type !== 'chair_lift'), viewOf);
    placeGroup(box, 'Buildings', '', world.buildings.filter(notable), viewOfBuilding);
  }
  // zones: trails may say which part of the mountain they belong to; lifts, bowls and buildings without one go with the trails they stand among
  const zones = () => { const seen = new Set(world.trails.map((t) => t.zone).filter(Boolean)); return seen.size ? [...new Set([...(site.zones || ['Gad Valley', 'Peruvian Gulch', 'Mineral Basin', 'Village']).filter((z) => seen.has(z)), ...seen])].map((name) => ({ name })) : null; };
  const zoneCache = new Map();
  function zoneOf(o) {
    if (o.zone) return o.zone; if (zoneCache.has(o)) return zoneCache.get(o);
    const votes = {}, P = o.pts, at = P.length > 12 ? P.filter((_, i) => i % Math.ceil(P.length / 12) === 0) : P;
    for (const p of at) { let best = '', near = Infinity; for (const t of world.trails) if (t.zone) for (const q of t.pts) { const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (d < near) { near = d; best = t.zone; } } votes[best] = (votes[best] || 0) + 1; }
    const z = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0] || ''; zoneCache.set(o, z); return z;
  }
  function buildBigPlaces(first) { // two peaks and many names: a search field, then one folding section per peak
    const box = $('places'), search = document.createElement('div'), field = document.createElement('input'), none = document.createElement('p');
    search.id = 'search'; field.type = 'search'; field.placeholder = 'Find a trail or lift'; field.setAttribute('aria-label', 'Find a trail or lift'); field.autocomplete = 'off'; field.spellcheck = false; search.append(field); first.before(search);
    none.textContent = 'Nothing by that name'; none.id = 'none'; none.hidden = true; search.after(none);
    const top = add('ul', first); wholeRow = placeRow(top, 'Whole mountain', overview, () => undefined);
    for (const b of site.bases) placeRow(top, b.name, () => viewOfBase(b), () => baseSpot(b));
    const west = (o) => middleX(o.pts) < set.split, byName = (a, b) => a.name.localeCompare(b.name, 'en'), folds = [];
    const merge = (list) => { // one row per name; the longest piece speaks for the rest
      const m = new Map(); for (const t of list) if (t.name) { const l = lengthOf(t.pts), o = m.get(t.name); if (!o || l > o.l) m.set(t.name, { t, l }); }
      return [...m.values()].map((o) => o.t).sort(byName);
    };
    const trails = merge(world.trails), glades = merge(world.glades || []).map((g) => ({ ...g, glade: true })), bowls = merge(world.bowls || []).filter((g) => !trails.some((t) => t.name === g.name)).map((g) => ({ ...g, glade: true })), houses = world.buildings.filter(notable), lifts = rides().concat(world.lifts.filter((l) => l.type !== 'chair_lift' && l.type !== 'tram')), parts = zones();
    (parts || set.peaks).forEach((peak) => {
      const mine = (list) => list.filter((o) => (parts ? zoneOf(o) === peak.name : west(o) === !!peak.west)), sec = add('section', box), h = add('h2', sec), b = add('button', h, peak.name), body = add('div', sec);
      sec.className = 'peak'; body.id = 'peak-' + folds.length; b.setAttribute('aria-controls', body.id);
      const fold = (open) => { body.hidden = !open; b.setAttribute('aria-expanded', open); }; folds.push({ sec, body, fold, open: !parts || peak === parts[0] }); fold(!parts || peak === parts[0]); // with many zones only the first starts unfolded
      const me = folds[folds.length - 1]; b.onclick = () => { me.open = body.hidden; fold(me.open); };
      placeGroup(body, 'Lifts', '', mine(lifts), viewOf);
      for (const [title, level] of LEVELS) placeGroup(body, title, level, mine(trails).filter((t) => t.level === level), viewOf);
      placeGroup(body, 'Glades', 'advanced', mine(glades), viewOfGlade); for (const [title, level] of LEVELS) placeGroup(body, bowls.every((o) => o.level === bowls[0].level) ? 'Bowls' : `Bowls, ${title.toLowerCase()}`, level, mine(bowls).filter((t) => t.level === level), viewOfGlade); placeGroup(body, 'Buildings', '', mine(houses), viewOfBuilding);
    });
    const plain = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, ''), rows = [...box.querySelectorAll('.group li')].map((li) => ({ li, text: plain(li.textContent), group: li.closest('.group') }));
    const filter = () => {
      const words = plain(field.value).split(' ').filter(Boolean), hit = new Set(); let n = 0;
      for (const o of rows) { const on = words.every((w) => o.text.includes(w)); o.li.classList.toggle('off', !on); if (on) { hit.add(o.group); n++; } }
      for (const g of new Set(rows.map((o) => o.group))) g.classList.toggle('off', !hit.has(g));
      for (const f of folds) { f.sec.classList.toggle('off', ![...hit].some((g) => f.sec.contains(g))); f.fold(words.length > 0 || f.open); }
      none.hidden = n > 0;
    };
    field.addEventListener('input', filter); resetSearch = () => { field.value = ''; filter(); };
    const seen = () => [...box.querySelectorAll('button')].filter((b) => b.offsetParent);
    box.addEventListener('keydown', (e) => {
      const list = seen(), i = list.indexOf(document.activeElement), typing = document.activeElement === field;
      if (typing && e.key === 'Enter') { const b = list.find((o) => o.closest('.group')); if (b && field.value.trim()) b.click(); e.preventDefault(); } else if (typing && e.key === 'Escape' && field.value) { resetSearch(); e.preventDefault(); e.stopPropagation(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const j = i + (e.key === 'ArrowDown' ? 1 : -1); e.preventDefault(); if (j < 0) field.focus(); else if (list[j]) list[j].focus();
      }
    });
  }
  function viewOfBase(b) { // from the valley side, looking over the base at the slopes
    const y = engine.heightAt(b.x, b.z), o = site.overview, x = clamp(b.x + o.dirX * 95, 10, W - 10), z = clamp(b.z + o.dirZ * 95, 10, D - 10);
    return lookAt(x, Math.max(y, engine.heightAt(x, z)) + 46, z, b.x - o.dirX * 60, y + 14, b.z - o.dirZ * 60);
  }
  const baseSpot = (b) => (b && b.x !== undefined && tall ? { x: b.x, z: b.z, yaw: b.yaw, skis: false } : undefined); // undefined: the skier's own default spot by the lodge
  const baseText = (b) => (/^(the )?lodge$/i.test(b.name) ? 'the lodge' : /^the /i.test(b.name) ? b.name : b.proper || /\b(peak|basin|valley|gulch|village|creekside|entry \d+)$/i.test(b.name) ? b.name : 'the ' + b.name); // proper: a name that takes no article
  function hiDPI(c, w, h) {
    const r = Math.min(3, devicePixelRatio || 1), W = Math.round(w * r), H = Math.round(h * r);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); return g;
  }
  function buildSkyline() { // the hill's real outline as seen from the lots
    const c = $('skyline'), w = c.clientWidth || 230, h = c.clientHeight || 30, g = hiDPI(c, w, h), o = set.skyline;
    g.beginPath(); g.moveTo(0, h);
    for (let i = 0; i <= w; i++) {
      const across = 1 - i / w * 2; let top = 0;
      for (let d = o.from; d < o.to; d += 14) top = Math.max(top, engine.heightAt(o.x - d * o.dx - across * o.dz * o.half, o.z - d * o.dz + across * o.dx * o.half));
      g.lineTo(i, h - 2 - clamp((top - o.lo) / o.span, 0, 1) * (h - 5));
    }
    g.lineTo(w, h); g.closePath(); g.fillStyle = '#f5f9fa'; g.fill();
  }

  // ---------------------------------------------------------------- map
  let mapBase, dirty = true;
  let SPAN = SMALL.span[0]; // metres across
  function buildMap() {
    const w = W >> 1, h = D >> 1, H = engine.heights, C = engine.cls, c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), im = g.createImageData(w, h), px = im.data, shade = tall ? 0.45 : 0.8; // steep ground needs a softer shade
    const col = [[232, 240, 241], [126, 163, 146], [139, 148, 152], [170, 178, 182], [164, 203, 222], [255, 255, 255], [104, 154, 184], [158, 154, 150]];
    const alpine = set.hi > 1500, DARK = [112, 146, 176], DARK5 = [158, 184, 204];
    for (let j = 0, p = 0; j < h; j++) for (let i = 0; i < w; i++, p += 4) {
      const x = clamp(i * 2, 2, W - 3), z = clamp(j * 2, 2, D - 3), k = z * W + x;
      const sx = (H[k + 2] - H[k - 2]) / 4, sz = (H[k + 2 * W] - H[k - 2 * W]) / 4;
      if (alpine) { // high open country: real hill shading in cool snow tones, so that bowls and ridges read without any trees
        const s = clamp((0.72 + (sx * 0.62 + sz * 0.62)) / Math.sqrt(1 + sx * sx + sz * sz) / 1.05, 0, 1), c = C[k], h5 = Math.floor(H[k] / 50) !== Math.floor(H[k + 2] / 50) || Math.floor(H[k] / 50) !== Math.floor(H[k + 2 * W] / 50) ? 0.93 : 1;
        const a = c === 5 ? DARK5 : DARK, m = (c === 0 || c === 5 ? h5 : 1); let r = a[0] + (252 - a[0]) * s, g2 = a[1] + (254 - a[1]) * s, b = a[2] + (255 - a[2]) * s;
        if (c !== 0 && c !== 5) { const f = 0.68 + 0.5 * s, o = col[c]; r = o[0] * f; g2 = o[1] * f; b = o[2] * f; }
        px[p] = r * m; px[p + 1] = g2 * m; px[p + 2] = b * m; px[p + 3] = 255; continue;
      }
      const l = clamp(1 + (sx + sz) * shade, 0.62, 1.1), q = col[C[k]] || col[0];
      px[p] = q[0] * l; px[p + 1] = q[1] * l; px[p + 2] = q[2] * l; px[p + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    const r = set.mapScale, u = set.line;
    mapBase = document.createElement('canvas'); mapBase.width = Math.round(W * r); mapBase.height = Math.round(D * r);
    const m = mapBase.getContext('2d'); m.imageSmoothingQuality = 'high'; m.scale(r, r); m.drawImage(c, 0, 0, W, D);
    m.lineJoin = m.lineCap = 'round';
    const path = (pts, close) => { m.beginPath(); pts.forEach((q, i) => (i ? m.lineTo(q[0], q[1]) : m.moveTo(q[0], q[1]))); if (close) m.closePath(); };
    for (const t of world.trails) { path(t.pts); m.lineWidth = 11 * u; m.strokeStyle = '#fff'; m.stroke(); m.lineWidth = 6.5 * u; m.strokeStyle = LEVEL[t.level] || '#333'; m.stroke(); if (t.level === 'expert') { m.lineWidth = 1.9 * u; m.strokeStyle = '#fff'; m.stroke(); } } // double black: a double line
    for (const l of world.lifts) {
      m.strokeStyle = m.fillStyle = '#a83226'; m.lineWidth = 4 * u; path(l.pts); if (l.type === 'tunnel') m.setLineDash([9 * u, 8 * u]); m.stroke(); m.setLineDash([]);
      if (/^(chair_lift|tram|tunnel)$/.test(l.type)) for (const q of [l.pts[0], l.pts[l.pts.length - 1]]) { m.beginPath(); m.arc(q[0], q[1], 9 * u, 0, TAU); m.fill(); }
    }
    m.fillStyle = '#15262c'; for (const b of world.buildings) { path(b.pts, true); m.fill(); }
  }
  const mapView = { x: 0, z: 0 };
  function mapOrigin(v, axis) {
    const size = axis ? D : W;
    if (mode !== 'fly') return clamp(v - SPAN / 2, 0, size - SPAN);
    if (!set.mapHome) { const [a, b] = set.area[axis]; return clamp(clamp(v - SPAN / 2, a, Math.max(a, b - SPAN)), 0, size - SPAN); } // stays over the ski area
    const [lo, hi] = set.mapHome, h = SPAN / 2; let c = clamp(v, lo, hi); if (v - c > h - 40) c = v - h + 40; // holds still over the hill
    return clamp(c, h, size - h) - h;
  }
  let lastDraw = '';
  function drawMap() {
    if ($('map').hidden) return;
    const heading = mode === 'ski' && skier.pose ? skier.pose.heading : cam.yaw;
    const dots = SPAN <= 700 ? people() : null; // from high up they would only be clutter
    const key = [cam.x.toFixed(1), cam.y.toFixed(1), cam.z.toFixed(1), cam.yaw.toFixed(2), heading.toFixed(2), dots ? Math.floor(clock * 4) : ''].join();
    if (key === lastDraw && !dirty) return;
    lastDraw = key;
    const c = $('map'), w = c.clientWidth, g = hiDPI(c, w, w), k = w / SPAN, night = opts.time === 'night';
    mapView.x = mapOrigin(cam.x, 0); mapView.z = mapOrigin(cam.z, 1);
    g.imageSmoothingQuality = 'high';
    const r = set.mapScale; g.drawImage(mapBase, mapView.x * r, mapView.z * r, SPAN * r, SPAN * r, 0, 0, w, w);
    if (night) { g.globalCompositeOperation = 'multiply'; g.fillStyle = '#b4c3cf'; g.fillRect(0, 0, w, w); g.globalCompositeOperation = 'source-over'; }
    if (dots) { // everybody else, as small as poppy seeds
      g.beginPath(); for (const n of dots.list) { const x = (n.x - mapView.x) * k, y = (n.z - mapView.z) * k; if (x > 0 && y > 0 && x < w && y < w) { g.moveTo(x + 1.3, y); g.arc(x, y, 1.3, 0, TAU); } }
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.4; g.stroke(); g.fillStyle = 'rgba(21,38,44,.85)'; g.fill();
    }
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
  function drawProfile() { // ground along the heading, one tenth of the strip behind you and the rest ahead, you as the marker
    const c = $('profile'), w = c.clientWidth, h = c.clientHeight; if (!w) return;
    const g = hiDPI(c, w, h), sx = Math.sin(cam.yaw), sz = -Math.cos(cam.yaw), css = getComputedStyle(root);
    g.clearRect(0, 0, w, h);
    const reach = tall ? 1200 : 600, land = []; for (let i = 0; i <= w; i += 2) { const d = (i / w - 0.1) * reach; land.push(engine.heightAt(cam.x + sx * d, cam.z + sz * d)); }
    const lo = tall ? Math.min(...land) - 12 : 50, hi = tall ? Math.max(lo + 170, cam.y + 12, Math.max(...land) + 8) : Math.max(150, cam.y + 12), Y = (e) => h - 1 - ((e - lo) / (hi - lo)) * (h - 4);
    g.beginPath(); g.moveTo(0, h);
    land.forEach((e, i) => g.lineTo(i * 2, Y(e)));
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
  const REACH_SKI = { head: 130, base: 230, building: 110, lodge: 160, place: 400, far: 6e4 }; // on the snow, only what you could walk or ski to
  let signs = [], uiRects = [], tick = 0;
  function buildSigns(list) {
    const seen = new Set(), heads = []; // a sign where each trail begins, shown while skiing
    for (const t of world.trails) if (t.name && t.level !== 'sled' && !seen.has(t.name)) {
      seen.add(t.name); const q = trailSpot(t.pts, 20); heads.push({ name: t.name, level: t.level, kind: 'head', x: q.x, y: engine.heightAt(q.x, q.z) + 3.2, z: q.z });
    }
    for (const l of world.lifts) if (l.type === 'chair_lift') { // and one over each loading station, not halfway up the line
      const a = l.pts[0], b = l.pts[l.pts.length - 1], q = engine.heightAt(...a) <= engine.heightAt(...b) ? a : b; heads.push({ name: l.name, kind: 'base', x: q[0], y: engine.heightAt(...q) + 8.5, z: q[1] });
    }
    for (const l of world.lifts) if (l.type === 'tram' || l.type === 'tunnel') for (const q of l.type === 'tram' ? ends(l.pts) : [l.pts[0], l.pts[l.pts.length - 1]]) heads.push({ name: l.name, kind: 'base', x: q[0], y: engine.heightAt(...q) + (l.type === 'tram' ? 15 : 7), z: q[1] }); // these are boarded at both ends
    if (tall) {
      const good = new Map(world.buildings.filter((b) => b.name).map((b) => [b.name, notable(b)])), bases = world.buildings.filter((b) => notable(b) && (b.kind === 'hotel' || /lodge/i.test(b.name))).map((b) => b.name);
      list = list.filter((l) => l.kind !== 'building' || good.get(l.name) !== false).map((l) => (l.kind === 'building' && bases.includes(l.name) ? { ...l, kind: 'lodge' } : l));
      for (const p of set.peaks) heads.push({ name: p.name, kind: 'summit', x: p.x, y: engine.heightAt(p.x, p.z) + 24, z: p.z });
      for (const p of world.places || []) heads.push({ name: p.name, kind: 'place', x: p.x, y: engine.heightAt(p.x, p.z) + 14, z: p.z });
      for (const [name, ft, x, z] of engine.horizon && set.far || []) heads.push({ name: `${name} ${ft.toLocaleString('en-US')} ft`, kind: 'far', x, y: landAt(x, z) + 15, z });
    }
    for (const l of list.concat(heads)) {
      if (!l.name) continue;
      const el = document.createElement('div'), b = document.createElement('b');
      el.className = 'sign ' + (l.kind === 'base' ? 'lift' : l.kind === 'lodge' ? 'building' : l.kind);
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
  function seesFar(l, d) { // the same over many kilometres, with strides that grow, up to the foot of the summit
    for (let s = 20; s < d - 400; s *= 1.035) { const k = s / d; if (landAt(cam.x + (l.x - cam.x) * k, cam.z + (l.z - cam.z) * k) > cam.y + (l.y - cam.y) * k) return false; }
    return true;
  }
  function placeSigns(all) {
    const m = renderer.viewProj, wide = innerWidth, high = innerHeight, live = [], fly = mode === 'fly', reach = fly ? set.reach : REACH_SKI, weight = set.weight, far = fly && wide < high ? 1.3 : 1;
    const lofty = tall && cam.y > set.lo + (set.hi - set.lo) * 0.55; // the distant summits only matter from high up
    let budget = all ? 1e9 : 26; tick++; // sight lines checked per frame
    if (labelsOn) for (let j = 0; j < signs.length; j++) {
      const i = (j + tick) % signs.length, s = signs[i], { x, y, z, kind } = s.l; // start elsewhere each frame so that the budget goes round
      s.d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      if (s.d > (reach[kind] || 0) * far || s.d < 6 || (kind === 'far' && !lofty)) { s.near = false; continue; }
      const w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w < 1) continue;
      s.sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * wide;
      s.sy = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * high;
      if (s.sx < s.w || s.sx > wide - s.w || s.sy < 40 || s.sy > high - 4) continue;
      const age = tick - (s.checked || -1e9), due = !s.near || age >= (kind === 'far' ? 30 : 5);
      if (all || (due && budget > 0)) { budget--; s.checked = tick; s.clear = kind === 'far' ? seesFar(s.l, s.d) : sees(s.l, s.d); s.near = true; }
      if (s.near && s.clear) { s.rank = (kind === 'far' ? 1e6 : 0) + s.d * (weight[kind] || 1) * (s.shown ? 0.75 : 1); live.push(s); }
    }
    live.sort((a, b) => a.rank - b.rank);
    const taken = uiRects.map((r) => [r.left, r.top, r.right, r.bottom]), keep = new Set();
    const small = wide < 620, cap = fly ? (small ? 9 : 22) : (small ? 3 : 6), farCap = small ? 2 : 6; let near = 0, distant = 0;
    for (const s of live) {
      const away = s.l.kind === 'far'; if (away ? distant >= farCap : near >= cap) continue;
      const r = [s.sx - s.w, s.sy - 12 - s.h - 3, s.sx + s.w, s.sy + 2];
      if (taken.some((t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1])) continue;
      taken.push(r); keep.add(s); if (away) distant++; else near++;
    }
    for (const s of signs) {
      const on = keep.has(s);
      if (on) { s.el.style.transform = `translate(${s.sx.toFixed(1)}px,${s.sy.toFixed(1)}px)`; s.el.style.zIndex = Math.max(0, 5000 - Math.round(s.d)); }
      if (on !== s.shown) { s.shown = on; s.el.classList.toggle('show', on); }
    }
  }

  // ---------------------------------------------------------------- where to put a skier down
  let mode = 'fly'; // 'fly', 'in' (gliding into the skier's eyes) or 'ski'
  const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  function free(x, z, woods) { // open snow with elbow room: no wall, trunk, road or pond
    const c = engine.cls[Math.round(z) * W + Math.round(x)]; if (c !== 0 && c !== 5 && !(c === 1 && woods)) return false;
    for (const [dx, dz] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) for (const b of world.buildings) if (inside(b.pts, x + dx, z + dz)) return false;
    return !trunkNear(x, z);
  }
  let trunks = null; // trees by 8 m square, so that looking for a free spot stays quick in a big forest
  function trunkNear(x, z) {
    const T = engine.trees, n = (W >> 3) + 1, m = (D >> 3) + 1;
    if (!trunks) {
      const start = new Uint32Array(n * m + 1), list = new Uint32Array(T.length / 5), sq = (i) => (T[i + 2] >> 3) * n + (T[i] >> 3);
      for (let i = 0; i < T.length; i += 5) start[sq(i) + 1]++; for (let k = 0; k < n * m; k++) start[k + 1] += start[k];
      const at = start.slice(); for (let i = 0; i < T.length; i += 5) list[at[sq(i)]++] = i; trunks = { start, list };
    }
    for (let j = Math.max(0, (z - 2) >> 3); j <= Math.min(m - 1, (z + 2) >> 3); j++) for (let i = Math.max(0, (x - 2) >> 3); i <= Math.min(n - 1, (x + 2) >> 3); i++) {
      for (let k = trunks.start[j * n + i], e = trunks.start[j * n + i + 1]; k < e; k++) { const o = trunks.list[k]; if (Math.abs(T[o] - x) < 2 && Math.abs(T[o + 2] - z) < 2) return true; }
    }
    return false;
  }
  function clearSpot(x, z, woods) { // nearest free spot, searching outward
    for (let r = 0; r <= 90; r += r < 12 ? 2 : 5) for (let i = 0, n = r ? Math.max(8, Math.round(r * 1.5)) : 1; i < n; i++) {
      const a = (i / n) * TAU, px = clamp(x + Math.cos(a) * r, 8, W - 9), pz = clamp(z + Math.sin(a) * r, 8, D - 9);
      if (free(px, pz, woods)) return [px, pz];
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
  function liftSpot(pts, type) { // on foot behind the loading end, facing up the line
    const up = type === 'tunnel' || engine.heightAt(...pts[0]) <= engine.heightAt(...pts[pts.length - 1]) ? pts : pts.slice().reverse(), a = up[0], b = up[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [x, z] = clearSpot(a[0] - ((b[0] - a[0]) / l) * 7, a[1] - ((b[1] - a[1]) / l) * 7);
    return { x, z, yaw: facing(x, z, a[0], a[1]), skis: false };
  }
  function gladeSpot(pts) { // just inside the top of a patch of thinned trees, facing down through it
    const h = (p) => engine.heightAt(...p), c = [0, 1].map((i) => pts.reduce((s, p) => s + p[i], 0) / pts.length), top = pts.reduce((a, b) => (h(b) > h(a) ? b : a));
    let at = c; for (let k = 0.12; k < 0.9; k += 0.06) { const q = [top[0] + (c[0] - top[0]) * k, top[1] + (c[1] - top[1]) * k]; if (inside(pts, q[0], q[1])) { at = q; break; } }
    const [x, z] = clearSpot(at[0], at[1], true); return { x, z, yaw: facing(x, z, c[0], c[1]), skis: true };
  }
  function viewOfGlade(pts) { const h = (p) => engine.heightAt(...p); return viewOf([pts.reduce((a, b) => (h(b) > h(a) ? b : a)), pts.reduce((a, b) => (h(b) < h(a) ? b : a))]); }
  function buildingSpot(pts) {
    let x = 0, z = 0; for (const p of pts) { x += p[0] / pts.length; z += p[1] / pts.length; }
    const r = Math.max(...pts.map((p) => Math.hypot(p[0] - x, p[1] - z))) + 9; // on the side toward the hill, or toward the nearest chairlift
    const far = (p) => Math.hypot(p[0] - x, p[1] - z), [hx, hz] = set.hill || set.stations.reduce((a, b) => (far(b) < far(a) ? b : a)), l = Math.hypot(hx - x, hz - z) || 1;
    const [px, pz] = clearSpot(x + ((hx - x) / l) * r, z + ((hz - z) / l) * r);
    return { x: px, z: pz, yaw: facing(px, pz, x, z), skis: false };
  }
  function groundSpot(x, z, woods) { // anywhere on the map, facing downhill where there is a hill
    const [px, pz] = clearSpot(x, z, woods), h = engine.heightAt, dx = h(px + 6, pz) - h(px - 6, pz), dz = h(px, pz + 6) - h(px, pz - 6);
    return { x: px, z: pz, yaw: Math.hypot(dx, dz) > 0.4 ? Math.atan2(-dx, dz) : cam.yaw, skis: true };
  }
  function spotBelow() { // the snow under a low-flying camera, if there is any
    if (cam.y - engine.heightAt(cam.x, cam.z) >= 60) return null;
    const near = world.trails.concat(world.lifts).some((t) => t.pts.some((p, i) => { // distance to each segment
      if (!i) return false; const a = t.pts[i - 1], dx = p[0] - a[0], dz = p[1] - a[1], k = clamp(((cam.x - a[0]) * dx + (cam.z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      return Math.hypot(a[0] + dx * k - cam.x, a[1] + dz * k - cam.z) < 60;
    }));
    const wood = (world.glades || []).concat(world.bowls || []).some((g) => inside(g.pts, cam.x, cam.z)); if (wood) return groundSpot(cam.x, cam.z, true);
    if (world.bowls && engine.cls[Math.round(cam.z) * W + Math.round(cam.x)] === 0) return groundSpot(cam.x, cam.z); // open snow above the trees: ski it anywhere
    return near && (tall || free(clamp(cam.x, 8, W - 9), clamp(cam.z, 8, D - 9))) ? groundSpot(cam.x, cam.z) : null;
  }

  // ---------------------------------------------------------------- ski mode
  const IDLE = { fwd: 0, right: 0, dyaw: 0, dpitch: 0, jump: false, sprint: false, use: false, skis: false, reset: false, hurry: false };
  const press = { use: false, skis: false, reset: false }, holdBtn = { jump: false, hurry: false };
  let paused = false, pausedAt = 0, draws = [], terminals = [], wantSkis = false, run = null, down = 0, runs = 0, base = { vertical: 0, runs: 0 }, simTime = 0, still4 = 0;
  const frozen = () => paused || $('helpBox').open;
  const levelOf = (name) => { const t = world.trails.find((o) => o.name === name); return t ? t.level : ''; };
  const say = (text) => { $('say').textContent = text; };
  let homeBase; // where Restart puts you
  function setBase(b) { homeBase = b; $('restart').textContent = 'Restart at ' + baseText(b); }
  const usesTouch = () => document.body.classList.contains('touch');

  function openSkiMenu(open) {
    const m = $('skiMenu'); m.hidden = !open; $('ski').setAttribute('aria-expanded', open); if (!open) return;
    if (locked()) document.exitPointerLock(); // the menu needs the mouse
    const r = $('ski').getBoundingClientRect(); m.style.top = r.bottom + 6 + 'px'; m.style.left = clamp(r.left, 8, innerWidth - m.offsetWidth - 8) + 'px';
    const here = m.querySelector('[data-from=here]'); here.hidden = !spotBelow(); (here.hidden ? m.firstElementChild : here).focus();
  }
  function toggleSki(lock) { // the Ski / Fly button and G
    if (!skier) return;
    if (mode !== 'fly') return stopSki();
    startSound();
    if (!$('skiMenu').hidden) return openSkiMenu(false);
    stopAuto(true); setTools(false);
    if (site.bases.length > 1 || spotBelow()) return openSkiMenu(true);
    startSki({ lock });
  }
  function setMode(m) {
    mode = m; const on = m !== 'fly';
    document.body.classList.toggle('skiing', on); peek(false); setTools(false);
    $('ski').textContent = on ? 'Fly' : 'Ski'; $('ski').title = on ? 'Back to flying (G)' : 'Ski the mountain (G)';
    $('hud').hidden = m !== 'ski'; if (tall) wholeRow.parentNode.hidden = on; else wholeRow.textContent = on ? 'Lodge start' : 'Whole hill';
    $('places').setAttribute('aria-label', on ? 'Ski from a place' : 'Fly to a place');
    $('map').setAttribute('aria-label', 'Map of the ski area, north up, showing where you are. Click to ' + (on ? 'ski from' : 'fly to') + ' a spot.');
    if (!on) { $('prompt').hidden = $('ride').hidden = true; $('summary').classList.remove('show'); markPlace(null); }
    SPAN = set.span[on ? 1 : 0]; signs.forEach((s) => { s.near = false; }); shown = {}; dirty = true; measureUI(); buildSkyline(); fpsReset();
  }
  function peek(open) { // the trail board, tucked away while skiing
    $('board').classList.toggle('peek', open); document.body.classList.toggle('peek', open); $('trailsBtn').setAttribute('aria-expanded', open);
    if (mode !== 'fly') { if (open) setTools(false); setPlaces(open); } else { setPlaces(!!wasWide); }
  }
  function place(at) {
    skier.begin(at ? { x: at.x, z: at.z, yaw: at.yaw === undefined ? cam.yaw : at.yaw, skis: !!at.skis } : undefined);
    wantSkis = !!(at && at.skis); run = null; still4 = 0; base = { vertical: skier.stats.vertical || 0, runs: skier.stats.runs || 0 }; skier.events.length = 0; Object.assign(press, { use: false, skis: false, reset: false });
  }
  function startSki(o = {}) { // o: { x, z, yaw, skis } or nothing for the first base; lock grabs the mouse; instant skips the glide
    if (!skier) return null;
    if (o.x === undefined) o = { ...o, ...baseSpot(site.bases[0]) };
    openSkiMenu(false); release(); stopAuto(true); paused = false; $('pause').hidden = true;
    const at = o.x === undefined ? undefined : { x: o.x, z: o.z, yaw: o.yaw, skis: o.skis !== false };
    place(at); if (mode === 'fly') { down = runs = 0; }
    setMode('in'); note('');
    startSound();
    if (o.lock) grabMouse();
    const arrive = () => { setMode('ski'); advance(1 / 120, { ...IDLE }); if (still) draw(true); say(at && at.skis ? 'Skiing. ' : 'Standing at the lodge. '); };
    if (o.instant) arrive(); else flyTo(skier.eye, arrive, 'ski');
    return skier;
  }
  function endSki() { skier.end(); if (audio) audio.update(null, 0, {}); paused = false; $('pause').hidden = true; note(''); setMode('fly'); release(); }
  function stopSki() { // pull out of the skier's eyes, up and back
    if (mode === 'fly') return;
    const e = { ...skier.eye }, was = mode, hx = Math.sin(e.yaw), hz = -Math.cos(e.yaw);
    if (was === 'in') stopAuto(true);
    endSki(); if (was === 'in') return;
    const x = clamp(e.x - hx * 34, 10, W - 10), z = clamp(e.z - hz * 34, 10, D - 10); let y = Math.max(e.y + 17, engine.heightAt(x, z) + 14);
    const T = engine.trees; for (let i = 0; i < T.length; i += 5) if (Math.hypot(T[i] - x, T[i + 2] - z) < 7) y = Math.max(y, T[i + 1] + T[i + 3] + 3);
    setCam(e); flyTo(lookAt(x, y, z, e.x + hx * 12, e.y, e.z + hz * 12), null, 'ski'); say('Flying'); if (locked()) note('Press Esc to get the mouse back');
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
    paused = false; $('pause').hidden = true; peek(false); release(); canvas.focus({ preventScroll: true }); startSound();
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
    skier.step(input, dt, clock); stepCrowd(c);
    if (calm.matches) { skier.eye.roll *= 0.15; skier.eye.fov = 1.13 + (skier.eye.fov - 1.13) * 0.15; }
    draws = body.update(skier, dt) || draws;
    for (const e of skier.events.splice(0)) { if (audio) audio.event(e); track(e); }
    if (audio) audio.update(skier, dt, { time: opts.time, terminals, t: clock });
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
  function track(e) { if (e.type === 'load' || e.type === 'skisOff' || e.type === 'tunnelIn') endRun(); }
  function follow(dt, finished) {
    const st = skier.stats, v = Math.abs(st.speed || 0);
    if (skier.mode === 'ski' && v > 1.5 && !run) run = { time: 0, top: 0, down, trails: {} };
    if (run) {
      run.time += dt; run.top = Math.max(run.top, v); still4 = v < 0.4 ? still4 + dt : 0;
      if (st.trail) run.trails[st.trail] = (run.trails[st.trail] || 0) + v * dt;
      if (finished || (v < 3 && down - run.down > 30 && atBottom())) endRun(); // counted here so that a fall on the way down does not lose the run
    }
  }
  const atBottom = () => (set.valley ? skier.eye.y < set.valley : set.stations.some((p) => Math.hypot(p[0] - skier.eye.x, p[1] - skier.eye.z) < 60));
  const clockText = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  let summaryTimer = 0;
  function mark(el, level) { el.className = 'mark ' + level; el.hidden = !level; }
  function endRun() {
    const r = run; run = null; if (!r || down - r.down < 12) return;
    if (down - r.down > 30) runs++;
    const main = Object.keys(r.trails).sort((a, b) => r.trails[b] - r.trails[a])[0] || 'Open slope', all = Object.values(r.trails).reduce((a, b) => a + b, 0);
    const path = Object.keys(r.trails).filter((n) => r.trails[n] > Math.max(60, all * 0.08)), long = down - r.down > 150 && path.length > 1; // a top-to-bottom run crosses several trails, listed in the order skied
    const name = long ? `${path[0]} to ${path[path.length - 1]}` : main, box = $('summary'), b = document.createElement('b'), m = document.createElement('span');
    mark(m, long ? '' : levelOf(name)); b.append(m, name);
    box.replaceChildren(b, `${clockText(Math.max(0, r.time - still4))}, top speed ${Math.round(r.top * MPH)} mph, ${Math.round((down - r.down) * FT).toLocaleString('en-US')} ft vertical${r.bumps ? `, ${r.bumps} wipeout${r.bumps > 1 ? 's' : ''}` : ''}`);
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
    if (st.trail && p.skisOn) { trailHeld = st.trail; trailAge = 0; } else if ((trailAge += dt) > 1.2 || !p.skisOn) trailHeld = '';
    const indoors = m === 'tram' || m === 'tunnel', told2 = indoors && skier.prompt ? skier.prompt.text : '', queue = /^Next tram/.test(told2), docked = m === 'tram' && info && tram && !skier.prompt && info.progress <= 0 && [0, 1].some((c) => { const o = tram.pose(c, clock, {}); return o.state === 'docked' && Math.abs(o.left - info.seconds) < 0.3; }); // indoors: the tram with its halls, and the tunnel
    const name = m === 'lift' ? 'On the lift' : m === 'tunnel' ? 'In the tunnel' : m === 'tram' ? (info && (info.progress > 0 || docked) ? 'On the tram' : 'At the tram') : trailHeld || (p.skisOn ? 'Open slope' : 'On foot');
    if (shown.name !== name) { shown.name = name; $('hName').textContent = name; mark($('hTrail').firstElementChild, m === 'lift' || indoors ? '' : levelOf(name)); }
    setText('hMph', String(Math.round(Math.abs(st.speed || 0) * MPH))); setText('hDown', Math.round(down * FT).toLocaleString('en-US') + ' ft'); setText('hRuns', String(runs));
    let moved = show('prompt', !!q);
    if (q) { setText('pKey', q.key); setText('pText', q.text); promptAge += dt; if (promptAge > 0.8 && spoken !== q.text) { spoken = q.text; say(q.text + (usesTouch() ? '' : ', ' + q.key)); } } else promptAge = 0;
    moved = show('ride', !!info) || moved;
    if (info) {
      const time = clockText(Math.ceil(Math.max(0, info.seconds || 0))), dock = m === 'tram' && (info.progress <= 0 || info.progress >= 1), faster = usesTouch() ? 'Hold Faster to ' : 'Hold Shift to ';
      setText('rName', info.name); setText('rLeft', !dock ? time + ' left' : queue ? told2 : q && q.key === 'E' ? 'Doors open' : info.progress >= 1 ? 'You have arrived' : docked ? 'Leaves in ' + time : info.seconds > 0 ? 'Next tram in ' + time : 'Boarding'); $('rBar').style.transform = `scaleX(${clamp(info.progress, 0, 1).toFixed(3)})`;
      const hurry = indoors && skier.prompt && skier.prompt.key === 'Shift'; // the tram and the tunnel cannot always go faster
      setText('rHint', !indoors ? faster + 'speed up' : hurry ? faster + (queue ? 'shorten the wait' : 'speed up') : !dock ? 'Enjoy the view' : info.progress >= 1 ? 'Everybody off' : docked ? 'Stand where you like' : 'The red and blue cabins take turns');
    }
    if (usesTouch()) {
      const key = q && q.key;
      const acts = { use: key === 'E', skis: m === 'walk' || (m === 'tram' && !(info && info.progress > 0 && info.progress < 1)) || (m === 'ski' && Math.abs(st.speed || 0) < 1.5), jump: m === 'ski', hurry: m === 'lift' || (indoors && !!skier.prompt && skier.prompt.key === 'Shift'), reset: m === 'fall' || key === 'R' };
      for (const b of $('act').children) {
        const a = b.dataset.act; if (b.hidden === !acts[a]) continue;
        b.hidden = !acts[a]; moved = true; if (b.hidden && a in holdBtn) { holdBtn[a] = false; b.classList.remove('held'); }
      }
      const label = p.skisOn ? 'Skis off' : 'Skis on'; if (shown.skis !== label) { shown.skis = label; $('act').querySelector('[data-act=skis]').textContent = label; }
      const board = m === 'lift' ? 'Get off' : m === 'tram' ? 'Walk in' : q && /tram/i.test(q.text) ? 'Tram' : q && /tunnel/.test(q.text) ? 'Tunnel' : 'Lift'; if (shown.use !== board) { shown.use = board; $('act').querySelector('[data-act=use]').textContent = board; }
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
  function setSpeed(v) { speed = clamp(v, 2, set.fastest); }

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
      if (e.ctrlKey || e.altKey || $('helpBox').open || leaving) return;
      if (e.target.tagName === 'INPUT') { if (e.key !== 'Escape') return; if (mode === 'fly') { canvas.focus({ preventScroll: true }); return; } } // typing in the search field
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
    site.bases.forEach((s, i) => { const b = document.createElement('button'); b.dataset.from = i || 'lodge'; b.textContent = 'Start at ' + baseText(s); $('skiMenu').querySelector('[data-from=here]').before(b); });
    $('skiMenu').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return; const s = site.bases[+b.dataset.from || 0];
      if (b.dataset.from !== 'here') setBase(s);
      startSki({ ...((b.dataset.from === 'here' ? spotBelow() : baseSpot(s)) || {}), lock: e.detail > 0 });
    });
    setBase(site.bases[0]);
    document.querySelectorAll('.mountains').forEach((b) => { b.hidden = Object.keys(expected()).length < 2; b.onclick = toMountains; });
    document.addEventListener('pointerdown', (e) => { if (!$('skiMenu').hidden && !e.target.closest('#skiMenu, #ski')) openSkiMenu(false); });
    $('resume').onclick = (e) => resume(e.detail > 0);
    $('pickTrail').onclick = () => { peek(true); const b = (!usesTouch() && $('places').querySelector('input')) || $('places').querySelector('button'); if (b) b.focus(); };
    $('restart').onclick = () => putSkier(baseSpot(homeBase), homeBase.name);
    $('leave').onclick = stopSki;
    for (const l of world.lifts) if (l.type === 'chair_lift') terminals.push(l.pts[0], l.pts[l.pts.length - 1]);

    $('tools').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.time) setTime(d.time);
      else if (d.quality) { userQuality = true; setQuality(d.quality); }
      else if (d.crowd) { userCrowd = true; keep('skigame.skiers', d.crowd); setSkiers(d.crowd); }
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
      const r = $('map').getBoundingClientRect(), x = clamp(mapView.x + ((e.clientX - r.left) / r.width) * SPAN, 10, W - 10), z = clamp(mapView.z + ((e.clientY - r.top) / r.height) * SPAN, 10, D - 10);
      if (mode !== 'fly') { putSkier(groundSpot(x, z), 'New spot'); return; }
      const agl = clamp(cam.y - engine.heightAt(cam.x, cam.z), 35, tall ? 260 : 150);
      flyTo({ x, z, y: engine.heightAt(x, z) + agl, yaw: cam.yaw, pitch: cam.pitch });
    });
    if (tall) $('map').addEventListener('wheel', (e) => { // wheel over the map: see more or less of the mountain
      e.preventDefault(); SPAN = clamp(SPAN * Math.exp(clamp(e.deltaY, -200, 200) * 0.0016), 400, Math.min(W, D)); dirty = true; if (still) renderOnce();
    }, { passive: false });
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
    const wide = innerWidth > 1150 && innerHeight > 520;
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
    const slow = frames / span < 28, tell = (text) => { if (!auto || auto.kind !== 'tour') note(text); };
    if (slow && people() && crowdLevel === 'normal' && !userCrowd) { setSkiers('quiet'); tell('Fewer skiers for smoother motion'); } // first a smaller crowd, then a simpler picture
    else if (slow && opts.quality === 'high' && !userQuality) { setQuality('low'); tell('Switched to Low quality for smoother motion'); }
    frames = 0; span = slow ? -2 : 0; // give a change time to show
  }
  let frameDt = 1 / 60;
  function draw(all) {
    if (mode === 'ski') { renderer.render(skier.eye, clock, { ...opts, crowd: people(), fp: { skier, draws } }); hud(frameDt); } else renderer.render(cam, clock, { ...opts, crowd: people() });
    placeSigns(all); drawMap(); readout(); dirty = false;
  }
  function renderOnce() { draw(true); }
  const axis = (...a) => { let v = 0; for (let i = 0; i < a.length; i += 2) if (keys.has(a[i])) v += a[i + 1]; return clamp(v, -1, 1); };
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const real = Math.max(0, (now - last) / 1000), dt = Math.min(real, 0.1); last = now;
    if (real < 5) watchSpeed(real);
    if (mode !== 'ski' && (!calm.matches || opts.snow || mode === 'in')) { clock += dt; stepCrowd(dt); }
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
