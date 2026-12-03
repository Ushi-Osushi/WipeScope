import { href } from '../lib/router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Board, W, boardSize, rotatePatch } from '../components/Board';
import { ConfirmDialog, Modal, Toasts, useToasts } from '../components/ui';
import { backend } from '../lib/backend';
import { MAX_DRAW_POINTS, PALETTE, SHAPE_OPTIONS, TYPE_OPTIONS, WAYMARKS, baseObject, convertType } from '../lib/defaults';
import type { AoeShape, BoardObject, ObjType, SnapshotSummary } from '../lib/types';
import { useRoom, type ResetMode } from '../lib/useRoom';
import { clamp01, errorMessage, loadDisplayName, saveDisplayName, shortId } from '../lib/util';

const WAYMARK_POS: Record<string, { x: number; y: number }> = {
  A: { x: 0.5, y: 0.2 }, B: { x: 0.8, y: 0.5 }, C: { x: 0.5, y: 0.8 }, D: { x: 0.2, y: 0.5 },
  '1': { x: 0.71, y: 0.29 }, '2': { x: 0.71, y: 0.71 }, '3': { x: 0.29, y: 0.71 }, '4': { x: 0.29, y: 0.29 },
};

const RESET_TEXT: Record<ResetMode, { title: string; message: string; label: string }> = {
  positions: { title: '駒の位置をリセット', message: 'プレイヤー駒を中央の円形配置に戻します。名前・色・マーカーはそのままです（ロック中の駒は動かしません）。', label: 'リセット' },
  initial: { title: '初期状態に戻す', message: 'ロック中を含む盤面のオブジェクトをすべて消して、MT〜D4の初期配置に戻します。参加者全員の画面に反映されます。', label: '初期状態に戻す' },
  clear: { title: 'すべて削除', message: 'ロック中を含む盤面上のオブジェクトをすべて削除します。参加者全員の画面に反映されます。', label: 'すべて削除' },
};

/** embed = WipeScope の「ボード」タブの中で表示（共有・参加者表示なし、最初から編集できる） */
/** 「動かせるもの」の切り替え（種類ごと） */
const MOVE_KINDS: { type: ObjType; label: string; title: string }[] = [
  { type: 'player', label: 'プレイヤー', title: 'プレイヤーの駒（ペットを含む）' },
  { type: 'aoe', label: '範囲', title: '攻撃範囲や、設置した回復・軽減の範囲' },
  { type: 'enemy', label: '敵', title: 'BOSS・敵' },
  { type: 'waymark', label: 'マーカー', title: 'フィールドマーカー' },
  { type: 'drawing', label: '手書き・線', title: 'フリーハンドの線・テザー' },
];
const ALL_MOVABLE: Record<ObjType, boolean> = { player: true, aoe: true, enemy: true, waymark: true, drawing: true };
// WipeScope 内では、最初はプレイヤーだけ動かせる（範囲や敵を誤ってつかまないように）。
// トライを切り替えても、このページを開いている間は切り替えた状態を引き継ぐ
let embedMovable: Record<ObjType, boolean> = { player: true, aoe: false, enemy: false, waymark: false, drawing: false };

export function RoomPage({ roomId, embed = false }: { roomId: string; embed?: boolean }) {
  const { toasts, push } = useToasts();
  const [myName, setMyName] = useState<string | null>(() => loadDisplayName() || (embed ? '自分' : null));
  const onError = useCallback((m: string) => push(m, 'error'), [push]);
  const r = useRoom(roomId, myName, onError);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(!embed);
  const [movable, setMovableState] = useState<Record<ObjType, boolean>>(() => (embed ? embedMovable : ALL_MOVABLE));
  const setMovable = useCallback((fn: (m: Record<ObjType, boolean>) => Record<ObjType, boolean>) => {
    setMovableState((m) => {
      const n = fn(m);
      if (embed) embedMovable = n;
      return n;
    });
  }, [embed]);
  /** 追加したり種類を変えたりしたものは、その場で動かせるようにする */
  const allowMove = useCallback((type: ObjType) => setMovable((m) => (m[type] ? m : { ...m, [type]: true })), [setMovable]); // 初期状態は誤操作防止のため「閲覧のみ」（WipeScope 内では最初から編集できる）
  const [confirmReset, setConfirmReset] = useState<ResetMode | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [uploading, setUploading] = useState(false);
  const isNarrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
  const [panelOpen, setPanelOpen] = useState(true);
  const [leftOpen, setLeftOpen] = useState(!isNarrow && !embed); // スマホと WipeScope 内では盤面を広く見せるため左メニューは閉じておく
  const [saveOpen, setSaveOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /** フリーハンドの描きかけの線（確定前は自分の画面にだけ表示） */
  const [draft, setDraft] = useState<{ id: string; strokes: [number, number][][] }>({ id: '', strokes: [] });

  const selected = r.objects.find((o) => o.id === selectedId) ?? null;
  // 動かせない種類にしたら、選択も外す
  useEffect(() => {
    if (selected && !movable[selected.type]) setSelectedId(null);
  }, [selected, movable]);
  const drawTarget =
    selected && selected.type === 'drawing' && (selected.props.paths ?? []).length === 0 && !readOnly && !selected.locked ? selected : null;
  const draftStrokes = drawTarget && draft.id === drawTarget.id ? draft.strokes : [];

  useEffect(() => {
    if (r.room) document.title = `${r.room.name} - ギミック共有ボード`;
  }, [r.room]);

  // コピー用（Ctrl+C で覚えておき、Ctrl+V で貼り付け）
  const clipboardRef = useRef<{ obj: BoardObject; count: number } | null>(null);
  const duplicateRef = useRef<((src: BoardObject, offset?: number) => void) | null>(null);

  // Delete / Backspace で削除、Esc で選択解除、Ctrl+C / Ctrl+V / Ctrl+D でコピー
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const sel = r.objects.find((o) => o.id === selectedId);
      if (mod && !e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'c' && sel) {
          clipboardRef.current = { obj: sel, count: 0 };
          push('コピーしました（Ctrl+V で貼り付け）');
          return;
        }
        if (k === 'v' && clipboardRef.current && !readOnly) {
          e.preventDefault();
          const c = clipboardRef.current;
          c.count += 1;
          duplicateRef.current?.(c.obj, 0.03 * c.count);
          return;
        }
        if (k === 'd' && sel && !readOnly) {
          e.preventDefault(); // ブラウザのブックマーク追加を止める
          duplicateRef.current?.(sel);
          return;
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !readOnly) {
        e.preventDefault();
        if (r.objects.find((o) => o.id === selectedId)?.locked) {
          push('ロック中のオブジェクトは削除できません', 'error');
          return;
        }
        r.deleteObjects([selectedId]);
        setSelectedId(null);
      } else if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [selectedId, readOnly, r, push]);

  if (r.loadState === 'loading') return <CenterMessage>読み込み中…</CenterMessage>;
  if (r.loadState === 'notfound')
    return (
      <CenterMessage>
        <p>ルームが見つかりません。URLが正しいか確認してください。</p>
        {backend.mode === 'local' && <p className="muted">デモモードでは、ルームを作成したブラウザでしか開けません。</p>}
        <a className="btn primary" href={href('/')}>トップへ戻る</a>
      </CenterMessage>
    );
  if (r.loadState === 'error' || !r.room)
    return (
      <CenterMessage>
        <p>読み込みに失敗しました。通信状態を確認して再読み込みしてください。</p>
        <p className="muted small">{r.loadError}</p>
        <button className="btn primary" onClick={() => location.reload()}>再読み込み</button>
      </CenterMessage>
    );

  const room = r.room;

  const copyUrl = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      push('URLをコピーしました。参加者に共有してください');
    } catch {
      window.prompt('このURLをコピーして共有してください', url);
    }
  };

  /** コピー：同じ内容で少しずらして複製（ロックは解除した状態で作る） */
  const duplicate = (src: BoardObject, offset = 0.03) => {
    const copy: BoardObject = {
      ...src,
      id: shortId(),
      x: clamp01(src.x + offset),
      y: clamp01(src.y + offset),
      z: nextZ(r.objects),
      locked: false,
      props: JSON.parse(JSON.stringify(src.props)),
    };
    allowMove(copy.type);
    if (r.addObjects([copy])) {
      setSelectedId(copy.id);
      push('コピーしました');
    }
  };
  duplicateRef.current = duplicate;

  /** ＋オブジェクトを追加：まずプレイヤー駒として追加し、種類はパネルで変更する */
  const addObject = () => {
    const base = baseObject({
      type: 'player',
      x: 0.5 + (Math.random() - 0.5) * 0.08,
      y: 0.5 + (Math.random() - 0.5) * 0.08,
      z: nextZ(r.objects),
    });
    const obj = { ...base, ...convertType(base, 'player', r.objects) };
    allowMove('player');
    if (r.addObjects([obj])) setSelectedId(obj.id);
  };

  /** フリーハンドを確定：描いた線の範囲を枠にして、1枚の絵として扱えるようにする */
  const finishDrawing = () => {
    if (!drawTarget) return;
    const strokes = draftStrokes;
    const pts = strokes.flat();
    if (pts.length === 0) {
      push('盤面をドラッグして線を描いてから押してください', 'error');
      return;
    }
    if (pts.length > MAX_DRAW_POINTS) {
      push('線が多すぎます。いくつかに分けて描いてください', 'error');
      return;
    }
    const { H } = boardSize(room);
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const bw = Math.max(maxX - minX, 4), bh = Math.max(maxY - minY, 4);
    const r4 = (v: number) => Math.round(v * 10000) / 10000;
    const paths = strokes.map((s) => s.map(([x, y]) => [r4((x - minX) / bw), r4((y - minY) / bh)] as [number, number]));
    r.updateObject(drawTarget.id, {
      x: ((minX + maxX) / 2) / W,
      y: ((minY + maxY) / 2) / H,
      w: bw / W,
      h: bh / W,
      size: 1,
      rotation: 0,
      props: { ...drawTarget.props, paths },
    });
    setDraft({ id: '', strokes: [] });
    push('フリーハンドを確定しました。枠の□で拡大縮小できます');
  };

  const addWaymark = (label: string, color: string) => {
    const exists = r.objects.find((o) => o.type === 'waymark' && o.label === label);
    if (exists) {
      setSelectedId(exists.id);
      push(`マーカー ${label} はすでに置かれています`);
      return;
    }
    const obj = baseObject({ type: 'waymark', label, color, ...WAYMARK_POS[label], z: nextZ(r.objects) });
    allowMove('waymark');
    r.addObjects([obj]);
  };

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      await r.setBackground(file);
      push('背景画像を変更しました');
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const others = r.participants.filter((p) => p.key !== r.myKey);

  return (
    <div className="room">
      <header className="topbar">
        {embed ? <span className="brand">ボード</span> : <a href={href('/')} className="brand" title="トップへ">ギミック共有ボード</a>}
        <div className="room-title">
          <h1 className="room-name" title={room.name}>{room.name}</h1>
          {room.title && (
            <span className="snap-title" title={`表示中の保存データ：${room.title}`}>📄 {room.title}</span>
          )}
        </div>
        {!embed && <button className="btn primary" onClick={copyUrl} title="このルームのURLをコピーして、参加者に共有します">
          🔗 URLをコピー
        </button>}
        {!embed && <div className="participants" title={r.participants.map((p) => p.name).join('、')}>
          <span className={`status-dot ${r.status}`} title={STATUS_LABEL[r.status]} />
          <span className="p-count">👥 {r.participants.length || 1}</span>
          <span className="p-names">
            <span className="chip me">{myName ?? '—'}（自分）</span>
            {others.map((p) => (
              <span key={p.key} className="chip">{p.name}</span>
            ))}
          </span>
        </div>}
        <button className="btn icon" onClick={() => setShowSettings(true)} title="ルーム設定" aria-label="ルーム設定">⚙</button>
      </header>

      {backend.mode === 'local' && !embed && (
        <div className="demo-banner">デモモード：同じブラウザのタブ間でのみ同期されます（Supabaseを設定すると他のPCと共有できます）</div>
      )}
      <div className="movebar" role="group" aria-label="動かせるもの">
        <span className="movebar-label">動かせるもの</span>
        {MOVE_KINDS.map((k) => (
          <button
            key={k.type}
            className={`movechip ${movable[k.type] ? 'on' : ''}`}
            aria-pressed={movable[k.type]}
            title={`${k.title}を${movable[k.type] ? '動かせないようにする' : 'ドラッグで動かせるようにする'}`}
            onClick={() => setMovable((m) => ({ ...m, [k.type]: !m[k.type] }))}
          >
            {movable[k.type] ? '✋' : '🔒'} {k.label}
          </button>
        ))}
        {!embed && readOnly && <span className="muted small">（いまは「閲覧のみ」です。左メニューの「✋ 移動」で動かせます）</span>}
      </div>
      {r.status === 'offline' && <div className="offline-banner">サーバーとの接続が切れています。自動で再接続を試みています…</div>}

      <div className={`workspace ${panelOpen ? '' : 'panel-closed'} ${leftOpen ? '' : 'left-closed'}`}>
        <aside className="panel panel-left">
          <button className="panel-toggle" onClick={() => setLeftOpen((v) => !v)} title={leftOpen ? '左メニューを閉じる' : '左メニューを開く'}>
            <span className="pt-arrow">{leftOpen ? '‹' : '›'}</span>
            <span className="pt-label">設定</span>
          </button>
          <div className="panel-body">
            {!embed && <section>
              <h3>操作モード</h3>
              <div className="segmented">
                <button className={!readOnly ? 'on' : ''} onClick={() => setReadOnly(false)} title="駒をドラッグして動かせます">✋ 移動</button>
                <button className={readOnly ? 'on' : ''} onClick={() => setReadOnly(true)} title="誤って駒を動かさないようにロックします">🔒 閲覧のみ</button>
              </div>
              {readOnly && <p className="muted small mode-hint">編集するときは「✋ 移動」に切り替えてください。</p>}
            </section>}

            <section>
              <h3>保存</h3>
              <div className="col">
                <button className="btn" disabled={readOnly} onClick={() => setSaveOpen(true)} title="背景画像とオブジェクトの配置を、名前を付けて保存します">💾 名前を付けて保存</button>
                <button className="btn" disabled={readOnly} onClick={() => setListOpen(true)} title="保存したデータを一覧から選んで表示します">📂 保存一覧</button>
              </div>
            </section>

            <section>
              <h3>背景画像</h3>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onPickFile} />
              <div className="row">
                <button className="btn" onClick={() => fileRef.current?.click()} disabled={uploading || readOnly} title="PNG / JPEG / WebP、5MBまで">
                  {uploading ? 'アップロード中…' : '🖼 画像を選択'}
                </button>
                {room.bgUrl && (
                  <button className="btn" disabled={readOnly} onClick={() => r.updateRoom({ bgUrl: null, bgWidth: null, bgHeight: null }, '背景の削除')}>
                    背景を外す
                  </button>
                )}
              </div>
              <p className="muted small">PNG・JPEG・WebP（5MBまで）</p>
            </section>

            <section>
              <h3>リセット</h3>
              <div className="col">
                <button className="btn" disabled={readOnly} onClick={() => setConfirmReset('positions')}>駒の位置をリセット</button>
                <button className="btn" disabled={readOnly} onClick={() => setConfirmReset('initial')}>初期状態に戻す</button>
                <button className="btn danger-outline" disabled={readOnly} onClick={() => setConfirmReset('clear')}>すべて削除</button>
              </div>
            </section>
          </div>
        </aside>

        <main className="board-wrap">
          <Board
            room={room}
            objects={r.objects}
            selectedId={selectedId}
            readOnly={readOnly}
            movable={movable}
            remoteDragIds={r.remoteDragIds}
            drawMode={drawTarget ? { color: drawTarget.color, sw: drawTarget.props.sw ?? 0.006, opacity: drawTarget.opacity } : null}
            draftStrokes={draftStrokes}
            onDraftStroke={(st) => drawTarget && setDraft({ id: drawTarget.id, strokes: [...draftStrokes, st] })}
            onSelect={setSelectedId}
            onLive={r.liveUpdate}
            onLiveEnd={r.endLive}
            onImageError={() => push('背景画像を表示できませんでした', 'error')}
          />
        </main>

        <aside className="panel panel-right">
          <button className="panel-toggle" onClick={() => setPanelOpen((v) => !v)} title={panelOpen ? '右メニューを閉じる' : '右メニューを開く'}>
            <span className="pt-arrow">{panelOpen ? '›' : '‹'}</span>
            <span className="pt-label">編集</span>
          </button>
          <div className="panel-body">
            <section>
              <h3>追加</h3>
              <button className="btn wide" onClick={addObject} disabled={readOnly} title="盤面中央に追加します。種類は「選択中のオブジェクト」で変更できます">
                ＋ オブジェクトを追加
              </button>
              <div className="sub-label">フィールドマーカー</div>
              <div className="waymarks">
                {WAYMARKS.map((w) => (
                  <button
                    key={w.label}
                    className={`wm ${/\d/.test(w.label) ? 'square' : ''}`}
                    style={{ borderColor: w.color, color: w.color }}
                    onClick={() => addWaymark(w.label, w.color)}
                    disabled={readOnly}
                    title={`マーカー ${w.label} を置く`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </section>

            <section className={selected ? 'selected-box' : ''}>
              <div className="sec-head">
                <h3>選択中のオブジェクト</h3>
                {selected && (
                  <button
                    className={`lock-btn ${selected.locked ? 'on' : ''}`}
                    aria-pressed={selected.locked}
                    disabled={readOnly}
                    onClick={() => r.updateObject(selected.id, { locked: !selected.locked })}
                    title={selected.locked ? 'ロックを解除して、移動・編集できるようにします' : 'ロックすると、移動・編集・削除ができなくなります（選択は可能）'}
                  >
                    {selected.locked ? '🔒 ロック中' : '🔓 ロック'}
                  </button>
                )}
              </div>
              {selected ? (
                <SelectedEditor
                  key={selected.id}
                  obj={selected}
                  others={r.objects.filter((o) => o.id !== selected.id)}
                  disabled={readOnly || selected.locked}
                  drafting={!!drawTarget}
                  draftCount={draftStrokes.length}
                  onFinishDrawing={finishDrawing}
                  onUndoStroke={() => drawTarget && setDraft({ id: drawTarget.id, strokes: draftStrokes.slice(0, -1) })}
                  onChange={(patch) => {
                    if (patch.type) allowMove(patch.type);
                    r.updateObject(selected.id, patch);
                  }}
                  onRotate={(deg) => r.updateObject(selected.id, rotatePatch(selected, deg, boardSize(room).H))}
                  onCopy={() => duplicate(selected)}
                  copyDisabled={readOnly}
                  onDelete={() => {
                    r.deleteObjects([selected.id]);
                    setSelectedId(null);
                  }}
                />
              ) : (
                <p className="muted small">盤面のオブジェクトをクリックすると、名前・種類・色などを変更できます。</p>
              )}
            </section>

            <section className="tips muted small">
              <div>・オブジェクトはドラッグで移動できます</div>
              <div>・Delete キーで選択中の駒を削除</div>
              <div>・Esc キーで選択解除</div>
              <div>・Ctrl+D（または Ctrl+C → Ctrl+V）でコピー</div>
            </section>
          </div>
        </aside>
      </div>

      {!myName && (
        <NameDialog
          roomName={room.name}
          onSubmit={(n) => {
            saveDisplayName(n);
            setMyName(n);
          }}
        />
      )}

      {showSettings && (
        <SettingsDialog
          roomName={room.name}
          myName={myName ?? ''}
          onClose={() => setShowSettings(false)}
          onSave={(rn, dn) => {
            if (rn !== room.name) void r.updateRoom({ name: rn }, 'ルーム名の保存');
            if (dn !== myName) {
              saveDisplayName(dn);
              setMyName(dn);
            }
            setShowSettings(false);
          }}
        />
      )}

      {saveOpen && (
        <SaveDialog
          defaultName={room.title ?? ''}
          list={r.listSnapshots}
          onClose={() => setSaveOpen(false)}
          onSave={async (name) => {
            await r.saveSnapshot(name);
            push(`「${name}」を保存しました`);
            setSaveOpen(false);
          }}
        />
      )}

      {listOpen && (
        <SnapshotListDialog
          currentTitle={room.title}
          readOnly={readOnly}
          list={r.listSnapshots}
          onClose={() => setListOpen(false)}
          onDelete={async (id, name) => {
            await r.deleteSnapshot(id);
            push(`「${name}」を削除しました`);
          }}
          onOpen={async (id, name) => {
            await r.restoreSnapshot(id);
            setSelectedId(null);
            setListOpen(false);
            push(`「${name}」を表示しました`);
          }}
        />
      )}

      {confirmReset && (
        <ConfirmDialog
          title={RESET_TEXT[confirmReset].title}
          message={RESET_TEXT[confirmReset].message}
          confirmLabel={RESET_TEXT[confirmReset].label}
          danger={confirmReset !== 'positions'}
          onCancel={() => setConfirmReset(null)}
          onConfirm={() => {
            r.resetBoard(confirmReset);
            setSelectedId(null);
            setConfirmReset(null);
          }}
        />
      )}

      <Toasts items={toasts} />
    </div>
  );
}

function formatDate(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function SaveDialog(p: {
  defaultName: string;
  list(): Promise<SnapshotSummary[]>;
  onClose(): void;
  onSave(name: string): Promise<void>;
}) {
  const [name, setName] = useState(p.defaultName);
  const [existing, setExisting] = useState<SnapshotSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    p.list().then(setExisting).catch(() => {});
  }, [p.list]);
  const trimmed = name.trim();
  const dup = existing.some((x) => x.name === trimmed);
  return (
    <Modal title="名前を付けて保存" onClose={p.onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!trimmed) return;
          setBusy(true);
          setError('');
          try {
            await p.onSave(trimmed);
          } catch (err) {
            setError(`保存できませんでした：${errorMessage(err)}`);
            setBusy(false);
          }
        }}
      >
        <p className="muted small" style={{ margin: 0 }}>今の背景画像とオブジェクトの配置を保存します。保存したデータは、このルームの参加者全員が一覧から呼び出せます。</p>
        <label>
          保存名
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus placeholder="例：P3 散開 → 頭割り" list="snapshot-names" />
          <datalist id="snapshot-names">
            {existing.map((x) => <option key={x.id} value={x.name} />)}
          </datalist>
        </label>
        {dup && <div className="warn small">同じ名前の保存データがあります。保存すると上書きされます。</div>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={p.onClose}>キャンセル</button>
          <button type="submit" className="btn primary" disabled={!trimmed || busy}>
            {busy ? '保存中…' : dup ? '上書き保存' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SnapshotListDialog(p: {
  currentTitle: string | null;
  readOnly: boolean;
  list(): Promise<SnapshotSummary[]>;
  onClose(): void;
  onOpen(id: string, name: string): Promise<void>;
  onDelete(id: string, name: string): Promise<void>;
}) {
  const [items, setItems] = useState<SnapshotSummary[] | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<{ kind: 'open' | 'delete'; item: SnapshotSummary } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    p.list()
      .then(setItems)
      .catch((e) => setError(`一覧を読み込めませんでした：${errorMessage(e)}`));
  }, [p.list]);
  useEffect(load, [load]);

  if (confirm) {
    const { kind, item } = confirm;
    return (
      <ConfirmDialog
        title={kind === 'open' ? `「${item.name}」を表示` : `「${item.name}」を削除`}
        message={
          kind === 'open'
            ? '今の盤面（背景画像とオブジェクト）が、この保存データの内容に置き換わります。参加者全員の画面に反映されます。今の盤面を残したい場合は、先に保存してください。'
            : 'この保存データを削除します。元に戻せません。今の盤面には影響しません。'
        }
        confirmLabel={busy ? '処理中…' : kind === 'open' ? '表示する' : '削除する'}
        danger={kind === 'delete'}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (busy) return;
          setBusy(true);
          try {
            if (kind === 'open') await p.onOpen(item.id, item.name);
            else {
              await p.onDelete(item.id, item.name);
              setConfirm(null);
              load();
            }
          } catch (e) {
            setError(`${kind === 'open' ? '読み込み' : '削除'}に失敗しました：${errorMessage(e)}`);
            setConfirm(null);
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  return (
    <Modal title="保存一覧" onClose={p.onClose}>
      {error && <div className="form-error">{error}</div>}
      {!items && !error && <p className="muted">読み込み中…</p>}
      {items && items.length === 0 && <p className="muted">まだ保存データがありません。「💾 名前を付けて保存」から保存できます。</p>}
      {items && items.length > 0 && (
        <ul className="snap-list">
          {items.map((it) => (
            <li key={it.id} className={it.name === p.currentTitle ? 'current' : ''}>
              <button
                className="snap-open"
                disabled={p.readOnly}
                onClick={() => setConfirm({ kind: 'open', item: it })}
                title={p.readOnly ? '閲覧のみモードでは読み込めません' : 'この内容を盤面に表示します'}
              >
                <span className="snap-name">{it.name}{it.name === p.currentTitle && <em>表示中</em>}</span>
                <span className="muted small">
                  {formatDate(it.updatedAt)}・オブジェクト {it.count}個{it.hasBg ? '・背景あり' : ''}
                </span>
              </button>
              <button className="btn icon" onClick={() => setConfirm({ kind: 'delete', item: it })} title="この保存データを削除" aria-label={`${it.name}を削除`}>
                🗑
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={p.onClose}>閉じる</button>
      </div>
    </Modal>
  );
}

const STATUS_LABEL = { connecting: '接続中…', online: '接続済み', offline: '切断（再接続中）' };

function nextZ(objs: BoardObject[]) {
  return objs.reduce((m, o) => Math.max(m, o.z), 0) + 1;
}

function SelectedEditor(p: {
  obj: BoardObject;
  others: BoardObject[];
  disabled: boolean;
  drafting: boolean;
  draftCount: number;
  onFinishDrawing(): void;
  onUndoStroke(): void;
  onChange(patch: Partial<BoardObject>): void;
  onRotate(deg: number): void;
  onDelete(): void;
  onCopy(): void;
  copyDisabled: boolean;
}) {
  const o = p.obj;
  const setProps = (patch: Partial<BoardObject['props']>) => p.onChange({ props: { ...o.props, ...patch } });
  const shape = o.props.shape ?? 'circle';
  const transparency = Math.round((1 - o.opacity) * 100);
  return (
    <div className="editor">
      <label>
        名前
        <input
          value={o.label}
          maxLength={o.type === 'waymark' ? 2 : 12}
          disabled={p.disabled}
          onChange={(e) => p.onChange({ label: e.target.value })}
        />
      </label>

      {o.type === 'waymark' ? (
        <div className="muted small">種類：フィールドマーカー</div>
      ) : (
        <label>
          種類
          <select
            value={o.type}
            disabled={p.disabled}
            onChange={(e) => p.onChange(convertType(o, e.target.value as Exclude<ObjType, 'waymark'>, p.others))}
          >
            {TYPE_OPTIONS.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
        </label>
      )}

      {o.type === 'aoe' && (
        <>
          <label>
            形
            <select
              value={shape}
              disabled={p.disabled}
              onChange={(e) => {
                const next = e.target.value as AoeShape;
                setProps(next === 'fan'
                  ? { shape: next, fanV: 2, angle: Math.min(180, o.props.angle ?? 90), bulge: o.props.bulge ?? 1 }
                  : { shape: next });
              }}
            >
              {SHAPE_OPTIONS.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </label>
          {shape === 'donut' && (
            <Slider label="穴の大きさ" unit="%" min={5} max={95} step={1}
              value={Math.round((o.props.inner ?? 0.5) * 100)} disabled={p.disabled}
              onChange={(v) => setProps({ inner: v / 100 })} />
          )}
          {shape === 'circle' && (
            <Slider label="円の角度" unit="°" min={1} max={360} step={1}
              value={Math.round(o.props.arc ?? 360)} disabled={p.disabled}
              onChange={(v) => setProps({ arc: v })} />
          )}
          {shape === 'fan' && (
            <Slider label="扇の角度" unit="°" min={1} max={180} step={1}
              value={Math.round(Math.min(180, o.props.angle ?? 90))} disabled={p.disabled}
              onChange={(v) => setProps({ angle: v })} />
          )}
          {shape === 'fan' && (
            <Slider label="弧の大きさ" unit="%" min={0} max={100} step={1}
              value={Math.round((o.props.bulge ?? 1) * 100)} disabled={p.disabled}
              onChange={(v) => setProps({ bulge: v / 100 })} />
          )}
          {shape === 'fan' && (
            <p className="muted small hint">
              根元は枠の下辺中央（●）です。上の□で長さ、左右の□で開く角度を変えられます。弧の大きさ 100% できれいな扇形、0% で三角形になります。
            </p>
          )}
          {shape === 'circle' && (o.props.arc ?? 360) < 360 && <p className="muted small hint">角度付きの円は中心が根元です。</p>}
        </>
      )}

      {o.type === 'drawing' && p.drafting && (
        <div className="draw-box">
          <p className="small">盤面をドラッグして描いてください（{p.draftCount}本）</p>
          <button className="btn primary" onClick={p.onFinishDrawing}>描画が終わったら押してください</button>
          <button className="btn" onClick={p.onUndoStroke} disabled={p.draftCount === 0}>↶ 1本戻す</button>
        </div>
      )}
      {o.type === 'drawing' && !p.drafting && (o.props.paths ?? []).length > 0 && (
        <button className="btn" disabled={p.disabled} onClick={() => setProps({ paths: [] })} title="今の線を消して描き直します">
          ✎ 描き直す
        </button>
      )}

      {(o.type === 'aoe' || (o.type === 'drawing' && !p.drafting)) && (
        <>
          <Slider label="向き" unit="°" min={0} max={359} step={1} value={Math.round(o.rotation)} disabled={p.disabled}
            onChange={(v) => p.onRotate(v)} />
          <p className="muted small hint">枠の□をドラッグで拡大縮小（上下・左右・斜め）、○で回転できます。</p>
        </>
      )}

      <div className="sub-label">色</div>
      <div className="swatches">
        {PALETTE.map((c) => (
          <button
            key={c}
            className={`swatch ${o.color.toLowerCase() === c ? 'on' : ''}`}
            style={{ background: c }}
            disabled={p.disabled}
            onClick={() => p.onChange({ color: c })}
            title={c}
            aria-label={`色 ${c}`}
          />
        ))}
        <label className="swatch custom" title="好きな色を選ぶ">
          <input type="color" value={o.color} disabled={p.disabled} onChange={(e) => p.onChange({ color: e.target.value })} />
          ＋
        </label>
      </div>

      <Slider label="大きさ" unit="" prefix="×" min={0.5} max={3} step={0.1} value={o.size} disabled={p.disabled}
        format={(v) => v.toFixed(1)} onChange={(v) => p.onChange({ size: v })} />
      <Slider label="透過度" unit="%" min={0} max={100} step={1} value={transparency} disabled={p.disabled}
        onChange={(v) => p.onChange({ opacity: Math.round((1 - v / 100) * 100) / 100 })} />

      <div className="row">
        <button className="btn" onClick={p.onCopy} disabled={p.copyDisabled} title="同じオブジェクトを少しずらして複製します（Ctrl+D、または Ctrl+C → Ctrl+V）">
          📋 コピー
        </button>
        <button className="btn danger-outline" onClick={p.onDelete} disabled={p.disabled} title="このオブジェクトを削除（Delete キー）">
          🗑 削除
        </button>
      </div>
    </div>
  );
}

function Slider(p: {
  label: string; unit: string; prefix?: string; min: number; max: number; step: number; value: number; disabled: boolean;
  format?(v: number): string; onChange(v: number): void;
}) {
  return (
    <label>
      <span className="slider-head">
        {p.label}
        <span className="muted small">{p.prefix}{p.format ? p.format(p.value) : p.value}{p.unit}</span>
      </span>
      <input type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={p.disabled}
        onChange={(e) => p.onChange(Number(e.target.value))} />
    </label>
  );
}

function NameDialog({ roomName, onSubmit }: { roomName: string; onSubmit(name: string): void }) {
  const [v, setV] = useState('');
  return (
    <Modal title={`「${roomName}」に参加`}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (v.trim()) onSubmit(v.trim());
        }}
      >
        <label>
          表示名（ルーム内で表示されます）
          <input value={v} onChange={(e) => setV(e.target.value)} maxLength={20} autoFocus placeholder="例：H1のさとう" />
        </label>
        <button className="btn primary big" type="submit" disabled={!v.trim()}>参加する</button>
      </form>
    </Modal>
  );
}

function SettingsDialog(p: { roomName: string; myName: string; onClose(): void; onSave(roomName: string, myName: string): void }) {
  const [rn, setRn] = useState(p.roomName);
  const [dn, setDn] = useState(p.myName);
  return (
    <Modal title="ルーム設定" onClose={p.onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (rn.trim() && dn.trim()) p.onSave(rn.trim(), dn.trim());
        }}
      >
        <label>
          ルーム名（全員に反映）
          <input value={rn} onChange={(e) => setRn(e.target.value)} maxLength={60} />
        </label>
        <label>
          自分の表示名
          <input value={dn} onChange={(e) => setDn(e.target.value)} maxLength={20} />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={p.onClose}>キャンセル</button>
          <button type="submit" className="btn primary" disabled={!rn.trim() || !dn.trim()}>保存</button>
        </div>
      </form>
    </Modal>
  );
}

function CenterMessage({ children }: { children: React.ReactNode }) {
  return <div className="center-message">{children}</div>;
}
