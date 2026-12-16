-- Studio notifications: Telegram + browser push when a couple submits or writes a note.
create extension if not exists pg_net;

create table if not exists public.notify_config (
  id int primary key default 1 check (id = 1),
  telegram_token text,
  telegram_chats jsonb not null default '[]'::jsonb,   -- [{"id": 123, "title": "Namitaly hậu kỳ"}]
  on_submit boolean not null default true,
  on_comment boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.notify_config(id) values (1) on conflict do nothing;
alter table public.notify_config enable row level security;
drop policy if exists notify_admin_all on public.notify_config;
create policy notify_admin_all on public.notify_config for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- service-role only (no policies): holds the browser-push signing key
create table if not exists public.notify_secrets (name text primary key, value text not null);
alter table public.notify_secrets enable row level security;
revoke all on public.notify_secrets from anon, authenticated;

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  label text,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid() and public.is_staff()) with check (user_id = auth.uid() and public.is_staff());

create table if not exists public.notify_outbox (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('submitted', 'comment')),
  album_id uuid not null references public.albums(id) on delete cascade,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error text
);
create index if not exists notify_outbox_pending on public.notify_outbox(created_at) where sent_at is null;
alter table public.notify_outbox enable row level security;
revoke all on public.notify_outbox from anon, authenticated;

-- asks the notify function to send whatever is waiting; it reads the queue itself, so the call carries no data
create or replace function public._notify_kick()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://zyttszqgiuighxhygcan.supabase.co/functions/v1/notify',
    body := '{"action":"drain"}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb);
end $$;
revoke all on function public._notify_kick() from public, anon, authenticated;

create or replace function public._on_album_submitted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.submitted_at is null and new.submitted_at is not null then
    insert into public.notify_outbox(kind, album_id) values ('submitted', new.id);
    perform public._notify_kick();
  end if;
  return new;
end $$;
revoke all on function public._on_album_submitted() from public, anon, authenticated;
drop trigger if exists album_submitted_notify on public.albums;
create trigger album_submitted_notify after update of submitted_at on public.albums
  for each row execute function public._on_album_submitted();

-- notes are gathered for two minutes and sent together, so ten quick notes make one message
create or replace function public._on_customer_comment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.author = 'customer' then insert into public.notify_outbox(kind, album_id) values ('comment', new.album_id); end if;
  return new;
end $$;
revoke all on function public._on_customer_comment() from public, anon, authenticated;
drop trigger if exists comment_notify on public.comments;
create trigger comment_notify after insert on public.comments
  for each row execute function public._on_customer_comment();

select cron.unschedule(jobid) from cron.job where jobname = 'namitaly-notify';
select cron.schedule('namitaly-notify', '*/2 * * * *',
  $$select public._notify_kick() where exists (select 1 from public.notify_outbox where sent_at is null and created_at > now() - interval '1 day')$$);
