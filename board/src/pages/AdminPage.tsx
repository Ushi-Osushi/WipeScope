import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfirmDialog, Toasts, useToasts } from '../components/ui';
import {
  AdminAuthError,
  adminAvailable,
  adminDeleteImages,
  adminDeleteRoom,
  adminLogin,
  adminLogout,
  adminOverview,
  adminToken,
  imagePublicUrl,
  type AdminImage,
  type AdminRoom,
} from '../lib/adminApi';
import { navigate, href } from '../lib/router';
import { errorMessage } from '../lib/util';

/** 管理者画面：ログイン → ルーム一覧・画像一覧（削除可能） */
export function AdminPage() {
  const [token, setToken] = useState<string | null>(() => adminToken.get());
  const [notice, setNotice] = useState('');

  useEffect(() => {
    document.title = '管理者画面 - ギミック共有ボード';
  }, []);

  if (!adminAvailable) {
    return (
      <div className="center-message">
        <p>デモモード（Supabase未設定）では管理者画面は使えません。</p>
        <a className="btn primary" href={href('/')}>トップへ戻る</a>
      </div>
    );
  }

  if (!token) {
    return (
      <AdminLogin
        notice={notice}
        onLogin={(t) => {
          adminToken.set(t);
          setNotice('');
          setToken(t);
        }}
      />
    );
  }

  return (
    <AdminDashboard
      token={token}
      onLogout={(msg) => {
        adminToken.clear();
        setNotice(msg ?? '');
        setToken(null);
      }}
    />
  );
}

function AdminLogin({ notice, onLogin }: { notice: string; onLogin(token: string): void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="home">
      <div className="home-card">
        <h1>管理者ログイン</h1>
        <p className="muted">ギミック共有ボードの管理者用画面です。</p>
        {notice && <div className="notice">{notice}</div>}
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!pw) return;
            setBusy(true);
            setError('');
            try {
              const t = await adminLogin(pw);
              if (t) onLogin(t);
              else setError('パスワードが違います');
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
              setPw('');
            }
          }}
        >
          <label>
            管理者パスワード
            <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="current-password" />
          </label>
          {error && <div className="form-error">{error}</div>}
          <button className="btn primary big" type="submit" disabled={busy || !pw}>
            {busy ? '確認中…' : 'ログイン'}
          </button>
        </form>
        <div className="howto">
          <a href={href('/')} onClick={(e) => { e.preventDefault(); navigate('/'); }}>← トップへ戻る</a>
        </div>
      </div>
    </div>
  );
}

type Confirm =
  | { kind: 'room'; room: AdminRoom }
  | { kind: 'image'; image: AdminImage }
  | { kind: 'unused'; images: AdminImage[] };

function AdminDashboard({ token, onLogout }: { token: string; onLogout(msg?: string): void }) {
  const { toasts, push } = useToasts();
  const [tab, setTab] = useState<'rooms' | 'images'>('rooms');
  const [data, setData] = useState<{ rooms: AdminRoom[]; images: AdminImage[] } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof AdminAuthError) onLogout(e.message);
      else push(errorMessage(e), 'error');
    },
    [onLogout, push],
  );

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setData(await adminOverview(token));
    } catch (e) {
      if (e instanceof AdminAuthError) onLogout(e.message);
      else setLoadError(errorMessage(e));
    }
  }, [token, onLogout]);

  useEffect(() => {
    void load();
  }, [load]);

  const unused = useMemo(() => (data?.images ?? []).filter((i) => i.usedBy.length === 0), [data]);
  const totalSize = useMemo(() => (data?.images ?? []).reduce((n, i) => n + i.size, 0), [data]);
  const images = unusedOnly ? unused : data?.images ?? [];

  const runDelete = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    try {
      if (confirm.kind === 'room') {
        const r = await adminDeleteRoom(token, confirm.room.id);
        push(`ルーム「${confirm.room.name}」を削除しました（画像 ${r.deletedImages}枚）`);
      } else {
        const paths = confirm.kind === 'image' ? [confirm.image.path] : confirm.images.map((i) => i.path);
        for (let i = 0; i < paths.length; i += 100) await adminDeleteImages(token, paths.slice(i, i + 100));
        push(`画像を${paths.length}枚削除しました`);
      }
      setConfirm(null);
      await load();
    } catch (e) {
      setConfirm(null);
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin">
      <header className="admin-head">
        <h1>管理者画面</h1>
        <div className="row-inline">
          <button className="btn" onClick={() => void load()} title="最新の状態に更新">↻ 更新</button>
          <button className="btn" onClick={() => navigate('/')}>トップへ</button>
          <button
            className="btn"
            onClick={async () => {
              await adminLogout(token).catch(() => {});
              onLogout();
            }}
          >
            ログアウト
          </button>
        </div>
      </header>

      <div className="admin-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'rooms'} className={tab === 'rooms' ? 'on' : ''} onClick={() => setTab('rooms')}>
          ルーム一覧{data && <span className="count">{data.rooms.length}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'images'} className={tab === 'images' ? 'on' : ''} onClick={() => setTab('images')}>
          画像一覧{data && <span className="count">{data.images.length}</span>}
        </button>
      </div>

      {loadError && (
        <div className="admin-error">
          読み込みに失敗しました：{loadError}
          <button className="btn" onClick={() => void load()}>再試行</button>
        </div>
      )}
      {!data && !loadError && <p className="muted">読み込み中…</p>}

      {data && tab === 'rooms' && (
        data.rooms.length === 0 ? (
          <p className="muted">ルームはありません。</p>
        ) : (
          <div className="table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>ルーム名</th>
                  <th>作成日時</th>
                  <th>最終更新</th>
                  <th className="num">オブジェクト</th>
                  <th className="num">保存データ</th>
                  <th className="num">画像</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.rooms.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="cell-name">{r.name}</div>
                      {r.title && <div className="muted small">📄 {r.title}</div>}
                    </td>
                    <td className="nowrap">{fmtDate(r.createdAt)}</td>
                    <td className="nowrap">{fmtDate(r.updatedAt)}</td>
                    <td className="num">{r.objects}</td>
                    <td className="num">{r.snapshots}</td>
                    <td className="num">{r.images}</td>
                    <td className="actions">
                      <a className="btn" href={`/r/${r.id}`} target="_blank" rel="noreferrer">開く</a>
                      <button className="btn danger-outline" onClick={() => setConfirm({ kind: 'room', room: r })}>削除</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {data && tab === 'images' && (
        <>
          <div className="admin-toolbar">
            <span className="muted small">
              合計 {data.images.length}枚・{fmtSize(totalSize)}（うち未使用 {unused.length}枚）
            </span>
            <label className="check">
              <input type="checkbox" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} />
              未使用の画像だけ表示
            </label>
            {unused.length > 0 && (
              <button className="btn danger-outline" onClick={() => setConfirm({ kind: 'unused', images: unused })}>
                未使用の画像をまとめて削除（{unused.length}枚）
              </button>
            )}
          </div>
          {images.length === 0 ? (
            <p className="muted">{unusedOnly ? '未使用の画像はありません。' : 'アップロードされた画像はありません。'}</p>
          ) : (
            <div className="image-grid">
              {images.map((img) => (
                <div key={img.path} className={`image-card ${img.usedBy.length ? '' : 'unused'}`}>
                  <a href={imagePublicUrl(img.path)} target="_blank" rel="noreferrer" className="thumb" title="原寸で開く">
                    <img src={imagePublicUrl(img.path)} alt="" loading="lazy" />
                  </a>
                  <div className="image-meta">
                    <div className="small muted">{fmtDate(img.createdAt)}・{fmtSize(img.size)}</div>
                    <div className="small">
                      アップロード元：{img.roomName ? `「${img.roomName}」` : <span className="muted">（削除済みのルーム）</span>}
                    </div>
                    <div className="small usage">
                      {img.usedBy.length === 0 ? (
                        <span className="badge">未使用</span>
                      ) : (
                        <ul>
                          {img.usedBy.map((u, i) => (
                            <li key={i}>
                              {u.kind === 'background'
                                ? <>「{u.roomName}」の<b>背景</b>（表示中）</>
                                : <>「{u.roomName}」の<b>保存データ</b>「{u.snapshotName}」</>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                  <button className="btn danger-outline" onClick={() => setConfirm({ kind: 'image', image: img })}>削除</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.kind === 'room' ? `ルーム「${confirm.room.name}」を削除` : confirm.kind === 'image' ? '画像を削除' : '未使用の画像をまとめて削除'}
          message={confirmMessage(confirm)}
          confirmLabel={busy ? '削除中…' : '削除する'}
          danger
          onCancel={() => !busy && setConfirm(null)}
          onConfirm={() => void runDelete()}
        />
      )}
      <Toasts items={toasts} />
    </div>
  );
}

function confirmMessage(c: Confirm): string {
  if (c.kind === 'room') {
    const r = c.room;
    return `このルームの駒・オブジェクト（${r.objects}個）、保存データ（${r.snapshots}件）、アップロードされた画像（${r.images}枚）をすべて削除します。元に戻せません。共有したURLも使えなくなります。`;
  }
  if (c.kind === 'unused') return `どこにも使われていない画像 ${c.images.length}枚を削除します。元に戻せません。`;
  const uses = c.image.usedBy;
  if (uses.length === 0) return 'この画像を削除します。どこにも使われていません。元に戻せません。';
  const list = uses
    .map((u) => (u.kind === 'background' ? `「${u.roomName}」の背景` : `「${u.roomName}」の保存データ「${u.snapshotName}」`))
    .join('、');
  return `この画像は ${list} で使われています。削除すると、それらは「背景なし」になります。元に戻せません。`;
}

function fmtDate(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtSize(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}
