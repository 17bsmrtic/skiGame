# Nashoba flyover: module contract
Classic scripts (NO ES modules, NO fetch, NO network, no libraries): the page must run by double-clicking one HTML file. WebGL2. All globals hang off `window.NV`.
Frame: x = metres east, z = metres south, y = elevation in metres (real, 55..131). World 2000 x 2000 m. Hill summit about (650,1160); lodge about (957,960); base lots NE of hill; tubing park around (150,1030). North is -z.
Load order: data.js, engine.js, models.js, renderer.js, app.js.

## NV.world (from data/world.json) 
lifts[{name,type:'chair_lift'|'magic_carpet'|'rope_tow',seats,pts}], trails[{name,level:'novice'|'intermediate'|'advanced'|'sled',pts}], buildings[{name,pts}] (footprint polygon, open ring), water/parking[{pts}], roads[{kind,pts}], streams[{pts}]. pts=[[x,z],...]. For chair lifts pts[0] and pts[last] are the terminals and every inner point is a REAL tower position; uphill end is whichever is higher.

## NV.engine (engine.js; will later be replaced by a Bloodlang wasm module, so keep to exactly this)
engine.heights: Float32Array(2000*2000) row-major [z*2000+x], sample at integer metre
engine.cls: Uint8Array same layout: 0 open snow, 1 forest floor, 2 road, 3 parking, 4 pond ice, 5 groomed run
engine.trees: Float32Array n*5: x, y, z, height(6..23 m), type(1 conifer/white pine, 0 bare deciduous)
engine.heightAt(x,z) bilinear, clamped
engine.gridMesh(x0,z0,size,step,skirt) -> {pos:Float32Array(xyz), idx:Uint32Array} square chunk, vertices every `step` m, skirts hang down `skirt` m
engine.camera: {x,y,z,yaw,pitch} yaw 0 looks north (-z), positive turns right (east); pitch up positive, radians
engine.step(input,dt): input {fwd,right,up (-1..1), dyaw, dpitch (radians this frame), speed (m/s)}; smooth flight, keeps camera >=2 m above ground and inside world

## NV.buildModels(world, engine) (models.js) -> 
{ mesh:{pos,nrm,col:Float32Array rgb linear 0..1, emi:Float32Array per-vertex 0..1 (window/lamp glow at night), idx:Uint32Array},
  chair:{pos,nrm,col,idx} (one chair, origin at the haul-rope grip, hanging down -y, faces +z travel direction; provide chair2 and chair3 for 2/3 seats),
  chairPaths:[{seats, up:[[x,y,z]...], down:[[x,y,z]...], spacing, speed}] (rope polylines incl. sag, bottom->top and top->bottom),
  lines:{pos:Float32Array xyz pairs for GL_LINES (ropes, tows, fences)},
  lamps:[[x,y,z],...] trail floodlights, 
  labels:[{name,x,y,z,kind:'trail'|'lift'|'building',level?}] }

## NV.createRenderer(canvas, world, engine, models) (renderer.js) -> 
{ render(camera, t, opts), resize(), viewProj:Float32Array(16) (column major, updated each render) }
opts {time:'day'|'dusk'|'night', trailLines:boolean, snow:boolean (falling snow), quality:'high'|'low'}
FOV 60 vertical, near 0.5, far 4000.

## app.js + index.html: UI, input, labels, minimap, loop.

# Ski mode (first person)
Load order: data, engine, models, ski, body, renderer, audio, app. Same rules: classic scripts on `NV`, no network, no libraries.
Yaw/pitch as NV.engine.camera. Forward = (sin yaw, -cos yaw); right = (cos yaw, sin yaw). Positive roll = the view tilts to the right (right ear down).
`t` is the one shared animation clock in seconds: renderer.render(cam, t, opts) places chairs from it, and ski.js must place its chair from the same t. App advances t by dt * skier.timeScale.

## NV.createSkier(world, engine, models) (ski.js; pure logic: no DOM, no WebGL, no Math.random, so it can move to Bloodlang later)
skier.begin({x,z,yaw}|undefined)  start on foot by the lodge, facing a lift you can see; undefined = default spot
skier.step(input, dt, t)  substeps internally at a fixed 1/120 s; t is the clock AFTER this frame
input {fwd -1..1, right -1..1, dyaw, dpitch (radians this frame), jump held, sprint held, use / skis / reset (true for one frame on press), hurry held}
  walk: fwd/right move, sprint runs, jump hops, `skis` (F) steps into skis, `use` (E) takes the nearest lift when in range
  ski: right steers/edges (A,D), fwd>0 skates and pole-pushes when slow and tucks when fast, fwd<0 snowplough then hockey stop, jump held = crouch, released = pop. Mouse look is free head movement; it drifts back to the direction of travel after ~1.2 s without mouse input while moving
  lift: look around freely, `hurry` raises timeScale to 5 (smoothly), `use` near the top unloads early only inside the unload zone; otherwise unloading is automatic. Skis are put on automatically when loading
  reset (R): back to standing, skis on, at the nearest safe snow
skier.active boolean; skier.end()
skier.mode 'walk'|'ski'|'lift'|'fall'
skier.eye {x,y,z,yaw,pitch,roll,fov}  fov = vertical radians (~1.13 at rest, widening to ~1.35 at top speed)
skier.timeScale 1..5
skier.pose  { skisOn, speed (m/s), heading (body yaw), edge -1..1 (+ = right), carve 0..1 (clean arc), skid 0..1, brake 0..1, wedge 0..1, tuck 0..1, crouch 0..1, air (bool), airTime, pole (0..1 cycle, 0 = idle), skate (0..1 cycle), walk (0..1 stride cycle), run 0..1, bar 0..1 (safety bar), sit 0..1, fall 0..1, lean, bump (vertical suspension offset, m) }
skier.feet  [left, right] each {x,y,z,yaw,pitch,roll,down (bool: on snow)} world transform of the boot sole / ski centre; pitch and roll follow the snow (or the chair while riding)
skier.spray {amount 0..1, side -1|0|1, x,y,z, vx,vy,vz}
skier.prompt null | {key:'E'|'F'|'R'|'Shift', text}    skier.liftInfo null | {name, progress 0..1, seconds left at normal speed}
skier.stats {speed, topSpeed, vertical (m descended on skis this session), runs, trail (name of the mapped run you are on, or ''), airBest}
skier.events  array the app drains every frame: {type:'step'|'pole'|'skate'|'jump'|'land'|'crash'|'fall'|'load'|'unload'|'tower'|'skisOn'|'skisOff', force 0..1}

## NV.createBody() (body.js) -> { meshes:{name:{pos,nrm,col,idx}}, update(skier, dt) -> [{mesh:name, m:Float32Array(16) world matrix}] }
First-person skier: gloves/sleeves, poles, legs, boots, skis. No head. Skis and boots come from skier.feet; arms and poles are posed relative to skier.eye with inertia.

## renderer additions
cam may carry roll and fov (defaults 0 and PI/3). opts.fp = null | {skier, draws (array from body.update)}: draws the body (lit and shadowed like models, included in the near shadow map), snow spray, ski tracks and footprints left in the snow, near plane 0.1.

## NV.createAudio() (audio.js) -> { start() (from a user gesture), update(skier|null, dt, opts), event(e), setMuted(bool), muted }  all synthesised with WebAudio

# Two mountains (this part overrides anything above that conflicts)
One game, one codebase, two mountains: 'nashoba' (2000 x 2000 m) and 'attitash' (3500 x 2750 m, two peaks: Attitash on the east/right, Bear Peak on the west/left; the hill faces NORTH, bases at the top of the map along Route 302, z ~ 500-950; Attitash summit about (3043,2051) 720 m, Bear Peak summit about (1072,2395) 625 m, valley 180-200 m).
Nashoba must keep looking, feeling and performing exactly as it does now. The HUD, controls, sounds and style are the same on both.
Load order: data, engine, sites, lifts, trees, horizon, models, base_attitash, base_bearpeak, ski, body, renderer, audio, menu, app.
NEVER hard-code 2000, S, or a trail/lift name in shared code: use engine.W, engine.D (index z*W+x) and world.site.
Work files: aerial photo of Attitash, 1 px = 1 m in the game frame: /home/claude/work/att/aerial_1m.jpg (3500x2750, summer); overlay of mask, trails (green/blue/black) and lifts: /home/claude/work/att/check_1m.jpg. Node loader for tests: const T=require('/home/claude/work/eng2.js'); const {world,engine}=await T.load('attitash'). Untouched previous version: /home/claude/work/before_attitash.

## Flow (app.js, menu.js)
Page opens on the menu (NV.showMenu). Choosing a mountain -> NV.boot(id) -> {world, engine} -> buildModels -> createRenderer -> play. "Mountains" button in the game -> location.hash='' and reload -> menu. Hash '#nashoba' / '#attitash' skips the menu (also '#attitash,still' for tests). Only the chosen mountain is unpacked.

## NV.data[id] = {world, bin}; world: id, name, W, D, trails, glades[{name,level,pts}] (Attitash; polygons with thinned trees you may ski through), lifts, buildings[{name,kind,levels,pts}], water, parking, roads, rails, streams[{kind,pts}], and world.site (from sites.js)
engine additions: engine.W, engine.D, engine.horizon (null | {mid,far:{n,x0,z0,cell,h}} real surrounding mountains; mid = 12 km square at 15 m, far = 60 km square at 75 m, same frame and metres)
engine.trees type: 0 bare hardwood (maple, beech), 1 white pine, 2 spruce/fir, 3 paper birch. engine.cls adds 6 = river (dark open water with ice shelves).

## NV.sites[id] (sites.js) everything that differs per mountain and is not map data
{ tagline, stats:{vertical ft, trails, lifts, summit ft}, overview:{tx,tz,ty, dirX,dirZ (unit vector from target toward the camera), rise, near, far, pts:[[x,z]...] that must fit}, tour:[[x,z,h,lookX,lookZ,caption]...], start:{lift, x, z, yaw, label}, bases:[{name,x,z,yaw}...] (places to start on foot),
  lifts:{[lift name]:{speed m/s, detachable:bool, spacing m, paint:'#rrggbb', terminal:'modern'|'classic', maker}}, night:{lamps:bool}, light:{dayAz,dayEl...} optional preset overrides, snowmaking, audio:{...}, groups:[{title, trails:[names]...}] optional list order }

## NV.liftMotion (lifts.js) single source of truth for chair positions, used by renderer.js AND ski.js AND audio
NV.liftMotion(chairPath) -> { n (chairs on the whole loop), len, slotAt(i, t) -> distance along the closed loop 0..len, pose(d, out) -> {x,y,z,yaw}, speedAt(d) m/s, upLen (loop distance where the up side ends), seats }
Closed loop: up side, round the top bullwheel, down side, round the bottom, so chairs never pop. Fixed-grip lifts run at constant speed. Detachables run at line speed (5 m/s) and slow to about 1 m/s through the terminals; chairs are evenly spaced in TIME.
chairPaths entries gain name, detachable. NV.buildModels returns chair meshes in `chairs:{[key]:mesh}` with chairPath.chair = key (old chair2/chair3 still provided).

## NV.siteModels[id](ctx) (base_attitash.js, base_bearpeak.js register functions in NV.siteModels.attitash = [fn, ...]) hand-built places. models.js calls each with ctx {M (Builder), K (colours), C, world, engine, G (heightAt), lines, lamps, labels, tidy, hull, earclip, helpers..., claim(building) -> marks a footprint as handled so the generic builder skips it, solids (push [[x,z]...] polygons or {x,z,r} that skiers bump into)}. Returned models gain `solids`; ski.js collides with them.

## NV.trees (trees.js) {count, mesh(kind), leafCanvas(), kindOf(type, rnd), conifer(kind)}   kinds may grow
## NV.buildHorizon(world, engine) (horizon.js) -> null (use the renderer's own ring) | {v, idx (Uint32), trees: Float32Array n*5 like engine.trees outside the map, optional extra layers} for real mountains beyond the map; vertex layout 7 floats x,y,z,nx,ny,nz,forest 0..1 like D.ring, plus agreed extra attributes
Skier timeScale may reach 8 on lifts longer than 1000 m.

# Crowd: other skiers (NPCs) on both mountains
Goal: a believable, lively hill. People of all sizes queue, ride the chairs, ski down with their own style, stop, chat, fall and get up. Little kids ski slowly in a wedge ("pizza"). Hitting someone knocks both of you over, with a funny, friendly "oof". Slapstick, never gore or injury: everybody gets up again.
New files, load order: data, engine, sites, lifts, trees, horizon, models, base_*, npc_types, npc_routes, npc_lift, npc_ai, npc_crash, crowd, ski, body, npc_body, npc_pose, renderer, npc_voice, audio, menu, app. No Math.random or Date in simulation files (seeded rng), no DOM or WebGL except renderer/app. Everything guards for missing siblings.
Yaw/pitch/roll and t as in the rest of the contract. All lengths in metres, real sizes.

## One NPC (plain object, created by crowd.js, fields filled by the owning module)
{ i, seed, type:'kid'|'teen'|'adult'|'senior'|'instructor'|'patrol', p: profile,
  mode:'ski'|'queue'|'board'|'lift'|'unload'|'fall'|'getup'|'stand', near: bool (full simulation, within ~260 m of the player),
  x,y,z (ground point between the feet), vx,vy,vz, yaw (body heading), v (speed), air: bool,
  sk: { edge -1..1, carve, skid, brake, wedge, tuck, crouch 0..1, pole 0..1 cycle, skate 0..1 cycle, lean rad, look yaw offset rad, wave 0..1, sit 0..1, bar 0..1, talk 0..1 },
  feet: [left,right] each {x,y,z,yaw,pitch,roll} skis on snow (or hanging from the chair),
  fall: null | { t, dur, side, spin, ax,ay,az tumble axis, slide, stage:'tumble'|'slide'|'lie'|'up' }, 
  route: {run, s (metres along), off (lateral), lift}, chair: null | {lift, slot, seat}, group: null | group id, bark: null | {kind, t} }
profile p { h (standing height m: kids 0.95-1.35, teens 1.5-1.75, adults 1.52-1.95), w (width/build 0.85..1.2), head (head scale, bigger for kids), mass, skill 0..1, style:'wedge'|'wedge-christie'|'parallel'|'carver'|'bomber'|'cautious', vCruise, vMax, turnR, turnPeriod, maxLevel 'novice'|'intermediate'|'advanced', poles bool (small kids have none), leash?, voice {pitch 0.7..2.2, kind 'kid'|'f'|'m'}, look {jacket, pants, helmet, hat, goggles, skis, gloves, accent as linear rgb, pattern 0..5, helmetOn, bib (race/ski-school vest), backpack} , board: bool (snowboarder; optional, sideways stance) }

## Modules
npc_types.js  NV.npcTypes.make(i, rng, worldId) -> {type, p}; NV.npcTypes.groups(rng, n, worldId) -> [{kind:'solo'|'pair'|'family'|'class'|'friends', members:[...]}]  (class = ski school: instructor leading 3-6 kids in a snake)
npc_routes.js NV.npcRoutes(world, engine, models) -> { lifts:[{i, name, seats, motion, path, load:{x,z,yaw}, line:[[x,z,yaw]...] queue spots from the front, unload:{x,z,yaw,exit:[[x,z]...]}, level}], runs:[{i, names, level, from: lift i, to: lift i, len, pts: Float32Array n*5 (x,z,halfWidthLeft,halfWidthRight,slope) every 4 m}], choose(rng, liftI, npc) -> run, at(run, s, out) -> {x,z,yaw,wl,wr,slope}, nearest(run, x, z, sHint) -> s }
npc_lift.js   NV.npcLift(world, engine, models, routes) -> { queueStep(npc,dt,t), boardStep, rideStep, unloadStep, book: seat book }; NV.seatBook = {free(liftName, slot, seat), take(liftName, slot, seat, who), release(...), of(liftName, slot)} shared with ski.js so nobody sits in anybody's lap. Player's chair: the player's seat is reserved; NPCs may share the chair in the other seats.
npc_ai.js     NV.npcAI(world, engine, routes) -> { step(npc, dt, t, ctx) near skiing, far(npc, dt, t) cheap movement along the run, start(npc, run) }; ctx {player:{x,y,z,vx,vz,mode}, neighbours(x,z,r,out)}
npc_crash.js  NV.npcCrash(world, engine) -> { step(npc, dt, t) for fall/getup, knock(npc, impulse{x,z,y}, t), pair(npcA, npcB, t), player(npc, skier, t) -> bool }
crowd.js      NV.createCrowd(world, engine, models, skier) -> { list, step(dt, t), events:[{type:'oof'|'crash'|'whoa'|'cheer'|'sorry'|'chat'|'load'|'swish'..., npc, x,y,z, force}], setLevel('off'|'quiet'|'normal'|'busy'), level, stats, reset() }   default counts: nashoba 90 normal, attitash 170 normal; runs in fly mode too
npc_body.js   NV.npcBody = { BONES:[{name,parent,rest:[x,y,z]}] (<= 24), SLOTS:[names] colour slots, lods:[{pos,nrm,skin:Float32Array n*4 (bone0,bone1,weight0,slot), idx:Uint16Array}] 3 levels ~2600/900/250 triangles, height 1.75 }   standing rest pose, feet at origin, facing -z, skis and poles included as bones; optional parts (poles, backpack, bib, hat vs helmet, snowboard) can be hidden by zero-scaling their bone
npc_pose.js   NV.npcPose(npc, t, dt, out Float32Array(BONES*12)) row-major 3x4 matrices taking REST-space vertices to WORLD space, including size, proportions and animation; NV.npcPalette(npc, out Float32Array(SLOTS*4))
renderer.js   opts.crowd = crowd: draws everybody instanced (bones and palette in a float texture, one row each), LOD by distance, frustum culled, in the near shadow map, simple blob/baked darkening further out; NPC ski tracks (short lived) and spray; chairs hide nothing
npc_voice.js  NV.npcVoice(ctx, out, noise) -> { say(kind, voice{pitch,kind}, gain, pan, seed) } synthesised 'oof','whoa','ow','wheee','sorry','laugh','hey','cheer','chatter'
ski.js        skier.knock({x,y,z impulse, force, who}) puts the player into 'fall' (like a tree crash, scaled); skier.radius; skier.chair {lift, slot, seat}|null; uses NV.seatBook when loading
app.js        creates the crowd, steps it with the same clock and timeScale, passes opts.crowd, forwards crowd.events to audio.crowd(ev, listener), Options: "Skiers  Off / Few / Many", remembers it, small friendly notes ("You ran into someone. Say sorry!") used sparingly
Budget: whole crowd <= 1.5 ms JS per frame average on a laptop (assume the test box is about 2x slower), <= 12 draw calls, <= 350k triangles.

# Third mountain: Snowbird (this part overrides anything above that conflicts)
id 'snowbird', name 'Snowbird', Little Cottonwood Canyon, Utah, season 2026-27. Map W 4300 (east) x D 4150 (south), 1 m cells. Origin: x = E - 442600, z = 4493000 - N (UTM 12N NAD83, EPSG 26912). Base village at the top (north) edge, z ~ 400-900; the hill faces NORTH; Hidden Peak (tram top) about (2779, 2774), 3352 m; Mineral Basin is BEHIND the ridge (south and east, z ~ 2700-3700); Gad Valley = west, Peruvian Gulch = middle, Alta boundary = east. Elevations about 2300..3400 m: no code may assume y < 1600.
Nashoba and Attitash must stay EXACTLY as they are (picture, feel, speed). Same HUD, controls, sounds, style.
## Data additions
level gets a fourth step 'expert' (double black: two diamonds). trails: {name, level, pts, zone:'Gad Valley'|'Peruvian Gulch'|'Mineral Basin'|'Village', kind?:'chute'|'road'|'traverse'|'groomed'}; areas (bowls) in world.glades-like list world.bowls [{name, level, pts}] = open or treed polygons you may ski anywhere.
cls 7 = bare rock (cliffs, too steep to hold snow). Off-trail open snow above the trees is class 0 and all of it is skiable.
lifts: type 'chair_lift' | 'magic_carpet' | 'tram' (Aerial Tram: jig-back, 2 cabins) | 'tunnel' (Peruvian Tunnel conveyor under the ridge, ONE WAY from the Peruvian side to Mineral Basin). type 'tram' and 'tunnel' lifts are NOT in models.chairPaths; they live in models.tram and models.tunnel.
engine.trees type adds 4 = quaking aspen (bare, pale trunk), 5 = subalpine fir (narrow spire), 6 = Engelmann spruce, 7 = limber pine/krummholz. treeScale 14.
horizon {mid, far}: mid 12 km square at 15 m, far 60 km square at 75 m, same corner conventions as Attitash.
## One file, streamed
dist/skigame.html stays ONE double-click file, but code scripts come first and the map data scripts last (nashoba, attitash, snowbird), so the menu shows at once and a mountain starts as soon as its own data has arrived.
## Shared interfaces for the Snowbird team
models.movers = [{ name, meshes:{key:{pos,nrm,col,idx,emi?,glass?:bool}}, update(t, cam) -> [{mesh:key, m:Float32Array(16)}] }]  moving things that are neither chairs nor people (tram cabins with hangers, tunnel belt, haul ropes). renderer.js draws them lit, shadowed, glass blended last. Empty or missing = nothing changes.
models.terrainHoles = [{x, z, yaw, halfW, halfL, y0, y1}] (max 4): inside these oriented boxes renderer.js discards terrain so a portal can be open. models.interiors = [{ mesh:{pos,nrm,col,emi,idx}, inside(x,y,z) -> bool, box }]: closed rooms lit only by their own lamps (no sun, no sky, no snowfall); drawn when the camera is near or inside.
NV.createTram(world, engine, models) (tram.js) -> { motion, pose(cabin 0|1, t, out) -> {x,y,z,yaw,pitch,swing,v, state:'docked'|'moving', at:0..1, doors 0..1}, schedule: next(dock 'base'|'top', t) -> {cabin, wait, t}, floor(cabin, t) -> standing area as a frame + rectangle (6.6 x 4 m), docks:{base:{board:{x,y,z,yaw}, exit:[[x,z]..]}, top:{...}}, mover } stored as models.tram by models.js after buildModels. A pure function of t like NV.liftMotion. Ropes and towers (static) are added to models.mesh/lines through the site model.
NV.createTunnel(world, engine, models) (tunnel.js) -> { path pts with floor heights, length, speed 0.75, enter:{x,z,yaw}, exit:{x,z,yaw}, pose(s, out), interior, holes, mover } stored as models.tunnel.
skier: mode 'tram' and 'tunnel' join 'lift'. skier.liftInfo works for both. On the tram the player stands and may look and walk about inside the cabin; skis in hand/off, put on by leaving the dock. timeScale (Shift) works. In the tunnel he stands on the belt with skis on.
NPC in the tram: npc.mode 'tram' (crowd.js asks NV tram for places on the floor). NPCs waiting for the tram stand in the dock hall.
world.bowls = polygons you may ski anywhere; stats.trail shows the nearest named run (within its own half width + 12 m), otherwise the bowl's name.
models.js calls NV.siteModels.snowbird = [village, gad, peak functions]. File base_snowbird_village.js: everything x 1200..2600, z < 1000 except Creekside. base_snowbird_gad.js: Gad Valley base x < 1200, z < 1100, The Nest, Thunder area. base_snowbird_peak.js: everything on top and in Mineral Basin (z > 1900 and high): The Summit, tram top dock, portals, patrol, Alta gate, avalanche towers. Tram BASE dock hall belongs to village, TOP dock to peak; both leave the berths and the moving parts to tram.js: berth openings are given by NV.createTram(...).docks and constants NV.TRAM = {cabinL:7, cabinW:4.3, cabinH:3.2, gauge (distance between the two tracks), dockY}. tram.js publishes NV.TRAM at load time within the first 10 minutes.
models.decks = [{ pts:[[x,z]...] convex polygon, y: number | (x,z)->floor height }] (bridges and platforms you walk or ski on; site functions push to ctx.decks, models.js returns it). ski.js (and npc paths) use max(snow, deck floor) only when the feet are already within 0.6 m of the deck height, so one can still pass underneath. Falling off an edge = a small drop.
world.buildings entry with solid:false (or claimed with claim(b,{solid:false})) is not a collision body; the site function pushes its real walls to ctx.solids. Used for the tram base hall.
Level facts (village): plaza, tram dock floor, truss bridge and Peruvian pad are one level, about 2472-2473 m; village raises engine.heights for plaza and hall inside its site function (before tram.js runs).
skier.mode 'tram'/'tunnel': HUD, touch buttons, body and audio treat them as riding (tram: standing, no skis). Events: tramDepart, tramTower, tramArrive, tramDoors, tunnelIn, tunnelOut. chairPath.exitYaw = heading of the gentle way off at the top (snowbird).
