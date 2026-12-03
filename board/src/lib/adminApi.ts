import { supabase, supabaseConfig } from './backend';

export interface AdminRoom {
  id: string;
  name: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
  objects: number;
  snapshots: number;
  images: number;
}

export interface AdminImageUse {
  kind: 'background' | 'snapshot';
  roomId: string;
  roomName: string;
  snapshotName?: string;
}

export interface AdminImage {
  path: string; // ルームID/ファイル名
  size: number; // バイト
  createdAt: string;
  roomId: string; // アップロードしたルーム
  roomName: string | null; // ルームが削除済みなら null
  usedBy: AdminImageUse[];
}

/** ログインの有効期限切れ */
export class AdminAuthError extends Error {
  constructor() {
    super('ログインの有効期限が切れました。もう一度ログインしてください');
  }
}

const TOKEN_KEY = 'gsb:adminToken';
export const adminToken = {
  get: () => sessionStorage.getItem(TOKEN_KEY),
  set: (t: string) => sessionStorage.setItem(TOKEN_KEY, t),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
};

export const adminAvailable = !!supabase;

function client() {
  if (!supabase || !supabaseConfig) throw new Error('デモモードでは管理者画面は使えません');
  return supabase;
}

function wrap(error: { message: string; code?: string }): Error {
  if (error.code === '28000' || /admin session expired/.test(error.message)) return new AdminAuthError();
  if (/fetch|network/i.test(error.message)) return new Error('サーバーに接続できません。通信状態を確認してください');
  return new Error(error.message);
}

/** 成功するとトークン、パスワード違いなら null */
export async function adminLogin(password: string): Promise<string | null> {
  const { data, error } = await client().rpc('gsb_admin_login', { p_password: password });
  if (error) throw wrap(error);
  return (data as string | null) ?? null;
}

export async function adminLogout(token: string) {
  await client().rpc('gsb_admin_logout', { p_token: token });
}

export async function adminOverview(token: string): Promise<{ rooms: AdminRoom[]; images: AdminImage[] }> {
  const { data, error } = await client().rpc('gsb_admin_overview', { p_token: token });
  if (error) throw wrap(error);
  return data as { rooms: AdminRoom[]; images: AdminImage[] };
}

/** 削除は画像ファイルも消すため、サーバー側の Edge Function（gsb-admin）で行う */
async function callAdminFunction(body: Record<string, unknown>) {
  client();
  const { url, key } = supabaseConfig!;
  let res: Response;
  try {
    res = await fetch(`${url}/functions/v1/gsb-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('サーバーに接続できません。通信状態を確認してください');
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) throw new AdminAuthError();
  if (res.status === 404) throw new Error('削除用のサーバー処理（gsb-admin）が見つかりません。設定手順を確認してください');
  if (!res.ok) throw new Error(json.error ?? `削除に失敗しました（${res.status}）`);
  return json as { ok: true; deletedImages: number };
}

export function adminDeleteRoom(token: string, roomId: string) {
  return callAdminFunction({ token, action: 'delete_room', roomId });
}

export function adminDeleteImages(token: string, paths: string[]) {
  return callAdminFunction({ token, action: 'delete_images', paths });
}

export function imagePublicUrl(path: string) {
  return client().storage.from('backgrounds').getPublicUrl(path).data.publicUrl;
}
