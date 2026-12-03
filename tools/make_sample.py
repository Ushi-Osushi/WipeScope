"""Cut one pull out of an ACT network log and anonymise it, for a sample anyone can open.

  python3 tools/make_sample.py Network_xxx.log 22:14:23 334 docs/sample.log

start = local time of the pull start (HH:MM:SS), length = seconds.
Keeps: header lines, the instance entry and combatant/party/waymark lines since then, and every line
from 40 s before the pull to 20 s after it. Drops chat (00) and process/path lines (251).
Party members get made-up names and IDs (pets keep pointing at their owners); worlds become "Sample".
"""
import re, sys
from datetime import datetime, timedelta

src, start, length, out = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4]
lines = open(src, encoding='utf-8').read().split('\n')
day = next(l.split('|')[1][:10] for l in lines if l.count('|') > 2)
t0 = datetime.fromisoformat(f'{day}T{start}')
w0, w1 = (t0 - timedelta(seconds=40)).isoformat(), (t0 + timedelta(seconds=length + 20)).isoformat()
ts = lambda l: l.split('|')[1][:19] if l.count('|') > 1 else ''

# last zone change before the window = entering the instance
entry = max(i for i, l in enumerate(lines) if l.startswith('01|') and ts(l) < w0)
PRE = {'01', '02', '03', '04', '11', '28', '249', '253'}
kept = [l for l in lines[:entry] if l.split('|')[0] in ('249', '253')]
for l in lines[entry:]:
    t, typ = ts(l), l.split('|')[0]
    if not t or typ in ('00', '251') or t > w1: continue
    if t < w0 and typ not in PRE: continue
    kept.append(l)

# players present: 03 lines with a 10xxxxxx id
players = {}
for l in kept:
    p = l.split('|')
    if p[0] == '03' and p[2].startswith('10') and p[2] not in players: players[p[2]] = (p[3], int(p[4], 16))
FAKE = ['Kaito Hayase', 'Ren Kurogane', 'Mio Sakuragi', 'Hana Tsukiyo', 'Sora Amane', 'Yuki Minase', 'Nana Kazami', 'Rin Hoshino',
        'Taku Mizuhara', 'Emi Shirakawa', 'Jun Takamine', 'Saki Morimoto']
ids, names = {}, {}
for n, (pid, (name, job)) in enumerate(sorted(players.items(), key=lambda x: x[1][1])):
    ids[pid] = f'1010{n + 1:04X}'
    names[name] = FAKE[n]
print('players:', len(players))

idre = re.compile('|'.join(map(re.escape, ids)), re.I) if ids else None
namere = re.compile('|'.join(map(re.escape, sorted(names, key=len, reverse=True))))
res = []
for l in kept:
    l = namere.sub(lambda m: names[m.group(0)], l)
    if idre: l = idre.sub(lambda m: ids[m.group(0).upper()], l)
    p = l.split('|')
    if p[0] == '03' and p[2].startswith('1010'): p[8] = 'Sample'; l = '|'.join(p)
    res.append(l)
text = '\n'.join(res) + '\n'
# nothing of the real names may remain (whole names, first and last names)
for name in names:
    for part in [name] + name.split(' '):
        if len(part) >= 3 and part in text: sys.exit(f'leftover name part: {part!r}')
for pid in ids:
    if pid in text.upper(): sys.exit(f'leftover id: {pid}')
open(out, 'w', encoding='utf-8', newline='\n').write(text)
print(out, len(res), 'lines', len(text) // 1024, 'KiB')
