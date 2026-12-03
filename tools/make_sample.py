"""Cut pulls out of an ACT network log and anonymise them, for a sample anyone can open.

  python3 tools/make_sample.py Network_xxx.log docs/sample.log.gz 22:02:27+93 22:05:48+324 22:26:07+317-20 ...

Each window is the local start time of a pull (HH:MM:SS), + its length in seconds, and optionally - the seconds
to keep before it (default 40).
Keeps: header lines, the instance entry and combatant/party/waymark lines since then, and every line from
40 s before each pull to 20 s after it. Drops chat (00), process/path lines (251) and line types WipeScope
does not read. Party members get made-up names and IDs (pets keep pointing at their owners); worlds become
"Sample". An output name ending in .gz is gzip-compressed.
"""
import gzip, re, sys
from datetime import datetime, timedelta

src, out, wins = sys.argv[1], sys.argv[2], sys.argv[3:]
lines = open(src, encoding='utf-8').read().split('\n')
day = next(l.split('|')[1][:10] for l in lines if l.count('|') > 2)
windows = []
for w in wins:
    # START+LENGTH, optionally -LEAD: seconds kept before the pull (default 40; shorten it when the
    # previous pull ended less than 40 s before, or its end would come out as a pull of its own)
    m = re.fullmatch(r'(\d\d:\d\d:\d\d)\+(\d+(?:\.\d+)?)(?:-(\d+))?', w)
    if not m: sys.exit(f'bad window: {w}')
    t0 = datetime.fromisoformat(f'{day}T{m.group(1)}')
    lead = float(m.group(3) or 40)
    windows.append(((t0 - timedelta(seconds=lead)).isoformat(), (t0 + timedelta(seconds=float(m.group(2)) + 20)).isoformat()))
windows.sort()
ts = lambda l: l.split('|')[1][:19] if l.count('|') > 1 else ''
inside = lambda t: any(a <= t <= b for a, b in windows)

# last zone change before the first window = entering the instance
entry = max(i for i, l in enumerate(lines) if l.startswith('01|') and ts(l) < windows[0][0])
PRE = {'01', '02', '03', '04', '11', '28', '249', '253'}
READ = PRE | {'20', '21', '22', '25', '26', '27', '30', '33', '35', '37', '38', '39', '257', '261', '264'}
kept = [l for l in lines[:entry] if l.split('|')[0] in ('249', '253')]
for l in lines[entry:]:
    t, typ = ts(l), l.split('|')[0]
    if not t or typ not in READ or t > windows[-1][1]: continue
    if not inside(t) and typ not in PRE: continue
    kept.append(l)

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
data = text.encode('utf-8')
if out.endswith('.gz'): data = gzip.compress(data, 9, mtime=0)
open(out, 'wb').write(data)
print(out, len(res), 'lines', len(text) // 1024, 'KiB text,', len(data) // 1024, 'KiB file')
