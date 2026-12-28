# Nashoba Valley flyover

Open `dist/nashoba.html` (double-click it) in Chrome, Edge or Firefox. It needs no server or internet.

**Fly:** click the view, then mouse to look, W A S D to move, Space up, C down, wheel for speed, Esc to release the mouse. Help is in the toolbar.

## Ski
Press **Ski** (or G). You start on foot by the lodge, facing the Wardance Triple.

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

## Status
This version is JavaScript and WebGL2. **It contains no Bloodlang yet.** `web/src/engine.js` (terrain, trees, flight) and `web/src/ski.js` (skiing, walking, lifts) are written as separate pieces so Blood WebAssembly modules can replace them.

## Folders
- `dist/` the finished single-file page
- `web/` source: `engine.js` terrain and flight, `ski.js` skiing, walking and lift riding, `body.js` the first-person skier, `audio.js` sound, `models.js` lifts and buildings, `renderer.js` drawing, `app.js` controls
- `data/` terrain, trees, trails, lifts and buildings, ready for the page
- `tools/build.py` repacks `dist/nashoba.html` after an edit (`python tools/build.py`)
- `tools/prep.py` made `data/` from the USGS elevation file and aerial photos
- `CONTRACT.md` how the pieces fit together

## What is real and what is guessed
Real: ground shape (USGS 1 m survey, lightly smoothed as snow), 17 trails and the lift lines, lift towers, building footprints, ponds, roads and lots (OpenStreetMap), and where trees stand (USGS aerial photo).
Guessed: building heights, roofs and colours, lift machinery, tree heights and species, and every light, snow gun, fence, sign and parked car. Beyond the 2 km square the land is invented.

Elevation and imagery: USGS (public domain). Map data (c) OpenStreetMap contributors, ODbL. Unofficial fan project, not affiliated with the ski area.
# skiGame
