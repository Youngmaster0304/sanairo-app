import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Plus, Search, Send, Smile, X } from 'lucide-react';
import { useUIStore } from '../../stores/useUIStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { Avatar } from '../ui/Avatar';
import { EmojiPicker } from '../feed/EmojiPicker';
import { ListSkeleton } from '../ui/Skeletons';
import { timeAgo } from '../../lib/time';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { Profile } from '../../../lib/types';
import {
  useConversations,
  useMarkConversationRead,
  usePeopleDirectory,
  useSendMessage,
  useStartConversation,
  useThreadMessages,
} from '../../hooks/useMessages';

/** Full-screen direct-message surface: thread list, people picker, chat. */
export const MessagesModal: React.FC = () => {
  const { isMessagesOpen, setMessagesOpen, showToast, isDarkMode } = useUIStore();
  const me = useAuthStore((s) => s.user);
  const [activeConversation, setActiveConversation] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState('');
  const startConversation = useStartConversation();

  // Anywhere in the app can ask to message a person (profile Message button):
  // dispatch 'sanairo:open-dm' with { userId }. Notifications dispatch
  // 'sanairo:open-dm-conversation' with { conversationId } to open the exact thread.
  useEffect(() => {
    const openConversation = (conversationId: string) => {
      setMessagesOpen(true);
      setPicking(false);
      setSearch('');
      setActiveConversation(conversationId);
    };

    const onPerson = async (e: Event) => {
      const userId = (e as CustomEvent<{ userId?: string }>).detail?.userId;
      if (!userId) return;
      try {
        const conversationId = await startConversation.mutateAsync(userId);
        openConversation(conversationId);
      } catch {
        showToast('Could not open the conversation');
      }
    };

    const onConversation = (e: Event) => {
      const conversationId = (e as CustomEvent<{ conversationId?: string }>).detail?.conversationId;
      if (conversationId) openConversation(conversationId);
    };

    window.addEventListener('sanairo:open-dm', onPerson);
    window.addEventListener('sanairo:open-dm-conversation', onConversation);
    return () => {
      window.removeEventListener('sanairo:open-dm', onPerson);
      window.removeEventListener('sanairo:open-dm-conversation', onConversation);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!isMessagesOpen) return null;

  const close = () => {
    setMessagesOpen(false);
    setActiveConversation(null);
    setPicking(false);
    setSearch('');
  };

  return (
    <div className={`fixed inset-0 z-[60] flex flex-col animate-fade-in lg:inset-y-6 lg:left-1/2 lg:right-auto lg:w-[720px] lg:-translate-x-1/2 lg:overflow-hidden lg:rounded-2xl lg:border lg:shadow-2xl ${isDarkMode ? 'bg-[#0A0A0B] text-[#F5F5F5] lg:border-white/10' : 'bg-white text-slate-900 lg:border-gray-200'}`}>
      {activeConversation ? (
        <ChatThread
          conversationId={activeConversation}
          onBack={() => setActiveConversation(null)}
          onClose={close}
        />
      ) : (
        <>
          <div className={`flex items-center justify-between border-b px-4 py-3 ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
            <div className="flex items-center gap-3">
              {picking ? (
                <button onClick={() => setPicking(false)} aria-label="Back" className="p-1">
                  <ArrowLeft className={`h-6 w-6 ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`} />
                </button>
              ) : null}
              <h2 className={`text-base font-bold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`}>
                {picking ? 'New message' : 'Messages'}
              </h2>
            </div>
            <div className="flex items-center gap-3">
              {!picking && (
                <button
                  onClick={() => setPicking(true)}
                  aria-label="New message"
                  className="rounded-full bg-[#0095F6] p-1.5 text-white"
                >
                  <Plus className="h-5 w-5" />
                </button>
              )}
              <button onClick={close} aria-label="Close messages" className="p-1">
                <X className={`h-6 w-6 ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`} />
              </button>
            </div>
          </div>

          <div className={`border-b px-4 py-2 ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
            <div className={`flex items-center gap-2 rounded-xl px-3 py-2 ${isDarkMode ? 'bg-white/[0.07]' : 'bg-gray-100'}`}>
              <Search className="h-4 w-4 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={picking ? 'Search people' : 'Search messages'}
                className={`w-full bg-transparent text-sm placeholder-gray-400 focus-visible:ring-2 focus-visible:ring-[#0095F6] ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`}
              />
            </div>
          </div>

          {picking ? (
            <PeoplePicker
              search={search}
              onOpen={(id) => {
                setPicking(false);
                setSearch('');
                setActiveConversation(id);
              }}
            />
          ) : (
            <ConversationList
              search={search}
              onOpen={(id) => setActiveConversation(id)}
              myId={me?.id}
            />
          )}
        </>
      )}
    </div>
  );
};

const ConversationList: React.FC<{ search: string; onOpen: (id: string) => void; myId?: string }> = ({
  search,
  onOpen,
  myId,
}) => {
  const { data = [], isLoading } = useConversations();
  const { isDarkMode, setPublicProfileUsername } = useUIStore();
  const q = search.trim().toLowerCase();
  const visible = q
    ? data.filter((c) => (c.other?.username || '').toLowerCase().includes(q))
    : data;

  if (isLoading) return <div className={`animate-pulse py-10 text-center text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>Loading…</div>;

  if (visible.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
        <p className={`text-sm font-semibold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`}>No messages yet</p>
        <p className={`mt-1 text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
          Tap + to start a private conversation with someone on Sanairo.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      {visible.map((c) => {
        const name = c.other?.username || 'Sanairo member';
        const mine = c.lastMessage?.sender_id === myId;
        return (
          <div
            key={c.id}
            className={`flex w-full items-center gap-3 border-b px-4 py-3 ${isDarkMode ? 'border-white/[0.06] hover:bg-white/[0.04]' : 'border-gray-50 hover:bg-gray-50'}`}
          >
            <button
              type="button"
              aria-label={`View ${name}'s profile`}
              disabled={!c.other?.username}
              onClick={() => c.other?.username && setPublicProfileUsername(c.other.username)}
              className="shrink-0 rounded-full transition-transform active:scale-95 disabled:cursor-default"
            >
              <Avatar src={c.other?.avatar_url} alt={name} size="md" />
            </button>
            <button
              type="button"
              onClick={() => onOpen(c.id)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm font-semibold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`}>{name}</span>
                  <span className="shrink-0 text-[10px] text-gray-400">
                    {c.lastMessage ? timeAgo(c.lastMessage.created_at) : ''}
                  </span>
                </span>
                <span className={`block truncate text-xs ${c.unread > 0 ? `font-semibold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}` : isDarkMode ? 'text-[#9A9A9A]' : 'text-gray-500'}`}>
                  {c.lastMessage ? `${mine ? 'You: ' : ''}${c.lastMessage.body}` : 'Say hello 👋'}
                </span>
              </span>
              {c.unread > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#0095F6] px-1.5 text-[10px] font-bold text-white">
                  {c.unread > 9 ? '9+' : c.unread}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
};

const PeoplePicker: React.FC<{ search: string; onOpen: (conversationId: string) => void }> = ({
  search,
  onOpen,
}) => {
  const { data = [], isLoading } = usePeopleDirectory(search);
  const isDarkMode = useUIStore((s) => s.isDarkMode);
  const start = useStartConversation();
  const [error, setError] = useState<string | null>(null);

  const handlePick = async (userId: string) => {
    setError(null);
    try {
      const conversationId = await start.mutateAsync(userId);
      onOpen(conversationId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the conversation.');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto">
      {error && (
        <div className="mx-4 mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">
          {error}
        </div>
      )}
      {isLoading && <ListSkeleton rows={5} />}
      {!isLoading && data.length === 0 && (
        <div className={`py-10 text-center text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>No people found.</div>
      )}
      {data.map((p) => (
        <button
          key={p.id}
          onClick={() => handlePick(p.id)}
          disabled={start.isPending}
          className={`flex w-full items-center gap-3 border-b px-4 py-3 text-left disabled:opacity-60 ${isDarkMode ? 'border-white/[0.06] hover:bg-white/[0.04]' : 'border-gray-50 hover:bg-gray-50'}`}
        >
          <Avatar src={p.avatar_url} alt={p.username} size="md" />
          <div className="min-w-0">
            <p className={`truncate text-sm font-semibold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`}>{p.username}</p>
            {p.display_name && <p className={`truncate text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>{p.display_name}</p>}
          </div>
        </button>
      ))}
    </div>
  );
};

const ChatThread: React.FC<{
  conversationId: string;
  onBack: () => void;
  onClose: () => void;
}> = ({ conversationId, onBack, onClose }) => {
  const me = useAuthStore((s) => s.user);
  const { isDarkMode, setPublicProfileUsername } = useUIStore();
  const { data: conversations = [] } = useConversations();
  const { data: messages = [], isLoading } = useThreadMessages(conversationId);
  const send = useSendMessage();
  const markRead = useMarkConversationRead();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);

  const thread = conversations.find((c) => c.id === conversationId);

  // The conversation list hides restricted users, so the header falls back to
  // asking the participants table who the other person is.
  const { data: fallbackOther } = useQuery({
    queryKey: ['dm-other', conversationId],
    enabled: !!conversationId && !thread?.other,
    queryFn: async (): Promise<Profile | null> => {
      const { data: parts } = await supabase
        .from('conversation_participants')
        .select('user_id')
        .eq('conversation_id', conversationId);
      const otherId = (parts || []).map((pt) => pt.user_id as string).find((id) => id !== me?.id);
      if (!otherId) return null;
      const { data } = await supabase.from('profiles').select('*').eq('id', otherId).maybeSingle();
      return (data as Profile) || null;
    },
  });

  const otherProfileUsername = thread?.other?.username || fallbackOther?.username || null;
  const otherName = otherProfileUsername || 'Conversation';

  useEffect(() => {
    markRead.mutate(conversationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, messages.length]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  const handleSend = async () => {
    const body = draft.trim();
    if (!body || send.isPending) return;
    setError(null);
    try {
      await send.mutateAsync({ conversationId, body });
      setDraft('');
      markRead.mutate(conversationId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Message could not be sent.');
    }
  };

  /** Insert an emoji (or GIF link) at the caret and keep focus in the box. */
  const insertDraftText = (text: string) => {
    const el = draftRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const next = `${draft.slice(0, start)}${text}${draft.slice(end)}`;
    setDraft(next);
    window.requestAnimationFrame(() => {
      const node = draftRef.current;
      if (!node) return;
      node.focus();
      const caret = start + text.length;
      node.setSelectionRange(caret, caret);
    });
  };

  return (
    <>
      <div className={`flex items-center gap-3 border-b px-4 py-3 ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
        <button onClick={onBack} aria-label="Back" className="p-1">
          <ArrowLeft className={`h-6 w-6 ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`} />
        </button>
        <button
          type="button"
          aria-label={otherProfileUsername ? `View ${otherProfileUsername}'s profile` : 'Profile unavailable'}
          disabled={!otherProfileUsername}
          onClick={() => otherProfileUsername && setPublicProfileUsername(otherProfileUsername)}
          className="shrink-0 rounded-full transition-transform active:scale-95 disabled:cursor-default"
        >
          <Avatar src={thread?.other?.avatar_url || fallbackOther?.avatar_url} alt={otherName} size="sm" />
        </button>
        <button
          type="button"
          disabled={!otherProfileUsername}
          onClick={() => otherProfileUsername && setPublicProfileUsername(otherProfileUsername)}
          className={`flex-1 truncate text-left text-base font-bold disabled:cursor-default ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`}
        >
          {otherName}
        </button>
        <button onClick={onClose} aria-label="Close messages" className="p-1">
          <X className={`h-6 w-6 ${isDarkMode ? 'text-[#F5F5F5]' : 'text-black'}`} />
        </button>
      </div>

      {error && (
        <div className="mx-4 mt-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className={`flex-1 space-y-2 overflow-y-auto px-4 py-4 ${isDarkMode ? 'bg-[#111113]' : 'bg-gray-50'}`}>
        {isLoading && <ListSkeleton rows={5} />}
        {!isLoading && messages.length === 0 && (
          <div className={`py-16 text-center text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
            No messages yet. Say hello to {otherName}.
          </div>
        )}
        {messages.map((m) => {
          const mine = m.sender_id === me?.id;
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                  mine
                    ? 'rounded-br-md bg-[#0095F6] text-white'
                    : isDarkMode
                      ? 'rounded-bl-md bg-[#262629] text-[#F5F5F5] shadow-sm'
                      : 'rounded-bl-md bg-white text-black shadow-sm'
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`mt-1 text-right text-[10px] ${mine ? 'text-black/50' : 'text-gray-400'}`}>
                  {timeAgo(m.created_at)}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {isPickerOpen && (
        <div className={`border-t px-3 pt-1 ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
          <EmojiPicker
            onPickEmoji={(emoji) => insertDraftText(emoji)}
            onPickGif={(url) => {
              setDraft((prev) => (prev.trim() ? `${prev.trim()} ${url}` : url));
              setIsPickerOpen(false);
              draftRef.current?.focus();
            }}
            onClose={() => setIsPickerOpen(false)}
          />
        </div>
      )}

      <div className={`flex items-end gap-2 border-t px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
        <button
          type="button"
          onClick={() => setIsPickerOpen((open) => !open)}
          aria-label="Add emoji or GIF"
          aria-expanded={isPickerOpen}
          className={`shrink-0 rounded-full p-2.5 transition-colors ${
            isPickerOpen
              ? 'text-[#0095F6]'
              : isDarkMode
                ? 'text-[#A8A8A8] hover:bg-white/[0.07] hover:text-white'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Smile className="h-5 w-5" />
        </button>
        <textarea
          ref={draftRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          rows={1}
          placeholder="Message…"
          className={`max-h-28 flex-1 resize-none rounded-2xl px-4 py-2.5 text-sm placeholder-gray-400 focus-visible:ring-2 focus-visible:ring-[#0095F6] ${isDarkMode ? 'bg-white/[0.07] text-[#F5F5F5]' : 'bg-gray-100 text-black'}`}
        />
        <button
          onClick={handleSend}
          disabled={!draft.trim() || send.isPending}
          aria-label="Send message"
          className="rounded-full bg-[#0095F6] p-2.5 text-white disabled:opacity-40"
        >
          <Send className="h-5 w-5" />
        </button>
      </div>
    </>
  );
};
