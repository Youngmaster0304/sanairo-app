import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Users, Send, CalendarPlus, Check, Smile, UserMinus, Ban, ChevronRight, ArrowLeft } from 'lucide-react';
import { CommunityWithMemberCount, EventWithRSVP } from '../../types';
import { useUIStore } from '../../stores/useUIStore';
import { useAuthStore } from '../../stores/useAuthStore';
import {
  useCommunityPosts,
  useCommunityMembers,
  useBlockCommunityMember,
  useRemoveCommunityMember,
  useEvents,
  usePostCommunityMessage,
  useToggleJoinCommunity,
} from '../../hooks/useSupabase';
import { CreateEventModal } from '../events/CreateEventModal';
import { EventCard } from '../events/EventCard';
import { Avatar } from '../ui/Avatar';
import { Spinner } from '../ui/Spinner';
import { timeAgo } from '../../lib/time';

interface Props {
  community: CommunityWithMemberCount;
  onClose: () => void;
  onOpenEvent?: (event: EventWithRSVP) => void;
}

const EMOJIS = [
  '😀', '😂', '🥰', '😎', '🤔', '😮', '😅', '😭',
  '👍', '👏', '🙏', '🤝', '❤️', '🔥', '💯', '🎉',
  '✅', '✨', '💪', '📚', '🎯', '🚀', '☕', '🌙',
];

export const CommunityDetailModal: React.FC<Props> = ({ community, onClose, onOpenEvent }) => {
  const { isDarkMode, showToast } = useUIStore();
  const me = useAuthStore((s) => s.user);
  const toggleJoin = useToggleJoinCommunity();
  const postMessage = usePostCommunityMessage();
  const removeMember = useRemoveCommunityMember();
  const blockMember = useBlockCommunityMember();
  const isOwner = !!me && community.created_by === me.id;
  const canPost = !!community.is_joined || isOwner;
  // Group chat is private: only members/owner read messages (RLS in 017).
  const { data: posts = [], isLoading } = useCommunityPosts(canPost ? community.id : null);
  const { data: members = [] } = useCommunityMembers(community.id);
  const { data: allEvents = [] } = useEvents();
  const [draft, setDraft] = useState('');
  const [createEventOpen, setCreateEventOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const ink = isDarkMode ? 'text-[#F5F5F5]' : 'text-black';
  const soft = isDarkMode ? 'text-[#9A9A9A]' : 'text-gray-500';
  const hairline = isDarkMode ? 'border-white/10' : 'border-gray-200';
  const panel = isDarkMode ? 'bg-[#0D0D0D]' : 'bg-white';
  const field = isDarkMode ? 'bg-white/5 text-[#F5F5F5] placeholder-[#6E6E6E]' : 'bg-[#F5F5F5] text-black placeholder-[#999999]';
  const groupEvents = allEvents.filter((e) => e.community_id === community.id);

  // Keep the newest group message in view, like a chat app.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [posts.length, community.id]);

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
        onError: () =>
          showToast(community.is_joined ? 'Could not leave the group. Try again.' : 'Could not join this group.'),
      }
    );
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[75] flex items-end justify-center bg-black/70 md:items-center md:p-6">
        <div className={`relative flex max-h-[92dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-t-3xl md:rounded-3xl ${panel}`}>
          <div className="relative shrink-0">
            {community.cover_url ? <img src={community.cover_url} alt="" className="h-36 w-full object-cover" /> : <div className="h-24 w-full bg-[#262626]" />}
            <button type="button" onClick={onClose} aria-label="Close community" className="absolute right-3 top-3 rounded-full bg-black/60 p-2 text-white"><X className="h-4 w-4" /></button>
            {community.category && <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0095F6]">{community.category}</span>}
          </div>

          <div className="flex-1 overflow-y-auto px-4 pb-4">
            <div className="mt-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className={`text-lg font-bold leading-snug ${ink}`}>{community.name}</h2>
                <button
                  type="button"
                  onClick={() => setMembersOpen(true)}
                  className={`mt-0.5 flex items-center gap-1 text-xs ${soft} hover:underline`}
                  aria-label="View group members"
                >
                  <Users className="h-3.5 w-3.5" />
                  {community.member_count} {community.member_count === 1 ? 'member' : 'members'}
                  {isOwner ? ' · You are the admin' : ''}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <button type="button" disabled={toggleJoin.isPending} onClick={join} className={`flex shrink-0 items-center gap-1 rounded-full px-4 py-2 text-xs font-bold disabled:opacity-50 ${community.is_joined ? isDarkMode ? 'bg-white/10 text-[#F5F5F5]' : 'bg-gray-100 text-black' : 'bg-[#0095F6] text-white'}`}>
                {community.is_joined ? <><Check className="h-3.5 w-3.5" /> Joined</> : 'Join'}
              </button>
            </div>
            {community.description && <p className={`mt-2 text-sm leading-relaxed ${ink}`}>{community.description}</p>}

            <div className="mt-4 flex items-center justify-between">
              <p className={`text-sm font-bold ${ink}`}>Group events</p>
              {canPost && (
                <button type="button" onClick={() => setCreateEventOpen(true)} className="flex items-center gap-1.5 rounded-full bg-[#0095F6] px-3 py-1.5 text-xs font-bold text-white">
                  <CalendarPlus className="h-3.5 w-3.5" /> Host event
                </button>
              )}
            </div>
            {groupEvents.length === 0 ? (
              <p className={`mt-2 text-xs ${soft}`}>No events in this group yet.</p>
            ) : (
              <div className="mt-2 flex flex-col gap-2">
                {groupEvents.map((e) => <EventCard key={e.id} event={e} onOpen={() => onOpenEvent?.(e)} />)}
              </div>
            )}

            <p className={`mt-5 text-sm font-bold ${ink}`}>Group chat</p>
            {!canPost ? (
              <p
                className={`mt-2 rounded-2xl px-4 py-8 text-center text-xs ${soft} ${
                  isDarkMode ? 'bg-white/[0.03]' : 'bg-[#F7F7F8]'
                }`}
              >
                Join this group to read the chat and join the conversation.
              </p>
            ) : (
            <div
              ref={listRef}
              className={`mt-2 flex max-h-[42dvh] min-h-[120px] flex-col gap-2 overflow-y-auto rounded-2xl px-2 py-3 ${
                isDarkMode ? 'bg-white/[0.03]' : 'bg-[#F7F7F8]'
              }`}
            >
              {isLoading ? (
                <div className="flex justify-center py-8"><Spinner size={22} className={ink} label="Loading group chat" /></div>
              ) : posts.length === 0 ? (
                <p className={`py-6 text-center text-xs ${soft}`}>No messages yet. Say hello to the group.</p>
              ) : (
                posts.map((p) => {
                  const mine = !!me && p.author_id === me.id;
                  const name = p.author?.display_name || p.author?.username || 'Member';
                  return (
                    <div key={p.id} className={`flex items-end gap-1.5 ${mine ? 'justify-end' : 'justify-start'}`}>
                      {!mine && (
                        <Avatar src={p.author?.avatar_url || null} alt={p.author?.username || 'Member'} size="sm" />
                      )}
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
                                : 'rounded-bl-md bg-white text-black'
                          }`}
                        >
                          {p.body}
                        </div>
                        <span className={`mt-0.5 px-1 text-[10px] ${soft}`}>{timeAgo(p.created_at)}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            )}
          </div>

          <div className={`relative shrink-0 border-t px-3 py-3 ${hairline}`}>
            {canPost ? (
              <>
                {emojiOpen && (
                  <div className={`absolute bottom-full left-3 right-3 z-10 mb-2 grid grid-cols-8 gap-1 rounded-2xl border p-2 shadow-xl ${hairline} ${panel}`}>
                    {EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => addEmoji(emoji)}
                        aria-label={`Add ${emoji}`}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-xl transition-colors hover:bg-black/10 active:scale-90 dark:hover:bg-white/10"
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
                    onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
                    placeholder="Message this group…"
                    maxLength={2000}
                    className={`min-w-0 flex-1 rounded-full border-none px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#0095F6] ${field}`}
                  />
                  <button type="button" onClick={() => void send()} disabled={!draft.trim() || postMessage.isPending} aria-label="Send message to group" className="shrink-0 rounded-full bg-[#0095F6] p-2.5 text-white disabled:opacity-40"><Send className="h-4 w-4" /></button>
                </div>
              </>
            ) : (
              <p className={`text-center text-xs ${soft}`}>Join this group to chat with members and host events.</p>
            )}
          </div>

          {membersOpen && (
            <div className={`absolute inset-0 z-20 flex flex-col ${panel}`}>
              <div className={`flex shrink-0 items-center gap-2 border-b px-4 py-3 ${hairline}`}>
                <button type="button" onClick={() => setMembersOpen(false)} aria-label="Back" className={`rounded-full p-1 ${soft}`}>
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-bold ${ink}`}>Members</p>
                  <p className={`text-[11px] ${soft}`}>{members.length} in this group</p>
                </div>
                <button type="button" onClick={() => setMembersOpen(false)} aria-label="Close members" className={`rounded-full p-1 ${soft}`}>
                  <X className="h-5 w-5" />
                </button>
              </div>
              {isOwner && (
                <p className={`px-4 pt-3 text-[11px] leading-relaxed ${soft}`}>
                  You are the admin. Remove someone to take them out of the group. Block also stops them from joining again.
                </p>
              )}
              <div className="flex-1 overflow-y-auto px-4 py-3">
                {members.length === 0 ? (
                  <p className={`py-8 text-center text-xs ${soft}`}>No members yet.</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {members.map((m) => {
                      const name = m.profile?.display_name || m.profile?.username || 'Member';
                      const username = m.profile?.username || '';
                      const canManage = isOwner && m.user_id !== me?.id;
                      return (
                        <li key={m.user_id} className="flex items-center gap-3 py-2">
                          <Avatar src={m.profile?.avatar_url || null} alt={username || name} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className={`truncate text-[13px] font-semibold ${ink}`}>
                              {name}
                              {(m.role === 'owner' || m.user_id === community.created_by) && (
                                <span className="ml-1.5 rounded-full bg-[#0095F6]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#0095F6]">Admin</span>
                              )}
                            </p>
                            {username && <p className={`truncate text-[11.5px] ${soft}`}>@{username}</p>}
                          </div>
                          {canManage && (
                            <div className="flex shrink-0 items-center gap-1.5">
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
                                className={`rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors disabled:opacity-50 ${
                                  isDarkMode ? 'border-white/20 text-[#F5F5F5] hover:bg-white/5' : 'border-black/15 text-black hover:bg-gray-50'
                                }`}
                              >
                                <span className="inline-flex items-center gap-1"><UserMinus className="h-3.5 w-3.5" /> Remove</span>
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
                                className="rounded-lg bg-[#FF3040] px-2.5 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-[#E02636] disabled:opacity-50"
                              >
                                <span className="inline-flex items-center gap-1"><Ban className="h-3.5 w-3.5" /> Block</span>
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {createEventOpen && <CreateEventModal onClose={() => setCreateEventOpen(false)} defaultCommunityId={community.id} lockCommunity />}
    </>,
    document.body
  );
};
