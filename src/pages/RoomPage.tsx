import { useCallback, useEffect, useRef, useState } from 'react';
import { Board, W, boardSize } from '../components/Board';
import { ConfirmDialog, Modal, Toasts, useToasts } from '../components/ui';
import { backend } from '../lib/backend';
import { MAX_DRAW_POINTS, PALETTE, SHAPE_OPTIONS, TYPE_OPTIONS, WAYMARKS, baseObject, convertType } from '../lib/defaults';
import type { AoeShape, BoardObject, ObjType } from '../lib/types';
import { useRoom, type ResetMode } from '../lib/useRoom';
import { errorMessage, loadDisplayName, saveDisplayName } from '../lib/util';

const WAYMARK_POS: Record<string, { x: number; y: number }> = {
  A: { x: 0.5, y: 0.2 }, B: { x: 0.8, y: 0.5 }, C: { x: 0.5, y: 0.8 }, D: { x: 0.2, y: 0.5 },
  '1': { x: 0.71, y: 0.29 }, '2': { x: 0.71, y: 0.71 }, '3': { x: 0.29, y: 0.71 }, '4': { x: 0.29, y: 0.29 },
};

const RESET_TEXT: Record<ResetMode, { title: string; message: string; label: string }> = {
  positions: { title: '駒の位置をリセット', message: 'プレイヤー駒を中央の円形配置に戻します。名前・色・マーカーはそのままです。', label: 'リセット' },
  initial: { title: '初期状態に戻す', message: '盤面のオブジェクトをすべて消して、P1〜P8の初期配置に戻します。参加者全員の画面に反映されます。', label: '初期状態に戻す' },
  clear: { title: 'すべて削除', message: '盤面上のオブジェクトをすべて削除します。参加者全員の画面に反映されます。', label: 'すべて削除' },
};

export function RoomPage({ roomId }: { roomId: string }) {
  const { toasts, push } = useToasts();
  const [myName, setMyName] = useState<string | null>(() => loadDisplayName() || null);
  const onError = useCallback((m: string) => push(m, 'error'), [push]);
  const r = useRoom(roomId, myName, onError);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [confirmReset, setConfirmReset] = useState<ResetMode | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  /** フリーハンドの描きかけの線（確定前は自分の画面にだけ表示） */
  const [draft, setDraft] = useState<{ id: string; strokes: [number, number][][] }>({ id: '', strokes: [] });

  const selected = r.objects.find((o) => o.id === selectedId) ?? null;
  const drawTarget =
    selected && selected.type === 'drawing' && (selected.props.paths ?? []).length === 0 && !readOnly ? selected : null;
  const draftStrokes = drawTarget && draft.id === drawTarget.id ? draft.strokes : [];

  useEffect(() => {
    if (r.room) document.title = `${r.room.name} - ギミック共有ボード`;
  }, [r.room]);

  // Delete / Backspace で削除、Esc で選択解除
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !readOnly) {
        e.preventDefault();
        r.deleteObjects([selectedId]);
        setSelectedId(null);
      } else if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [selectedId, readOnly, r]);

  if (r.loadState === 'loading') return <CenterMessage>読み込み中…</CenterMessage>;
  if (r.loadState === 'notfound')
    return (
      <CenterMessage>
        <p>ルームが見つかりません。URLが正しいか確認してください。</p>
        {backend.mode === 'local' && <p className="muted">デモモードでは、ルームを作成したブラウザでしか開けません。</p>}
        <a className="btn primary" href="/">トップへ戻る</a>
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

  /** ＋オブジェクトを追加：まずプレイヤー駒として追加し、種類はパネルで変更する */
  const addObject = () => {
    const base = baseObject({
      type: 'player',
      x: 0.5 + (Math.random() - 0.5) * 0.08,
      y: 0.5 + (Math.random() - 0.5) * 0.08,
      z: nextZ(r.objects),
    });
    const obj = { ...base, ...convertType(base, 'player', r.objects) };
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
        <a href="/" className="brand" title="トップへ">ギミック共有ボード</a>
        <h1 className="room-name" title={room.name}>{room.name}</h1>
        <button className="btn primary" onClick={copyUrl} title="このルームのURLをコピーして、参加者に共有します">
          🔗 URLをコピー
        </button>
        <div className="participants" title={r.participants.map((p) => p.name).join('、')}>
          <span className={`status-dot ${r.status}`} title={STATUS_LABEL[r.status]} />
          <span className="p-count">👥 {r.participants.length || 1}</span>
          <span className="p-names">
            <span className="chip me">{myName ?? '—'}（自分）</span>
            {others.map((p) => (
              <span key={p.key} className="chip">{p.name}</span>
            ))}
          </span>
        </div>
        <button className="btn icon" onClick={() => setShowSettings(true)} title="ルーム設定" aria-label="ルーム設定">⚙</button>
      </header>

      {backend.mode === 'local' && (
        <div className="demo-banner">デモモード：同じブラウザのタブ間でのみ同期されます（Supabaseを設定すると他のPCと共有できます）</div>
      )}
      {r.status === 'offline' && <div className="offline-banner">サーバーとの接続が切れています。自動で再接続を試みています…</div>}

      <div className={`workspace ${panelOpen ? '' : 'panel-closed'}`}>
        <main className="board-wrap">
          <Board
            room={room}
            objects={r.objects}
            selectedId={selectedId}
            readOnly={readOnly}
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

        <aside className="panel">
          <button className="panel-toggle" onClick={() => setPanelOpen((v) => !v)} title={panelOpen ? 'パネルを閉じる' : 'パネルを開く'}>
            {panelOpen ? '›' : '‹'}
          </button>
          <div className="panel-body">
            <section>
              <h3>操作モード</h3>
              <div className="segmented">
                <button className={!readOnly ? 'on' : ''} onClick={() => setReadOnly(false)} title="駒をドラッグして動かせます">✋ 移動</button>
                <button className={readOnly ? 'on' : ''} onClick={() => setReadOnly(true)} title="誤って駒を動かさないようにロックします">🔒 閲覧のみ</button>
              </div>
            </section>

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
              <h3>選択中のオブジェクト</h3>
              {selected ? (
                <SelectedEditor
                  key={selected.id}
                  obj={selected}
                  others={r.objects.filter((o) => o.id !== selected.id)}
                  disabled={readOnly}
                  drafting={!!drawTarget}
                  draftCount={draftStrokes.length}
                  onFinishDrawing={finishDrawing}
                  onUndoStroke={() => drawTarget && setDraft({ id: drawTarget.id, strokes: draftStrokes.slice(0, -1) })}
                  onChange={(patch) => r.updateObject(selected.id, patch)}
                  onDelete={() => {
                    r.deleteObjects([selected.id]);
                    setSelectedId(null);
                  }}
                />
              ) : (
                <p className="muted small">盤面のオブジェクトをクリックすると、名前・種類・色などを変更できます。</p>
              )}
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

            <section className="tips muted small">
              <div>・オブジェクトはドラッグで移動できます</div>
              <div>・Delete キーで選択中の駒を削除</div>
              <div>・Esc キーで選択解除</div>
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
  onDelete(): void;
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
            <select value={shape} disabled={p.disabled} onChange={(e) => setProps({ shape: e.target.value as AoeShape })}>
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
          {shape === 'fan' && (
            <Slider label="扇の角度" unit="°" min={5} max={360} step={1}
              value={Math.round(o.props.angle ?? 90)} disabled={p.disabled}
              onChange={(v) => setProps({ angle: v })} />
          )}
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
            onChange={(v) => p.onChange({ rotation: v })} />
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

      <button className="btn danger-outline" onClick={p.onDelete} disabled={p.disabled}>🗑 このオブジェクトを削除</button>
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
