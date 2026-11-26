import { useCallback, useEffect, useRef, useState } from 'react';
import { Board } from '../components/Board';
import { ConfirmDialog, Modal, Toasts, useToasts } from '../components/ui';
import { backend } from '../lib/backend';
import { PALETTE, WAYMARKS } from '../lib/defaults';
import type { BoardObject } from '../lib/types';
import { useRoom, type ResetMode } from '../lib/useRoom';
import { errorMessage, loadDisplayName, saveDisplayName, shortId } from '../lib/util';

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

  const selected = r.objects.find((o) => o.id === selectedId) ?? null;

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

  const addPlayer = () => {
    const used = new Set(r.objects.map((o) => o.label));
    let n = 1;
    while (used.has(`P${n}`)) n++;
    const count = r.objects.filter((o) => o.type === 'player').length;
    const obj: BoardObject = {
      id: shortId(), type: 'player', label: `P${n}`, color: PALETTE[count % PALETTE.length],
      x: 0.5 + (Math.random() - 0.5) * 0.08, y: 0.5 + (Math.random() - 0.5) * 0.08,
      size: 1, rotation: 0, z: nextZ(r.objects),
    };
    if (r.addObjects([obj])) setSelectedId(obj.id);
  };

  const addEnemy = () => {
    const obj: BoardObject = {
      id: shortId(), type: 'enemy', label: 'BOSS', color: '#7a2230',
      x: 0.5, y: 0.5, size: 1, rotation: 0, z: nextZ(r.objects),
    };
    if (r.addObjects([obj])) setSelectedId(obj.id);
  };

  const addWaymark = (label: string, color: string) => {
    const exists = r.objects.find((o) => o.type === 'waymark' && o.label === label);
    if (exists) {
      setSelectedId(exists.id);
      push(`マーカー ${label} はすでに置かれています`);
      return;
    }
    const obj: BoardObject = {
      id: shortId(), type: 'waymark', label, color, ...WAYMARK_POS[label],
      size: 1, rotation: 0, z: nextZ(r.objects),
    };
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
            onSelect={setSelectedId}
            onMove={r.moveObject}
            onMoveEnd={r.endMove}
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
              <div className="row">
                <button className="btn" onClick={addPlayer} disabled={readOnly} title="プレイヤー駒を盤面中央に追加します">＋ 駒を追加</button>
                <button className="btn" onClick={addEnemy} disabled={readOnly} title="敵（ボス）マーカーを中央に追加します">＋ 敵を追加</button>
              </div>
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
                  disabled={readOnly}
                  onChange={(patch) => r.updateObject(selected.id, patch)}
                  onDelete={() => {
                    r.deleteObjects([selected.id]);
                    setSelectedId(null);
                  }}
                />
              ) : (
                <p className="muted small">盤面の駒をクリックすると、名前・色の変更や削除ができます。</p>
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
              <div>・駒はドラッグで移動できます</div>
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

function SelectedEditor(p: { obj: BoardObject; disabled: boolean; onChange(patch: Partial<BoardObject>): void; onDelete(): void }) {
  const o = p.obj;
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
      <label>
        大きさ <span className="muted small">×{o.size.toFixed(1)}</span>
        <input
          type="range" min={0.5} max={3} step={0.1} value={o.size} disabled={p.disabled}
          onChange={(e) => p.onChange({ size: Number(e.target.value) })}
        />
      </label>
      <button className="btn danger-outline" onClick={p.onDelete} disabled={p.disabled}>🗑 このオブジェクトを削除</button>
    </div>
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
