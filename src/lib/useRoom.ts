import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backend } from './backend';
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_OBJECTS, defaultPlayers, normalizeObject, ringPosition } from './defaults';
import type { BoardObject, ConnStatus, Connection, Participant, Room, RoomPatch, SyncEvent } from './types';
import { errorMessage, shortId } from './util';

/** ドラッグ中の座標を他の参加者へ送る間隔（ms）。小さいほど滑らかだが通信量が増える */
const MOVE_SEND_INTERVAL = 50;
/** 名前・色などの変更を保存するまでの待ち時間（ms） */
const PERSIST_DEBOUNCE = 400;

export type LoadState = 'loading' | 'ready' | 'notfound' | 'error';
export type ResetMode = 'positions' | 'initial' | 'clear';

/**
 * ルームの状態管理と同期処理をまとめたフック。
 * 方針：操作はまず手元の画面に反映 → 他の参加者へ送信 → サーバーへ保存（後勝ち）
 */
export function useRoom(roomId: string, myName: string | null, onError: (msg: string) => void) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [objects, setObjectsState] = useState<BoardObject[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [remoteDragIds, setRemoteDragIds] = useState<Set<string>>(new Set());

  const objsRef = useRef<BoardObject[]>([]);
  const roomRef = useRef<Room | null>(null);
  const connRef = useRef<Connection | null>(null);
  const draggingRef = useRef<string | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const myKey = useMemo(() => shortId(), []);

  const setObjects = useCallback((fn: (prev: BoardObject[]) => BoardObject[]) => {
    objsRef.current = fn(objsRef.current);
    setObjectsState(objsRef.current);
  }, []);
  const patchRoomLocal = useCallback((patch: RoomPatch) => {
    if (!roomRef.current) return;
    roomRef.current = { ...roomRef.current, ...patch };
    setRoom(roomRef.current);
  }, []);

  // ---- 保存処理：順序が入れ替わらないよう直列に実行する ----
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback(
    (label: string, op: () => Promise<void>) => {
      queueRef.current = queueRef.current.then(op).catch((e) => {
        onErrorRef.current(`${label}に失敗しました：${errorMessage(e)}`);
      });
      return queueRef.current;
    },
    [],
  );

  const pendingPersist = useRef(new Set<string>());
  const persistTimer = useRef<number | undefined>();
  const flushPersist = useCallback(() => {
    clearTimeout(persistTimer.current);
    if (pendingPersist.current.size === 0) return;
    const ids = [...pendingPersist.current];
    pendingPersist.current.clear();
    const objs = objsRef.current.filter((o) => ids.includes(o.id));
    void enqueue('保存', () => backend.upsertObjects(roomId, objs));
  }, [enqueue, roomId]);
  const schedulePersist = useCallback(
    (ids: string[], delay = PERSIST_DEBOUNCE) => {
      ids.forEach((id) => pendingPersist.current.add(id));
      clearTimeout(persistTimer.current);
      persistTimer.current = window.setTimeout(flushPersist, delay);
    },
    [flushPersist],
  );

  // ---- 読み込み ----
  const reload = useCallback(async () => {
    const data = await backend.loadRoom(roomId);
    if (!data) return false;
    roomRef.current = data.room;
    setRoom(data.room);
    const dragging = draggingRef.current;
    setObjects((prev) => {
      const mine = dragging ? prev.find((o) => o.id === dragging) : undefined;
      return data.objects.map((o) => (mine && o.id === mine.id ? mine : normalizeObject(o)));
    });
    // 古い形式の扇を変換したものは保存し直す
    const converted = data.objects.filter((o) => o.type === 'aoe' && o.props?.shape === 'fan' && o.props?.fanV !== 2).map((o) => o.id);
    if (converted.length) schedulePersist(converted, 0);
    return true;
  }, [roomId, setObjects, schedulePersist]);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    reload()
      .then((ok) => !cancelled && setLoadState(ok ? 'ready' : 'notfound'))
      .catch((e) => {
        if (cancelled) return;
        setLoadError(errorMessage(e));
        setLoadState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  // ---- 受信 ----
  const remoteTimers = useRef(new Map<string, number>());
  const markRemoteDrag = useCallback((id: string) => {
    setRemoteDragIds((s) => (s.has(id) ? s : new Set(s).add(id)));
    clearTimeout(remoteTimers.current.get(id));
    remoteTimers.current.set(
      id,
      window.setTimeout(() => {
        setRemoteDragIds((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
      }, 400),
    );
  }, []);

  const handleEvent = useCallback(
    (e: SyncEvent) => {
      switch (e.t) {
        case 'patch':
          if (draggingRef.current === e.id) return; // 自分が操作中のオブジェクトは自分優先
          if ('x' in e.patch || 'y' in e.patch) markRemoteDrag(e.id);
          setObjects((prev) => prev.map((o) => (o.id === e.id ? { ...o, ...e.patch } : o)));
          break;
        case 'upsert':
          setObjects((prev) => {
            const next = [...prev];
            for (const o of e.objs) {
              if (draggingRef.current === o.id) continue;
              const i = next.findIndex((x) => x.id === o.id);
              if (i >= 0) next[i] = o;
              else next.push(o);
            }
            return next;
          });
          break;
        case 'delete':
          if (draggingRef.current && e.ids.includes(draggingRef.current)) draggingRef.current = null;
          setObjects((prev) => prev.filter((o) => !e.ids.includes(o.id)));
          break;
        case 'replace':
          draggingRef.current = null;
          setObjects(() => e.objs);
          break;
        case 'room':
          patchRoomLocal(e.patch);
          break;
        case 'reload':
          draggingRef.current = null;
          reload().catch((err) => onErrorRef.current(`再読み込みに失敗しました：${errorMessage(err)}`));
          break;
      }
    },
    [markRemoteDrag, patchRoomLocal, reload, setObjects],
  );

  // ---- 接続 ----
  const ready = loadState === 'ready';
  const hasName = !!myName;
  const nameRef = useRef(myName);
  nameRef.current = myName;
  useEffect(() => {
    if (!ready || !hasName) return;
    let wasOffline = false;
    const conn = backend.connect(roomId, { key: myKey, name: nameRef.current ?? '' }, {
      onEvent: handleEvent,
      onPresence: setParticipants,
      onStatus: (s) => {
        setStatus(s);
        if (s === 'offline') wasOffline = true;
        if (s === 'online' && wasOffline) {
          wasOffline = false;
          // 切断中に起きた変更を取り込む
          reload().catch((err) => onErrorRef.current(`再読み込みに失敗しました：${errorMessage(err)}`));
        }
      },
    });
    connRef.current = conn;
    return () => {
      conn.close();
      connRef.current = null;
    };
  }, [ready, hasName, roomId, myKey, handleEvent, reload]);

  useEffect(() => {
    if (myName) connRef.current?.updateMe(myName);
  }, [myName]);

  // ページを閉じる前に未保存の変更を送る
  useEffect(() => {
    const h = () => flushPersist();
    window.addEventListener('pagehide', h);
    return () => window.removeEventListener('pagehide', h);
  }, [flushPersist]);

  const send = (e: SyncEvent) => connRef.current?.send(e);

  // ---- ドラッグ中の連続更新（移動・拡大縮小・回転） ----
  const pendingLive = useRef(new Map<string, Partial<BoardObject>>());
  const liveTimer = useRef<number | undefined>();
  const lastLiveSent = useRef(0);
  const sendLive = useCallback(() => {
    liveTimer.current = undefined;
    lastLiveSent.current = performance.now();
    for (const [id, patch] of pendingLive.current) connRef.current?.send({ t: 'patch', id, patch });
    pendingLive.current.clear();
  }, []);

  /** ドラッグ中に呼ぶ。手元にはすぐ反映し、他の参加者へは間引いて送る */
  const liveUpdate = useCallback(
    (id: string, patch: Partial<BoardObject>) => {
      draggingRef.current = id;
      setObjects((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
      pendingLive.current.set(id, { ...pendingLive.current.get(id), ...patch });
      if (liveTimer.current === undefined) {
        const wait = Math.max(0, MOVE_SEND_INTERVAL - (performance.now() - lastLiveSent.current));
        liveTimer.current = window.setTimeout(sendLive, wait);
      }
    },
    [sendLive, setObjects],
  );

  /** ドラッグ終了時に呼ぶ。最終的な位置・大きさを送って保存する */
  const endLive = useCallback(
    (id: string) => {
      draggingRef.current = null;
      const pending = pendingLive.current.get(id); // まだ送っていない変更（扇の角度など）も含めて送る
      pendingLive.current.delete(id);
      const o = objsRef.current.find((x) => x.id === id);
      if (!o) return;
      send({ t: 'patch', id, patch: { ...pending, x: o.x, y: o.y, w: o.w, h: o.h, rotation: o.rotation } });
      schedulePersist([id], 0);
    },
    [schedulePersist],
  );

  const moveObject = useCallback((id: string, x: number, y: number) => liveUpdate(id, { x, y }), [liveUpdate]);

  // ---- 編集 ----
  const updateObject = useCallback(
    (id: string, patch: Partial<BoardObject>) => {
      setObjects((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
      if (!objsRef.current.some((o) => o.id === id)) return;
      send({ t: 'patch', id, patch });
      schedulePersist([id]);
    },
    [schedulePersist, setObjects],
  );

  const addObjects = useCallback(
    (objs: BoardObject[]) => {
      if (objsRef.current.length + objs.length > MAX_OBJECTS) {
        onErrorRef.current(`オブジェクトは最大${MAX_OBJECTS}個までです`);
        return false;
      }
      setObjects((prev) => [...prev, ...objs]);
      send({ t: 'upsert', objs });
      schedulePersist(objs.map((o) => o.id), 0);
      return true;
    },
    [schedulePersist, setObjects],
  );

  const deleteObjects = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      ids.forEach((id) => pendingPersist.current.delete(id));
      setObjects((prev) => prev.filter((o) => !ids.includes(o.id)));
      send({ t: 'delete', ids });
      void enqueue('削除', () => backend.deleteObjects(roomId, ids));
    },
    [enqueue, roomId, setObjects],
  );

  const resetBoard = useCallback(
    (mode: ResetMode) => {
      let next: BoardObject[];
      if (mode === 'clear') next = [];
      else if (mode === 'initial') next = defaultPlayers();
      else {
        const players = objsRef.current.filter((o) => o.type === 'player' && !o.locked); // ロック中は動かさない
        const n = Math.max(players.length, 1);
        const pos = new Map(players.map((p, i) => [p.id, ringPosition(i, n)]));
        next = objsRef.current.map((o) => (pos.has(o.id) ? { ...o, ...pos.get(o.id)! } : o));
      }
      draggingRef.current = null;
      pendingPersist.current.clear();
      setObjects(() => next);
      send({ t: 'replace', objs: next });
      void enqueue('リセット', () => backend.replaceObjects(roomId, next));
      if (mode !== 'positions' && roomRef.current?.title) updateRoomRef.current?.({ title: null });
    },
    [enqueue, roomId, setObjects],
  );

  // ---- ルーム情報 ----
  const updateRoom = useCallback(
    (patch: RoomPatch, label = '設定の保存') => {
      patchRoomLocal(patch);
      send({ t: 'room', patch });
      return enqueue(label, () => backend.updateRoom(roomId, patch));
    },
    [enqueue, patchRoomLocal, roomId],
  );
  const updateRoomRef = useRef<typeof updateRoom>();
  updateRoomRef.current = updateRoom;

  // ---- 保存データ（名前を付けて保存・読み込み） ----
  const listSnapshots = useCallback(() => backend.listSnapshots(roomId), [roomId]);
  const deleteSnapshot = useCallback((id: string) => backend.deleteSnapshot(roomId, id), [roomId]);

  /** 今の背景画像とオブジェクトを名前を付けて保存（同じ名前は上書き） */
  const saveSnapshot = useCallback(
    async (name: string) => {
      const r = roomRef.current;
      if (!r) return;
      await backend.saveSnapshot(roomId, name, {
        bgUrl: r.bgUrl,
        bgWidth: r.bgWidth,
        bgHeight: r.bgHeight,
        objects: objsRef.current,
      });
      await updateRoom({ title: name }, 'タイトルの保存');
    },
    [roomId, updateRoom],
  );

  /** 保存データを盤面に読み込む（参加者全員の画面が切り替わる） */
  const restoreSnapshot = useCallback(
    async (id: string) => {
      const snap = await backend.getSnapshot(roomId, id);
      if (!snap) throw new Error('保存データが見つかりません（削除された可能性があります）');
      const objs = snap.objects.map((o) => normalizeObject(o));
      const patch: RoomPatch = { bgUrl: snap.bgUrl, bgWidth: snap.bgWidth, bgHeight: snap.bgHeight, title: snap.name };
      draggingRef.current = null;
      pendingPersist.current.clear();
      setObjects(() => objs);
      patchRoomLocal(patch);
      await enqueue('保存データの読み込み', async () => {
        await backend.replaceObjects(roomId, objs);
        await backend.updateRoom(roomId, patch);
      });
      send({ t: 'reload' }); // 他の参加者には保存後の最新状態を読み直してもらう
    },
    [enqueue, patchRoomLocal, roomId, setObjects],
  );

  const setBackground = useCallback(
    async (file: File) => {
      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) throw new Error('PNG・JPEG・WebP形式の画像を選んでください');
      if (file.size > MAX_IMAGE_BYTES) throw new Error(`画像サイズは${MAX_IMAGE_BYTES / 1024 / 1024}MB以下にしてください`);
      const { width, height } = await imageSize(file);
      const url = await backend.uploadBackground(roomId, file);
      await updateRoom({ bgUrl: url, bgWidth: width, bgHeight: height }, '背景画像の保存');
    },
    [roomId, updateRoom],
  );

  return {
    loadState,
    loadError,
    room,
    objects,
    participants,
    status,
    myKey,
    remoteDragIds,
    moveObject,
    liveUpdate,
    endLive,
    updateObject,
    addObjects,
    deleteObjects,
    resetBoard,
    updateRoom,
    setBackground,
    listSnapshots,
    saveSnapshot,
    restoreSnapshot,
    deleteSnapshot,
  };
}

function imageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) reject(new Error('画像サイズを取得できませんでした'));
      else resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('画像を読み込めませんでした（ファイルが壊れている可能性があります）'));
    };
    img.src = url;
  });
}
