#!/usr/bin/env python3
"""Generate data/names.json: Japanese names for enemy actions, statuses and enemies, keyed by game ID.

Used to show Japanese names even when ACT writes the log in another language, for FF Logs imports, and to
label actions the ACT plugin only knows as "unknown_XXXX".
Source: https://github.com/xivapi/ffxiv-datamining csv/ja and csv/en (Action, Status, BNpcName).
Usage: python3 tools/gen_names.py <dir with ja/ and en/ subfolders>
Output: {"a": {action hex: ja}, "s": {status hex: ja}, "n": {BNpcName id: ja}, "ne": {english name lowercased: ja}}
"""
import csv, json, re, sys
from pathlib import Path

def rows(path):
    r = csv.reader(open(path, encoding='utf-8'))
    hdr = next(r)
    return {h: i for i, h in enumerate(hdr)}, [x for x in r if x and x[0].isdigit()]

def main(src):
    src = Path(src)
    ix, ja = rows(src / 'ja' / 'Action.csv')
    a = {}
    for r in ja:
        if not r[ix['Name']]:
            continue
        if r[ix['IsPlayerAction']] == 'True' or int(r[ix['ClassJob']] or -1) != -1:
            continue                          # only enemy-side actions appear in the replay
        a['%X' % int(r[0])] = r[ix['Name']]
    ix, ja = rows(src / 'ja' / 'Status.csv')
    s = {'%X' % int(r[0]): r[ix['Name']] for r in ja if r[ix['Name']]}
    ix, ja = rows(src / 'ja' / 'BNpcName.csv')
    n = {r[0]: r[ix['Singular']] for r in ja if r[ix['Singular']]}
    ixe, en = rows(src / 'en' / 'BNpcName.csv')
    ne = {}
    for r in en:
        e = r[ixe['Singular']].strip().lower()
        if e and r[0] in n and e not in ne:
            ne[e] = n[r[0]]
    out = {'a': a, 's': s, 'n': n, 'ne': ne}
    # status IDs of the mitigations WipeScope tracks (names listed in src/core.js addMit), for logs in any language
    core = (Path(__file__).resolve().parent.parent / 'src' / 'core.js').read_text(encoding='utf-8')
    mit = {}
    for kind, body in re.findall(r"addMit\('(\w+)', \[([^\]]*)\]", core):
        for nm in re.findall(r"'([^']+)'", body):
            mit[nm] = kind
    ids = {'all': [], 'boss': []}
    for k, v in s.items():
        if v in mit:
            ids['all'].append(k)
            if mit[v] == 'boss':
                ids['boss'].append(k)
    (Path(__file__).resolve().parent.parent / 'data' / 'mit_ids.json').write_text(json.dumps(ids), encoding='utf-8')
    print('mitigation status ids', len(ids['all']), 'boss', len(ids['boss']), 'names', len(mit))
    dst = Path(__file__).resolve().parent.parent / 'data' / 'names.json'
    dst.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(dst, {k: len(v) for k, v in out.items()}, dst.stat().st_size, 'bytes')

if __name__ == '__main__':
    main(sys.argv[1])
