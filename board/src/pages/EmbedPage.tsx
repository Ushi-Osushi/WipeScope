import { useEffect, useState } from 'react';
import { backend } from '../lib/backend';
import { MAX_OBJECTS, normalizeObject } from '../lib/defaults';
import type { BoardObject, ObjType } from '../lib/types';
import { RoomPage } from './RoomPage';

/**
 * WipeScope の「ボード」タブに埋め込んだときの画面。
 * WipeScope（親ページ）から postMessage で届いた盤面（リプレイのある時点の状況）を、
 * このブラウザの中のルームとして作ってから表示する。
 *
 * 受け取るメッセージ（送り元は同じオリジンのみ）:
 *   { type: 'wipescope:board', roomId, name, objects: BoardObject[], bg: { url, w, h } | null, replace: boolean }
 *   replace = false: そのトライのルームがすでにあれば、編集した内容をそのまま表示する
 *   replace = true : 届いた内容で作り直す
 * 準備ができたら親に { type: 'wipescope:board-ready' } を送る。
 */
interface Seed {
  type: 'wipescope:board';
  roomId: string;
  name: string;
  objects: BoardObject[];
  bg: { url: string; w: number; h: number } | null;
  replace: boolean;
}

const TYPES: ObjType[] = ['player', 'aoe', 'enemy', 'drawing', 'waymark'];
const isSeed = (m: unknown): m is Seed =>
  !!m && typeof m === 'object' && (m as Seed).type === 'wipescope:board' &&
  typeof (m as Seed).roomId === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test((m as Seed).roomId) && Array.isArray((m as Seed).objects);

export function EmbedPage() {
  const [room, setRoom] = useState<{ id: string; v: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !isSeed(e.data)) return;
      const m = e.data;
      try {
        const objects = m.objects
          .filter((o) => o && typeof o.id === 'string' && TYPES.includes(o.type))
          .slice(0, MAX_OBJECTS)
          .map((o) => normalizeObject(o));
        const name = String(m.name || 'WipeScope').slice(0, 60);
        const exists = await backend.loadRoom(m.roomId);
        if (!exists) await backend.createRoom(m.roomId, name, objects);
        else if (m.replace) await backend.replaceObjects(m.roomId, objects);
        if (!exists || m.replace) {
          await backend.updateRoom(m.roomId, {
            name,
            bgUrl: m.bg?.url ?? null,
            bgWidth: m.bg?.w ?? null,
            bgHeight: m.bg?.h ?? null,
            title: null,
          });
        }
        setError(null);
        setRoom((r) => ({ id: m.roomId, v: (r?.v ?? 0) + 1 }));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    };
    window.addEventListener('message', onMessage);
    window.parent?.postMessage({ type: 'wipescope:board-ready' }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  if (error) return <div className="center-message"><p>盤面を作れませんでした。</p><p className="muted small">{error}</p></div>;
  if (!room) return <div className="center-message"><p className="muted">WipeScope でトライを選ぶと、ここに盤面が表示されます。</p></div>;
  return <RoomPage key={`${room.id}:${room.v}`} roomId={room.id} embed />;
}
