"""Packs everything into one file that opens with a double-click: dist/skigame.html
usage: python tools/build.py [output.html]"""
import base64, pathlib, sys
R = pathlib.Path(__file__).resolve().parent.parent
MOUNTAINS = ('nashoba', 'attitash')
SCRIPTS = ('engine.js', 'sites.js', 'lifts.js', 'trees.js', 'horizon.js', 'models.js', 'base_attitash.js', 'base_bearpeak.js', 'npc_types.js', 'npc_routes.js', 'npc_lift.js', 'npc_ai.js', 'npc_crash.js', 'crowd.js', 'ski.js', 'body.js', 'npc_body.js', 'npc_pose.js', 'renderer.js', 'npc_voice.js', 'audio.js', 'menu.js', 'app.js')
def pack(m):
    d = R/'data'/m
    return 'NV.data.%s={world:%s,bin:"%s"};' % (m, (d/'world.json').read_text(encoding='utf-8'), base64.b64encode((d/'world.bin').read_bytes()).decode())
js = ['window.NV=window.NV||{};NV.data={};' + ''.join(pack(m) for m in MOUNTAINS)]
for f in SCRIPTS:
    p = R/'web/src'/f
    if p.exists(): js.append(p.read_text(encoding='utf-8'))
    else: print('missing', f)
tags = ''.join('<script>\n' + s.replace('</script', '<\\/script') + '\n</script>\n' for s in js)
html = (R/'web/index.template.html').read_text(encoding='utf-8')
assert '<!--SCRIPTS-->' in html
out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else R/'dist/skigame.html'
out.parent.mkdir(exist_ok=True); out.write_text(html.replace('<!--SCRIPTS-->', tags), encoding='utf-8')
print(out, round(out.stat().st_size/1e6, 2), 'MB')
