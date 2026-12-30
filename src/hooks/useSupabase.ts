import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase';
import { rankPeopleResults } from '../lib/peopleSearch';
import { escapeLike } from '../lib/username';
import { Profile, Comment, Story, Event, EventTicket, Community, CommunityPost } from '../../lib/types';
import {
  PostWithAuthor,
  EventWithRSVP,
  EventAttendee,
  CommunityPostWithAuthor,
} from '../types';
import { moderatePost } from '../lib/moderation';
import {
  fetchFollowSuggestions,
  fetchMutualConnections,
  fetchProfileStats,
  type MutualConnections,
  type SuggestedProfile,
} from '../lib/graphql';
import { useUIStore } from '../stores/useUIStore';
import { useAuthStore } from '../stores/useAuthStore';

// ============================================================================
// Posts Query
// ============================================================================

async function fetchMediaItems(postIds: string[]): Promise<Map<string, { url: string; media_type: string | null }[]>> {
  const map = new Map<string, { url: string; media_type: string | null }[]>();
  if (postIds.length === 0) return map;
  const { data } = await supabase
    .from('post_media')
    .select('post_id, url, media_type, sort_order')
    .in('post_id', postIds)
    .order('sort_order', { ascending: true });
  for (const r of data || []) {
    const arr = map.get(r.post_id) || [];
    arr.push({ url: r.url, media_type: r.media_type });
    map.set(r.post_id, arr);
  }
  return map;
}

export function useFeedPosts() {
  return useQuery({
    queryKey: ['posts', 'feed'],
    queryFn: async (): Promise<PostWithAuthor[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];

      // Get followed users
      const { data: follows } = await supabase
        .from('follows')
        .select('following_id')
        .eq('follower_id', user.id);

      const followingIds = (follows || []).map(f => f.following_id);
      followingIds.push(user.id);

      // Always load the global public feed. Followed authors are ranked ahead
      // below, but following someone must never make unrelated public posts and
      // reels disappear; Instagram-style feed discovery keeps global discovery.
      let query = supabase
        .from('posts')
        .select('*')
        .eq('visibility', 'visible');
      // Discovery is unbounded in practical terms: load every visible page, not
      // only the newest 50 rows. The UI can therefore reach posts and videos
      // from thousands of accounts rather than silently stopping at a small cap.
      const pageSize = 500;
      let pageFrom = 0;
      let allPosts: any[] = [];
      while (true) {
        const { data: page, error: pageError } = await query
          .order('created_at', { ascending: false })
          .range(pageFrom, pageFrom + pageSize - 1);
        if (pageError) throw pageError;
        const rows = page || [];
        allPosts = allPosts.concat(rows);
        if (rows.length < pageSize) break;
        pageFrom += pageSize;
      }
      const posts = allPosts;
      const error = null;

      if (error || !posts) return [];

      // Per-user lists that shape the feed: posts I hid, posts I saved, and
      // reposts made by people I follow.
      const [hiddenRes, savesRes, repostsRes, blocksRes, mutesRes] = await Promise.all([
        supabase.from('post_hidden').select('post_id').eq('user_id', user.id),
        supabase.from('post_saves').select('post_id').eq('user_id', user.id),
        supabase
          .from('post_reposts')
          .select('post_id, user_id, created_at')
          .in('user_id', followingIds)
          .order('created_at', { ascending: false })
          .limit(40),
        supabase.from('user_blocks').select('blocked_id').eq('blocker_id', user.id),
        supabase.from('user_mutes').select('muted_id').eq('muter_id', user.id),
      ]);

      const hiddenIds = new Set((hiddenRes.data || []).map((r) => r.post_id));
      const blockedIds = new Set((blocksRes.data || []).map((r) => r.blocked_id));
      const mutedIds = new Set((mutesRes.data || []).map((r) => r.muted_id));
      const savedIds = new Set((savesRes.data || []).map((r) => r.post_id));
      const reposts = repostsRes.data || [];

      // First (most recent) reposter per post wins the credit line.
      const repostByPost = new Map<string, { id: string; created_at: string }>();
      for (const r of reposts) {
        if (!repostByPost.has(r.post_id)) repostByPost.set(r.post_id, { id: r.user_id, created_at: r.created_at });
      }
      const myRepostIds = new Set(reposts.filter((r) => r.user_id === user.id).map((r) => r.post_id));

      let visiblePosts = posts.filter((p) => !hiddenIds.has(p.id) && !blockedIds.has(p.author_id) && !mutedIds.has(p.author_id));

      // Ranked discovery: followed authors stay ahead of the global feed, but
      // public posts from every account remain available to every user.
      const followedSet = new Set(followingIds);
      visiblePosts = [...visiblePosts].sort((a, b) => {
        const aPriority = followedSet.has(a.author_id) ? 1 : 0;
        const bPriority = followedSet.has(b.author_id) ? 1 : 0;
        if (aPriority !== bPriority) return bPriority - aPriority;
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });

      // A repost can bring in a post from an author I do not follow.
      const missingRepostIds = [...repostByPost.keys()].filter(
        (id) => !visiblePosts.some((p) => p.id === id) && !hiddenIds.has(id)
      );
      if (missingRepostIds.length > 0) {
        const { data: repostedPosts } = await supabase
          .from('posts')
          .select('*')
          .eq('visibility', 'visible')
          .in('id', missingRepostIds);
        visiblePosts = visiblePosts.concat(repostedPosts || []);
      }

      // Fetch author profiles (plus reposters, so the credit line resolves)
      const authorIds = [
        ...new Set([
          ...visiblePosts.map((p) => p.author_id),
          ...reposts.map((r) => r.user_id),
        ]),
      ];
      const { data: profiles } = await supabase
        .from('profiles')
        .select('*')
        .in('id', authorIds);

      const profileMap = new Map(profiles?.map(p => [p.id, p]) || []);

      // Check user's likes
      const { data: likes } = await supabase
        .from('likes')
        .select('post_id')
        .eq('user_id', user.id)
        .in('post_id', visiblePosts.map(p => p.id));

      const likedPostIds = new Set(likes?.map(l => l.post_id) || []);

      const mediaItemsMap = await fetchMediaItems(visiblePosts.map((p) => p.id));

      return visiblePosts
        .map(post => ({
        ...post,
        // Profile row always exists (handle_new_user trigger); this is a
        // transient fallback while the profiles query is catching up.
        author: profileMap.get(post.author_id) || ({
          id: post.author_id,
          username: 'member',
          display_name: 'Sanairo Member',
          avatar_url: null,
        } as Profile),
        is_liked_by_user: likedPostIds.has(post.id),
        media_items: mediaItemsMap.get(post.id),
        is_saved_by_user: savedIds.has(post.id),
        is_reposted_by_user: myRepostIds.has(post.id),
        reposted_by: (() => {
          const r = repostByPost.get(post.id);
          if (!r || r.id === post.author_id) return null;
          const profile = profileMap.get(r.id);
          return profile ? { id: profile.id, username: profile.username } : null;
        })(),
      }))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    },
    staleTime: 30_000,
  });
}

/**
 * Reels stream: every visible video post the viewer is allowed to see (RLS
 * limits this to public accounts and private accounts they follow), with
 * videos from people they follow (plus their own) placed first, then everyone
 * else's recent reels. This keeps the Reels tab useful from day one instead of
 * showing only a handful of followed people's videos or an empty screen.
 */
export function useReelsPosts() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['posts', 'reels'],
    // Show the feed's videos immediately while the full reels list loads.
    placeholderData: () => {
      const feed = queryClient.getQueryData<PostWithAuthor[]>(['posts', 'feed']);
      const videos = feed?.filter((p) => p.media_type === 'video' && !!p.media_url);
      return videos && videos.length > 0 ? videos : undefined;
    },
    queryFn: async (): Promise<PostWithAuthor[]> => {
      const { data: { user } } = await supabase.auth.getUser();

      // One parallel round trip: reels candidates + everything that filters them.
      const empty = Promise.resolve({ data: null as any[] | null });
      const [followsRes, postsRes, hiddenRes, savesRes, blocksRes, mutesRes, repostsRes] = await Promise.all([
        user
          ? supabase.from('follows').select('following_id').eq('follower_id', user.id)
          : empty,
        supabase
          .from('posts')
          .select('*')
          .eq('visibility', 'visible')
          .eq('media_type', 'video')
          .order('created_at', { ascending: false })
          .range(0, 4999),
        user ? supabase.from('post_hidden').select('post_id').eq('user_id', user.id) : empty,
        user ? supabase.from('post_saves').select('post_id').eq('user_id', user.id) : empty,
        user ? supabase.from('user_blocks').select('blocked_id').eq('blocker_id', user.id) : empty,
        user ? supabase.from('user_mutes').select('muted_id').eq('muter_id', user.id) : empty,
        user ? supabase.from('post_reposts').select('post_id').eq('user_id', user.id) : empty,
      ]);

      const followedIds = new Set(
        ((followsRes.data || []) as { following_id: string }[]).map((f) => f.following_id)
      );
      const posts = (postsRes.data || []) as PostWithAuthor[];
      if (posts.length === 0) return [];

      const hiddenIds = new Set(((hiddenRes.data || []) as { post_id: string }[]).map((r) => r.post_id));
      const savedIds = new Set(((savesRes.data || []) as { post_id: string }[]).map((r) => r.post_id));
      const repostedIds = new Set(((repostsRes.data || []) as { post_id: string }[]).map((r) => r.post_id));
      const blockedIds = new Set(((blocksRes.data || []) as { blocked_id: string }[]).map((r) => r.blocked_id));
      const mutedIds = new Set(((mutesRes.data || []) as { muted_id: string }[]).map((r) => r.muted_id));

      const videos = posts.filter(
        (p) =>
          !!p.media_url &&
          !hiddenIds.has(p.id) &&
          !blockedIds.has(p.author_id) &&
          !mutedIds.has(p.author_id)
      );
      if (videos.length === 0) return [];

      const authorIds = [...new Set(videos.map((p) => p.author_id))];
      const [profilesRes, likesRes, mediaItemsMap] = await Promise.all([
        supabase.from('profiles').select('*').in('id', authorIds),
        user
          ? supabase.from('likes').select('post_id').eq('user_id', user.id).in('post_id', videos.map((p) => p.id))
          : empty,
        fetchMediaItems(videos.map((p) => p.id)),
      ]);
      const profiles = (profilesRes.data || []) as Profile[];
      const likes = (likesRes.data || []) as { post_id: string }[];

      const profileMap = new Map(profiles.map((p) => [p.id, p]));
      const likedIds = new Set(likes.map((l) => l.post_id));

      const enriched = videos.map((post) => ({
        ...post,
        author: profileMap.get(post.author_id) || ({
          id: post.author_id,
          username: 'member',
          display_name: 'Sanairo Member',
          avatar_url: null,
        } as Profile),
        is_liked_by_user: likedIds.has(post.id),
        is_saved_by_user: savedIds.has(post.id),
        is_reposted_by_user: repostedIds.has(post.id),
        media_items: mediaItemsMap.get(post.id),
      }));

      const myId = user?.id;
      const tier = (p: PostWithAuthor) =>
        p.author_id === myId ? 0 : followedIds.has(p.author_id) ? 1 : 2;
      // Stable sort keeps created_at order (already newest first) inside a tier.
      // Public reels from every account stay present; only discovery priority
      // changes, so a new public account is not hidden from 1,000+ viewers.
      return enriched.sort((a, b) => tier(a) - tier(b));
    },
    staleTime: 30_000,
  });
}

// ============================================================================
// Saves, reposts, "not interested", reports
// ============================================================================

/** Update every cached copy of a post without a network round trip. */
function patchPostInCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  postId: string,
  patch: (post: PostWithAuthor) => PostWithAuthor
) {
  const apply = (old: PostWithAuthor[] | undefined) =>
    Array.isArray(old) ? old.map((p) => (p.id === postId ? patch(p) : p)) : old;
  queryClient.setQueriesData<PostWithAuthor[]>({ queryKey: ['posts'] }, apply);
  queryClient.setQueriesData<PostWithAuthor[]>({ queryKey: ['saved-posts'] }, apply);
}

type PostQuerySnapshot = [readonly unknown[], PostWithAuthor[] | undefined][];

/** Remember every post list (feed, reels, profile, saved…) for rollback. */
function snapshotPostCaches(queryClient: ReturnType<typeof useQueryClient>): PostQuerySnapshot {
  return [
    ...queryClient.getQueriesData<PostWithAuthor[]>({ queryKey: ['posts'] }),
    ...queryClient.getQueriesData<PostWithAuthor[]>({ queryKey: ['saved-posts'] }),
  ];
}

function restorePostCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  snapshot: PostQuerySnapshot | undefined
) {
  if (!snapshot) return;
  for (const [key, data] of snapshot) {
    if (data !== undefined) queryClient.setQueryData(key, data);
  }
}

export function useToggleSave() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId, isSaved }: { postId: string; isSaved: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      if (isSaved) {
        const { error } = await supabase
          .from('post_saves')
          .delete()
          .eq('post_id', postId)
          .eq('user_id', user.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('post_saves')
          .insert({ post_id: postId, user_id: user.id });
        if (error) throw error;
      }
    },
    onMutate: async ({ postId, isSaved }) => {
      await queryClient.cancelQueries({ queryKey: ['posts'] });
      const snapshot = snapshotPostCaches(queryClient);
      patchPostInCaches(queryClient, postId, (p) => ({
        ...p,
        is_saved_by_user: !isSaved,
        save_count: Math.max(0, (p.save_count || 0) + (isSaved ? -1 : 1)),
      }));
      return { snapshot };
    },
    onError: (_err, _vars, context) => {
      restorePostCaches(queryClient, context?.snapshot);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
      queryClient.invalidateQueries({ queryKey: ['saved-posts'] });
    },
  });
}

/** Log a share; the database trigger bumps posts.share_count. */
export function useRecordPostShare() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId }: { postId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { error } = await supabase
        .from('post_shares')
        .insert({ post_id: postId, user_id: user.id });
      if (error) throw error;
    },
    onMutate: ({ postId }) => {
      const snapshot = snapshotPostCaches(queryClient);
      patchPostInCaches(queryClient, postId, (p) => ({ ...p, share_count: (p.share_count || 0) + 1 }));
      return { snapshot };
    },
    onError: (_err, _vars, context) => {
      restorePostCaches(queryClient, context?.snapshot);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

export function useToggleRepost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId, isReposted }: { postId: string; isReposted: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      if (isReposted) {
        const { error } = await supabase
          .from('post_reposts')
          .delete()
          .eq('post_id', postId)
          .eq('user_id', user.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('post_reposts')
          .insert({ post_id: postId, user_id: user.id });
        if (error) throw error;
      }
    },
    onMutate: ({ postId, isReposted }) => {
      void queryClient.cancelQueries({ queryKey: ['posts'] });
      const snapshot = snapshotPostCaches(queryClient);
      patchPostInCaches(queryClient, postId, (p) => ({
        ...p,
        is_reposted_by_user: !isReposted,
        repost_count: Math.max(0, (p.repost_count || 0) + (isReposted ? -1 : 1)),
      }));
      return { snapshot };
    },
    onError: (_err, _vars, context) => {
      restorePostCaches(queryClient, context?.snapshot);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

export function useHidePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (postId: string) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('post_hidden')
        .upsert({ post_id: postId, user_id: user.id }, { onConflict: 'user_id,post_id' });
      if (error) throw error;
    },
    onMutate: async (postId) => {
      await queryClient.cancelQueries({ queryKey: ['posts'] });
      queryClient.setQueryData(['posts', 'feed'], (old: PostWithAuthor[] | undefined) =>
        old?.filter((p) => p.id !== postId)
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

export function useBlockUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ authorId }: { authorId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('user_blocks')
        .insert({ blocker_id: user.id, blocked_id: authorId });
      if (error && !/duplicate key/i.test(error.message)) throw error;
    },
    onMutate: async ({ authorId }) => {
      await queryClient.cancelQueries({ queryKey: ['posts'] });
      queryClient.setQueryData(['posts', 'feed'], (old: PostWithAuthor[] | undefined) =>
        old?.filter((p) => p.author_id !== authorId)
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
      queryClient.invalidateQueries({ queryKey: ['stories'] });
    },
  });
}

export function useUpdatePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      postId,
      caption,
      description,
      contentTags,
    }: {
      postId: string;
      caption: string;
      description?: string | null;
      contentTags: string[];
    }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      // author_id in the filter: nobody can edit someone else's post, and a
      // missing row surfaces as an error instead of a silent no-op.
      const { error } = await supabase
        .from('posts')
        .update({
          caption,
          ...(description !== undefined ? { description: description?.trim() || null } : {}),
          content_tags: contentTags,
        })
        .eq('id', postId)
        .eq('author_id', user.id)
        .select('id')
        .single();
      if (error) throw error;
    },
    onMutate: async ({ postId, caption, description, contentTags }) => {
      await queryClient.cancelQueries({ queryKey: ['posts'] });
      patchPostInCaches(queryClient, postId, (p) => ({
        ...p,
        caption,
        ...(description !== undefined ? { description: description?.trim() || null } : {}),
        content_tags: contentTags,
      }));
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
      queryClient.invalidateQueries({ queryKey: ['saved-posts'] });
    },
  });
}

export function useDeletePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId }: { postId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('posts')
        .delete()
        .eq('id', postId)
        .eq('author_id', user.id);
      if (error) throw error;
    },
    onMutate: async ({ postId }) => {
      await queryClient.cancelQueries({ queryKey: ['posts'] });
      queryClient.setQueryData(['posts', 'feed'], (old: PostWithAuthor[] | undefined) =>
        old?.filter((p) => p.id !== postId)
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
      queryClient.invalidateQueries({ queryKey: ['saved-posts'] });
    },
  });
}

export function useUpdateStoryCaption() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ storyId, caption }: { storyId: string; caption: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('stories')
        .update({ caption: caption || null })
        .eq('id', storyId)
        .eq('author_id', user.id)
        .select('id')
        .single();
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['stories'] });
    },
  });
}

export function useDeleteStory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ storyId }: { storyId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('stories')
        .delete()
        .eq('id', storyId)
        .eq('author_id', user.id);
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['stories'] });
    },
  });
}

export function useReportPost() {
  return useMutation({
    mutationFn: async ({ postId, reason }: { postId: string; reason: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('post_reports')
        .insert({ post_id: postId, reporter_id: user.id, reason });
      // A duplicate report is not an error for the person reporting it.
      if (error && !/duplicate key/i.test(error.message)) throw error;
    },
  });
}

export function useSavedPosts() {
  return useQuery({
    queryKey: ['saved-posts'],
    queryFn: async (): Promise<PostWithAuthor[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];

      const { data: saves } = await supabase
        .from('post_saves')
        .select('post_id, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      const ids = (saves || []).map((s) => s.post_id);
      if (ids.length === 0) return [];

      const { data: posts } = await supabase
        .from('posts')
        .select('*')
        .eq('visibility', 'visible')
        .in('id', ids);
      if (!posts || posts.length === 0) return [];

      const { data: profiles } = await supabase
        .from('profiles')
        .select('*')
        .in('id', [...new Set(posts.map((p) => p.author_id))]);
      const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

      const { data: likes } = await supabase
        .from('likes')
        .select('post_id')
        .eq('user_id', user.id)
        .in('post_id', posts.map((p) => p.id));
      const likedIds = new Set((likes || []).map((l) => l.post_id));

      // Keep the order the user saved them in.
      const order = new Map(ids.map((id, index) => [id, index]));
      const mediaItemsMap = await fetchMediaItems(posts.map((p) => p.id));

      return posts
        .map((post) => ({
          ...post,
          author: (profileMap.get(post.author_id) || {
            id: post.author_id,
            username: 'member',
            display_name: 'Sanairo Member',
            avatar_url: null,
          }) as Profile,
          is_liked_by_user: likedIds.has(post.id),
          is_saved_by_user: true,
          media_items: mediaItemsMap.get(post.id),
        }))
        .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    },
    staleTime: 30_000,
  });
}

// ============================================================================
// Post Mutations
// ============================================================================

export function useCreatePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ caption, description, contentTags, mediaUrl, mediaType, frameUrls }: {
      caption: string;
      description?: string;
      contentTags: string[];
      mediaUrl?: string;
      mediaType?: 'image' | 'video' | 'text';
      frameUrls?: string[];
    }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('posts')
        .insert({
          author_id: user.id,
          caption,
          description: description?.trim() || null,
          content_tags: contentTags,
          media_url: mediaUrl,
          media_type: mediaType || (mediaUrl ? 'image' : 'text'),
          visibility: 'visible',
        })
        .select()
        .single();

      if (error) throw error;

      // Automatic content review runs in the background so publishing stays
      // instant even when a classifier is slow. A transient provider timeout
      // can hold the post as `pending_review`; retry automatically before
      // telling the author it needs a human review, so an ordinary first
      // upload no longer disappears while the second attempt succeeds.
      void (async () => {
        let moderation = await moderatePost(data.id, frameUrls);
        let retries = 0;
        while (moderation.pending && retries < 2) {
          retries += 1;
          await new Promise((resolve) => setTimeout(resolve, retries * 2500));
          moderation = await moderatePost(data.id, frameUrls, { recheck: true });
        }

        if (moderation.pending) {
          // Media could not be judged automatically: the post is hidden until
          // a human reviews it, so tell the author instead of failing silently.
          queryClient.invalidateQueries({ queryKey: ['posts'] });
          useUIStore.getState().setReviewNotice(moderation.reason);
          return;
        }
        if (!moderation.flagged) {
          if (retries > 0) {
            queryClient.invalidateQueries({ queryKey: ['posts'] });
            useUIStore.getState().setReviewNotice(null);
          }
          return;
        }
        queryClient.invalidateQueries({ queryKey: ['posts'] });
        useUIStore.getState().setContentWarning({
          count: moderation.warning_count,
          reason: moderation.reason,
          categories: moderation.categories,
          banned: moderation.banned,
        });
        void useAuthStore.getState().refreshProfile();
      })();

      return { post: data };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

/**
 * Re-run the automatic safety check for the signed-in author's posts that were
 * held by an earlier classifier outage. Runs once per mount; never deletes a
 * post and never delays app startup. A clean verdict releases the post, a
 * flagged verdict is handled by the normal warning flow.
 */
export function usePendingModerationRecovery() {
  const userId = useAuthStore((s) => s.user?.id);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from('posts')
        .select('id')
        .eq('author_id', userId)
        .eq('visibility', 'pending_review')
        .order('created_at', { ascending: false })
        .limit(5);
      if (!data || data.length === 0) return;

      let resolved = false;
      for (const row of data) {
        if (cancelled) return;
        const result = await moderatePost(row.id as string, [], { recheck: true });
        if (!result.pending) resolved = true;
      }
      if (resolved && !cancelled) {
        queryClient.invalidateQueries({ queryKey: ['posts'] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, queryClient]);
}

/**
 * Load one visible post with everything PostViewerModal needs. Used when a
 * notification is tapped, so the viewer can open the exact post or video.
 */
export async function fetchPostForViewer(
  postId: string,
  userId: string | null | undefined
): Promise<PostWithAuthor | null> {
  const { data: post, error } = await supabase
    .from('posts')
    .select('*')
    .eq('id', postId)
    .eq('visibility', 'visible')
    .maybeSingle();
  if (error || !post) return null;

  const [profileRes, likesRes, savesRes, mediaMap] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', post.author_id).maybeSingle(),
    userId
      ? supabase.from('likes').select('post_id').eq('post_id', post.id).eq('user_id', userId).maybeSingle()
      : Promise.resolve({ data: null }),
    userId
      ? supabase.from('post_saves').select('post_id').eq('post_id', post.id).eq('user_id', userId).maybeSingle()
      : Promise.resolve({ data: null }),
    fetchMediaItems([post.id]),
  ]);

  return {
    ...post,
    author: (profileRes.data || {
      id: post.author_id,
      username: 'member',
      display_name: 'Sanairo Member',
      avatar_url: null,
    }) as Profile,
    is_liked_by_user: !!likesRes.data,
    is_saved_by_user: !!savesRes.data,
    media_items: mediaMap.get(post.id),
  };
}

export function useToggleLike() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId, isLiked }: { postId: string; isLiked: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      if (isLiked) {
        const { error } = await supabase
          .from('likes')
          .delete()
          .eq('post_id', postId)
          .eq('user_id', user.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('likes')
          .insert({ post_id: postId, user_id: user.id });
        if (error) throw error;
      }
    },
    onMutate: ({ postId, isLiked }) => {
      // Optimistic across every screen that shows the post (feed, reels,
      // viewer, profile). Patch first so the heart responds on the same frame;
      // cancel any in-flight refetch that could overwrite it a moment later.
      void queryClient.cancelQueries({ queryKey: ['posts'] });
      const snapshot = snapshotPostCaches(queryClient);
      patchPostInCaches(queryClient, postId, (p) => ({
        ...p,
        is_liked_by_user: !isLiked,
        like_count: Math.max(0, (p.like_count || 0) + (isLiked ? -1 : 1)),
      }));

      return { snapshot };
    },
    onError: (_err, _vars, context) => {
      restorePostCaches(queryClient, context?.snapshot);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

// ============================================================================
// Comments Query
// ============================================================================

export function usePostComments(postId: string | null) {
  return useQuery({
    queryKey: ['comments', postId],
    queryFn: async (): Promise<Comment[]> => {
      if (!postId) return [];

      const { data: { user } } = await supabase.auth.getUser();

      const { data, error } = await supabase
        .from('comments')
        .select('*')
        .eq('post_id', postId)
        .order('created_at', { ascending: true });

      if (error || !data || data.length === 0) return [];

      // Author profiles (name + avatar), so comments no longer render as
      // "Community Member" with a stock placeholder picture.
      const authorIds = [...new Set(data.map((c) => c.author_id))];
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, username, display_name, avatar_url')
        .in('id', authorIds);

      const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

      // On my own posts, comments from people I restricted stay hidden from
      // everyone except their author (Instagram-style restrict).
      let visibleData = data;
      if (user) {
        const [{ data: postRow }, { data: restricts }] = await Promise.all([
          supabase.from('posts').select('author_id').eq('id', postId).maybeSingle(),
          supabase.from('user_restricts').select('restricted_id').eq('restricter_id', user.id),
        ]);
        if (postRow?.author_id === user.id && restricts && restricts.length > 0) {
          const restricted = new Set(restricts.map((r) => r.restricted_id));
          visibleData = data.filter((c) => c.author_id === user.id || !restricted.has(c.author_id));
        }
      }

      // Likes per comment.
      const commentIds = data.map((c) => c.id);
      const { data: likes } = await supabase
        .from('comment_likes')
        .select('comment_id, user_id')
        .in('comment_id', commentIds);

      const likeCounts = new Map<string, number>();
      const likedByMe = new Set<string>();
      for (const like of likes || []) {
        likeCounts.set(like.comment_id, (likeCounts.get(like.comment_id) || 0) + 1);
        if (user && like.user_id === user.id) likedByMe.add(like.comment_id);
      }

      return visibleData.map((c) => ({
        ...c,
        parent_id: c.parent_id ?? null,
        author: profileMap.get(c.author_id) ?? null,
        like_count: likeCounts.get(c.id) || 0,
        is_liked_by_user: likedByMe.has(c.id),
      }));
    },
    enabled: !!postId,
    staleTime: 10_000,
  });
}

export function useAddComment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId, body, parentId }: { postId: string; body: string; parentId?: string | null }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('comments')
        .insert({
          post_id: postId,
          author_id: user.id,
          body,
          parent_id: parentId ?? null,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['comments', variables.postId] });
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

const commentLikeQueues = new Map<string, Promise<void>>();
const commentLikeRevisions = new Map<string, number>();
let nextCommentLikeRevision = 0;

export function useToggleCommentLike() {
  const queryClient = useQueryClient();

  return useMutation<
    void,
    Error,
    { commentId: string; postId: string; isLiked: boolean },
    { revision: number; wasLiked: boolean; wasCount: number; hasCachedComment: boolean }
  >({
    mutationFn: async ({ commentId, isLiked }) => {
      // Read the already-restored Zustand session locally; auth.getUser() makes
      // an extra network request before every like and was adding visible delay.
      const userId = useAuthStore.getState().user?.id;
      if (!userId) throw new Error('Not authenticated');

      // Preserve tap order on the server when people quickly like then unlike.
      const previousRequest = commentLikeQueues.get(commentId) || Promise.resolve();
      const request = previousRequest.catch(() => {}).then(async () => {
        if (isLiked) {
          const { error } = await supabase
            .from('comment_likes')
            .delete()
            .eq('comment_id', commentId)
            .eq('user_id', userId);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('comment_likes')
            .insert({ comment_id: commentId, user_id: userId });
          if (error) throw error;
        }
      });
      commentLikeQueues.set(commentId, request);
      try {
        await request;
      } finally {
        if (commentLikeQueues.get(commentId) === request) commentLikeQueues.delete(commentId);
      }
    },
    onMutate: async ({ commentId, postId, isLiked }) => {
      const queryKey = ['comments', postId] as const;
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<Comment[]>(queryKey);
      const cachedComment = previous?.find((comment) => comment.id === commentId);
      const revision = ++nextCommentLikeRevision;
      commentLikeRevisions.set(commentId, revision);

      if (cachedComment) {
        queryClient.setQueryData<Comment[]>(queryKey, (current) =>
          current?.map((comment) =>
            comment.id === commentId
              ? {
                  ...comment,
                  is_liked_by_user: !isLiked,
                  like_count: Math.max(0, (comment.like_count || 0) + (isLiked ? -1 : 1)),
                }
              : comment
          )
        );
      }
      return {
        revision,
        wasLiked: !!cachedComment?.is_liked_by_user,
        wasCount: cachedComment?.like_count || 0,
        hasCachedComment: !!cachedComment,
      };
    },
    onError: (_error, variables, context) => {
      if (!context?.hasCachedComment || commentLikeRevisions.get(variables.commentId) !== context.revision) return;
      queryClient.setQueryData<Comment[]>(['comments', variables.postId], (current) =>
        current?.map((comment) =>
          comment.id === variables.commentId && comment.is_liked_by_user === !context.wasLiked
            ? { ...comment, is_liked_by_user: context.wasLiked, like_count: context.wasCount }
            : comment
        )
      );
    },
    onSettled: (_data, _error, variables, context) => {
      if (!context || commentLikeRevisions.get(variables.commentId) !== context.revision) return;
      commentLikeRevisions.delete(variables.commentId);
      queryClient.invalidateQueries({ queryKey: ['comments', variables.postId] });
    },
  });
}

// ============================================================================
// Stories (24h, Instagram-style)
// ============================================================================

export function useStories() {
  return useQuery({
    queryKey: ['stories'],
    queryFn: async (): Promise<Story[]> => {
      const { data, error } = await supabase
        .from('stories')
        .select('*')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: true });

      if (error || !data || data.length === 0) return [];

      const authorIds = [...new Set(data.map((s) => s.author_id))];
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, username, display_name, avatar_url')
        .in('id', authorIds);

      const profileMap = new Map((profiles || []).map((p) => [p.id, p]));
      return data.map((s) => ({ ...s, author: profileMap.get(s.author_id) ?? null }));
    },
    staleTime: 30_000,
  });
}

export function useCreateStory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ mediaUrl, mediaType, caption }: { mediaUrl: string; mediaType: 'image' | 'video'; caption?: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('stories')
        .insert({
          author_id: user.id,
          media_url: mediaUrl,
          media_type: mediaType,
          caption: caption || null,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stories'] });
    },
  });
}

// ============================================================================
// Profile Query
// ============================================================================

export function useProfile(userId?: string) {
  return useQuery({
    queryKey: ['profile', userId],
    queryFn: async (): Promise<Profile | null> => {
      if (!userId) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return null;
        userId = user.id;
      }

      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (error || !data) return null;
      return data;
    },
    staleTime: 60_000,
  });
}

// ============================================================================
// Public profile (opened from a shared link)
// ============================================================================

export function useProfileByUsername(username: string | null) {
  return useQuery({
    queryKey: ['profile-username', username],
    enabled: !!username,
    queryFn: async (): Promise<Profile | null> => {
      if (!username) return null;
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .ilike('username', escapeLike(username.replace(/^@+/, '').trim().toLowerCase()))
        .maybeSingle();
      if (error || !data) return null;
      return data as Profile;
    },
    staleTime: 60_000,
  });
}

export function usePublicPosts(authorId: string | null | undefined) {
  return useQuery({
    queryKey: ['posts', 'author', authorId],
    enabled: !!authorId,
    queryFn: async (): Promise<PostWithAuthor[]> => {
      if (!authorId) return [];
      const { data: { user } } = await supabase.auth.getUser();
      const ownProfile = !!user && user.id === authorId;

      // The author also sees their own posts held for review, clearly marked
      // "Under review" in the profile grid. Everyone else sees visible posts only.
      let postsQuery = supabase
        .from('posts')
        .select('*')
        .eq('author_id', authorId);
      postsQuery = ownProfile
        ? postsQuery.in('visibility', ['visible', 'pending_review'])
        : postsQuery.eq('visibility', 'visible');
      const { data: posts } = await postsQuery
        .order('created_at', { ascending: false })
        .limit(30);

      if (!posts || posts.length === 0) return [];

      const { data: profile } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authorId)
        .single();

      let likedIds = new Set<string>();
      let savedIds = new Set<string>();
      if (user) {
        const [{ data: likes }, { data: saves }] = await Promise.all([
          supabase.from('likes').select('post_id').eq('user_id', user.id).in('post_id', posts.map((p) => p.id)),
          supabase.from('post_saves').select('post_id').eq('user_id', user.id).in('post_id', posts.map((p) => p.id)),
        ]);
        likedIds = new Set((likes || []).map((l) => l.post_id));
        savedIds = new Set((saves || []).map((s2) => s2.post_id));
      }

      const mediaItemsMap = await fetchMediaItems(posts.map((p) => p.id));

      return posts.map((post) => ({
        ...post,
        author: (profile || {
          id: post.author_id,
          username: 'member',
          display_name: 'Sanairo Member',
          avatar_url: null,
        }) as Profile,
        is_liked_by_user: likedIds.has(post.id),
        is_saved_by_user: savedIds.has(post.id),
        media_items: mediaItemsMap.get(post.id),
      }));
    },
    staleTime: 30_000,
  });
}

/**
 * The signed-in author's own posts held as `pending_review`. Feed queries only
 * return visible posts, so without this the author would watch a post vanish.
 * They are rendered only on the author's profile with an "Under review" badge.
 */
export function useMyPendingPosts() {
  const userId = useAuthStore((s) => s.user?.id);
  const profile = useAuthStore((s) => s.user);
  return useQuery({
    queryKey: ['posts', 'pending', userId],
    enabled: !!userId,
    queryFn: async (): Promise<PostWithAuthor[]> => {
      if (!userId) return [];
      const { data: posts, error } = await supabase
        .from('posts')
        .select('*')
        .eq('author_id', userId)
        .eq('visibility', 'pending_review')
        .order('created_at', { ascending: false })
        .limit(30);
      if (error || !posts || posts.length === 0) return [];
      const mediaItemsMap = await fetchMediaItems(posts.map((p) => p.id));
      return posts.map((post) => ({
        ...post,
        author: (profile || {
          id: post.author_id,
          username: 'member',
          display_name: 'Sanairo Member',
          avatar_url: null,
        }) as Profile,
        is_liked_by_user: false,
        is_saved_by_user: false,
        media_items: mediaItemsMap.get(post.id),
      }));
    },
    staleTime: 15_000,
  });
}

export function useFollowState(authorId: string | null | undefined) {
  return useQuery({
    queryKey: ['follow-state', authorId],
    enabled: !!authorId,
    queryFn: async (): Promise<{ isFollowing: boolean; followers: number; requested: boolean }> => {
      if (!authorId) return { isFollowing: false, followers: 0, requested: false };
      const { data: { user } } = await supabase.auth.getUser();

      const [{ count }, { data: mine }, { data: pending }] = await Promise.all([
        supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', authorId),
        user
          ? supabase
              .from('follows')
              .select('follower_id')
              .eq('follower_id', user.id)
              .eq('following_id', authorId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        user && user.id !== authorId
          ? supabase
              .from('follow_requests')
              .select('requester_id')
              .eq('requester_id', user.id)
              .eq('target_id', authorId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      return { isFollowing: !!mine, followers: count || 0, requested: !!pending };
    },
    staleTime: 30_000,
  });
}

export interface FollowRequestEntry {
  requester: Profile;
  created_at: string;
}

/** Pending follow requests addressed to the signed-in user (private accounts). */
export function useFollowRequests() {
  return useQuery({
    queryKey: ['follow-requests'],
    queryFn: async (): Promise<FollowRequestEntry[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];
      const { data: rows, error } = await supabase
        .from('follow_requests')
        .select('requester_id, created_at')
        .eq('target_id', user.id)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error || !rows || rows.length === 0) return [];
      const ids = rows.map((r: any) => r.requester_id);
      const { data: profiles } = await supabase.from('profiles').select('*').in('id', ids);
      const byId = new Map((profiles || []).map((p: any) => [p.id, p as Profile]));
      return rows
        .map((r: any) => {
          const requester = byId.get(r.requester_id);
          return requester ? { requester, created_at: r.created_at } : null;
        })
        .filter(Boolean) as FollowRequestEntry[];
    },
    staleTime: 15_000,
  });
}

export function useRespondFollowRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ requesterId, action }: { requesterId: string; action: 'accept' | 'decline' }) => {
      const { data, error } = await supabase.rpc(
        action === 'accept' ? 'accept_follow_request' : 'decline_follow_request',
        { p_requester: requesterId }
      );
      if (error) throw error;
      return { accepted: action === 'accept' && data === true };
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['follow-requests'] });
      queryClient.invalidateQueries({ queryKey: ['follow-state'] });
      queryClient.invalidateQueries({ queryKey: ['follow-counts'] });
      queryClient.invalidateQueries({ queryKey: ['follow-list'] });
      queryClient.invalidateQueries({ queryKey: ['suggested-profiles'] });
      queryClient.invalidateQueries({ queryKey: ['mutuals'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

export interface FollowListEntry {
  profile: Profile;
  /** True when the signed-in user follows this person. */
  isFollowing: boolean;
  followedAt: string | null;
}

export function useFollowCounts(userId: string | null | undefined) {
  return useQuery({
    queryKey: ['follow-counts', userId],
    enabled: !!userId,
    queryFn: async (): Promise<{ followers: number; following: number; connections: number }> => {
      if (!userId) return { followers: 0, following: 0, connections: 0 };
      // GraphQL (pg_graphql) is the primary read path; REST counts are the fallback.
      try {
        return await fetchProfileStats(userId);
      } catch {
        const [{ count: followers }, { count: following }] = await Promise.all([
          supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', userId),
          supabase.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', userId),
        ]);
        return { followers: followers || 0, following: following || 0, connections: 0 };
      }
    },
    staleTime: 30_000,
  });
}

/**
 * Mutual connections for a profile, from the GraphQL `connectionCollection` /
 * `profileStatsCollection` views.
 */
export function useMutualConnections(userId: string | null | undefined) {
  return useQuery({
    queryKey: ['mutuals', userId],
    enabled: !!userId,
    queryFn: async (): Promise<MutualConnections> => {
      if (!userId) return { total: 0, people: [] };
      try {
        return await fetchMutualConnections(userId);
      } catch {
        return { total: 0, people: [] };
      }
    },
    staleTime: 60_000,
  });
}

export function useFollowList(userId: string | null | undefined, kind: 'followers' | 'following') {
  return useQuery({
    queryKey: ['follow-list', userId, kind],
    enabled: !!userId,
    queryFn: async (): Promise<FollowListEntry[]> => {
      if (!userId) return [];
      const { data: { user: me } } = await supabase.auth.getUser();

      const column = kind === 'followers' ? 'following_id' : 'follower_id';
      const otherColumn = kind === 'followers' ? 'follower_id' : 'following_id';
      const { data: rows } = await supabase
        .from('follows')
        .select(otherColumn + ', created_at')
        .eq(column, userId)
        .order('created_at', { ascending: false })
        .limit(200);
      if (!rows || rows.length === 0) return [];

      const ids = rows.map((r: any) => r[otherColumn]);
      const [{ data: profiles }, { data: myFollows }] = await Promise.all([
        supabase.from('profiles').select('*').in('id', ids),
        me
          ? supabase.from('follows').select('following_id').eq('follower_id', me.id).in('following_id', ids)
          : Promise.resolve({ data: [] as any[] }),
      ]);
      const profileMap = new Map((profiles || []).map((pr: any) => [pr.id, pr]));
      const followingSet = new Set((myFollows || []).map((f: any) => f.following_id));

      return rows
        .map((r: any) => {
          const profile = profileMap.get(r[otherColumn]);
          if (!profile) return null;
          return {
            profile: profile as Profile,
            isFollowing: followingSet.has(profile.id),
            followedAt: r.created_at,
          } as FollowListEntry;
        })
        .filter(Boolean) as FollowListEntry[];
    },
    staleTime: 30_000,
  });
}

export interface CreatorStats {
  followers: number;
  following: number;
  newFollowers30: number;
  posts: number;
  reels: number;
  stories: number;
  totalLikes: number;
  totalComments: number;
  likes30: number;
  comments30: number;
  /** Likes per day, oldest first, 30 entries. */
  dailyLikes: number[];
  postLikes: number;
  reelLikes: number;
  blockedCount: number;
  topPosts: { id: string; caption: string | null; media_url: string | null; media_type: string | null; like_count: number; comment_count: number; created_at: string }[];
}

export function useCreatorStats(userId: string | null | undefined) {
  return useQuery({
    queryKey: ['creator-stats', userId],
    enabled: !!userId,
    queryFn: async (): Promise<CreatorStats> => {
      const empty: CreatorStats = {
        followers: 0, following: 0, newFollowers30: 0, posts: 0, reels: 0, stories: 0,
        totalLikes: 0, totalComments: 0, likes30: 0, comments30: 0,
        dailyLikes: Array(30).fill(0), postLikes: 0, reelLikes: 0, blockedCount: 0, topPosts: [],
      };
      if (!userId) return empty;

      const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const [{ data: myPosts }, { count: followers }, { count: following }, { count: newFollowers30 }, { count: stories }, { count: blockedCount }] =
        await Promise.all([
          supabase
            .from('posts')
            .select('id, caption, media_url, media_type, like_count, comment_count, created_at')
            .eq('author_id', userId)
            .order('created_at', { ascending: false })
            .limit(500),
          supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', userId),
          supabase.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', userId),
          supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', userId).gte('created_at', since30),
          supabase.from('stories').select('*', { count: 'exact', head: true }).eq('author_id', userId),
          supabase.from('user_blocks').select('*', { count: 'exact', head: true }).eq('blocker_id', userId),
        ]);

      const posts = myPosts || [];
      const postIds = posts.map((pt) => pt.id);
      let likeRows: any[] = [];
      let commentRows: any[] = [];
      if (postIds.length > 0) {
        const [{ data: likes }, { data: comments }] = await Promise.all([
          supabase.from('likes').select('post_id, created_at').in('post_id', postIds).limit(5000),
          supabase.from('comments').select('created_at').in('post_id', postIds).gte('created_at', since30).limit(5000),
        ]);
        likeRows = likes || [];
        commentRows = comments || [];
      }

      const typeByPost = new Map(posts.map((pt) => [pt.id, pt.media_type]));
      let postLikes = 0;
      let reelLikes = 0;
      const dailyLikes = Array(30).fill(0);
      const now = Date.now();
      for (const l of likeRows) {
        if (typeByPost.get(l.post_id) === 'video') reelLikes++;
        else postLikes++;
        const dayIndex = Math.floor((now - new Date(l.created_at).getTime()) / (24 * 60 * 60 * 1000));
        if (dayIndex >= 0 && dayIndex < 30) dailyLikes[29 - dayIndex]++;
      }

      return {
        followers: followers || 0,
        following: following || 0,
        newFollowers30: newFollowers30 || 0,
        posts: posts.length,
        reels: posts.filter((pt) => pt.media_type === 'video').length,
        stories: stories || 0,
        totalLikes: posts.reduce((sum, pt) => sum + (pt.like_count || 0), 0),
        totalComments: posts.reduce((sum, pt) => sum + (pt.comment_count || 0), 0),
        likes30: likeRows.filter((l) => new Date(l.created_at).getTime() >= new Date(since30).getTime()).length,
        comments30: commentRows.length,
        dailyLikes,
        postLikes,
        reelLikes,
        blockedCount: blockedCount || 0,
        topPosts: [...posts]
          .sort((a, b) => (b.like_count || 0) + (b.comment_count || 0) - ((a.like_count || 0) + (a.comment_count || 0)))
          .slice(0, 12),
      };
    },
    staleTime: 30_000,
  });
}

export function useToggleFollow() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      authorId,
      isFollowing,
      isRequested,
    }: {
      authorId: string;
      isFollowing: boolean;
      isRequested?: boolean;
    }): Promise<'following' | 'requested' | 'unfollowed' | 'cancelled'> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      if (user.id === authorId) throw new Error('You cannot follow yourself');

      if (isFollowing) {
        const { error } = await supabase
          .from('follows')
          .delete()
          .eq('follower_id', user.id)
          .eq('following_id', authorId);
        if (error) throw error;
        return 'unfollowed';
      }
      if (isRequested) {
        // Cancel a pending request to a private account.
        const { error } = await supabase
          .from('follow_requests')
          .delete()
          .eq('requester_id', user.id)
          .eq('target_id', authorId);
        if (error) throw error;
        return 'cancelled';
      }
      // request_follow follows public accounts immediately and files a
      // pending request for private accounts.
      const { data, error } = await supabase.rpc('request_follow', { p_target: authorId });
      if (error) throw error;
      return data === 'requested' ? 'requested' : 'following';
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['follow-state', vars.authorId] });
      queryClient.invalidateQueries({ queryKey: ['profile-search'] });
      queryClient.invalidateQueries({ queryKey: ['follow-requests'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['posts'] });
      queryClient.invalidateQueries({ queryKey: ['follow-counts'] });
      queryClient.invalidateQueries({ queryKey: ['follow-list'] });
      queryClient.invalidateQueries({ queryKey: ['suggested-profiles'] });
      queryClient.invalidateQueries({ queryKey: ['mutuals'] });
      queryClient.invalidateQueries({ queryKey: ['creator-stats'] });
    },
  });
}

/** People to follow on the desktop right rail: newest members I do not follow. */
export interface FollowFlags {
  closeFriend: boolean;
  favorite: boolean;
  muted: boolean;
  restricted: boolean;
}

/** Close-friends / favorite / mute / restrict state for one author. */
export function useFollowFlags(authorId: string | null | undefined) {
  return useQuery({
    queryKey: ['follow-flags', authorId],
    enabled: !!authorId,
    queryFn: async (): Promise<FollowFlags> => {
      const empty: FollowFlags = { closeFriend: false, favorite: false, muted: false, restricted: false };
      if (!authorId) return empty;
      const { data: { user: me } } = await supabase.auth.getUser();
      if (!me || me.id === authorId) return empty;
      const [{ data: followRow }, { data: muteRow }, { data: restrictRow }] = await Promise.all([
        supabase.from('follows').select('is_close_friend, is_favorite').eq('follower_id', me.id).eq('following_id', authorId).maybeSingle(),
        supabase.from('user_mutes').select('muted_id').eq('muter_id', me.id).eq('muted_id', authorId).maybeSingle(),
        supabase.from('user_restricts').select('restricted_id').eq('restricter_id', me.id).eq('restricted_id', authorId).maybeSingle(),
      ]);
      return {
        closeFriend: !!followRow?.is_close_friend,
        favorite: !!followRow?.is_favorite,
        muted: !!muteRow,
        restricted: !!restrictRow,
      };
    },
    staleTime: 15_000,
  });
}

export function useSetFollowFlag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ authorId, field, value }: { authorId: string; field: 'is_close_friend' | 'is_favorite'; value: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('follows')
        .update({ [field]: value })
        .eq('follower_id', user.id)
        .eq('following_id', authorId);
      if (error) throw error;
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['follow-flags', vars.authorId] });
    },
  });
}

export function useToggleMute() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ authorId, muted }: { authorId: string; muted: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      if (muted) {
        const { error } = await supabase.from('user_mutes').delete().eq('muter_id', user.id).eq('muted_id', authorId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('user_mutes').insert({ muter_id: user.id, muted_id: authorId });
        if (error && !/duplicate key/i.test(error.message)) throw error;
      }
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['follow-flags', vars.authorId] });
      queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
  });
}

export function useToggleRestrict() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ authorId, restricted }: { authorId: string; restricted: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      if (restricted) {
        const { error } = await supabase.from('user_restricts').delete().eq('restricter_id', user.id).eq('restricted_id', authorId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('user_restricts').insert({ restricter_id: user.id, restricted_id: authorId });
        if (error && !/duplicate key/i.test(error.message)) throw error;
      }
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['follow-flags', vars.authorId] });
      queryClient.invalidateQueries({ queryKey: ['comments'] });
      queryClient.invalidateQueries({ queryKey: ['dm-conversations'] });
      queryClient.invalidateQueries({ queryKey: ['dm-messages'] });
    },
  });
}

export function useSuggestedProfiles(limit = 5) {
  return useQuery({
    queryKey: ['suggested-profiles', limit],
    queryFn: async (): Promise<SuggestedProfile[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];

      // Primary: GraphQL second-degree suggestions ranked by mutual count.
      try {
        const suggestions = await fetchFollowSuggestions(limit);
        if (suggestions.length > 0) return suggestions;
      } catch {
        // Fall through to the REST "newest members" fallback below.
      }

      // Fallback for brand-new accounts with no second-degree graph yet:
      // newest members I do not already follow.
      const [{ data: profiles }, { data: follows }] = await Promise.all([
        supabase
          .from('profiles')
          .select('*')
          .neq('id', user.id)
          .order('created_at', { ascending: false })
          .limit(20),
        supabase.from('follows').select('following_id').eq('follower_id', user.id),
      ]);

      const following = new Set((follows || []).map((f) => f.following_id));
      return (profiles || [])
        .filter((p) => !following.has(p.id) && !p.is_internal)
        .slice(0, limit)
        .map((profile) => ({ profile: profile as Profile, isFollowing: false, mutualCount: 0 }));
    },
    staleTime: 60_000,
  });
}

// ============================================================================
// Communities Query
// ============================================================================

export function useCommunities() {
  return useQuery({
    queryKey: ['communities'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('communities')
        .select('*')
        .order('created_at', { ascending: false });

      if (error || !data) return [];

      // Get member counts
      const communityIds = data.map(c => c.id);
      const { data: members } = await supabase
        .from('community_members')
        .select('community_id')
        .in('community_id', communityIds);

      const memberCounts = new Map<string, number>();
      members?.forEach(m => {
        memberCounts.set(m.community_id, (memberCounts.get(m.community_id) || 0) + 1);
      });

      // Check user membership
      const { data: { user } } = await supabase.auth.getUser();
      let userMemberships: Set<string> = new Set();
      if (user) {
        const { data: um } = await supabase
          .from('community_members')
          .select('community_id')
          .eq('user_id', user.id);
        userMemberships = new Set(um?.map(m => m.community_id) || []);
      }

      return data.map(c => ({
        ...c,
        member_count: memberCounts.get(c.id) || 0,
        is_joined: userMemberships.has(c.id),
      }));
    },
    staleTime: 30_000,
  });
}

export function useToggleJoinCommunity() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ communityId, isJoined }: { communityId: string; isJoined: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      if (isJoined) {
        const { error } = await supabase
          .from('community_members')
          .delete()
          .eq('community_id', communityId)
          .eq('user_id', user.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('community_members')
          .insert({ community_id: communityId, user_id: user.id });
        if (error) throw error;
      }
    },
    onMutate: async ({ communityId, isJoined }) => {
      await queryClient.cancelQueries({ queryKey: ['communities'] });
      const previous = queryClient.getQueryData(['communities']);

      queryClient.setQueryData(['communities'], (old: any[] | undefined) =>
        old?.map(c =>
          c.id === communityId
            ? { ...c, is_joined: !isJoined, member_count: c.member_count + (isJoined ? -1 : 1) }
            : c
        )
      );

      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['communities'], context.previous);
      }
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['communities'] });
      // Joining/leaving changes who is in the group, so the member list
      // (cached for 15s) must refresh before it is opened again.
      queryClient.invalidateQueries({ queryKey: ['community-members', vars?.communityId] });
    },
  });
}

// ============================================================================
// Events Query
// ============================================================================

export function useEvents() {
  return useQuery({
    queryKey: ['events'],
    queryFn: async (): Promise<EventWithRSVP[]> => {
      const { data, error } = await supabase
        .from('events')
        .select('*')
        .order('starts_at', { ascending: true });

      if (error || !data) return [];

      const eventIds = data.map((e) => e.id);
      const { data: tickets } = await supabase
        .from('event_tickets')
        .select('*')
        .in('event_id', eventIds);

      const counts = new Map<string, number>();
      const mine = new Map<string, EventTicket>();
      const { data: { user } } = await supabase.auth.getUser();
      for (const t of tickets || []) {
        counts.set(t.event_id, (counts.get(t.event_id) || 0) + 1);
        if (user && t.user_id === user.id) mine.set(t.event_id, t as EventTicket);
      }

      const hostIds = [...new Set(data.map((e) => e.created_by).filter(Boolean))] as string[];
      const communityIds = [...new Set(data.map((e) => e.community_id).filter(Boolean))] as string[];

      const [{ data: hosts }, { data: communities }] = await Promise.all([
        hostIds.length
          ? supabase.from('profiles').select('id, username, display_name, avatar_url').in('id', hostIds)
          : Promise.resolve({ data: [] as any[] }),
        communityIds.length
          ? supabase.from('communities').select('id, name').in('id', communityIds)
          : Promise.resolve({ data: [] as any[] }),
      ]);

      const hostMap = new Map((hosts || []).map((h: any) => [h.id, h]));
      const communityMap = new Map((communities || []).map((c: any) => [c.id, c]));

      return data.map((e) => ({
        ...e,
        rsvp_count: counts.get(e.id) || 0,
        my_ticket: mine.get(e.id) || null,
        host: e.created_by ? hostMap.get(e.created_by) || null : null,
        community: e.community_id ? communityMap.get(e.community_id) || null : null,
        user_rsvp: mine.has(e.id) ? 'going' : undefined,
      }));
    },
    staleTime: 30_000,
  });
}

export function useCreateEvent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      title: string;
      description: string;
      startsAt: string;
      endsAt: string | null;
      location: string;
      address: string;
      isOnline: boolean;
      coverUrl: string | null;
      capacity: number | null;
      communityId: string | null;
    }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('events')
        .insert({
          title: input.title,
          description: input.description,
          starts_at: input.startsAt,
          ends_at: input.endsAt,
          location: input.isOnline ? 'Online' : input.location,
          address: input.address || null,
          is_online: input.isOnline,
          cover_url: input.coverUrl,
          capacity: input.capacity,
          community_id: input.communityId,
          created_by: user.id,
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as Event;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['events'] });
    },
  });
}

/** RSVP: creates the ticket that is also the QR entry pass. */
export function useRsvpEvent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ eventId, capacity, sold }: { eventId: string; capacity?: number | null; sold?: number }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      if (capacity && sold !== undefined && sold >= capacity) {
        throw new Error('This event is full');
      }

      const { data, error } = await supabase
        .from('event_tickets')
        .insert({ event_id: eventId, user_id: user.id })
        .select('*')
        .single();
      if (error) throw error;

      // Keep the older RSVP table in step so existing counts stay truthful.
      await supabase
        .from('event_rsvps')
        .upsert({ event_id: eventId, user_id: user.id, status: 'going' }, { onConflict: 'event_id,user_id' });

      return data as EventTicket;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['events'] });
      queryClient.invalidateQueries({ queryKey: ['event-tickets'] });
    },
  });
}

export function useCancelTicket() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ eventId }: { eventId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('event_tickets')
        .delete()
        .eq('event_id', eventId)
        .eq('user_id', user.id);
      if (error) throw error;
      await supabase.from('event_rsvps').delete().eq('event_id', eventId).eq('user_id', user.id);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['events'] });
      queryClient.invalidateQueries({ queryKey: ['event-tickets'] });
    },
  });
}

export function useEventTickets(eventId: string | null) {
  return useQuery({
    queryKey: ['event-tickets', eventId],
    enabled: !!eventId,
    queryFn: async (): Promise<EventAttendee[]> => {
      if (!eventId) return [];
      const { data, error } = await supabase
        .from('event_tickets')
        .select('*')
        .eq('event_id', eventId)
        .order('created_at', { ascending: true });
      if (error || !data) return [];

      const ids = [...new Set(data.map((t) => t.user_id))];
      const { data: profiles } = ids.length
        ? await supabase.from('profiles').select('id, username, display_name, avatar_url').in('id', ids)
        : { data: [] as any[] };
      const map = new Map((profiles || []).map((p: any) => [p.id, p]));

      return data.map((t) => ({ ...(t as EventTicket), profile: map.get(t.user_id) || null }));
    },
    staleTime: 15_000,
  });
}

/** Host check-in: accepts the short code (typed or from a scanned QR). */
export function useCheckInTicket() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ eventId, code }: { eventId: string; code: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const clean = code.trim().toUpperCase();
      const { data: ticket, error } = await supabase
        .from('event_tickets')
        .select('*')
        .eq('event_id', eventId)
        .eq('code', clean)
        .maybeSingle();

      if (error) throw error;
      if (!ticket) throw new Error('No ticket matches that code');
      if (ticket.status === 'checked_in') throw new Error('That ticket was already checked in');

      const { error: updErr } = await supabase
        .from('event_tickets')
        .update({ status: 'checked_in', checked_in_at: new Date().toISOString(), checked_in_by: user.id })
        .eq('id', ticket.id);
      if (updErr) throw updErr;
      return ticket.id as string;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['event-tickets'] });
    },
  });
}

export function useRemoveAttendee() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ ticketId }: { ticketId: string }) => {
      const { error } = await supabase.from('event_tickets').delete().eq('id', ticketId);
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['event-tickets'] });
      queryClient.invalidateQueries({ queryKey: ['events'] });
    },
  });
}

// ============================================================================
// Community groups
// ============================================================================

export function useCreateCommunity() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: { name: string; description: string; category: string; coverUrl: string | null }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      // Public @handle: letters and digits from the name plus a short random
      // suffix so two groups with the same name never collide.
      const base =
        input.name
          .toLowerCase()
          .normalize('NFKD')
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 20) || 'community';
      let data: any = null;
      let error: any = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const username = `${base}${Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, 'x')}`;
        ({ data, error } = await supabase
          .from('communities')
          .insert({
            name: input.name,
            username,
            description: input.description,
            category: input.category || null,
            cover_url: input.coverUrl,
            created_by: user.id,
          })
          .select('*')
          .single());
        if (!error || (error as { code?: string }).code !== '23505') break;
      }
      if (error) throw error;
      if (!data) throw new Error('Could not create the community');

      // The creator is the first member, otherwise they cannot post in their own group.
      await supabase
        .from('community_members')
        .insert({ community_id: data.id, user_id: user.id, role: 'owner' })
        .select('community_id');

      return data as Community;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['communities'] });
    },
  });
}

export function useCommunityPosts(communityId: string | null) {
  const queryClient = useQueryClient();

  // Group chat: new messages appear for every member without a reload.
  // Polling below is the fallback where realtime is not enabled.
  useEffect(() => {
    if (!communityId) return;
    const channel = supabase
      .channel(`community-${communityId}-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'community_posts', filter: `community_id=eq.${communityId}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['community-posts', communityId] });
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [communityId, queryClient]);

  return useQuery({
    queryKey: ['community-posts', communityId],
    enabled: !!communityId,
    queryFn: async (): Promise<CommunityPostWithAuthor[]> => {
      if (!communityId) return [];
      const { data, error } = await supabase
        .from('community_posts')
        .select('*')
        .eq('community_id', communityId)
        .order('created_at', { ascending: true })
        .limit(300);
      if (error || !data) return [];

      const ids = [...new Set(data.map((p) => p.author_id))];
      const { data: profiles } = ids.length
        ? await supabase.from('profiles').select('id, username, display_name, avatar_url').in('id', ids)
        : { data: [] as any[] };
      const map = new Map((profiles || []).map((p: any) => [p.id, p]));

      // Which posts this member liked (heart on community posts).
      const postIds = data.map((p: any) => p.id);
      const { data: authData } = await supabase.auth.getUser();
      let liked = new Set<string>();
      if (authData?.user && postIds.length) {
        const { data: likeRows } = await supabase
          .from('community_post_likes')
          .select('post_id')
          .eq('user_id', authData.user.id)
          .in('post_id', postIds);
        liked = new Set((likeRows || []).map((l: any) => l.post_id));
      }

      return data.map((p) => ({
        ...(p as CommunityPost),
        author: map.get(p.author_id) || null,
        is_liked_by_user: liked.has(p.id),
      }));
    },
    staleTime: 10_000,
    refetchInterval: 10_000,
  });
}

/** Create a community feed post (text, photo, video or photo/video + caption). */
export function useCreateCommunityPost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      communityId,
      body,
      mediaUrl,
      mediaType,
    }: {
      communityId: string;
      body: string;
      mediaUrl?: string | null;
      mediaType?: 'image' | 'video' | null;
    }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase.from('community_posts').insert({
        community_id: communityId,
        author_id: user.id,
        body: body.trim(),
        kind: 'post',
        media_url: mediaUrl || null,
        media_type: mediaUrl ? mediaType || 'image' : null,
      });
      if (error) throw error;
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['community-posts', vars.communityId] });
    },
  });
}

/** Delete a community post or chat message (author, admins and owner). */
export function useDeleteCommunityPost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ postId }: { communityId: string; postId: string }) => {
      const { error } = await supabase.from('community_posts').delete().eq('id', postId);
      if (error) throw error;
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['community-posts', vars.communityId] });
    },
  });
}

/** Like / unlike a community post; the DB trigger keeps like_count in sync. */
export function useToggleCommunityPostLike() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      postId,
      isLiked,
    }: {
      communityId: string;
      postId: string;
      isLiked: boolean;
    }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      if (isLiked) {
        const { error } = await supabase
          .from('community_post_likes')
          .delete()
          .eq('post_id', postId)
          .eq('user_id', user.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('community_post_likes')
          .insert({ post_id: postId, user_id: user.id });
        if (error) throw error;
      }
    },
    onMutate: ({ communityId, postId, isLiked }) => {
      const key = ['community-posts', communityId];
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: any[] | undefined) =>
        old?.map((p) =>
          p.id === postId
            ? {
                ...p,
                is_liked_by_user: !isLiked,
                like_count: Math.max(0, (p.like_count || 0) + (isLiked ? -1 : 1)),
              }
            : p
        )
      );
      return { key, previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(context.key, context.previous);
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['community-posts', vars.communityId] });
    },
  });
}

export interface CommunityMemberEntry {
  user_id: string;
  role: 'member' | 'moderator' | 'owner';
  /** Roles as stored; owner is implicit for community.created_by. */
  joined_at: string;
  profile: { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
}

/** Everyone in a community group, with profile details for the member list. */
export function useCommunityMembers(communityId: string | null) {
  return useQuery({
    queryKey: ['community-members', communityId],
    enabled: !!communityId,
    queryFn: async (): Promise<CommunityMemberEntry[]> => {
      if (!communityId) return [];
      const { data, error } = await supabase
        .from('community_members')
        .select('user_id, role, joined_at')
        .eq('community_id', communityId)
        .order('joined_at', { ascending: true });
      if (error || !data) return [];

      const ids = [...new Set(data.map((m) => m.user_id))];
      const { data: profiles } = ids.length
        ? await supabase.from('profiles').select('id, username, display_name, avatar_url').in('id', ids)
        : { data: [] as any[] };
      const map = new Map((profiles || []).map((p: any) => [p.id, p]));

      return data.map((m: any) => ({
        user_id: m.user_id,
        role: m.role || 'member',
        joined_at: m.joined_at,
        profile: map.get(m.user_id) || null,
      }));
    },
    staleTime: 15_000,
  });
}

/** Group admin removes a member from the group (like removing from a WhatsApp group). */
export function useRemoveCommunityMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ communityId, userId }: { communityId: string; userId: string }) => {
      const { error } = await supabase
        .from('community_members')
        .delete()
        .eq('community_id', communityId)
        .eq('user_id', userId);
      if (error) throw error;
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['community-members', vars.communityId] });
      queryClient.invalidateQueries({ queryKey: ['communities'] });
    },
  });
}

/** Owner promotes a member to admin (moderator) or back to member. */
export function useUpdateCommunityMemberRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      communityId,
      userId,
      role,
    }: {
      communityId: string;
      userId: string;
      role: 'member' | 'moderator';
    }) => {
      const { data, error } = await supabase
        .from('community_members')
        .update({ role })
        .eq('community_id', communityId)
        .eq('user_id', userId)
        .select('user_id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Only the community owner can change admin roles');
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['community-members', vars.communityId] });
    },
  });
}

/** Group admin blocks a member: removes them and stops them from joining again. */
export function useBlockCommunityMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ communityId, userId }: { communityId: string; userId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error: blockError } = await supabase
        .from('community_blocks')
        .upsert({ community_id: communityId, user_id: userId, blocked_by: user.id });
      if (blockError) throw blockError;
      const { error: removeError } = await supabase
        .from('community_members')
        .delete()
        .eq('community_id', communityId)
        .eq('user_id', userId);
      if (removeError) throw removeError;
    },
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ['community-members', vars.communityId] });
      queryClient.invalidateQueries({ queryKey: ['communities'] });
      queryClient.invalidateQueries({ queryKey: ['community-blocks', vars.communityId] });
    },
  });
}

/** People blocked from a community (visible to the group admin). */
export function useCommunityBlocks(communityId: string | null) {
  return useQuery({
    queryKey: ['community-blocks', communityId],
    enabled: !!communityId,
    queryFn: async (): Promise<{ user_id: string; created_at: string }[]> => {
      if (!communityId) return [];
      const { data, error } = await supabase
        .from('community_blocks')
        .select('user_id, created_at')
        .eq('community_id', communityId);
      if (error || !data) return [];
      return data as { user_id: string; created_at: string }[];
    },
    staleTime: 30_000,
  });
}

export function usePostCommunityMessage() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ communityId, body }: { communityId: string; body: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('community_posts')
        .insert({ community_id: communityId, author_id: user.id, body: body.trim() });
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['community-posts'] });
    },
  });
}

// ============================================================================
// Courses Query
// ============================================================================

export function useCourses() {
  return useQuery({
    queryKey: ['courses'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('courses')
        .select('*')
        .order('created_at', { ascending: false });

      if (error || !data) return [];

      // Get lesson counts and progress
      const courseIds = data.map(c => c.id);
      const { data: lessons } = await supabase
        .from('lessons')
        .select('id, course_id')
        .in('course_id', courseIds);

      const lessonCounts = new Map<string, number>();
      lessons?.forEach(l => {
        lessonCounts.set(l.course_id, (lessonCounts.get(l.course_id) || 0) + 1);
      });

      // Get user progress
      const { data: { user } } = await supabase.auth.getUser();
      let completedCounts = new Map<string, number>();
      if (user) {
        const lessonIds = lessons?.map(l => l.id) || [];
        if (lessonIds.length > 0) {
          const { data: progress } = await supabase
            .from('course_progress')
            .select('lesson_id')
            .eq('user_id', user.id)
            .eq('completed', true)
            .in('lesson_id', lessonIds);

          progress?.forEach(p => {
            const lesson = lessons?.find(l => l.id === p.lesson_id);
            if (lesson) {
              completedCounts.set(lesson.course_id, (completedCounts.get(lesson.course_id) || 0) + 1);
            }
          });
        }
      }

      return data.map(c => ({
        ...c,
        total_lessons: lessonCounts.get(c.id) || 0,
        completed_lessons: completedCounts.get(c.id) || 0,
      }));
    },
    staleTime: 30_000,
  });
}

// ============================================================================
// Notifications Query
// ============================================================================

export function useNotifications() {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);

  // New likes/comments/messages should reach the bell without a reload. The
  // realtime subscription is instant where enabled; polling is the fallback.
  useEffect(() => {
    if (!userId) return;
    // The bell (Header) and the notifications sheet both call this hook. Supabase
    // reuses a channel by topic, so a shared topic would try to add callbacks to
    // an already-subscribed channel and throw; give every caller its own topic.
    const channel = supabase
      .channel(`notifications-${userId}-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        () => queryClient.invalidateQueries({ queryKey: ['notifications'] })
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, queryClient]);

  return useQuery({
    // Scoped by user so another account's cached rows never flash on switch.
    queryKey: ['notifications', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];

      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error || !data) return [];
      return data;
    },
    staleTime: 10_000,
    refetchInterval: 15_000,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (notificationId: string) => {
      const { error } = await supabase
        .from('notifications')
        .update({ read: true })
        .eq('id', notificationId);
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

// ============================================================================
// Events RSVP
// ============================================================================

export function useToggleRSVP() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ eventId, isGoing }: { eventId: string; isGoing: boolean }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      if (isGoing) {
        const { error } = await supabase
          .from('event_rsvps')
          .delete()
          .eq('event_id', eventId)
          .eq('user_id', user.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('event_rsvps')
          .upsert({ event_id: eventId, user_id: user.id, status: 'going' });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events'] });
    },
  });
}

// ============================================================================
// Course Progress
// ============================================================================

export function useCompleteLesson() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ lessonId }: { lessonId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { error } = await supabase
        .from('course_progress')
        .upsert({ user_id: user.id, lesson_id: lessonId, completed: true, completed_at: new Date().toISOString() });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['courses'] });
    },
  });
}

/** Lessons for a course with the current user's completion flags */
export function useLessons(courseId: string | null) {
  return useQuery({
    queryKey: ['lessons', courseId],
    queryFn: async () => {
      if (!courseId) return [];
      const { data: { user } } = await supabase.auth.getUser();

      const { data: lessons } = await supabase
        .from('lessons')
        .select('id, course_id, title, content_url, order_index')
        .eq('course_id', courseId)
        .order('order_index', { ascending: true });
      if (!lessons || lessons.length === 0) return [];

      let completedIds = new Set<string>();
      if (user) {
        const { data: progress } = await supabase
          .from('course_progress')
          .select('lesson_id')
          .eq('user_id', user.id)
          .eq('completed', true);
        completedIds = new Set(progress?.map(p => p.lesson_id) || []);
      }
      return lessons.map(l => ({ ...l, completed: completedIds.has(l.id) }));
    },
    enabled: !!courseId,
  });
}

/** Next incomplete lesson for a course — used by CoursesView "complete lesson" */
export function useNextLesson(courseId: string | null) {
  return useQuery({
    queryKey: ['lessons', 'next', courseId],
    queryFn: async () => {
      if (!courseId) return null;
      const { data: { user } } = await supabase.auth.getUser();

      const { data: lessons } = await supabase
        .from('lessons')
        .select('id, course_id, title, order_index')
        .eq('course_id', courseId)
        .order('order_index', { ascending: true });
      if (!lessons || lessons.length === 0) return null;

      let completedIds = new Set<string>();
      if (user) {
        const { data: progress } = await supabase
          .from('course_progress')
          .select('lesson_id')
          .eq('user_id', user.id)
          .eq('completed', true);
        completedIds = new Set(progress?.map(p => p.lesson_id) || []);
      }
      return lessons.find(l => !completedIds.has(l.id)) || null;
    },
    enabled: !!courseId,
  });
}

// ============================================================================
// Growth Circles (people you follow) — backs the stories row on the feed
// ============================================================================

export interface GrowthCircle {
  id: string;
  username: string;
  avatar_url: string | null;
}

export function useGrowthCircles() {
  return useQuery({
    queryKey: ['growth_circles'],
    queryFn: async (): Promise<GrowthCircle[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];

      const { data: follows } = await supabase
        .from('follows')
        .select('following_id')
        .eq('follower_id', user.id);
      const ids = (follows || []).map(f => f.following_id);
      if (ids.length === 0) return [];

      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, username, avatar_url')
        .in('id', ids)
        .eq('is_internal', false);

      return (profiles || []) as GrowthCircle[];
    },
    staleTime: 60_000,
  });
}


// ============================================================================
// Usernames + People search (Explore)
// ============================================================================

/** True when no other profile owns this handle (case-insensitive). */
export async function isUsernameAvailable(username: string, exceptUserId?: string): Promise<boolean> {
  let query = supabase
    .from('profiles')
    .select('id')
    .ilike('username', escapeLike(username.trim().toLowerCase()))
    .limit(2);
  if (exceptUserId) query = query.neq('id', exceptUserId);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).length === 0;
}

export interface PeopleSearchResult {
  profile: Profile;
  isFollowing: boolean;
  isRequested: boolean;
}

/**
 * Find people on Sanairo by @username, display name or bio. Internal system
 * accounts are never listed. The viewer is included so a signed-in user can
 * find their own profile by name; their row shows "You" instead of Follow.
 */
export function useProfileSearch(search: string) {
  const userId = useAuthStore((s) => s.user?.id);
  const queryText = search.trim();

  return useQuery({
    // The directory is cached once and filtered on the client, so typing does
    // not refetch every profile on each keystroke. A single SQL ILIKE cannot
    // match "Rakesh Gupta 87655" when the username is `rakeshgupta87655` and
    // the display name is "Rakesh bhai"; token matching across fields can.
    queryKey: ['profile-search', userId],
    enabled: !!userId,
    queryFn: async (): Promise<PeopleSearchResult[]> => {
      const pageSize = 500;
      let pageFrom = 0;
      let allProfiles: Profile[] = [];
      while (true) {
        const { data: page, error: pageError } = await supabase
          .from('profiles')
          .select('*')
          .eq('is_internal', false)
          .order('username', { ascending: true })
          .range(pageFrom, pageFrom + pageSize - 1);
        if (pageError) throw pageError;
        const rows = (page || []) as Profile[];
        allProfiles = allProfiles.concat(rows);
        if (rows.length < pageSize) break;
        pageFrom += pageSize;
      }

      const [{ data: follows }, { data: requests }] = await Promise.all([
        supabase.from('follows').select('following_id').eq('follower_id', userId!),
        supabase.from('follow_requests').select('target_id').eq('requester_id', userId!),
      ]);
      const profiles = allProfiles;
      const following = new Set((follows || []).map((f) => f.following_id as string));
      const requested = new Set((requests || []).map((r) => r.target_id as string));
      return ((profiles || []) as Profile[]).map((profile) => ({
        profile,
        isFollowing: following.has(profile.id),
        isRequested: requested.has(profile.id),
      }));
    },
    select: (rows) => {
      const ranked = rankPeopleResults(rows.map((row) => row.profile), queryText);
      const byId = new Map(rows.map((row) => [row.profile.id, row]));
      return ranked.map((profile) => byId.get(profile.id)!).filter(Boolean);
    },
    // New accounts must be discoverable right away. Keep the directory fresh
    // whenever Explore/People is opened, focused or searched instead of
    // serving a stale list captured before the other person signed up.
    staleTime: 0,
    gcTime: 60_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}
