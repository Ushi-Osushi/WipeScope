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
    dst = Path(__file__).resolve().parent.parent / 'data' / 'pactions.json'
    dst.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(dst, len(out), 'actions', dst.stat().st_size, 'bytes')

if __name__ == '__main__':
    main(sys.argv[1])
