import { createLocalBackend } from './localBackend';
import { createSupabaseBackend } from './supabaseBackend';
import type { Backend } from './types';

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

/** 環境変数が設定されていれば Supabase、なければローカルデモモード */
export const backend: Backend =
  url && key && !url.includes('xxxxxxxx') ? createSupabaseBackend(url, key) : createLocalBackend();
