import { createClient, type SupabaseClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { Backend, BoardObject, Participant, Room, Snapshot, SnapshotSummary } from './types';

const BUCKET = 'backgrounds';

/**
 * Supabase 実装。
 * - 保存：テーブルへの直接アクセスは RLS で禁止し、ルームIDを必須とする RPC 関数経由で読み書き
 * - 同期：Realtime Broadcast（ドラッグ中の座標など）＋ Presence（参加者一覧）
 * - 画像：Storage の公開バケット
 */
export function createSupabaseClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 30 } },
  });
}

export function createSupabaseBackend(sb: SupabaseClient): Backend {

  async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      if (/fetch|network/i.test(error.message)) throw new Error('サーバーに接続できません。通信状態を確認してください');
      throw new Error(`${fn}: ${error.message}`);
    }
    return data as T;
  }

  return {
    mode: 'supabase',

    async createRoom(id, name, objs) {
      await rpc('create_room', { p_id: id, p_name: name, p_objects: objs });
    },

    async loadRoom(id) {
      const data = await rpc<{ room: Room; objects: BoardObject[] } | null>('get_room', { p_id: id });
      if (!data || !data.room) return null;
      return { room: data.room, objects: data.objects ?? [] };
    },

    async updateRoom(id, patch) {
      await rpc('update_room', { p_id: id, p_patch: patch });
    },

    async upsertObjects(roomId, objs) {
      if (objs.length === 0) return;
      await rpc('upsert_objects', { p_room_id: roomId, p_objects: objs });
    },

    async deleteObjects(roomId, ids) {
      if (ids.length === 0) return;
      await rpc('delete_objects', { p_room_id: roomId, p_ids: ids });
    },

    async replaceObjects(roomId, objs) {
      await rpc('replace_objects', { p_room_id: roomId, p_objects: objs });
    },

    async uploadBackground(roomId, file) {
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
      const path = `${roomId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await sb.storage.from(BUCKET).upload(path, file, {
        contentType: file.type,
        cacheControl: '31536000',
        upsert: false,
      });
      if (error) throw new Error(`画像アップロード: ${error.message}`);
      return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    },

    async listSnapshots(roomId) {
      return (await rpc<SnapshotSummary[] | null>('list_snapshots', { p_room_id: roomId })) ?? [];
    },

    async saveSnapshot(roomId, name, data) {
      await rpc('save_snapshot', { p_room_id: roomId, p_name: name, p_data: data });
    },

    async getSnapshot(roomId, id) {
      return await rpc<Snapshot | null>('get_snapshot', { p_room_id: roomId, p_id: id });
    },

    async deleteSnapshot(roomId, id) {
      await rpc('delete_snapshot', { p_room_id: roomId, p_id: id });
    },

    connect(roomId, me, h) {
      let closed = false;
      let myName = me.name;
      const ch: RealtimeChannel = sb.channel(`room:${roomId}`, {
        config: { broadcast: { self: false, ack: false }, presence: { key: me.key } },
      });

      ch.on('broadcast', { event: 'sync' }, ({ payload }) => h.onEvent(payload));
      ch.on('presence', { event: 'sync' }, () => {
        const state = ch.presenceState<{ name: string }>();
        const list: Participant[] = Object.entries(state).map(([key, metas]) => ({
          key,
          name: metas[0]?.name ?? '?',
        }));
        h.onPresence(list);
      });

      h.onStatus('connecting');
      ch.subscribe((status) => {
        if (closed) return;
        if (status === 'SUBSCRIBED') {
          h.onStatus('online');
          void ch.track({ name: myName });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          h.onStatus('offline');
        }
      });

      return {
        send(e) {
          if (closed) return;
          void ch.send({ type: 'broadcast', event: 'sync', payload: e });
        },
        updateMe(name) {
          myName = name;
          void ch.track({ name });
        },
        close() {
          closed = true;
          void sb.removeChannel(ch);
        },
      };
    },
  };
}
