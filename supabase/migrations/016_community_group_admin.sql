-- ============================================================================
-- Sanairo - Community group admin: remove / block members, group chat
-- ============================================================================
-- WhatsApp-style group rules:
--   * the group owner (admin) can remove any other member;
--   * the owner can block a member. A blocked member cannot join again and
--     cannot post in the group chat.
-- Safe to run more than once.
-- ============================================================================

-- 1) Blocked people per community ------------------------------------------
create table if not exists public.community_blocks (
  community_id uuid not null references public.communities(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  blocked_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (community_id, user_id)
);

alter table public.community_blocks enable row level security;

drop policy if exists "community_blocks_select" on public.community_blocks;
create policy "community_blocks_select"
  on public.community_blocks for select
  using (true);

drop policy if exists "community_blocks_owner_insert" on public.community_blocks;
create policy "community_blocks_owner_insert"
  on public.community_blocks for insert
  with check (
    exists (
      select 1 from public.communities c
      where c.id = community_blocks.community_id
        and c.created_by = (select auth.uid())
    )
  );

drop policy if exists "community_blocks_owner_update" on public.community_blocks;
create policy "community_blocks_owner_update"
  on public.community_blocks for update
  using (
    exists (
      select 1 from public.communities c
      where c.id = community_blocks.community_id
        and c.created_by = (select auth.uid())
    )
  );

drop policy if exists "community_blocks_owner_delete" on public.community_blocks;
create policy "community_blocks_owner_delete"
  on public.community_blocks for delete
  using (
    exists (
      select 1 from public.communities c
      where c.id = community_blocks.community_id
        and c.created_by = (select auth.uid())
    )
  );

-- 2) Owner can remove members, but cannot remove the owner row --------------
drop policy if exists "community_owner_remove_members" on public.community_members;
create policy "community_owner_remove_members"
  on public.community_members for delete
  using (
    user_id <> (select auth.uid())
    and exists (
      select 1 from public.communities c
      where c.id = community_members.community_id
        and c.created_by = (select auth.uid())
    )
  );

-- 3) Join is refused for blocked people ------------------------------------
drop policy if exists "Users can join communities" on public.community_members;
create policy "Users can join communities"
  on public.community_members for insert
  with check (
    (select auth.uid()) = user_id
    and not exists (
      select 1 from public.community_blocks b
      where b.community_id = community_members.community_id
        and b.user_id = (select auth.uid())
    )
  );

-- 4) Only members who are not blocked can write in the group chat ----------
drop policy if exists "community_posts_member_insert" on public.community_posts;
create policy "community_posts_member_insert"
  on public.community_posts for insert
  with check (
    author_id = (select auth.uid())
    and not exists (
      select 1 from public.community_blocks b
      where b.community_id = community_posts.community_id
        and b.user_id = (select auth.uid())
    )
    and (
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
    )
  );

-- 5) The owner can delete any group message (admin moderation) -------------
drop policy if exists "community_posts_owner_delete" on public.community_posts;
create policy "community_posts_owner_delete"
  on public.community_posts for delete
  using (
    exists (
      select 1 from public.communities c
      where c.id = community_posts.community_id
        and c.created_by = (select auth.uid())
    )
  );

-- 6) Live group chat: stream new community messages ------------------------
do $$
begin
  alter publication supabase_realtime add table public.community_posts;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
