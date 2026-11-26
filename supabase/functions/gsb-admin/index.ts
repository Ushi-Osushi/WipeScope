// ギミック共有ボード：管理者用の削除処理（Supabase Edge Function）
// 画像ファイル本体はデータベースから直接消せないため、ここでストレージAPIを使って削除する。
// 呼び出し時に管理者ログインのトークンを確認し、正しい場合だけ削除する。
import { createClient } from 'npm:@supabase/supabase-js@2';

const BUCKET = 'backgrounds';
const ROOM_ID = /^[A-Za-z0-9_-]{16,64}$/;
const IMAGE_PATH = /^[A-Za-z0-9_-]{16,64}\/[A-Za-z0-9._-]{1,100}$/;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  let body: { token?: unknown; action?: unknown; roomId?: unknown; paths?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 管理者トークンの確認
  if (typeof body.token !== 'string') return json({ error: 'unauthorized' }, 401);
  const { data: ok, error: verr } = await sb.rpc('gsb_admin_verify', { p_token: body.token });
  if (verr) return json({ error: verr.message }, 500);
  if (!ok) return json({ error: 'unauthorized' }, 401);

  try {
    if (body.action === 'delete_room') {
      const roomId = body.roomId;
      if (typeof roomId !== 'string' || !ROOM_ID.test(roomId)) return json({ error: 'invalid roomId' }, 400);
      // そのルームでアップロードされた画像（roomId/ 以下）をすべて削除
      const { data: files, error: lerr } = await sb.storage.from(BUCKET).list(roomId, { limit: 1000 });
      if (lerr) throw lerr;
      const paths = (files ?? []).map((f) => `${roomId}/${f.name}`);
      if (paths.length) {
        const { error } = await sb.storage.from(BUCKET).remove(paths);
        if (error) throw error;
      }
      const { error: derr } = await sb.rpc('gsb_admin_delete_room', { p_room_id: roomId });
      if (derr) throw derr;
      return json({ ok: true, deletedImages: paths.length });
    }

    if (body.action === 'delete_images') {
      const paths = body.paths;
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100 || !paths.every((p) => typeof p === 'string' && IMAGE_PATH.test(p))) {
        return json({ error: 'invalid paths' }, 400);
      }
      const { error } = await sb.storage.from(BUCKET).remove(paths as string[]);
      if (error) throw error;
      // その画像を背景にしていたルーム・保存データは「背景なし」に戻す
      const { error: derr } = await sb.rpc('gsb_admin_detach_images', { p_paths: paths });
      if (derr) throw derr;
      return json({ ok: true, deletedImages: paths.length });
    }

    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
