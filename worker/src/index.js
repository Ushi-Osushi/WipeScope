/**
 * WipeScope share API (Cloudflare Worker + D1)
 *
 * POST /api/rooms                      -> { room, key }            create a room (key = write secret)
 * GET  /api/rooms/:room                -> { room, created, title, pulls: [...] }
 * POST /api/rooms/:room/pulls          (header X-Room-Key) body = gzip(JSON pull) -> pull entry
 * GET  /api/rooms/:room/pulls/:id      -> gzip(JSON pull)
 *
 * Mechanic knowledge (ギミック単位の記録, see tools/knowledge.js):
 * POST /api/knowledge                  body = gzip(JSON {v, kind, samples}) for one pull -> { src, records, added }
 *                                      checked field by field and re-written (anything else is dropped)
 * GET  /api/knowledge/export?since=ISO -> { items: [{ src, uploaded, data (base64 gzip) }], next }
 *                                      read by the daily GitHub Action that adds them to the repository
 *
 * Storage: D1 database bound as DB (schema.sql). Free plan, no payment method needed.
 * Rooms are kept forever by default. Set RETENTION_DAYS > 0 to delete rooms not updated for that many days (daily cron).
 */

const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
const MAX_BODY = 1900 * 1024; // D1 row limit is ~2MB; a gzip'd pull is typically 30-100KB
const MAX_PULLS = 400;        // per room

function rid(bytes) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim());
  const any = allowed.includes('*');
  return {
    'Access-Control-Allow-Origin': any ? '*' : (allowed.includes(origin) ? origin : 'null'),
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-Room-Key,X-Pull-Meta',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
function json(obj, status, h) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...h } });
}
const now = () => new Date().toISOString();

// ---- mechanic knowledge ----
const KN_V = 1;
const KN_MAX_BODY = 400 * 1024, KN_MAX_RECORDS = 2000, KN_PER_DAY = 400;
const LABELS = new Set(['MT', 'ST', 'T3', 'H1', 'H2', 'H3', 'D1', 'D2', 'D3', 'D4']);
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
// one record, rebuilt from the fields it may have; null when anything is off (no free text gets through)
function cleanRecord(s, src, zone) {
  if (!s || s.v !== KN_V || s.src !== src || s.z !== zone) return null;
  if (typeof s.id !== 'string' || !/^[0-9A-F]{1,8}$/.test(s.id) || !Number.isInteger(s.n) || s.n < 0 || s.n > 300) return null;
  if (typeof s.day !== 'string' || !/^(\d{4}-\d\d-\d\d)?$/.test(s.day)) return null;
  if (!Array.isArray(s.c) || s.c.length !== 2 || !num(s.c[0], -2000, 2000) || !num(s.c[1], -2000, 2000)) return null;
  if (!Array.isArray(s.lay) || s.lay.length > 600) return null;
  const lay = [];
  for (const r of s.lay) {
    if (!Array.isArray(r) || r.length < 4 || r.length > 6 || typeof r[0] !== 'string' || !/^[cge][0-9A-F]{1,8}$/.test(r[0])) return null;
    if (!Number.isInteger(r[1]) || Math.abs(r[1]) > 300) return null;
    for (let i = 2; i < r.length; i++) if (!num(r[i], -2000, 2000)) return null;
    lay.push(r);
  }
  if (!s.p || typeof s.p !== 'object') return null;
  const p = {};
  for (const [lab, v] of Object.entries(s.p)) {
    if (!LABELS.has(lab) || !Array.isArray(v) || v.length !== 5) return null;
    const [x, y, o, mk, tr] = v;
    if (!num(x, -2000, 2000) || !num(y, -2000, 2000) || !['ok', 'h', 'd'].includes(o)) return null;
    if (typeof mk !== 'string' || !/^[0-9A-Fa-f,]{0,80}$/.test(mk)) return null;
    if (!Array.isArray(tr) || tr.length > 40 || !tr.every((q) => q === null || num(q, -2000, 2000))) return null;
    p[lab] = [x, y, o, mk, tr];
  }
  if (!Object.keys(p).length) return null;
  return { v: KN_V, z: zone, id: s.id, n: s.n, src, day: s.day, c: s.c, lay, p };
}
const gunzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
const gzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };

async function knowledge(req, env, parts, url, h) {
  const db = env.DB;
  // POST /api/knowledge
  if (parts.length === 2 && req.method === 'POST') {
    if (Number(req.headers.get('Content-Length') || 0) > KN_MAX_BODY) return json({ error: 'too large' }, 413, h);
    const body = new Uint8Array(await req.arrayBuffer());
    if (body.byteLength > KN_MAX_BODY || body[0] !== 0x1f || body[1] !== 0x8b) return json({ error: 'body must be gzip' }, 415, h);
    let data;
    try { data = JSON.parse(new TextDecoder().decode(await gunzip(body))); } catch (e) { return json({ error: 'bad json' }, 400, h); }
    if (!data || data.kind !== 'wipescope-knowledge' || data.v !== KN_V || !Array.isArray(data.samples) || !data.samples.length || data.samples.length > KN_MAX_RECORDS) return json({ error: 'bad data' }, 400, h);
    const src = String(data.samples[0].src || ''), zone = String(data.samples[0].z || '');
    if (!/^[0-9A-Fa-f]{1,6}@\d{6,20}$/.test(src) || !/^[0-9A-Fa-f]{1,6}$/.test(zone)) return json({ error: 'bad pull' }, 400, h);
    const samples = [];
    for (const s of data.samples) { const c = cleanRecord(s, src, zone); if (!c) return json({ error: 'bad record' }, 400, h); samples.push(c); }
    // per-sender daily limit (hash of address + day; the address is not stored)
    const day = now().slice(0, 10);
    const who = (await sha256((req.headers.get('CF-Connecting-IP') || 'unknown') + '|' + day)).slice(0, 24);
    const lim = await db.prepare('SELECT n FROM kn_limits WHERE who = ? AND day = ?').bind(who, day).first();
    if (lim && lim.n >= KN_PER_DAY) return json({ error: 'too many uploads today' }, 429, h);
    const out = await gzip(new TextEncoder().encode(JSON.stringify({ v: KN_V, kind: 'wipescope-knowledge', samples })));
    const res = await db.prepare('INSERT OR IGNORE INTO kn_pulls (src, zone, day, uploaded, bytes, records, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(src, zone, samples[0].day || '', now(), out.byteLength, samples.length, out).run();
    await db.prepare('INSERT INTO kn_limits (who, day, n) VALUES (?, ?, 1) ON CONFLICT(who, day) DO UPDATE SET n = n + 1').bind(who, day).run();
    return json({ src, records: samples.length, added: !!(res.meta && res.meta.changes) }, 201, h);
  }
  // GET /api/knowledge/export?since=ISO
  if (parts.length === 3 && parts[2] === 'export' && req.method === 'GET') {
    const since = String(url.searchParams.get('since') || '');
    const { results } = await db.prepare('SELECT src, uploaded, data FROM kn_pulls WHERE uploaded > ? ORDER BY uploaded LIMIT 100').bind(since).all();
    const items = results.map((r) => ({ src: r.src, uploaded: r.uploaded, data: b64(r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : Uint8Array.from(r.data)) }));
    return json({ items, next: items.length ? items[items.length - 1].uploaded : since }, 200, h);
  }
  return json({ error: 'not found' }, 404, h);
}

export default {
  async fetch(req, env) {
    const h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(req.url);
    const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    if (parts[0] === 'api' && parts[1] === 'knowledge') {
      try { return await knowledge(req, env, parts, url, h); } catch (e) { return json({ error: 'server error' }, 500, h); }
    }
    if (parts[0] !== 'api' || parts[1] !== 'rooms') return json({ error: 'not found' }, 404, h);
    const db = env.DB;
    try {
      // POST /api/rooms
      if (parts.length === 2 && req.method === 'POST') {
        let title = '';
        try { title = String(((await req.json()) || {}).title || '').slice(0, 80); } catch (e) { /* no body */ }
        const room = rid(12), key = rid(24), t = now();
        await db.prepare('INSERT INTO rooms (room, key_hash, title, created, updated) VALUES (?, ?, ?, ?, ?)')
          .bind(room, await sha256(key), title, t, t).run();
        return json({ room, key }, 201, h);
      }
      const room = parts[2];
      if (!room || !ID_RE.test(room)) return json({ error: 'bad room' }, 400, h);

      // GET /api/rooms/:room
      if (parts.length === 3 && req.method === 'GET') {
        const r = await db.prepare('SELECT room, title, created, updated FROM rooms WHERE room = ?').bind(room).first();
        if (!r) return json({ error: 'room not found' }, 404, h);
        const { results } = await db.prepare(
          'SELECT id, idx AS "index", uploaded, bytes, start, dur, end_reason AS "end", zone FROM pulls WHERE room = ? ORDER BY idx').bind(room).all();
        return json({ ...r, pulls: results }, 200, h);
      }

      // POST /api/rooms/:room/pulls
      if (parts.length === 4 && parts[3] === 'pulls' && req.method === 'POST') {
        const r = await db.prepare('SELECT key_hash FROM rooms WHERE room = ?').bind(room).first();
        if (!r) return json({ error: 'room not found' }, 404, h);
        const key = req.headers.get('X-Room-Key') || '';
        if (!key || (await sha256(key)) !== r.key_hash) return json({ error: 'forbidden' }, 403, h);
        if (Number(req.headers.get('Content-Length') || 0) > MAX_BODY) return json({ error: 'too large' }, 413, h);
        const body = new Uint8Array(await req.arrayBuffer());
        if (body.byteLength > MAX_BODY || body.byteLength < 20) return json({ error: 'bad size' }, 413, h);
        if (body[0] !== 0x1f || body[1] !== 0x8b) return json({ error: 'body must be gzip' }, 415, h);
        const cnt = await db.prepare('SELECT COUNT(*) AS n FROM pulls WHERE room = ?').bind(room).first();
        if (cnt.n >= MAX_PULLS) return json({ error: 'room is full' }, 409, h);
        let meta = {};
        try { meta = JSON.parse(decodeURIComponent(req.headers.get('X-Pull-Meta') || '%7B%7D')); } catch (e) { meta = {}; }
        const entry = {
          id: rid(9), index: cnt.n + 1, uploaded: now(), bytes: body.byteLength,
          start: String(meta.start || '').slice(0, 32), dur: Number(meta.dur) || 0, end: String(meta.end || '').slice(0, 16),
          zone: String(meta.zone || '').slice(0, 80),
        };
        await db.batch([
          db.prepare('INSERT INTO pulls (room, id, idx, uploaded, bytes, start, dur, end_reason, zone, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(room, entry.id, entry.index, entry.uploaded, entry.bytes, entry.start, entry.dur, entry.end, entry.zone, body),
          db.prepare('UPDATE rooms SET updated = ? WHERE room = ?').bind(entry.uploaded, room),
        ]);
        return json(entry, 201, h);
      }

      // GET /api/rooms/:room/pulls/:id
      if (parts.length === 5 && parts[3] === 'pulls' && req.method === 'GET') {
        const id = parts[4];
        if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return json({ error: 'bad id' }, 400, h);
        const r = await db.prepare('SELECT data FROM pulls WHERE room = ? AND id = ?').bind(room, id).first();
        if (!r) return json({ error: 'not found' }, 404, h);
        const data = r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : Uint8Array.from(r.data);
        return new Response(data, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', ...h } });
      }
      return json({ error: 'not found' }, 404, h);
    } catch (e) {
      return json({ error: 'server error' }, 500, h);
    }
  },

  // daily cleanup of old rooms
  async scheduled(_ev, env) {
    // the knowledge upload counters are only needed for the day they count
    await env.DB.prepare('DELETE FROM kn_limits WHERE day < ?').bind(now().slice(0, 10)).run();
    const days = Number(env.RETENTION_DAYS || 0);
    if (!days || days <= 0) return; // 0 = keep forever
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM pulls WHERE room IN (SELECT room FROM rooms WHERE updated < ?)').bind(cutoff),
      env.DB.prepare('DELETE FROM rooms WHERE updated < ?').bind(cutoff),
    ]);
  },
};
