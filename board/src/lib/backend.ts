import type { SupabaseClient } from '@supabase/supabase-js';
import { createLocalBackend } from './localBackend';
import { createSupabaseBackend, createSupabaseClient } from './supabaseBackend';
import type { Backend } from './types';

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
const configured = !!(url && key && !url.includes('xxxxxxxx'));

/** Supabase の接続（未設定ならデモモードで null） */
export const supabase: SupabaseClient | null = configured ? createSupabaseClient(url!, key!) : null;
export const supabaseConfig = configured ? { url: url!.replace(/\/$/, ''), key: key! } : null;

/**
 * WipeScope の「ボード」タブに埋め込まれているとき（?embed=1）。
 * リプレイから取り込んだ盤面は、Supabase の設定に関係なくこのブラウザの中だけに保存する。
 */
export const embedded = new URLSearchParams(window.location.search).has('embed');

/** 環境変数が設定されていれば Supabase、なければローカルデモモード（埋め込み時は常にローカル） */
export const backend: Backend = supabase && !embedded ? createSupabaseBackend(supabase) : createLocalBackend();
