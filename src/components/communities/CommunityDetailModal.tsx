import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Users,
  Send,
  Check,
  Smile,
  UserMinus,
  Ban,
  ArrowLeft,
  MessageCircle,
  LayoutGrid,
  ImagePlus,
  Heart,
  Trash2,
  Film,
  ShieldCheck,
  ShieldPlus,
  ShieldMinus,
  Info,
  Link2,
  Bell,
  BellOff,
  Search,
} from 'lucide-react';
import { CommunityPostWithAuthor, CommunityWithMemberCount } from '../../types';
import { useUIStore } from '../../stores/useUIStore';
import { useAuthStore } from '../../stores/useAuthStore';
import {
  useCommunityPosts,
  useCommunityMembers,
  useBlockCommunityMember,
  useRemoveCommunityMember,
  useUpdateCommunityMemberRole,
  useCreateCommunityPost,
  useDeleteCommunityPost,
  useToggleCommunityPostLike,
  usePostCommunityMessage,
  useToggleJoinCommunity,
} from '../../hooks/useSupabase';
import { Avatar } from '../ui/Avatar';
import { Spinner } from '../ui/Spinner';
import { timeAgo } from '../../lib/time';
import { uploadPostMedia } from '../../lib/storage';
import { communityInviteLink, copyCommunityInviteLink } from '../../lib/share';

interface Props {
  community: CommunityWithMemberCount;
  onClose: () => void;
}

const EMOJIS = [
  '😀', '😂', '🥰', '😎', '🤔', '😮', '😅', '😭',
  '👍', '👏', '🙏', '🤝', '❤️', '🔥', '💯', '🎉',
  '✅', '✨', '💪', '📚', '🎯', '🚀', '☕', '🌙',
];

type Screen = 'channel' | 'info' | 'members';
type ChannelTab = 'posts' | 'chat';

/** Instagram-style date separator label for channel feed posts. */
function feedDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

const mutedKey = (communityId: string) => `sanairo.community.muted.${communityId}`;

/**
 * Community channel, laid out like an Instagram group/channel:
 * header with @handle and member count, a Posts feed (photos, videos and
 * text), a Chat tab for group messages, and an info screen with People,
 * Invite link and admin controls. The owner can promote members to admins;
 * owners and admins can delete posts and remove or block people.
 */
export const CommunityDetailModal: React.FC<Props> = ({ community, onClose }) => {
  const { isDarkMode, showToast } = useUIStore();
  const me = useAuthStore((s) => s.user);
  const toggleJoin = useToggleJoinCommunity();
  const postMessage = usePostCommunityMessage();
  const createPost = useCreateCommunityPost();
  const deletePost = useDeleteCommunityPost();
  const togglePostLike = useToggleCommunityPostLike();
  const removeMember = useRemoveCommunityMember();
  const blockMember = useBlockCommunityMember();
  const updateRole = useUpdateCommunityMemberRole();

  const isOwner = !!me && community.created_by === me.id;
  const canPost = !!community.is_joined || isOwner;
  // Group chat and posts are private: only members/owner read them (RLS in 017).
  const { data: posts = [], isLoading } = useCommunityPosts(canPost ? community.id : null);
  const { data: members = [] } = useCommunityMembers(community.id);

  const [screen, setScreen] = useState<Screen>('channel');
  const [tab, setTab] = useState<ChannelTab>('posts');
  const [draft, setDraft] = useState('');
  const [postText, setPostText] = useState('');
  const [postFile, setPostFile] = useState<File | null>(null);
  const [postPreview, setPostPreview] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(mutedKey(community.id)) === '1';
    } catch {
      return false;
    }
  });
  const toggleMuted = () => {
    setMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(mutedKey(community.id), next ? '1' : '0');
      } catch {
        // Private mode / storage disabled: keep the in-memory toggle.
      }
      showToast(next ? 'Notifications muted for this community' : 'Notifications unmuted');
      return next;
    });
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  const ink = isDarkMode ? 'text-[#F5F5F5]' : 'text-black';
  const soft = isDarkMode ? 'text-[#9A9A9A]' : 'text-gray-500';
  const hairline = isDarkMode ? 'border-white/10' : 'border-gray-200';
  const panel = isDarkMode ? 'bg-[#0D0D0D]' : 'bg-white';
  const field = isDarkMode ? 'bg-white/5 text-[#F5F5F5] placeholder-[#6E6E6E]' : 'bg-[#F5F5F5] text-black placeholder-[#999999]';

  const handle =
    community.username ||
    community.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) ||
    'community';
  const initial = (community.name.trim()[0] || 'S').toUpperCase();
  const myRole = members.find((m) => m.user_id === me?.id)?.role;
  const isAdmin = isOwner || myRole === 'moderator' || myRole === 'owner';

  const adminIds = useMemo(() => {
    const set = new Set<string>();
    members.forEach((m) => {
      if (m.role === 'owner' || m.role === 'moderator' || m.user_id === community.created_by) set.add(m.user_id);
    });
    if (community.created_by) set.add(community.created_by);
    return set;
  }, [members, community.created_by]);

  const { feedPosts, chatMessages } = useMemo(() => {
    const feed = posts.filter((p) => (p.kind || 'message') === 'post').slice().reverse();
    const chat = posts.filter((p) => (p.kind || 'message') === 'message');
    return { feedPosts: feed, chatMessages: chat };
  }, [posts]);

  // Object URL preview for the picked photo/video.
  useEffect(() => {
    if (!postFile) {
      setPostPreview(null);
      return;
    }
    const url = URL.createObjectURL(postFile);
    setPostPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [postFile]);

  // Keep the newest chat message in view, like a chat app.
  useEffect(() => {
    if (tab !== 'chat') return;
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chatMessages.length, tab, community.id]);

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    try {
      await postMessage.mutateAsync({ communityId: community.id, body });
      setDraft('');
      setEmojiOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send that message');
    }
  };

  const addEmoji = (emoji: string) => {
    setDraft((prev) => `${prev}${emoji}`);
    inputRef.current?.focus();
  };

  const join = () => {
    toggleJoin.mutate(
      { communityId: community.id, isJoined: !!community.is_joined },
      {
        onSuccess: () => {
          if (community.is_joined) setScreen('channel');
        },
        onError: () =>
          showToast(community.is_joined ? 'Could not leave the group. Try again.' : 'Could not join this group.'),
      }
    );
  };

  const onPickMedia = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      showToast('Choose a photo or a video');
      return;
    }
    setPostFile(file);
  };

  const submitPost = async () => {
    const text = postText.trim();
    if (posting || (!text && !postFile)) return;
    if (!me) return;
    setPosting(true);
    setUploadPct(postFile ? 0 : null);
    try {
      let mediaUrl: string | null = null;
      let mediaType: 'image' | 'video' | null = null;
      if (postFile) {
        mediaType = postFile.type.startsWith('video/') ? 'video' : 'image';
        mediaUrl = await uploadPostMedia(postFile, me.id, (pct) => setUploadPct(pct));
      }
      await createPost.mutateAsync({
        communityId: community.id,
        body: text,
        mediaUrl,
        mediaType,
      });
      setPostText('');
      setPostFile(null);
      setTab('posts');
      feedRef.current?.scrollTo({ top: 0 });
      showToast('Posted to the community');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not publish that post');
    } finally {
      setPosting(false);
      setUploadPct(null);
    }
  };

  const onDeletePost = (postId: string) => {
    deletePost.mutate(
      { communityId: community.id, postId },
      {
        onSuccess: () => showToast('Deleted'),
        onError: () => showToast('Could not delete that. Try again.'),
      }
    );
  };

  const openChannel = (nextTab: ChannelTab) => {
    setTab(nextTab);
    setScreen('channel');
  };

  const copyInvite = async () => {
    const ok = await copyCommunityInviteLink(community.id);
    if (ok) showToast('Invite link copied');
    else {
      try {
        await navigator.clipboard.writeText(communityInviteLink(community.id));
        showToast('Invite link copied');
      } catch {
        showToast('Could not copy the invite link');
      }
    }
  };

  const renderPost = (p: CommunityPostWithAuthor) => {
    const username = p.author?.username || '';
    const name = p.author?.display_name || username || 'Member';
    const isAdminAuthor = adminIds.has(p.author_id);
    const canDelete = isAdmin || p.author_id === me?.id;
    const liked = !!p.is_liked_by_user;
    const likeCount = p.like_count || 0;
    return (
      <article key={p.id} data-community-post-id={p.id} className={`border-b pb-3 ${hairline}`}>
        {/* Post header: author avatar, @username + Admin badge, time, delete */}
        <div className="flex items-center gap-2.5 px-3 pb-2 pt-3">
          <Avatar src={p.author?.avatar_url || null} alt={username || name} size="md" />
          <div className="min-w-0 flex-1">
            <p className={`flex items-center gap-1.5 truncate text-[13.5px] font-semibold leading-tight ${ink}`}>
              <span className="truncate">{username || name}</span>
              {isAdminAuthor && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#0095F6]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#0095F6]">
                  <ShieldCheck className="h-3 w-3" /> Admin
                </span>
              )}
            </p>
            <p className={`mt-0.5 text-[11px] leading-tight ${soft}`}>{timeAgo(p.created_at)}</p>
          </div>
          {canDelete && (
            <button
              type="button"
              onClick={() => onDeletePost(p.id)}
              aria-label={`Delete post by ${username || name}`}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${isDarkMode ? 'text-white/60 hover:bg-white/10' : 'text-gray-500 hover:bg-gray-100'}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Edge-to-edge media like an Instagram feed post */}
        {p.media_url && p.media_type === 'video' && (
          <video
            src={p.media_url}
            controls
            playsInline
            preload="metadata"
            className="max-h-[520px] w-full bg-black object-contain"
          />
        )}
        {p.media_url && p.media_type !== 'video' && (
          <img
            src={p.media_url}
            alt={p.body ? p.body.slice(0, 80) : 'Community post'}
            loading="lazy"
            className="max-h-[560px] w-full bg-black object-contain"
          />
        )}

        {p.body && (
          <p className={`px-3 pt-2.5 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed ${ink}`}>
            <span className={`mr-1.5 font-semibold ${ink}`}>{username || name}</span>
            {p.body}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 px-3 pt-2">
          <button
            type="button"
            aria-label={liked ? 'Unlike community post' : 'Like community post'}
            aria-pressed={liked}
            onClick={() =>
              togglePostLike.mutate({ communityId: community.id, postId: p.id, isLiked: liked })
            }
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-semibold transition-all active:scale-95 ${
              liked
                ? 'border-[#FF3040]/40 bg-[#FF3040]/10 text-[#FF3040]'
                : isDarkMode
                  ? 'border-white/10 bg-white/[0.04] text-[#B9B9B9] hover:bg-white/10'
                  : 'border-black/10 bg-gray-50 text-gray-600 hover:bg-gray-100'
            }`}
          >
            <Heart className={`h-[16px] w-[16px] ${liked ? 'fill-[#FF3040] text-[#FF3040]' : ''}`} />
            {likeCount > 0 ? `${likeCount} ${likeCount === 1 ? 'reaction' : 'reactions'}` : 'React'}
          </button>
          <span className={`text-[11px] ${soft}`}>
            Sent to {community.member_count} {community.member_count === 1 ? 'member' : 'members'}
          </span>
        </div>
      </article>
    );
  };

  // Date separators + posts, newest first (Instagram channel rhythm).
  const renderedFeed = (() => {
    const nodes: React.ReactNode[] = [];
    let lastLabel = '';
    feedPosts.forEach((p) => {
      const label = feedDateLabel(p.created_at);
      if (label && label !== lastLabel) {
        nodes.push(
          <p
            key={`sep-${p.id}`}
            className={`px-3 pb-0.5 pt-4 text-center text-[11px] font-semibold uppercase tracking-wide ${soft}`}
          >
            {label}
          </p>
        );
        lastLabel = label;
      }
      nodes.push(renderPost(p));
    });
    return nodes;
  })();

  return createPortal(
    <>
      <div className="fixed inset-0 z-[75] flex items-end justify-center bg-black/70 md:items-center md:p-6">
        <div
          className={`relative flex h-[100dvh] w-full max-w-[560px] flex-col overflow-hidden md:h-[min(92dvh,880px)] md:rounded-3xl ${panel}`}
        >
          {/* Instagram-style header: back arrow, channel avatar, name + @handle · members, bell, info */}
          <div className={`flex shrink-0 items-center gap-1 border-b px-2 py-2 ${hairline}`}>
            {screen === 'channel' ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close community"
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${ink} ${isDarkMode ? 'hover:bg-white/10' : 'hover:bg-gray-100'}`}
              >
                <ArrowLeft className="h-[22px] w-[22px]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setScreen('channel')}
                aria-label="Back"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${ink}`}
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setScreen('info')}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1 py-0.5 text-left"
              aria-label="Open community info"
            >
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ${
                  isDarkMode ? 'bg-white/10 ring-white/15' : 'bg-gray-100 ring-black/10'
                }`}
              >
                {community.cover_url ? (
                  <img src={community.cover_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="text-[13px] font-bold text-[#0095F6]">{initial}</span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[15px] font-bold leading-tight ${ink}`}>{community.name}</span>
                <span className={`block truncate text-[11.5px] leading-tight ${soft}`}>
                  @{handle} · {community.member_count} {community.member_count === 1 ? 'member' : 'members'}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={toggleMuted}
              aria-label={muted ? 'Unmute community' : 'Mute community'}
              aria-pressed={muted}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${ink} ${isDarkMode ? 'hover:bg-white/10' : 'hover:bg-gray-100'}`}
            >
              {muted ? <BellOff className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => setScreen('info')}
              aria-label="Community info"
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${ink} ${isDarkMode ? 'hover:bg-white/10' : 'hover:bg-gray-100'}`}
            >
              <Info className="h-5 w-5" />
            </button>
          </div>

          {/* Screen: channel (Posts / Chat) */}
          {screen === 'channel' && !canPost && (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <span
                className={`flex h-24 w-24 items-center justify-center overflow-hidden rounded-full ${
                  isDarkMode ? 'bg-white/10' : 'bg-gray-100'
                }`}
              >
                {community.cover_url ? (
                  <img src={community.cover_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="text-2xl font-bold text-[#0095F6]">{initial}</span>
                )}
              </span>
              <p className={`mt-2 text-lg font-bold ${ink}`}>{community.name}</p>
              <p className={`text-sm ${soft}`}>
                @{handle} · {community.member_count} {community.member_count === 1 ? 'member' : 'members'}
              </p>
              {community.description && (
                <p className={`mt-1 max-w-[380px] text-[13px] leading-relaxed ${ink}`}>{community.description}</p>
              )}
              <button
                type="button"
                onClick={join}
                disabled={toggleJoin.isPending}
                className="mt-4 rounded-xl bg-[#0095F6] px-8 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#0084DA] disabled:opacity-50"
              >
                Join group
              </button>
              <p className={`mt-1 max-w-[320px] text-xs leading-relaxed ${soft}`}>
                Join this group to see posts, post photos and videos, and chat with members.
              </p>
            </div>
          )}

          {screen === 'channel' && canPost && (
            <>
              <div className={`grid shrink-0 grid-cols-2 border-b ${hairline}`} role="tablist" aria-label="Community sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'posts'}
                  onClick={() => setTab('posts')}
                  className={`flex items-center justify-center gap-2 py-2.5 text-[12.5px] font-bold transition-colors ${
                    tab === 'posts' ? `${ink} border-b-2 border-[#0095F6]` : soft
                  }`}
                >
                  <LayoutGrid className="h-4 w-4" /> Posts
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'chat'}
                  onClick={() => setTab('chat')}
                  className={`flex items-center justify-center gap-2 py-2.5 text-[12.5px] font-bold transition-colors ${
                    tab === 'chat' ? `${ink} border-b-2 border-[#0095F6]` : soft
                  }`}
                >
                  <MessageCircle className="h-4 w-4" /> Chat
                </button>
              </div>

              {tab === 'posts' && (
                <>
                  <div ref={feedRef} className="flex-1 overflow-y-auto overscroll-contain">
                    {isLoading ? (
                      <div className="flex justify-center py-10">
                        <Spinner size={22} className={ink} label="Loading community posts" />
                      </div>
                    ) : feedPosts.length === 0 ? (
                      <div className={`flex flex-col items-center gap-1.5 px-6 py-12 text-center ${soft}`}>
                        <LayoutGrid className="h-8 w-8 opacity-60" />
                        <p className={`text-sm font-semibold ${ink}`}>No posts yet</p>
                        <p className="max-w-[280px] text-xs leading-relaxed">
                          Share a photo, video or update with the group.
                        </p>
                      </div>
                    ) : (
                      renderedFeed
                    )}
                  </div>

                  {/* Composer for feed posts: photo/video + caption */}
                  <div className={`shrink-0 border-t px-3 py-2.5 ${hairline}`}>
                    {postFile && (
                      <div className={`mb-2 flex items-center gap-2.5 rounded-xl p-2 ${isDarkMode ? 'bg-white/5' : 'bg-[#F5F5F5]'}`}>
                        {postFile.type.startsWith('video/') ? (
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-black text-white">
                            <Film className="h-5 w-5" />
                          </span>
                        ) : (
                          <img src={postPreview || undefined} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-xs font-semibold ${ink}`}>{postFile.name}</p>
                          <p className={`text-[11px] ${soft}`}>
                            {posting && uploadPct !== null ? `Uploading… ${uploadPct}%` : 'Ready to post'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPostFile(null)}
                          disabled={posting}
                          aria-label="Remove attachment"
                          className={`flex h-8 w-8 items-center justify-center rounded-full ${soft} disabled:opacity-40`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/*,video/*"
                        onChange={onPickMedia}
                        className="hidden"
                        aria-label="Community post media"
                      />
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        disabled={posting}
                        aria-label="Add photo or video"
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
                          isDarkMode ? 'text-[#4DAFFF] hover:bg-white/10' : 'text-[#0095F6] hover:bg-gray-100'
                        }`}
                      >
                        <ImagePlus className="h-5 w-5" />
                      </button>
                      <input
                        value={postText}
                        onChange={(e) => setPostText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void submitPost();
                          }
                        }}
                        placeholder="Write a caption…"
                        maxLength={2000}
                        disabled={posting}
                        aria-label="Post caption"
                        className={`min-w-0 flex-1 rounded-full border-none px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#0095F6] ${field}`}
                      />
                      <button
                        type="button"
                        onClick={() => void submitPost()}
                        disabled={posting || (!postText.trim() && !postFile)}
                        aria-label="Create community post"
                        className="shrink-0 rounded-full bg-[#0095F6] px-4 py-2 text-[12.5px] font-bold text-white transition-colors hover:bg-[#0084DA] disabled:opacity-40"
                      >
                        {posting ? 'Posting…' : 'Post'}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'chat' && (
                <>
                  <div ref={listRef} className="flex flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-3 py-3">
                    {isLoading ? (
                      <div className="flex justify-center py-8">
                        <Spinner size={22} className={ink} label="Loading group chat" />
                      </div>
                    ) : chatMessages.length === 0 ? (
                      <p className={`py-8 text-center text-xs ${soft}`}>No messages yet. Say hello to the group.</p>
                    ) : (
                      chatMessages.map((p) => {
                        const mine = !!me && p.author_id === me.id;
                        const name = p.author?.display_name || p.author?.username || 'Member';
                        const canDelete = isAdmin || mine;
                        return (
                          <div key={p.id} className={`flex items-end gap-1.5 ${mine ? 'justify-end' : 'justify-start'}`}>
                            {!mine && <Avatar src={p.author?.avatar_url || null} alt={p.author?.username || 'Member'} size="sm" />}
                            <div className={`flex max-w-[78%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                              {!mine && (
                                <span className="mb-0.5 pl-1 text-[10.5px] font-semibold text-[#4DAFFF]">
                                  {name}
                                </span>
                              )}
                              <div
                                className={`whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[13.5px] leading-relaxed ${
                                  mine
                                    ? 'rounded-br-md bg-[#0095F6] text-white'
                                    : isDarkMode
                                      ? 'rounded-bl-md bg-white/10 text-[#F5F5F5]'
                                      : 'rounded-bl-md bg-[#F0F0F0] text-black'
                                }`}
                              >
                                {p.body}
                              </div>
                              <span className={`mt-0.5 flex items-center gap-1.5 px-1 text-[10px] ${soft}`}>
                                {timeAgo(p.created_at)}
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => onDeletePost(p.id)}
                                    aria-label="Delete message"
                                    className={`opacity-70 transition-opacity hover:opacity-100`}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className={`relative shrink-0 border-t px-3 py-3 ${hairline}`}>
                    {emojiOpen && (
                      <div className={`absolute bottom-full left-3 right-3 z-10 mb-2 grid grid-cols-8 gap-1 rounded-2xl border p-2 shadow-xl ${hairline} ${panel}`}>
                        {EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => addEmoji(emoji)}
                            aria-label={`Add ${emoji}`}
                            className={`flex h-9 w-9 items-center justify-center rounded-lg text-xl transition-colors active:scale-90 ${isDarkMode ? 'hover:bg-white/10' : 'hover:bg-black/10'}`}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEmojiOpen((v) => !v)}
                        aria-label={emojiOpen ? 'Close emojis' : 'Add emoji'}
                        aria-expanded={emojiOpen}
                        className={`shrink-0 rounded-full p-2.5 transition-colors ${isDarkMode ? 'text-[#B0B0B0] hover:bg-white/10' : 'text-gray-500 hover:bg-gray-100'}`}
                      >
                        <Smile className="h-5 w-5" />
                      </button>
                      <input
                        ref={inputRef}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void send();
                        }}
                        placeholder="Message this group…"
                        maxLength={2000}
                        aria-label="Group chat message"
                        className={`min-w-0 flex-1 rounded-full border-none px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#0095F6] ${field}`}
                      />
                      <button
                        type="button"
                        onClick={() => void send()}
                        disabled={!draft.trim() || postMessage.isPending}
                        aria-label="Send message to group"
                        className="shrink-0 rounded-full bg-[#0095F6] p-2.5 text-white disabled:opacity-40"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {/* Screen: community info (like the channel profile) */}
          {screen === 'info' && (
            <div className="flex-1 overflow-y-auto overscroll-contain">
              <div className="flex flex-col items-center px-4 pb-5 pt-6 text-center">
                <span
                  className={`flex h-24 w-24 items-center justify-center overflow-hidden rounded-full ${
                    isDarkMode ? 'bg-white/10' : 'bg-gray-100'
                  }`}
                >
                  {community.cover_url ? (
                    <img src={community.cover_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-3xl font-bold text-[#0095F6]">{initial}</span>
                  )}
                </span>
                <h2 className={`mt-3 text-xl font-bold leading-tight ${ink}`}>{community.name}</h2>
                <p className={`text-sm ${soft}`}>@{handle}</p>
                <p className={`mt-0.5 text-[12px] ${soft}`}>
                  {community.member_count} {community.member_count === 1 ? 'member' : 'members'}
                  {community.category ? ` · ${community.category}` : ''}
                </p>
                {community.description && (
                  <p className={`mt-3 max-w-[420px] text-[13px] leading-relaxed ${ink}`}>{community.description}</p>
                )}

                <div className="mt-5 flex items-center justify-center gap-10">
                  <button type="button" onClick={() => openChannel('posts')} className="flex flex-col items-center gap-1">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-full ${isDarkMode ? 'bg-white/5' : 'bg-gray-100'} ${ink}`}>
                      <LayoutGrid className="h-5 w-5" />
                    </span>
                    <span className={`text-[11.5px] font-medium ${ink}`}>Posts</span>
                  </button>
                  <button type="button" onClick={() => openChannel('chat')} className="flex flex-col items-center gap-1">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-full ${isDarkMode ? 'bg-white/5' : 'bg-gray-100'} ${ink}`}>
                      <MessageCircle className="h-5 w-5" />
                    </span>
                    <span className={`text-[11.5px] font-medium ${ink}`}>Chat</span>
                  </button>
                  <button type="button" onClick={() => setScreen('members')} className="flex flex-col items-center gap-1" aria-label="View group members">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-full ${isDarkMode ? 'bg-white/5' : 'bg-gray-100'} ${ink}`}>
                      <Users className="h-5 w-5" />
                    </span>
                    <span className={`text-[11.5px] font-medium ${ink}`}>People</span>
                  </button>
                </div>
              </div>

              <div className={`mx-4 mb-4 overflow-hidden rounded-2xl border ${hairline}`}>
                <button
                  type="button"
                  onClick={() => void copyInvite()}
                  aria-label="Copy invite link"
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${isDarkMode ? 'hover:bg-white/5' : 'hover:bg-gray-50'} border-b ${hairline}`}
                >
                  <Link2 className={`h-5 w-5 shrink-0 ${ink}`} />
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[13.5px] font-semibold ${ink}`}>Invite link</span>
                    <span className={`block truncate text-[11.5px] ${soft}`}>{communityInviteLink(community.id)}</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={toggleMuted}
                  aria-label={muted ? 'Unmute notifications' : 'Mute notifications'}
                  aria-pressed={muted}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${isDarkMode ? 'hover:bg-white/5' : 'hover:bg-gray-50'} border-b ${hairline}`}
                >
                  {muted ? <BellOff className={`h-5 w-5 shrink-0 ${ink}`} /> : <Bell className={`h-5 w-5 shrink-0 ${ink}`} />}
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[13.5px] font-semibold ${ink}`}>
                      {muted ? 'Unmute notifications' : 'Mute notifications'}
                    </span>
                    <span className={`block truncate text-[11.5px] ${soft}`}>
                      {muted ? 'You will not get alerts from this community' : 'Turn off alerts from this community'}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setScreen('members')}
                  aria-label="People in this community"
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${isDarkMode ? 'hover:bg-white/5' : 'hover:bg-gray-50'} border-b ${hairline}`}
                >
                  <Users className={`h-5 w-5 shrink-0 ${ink}`} />
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[13.5px] font-semibold ${ink}`}>People</span>
                    <span className={`block truncate text-[11.5px] ${soft}`}>
                      {members.length > 0
                        ? members.slice(0, 3).map((m) => `@${m.profile?.username || 'member'}`).join(', ') +
                          (members.length > 3 ? ` +${members.length - 3} more` : '')
                        : 'No members yet'}
                    </span>
                  </span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setScreen('members')}
                    aria-label="Open admin controls"
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${isDarkMode ? 'hover:bg-white/5' : 'hover:bg-gray-50'} border-b ${hairline}`}
                  >
                    <ShieldCheck className={`h-5 w-5 shrink-0 ${ink}`} />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[13.5px] font-semibold ${ink}`}>Admin controls</span>
                      <span className={`block text-[11.5px] ${soft}`}>
                        {isOwner ? 'Remove, block or make members admins' : 'Remove or block members'}
                      </span>
                    </span>
                  </button>
                )}
              </div>

              <div className="px-4 pb-5">
                <button
                  type="button"
                  onClick={join}
                  disabled={toggleJoin.isPending}
                  className={`w-full rounded-xl py-3 text-sm font-bold transition-colors disabled:opacity-50 ${
                    community.is_joined
                      ? isDarkMode
                        ? 'border border-white/20 text-[#F5F5F5] hover:bg-white/5'
                        : 'border border-black/15 text-black hover:bg-gray-50'
                      : 'bg-[#0095F6] text-white hover:bg-[#0084DA]'
                  }`}
                >
                  {community.is_joined ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Check className="h-4 w-4" /> Joined{isOwner ? ' · You are the admin' : ''}
                    </span>
                  ) : (
                    'Join group'
                  )}
                </button>
                <p className={`mt-2 text-center text-[11px] leading-relaxed ${soft}`}>
                  {isOwner
                    ? 'You are the admin. Tap Joined to leave this group.'
                    : community.is_joined
                      ? 'Tap Joined to leave this group.'
                      : 'Join this group to post, chat and see members.'}
                </p>
              </div>
            </div>
          )}

          {/* Screen: members (+ admin controls) */}
          {screen === 'members' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className={`flex shrink-0 items-center gap-2 px-4 pb-2 pt-3 ${hairline}`}>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-bold ${ink}`}>Members</p>
                  <p className={`text-[11px] ${soft}`}>{members.length} in this group</p>
                </div>
              </div>
              {isAdmin && (
                <p className={`shrink-0 px-4 pb-2 text-[11px] leading-relaxed ${soft}`}>
                  {isOwner
                    ? 'You are the admin. Make someone an admin to help moderate. Remove takes them out of the group; Block also stops them from joining again.'
                    : 'You are an admin. You can remove or block members who are not admins.'}
                </p>
              )}
              <div className="flex-1 overflow-y-auto px-4 py-2">
                {members.length > 0 && (
                  <div className={`mb-2 flex items-center gap-2 rounded-full px-3 py-2 ${field}`}>
                    <Search className="h-4 w-4 shrink-0 opacity-60" />
                    <input
                      value={memberQuery}
                      onChange={(e) => setMemberQuery(e.target.value)}
                      placeholder="Search members"
                      aria-label="Search members"
                      className="min-w-0 flex-1 border-none bg-transparent text-[13px] outline-none"
                    />
                  </div>
                )}
                {(() => {
                  const q = memberQuery.trim().toLowerCase();
                  const visible = q
                    ? members.filter((m) =>
                        `${m.profile?.display_name || ''} ${m.profile?.username || ''}`
                          .toLowerCase()
                          .includes(q)
                      )
                    : members;
                  if (members.length === 0) {
                    return <p className={`py-8 text-center text-xs ${soft}`}>No members yet.</p>;
                  }
                  if (visible.length === 0) {
                    return <p className={`py-8 text-center text-xs ${soft}`}>No members match “{memberQuery.trim()}”.</p>;
                  }
                  return (
                  <ul className="flex flex-col gap-1">
                    {visible.map((m) => {
                      const name = m.profile?.display_name || m.profile?.username || 'Member';
                      const username = m.profile?.username || '';
                      const isGroupOwner = m.role === 'owner' || m.user_id === community.created_by;
                      const isModerator = m.role === 'moderator';
                      const isSelf = m.user_id === me?.id;
                      const canPromote = isOwner && !isSelf && !isGroupOwner;
                      const canModerate =
                        (isOwner || isModerator) && !isSelf && !isGroupOwner && (isOwner || !isModerator);
                      return (
                        <li key={m.user_id} className="flex items-center gap-3 py-2">
                          <Avatar src={m.profile?.avatar_url || null} alt={username || name} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className={`truncate text-[13px] font-semibold ${ink}`}>
                              {name}
                              {(isGroupOwner || isModerator) && (
                                <span className="ml-1.5 rounded-full bg-[#0095F6]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#0095F6]">
                                  Admin
                                </span>
                              )}
                            </p>
                            {username && <p className={`truncate text-[11.5px] ${soft}`}>@{username}</p>}
                          </div>
                          {(canPromote || canModerate) && (
                            <div className="flex shrink-0 items-center gap-1">
                              {canPromote && (
                                <button
                                  type="button"
                                  disabled={updateRole.isPending}
                                  onClick={() => {
                                    const nextRole = isModerator ? 'member' : 'moderator';
                                    updateRole.mutate(
                                      { communityId: community.id, userId: m.user_id, role: nextRole },
                                      {
                                        onSuccess: () =>
                                          showToast(
                                            nextRole === 'moderator'
                                              ? `@${username || name} is now an admin`
                                              : `@${username || name} is no longer an admin`
                                          ),
                                        onError: () => showToast('Could not change admin role. Try again.'),
                                      }
                                    );
                                  }}
                                  aria-label={isModerator ? `Dismiss ${name} as admin` : `Make ${name} an admin`}
                                  title={isModerator ? 'Remove admin' : 'Make admin'}
                                  className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
                                    isDarkMode
                                      ? 'border-white/20 text-[#F5F5F5] hover:bg-white/5'
                                      : 'border-black/15 text-black hover:bg-gray-50'
                                  }`}
                                >
                                  {isModerator ? <ShieldMinus className="h-4 w-4" /> : <ShieldPlus className="h-4 w-4" />}
                                </button>
                              )}
                              {canModerate && (
                                <>
                                  <button
                                    type="button"
                                    disabled={removeMember.isPending}
                                    onClick={() => {
                                      removeMember.mutate(
                                        { communityId: community.id, userId: m.user_id },
                                        {
                                          onSuccess: () => showToast(`Removed @${username || name} from the group`),
                                          onError: () => showToast('Could not remove this member. Try again.'),
                                        }
                                      );
                                    }}
                                    aria-label={`Remove ${name} from group`}
                                    title="Remove from group"
                                    className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
                                      isDarkMode
                                        ? 'border-white/20 text-[#F5F5F5] hover:bg-white/5'
                                        : 'border-black/15 text-black hover:bg-gray-50'
                                    }`}
                                  >
                                    <UserMinus className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={blockMember.isPending}
                                    onClick={() => {
                                      blockMember.mutate(
                                        { communityId: community.id, userId: m.user_id },
                                        {
                                          onSuccess: () => showToast(`Blocked @${username || name} from the group`),
                                          onError: () => showToast('Could not block this member. Try again.'),
                                        }
                                      );
                                    }}
                                    aria-label={`Block ${name} from group`}
                                    title="Block from group"
                                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF3040] text-white transition-colors hover:bg-[#E02636] disabled:opacity-50"
                                  >
                                    <Ban className="h-4 w-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </div>
    </>,
    document.body
  );
};
