-- =====================================================================
-- 変更4：管理者画面（ログイン・ルーム一覧・画像一覧・削除）
-- schema.sql → 002 → 003 → このファイル の順に SQL Editor で実行してください。
-- 何度実行しても壊れません。
--
-- ★ 管理者パスワードの設定（このファイルの実行後に、SQL Editor で1回だけ実行）
--     select public.gsb_set_admin_password('ここに新しいパスワード');
--   パスワードは暗号化（bcrypt）して保存され、元の文字列はどこにも残りません。
--   変更するときも同じSQLを実行します。変更すると、ログイン中の管理者は全員ログアウトされます。
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- 他のアプリの admin_* テーブルと混ざらないよう gsb_ を付ける
create table if not exists public.gsb_admin_config (
  id            int primary key default 1 check (id = 1),
  password_hash text not null,
  updated_at    timestamptz not null default now()
);
create table if not exists public.gsb_admin_sessions (
  token_hash  bytea primary key,
  expires_at  timestamptz not null
);
create table if not exists public.gsb_admin_attempts (
  id  bigint generated always as identity primary key,
  at  timestamptz not null default now(),
  ok  boolean not null
);
alter table public.gsb_admin_config   enable row level security;
alter table public.gsb_admin_sessions enable row level security;
alter table public.gsb_admin_attempts enable row level security;
revoke all on public.gsb_admin_config, public.gsb_admin_sessions, public.gsb_admin_attempts from anon, authenticated;

-- ---------- パスワード設定（SQL Editor 専用。ブラウザからは呼べない） ----------
create or replace function public.gsb_set_admin_password(p_password text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_password is null or char_length(p_password) < 8 then
    raise exception 'パスワードは8文字以上にしてください';
  end if;
  insert into public.gsb_admin_config (id, password_hash, updated_at)
  values (1, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now())
  on conflict (id) do update set password_hash = excluded.password_hash, updated_at = now();
  delete from public.gsb_admin_sessions;
  return '管理者パスワードを設定しました';
end $$;

-- ---------- ログイン・ログアウト ----------
-- 15分間に10回失敗すると、しばらくログインできなくなる（総当たり対策）
-- パスワード違いは例外にせず null を返す（例外にすると失敗の記録まで取り消されるため）
create or replace function public.gsb_admin_login(p_password text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_hash  text;
  v_token bytea;
begin
  if (select count(*) from public.gsb_admin_attempts where not ok and at > now() - interval '15 minutes') >= 10 then
    raise exception 'ログインの失敗が続いたため、15分ほど待ってから再度お試しください';
  end if;
  select password_hash into v_hash from public.gsb_admin_config where id = 1;
  if v_hash is null then
    raise exception '管理者パスワードがまだ設定されていません';
  end if;
  if p_password is null or extensions.crypt(p_password, v_hash) <> v_hash then
    insert into public.gsb_admin_attempts (ok) values (false);
    return null;
  end if;
  insert into public.gsb_admin_attempts (ok) values (true);
  delete from public.gsb_admin_attempts where at < now() - interval '1 day';
  delete from public.gsb_admin_sessions where expires_at < now();
  v_token := extensions.gen_random_bytes(32);
  insert into public.gsb_admin_sessions (token_hash, expires_at)
  values (sha256(v_token), now() + interval '8 hours');
  return encode(v_token, 'hex');
end $$;

create or replace function public.gsb_admin_verify(p_token text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_token ~ '^[0-9a-f]{64}$' and exists (
    select 1 from public.gsb_admin_sessions
    where token_hash = sha256(decode(p_token, 'hex')) and expires_at > now());
$$;

create or replace function public._gsb_admin_check(p_token text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.gsb_admin_verify(p_token), false) then
    raise exception 'admin session expired' using errcode = '28000';
  end if;
end $$;

create or replace function public.gsb_admin_logout(p_token text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_token ~ '^[0-9a-f]{64}$' then
    delete from public.gsb_admin_sessions where token_hash = sha256(decode(p_token, 'hex'));
  end if;
end $$;

-- ---------- 一覧（ルーム・画像） ----------
create or replace function public.gsb_admin_overview(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_rooms  jsonb;
  v_images jsonb;
begin
  perform public._gsb_admin_check(p_token);

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'name', r.name, 'title', r.title,
      'createdAt', r.created_at, 'updatedAt', r.updated_at,
      'objects', (select count(*) from public.board_objects b where b.room_id = r.id),
      'snapshots', (select count(*) from public.board_snapshots s where s.room_id = r.id),
      'images', (select count(*) from storage.objects o where o.bucket_id = 'backgrounds' and split_part(o.name, '/', 1) = r.id)
    ) order by r.updated_at desc), '[]'::jsonb)
  into v_rooms from public.rooms r;

  select coalesce(jsonb_agg(jsonb_build_object(
      'path', o.name,
      'size', coalesce((o.metadata->>'size')::bigint, 0),
      'createdAt', o.created_at,
      'roomId', split_part(o.name, '/', 1),
      'roomName', (select r.name from public.rooms r where r.id = split_part(o.name, '/', 1)),
      'usedBy', (
        select coalesce(jsonb_agg(u), '[]'::jsonb) from (
          select jsonb_build_object('kind', 'background', 'roomId', r.id, 'roomName', r.name) as u
          from public.rooms r where right(r.bg_url, char_length(o.name) + 13) = '/backgrounds/' || o.name
          union all
          select jsonb_build_object('kind', 'snapshot', 'roomId', s.room_id, 'roomName', r.name, 'snapshotName', s.name)
          from public.board_snapshots s join public.rooms r on r.id = s.room_id
          where right(s.bg_url, char_length(o.name) + 13) = '/backgrounds/' || o.name
        ) x)
    ) order by o.created_at desc), '[]'::jsonb)
  into v_images from storage.objects o where o.bucket_id = 'backgrounds';

  return jsonb_build_object('rooms', v_rooms, 'images', v_images);
end $$;

-- ---------- 削除（Edge Function からのみ呼ぶ。画像ファイル本体は Edge Function が消す） ----------
create or replace function public.gsb_admin_delete_room(p_room_id text)
returns void language sql security definer set search_path = '' as $$
  delete from public.rooms where id = p_room_id;  -- 駒・保存データも一緒に消える
$$;

-- 削除した画像を背景に使っていたルーム・保存データは「背景なし」に戻す
create or replace function public.gsb_admin_detach_images(p_paths text[])
returns void language plpgsql security definer set search_path = '' as $$
declare p text;
begin
  foreach p in array p_paths loop
    update public.rooms set bg_url = null, bg_width = null, bg_height = null, updated_at = now()
      where right(bg_url, char_length(p) + 13) = '/backgrounds/' || p;
    update public.board_snapshots set bg_url = null, bg_width = null, bg_height = null
      where right(bg_url, char_length(p) + 13) = '/backgrounds/' || p;
  end loop;
end $$;

-- ---------- 実行権限 ----------
revoke execute on function public.gsb_set_admin_password(text)     from public, anon, authenticated;
revoke execute on function public.gsb_admin_verify(text)           from public, anon, authenticated;
revoke execute on function public._gsb_admin_check(text)           from public, anon, authenticated;
revoke execute on function public.gsb_admin_delete_room(text)      from public, anon, authenticated;
revoke execute on function public.gsb_admin_detach_images(text[])  from public, anon, authenticated;
revoke execute on function public.gsb_admin_login(text)            from public;
revoke execute on function public.gsb_admin_logout(text)           from public;
revoke execute on function public.gsb_admin_overview(text)         from public;
grant execute on function public.gsb_admin_login(text)             to anon, authenticated;
grant execute on function public.gsb_admin_logout(text)            to anon, authenticated;
grant execute on function public.gsb_admin_overview(text)          to anon, authenticated;
grant execute on function public.gsb_admin_verify(text)            to service_role;
grant execute on function public.gsb_admin_delete_room(text)       to service_role;
grant execute on function public.gsb_admin_detach_images(text[])   to service_role;
