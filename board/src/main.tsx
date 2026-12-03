import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { BASE } from './lib/router';

// GitHub Pages ではルームの URL（…/board/r/xxx）を直接開くと 404.html に回されるので、
// 404.html が ?p=<パス> を付けてここへ戻す。それを元の URL に戻してから表示する。
const redirected = new URLSearchParams(window.location.search).get('p');
if (redirected !== null) window.history.replaceState(null, '', BASE + '/' + redirected.replace(/^\//, ''));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
