/**
 * 公開する場所の基準パス（Cloudflare Pages では "/"、GitHub Pages の WipeScope 内では "/WipeScope/board/"）。
 * ビルド時の base 設定（vite.config.ts）から決まる。
 */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

/** アプリ内のパス（"/r/xxx" など）を、公開場所の基準パス付きの URL にする */
export const href = (path: string) => BASE + path;

/** 現在の URL から、基準パスを除いたアプリ内のパスを返す */
export function appPath(): string {
  const p = window.location.pathname;
  return BASE && p.startsWith(BASE) ? p.slice(BASE.length) || '/' : p;
}

export function navigate(path: string) {
  window.history.pushState(null, '', href(path));
  window.dispatchEvent(new PopStateEvent('popstate'));
}
