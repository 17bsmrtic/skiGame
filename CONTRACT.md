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
