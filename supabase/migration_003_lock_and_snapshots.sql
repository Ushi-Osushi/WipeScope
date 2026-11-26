-- =====================================================================
-- 変更3：オブジェクトのロック、保存データ（名前を付けて保存・一覧・読み込み）、タイトル表示
-- schema.sql → migration_002 → このファイル の順に SQL Editor で実行してください。
-- 何度実行しても壊れません。
-- =====================================================================

alter table public.board_objects add column if not exists locked boolean not null default false;
alter table public.rooms add column if not exists title text;
alter table public.rooms drop constraint if exists rooms_title_check;
alter table public.rooms add constraint rooms_title_check check (title is null or char_length(title) <= 60);

-- 保存データ：背景画像とオブジェクト一覧をまとめて保存（ルームごと・同名は上書き）
create table if not exists public.board_snapshots (
  id          uuid primary key default gen_random_uuid(),
  room_id     text not null references public.rooms(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  bg_url      text check (bg_url is null or (bg_url ~ '^https://' and char_length(bg_url) <= 1000)),
  bg_width    int check (bg_width is null or bg_width between 1 and 20000),
  bg_height   int check (bg_height is null or bg_height between 1 and 20000),
  objects     jsonb not null check (jsonb_typeof(objects) = 'array' and jsonb_array_length(objects) <= 200
                                    and pg_column_size(objects) <= 3000000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (room_id, name)
);
alter table public.board_snapshots enable row level security;
revoke all on public.board_snapshots from anon, authenticated;

-- ---------- 既存関数の更新（locked / title を追加） ----------
create or replace function public._write_objects(p_room_id text, p_objects jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_objects is null or jsonb_typeof(p_objects) <> 'array' or jsonb_array_length(p_objects) > 200 then
    raise exception 'invalid objects';
  end if;
  insert into public.board_objects as b
    (room_id, id, type, label, color, x, y, size, rotation, z, opacity, w, h, props, locked, updated_at)
  select p_room_id, o.id, o.type, coalesce(o.label, ''), o.color, o.x, o.y,
         coalesce(o.size, 1), coalesce(o.rotation, 0), coalesce(o.z, 0),
         coalesce(o.opacity, 1), coalesce(o.w, 0.2), coalesce(o.h, 0.2), coalesce(o.props, '{}'::jsonb),
         coalesce(o.locked, false), now()
  from jsonb_to_recordset(p_objects) as o(id text, type text, label text, color text,
       x double precision, y double precision, size double precision, rotation double precision, z int,
       opacity double precision, w double precision, h double precision, props jsonb, locked boolean)
  on conflict (room_id, id) do update set
    type = excluded.type, label = excluded.label, color = excluded.color,
    x = excluded.x, y = excluded.y, size = excluded.size, rotation = excluded.rotation,
    z = excluded.z, opacity = excluded.opacity, w = excluded.w, h = excluded.h, props = excluded.props,
    locked = excluded.locked, updated_at = now();
  if (select count(*) from public.board_objects where room_id = p_room_id) > 200 then
    raise exception 'too many objects (max 200)';
  end if;
  update public.rooms set updated_at = now() where id = p_room_id;
end $$;

create or replace function public.get_room(p_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'room', jsonb_build_object(
      'id', r.id, 'name', r.name, 'bgUrl', r.bg_url, 'bgWidth', r.bg_width,
      'bgHeight', r.bg_height, 'title', r.title, 'createdAt', r.created_at),
    'objects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'type', b.type, 'label', b.label, 'color', b.color, 'x', b.x, 'y', b.y,
        'size', b.size, 'rotation', b.rotation, 'z', b.z,
        'opacity', b.opacity, 'w', b.w, 'h', b.h, 'props', b.props, 'locked', b.locked) order by b.z)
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
    title     = case when p_patch ? 'title'    then nullif(p_patch->>'title', '') else title end,
    updated_at = now()
  where id = p_id;
  if not found then raise exception 'room not found'; end if;
end $$;

-- ---------- 保存データ用の関数 ----------
create or replace function public.save_snapshot(p_room_id text, p_name text, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.rooms where id = p_room_id) then raise exception 'room not found'; end if;
  insert into public.board_snapshots (room_id, name, bg_url, bg_width, bg_height, objects)
  values (p_room_id, p_name, p_data->>'bgUrl', (p_data->>'bgWidth')::int, (p_data->>'bgHeight')::int,
          coalesce(p_data->'objects', '[]'::jsonb))
  on conflict (room_id, name) do update set
    bg_url = excluded.bg_url, bg_width = excluded.bg_width, bg_height = excluded.bg_height,
    objects = excluded.objects, updated_at = now();
  if (select count(*) from public.board_snapshots where room_id = p_room_id) > 50 then
    raise exception '保存できるのは50件までです。不要な保存データを削除してください';
  end if;
end $$;

create or replace function public.list_snapshots(p_room_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'updatedAt', s.updated_at,
    'count', jsonb_array_length(s.objects), 'hasBg', s.bg_url is not null) order by s.updated_at desc), '[]'::jsonb)
  from public.board_snapshots s where s.room_id = p_room_id;
$$;

create or replace function public.get_snapshot(p_room_id text, p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'bgUrl', s.bg_url, 'bgWidth', s.bg_width,
                            'bgHeight', s.bg_height, 'objects', s.objects)
  from public.board_snapshots s where s.room_id = p_room_id and s.id = p_id;
$$;

create or replace function public.delete_snapshot(p_room_id text, p_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.board_snapshots where room_id = p_room_id and id = p_id;
$$;

-- ---------- 実行権限 ----------
revoke execute on function public._write_objects(text, jsonb)          from public, anon, authenticated;
revoke execute on function public.get_room(text)                        from public;
revoke execute on function public.update_room(text, jsonb)              from public;
revoke execute on function public.save_snapshot(text, text, jsonb)      from public;
revoke execute on function public.list_snapshots(text)                  from public;
revoke execute on function public.get_snapshot(text, uuid)              from public;
revoke execute on function public.delete_snapshot(text, uuid)           from public;
grant execute on function public.get_room(text)                         to anon, authenticated;
grant execute on function public.update_room(text, jsonb)               to anon, authenticated;
grant execute on function public.save_snapshot(text, text, jsonb)       to anon, authenticated;
grant execute on function public.list_snapshots(text)                   to anon, authenticated;
grant execute on function public.get_snapshot(text, uuid)               to anon, authenticated;
grant execute on function public.delete_snapshot(text, uuid)            to anon, authenticated;
