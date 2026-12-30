-- 021: Native push notifications (FCM HTTP v1 via Capacitor Push Notifications)
--
-- 1. public.device_tokens: one row per device FCM registration token. A device
--    belongs to whoever is signed in on it, so registering a token that already
--    exists reassigns it to the caller (the old account stops receiving pushes
--    on that phone). RLS keeps tokens private to their owner; the
--    push-dispatch Edge Function reads them with the service role.
-- 2. register_device_token / unregister_device_token RPCs (SECURITY DEFINER)
--    so the token upsert is safe under RLS.
-- 3. on_notification_push: after a notification row is inserted (likes,
--    comments, follows, messages, new posts, reposts ...), call the
--    push-dispatch Edge Function through pg_net. Only fires when the recipient
--    has at least one registered device, and only when the shared secret has
--    been stored in Vault as `push_dispatch_key`.
--
-- NOTE: blocks are separated by blank lines (scripts/apply-migration.cjs runs
-- each block separately), so function bodies below contain no blank lines.

create table if not exists public.device_tokens (
  token text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null default 'android' check (platform in ('android', 'ios', 'web')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_device_tokens_user on public.device_tokens(user_id);

alter table public.device_tokens enable row level security;

drop policy if exists "device_tokens_select_own" on public.device_tokens;
create policy "device_tokens_select_own"
  on public.device_tokens for select
  using (auth.uid() = user_id);

drop policy if exists "device_tokens_delete_own" on public.device_tokens;
create policy "device_tokens_delete_own"
  on public.device_tokens for delete
  using (auth.uid() = user_id);

revoke all on public.device_tokens from anon, authenticated;
grant select, delete on public.device_tokens to authenticated;

create or replace function public.register_device_token(p_token text, p_platform text default 'android')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_platform text := case when p_platform in ('android', 'ios', 'web') then p_platform else 'android' end;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  if p_token is null or length(trim(p_token)) < 16 then
    raise exception 'invalid device token';
  end if;
  insert into public.device_tokens (token, user_id, platform)
  values (p_token, v_uid, v_platform)
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        updated_at = now();
end;
$$;

revoke execute on function public.register_device_token(text, text) from public, anon;
grant execute on function public.register_device_token(text, text) to authenticated;

create or replace function public.unregister_device_token(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.device_tokens
  where token = p_token
    and user_id = auth.uid();
end;
$$;

revoke execute on function public.unregister_device_token(text) from public, anon;
grant execute on function public.unregister_device_token(text) to authenticated;

create or replace function public.handle_notification_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if not exists (select 1 from public.device_tokens dt where dt.user_id = new.user_id) then
    return new;
  end if;
  select ds.decrypted_secret into v_key
  from vault.decrypted_secrets ds
  where ds.name = 'push_dispatch_key'
  limit 1;
  if v_key is null or v_key = '' then
    return new;
  end if;
  perform net.http_post(
    url := 'https://kmytntswmrctsxqwlscx.supabase.co/functions/v1/push-dispatch',
    body := jsonb_build_object('notification_id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-key', v_key),
    timeout_milliseconds := 5000
  );
  return new;
end;
$$;

revoke execute on function public.handle_notification_push() from public, anon, authenticated;

drop trigger if exists on_notification_push on public.notifications;
create trigger on_notification_push
  after insert on public.notifications
  for each row execute function public.handle_notification_push();
