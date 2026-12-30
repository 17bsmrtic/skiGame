# Ski game: Nashoba Valley, Attitash and Snowbird

Open `dist/skigame.html` (double-click it) in Chrome, Edge or Firefox and pick a mountain. The Mountains button takes you back to the menu. It needs no server or internet.

**Fly:** click the view, then mouse to look, W A S D to move, Space up, C down, wheel for speed, Esc to release the mouse. Help is in the toolbar.

## Ski
Press **Ski** (or G). At Nashoba you start on foot by the lodge, facing the Wardance Triple. At Attitash you choose the Attitash or Bear Peak base. At Snowbird you choose Snowbird Center, Aerial Tram (in the dock hall), Creekside, Hidden Peak or Mineral Basin.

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

**Snowbird's Aerial Tram:** press E near the Snowbird Center dock or the one on Hidden Peak, wait in the hall, press E again to walk into the open cabin, and F to step off with your skis on. The panel shows when the next cabin comes; hold Shift to shorten the wait or the ride. You can ride it up or down.

**Snowbird's Peruvian Tunnel:** near the top of the Peruvian lift, press E (or ski in). The belt carries you through the ridge to Mineral Basin on your skis, one way only. To come back, ride the Mineral Basin lift.

Two black diamonds mark Snowbird's experts-only runs.

Esc pauses, M mutes, G goes back to flying. Pick a run from Trails to start at its top.

## Other skiers
All three mountains have people on them (130 at Nashoba, 260 at Attitash, 330 at Snowbird): adults, seniors, teens, ski school classes, snowboarders, and small kids who go slowly in a pizza. They queue, ride the chairs (you may share one), ski down and go again. Run into somebody and you both wipe out, with an oof. Options has **Skiers: Off / Few / Many**. The game drops to fewer people by itself on a slow computer.

## Status
This version is JavaScript and WebGL2. **It contains no Bloodlang yet.** `web/src/engine.js` (terrain, trees, flight) and `web/src/ski.js` (skiing, walking, lifts) are written as separate pieces so Blood WebAssembly modules can replace them.

## Folders
- `dist/skigame.html` the finished single-file game (`dist/nashoba.html` is the older Nashoba-only version)
- `web/src/` source: `menu.js` mountain menu, `sites.js` what differs per mountain, `engine.js` terrain and flight, `lifts.js` how chairs move, `ski.js` skiing, walking and riding, `body.js` the first-person skier, `models.js` lifts and buildings, `base_attitash.js` and `base_bearpeak.js` the two Attitash bases, `base_snowbird_village.js`, `base_snowbird_gad.js` and `base_snowbird_peak.js` Snowbird's buildings, `tram.js` and `tunnel.js` its tram and tunnel, `trees.js`, `horizon.js` the real mountains around Attitash and Snowbird, `renderer.js` drawing, `audio.js` sound, `app.js` controls and screens
- `web/src/crowd.js` the other skiers, with `npc_types.js` who they are, `npc_routes.js` where they go, `npc_lift.js` queues and chairs, `npc_ai.js` how they ski, `npc_crash.js` wipeouts, `npc_body.js` and `npc_pose.js` how they look and move, `npc_voice.js` the voices
- `data/nashoba`, `data/attitash`, `data/snowbird` terrain, trees, trails, lifts and buildings
- `tools/build.py` repacks the game after an edit (`python tools/build.py`). The maps sit at the end of the file, so online the menu shows before they have all arrived
- `tools/prep_*.py` made the data, `tools/make_previews.py` the menu paintings
- `CONTRACT.md` how the pieces fit together

## What is real and what is guessed
Real: ground shape (USGS 1 m survey, lightly smoothed as snow), trails, lift lines and towers, building footprints, ponds, roads and lots (OpenStreetMap), where trees stand (USGS aerial photos), and the mountains around Attitash and Snowbird (USGS).
Guessed: building heights, walls and colours, lift colours and machinery, tree sizes and most species, people, cars, snow guns, signs, sounds and lights. At Nashoba and Attitash trail names and difficulty come from OpenStreetMap, not the resort's own trail map. Beyond Nashoba's 2 km square the land is invented.

Snowbird, set in the 2026-27 season:
- **Measured:** the ground (USGS lidar), forest and cliffs (USDA aerial photos), building footprints, and most lift lines and tower positions (OpenStreetMap).
- **Published:** 3,240 ft of vertical, 14 lifts, the lift makers and years, the tram's length and seven-minute ride, the tunnel's length. The resort's runs are published as 149; the menu says 171, the number of named runs in this game.
- **Less certain:** run names, levels and positions were compared with the official trail map by eye (168 of its 179 names agreed at once, 9 were corrected, 2 could not be checked). Some short runs, and peaks named in the distance, were placed by judgement.
- **Guessed:** chair speeds, paint, building fronts and interiors, tram tower heights within the published range, tree kinds and snow depth, and the exact place of the new Chickadee lift.
- **Left out:** real closures and avalanche danger. This is a game, not a guide to the mountain.

Elevation: USGS. Aerial photos: USGS and USDA (public domain). Map data (c) OpenStreetMap contributors, ODbL. Unofficial fan project, not affiliated with any of the ski areas.
# skiGame
