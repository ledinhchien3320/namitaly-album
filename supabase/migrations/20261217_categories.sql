-- Selection categories (ảnh album / phóng / bàn / file) with per-package quotas.
-- One photo sits in at most one category. The couple must fill each category exactly; more needs the studio.

alter table public.studio_settings
  add column if not exists categories jsonb not null default
  '[{"key":"album","name":"Ảnh album"},{"key":"phong","name":"Ảnh phóng"},{"key":"ban","name":"Ảnh bàn"},{"key":"file","name":"Ảnh file"}]'::jsonb;

create table if not exists public.packages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  quotas jsonb not null default '{}'::jsonb,   -- {"album": 60, "phong": 2, ...}
  sort int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.packages enable row level security;
drop policy if exists packages_staff_read on public.packages;
drop policy if exists packages_admin_write on public.packages;
create policy packages_staff_read on public.packages for select to authenticated using (public.is_staff());
create policy packages_admin_write on public.packages for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- the album keeps its own copy: [{"key":"phong","name":"Ảnh phóng","quota":2}, ...]; null = one plain "chọn" list
alter table public.albums add column if not exists categories jsonb;
alter table public.albums add column if not exists package_name text;
alter table public.marks add column if not exists category text;

create or replace function public.public_album(p_slug text, p_password text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare g record; a public.albums; s public.studio_settings; st jsonb;
begin
  select * into s from public.studio_settings where id = 1;
  st := jsonb_build_object('name', s.studio_name, 'logo', s.logo_url, 'hotline', s.hotline);
  select * into g from public._gate(p_slug, p_password);
  a := g.a;
  if g.status in ('locked', 'too_many') then
    return jsonb_build_object('status', 'locked', 'too_many', g.status = 'too_many',
      'title', a.title, 'cover', (select drive_id from public.photos where id = a.cover_photo_id), 'studio', st);
  end if;
  if g.status <> 'ok' then return jsonb_build_object('status', g.status, 'studio', st); end if;
  return jsonb_build_object(
    'status', 'ok',
    'album', jsonb_build_object('title', a.title, 'slug', a.slug, 'max_selections', a.max_selections,
       'categories', a.categories,
       'allow_download', a.allow_download, 'download_quality', a.download_quality, 'notes', a.notes,
       'submitted_at', a.submitted_at, 'expires_at', a.expires_at,
       'cover', (select drive_id from public.photos where id = a.cover_photo_id)),
    'studio', st || jsonb_build_object('address', s.address, 'website', s.website, 'facebook', s.facebook, 'zalo', s.zalo),
    'photos', coalesce((select jsonb_agg(jsonb_build_array(p.kind, p.drive_id, p.name, p.base_name, p.width, p.height) order by p.kind, p.name)
               from public.photos p where p.album_id = a.id and not p.hidden), '[]'::jsonb),
    'marks', coalesce((select jsonb_object_agg(m.base_name, jsonb_build_array(m.liked, m.selected, m.category))
               from public.marks m where m.album_id = a.id and (m.liked or m.selected)), '{}'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'base', c.base_name, 'author', c.author, 'name', c.author_name, 'body', c.body, 'at', c.created_at) order by c.created_at)
               from public.comments c where c.album_id = a.id), '[]'::jsonb)
  );
end $$;

-- p_category null takes the photo out of whatever category it was in
create or replace function public.public_set_category(p_slug text, p_password text, p_base text, p_category text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g record; a public.albums; cat jsonb; n int;
begin
  select * into g from public._gate(p_slug, p_password);
  if g.status <> 'ok' then return jsonb_build_object('ok', false, 'reason', g.status); end if;
  a := g.a;
  if a.submitted_at is not null then return jsonb_build_object('ok', false, 'reason', 'submitted'); end if;
  if a.categories is null then return jsonb_build_object('ok', false, 'reason', 'no_categories'); end if;
  if not exists(select 1 from public.photos where album_id = a.id and base_name = p_base and not hidden) then
    return jsonb_build_object('ok', false, 'reason', 'bad_photo');
  end if;
  if p_category is not null then
    select c into cat from jsonb_array_elements(a.categories) c where c->>'key' = p_category;
    if cat is null then return jsonb_build_object('ok', false, 'reason', 'bad_category'); end if;
    select count(*) into n from public.marks where album_id = a.id and category = p_category and base_name <> p_base;
    if n >= coalesce((cat->>'quota')::int, 0) then
      return jsonb_build_object('ok', false, 'reason', 'limit', 'name', cat->>'name', 'limit', (cat->>'quota')::int);
    end if;
  end if;
  insert into public.marks(album_id, base_name, liked, selected, category)
  values (a.id, p_base, false, p_category is not null, p_category)
  on conflict (album_id, base_name) do update set
    selected = p_category is not null, category = p_category, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.public_set_category(text, text, text, text) from public;
grant execute on function public.public_set_category(text, text, text, text) to anon, authenticated;

create or replace function public.public_submit(p_slug text, p_password text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g record; a public.albums; missing jsonb;
begin
  select * into g from public._gate(p_slug, p_password);
  if g.status <> 'ok' then return jsonb_build_object('ok', false, 'reason', g.status); end if;
  a := g.a;
  if a.categories is not null and a.submitted_at is null then
    select coalesce(jsonb_agg(jsonb_build_object('name', c->>'name', 'need', (c->>'quota')::int - n.cnt)), '[]'::jsonb) into missing
    from jsonb_array_elements(a.categories) c
    cross join lateral (select count(*)::int cnt from public.marks m where m.album_id = a.id and m.category = c->>'key') n
    where n.cnt < (c->>'quota')::int;
    if jsonb_array_length(missing) > 0 then return jsonb_build_object('ok', false, 'reason', 'incomplete', 'missing', missing); end if;
  end if;
  if a.submitted_at is null then update public.albums set submitted_at = now() where id = a.id; end if;
  return jsonb_build_object('ok', true, 'submitted_at', coalesce(a.submitted_at, now()));
end $$;

-- Copy RAW: 'items' carries the category folder for each code; older app versions keep reading 'codes'
create or replace function public.raw_copy_queue()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'title', a.title, 'nas_folder', a.nas_folder, 'submitted_at', a.submitted_at,
    'codes', (select coalesce(jsonb_agg(x.code order by x.code), '[]'::jsonb) from (
                select coalesce((select regexp_replace(p.name, '\.[^.]+$', '') from public.photos p
                   where p.album_id = a.id and p.base_name = m.base_name and p.kind = 'original' limit 1), m.base_name) code
                from public.marks m where m.album_id = a.id and m.selected) x),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'folder', x.folder) order by x.folder, x.code), '[]'::jsonb) from (
                select coalesce((select regexp_replace(p.name, '\.[^.]+$', '') from public.photos p
                   where p.album_id = a.id and p.base_name = m.base_name and p.kind = 'original' limit 1), m.base_name) code,
                  coalesce((select c->>'name' from jsonb_array_elements(a.categories) c where c->>'key' = m.category), '') folder
                from public.marks m where m.album_id = a.id and m.selected) x),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('code', c.base_name, 'text', c.body) order by c.created_at), '[]'::jsonb)
              from public.comments c where c.album_id = a.id and c.author = 'customer')
  ) order by a.submitted_at), '[]'::jsonb)
  from public.albums a
  where public.is_staff()
    and a.submitted_at is not null
    and coalesce(a.nas_folder, '') <> ''
    and (a.raw_copied_at is null or a.raw_copied_at < a.submitted_at);
$$;

-- the overview view must be rebuilt to pick up the new album columns
drop view if exists public.album_overview;
create view public.album_overview with (security_invoker = true) as
select a.*,
  (select count(*) from public.photos p where p.album_id = a.id and p.kind = 'original') as original_count,
  (select count(*) from public.photos p where p.album_id = a.id and p.kind = 'edited') as edited_count,
  (select count(*) from public.marks m where m.album_id = a.id and m.selected) as selected_count,
  (select count(*) from public.marks m where m.album_id = a.id and m.liked) as liked_count,
  (select count(*) from public.comments c where c.album_id = a.id and c.author = 'customer') as comment_count,
  (select p.drive_id from public.photos p where p.id = a.cover_photo_id) as cover_drive_id
from public.albums a;
revoke all on public.album_overview from anon;
grant select on public.album_overview to authenticated;

create or replace function public._export_all()
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'exported_at', now(),
    'studio_settings', (select coalesce(jsonb_agg(t), '[]') from public.studio_settings t),
    'packages', (select coalesce(jsonb_agg(t), '[]') from public.packages t),
    'staff', (select coalesce(jsonb_agg(t), '[]') from public.staff t),
    'albums', (select coalesce(jsonb_agg(t), '[]') from public.albums t),
    'photos', (select coalesce(jsonb_agg(t), '[]') from public.photos t),
    'marks', (select coalesce(jsonb_agg(t), '[]') from public.marks t),
    'comments', (select coalesce(jsonb_agg(t), '[]') from public.comments t)
  );
$$;
revoke all on function public._export_all() from public, anon, authenticated;
