#!/usr/bin/env python3
"""Generate data/shapes.json: the area-of-effect shape of every enemy action in the game.

Source: game data CSVs as published by xivapi (https://github.com/xivapi/ffxiv-datamining, csv/Action.csv and csv/Omen.csv).
Usage: python3 tools/gen_shapes.py path/to/Action.csv path/to/Omen.csv
Output: {"<action id hex>": [castType, effectRange, xAxisModifier, fanAngle or 0]}
"""
import csv, json, re, sys
from pathlib import Path

DRAWABLE = {2, 3, 4, 5, 7, 8, 10, 11, 12, 13}   # shapes the replay knows how to draw

def main(action_csv, omen_csv):
    omen = {}
    for r in csv.reader(open(omen_csv, encoding='utf-8')):
        if r and r[0].isdigit():
            omen[r[0]] = r[1]
    rows = csv.reader(open(action_csv, encoding='utf-8'))
    hdr = next(rows)
    ix = {h: i for i, h in enumerate(hdr)}
    out = {}
    for r in rows:
        if not r or not r[0].isdigit() or not r[ix['Name']]:
            continue
        ct = int(r[ix['CastType']] or 0)
        rng = int(r[ix['EffectRange']] or 0)
        if ct not in DRAWABLE or rng <= 0:
            continue
        if r[ix['IsPlayerAction']] == 'True' or int(r[ix['ClassJob']] or -1) != -1:
            continue                                  # player skills are not drawn
        m = re.search(r'fan(\d{2,3})', omen.get(r[ix['Omen']], ''))
        # damage type, for how much a mitigation applies: 1 physical, 2 magical, 3 unique (darkness etc.), 0 unknown
        at = r[ix['AttackType']]
        dt = 1 if at in ('1', '2', '3', '4') else 2 if at == '5' else 3 if at in ('6', '7') else 0
        out['%X' % int(r[0])] = [ct, rng, int(r[ix['XAxisModifier']] or 0), int(m.group(1)) if m else 0, dt]
    dst = Path(__file__).resolve().parent.parent / 'data' / 'shapes.json'
    dst.write_text(json.dumps(out, separators=(',', ':')), encoding='utf-8')
    print(dst, len(out), 'actions', dst.stat().st_size, 'bytes')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
