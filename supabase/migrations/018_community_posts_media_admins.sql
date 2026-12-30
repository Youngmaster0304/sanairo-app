-- ============================================================================
-- Sanairo - Community media posts, likes, handles and admin roles
-- ============================================================================
-- * Communities get a @handle (username) for the channel header.
-- * community_posts rows are either a chat 'message' (default) or a feed 'post'
--   that can carry a photo or video (media_url + media_type).
-- * Posts can be liked (community_post_likes + like_count trigger).
-- * The owner can promote members to moderators (admins). Owners and
--   moderators can delete any post/message, remove members and block people.
-- Safe to run more than once.
-- ============================================================================

alter table public.communities add column if not exists username text;

create unique index if not exists communities_username_lower_key on public.communities (lower(username)) where username is not null;

alter table public.community_posts add column if not exists kind text not null default 'message';

alter table public.community_posts drop constraint if exists community_posts_kind_check;

alter table public.community_posts add constraint community_posts_kind_check check (kind in ('message', 'post'));

alter table public.community_posts add column if not exists media_url text;

alter table public.community_posts add column if not exists media_type text;

alter table public.community_posts drop constraint if exists community_posts_media_type_check;

alter table public.community_posts add constraint community_posts_media_type_check check (media_type is null or media_type in ('image', 'video'));

alter table public.community_posts add column if not exists like_count integer not null default 0;

create table if not exists public.community_post_likes (
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

alter table public.community_post_likes enable row level security;

-- Security-definer helpers avoid recursive RLS on community_members.
create or replace function public.is_community_member(cid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.communities c
    where c.id = cid and c.created_by = auth.uid()
  ) or exists (
    select 1 from public.community_members m
    where m.community_id = cid and m.user_id = auth.uid()
  );
$$;

create or replace function public.is_community_admin(cid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.communities c
    where c.id = cid and c.created_by = auth.uid()
  ) or exists (
    select 1 from public.community_members m
    where m.community_id = cid
      and m.user_id = auth.uid()
      and m.role in ('owner', 'moderator')
  );
$$;

grant execute on function public.is_community_member(uuid) to authenticated;

grant execute on function public.is_community_admin(uuid) to authenticated;

drop policy if exists "community_post_likes_select" on public.community_post_likes;

create policy "community_post_likes_select"
  on public.community_post_likes for select
  using (
    public.is_community_member(
      (select p.community_id from public.community_posts p where p.id = community_post_likes.post_id)
    )
  );

drop policy if exists "community_post_likes_insert_own" on public.community_post_likes;

create policy "community_post_likes_insert_own"
  on public.community_post_likes for insert
  with check (
    user_id = (select auth.uid())
    and public.is_community_member(
      (select p.community_id from public.community_posts p where p.id = community_post_likes.post_id)
    )
  );

drop policy if exists "community_post_likes_delete_own" on public.community_post_likes;

create policy "community_post_likes_delete_own"
  on public.community_post_likes for delete
  using (user_id = (select auth.uid()));

create or replace function public.sync_community_post_like_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.community_posts set like_count = coalesce(like_count, 0) + 1 where id = new.post_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.community_posts set like_count = greatest(coalesce(like_count, 0) - 1, 0) where id = old.post_id;
    return old;
  end if;
  return null;
end $$;

drop trigger if exists on_community_post_like_count on public.community_post_likes;

create trigger on_community_post_like_count
  after insert or delete on public.community_post_likes
  for each row execute function public.sync_community_post_like_count();

drop policy if exists "community_posts_admin_delete" on public.community_posts;

create policy "community_posts_admin_delete"
  on public.community_posts for delete
  using (public.is_community_admin(community_id));

drop policy if exists "community_owner_update_roles" on public.community_members;

create policy "community_owner_update_roles"
  on public.community_members for update
  using (
    exists (
      select 1 from public.communities c
      where c.id = community_members.community_id
        and c.created_by = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.communities c
      where c.id = community_members.community_id
        and c.created_by = (select auth.uid())
    )
    and role in ('member', 'moderator', 'owner')
  );

drop policy if exists "community_admin_remove_members" on public.community_members;

-- Owners can remove anyone else; moderators (admins) can remove only plain
-- members, never the owner or another admin.
create policy "community_admin_remove_members"
  on public.community_members for delete
  using (
    (
      user_id <> (select auth.uid())
      and exists (
        select 1 from public.communities c
        where c.id = community_members.community_id
          and c.created_by = (select auth.uid())
      )
    )
    or (
      user_id <> (select auth.uid())
      and public.is_community_admin(community_id)
      and role = 'member'
      and not exists (
        select 1 from public.communities c
        where c.id = community_members.community_id
          and c.created_by = community_members.user_id
      )
    )
  );

drop policy if exists "community_blocks_owner_insert" on public.community_blocks;

drop policy if exists "community_blocks_admin_insert" on public.community_blocks;

-- Owners can block anyone; moderators can block only plain members.
create policy "community_blocks_admin_insert"
  on public.community_blocks for insert
  with check (
    exists (
      select 1 from public.communities c
      where c.id = community_blocks.community_id
        and c.created_by = (select auth.uid())
    )
    or (
      public.is_community_admin(community_id)
      and not exists (
        select 1 from public.community_members m
        where m.community_id = community_blocks.community_id
          and m.user_id = community_blocks.user_id
          and m.role in ('owner', 'moderator')
      )
      and not exists (
        select 1 from public.communities c
        where c.id = community_blocks.community_id
          and c.created_by = community_blocks.user_id
      )
    )
  );

drop policy if exists "community_blocks_owner_update" on public.community_blocks;

drop policy if exists "community_blocks_admin_update" on public.community_blocks;

create policy "community_blocks_admin_update"
  on public.community_blocks for update
  using (
    exists (
      select 1 from public.communities c
      where c.id = community_blocks.community_id
        and c.created_by = (select auth.uid())
    )
    or (
      public.is_community_admin(community_id)
      and not exists (
        select 1 from public.community_members m
        where m.community_id = community_blocks.community_id
          and m.user_id = community_blocks.user_id
          and m.role in ('owner', 'moderator')
      )
    )
  )
  with check (
    exists (
      select 1 from public.communities c
      where c.id = community_blocks.community_id
        and c.created_by = (select auth.uid())
    )
    or (
      public.is_community_admin(community_id)
      and not exists (
        select 1 from public.community_members m
        where m.community_id = community_blocks.community_id
          and m.user_id = community_blocks.user_id
          and m.role in ('owner', 'moderator')
      )
    )
  );

drop policy if exists "community_blocks_owner_delete" on public.community_blocks;

drop policy if exists "community_blocks_admin_delete" on public.community_blocks;

create policy "community_blocks_admin_delete"
  on public.community_blocks for delete
  using (public.is_community_admin(community_id));

-- Give existing communities a handle.
do $$
declare
  r record;
  base text;
  cand text;
  n int;
begin
  for r in select id, name from public.communities where username is null loop
    base := lower(regexp_replace(coalesce(r.name, 'community'), '[^a-zA-Z0-9]', '', 'g'));
    if base = '' then base := 'community'; end if;
    base := left(base, 20);
    n := 0;
    loop
      n := n + 1;
      cand := base || substr(md5(r.id::text || n::text), 1, 4);
      exit when not exists (select 1 from public.communities where lower(username) = cand);
    end loop;
    update public.communities set username = cand where id = r.id;
  end loop;
end $$;
