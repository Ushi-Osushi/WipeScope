#!/usr/bin/env python3
"""Build docs/index.html (GitHub Pages) from src/ and data/."""
import json
from pathlib import Path
root = Path(__file__).resolve().parent.parent
db = json.loads((root / 'data' / 'fru.json').read_text(encoding='utf-8'))
for k in ('9D0B', '9D0C', '9D0D'):
    if k in db['shapes']:
        db['shapes'][k]['inner'] = 4
# known arenas by zone id (hex, from log line 01) or zone name
db['pfx'] = json.loads((root / 'data' / 'pfx.json').read_text(encoding='utf-8'))
db['pfxNames'] = json.loads((root / 'data' / 'pfx_names.json').read_text(encoding='utf-8'))
db['mitIds'] = json.loads((root / 'data' / 'mit_ids.json').read_text(encoding='utf-8'))
db['arenas'] = {
    '4D6': {'shape': 'circle', 'x': 100, 'y': 100, 'r': 20},
    'Futures Rewritten (Ultimate)': {'shape': 'circle', 'x': 100, 'y': 100, 'r': 20},
}
html = (root / 'src' / 'viewer.html').read_text(encoding='utf-8')
html = html.replace('/*CSS*/', (root / 'src' / 'style.css').read_text(encoding='utf-8'))
html = html.replace('/*CORE*/', (root / 'src' / 'core.js').read_text(encoding='utf-8'))
html = html.replace('/*DB*/', json.dumps(db, ensure_ascii=False, separators=(',', ':')))
import sys
cfg = json.loads((root / 'data' / 'config.json').read_text(encoding='utf-8'))
api = sys.argv[sys.argv.index('--api') + 1] if '--api' in sys.argv else cfg.get('apiBase', '')
html = html.replace("/*API*/''", json.dumps(api))
out = root / (sys.argv[sys.argv.index('--out') + 1] if '--out' in sys.argv else 'docs/index.html')
out.write_text(html, encoding='utf-8')
# all-content AoE shapes are served next to the page and loaded at startup
(out.parent / 'shapes.json').write_text((root / 'data' / 'shapes.json').read_text(encoding='utf-8'), encoding='utf-8')
# Japanese names by game ID, loaded only for logs written in another language and FF Logs imports
(out.parent / 'pactions.json').write_text((root / 'data' / 'pactions.json').read_text(encoding='utf-8'), encoding='utf-8')
(out.parent / 'names.json').write_text((root / 'data' / 'names.json').read_text(encoding='utf-8'), encoding='utf-8')
print(out, len(html), 'api=' + api)
