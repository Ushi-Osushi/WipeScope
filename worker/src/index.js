/**
 * WipeScope share API (Cloudflare Worker + D1)
 *
 * POST /api/rooms                      -> { room, key }            create a room (key = write secret)
 * GET  /api/rooms/:room                -> { room, created, title, pulls: [...] }
 * POST /api/rooms/:room/pulls          (header X-Room-Key) body = gzip(JSON pull) -> pull entry
 * GET  /api/rooms/:room/pulls/:id      -> gzip(JSON pull)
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

export default {
  async fetch(req, env) {
    const h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const parts = new URL(req.url).pathname.replace(/\/+$/, '').split('/').filter(Boolean);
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
    const days = Number(env.RETENTION_DAYS || 0);
    if (!days || days <= 0) return; // 0 = keep forever
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM pulls WHERE room IN (SELECT room FROM rooms WHERE updated < ?)').bind(cutoff),
      env.DB.prepare('DELETE FROM rooms WHERE updated < ?').bind(cutoff),
    ]);
  },
};
