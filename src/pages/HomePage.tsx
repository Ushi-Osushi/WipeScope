import { useState } from 'react';
import { navigate } from '../lib/router';
import { backend } from '../lib/backend';
import { defaultPlayers } from '../lib/defaults';
import { errorMessage, loadDisplayName, randomId, saveDisplayName } from '../lib/util';

export function HomePage() {
  const [roomName, setRoomName] = useState('');
  const [name, setName] = useState(loadDisplayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const rn = roomName.trim() || '新しいルーム';
    const dn = name.trim();
    if (!dn) {
      setError('表示名を入力してください');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const id = randomId();
      await backend.createRoom(id, rn, defaultPlayers());
      saveDisplayName(dn);
      navigate(`/r/${id}`);
    } catch (err) {
      setError(`ルームを作成できませんでした：${errorMessage(err)}`);
      setBusy(false);
    }
  };

  return (
    <div className="home">
      <div className="home-card">
        <h1>ギミック共有ボード</h1>
        <p className="muted">攻略画像の上で駒を動かして、固定メンバーとリアルタイムに共有できます。</p>

        {backend.mode === 'local' && (
          <div className="notice">
            デモモードで動作中です（Supabase未設定）。同じブラウザのタブ間でのみ共有されます。
          </div>
        )}

        <form onSubmit={create} className="form">
          <label>
            ルーム名
            <input value={roomName} onChange={(e) => setRoomName(e.target.value)} maxLength={60} placeholder="例：零式4層 前半" />
          </label>
          <label>
            あなたの表示名
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="例：MTのたなか" required />
          </label>
          {error && <div className="form-error">{error}</div>}
          <button className="btn primary big" type="submit" disabled={busy}>
            {busy ? '作成中…' : 'ルームを作成'}
          </button>
        </form>

        <div className="howto">
          <h3>参加するには</h3>
          <ol>
            <li>ルーム作成者が画面上部の「URLをコピー」でURLを共有します。</li>
            <li>参加者はそのURLをブラウザで開き、表示名を入力します。</li>
            <li>アカウント登録は不要です。URLを知っている人だけが参加できます。</li>
          </ol>
        </div>

        <div className="admin-link">
          <button type="button" className="btn small-btn" onClick={() => navigate('/admin')} title="ルームや画像の管理（管理者パスワードが必要）">
            🔑 管理者画面
          </button>
        </div>
      </div>
    </div>
  );
}
