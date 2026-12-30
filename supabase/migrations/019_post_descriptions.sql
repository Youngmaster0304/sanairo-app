-- ============================================================================
-- Sanairo - Description for posts, reels and community posts
-- ============================================================================
-- A separate optional description shown as its own section on feed posts,
-- reels and community channel posts, next to the caption.
-- Safe to run more than once.
-- ============================================================================

alter table public.posts add column if not exists description text;

alter table public.community_posts add column if not exists description text;
