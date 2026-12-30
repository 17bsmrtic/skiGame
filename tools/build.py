"""Packs everything into one file that opens with a double-click: dist/skigame.html
usage: python tools/build.py [output.html]
Code first, maps last: the browser shows the menu at once and each mountain opens as soon as its own map has come in.
A map is a row of plain text blocks (base64, about half a megabyte each, so that progress can be counted and memory given back
piece by piece) and one small script that says it has landed: see "map data" in engine.js."""
import base64, json, pathlib, sys
R = pathlib.Path(__file__).resolve().parent.parent
MOUNTAINS = ('nashoba', 'attitash', 'snowbird')
SCRIPTS = ('engine.js', 'sites.js', 'lifts.js', 'tram.js', 'tunnel.js', 'trees.js', 'horizon.js', 'models.js', 'base_attitash.js', 'base_bearpeak.js', 'base_snowbird_village.js', 'base_snowbird_gad.js', 'base_snowbird_peak.js', 'npc_types.js', 'npc_routes.js', 'npc_lift.js', 'npc_ai.js', 'npc_crash.js', 'crowd.js', 'ski.js', 'body.js', 'npc_body.js', 'npc_pose.js', 'renderer.js', 'npc_voice.js', 'audio.js', 'menu.js', 'app.js')
PIECE = 1 << 19  # characters, a multiple of 4
safe = lambda s: s.replace('</script', '<\\/script').replace('<!--', '<\\!--')
expect, maps = {}, []
for m in MOUNTAINS:
    d = R/'data'/m
    if not (d/'world.json').exists() or not (d/'world.bin').exists(): print('left out:', m, '(no data yet)'); continue
    text = (d/'world.json').read_text(encoding='utf-8'); b = base64.b64encode((d/'world.bin').read_bytes()).decode()
    cut = [b[i:i + PIECE] for i in range(0, len(b), PIECE)]
    expect[m] = {'name': json.loads(text).get('name', m.title()), 'parts': len(cut)}
    maps.append(''.join('<script type="text/plain" class="map-%s">%s</script>\n' % (m, c) for c in cut) + '<script>NV.land("%s",%s)</script>\n' % (m, safe(text)))
    print(m, len(cut), 'pieces', round(len(b)/1e6, 2), 'MB')
js = ['window.NV=window.NV||{};NV.data={};NV.expect=%s;' % json.dumps(expect)]
for f in SCRIPTS:
    p = R/'web/src'/f
    if p.exists(): js.append(p.read_text(encoding='utf-8'))
    else: print('missing', f)
tags = ''.join('<script>\n' + s.replace('</script', '<\\/script') + '\n</script>\n' for s in js) + ''.join(maps)
html = (R/'web/index.template.html').read_text(encoding='utf-8')
assert '<!--SCRIPTS-->' in html
out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else R/'dist/skigame.html'
out.parent.mkdir(exist_ok=True); out.write_text(html.replace('<!--SCRIPTS-->', tags), encoding='utf-8')
print(out, round(out.stat().st_size/1e6, 2), 'MB')
