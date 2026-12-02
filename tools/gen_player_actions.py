#!/usr/bin/env python3
"""Generate data/pactions.json: player actions with Japanese name, GCD flag, cast and recast time.

Used by the rotation view (GCD uptime, which skills were used when).
Source: https://github.com/xivapi/ffxiv-datamining csv/ja/Action.csv
Usage: python3 tools/gen_player_actions.py <dir with ja/Action.csv>
Output: {"<action id hex>": [name, isGcd 0/1, cast100ms, recast100ms]}
"""
import csv, json, sys
from pathlib import Path

GCD_GROUP = '58'

def main(src):
    r = csv.reader(open(Path(src) / 'ja' / 'Action.csv', encoding='utf-8'))
    hdr = next(r)
    ix = {h: i for i, h in enumerate(hdr)}
    out = {}
    for x in r:
        if not x or not x[0].isdigit() or not x[ix['Name']]:
            continue
        if x[ix['IsPvP']] == 'True':
            continue
        player = x[ix['IsPlayerAction']] == 'True' or int(x[ix['ClassJob']] or -1) > 0 or int(x[ix['ClassJobCategory']] or 0) > 0
        if not player:
            continue
        gcd = 1 if GCD_GROUP in (x[ix['CooldownGroup']], x[ix['AdditionalCooldownGroup']]) else 0
        out['%X' % int(x[0])] = [x[ix['Name']], gcd, int(x[ix['Cast100ms']] or 0), int(x[ix['Recast100ms']] or 0)]
    # area effects of player actions: {id hex: [radius, centred on target 0/1]} (circle around the user or the target)
    r2 = csv.reader(open(Path(src) / 'ja' / 'Action.csv', encoding='utf-8'))
    next(r2)
    fx = {}
    for x in r2:
        if not x or not x[0].isdigit() or x[ix['IsPvP']] == 'True':
            continue
        k = '%X' % int(x[0])
        if k not in out:
            continue
        if x[ix['CastType']] == '2' and int(x[ix['EffectRange']] or 0) >= 5:
            fx[k] = [int(x[ix['EffectRange']]), 1 if int(x[ix['Range']] or 0) > 0 else 0]
    (Path(__file__).resolve().parent.parent / 'data' / 'pfx.json').write_text(json.dumps(fx, separators=(',', ':')), encoding='utf-8')
    # the same radii by Japanese name, to rebuild rings from buff records when the actions themselves are not in the data
    by_name = {}
    for k, v in fx.items():
        nm = out[k][0]
        by_name[nm] = max(by_name.get(nm, 0), v[0]) if not v[1] else by_name.get(nm, 0)
    by_name = {k: v for k, v in by_name.items() if v}
    (Path(__file__).resolve().parent.parent / 'data' / 'pfx_names.json').write_text(json.dumps(by_name, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print('area actions', len(fx))
    dst = Path(__file__).resolve().parent.parent / 'data' / 'pactions.json'
    dst.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(dst, len(out), 'actions', dst.stat().st_size, 'bytes')

if __name__ == '__main__':
    main(sys.argv[1])
