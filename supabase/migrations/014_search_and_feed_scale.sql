-- 014_search_and_feed_scale.sql
-- Search ranking is performed locally for the public profile directory, but
-- database indexes keep profile and feed queries fast at 1,000+ accounts.

create index if not exists profiles_username_lower_idx
  on public.profiles (lower(username));

create index if not exists profiles_display_name_lower_idx
  on public.profiles (lower(display_name));

create index if not exists profiles_is_internal_username_idx
  on public.profiles (is_internal, lower(username));

create index if not exists posts_visible_created_idx
  on public.posts (visibility, created_at desc);

create index if not exists posts_visible_video_created_idx
  on public.posts (visibility, media_type, created_at desc)
  where visibility = 'visible';

create index if not exists posts_author_visibility_created_idx
  on public.posts (author_id, visibility, created_at desc);
