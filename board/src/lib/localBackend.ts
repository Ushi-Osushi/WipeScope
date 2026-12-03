import { MAX_SNAPSHOTS } from './defaults';
import type { Backend, BoardObject, Participant, Room, Snapshot } from './types';
import { shortId } from './util';

/**
 * ローカルデモモード（Supabase未設定時）。
 * データは localStorage、同期は BroadcastChannel で「同じブラウザのタブ間」だけで行う。
 * 動作確認用であり、他のPCとは共有できない。
 */
type Stored = { room: Room; objects: BoardObject[]; snapshots?: (Snapshot & { updatedAt: string })[] };
const key = (id: string) => `gsb:room:${id}`;

function read(id: string): Stored | null {
  const raw = localStorage.getItem(key(id));
  return raw ? (JSON.parse(raw) as Stored) : null;
}
function write(id: string, s: Stored) {
  try {
    localStorage.setItem(key(id), JSON.stringify(s));
  } catch {
    throw new Error('ブラウザの保存容量を超えました（デモモードでは大きな画像を保存できません）');
  }
}
function mutate(id: string, fn: (s: Stored) => void) {
  const s = read(id);
  if (!s) throw new Error('ルームが見つかりません');
  fn(s);
  write(id, s);
}

export function createLocalBackend(): Backend {
  return {
    mode: 'local',

    async createRoom(id, name, objs) {
      write(id, {
        room: { id, name, bgUrl: null, bgWidth: null, bgHeight: null, title: null, createdAt: new Date().toISOString() },
        objects: objs,
      });
    },

    async loadRoom(id) {
      const s = read(id);
      return s ? { room: s.room, objects: s.objects } : null;
    },

    async listSnapshots(roomId) {
      const s = read(roomId);
      return (s?.snapshots ?? [])
        .map((x) => ({ id: x.id, name: x.name, updatedAt: x.updatedAt, count: x.objects.length, hasBg: !!x.bgUrl }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async saveSnapshot(roomId, name, data) {
      mutate(roomId, (s) => {
        const list = (s.snapshots ??= []);
        const i = list.findIndex((x) => x.name === name);
        const item = { id: i >= 0 ? list[i].id : shortId(), name, ...data, updatedAt: new Date().toISOString() };
        if (i >= 0) list[i] = item;
        else {
          if (list.length >= MAX_SNAPSHOTS) throw new Error(`保存できるのは${MAX_SNAPSHOTS}件までです`);
          list.push(item);
        }
      });
    },

    async getSnapshot(roomId, id) {
      return read(roomId)?.snapshots?.find((x) => x.id === id) ?? null;
    },

    async deleteSnapshot(roomId, id) {
      mutate(roomId, (s) => {
        s.snapshots = (s.snapshots ?? []).filter((x) => x.id !== id);
      });
    },

    async updateRoom(id, patch) {
      mutate(id, (s) => Object.assign(s.room, patch));
    },

    async upsertObjects(roomId, objs) {
      mutate(roomId, (s) => {
        for (const o of objs) {
          const i = s.objects.findIndex((x) => x.id === o.id);
          if (i >= 0) s.objects[i] = o;
          else s.objects.push(o);
        }
      });
    },

    async deleteObjects(roomId, ids) {
      mutate(roomId, (s) => {
        s.objects = s.objects.filter((o) => !ids.includes(o.id));
      });
    },

    async replaceObjects(roomId, objs) {
      mutate(roomId, (s) => {
        s.objects = objs;
      });
    },

    async uploadBackground(_roomId, file) {
      return await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
        r.readAsDataURL(file);
      });
    },

    connect(roomId, me, h) {
      const bc = new BroadcastChannel(`gsb:${roomId}`);
      const peers = new Map<string, { name: string; ts: number }>();
      let myName = me.name;

      const emitPresence = () => {
        const now = Date.now();
        for (const [k, v] of peers) if (now - v.ts > 6000) peers.delete(k);
        const list: Participant[] = [{ key: me.key, name: myName }, ...[...peers].map(([k, v]) => ({ key: k, name: v.name }))];
        h.onPresence(list);
      };
      const ping = () => bc.postMessage({ kind: 'presence', key: me.key, name: myName });

      bc.onmessage = (ev) => {
        const m = ev.data;
        if (m.kind === 'sync') h.onEvent(m.e);
        else if (m.kind === 'presence') {
          const isNew = !peers.has(m.key);
          peers.set(m.key, { name: m.name, ts: Date.now() });
          if (isNew) ping();
          emitPresence();
        } else if (m.kind === 'bye') {
          peers.delete(m.key);
          emitPresence();
        }
      };

      h.onStatus('online');
      ping();
      emitPresence();
      const timer = window.setInterval(() => {
        ping();
        emitPresence();
      }, 2000);

      return {
        send(e) {
          bc.postMessage({ kind: 'sync', e });
        },
        updateMe(name) {
          myName = name;
          ping();
          emitPresence();
        },
        close() {
          clearInterval(timer);
          bc.postMessage({ kind: 'bye', key: me.key });
          bc.close();
        },
      };
    },
  };
}
