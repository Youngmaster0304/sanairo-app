-- ============================================================================
-- Sanairo - Private group chat reads + repost / save / share counts
-- ============================================================================
-- Safe to run more than once.
-- ============================================================================

-- 1) Group chat: only members (and the group owner) can read messages ------
--    Previously every signed-in user could read any community's chat.
--    drop every existing SELECT/ALL policy on community_posts, whatever its
--    name, then add one member-only read policy.
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'community_posts'
      and cmd in ('SELECT', 'ALL')
  loop
    execute format('drop policy if exists %I on public.community_posts', pol.policyname);
  end loop;
end $$;

drop policy if exists "community_posts_members_read" on public.community_posts;
create policy "community_posts_members_read"
  on public.community_posts for select
  using (
    exists (
      select 1 from public.community_members m
      where m.community_id = community_posts.community_id
        and m.user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.communities c
      where c.id = community_posts.community_id
        and c.created_by = (select auth.uid())
    )
  );

-- 2) Post counts: reposts, saves and shares ---------------------------------
alter table public.posts add column if not exists repost_count integer not null default 0;
alter table public.posts add column if not exists save_count integer not null default 0;
alter table public.posts add column if not exists share_count integer not null default 0;

-- Shares are logged when a viewer sends a post out of the app.
create table if not exists public.post_shares (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_post_shares_post_id on public.post_shares (post_id);

alter table public.post_shares enable row level security;

drop policy if exists "post_shares_insert_own" on public.post_shares;
create policy "post_shares_insert_own"
  on public.post_shares for insert
  with check (user_id = (select auth.uid()));

-- 3) Keep the counts in sync with the rows ----------------------------------
create or replace function public.sync_post_repost_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set repost_count = coalesce(repost_count, 0) + 1 where id = new.post_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.posts set repost_count = greatest(coalesce(repost_count, 0) - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end $$;

drop trigger if exists on_post_repost_count on public.post_reposts;
create trigger on_post_repost_count
  after insert or delete on public.post_reposts
  for each row execute function public.sync_post_repost_count();

create or replace function public.sync_post_save_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set save_count = coalesce(save_count, 0) + 1 where id = new.post_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.posts set save_count = greatest(coalesce(save_count, 0) - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end $$;

drop trigger if exists on_post_save_count on public.post_saves;
create trigger on_post_save_count
  after insert or delete on public.post_saves
  for each row execute function public.sync_post_save_count();

create or replace function public.sync_post_share_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set share_count = coalesce(share_count, 0) + 1 where id = new.post_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.posts set share_count = greatest(coalesce(share_count, 0) - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end $$;

drop trigger if exists on_post_share_count on public.post_shares;
create trigger on_post_share_count
  after insert or delete on public.post_shares
  for each row execute function public.sync_post_share_count();

-- 4) Backfill counts for existing rows --------------------------------------
update public.posts p
set repost_count = (select count(*) from public.post_reposts r where r.post_id = p.id),
    save_count = (select count(*) from public.post_saves s where s.post_id = p.id),
    share_count = (select count(*) from public.post_shares sh where sh.post_id = p.id);
