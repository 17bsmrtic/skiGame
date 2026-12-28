"""Packs everything into one file that opens with a double-click: dist/nashoba.html"""
import base64, pathlib
R = pathlib.Path(__file__).resolve().parent.parent
data = 'window.NV=window.NV||{};NV.world=' + (R/'data/world.json').read_text() + ';NV.worldBin="' + base64.b64encode((R/'data/world.bin').read_bytes()).decode() + '";'
js = [data] + [(R/'web/src'/f).read_text(encoding='utf-8') for f in ('engine.js','models.js','ski.js','body.js','renderer.js','audio.js','app.js')]
tags = ''.join('<script>\n' + s.replace('</script', '<\\/script') + '\n</script>\n' for s in js)
html = (R/'web/index.template.html').read_text(encoding='utf-8')
assert '<!--SCRIPTS-->' in html
(R/'dist').mkdir(exist_ok=True)
(R/'dist/nashoba.html').write_text(html.replace('<!--SCRIPTS-->', tags), encoding='utf-8')
print('dist/nashoba.html', round((R/'dist/nashoba.html').stat().st_size/1e6, 2), 'MB')
