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

/** 環境変数が設定されていれば Supabase、なければローカルデモモード */
export const backend: Backend = supabase ? createSupabaseBackend(supabase) : createLocalBackend();
