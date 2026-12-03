import { useEffect, useState } from 'react';
import { AdminPage } from './pages/AdminPage';
import { HomePage } from './pages/HomePage';
import { RoomPage } from './pages/RoomPage';
import { appPath } from './lib/router';
import { embedded } from './lib/backend';
import { EmbedPage } from './pages/EmbedPage';

/** シンプルなルーティング： /r/<ルームID> ならルーム画面、/admin なら管理者画面、それ以外はトップ画面 */
function parseRoute(): { roomId: string | null; admin: boolean } {
  const path = appPath();
  const m = path.match(/^\/r\/([A-Za-z0-9_-]{16,64})\/?$/);
  return { roomId: m ? m[1] : null, admin: /^\/admin\/?$/.test(path) };
}

export function App() {
  const [route, setRoute] = useState(parseRoute);
  useEffect(() => {
    const h = () => setRoute(parseRoute());
    window.addEventListener('popstate', h);
    return () => window.removeEventListener('popstate', h);
  }, []);
  if (embedded) return <EmbedPage />;
  if (route.admin) return <AdminPage />;
  return route.roomId ? <RoomPage key={route.roomId} roomId={route.roomId} /> : <HomePage />;
}
