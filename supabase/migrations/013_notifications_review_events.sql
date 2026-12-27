-- ============================================================================
-- 013_notifications_review_events.sql
-- ----------------------------------------------------------------------------
-- 1. New notification types:
--      message      — someone sent you a DM (opens that conversation)
--      comment_like — someone liked your comment (opens the post)
-- 2. Triggers that create them for other people only (never self-notifications).
-- 3. Realtime publication for notifications so the bell updates without reload.
-- 4. Authors can read their own posts held as `pending_review`, so the profile
--    can show them with an "Under review" badge instead of silently vanishing.
-- ============================================================================

alter table public.notifications
  drop constraint if exists notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type = any (array[
    'like', 'comment', 'comment_like', 'message', 'follow', 'follow_request',
    'habit_nudge', 'event_reminder', 'course_update', 'community_invite'
  ]::text[]));

-- Notify a comment's author when someone else likes that comment.
create or replace function public.handle_comment_like_notification()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_author uuid;
  v_post uuid;
  v_body text;
  v_username text;
begin
  select c.author_id, c.post_id, left(c.body, 100)
    into v_author, v_post, v_body
  from public.comments c
  where c.id = new.comment_id;

  if v_author is null or v_author = new.user_id then
    return new;
  end if;

  select username into v_username from public.profiles where id = new.user_id;

  insert into public.notifications (user_id, type, payload)
  values (
    v_author,
    'comment_like',
    jsonb_build_object(
      'post_id', v_post,
      'comment_id', new.comment_id,
      'liker_id', new.user_id,
      'liker_username', v_username,
      'comment_body', v_body
    )
  );
  return new;
end;
$$;

drop trigger if exists on_comment_like_insert on public.comment_likes;
create trigger on_comment_like_insert
  after insert on public.comment_likes
  for each row execute function public.handle_comment_like_notification();

-- Notify every other participant when a direct message arrives.
create or replace function public.handle_message_notification()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_username text;
  v_recipient record;
begin
  select username into v_username from public.profiles where id = new.sender_id;

  for v_recipient in
    select cp.user_id
    from public.conversation_participants cp
    where cp.conversation_id = new.conversation_id
      and cp.user_id <> new.sender_id
  loop
    insert into public.notifications (user_id, type, payload)
    values (
      v_recipient.user_id,
      'message',
      jsonb_build_object(
        'conversation_id', new.conversation_id,
        'message_id', new.id,
        'sender_id', new.sender_id,
        'sender_username', v_username,
        'body', left(new.body, 140)
      )
    );
  end loop;
  return new;
end;
$$;

drop trigger if exists on_message_insert on public.messages;
create trigger on_message_insert
  after insert on public.messages
  for each row execute function public.handle_message_notification();

-- Live bell updates (safe to run when the table is already published).
do $$
begin
  alter publication supabase_realtime add table public.notifications;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

-- The author may read their own held post; its visibility stays pending_review,
-- so it remains hidden from every other viewer and from all feeds.
drop policy if exists "Authors can view own posts" on public.posts;
create policy "Authors can view own posts"
  on public.posts for select
  using (auth.uid() = author_id);
