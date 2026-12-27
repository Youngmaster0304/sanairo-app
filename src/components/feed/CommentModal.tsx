import React, { useMemo, useRef, useState } from 'react';
import { Send, Heart, Reply, Smile, ImagePlay, X } from 'lucide-react';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { EmojiPicker } from './EmojiPicker';
import { isGifSearchEnabled } from '../../lib/gifs';
import { CommentSkeleton } from '../ui/Skeletons';
import { usePostComments, useAddComment, useToggleCommentLike } from '../../hooks/useSupabase';
import { useAuthStore } from '../../stores/useAuthStore';
import { timeAgo } from '../../lib/time';
import { Comment } from '../../../lib/types';
import { useUIStore } from '../../stores/useUIStore';

interface CommentModalProps {
  isOpen: boolean;
  onClose: () => void;
  postId: string | null;
}

const GIF_PATTERN = /^https?:\/\/\S+\.(gif|webp)(\?\S*)?$/i;

/** Renders a GIF comment as an image; text comments as text. */
const CommentBody: React.FC<{ body: string; isDarkMode: boolean }> = ({ body, isDarkMode }) => {
  const trimmed = body.trim();
  if (GIF_PATTERN.test(trimmed)) {
    return (
      <img
        src={trimmed}
        alt="GIF"
        className="mt-1 max-h-40 rounded-lg object-contain"
        loading="lazy"
      />
    );
  }
  return <p className={`mt-0.5 break-words whitespace-pre-wrap font-body text-xs leading-relaxed ${isDarkMode ? 'text-[#F5F5F5]/90' : 'text-slate-800'}`}>{body}</p>;
};

export const CommentModal: React.FC<CommentModalProps> = ({ isOpen, onClose, postId }) => {
  const { data: comments = [], isLoading } = usePostComments(postId);
  const addComment = useAddComment();
  const toggleCommentLike = useToggleCommentLike();
  const { isDarkMode, showToast } = useUIStore();
  const currentUser = useAuthStore((s) => s.user);
  const [newComment, setNewComment] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Top-level comments oldest-first, each with its replies attached.
  const threaded = useMemo(() => {
    const byParent = new Map<string, Comment[]>();
    const roots: Comment[] = [];
    for (const c of comments) {
      if (c.parent_id) {
        const list = byParent.get(c.parent_id) || [];
        list.push(c);
        byParent.set(c.parent_id, list);
      } else {
        roots.push(c);
      }
    }
    return roots.map((root) => ({ root, replies: byParent.get(root.id) || [] }));
  }, [comments]);

  if (!postId) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = newComment.trim();
    if (!body || addComment.isPending) return;
    addComment.mutate(
      { postId, body, parentId: replyTo?.id ?? null },
      {
        onSuccess: () => {
          setNewComment('');
          setReplyTo(null);
          setIsPickerOpen(false);
        },
      }
    );
  };

  const insertAtCursor = (text: string) => {
    const el = inputRef.current;
    if (!el) {
      setNewComment((prev) => prev + text);
      return;
    }
    const start = el.selectionStart ?? newComment.length;
    const end = el.selectionEnd ?? newComment.length;
    const next = newComment.slice(0, start) + text + newComment.slice(end);
    setNewComment(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = start + text.length;
      el.setSelectionRange(caret, caret);
    });
  };

  const displayName = (comment: Comment) => {
    if (comment.author_id === currentUser?.id) return 'You';
    return comment.author?.username || 'Community Member';
  };

  const avatarFor = (comment: Comment) => {
    if (comment.author_id === currentUser?.id) return currentUser?.avatar_url || comment.author?.avatar_url || undefined;
    return comment.author?.avatar_url || undefined;
  };

  const renderComment = (comment: Comment, isReply: boolean) => {
    const isMine = comment.author_id === currentUser?.id;
    return (
      <div
        key={comment.id}
        className={`flex items-start gap-2.5 rounded-xl p-2 transition-colors ${isReply ? `ml-9 ${isDarkMode ? 'bg-white/[0.03]' : 'bg-black/[0.03]'}` : isDarkMode ? 'hover:bg-white/5' : 'hover:bg-black/[0.03]'}`}
      >
        <Avatar src={avatarFor(comment)} alt={displayName(comment)} size="sm" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className={`truncate text-xs font-semibold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-slate-900'}`}>{displayName(comment)}</span>
            <span className={`shrink-0 text-[10px] ${isDarkMode ? 'text-[#9A9A9A]' : 'text-slate-500'}`}>{timeAgo(comment.created_at)}</span>
          </div>
          <CommentBody body={comment.body} isDarkMode={isDarkMode} />

          <div className="flex items-center gap-3 mt-1">
            <button
              type="button"
              onClick={() =>
                toggleCommentLike.mutate(
                  {
                    commentId: comment.id,
                    postId,
                    isLiked: !!comment.is_liked_by_user,
                  },
                  { onError: () => showToast('Could not update comment like. Try again.') }
                )
              }
              aria-label={comment.is_liked_by_user ? 'Unlike comment' : 'Like comment'}
              className={`flex items-center gap-1 text-[11px] font-semibold transition-colors ${
                comment.is_liked_by_user ? 'text-[#FF3040]' : isDarkMode ? 'text-[#9A9A9A] hover:text-[#F5F5F5]' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${comment.is_liked_by_user ? 'fill-[#FF3040]' : ''}`} />
              {(comment.like_count || 0) > 0 ? comment.like_count : 'Like'}
            </button>

            {!isReply && (
              <button
                type="button"
                onClick={() => {
                  setReplyTo(comment);
                  inputRef.current?.focus();
                }}
                className={`flex items-center gap-1 text-[11px] font-semibold transition-colors ${isDarkMode ? 'text-[#9A9A9A] hover:text-[#F5F5F5]' : 'text-slate-500 hover:text-slate-900'}`}
              >
                <Reply className="w-3.5 h-3.5" />
                Reply
              </button>
            )}

            {isMine && <span className="text-[10px] text-[#6E6E6E]">• you</span>}
          </div>
        </div>
      </div>
    );
  };

  return (
    <BottomSheetModal isOpen={isOpen} onClose={onClose} title="Comments">
      <div className="no-scrollbar max-h-[50vh] space-y-1 overflow-y-auto pr-1">
        {isLoading ? (
          <CommentSkeleton rows={3} />
        ) : threaded.length === 0 ? (
          <div className={`py-8 text-center text-sm ${isDarkMode ? 'text-[#9A9A9A]' : 'text-slate-500'}`}>
            No comments yet. Start the conversation! 💬
          </div>
        ) : (
          threaded.map(({ root, replies }) => (
            <div key={root.id}>
              {renderComment(root, false)}
              {replies.map((reply) => renderComment(reply, true))}
            </div>
          ))
        )}
      </div>

      {/* Reply banner */}
      {replyTo && (
        <div className={`mt-3 flex items-center justify-between rounded-lg px-3 py-1.5 text-[11px] ${isDarkMode ? 'bg-white/5 text-[#9A9A9A]' : 'bg-black/[0.04] text-slate-500'}`}>
          <span className="truncate">
            Replying to <span className={`font-semibold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-slate-900'}`}>{displayName(replyTo)}</span>
          </span>
          <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="p-0.5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {isPickerOpen && (
        <EmojiPicker
          onPickEmoji={(emoji) => insertAtCursor(emoji)}
          onPickGif={(url) => {
            setNewComment((prev) => (prev.trim() ? `${prev.trim()} ${url}` : url));
            setIsPickerOpen(false);
            inputRef.current?.focus();
          }}
          onClose={() => setIsPickerOpen(false)}
        />
      )}

      {/* Input box */}
      <form onSubmit={handleSubmit} className={`mt-3 flex items-center gap-2 border-t pt-3 ${isDarkMode ? 'border-white/10' : 'border-black/10'}`}>
        <button
          type="button"
          onClick={() => setIsPickerOpen((v) => !v)}
          aria-label="Add emoji or GIF"
          className={`shrink-0 p-1 transition-colors ${isPickerOpen ? 'text-[#0095F6]' : 'text-[#9A9A9A] hover:text-[#F5F5F5]'}`}
        >
          <Smile className="w-5 h-5" />
        </button>
        {isGifSearchEnabled && (
          <button
            type="button"
            onClick={() => {
              setIsPickerOpen(true);
              // The picker opens on the emoji tab; the GIF tab is one tap away.
            }}
            aria-label="Add GIF"
            className="shrink-0 p-1 text-[#9A9A9A] hover:text-[#F5F5F5] transition-colors"
          >
            <ImagePlay className="w-5 h-5" />
          </button>
        )}
        <input
          ref={inputRef}
          type="text"
          value={newComment}
          onChange={(e) => setNewComment(e.target.value)}
          placeholder={replyTo ? `Reply to ${displayName(replyTo)}…` : 'Add a thoughtful comment...'}
          maxLength={500}
          className={`flex-1 rounded-full border px-4 py-2 text-xs focus:border-[#0095F6] focus-visible:ring-2 focus-visible:ring-[#0095F6]/40 ${isDarkMode ? 'border-white/10 bg-[#1A1A1A] text-[#F5F5F5] placeholder-[#9A9A9A]' : 'border-black/10 bg-slate-100 text-slate-900 placeholder-slate-500'}`}
        />
        <Button
          type="submit"
          variant="gold"
          size="sm"
          className="shrink-0 rounded-full"
          disabled={addComment.isPending || !newComment.trim()}
        >
          <Send className="w-3.5 h-3.5" />
        </Button>
      </form>
    </BottomSheetModal>
  );
};
