#!/usr/bin/env node
// WipeScope mechanic knowledge (ギミック単位のナレッジ).
//
//   node tools/knowledge.js add Network_xxx.log [...]   records from ACT network logs → knowledge/<file>.json.gz
//   node tools/knowledge.js build                       knowledge/*.json.gz → docs/knowledge/ (what the site loads)
//   node tools/knowledge.js sync                        records sent to the share server since last time → knowledge/,
//                                                       then build (run daily by .github/workflows/knowledge.yml)
//
// knowledge/ keeps one file per contribution: logs added with `add`, and files exported from the app
// (アドバイス → ナレッジを書き出す). A record holds no names, character IDs or chat: per mechanic resolution, the
// layout of enemy AoEs / casts / adds and, per position label (MT…D4), the position, outcome, head markers and
// path. Players get position labels automatically here (MT = the tank hit most by auto-attacks, and so on).
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const WS = require(path.join(ROOT, 'src', 'core.js'));
const SRC_DIR = path.join(ROOT, 'knowledge'), OUT_DIR = path.join(ROOT, 'docs', 'knowledge');
const PER_MECH = 300; // records kept per mechanic resolution (newest first)

function loadDb() {
  const db = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'fru.json'), 'utf8'));
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'shapes.json'), 'utf8'));
  const shapes = {};
  for (const [k, v] of Object.entries(raw)) shapes[k] = { ct: v[0], r: v[1], w: v[2], fan: v[3] || null, dt: v[4] || 0 };
  for (const [k, v] of Object.entries(db.shapes || {})) shapes[k] = Object.assign({ dt: shapes[k] ? shapes[k].dt : 0 }, v);
  WS.configure({ mitIds: JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'mit_ids.json'), 'utf8')) });
  return { db, shapes };
}

function add(files) {
  const { db, shapes } = loadDb();
  fs.mkdirSync(SRC_DIR, { recursive: true });
  for (const f of files) {
    const pulls = [];
    const parser = new WS.Parser({ onPull: (p) => pulls.push(p) });
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) parser.feed(line);
    pulls.forEach((p) => WS.backfill(p));
    const stats = WS.buildStats(pulls);
    const samples = [];
    for (const p of pulls) {
      const an = WS.analyze(p, db, stats);
      samples.push(...WS.mechSamples(p, an, WS.autoPositions(p, an), shapes));
    }
    if (!samples.length) { console.log(f, ': no records'); continue; }
    const body = JSON.stringify({ v: WS.KN_V, kind: 'wipescope-knowledge', samples });
    const name = `${(samples[0].day || 'log').replace(/-/g, '')}-${crypto.createHash('sha1').update(body).digest('hex').slice(0, 8)}.json.gz`;
    fs.writeFileSync(path.join(SRC_DIR, name), zlib.gzipSync(body, { level: 9 }));
    console.log(f, '→ knowledge/' + name, `${pulls.length} pulls, ${samples.length} records`);
  }
}

function build() {
  const byKey = new Map();
  for (const f of fs.readdirSync(SRC_DIR).filter((x) => x.endsWith('.json.gz') || (x.endsWith('.json') && x !== 'sync.json')).sort()) {
    const buf = fs.readFileSync(path.join(SRC_DIR, f));
    const data = JSON.parse((f.endsWith('.gz') ? zlib.gunzipSync(buf) : buf).toString('utf8'));
    if (data.kind !== 'wipescope-knowledge' || data.v !== WS.KN_V) { console.log('skip', f); continue; }
    for (const s of data.samples) {
      if (!s || s.v !== WS.KN_V || !s.z || !s.id || typeof s.p !== 'object') continue;
      byKey.set(`${s.src}|${s.id}|${s.n}`, s); // the same pull added twice counts once
    }
  }
  // per zone, newest first, at most PER_MECH records per mechanic resolution
  const zones = {};
  for (const s of byKey.values()) (zones[s.z] = zones[s.z] || []).push(s);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const f of fs.readdirSync(OUT_DIR)) fs.unlinkSync(path.join(OUT_DIR, f));
  const index = { v: WS.KN_V, built: new Date().toISOString().slice(0, 10), zones: {} };
  for (const [z, list] of Object.entries(zones)) {
    list.sort((a, b) => (b.src > a.src ? 1 : -1));
    const count = new Map(), kept = [];
    for (const s of list) { const k = `${s.id}|${s.n}`; const c = count.get(k) || 0; if (c < PER_MECH) { kept.push(s); count.set(k, c + 1); } }
    const file = `${z}.json.gz`;
    fs.writeFileSync(path.join(OUT_DIR, file), zlib.gzipSync(JSON.stringify(kept), { level: 9 }));
    index.zones[z] = { file, records: kept.length, pulls: new Set(kept.map((s) => s.src)).size, days: [...new Set(kept.map((s) => s.day))].sort() };
  }
  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 1));
  console.log('docs/knowledge:', JSON.stringify(index.zones));
}

// records the site sent to the share server (POST /api/knowledge), fetched in order of arrival
async function sync() {
  let api = process.env.WIPESCOPE_API || '';
  if (!api) { try { api = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'config.json'), 'utf8')).apiBase || ''; } catch (e) { /* none */ } }
  if (!api) { console.log('no share server configured (data/config.json apiBase): nothing to sync'); return; }
  const stateFile = path.join(SRC_DIR, 'sync.json');
  const st = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { since: '' };
  const samples = [];
  let since = st.since, pulls = 0;
  for (;;) {
    const r = await fetch(`${api.replace(/\/$/, '')}/api/knowledge/export?since=${encodeURIComponent(since)}`);
    if (!r.ok) throw new Error('export failed: ' + r.status);
    const page = await r.json();
    for (const it of page.items) {
      const data = JSON.parse(zlib.gunzipSync(Buffer.from(it.data, 'base64')).toString('utf8'));
      if (data.kind === 'wipescope-knowledge' && data.v === WS.KN_V) { samples.push(...data.samples); pulls++; }
    }
    if (!page.items.length || page.next === since) break;
    since = page.next;
  }
  if (samples.length) {
    fs.mkdirSync(SRC_DIR, { recursive: true });
    const body = JSON.stringify({ v: WS.KN_V, kind: 'wipescope-knowledge', samples });
    const name = `auto-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.createHash('sha1').update(body).digest('hex').slice(0, 8)}.json.gz`;
    fs.writeFileSync(path.join(SRC_DIR, name), zlib.gzipSync(body, { level: 9 }));
    console.log(`knowledge/${name}: ${pulls} pulls, ${samples.length} records`);
  } else console.log('no new records');
  fs.writeFileSync(stateFile, JSON.stringify({ since }, null, 1) + '\n');
  if (samples.length) build();
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'add' && args.length) add(args);
else if (cmd === 'build') build();
else if (cmd === 'sync') sync().catch((e) => { console.error(e.message); process.exit(1); });
else { console.log('usage: node tools/knowledge.js add <log>... | build | sync'); process.exit(1); }
