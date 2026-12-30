-- ============================================================================
-- Sanairo - Description belongs to feed posts and reels only
-- ============================================================================
-- Community channel posts keep their caption (body); the separate description
-- column added in 019 is only used by public.posts.
-- Safe to run more than once.
-- ============================================================================

alter table public.community_posts drop column if exists description;
