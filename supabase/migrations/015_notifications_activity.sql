-- ============================================================================
-- 015_notifications_activity.sql
-- ----------------------------------------------------------------------------
-- 1. New notification types:
--      new_post  — someone you follow shared a new post/video (followers only)
--      post_live — confirmation to the author that their upload is live
--      repost    — someone reposted your post/video
-- 2. Triggers for those events. Likes, comments, comment likes, follows and
--    messages are already covered by earlier triggers.
-- 3. Realtime is already enabled for notifications (013).
-- ============================================================================

alter table public.notifications
  drop constraint if exists notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type = any (array[
    'like', 'comment', 'comment_like', 'message', 'follow', 'follow_request',
    'repost', 'new_post', 'post_live',
    'habit_nudge', 'event_reminder', 'course_update', 'community_invite'
  ]::text[]));

-- New upload → notify followers and confirm to the author.
create or replace function public.handle_new_post_notification()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_username text;
  v_internal boolean;
  v_follower record;
begin
  if new.visibility <> 'visible' then
    return new;
  end if;

  select coalesce(p.username, 'member'), coalesce(p.is_internal, false)
    into v_username, v_internal
  from public.profiles p
  where p.id = new.author_id;

  if coalesce(v_internal, false) then
    return new;
  end if;

  -- The author sees their own upload confirmed in the top notification bar.
  insert into public.notifications (user_id, type, payload)
  values (
    new.author_id,
    'post_live',
    jsonb_build_object(
      'post_id', new.id,
      'author_id', new.author_id,
      'author_username', v_username,
      'media_type', coalesce(new.media_type, 'image'),
      'caption', left(coalesce(new.caption, ''), 100)
    )
  );

  -- Followers are told about every new post, reel or photo.
  for v_follower in
    select f.follower_id
    from public.follows f
    where f.following_id = new.author_id
      and f.follower_id <> new.author_id
  loop
    insert into public.notifications (user_id, type, payload)
    values (
      v_follower.follower_id,
      'new_post',
      jsonb_build_object(
        'post_id', new.id,
        'author_id', new.author_id,
        'author_username', v_username,
        'media_type', coalesce(new.media_type, 'image'),
        'caption', left(coalesce(new.caption, ''), 100)
      )
    );
  end loop;

  return new;
end;
$$;

drop trigger if exists on_post_insert_notification on public.posts;
create trigger on_post_insert_notification
  after insert on public.posts
  for each row execute function public.handle_new_post_notification();

-- Repost → notify the original author (never self).
create or replace function public.handle_repost_notification()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_author uuid;
  v_username text;
  v_media text;
begin
  select p.author_id, coalesce(p.media_type, 'image')
    into v_author, v_media
  from public.posts p
  where p.id = new.post_id;

  if v_author is null or v_author = new.user_id then
    return new;
  end if;

  select username into v_username from public.profiles where id = new.user_id;

  insert into public.notifications (user_id, type, payload)
  values (
    v_author,
    'repost',
    jsonb_build_object(
      'post_id', new.post_id,
      'reposter_id', new.user_id,
      'reposter_username', v_username,
      'media_type', v_media
    )
  );
  return new;
end;
$$;

drop trigger if exists on_repost_insert_notification on public.post_reposts;
create trigger on_repost_insert_notification
  after insert on public.post_reposts
  for each row execute function public.handle_repost_notification();
