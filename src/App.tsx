import { useEffect, useState } from 'react';
import { HomePage } from './pages/HomePage';
import { RoomPage } from './pages/RoomPage';

/** シンプルなルーティング： /r/<ルームID> ならルーム画面、それ以外はトップ画面 */
function parseRoute(): { roomId: string | null } {
  const m = window.location.pathname.match(/^\/r\/([A-Za-z0-9_-]{16,64})\/?$/);
  return { roomId: m ? m[1] : null };
}

export function App() {
  const [route, setRoute] = useState(parseRoute);
  useEffect(() => {
    const h = () => setRoute(parseRoute());
    window.addEventListener('popstate', h);
    return () => window.removeEventListener('popstate', h);
  }, []);
  return route.roomId ? <RoomPage key={route.roomId} roomId={route.roomId} /> : <HomePage />;
}
