-- =====================================================================
-- ギミック共有ボード：Supabase 初期設定SQL
-- Supabase ダッシュボード → SQL Editor に全文を貼り付けて「Run」してください。
-- 何度実行しても壊れないように作ってあります。
--
-- セキュリティ方針
--  * テーブルは RLS を有効にしたうえでポリシーを作らない
--    → ブラウザ（anon キー）からテーブルを直接読む・一覧取得することはできない
--  * 読み書きは「ルームIDを引数に取る関数（RPC）」経由のみ
--    → ルームID（推測困難な22文字）を知っている人だけがそのルームを操作できる
-- =====================================================================

-- ---------- テーブル ----------
create table if not exists public.rooms (
  id          text primary key check (id ~ '^[A-Za-z0-9_-]{16,64}$'),
  name        text not null check (char_length(name) between 1 and 60),
  bg_url      text check (bg_url is null or (bg_url ~ '^https://' and char_length(bg_url) <= 1000)),
  bg_width    int  check (bg_width is null or bg_width between 1 and 20000),
  bg_height   int  check (bg_height is null or bg_height between 1 and 20000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.board_objects (
  room_id     text not null references public.rooms(id) on delete cascade,
  id          text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  type        text not null check (type in ('player', 'waymark', 'enemy')),
  label       text not null default '' check (char_length(label) <= 20),
  color       text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  x           double precision not null check (x between 0 and 1),
  y           double precision not null check (y between 0 and 1),
  size        double precision not null default 1 check (size between 0.2 and 5),
  rotation    double precision not null default 0,
  z           int not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (room_id, id)
);

alter table public.rooms enable row level security;
alter table public.board_objects enable row level security;
revoke all on public.rooms, public.board_objects from anon, authenticated;

-- ---------- 内部用：オブジェクト一括書き込み ----------
create or replace function public._write_objects(p_room_id text, p_objects jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_objects is null or jsonb_typeof(p_objects) <> 'array' or jsonb_array_length(p_objects) > 200 then
    raise exception 'invalid objects';
  end if;
  insert into public.board_objects as b (room_id, id, type, label, color, x, y, size, rotation, z, updated_at)
  select p_room_id, o.id, o.type, coalesce(o.label, ''), o.color, o.x, o.y,
         coalesce(o.size, 1), coalesce(o.rotation, 0), coalesce(o.z, 0), now()
  from jsonb_to_recordset(p_objects) as o(id text, type text, label text, color text,
       x double precision, y double precision, size double precision, rotation double precision, z int)
  on conflict (room_id, id) do update set
    type = excluded.type, label = excluded.label, color = excluded.color,
    x = excluded.x, y = excluded.y, size = excluded.size, rotation = excluded.rotation,
    z = excluded.z, updated_at = now();
  if (select count(*) from public.board_objects where room_id = p_room_id) > 200 then
    raise exception 'too many objects (max 200)';
  end if;
  update public.rooms set updated_at = now() where id = p_room_id;
end $$;

-- ---------- 公開関数（RPC） ----------
create or replace function public.create_room(p_id text, p_name text, p_objects jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.rooms (id, name) values (p_id, p_name);
  perform public._write_objects(p_id, p_objects);
end $$;

create or replace function public.get_room(p_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'room', jsonb_build_object(
      'id', r.id, 'name', r.name, 'bgUrl', r.bg_url, 'bgWidth', r.bg_width,
      'bgHeight', r.bg_height, 'createdAt', r.created_at),
    'objects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'type', b.type, 'label', b.label, 'color', b.color, 'x', b.x, 'y', b.y,
        'size', b.size, 'rotation', b.rotation, 'z', b.z) order by b.z)
      from public.board_objects b where b.room_id = r.id), '[]'::jsonb))
  from public.rooms r where r.id = p_id;
$$;

create or replace function public.update_room(p_id text, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.rooms set
    name      = case when p_patch ? 'name'     then p_patch->>'name' else name end,
    bg_url    = case when p_patch ? 'bgUrl'    then p_patch->>'bgUrl' else bg_url end,
    bg_width  = case when p_patch ? 'bgWidth'  then (p_patch->>'bgWidth')::int else bg_width end,
    bg_height = case when p_patch ? 'bgHeight' then (p_patch->>'bgHeight')::int else bg_height end,
    updated_at = now()
  where id = p_id;
  if not found then raise exception 'room not found'; end if;
end $$;

create or replace function public.upsert_objects(p_room_id text, p_objects jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public._write_objects(p_room_id, p_objects);
end $$;

create or replace function public.delete_objects(p_room_id text, p_ids text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.board_objects where room_id = p_room_id and id = any(p_ids);
  update public.rooms set updated_at = now() where id = p_room_id;
end $$;

create or replace function public.replace_objects(p_room_id text, p_objects jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.rooms where id = p_room_id) then raise exception 'room not found'; end if;
  delete from public.board_objects where room_id = p_room_id;
  perform public._write_objects(p_room_id, p_objects);
end $$;

-- Storage のポリシーから使う：ルームが存在するか
create or replace function public.room_exists(p_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.rooms where id = p_id);
$$;

-- 実行権限：公開関数だけを anon（未ログインのブラウザ）に許可
revoke execute on function public._write_objects(text, jsonb)    from public, anon, authenticated;
revoke execute on function public.create_room(text, text, jsonb)  from public;
revoke execute on function public.get_room(text)                  from public;
revoke execute on function public.update_room(text, jsonb)        from public;
revoke execute on function public.upsert_objects(text, jsonb)     from public;
revoke execute on function public.delete_objects(text, text[])    from public;
revoke execute on function public.replace_objects(text, jsonb)    from public;
revoke execute on function public.room_exists(text)               from public;
grant execute on function public.create_room(text, text, jsonb)   to anon, authenticated;
grant execute on function public.get_room(text)                   to anon, authenticated;
grant execute on function public.update_room(text, jsonb)         to anon, authenticated;
grant execute on function public.upsert_objects(text, jsonb)      to anon, authenticated;
grant execute on function public.delete_objects(text, text[])     to anon, authenticated;
grant execute on function public.replace_objects(text, jsonb)     to anon, authenticated;
grant execute on function public.room_exists(text)                to anon, authenticated;

-- ---------- 背景画像用ストレージ ----------
-- 公開バケット（URLを知っていれば画像を表示可能。一覧取得は不可）
-- 形式：PNG / JPEG / WebP、1ファイル 5MB まで
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('backgrounds', 'backgrounds', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- アップロードは「存在するルームID/ファイル名」の形のパスにだけ許可（上書き・削除は不可）
drop policy if exists "gsb upload backgrounds" on storage.objects;
create policy "gsb upload backgrounds" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'backgrounds'
    and array_length(storage.foldername(name), 1) = 1
    and public.room_exists((storage.foldername(name))[1])
  );
