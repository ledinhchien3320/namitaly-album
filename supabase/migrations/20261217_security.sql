-- Security pack, 2026-12-17
-- 1. album password: 10 wrong tries in 15 minutes locks that album's password box for 15 minutes
-- 2. picks cannot change on the server once the couple has submitted
-- 3. staff sign-up is invite-only
-- 4. weekly in-database snapshot + admin export

-- ---------- 1 + 2: one gate for every public call; wrong passwords are recorded, never rolled back ----------
create table if not exists public.unlock_failures (
  id bigint generated always as identity primary key,
  album_id uuid not null references public.albums(id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists unlock_failures_album_at on public.unlock_failures(album_id, at);
alter table public.unlock_failures enable row level security;
revoke all on public.unlock_failures from anon, authenticated;

-- returns the album and a status: ok | not_found | expired | locked | too_many
create or replace function public._gate(p_slug text, p_password text, out a public.albums, out status text)
language plpgsql security definer set search_path = public as $$
begin
  select * into a from public.albums where slug = lower(trim(p_slug));
  if not found then status := 'not_found'; return; end if;
  if a.expires_at is not null and a.expires_at < now() then status := 'expired'; return; end if;
  if coalesce(a.password, '') = '' then status := 'ok'; return; end if;
  if (select count(*) from public.unlock_failures f where f.album_id = a.id and f.at > now() - interval '15 minutes') >= 10 then
    status := 'too_many'; return;
  end if;
  if coalesce(p_password, '') = a.password then status := 'ok'; return; end if;
  if coalesce(p_password, '') <> '' then
    insert into public.unlock_failures(album_id) values (a.id);
    delete from public.unlock_failures where at < now() - interval '1 day';
  end if;
  status := 'locked';
end $$;
revoke all on function public._gate(text, text) from public, anon, authenticated;

create or replace function public.public_album(p_slug text, p_password text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
       'allow_download', a.allow_download, 'download_quality', a.download_quality, 'notes', a.notes,
       'submitted_at', a.submitted_at, 'expires_at', a.expires_at,
       'cover', (select drive_id from public.photos where id = a.cover_photo_id)),
    'studio', st || jsonb_build_object('address', s.address, 'website', s.website, 'facebook', s.facebook, 'zalo', s.zalo),
    'photos', coalesce((select jsonb_agg(jsonb_build_array(p.kind, p.drive_id, p.name, p.base_name, p.width, p.height) order by p.kind, p.name)
               from public.photos p where p.album_id = a.id and not p.hidden), '[]'::jsonb),
    'marks', coalesce((select jsonb_object_agg(m.base_name, jsonb_build_array(m.liked, m.selected))
               from public.marks m where m.album_id = a.id and (m.liked or m.selected)), '{}'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'base', c.base_name, 'author', c.author, 'name', c.author_name, 'body', c.body, 'at', c.created_at) order by c.created_at)
               from public.comments c where c.album_id = a.id), '[]'::jsonb)
  );
end $$;

create or replace function public.public_set_mark(p_slug text, p_password text, p_base text, p_field text, p_value boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g record; a public.albums; n int;
begin
  select * into g from public._gate(p_slug, p_password);
  if g.status <> 'ok' then return jsonb_build_object('ok', false, 'reason', g.status); end if;
  a := g.a;
  if p_field not in ('liked', 'selected') then return jsonb_build_object('ok', false, 'reason', 'bad_field'); end if;
  if p_field = 'selected' and a.submitted_at is not null then return jsonb_build_object('ok', false, 'reason', 'submitted'); end if;
  if not exists(select 1 from public.photos where album_id = a.id and base_name = p_base and not hidden) then
    return jsonb_build_object('ok', false, 'reason', 'bad_photo');
  end if;
  if p_field = 'selected' and p_value and a.max_selections is not null then
    select count(*) into n from public.marks where album_id = a.id and selected and base_name <> p_base;
    if n >= a.max_selections then return jsonb_build_object('ok', false, 'reason', 'limit', 'limit', a.max_selections); end if;
  end if;
  insert into public.marks(album_id, base_name, liked, selected)
  values (a.id, p_base, p_field = 'liked' and p_value, p_field = 'selected' and p_value)
  on conflict (album_id, base_name) do update set
    liked = case when p_field = 'liked' then p_value else public.marks.liked end,
    selected = case when p_field = 'selected' then p_value else public.marks.selected end,
    updated_at = now();
  return jsonb_build_object('ok', true, 'selected', (select count(*) from public.marks where album_id = a.id and selected));
end $$;

create or replace function public.public_add_comment(p_slug text, p_password text, p_base text, p_body text, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g record; a public.albums; c public.comments;
begin
  select * into g from public._gate(p_slug, p_password);
  if g.status <> 'ok' then return jsonb_build_object('ok', false, 'reason', g.status); end if;
  a := g.a;
  if coalesce(trim(p_body), '') = '' then return jsonb_build_object('ok', false, 'reason', 'empty'); end if;
  if not exists(select 1 from public.photos where album_id = a.id and base_name = p_base) then return jsonb_build_object('ok', false, 'reason', 'bad_photo'); end if;
  if (select count(*) from public.comments where album_id = a.id and created_at > now() - interval '1 minute') > 30 then
    return jsonb_build_object('ok', false, 'reason', 'slow_down');
  end if;
  insert into public.comments(album_id, base_name, author, author_name, body)
  values (a.id, p_base, 'customer', nullif(left(trim(p_name), 60), ''), left(trim(p_body), 2000)) returning * into c;
  return jsonb_build_object('ok', true, 'id', c.id, 'base', c.base_name, 'author', c.author, 'name', c.author_name, 'body', c.body, 'at', c.created_at);
end $$;

create or replace function public.public_submit(p_slug text, p_password text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g record;
begin
  select * into g from public._gate(p_slug, p_password);
  if g.status <> 'ok' then return jsonb_build_object('ok', false, 'reason', g.status); end if;
  if (g.a).submitted_at is null then update public.albums set submitted_at = now() where id = (g.a).id; end if;
  return jsonb_build_object('ok', true, 'submitted_at', coalesce((g.a).submitted_at, now()));
end $$;

drop function if exists public._open_album(text, text);
grant execute on function public.public_album(text, text), public.public_set_mark(text, text, text, text, boolean),
  public.public_add_comment(text, text, text, text, text), public.public_submit(text, text) to anon, authenticated;

-- ---------- 3: invite-only staff accounts ----------
create table if not exists public.staff_invites (
  email text primary key check (email = lower(trim(email)) and email like '%@%'),
  invited_at timestamptz not null default now(),
  invited_by uuid references auth.users(id) on delete set null
);
alter table public.staff_invites enable row level security;
drop policy if exists invites_admin_all on public.staff_invites;
create policy invites_admin_all on public.staff_invites for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from public.staff where role = 'admin') then
    insert into public.staff(user_id, email, role) values (new.id, new.email, 'admin');
  elsif exists(select 1 from public.staff_invites where email = lower(trim(new.email))) then
    insert into public.staff(user_id, email, role) values (new.id, new.email, 'staff');
    delete from public.staff_invites where email = lower(trim(new.email));
  else
    raise exception 'not_invited';
  end if;
  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ---------- 4: weekly snapshot (kept 8 weeks) + admin export ----------
create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;
create table if not exists backup.snapshots (
  id bigint generated always as identity primary key,
  taken_at timestamptz not null default now(),
  data jsonb not null
);

create or replace function public._export_all()
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'exported_at', now(),
    'studio_settings', (select coalesce(jsonb_agg(t), '[]') from public.studio_settings t),
    'staff', (select coalesce(jsonb_agg(t), '[]') from public.staff t),
    'albums', (select coalesce(jsonb_agg(t), '[]') from public.albums t),
    'photos', (select coalesce(jsonb_agg(t), '[]') from public.photos t),
    'marks', (select coalesce(jsonb_agg(t), '[]') from public.marks t),
    'comments', (select coalesce(jsonb_agg(t), '[]') from public.comments t)
  );
$$;
revoke all on function public._export_all() from public, anon, authenticated;

create or replace function public.admin_export()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return public._export_all();
end $$;
revoke all on function public.admin_export() from public, anon;
grant execute on function public.admin_export() to authenticated;

create or replace function backup.take_snapshot()
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into backup.snapshots(data) values (public._export_all());
  delete from backup.snapshots where id not in (select id from backup.snapshots order by taken_at desc limit 8);
end $$;
revoke all on function backup.take_snapshot() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'namitaly-weekly-snapshot';
-- Sunday 03:00 Vietnam time
select cron.schedule('namitaly-weekly-snapshot', '0 20 * * 6', 'select backup.take_snapshot()');
