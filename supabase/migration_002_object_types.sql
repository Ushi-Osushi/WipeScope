-- =====================================================================
-- 変更2：オブジェクトの種類追加（攻撃範囲・フリーハンド）、透過度、枠サイズ
-- すでに schema.sql を実行済みのプロジェクトで、SQL Editor から実行してください。
-- （新しく作るプロジェクトは schema.sql → このファイルの順に実行）
-- 何度実行しても壊れません。
-- =====================================================================

alter table public.board_objects add column if not exists opacity double precision not null default 1;
alter table public.board_objects add column if not exists w double precision not null default 0.2;
alter table public.board_objects add column if not exists h double precision not null default 0.2;
alter table public.board_objects add column if not exists props jsonb not null default '{}'::jsonb;

alter table public.board_objects drop constraint if exists board_objects_type_check;
alter table public.board_objects add constraint board_objects_type_check
  check (type in ('player', 'aoe', 'enemy', 'drawing', 'waymark'));
alter table public.board_objects drop constraint if exists board_objects_opacity_check;
alter table public.board_objects add constraint board_objects_opacity_check check (opacity between 0 and 1);
alter table public.board_objects drop constraint if exists board_objects_wh_check;
alter table public.board_objects add constraint board_objects_wh_check check (w between 0.001 and 10 and h between 0.001 and 10);
alter table public.board_objects drop constraint if exists board_objects_props_check;
alter table public.board_objects add constraint board_objects_props_check
  check (jsonb_typeof(props) = 'object' and pg_column_size(props) <= 262144);

create or replace function public._write_objects(p_room_id text, p_objects jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_objects is null or jsonb_typeof(p_objects) <> 'array' or jsonb_array_length(p_objects) > 200 then
    raise exception 'invalid objects';
  end if;
  insert into public.board_objects as b
    (room_id, id, type, label, color, x, y, size, rotation, z, opacity, w, h, props, updated_at)
  select p_room_id, o.id, o.type, coalesce(o.label, ''), o.color, o.x, o.y,
         coalesce(o.size, 1), coalesce(o.rotation, 0), coalesce(o.z, 0),
         coalesce(o.opacity, 1), coalesce(o.w, 0.2), coalesce(o.h, 0.2), coalesce(o.props, '{}'::jsonb), now()
  from jsonb_to_recordset(p_objects) as o(id text, type text, label text, color text,
       x double precision, y double precision, size double precision, rotation double precision, z int,
       opacity double precision, w double precision, h double precision, props jsonb)
  on conflict (room_id, id) do update set
    type = excluded.type, label = excluded.label, color = excluded.color,
    x = excluded.x, y = excluded.y, size = excluded.size, rotation = excluded.rotation,
    z = excluded.z, opacity = excluded.opacity, w = excluded.w, h = excluded.h, props = excluded.props,
    updated_at = now();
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
      'bgHeight', r.bg_height, 'createdAt', r.created_at),
    'objects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'type', b.type, 'label', b.label, 'color', b.color, 'x', b.x, 'y', b.y,
        'size', b.size, 'rotation', b.rotation, 'z', b.z,
        'opacity', b.opacity, 'w', b.w, 'h', b.h, 'props', b.props) order by b.z)
      from public.board_objects b where b.room_id = r.id), '[]'::jsonb))
  from public.rooms r where r.id = p_id;
$$;

-- create or replace で権限が変わらないことの念のための再設定
revoke execute on function public._write_objects(text, jsonb) from public, anon, authenticated;
revoke execute on function public.get_room(text) from public;
grant execute on function public.get_room(text) to anon, authenticated;
