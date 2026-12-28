# Nashoba Valley flyover

Open `dist/nashoba.html` (double-click it) in Chrome, Edge or Firefox. It needs no server or internet.

**Fly:** click the view, then mouse to look, W A S D to move, Space up, C down, wheel for speed, Esc to release the mouse. Help is in the toolbar.

## Status
This version is JavaScript and WebGL2. **It contains no Bloodlang yet.** `web/src/engine.js` (terrain, trees, flight) is written as a separate piece so a Blood WebAssembly module can replace it.

## Folders
- `dist/` the finished single-file page
- `web/` source: `engine.js` terrain and flight, `models.js` lifts and buildings, `renderer.js` drawing, `app.js` controls
- `data/` terrain, trees, trails, lifts and buildings, ready for the page
- `tools/build.py` repacks `dist/nashoba.html` after an edit (`python tools/build.py`)
- `tools/prep.py` made `data/` from the USGS elevation file and aerial photos
- `CONTRACT.md` how the pieces fit together

## What is real and what is guessed
Real: ground shape (USGS 1 m survey, lightly smoothed as snow), 17 trails and the lift lines, lift towers, building footprints, ponds, roads and lots (OpenStreetMap), and where trees stand (USGS aerial photo).
Guessed: building heights, roofs and colours, lift machinery, tree heights and species, and every light, snow gun, fence, sign and parked car. Beyond the 2 km square the land is invented.

Elevation and imagery: USGS (public domain). Map data (c) OpenStreetMap contributors, ODbL. Unofficial fan project, not affiliated with the ski area.
# skiGame
