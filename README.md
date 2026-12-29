# Ski game: Nashoba Valley and Attitash

Open `dist/skigame.html` (double-click it) in Chrome, Edge or Firefox and pick a mountain. The Mountains button takes you back to the menu. It needs no server or internet.

**Fly:** click the view, then mouse to look, W A S D to move, Space up, C down, wheel for speed, Esc to release the mouse. Help is in the toolbar.

## Ski
Press **Ski** (or G). At Nashoba you start on foot by the lodge, facing the Wardance Triple. At Attitash you choose the Attitash or Bear Peak base.

| | Walking | Skiing | On the lift |
|---|---|---|---|
| W | walk | push off, then tuck | |
| S | back up | snowplough, then hockey stop | |
| A / D | sidestep | turn | |
| Mouse | look | look | look |
| Shift | run | | speed up the ride |
| Space | hop | hold to crouch, let go to jump | |
| E | get on a chairlift | get on a chairlift | |
| F | skis on | skis off | |
| R | | get up | |

Esc pauses, M mutes, G goes back to flying. Pick a run from Trails to start at its top.

## Other skiers
Both mountains have people on them (130 at Nashoba, 260 at Attitash): adults, seniors, teens, ski school classes, snowboarders, and small kids who go slowly in a pizza. They queue, ride the chairs (you may share one), ski down and go again. Run into somebody and you both wipe out, with an oof. Options has **Skiers: Off / Few / Many**. The game drops to fewer people by itself on a slow computer.

## Status
This version is JavaScript and WebGL2. **It contains no Bloodlang yet.** `web/src/engine.js` (terrain, trees, flight) and `web/src/ski.js` (skiing, walking, lifts) are written as separate pieces so Blood WebAssembly modules can replace them.

## Folders
- `dist/skigame.html` the finished single-file game (`dist/nashoba.html` is the older Nashoba-only version)
- `web/src/` source: `menu.js` mountain menu, `sites.js` what differs per mountain, `engine.js` terrain and flight, `lifts.js` how chairs move, `ski.js` skiing, walking and riding, `body.js` the first-person skier, `models.js` lifts and buildings, `base_attitash.js` and `base_bearpeak.js` the two Attitash bases, `trees.js`, `horizon.js` the real White Mountains, `renderer.js` drawing, `audio.js` sound, `app.js` controls and screens
- `web/src/crowd.js` the other skiers, with `npc_types.js` who they are, `npc_routes.js` where they go, `npc_lift.js` queues and chairs, `npc_ai.js` how they ski, `npc_crash.js` wipeouts, `npc_body.js` and `npc_pose.js` how they look and move, `npc_voice.js` the voices
- `data/nashoba`, `data/attitash` terrain, trees, trails, lifts and buildings
- `tools/build.py` repacks the game after an edit (`python tools/build.py`)
- `tools/prep_*.py` made the data, `tools/make_previews.py` the menu paintings
- `CONTRACT.md` how the pieces fit together

## What is real and what is guessed
Real: ground shape (USGS 1 m survey, lightly smoothed as snow), trails, lift lines and towers, building footprints, ponds, roads and lots (OpenStreetMap), where trees stand (USGS aerial photos), and the mountains around Attitash (USGS).
Guessed: building heights, walls and colours, lift colours and machinery, tree sizes and most species, people, cars, snow guns, signs, sounds and lights. Trail names and difficulty come from OpenStreetMap, not the resort's own trail map. Beyond Nashoba's 2 km square the land is invented.

Elevation and imagery: USGS (public domain). Map data (c) OpenStreetMap contributors, ODbL. Unofficial fan project, not affiliated with either ski area.
# skiGame
