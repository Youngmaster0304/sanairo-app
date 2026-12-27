import React, { useState } from 'react';
import { Check, Heart, Users, X } from 'lucide-react';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { ListSkeleton } from '../ui/Skeletons';
import { useUIStore } from '../../stores/useUIStore';
import { useFollowRequests, useNotifications, useMarkNotificationRead, useRespondFollowRequest } from '../../hooks/useSupabase';
import { timeAgo } from '../../lib/time';

type Group = 'social' | 'community';

const GROUP_TYPES: Record<Group, string[]> = {
  social: ['like', 'comment', 'follow', 'follow_request'],
  community: ['event_reminder', 'community_invite', 'course_update'],
};

interface NotificationRow {
  id: string;
  type: string | null;
  payload: Record<string, string> | null;
  read: boolean | null;
  created_at: string;
}

/** Human title/body derived from the trigger-built payload */
function describe(n: NotificationRow): { title: string; body: string } {
  const p = n.payload || {};
  switch (n.type) {
    case 'follow':
      return { title: `${p.follower_username || 'Someone'} started following you`, body: 'Say hi and welcome them to your circle.' };
    case 'follow_request':
      return { title: `${p.requester_username || 'Someone'} requested to follow you`, body: 'Your account is private. Accept to let them see your posts.' };
    case 'like':
      return { title: `${p.liker_username || 'Someone'} liked your post`, body: p.post_id ? 'Tap to view the conversation.' : '' };
    case 'comment':
      return { title: `${p.commenter_username || 'Someone'} commented on your post`, body: p.comment_body || '' };
    case 'habit_nudge':
      return { title: p.title || 'Mindful Break Nudge 🌿', body: p.body || 'Time for a quick reset — pause and breathe.' };
    case 'event_reminder':
      return { title: p.title || 'Event reminder', body: p.body || 'Starting soon — see you there!' };
    case 'community_invite':
      return { title: p.title || 'Community invite', body: p.body || 'You have a new community waiting for you.' };
    case 'course_update':
      return { title: p.title || 'Course update', body: p.body || 'New lessons are available.' };
    default:
      return { title: p.title || 'Sanairo', body: p.body || '' };
  }
}

export const NotificationsModal: React.FC = () => {
  const { isNotificationsOpen, setNotificationsOpen, showToast, isDarkMode } = useUIStore();
  const [activeGroup, setActiveGroup] = useState<Group>('social');

  const { data: notifications = [], isLoading } = useNotifications();
  const markRead = useMarkNotificationRead();
  const respond = useRespondFollowRequest();
  const { data: pendingRequests = [] } = useFollowRequests();
  const pendingRequesters = new Set(pendingRequests.map((r) => r.requester.id));

  const visible = (notifications as NotificationRow[]).filter(
    (n) => n.type && GROUP_TYPES[activeGroup].includes(n.type)
  );

  const accent: Record<Group, { text: string; border: string; glow: string }> = {
    social: { text: 'text-[#0095F6]', border: 'border-[#0095F6]/40', glow: '' },
    community: { text: 'text-[#3DDC84]', border: 'border-[#3DDC84]/40', glow: '' },
  };
  const a = accent[activeGroup];

  return (
    <BottomSheetModal
      isOpen={isNotificationsOpen}
      onClose={() => setNotificationsOpen(false)}
      title="Notifications"
    >
      <div className="space-y-4">
        {/* Grouped Sub-tab Segmented Control */}
        <div className={`flex items-center justify-around rounded-full border p-1 text-xs font-semibold ${isDarkMode ? 'border-white/10 bg-[#1A1A1A]' : 'border-black/10 bg-slate-100'}`}>
          <button
            onClick={() => setActiveGroup('social')}
            className={`flex-1 py-1.5 rounded-full flex items-center justify-center gap-1.5 transition-all ${
              activeGroup === 'social'
                ? 'bg-[#FF2E88] text-white font-bold shadow'
                : isDarkMode ? 'text-[#9A9A9A] hover:text-white' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Heart className="w-3.5 h-3.5 fill-current" />
            <span>Social</span>
          </button>

          <button
            onClick={() => setActiveGroup('community')}
            className={`flex-1 py-1.5 rounded-full flex items-center justify-center gap-1.5 transition-all ${
              activeGroup === 'community'
                ? 'bg-[#3DDC84] text-[#0D0D0D] font-bold shadow'
                : isDarkMode ? 'text-[#9A9A9A] hover:text-white' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Community</span>
          </button>
        </div>

        {/* List of Notifications */}
        <div className="space-y-2 max-h-[50vh] overflow-y-auto no-scrollbar">
          {isLoading && <ListSkeleton rows={4} />}

          {!isLoading && visible.length === 0 && (
            <div className={`py-10 text-center text-sm ${isDarkMode ? 'text-[#9A9A9A]' : 'text-slate-500'}`}>
              Nothing here yet. We'll let you know when something lands. 🔔
            </div>
          )}

          {visible.map((n) => {
            const { title, body } = describe(n);
            const unread = !n.read;
            // Show Accept/Decline only while the request is still pending; once
            // accepted or declined the buttons disappear everywhere.
            const rawRequesterId = String(n.payload?.requester_id || '');
            const requesterId =
              n.type === 'follow_request' && pendingRequesters.has(rawRequesterId) ? rawRequesterId : '';
            const handleRespond = (action: 'accept' | 'decline') => {
              if (!requesterId || respond.isPending) return;
              respond.mutate(
                { requesterId, action },
                {
                  onSuccess: ({ accepted }) => {
                    if (unread) markRead.mutate(n.id);
                    showToast(
                      action === 'decline'
                        ? 'Follow request declined'
                        : accepted
                          ? 'Follow request accepted'
                          : 'Request is no longer pending'
                    );
                  },
                  onError: () => showToast('Could not update that request. Try again.'),
                }
              );
            };
            return (
              <div
                key={n.id}
                className={`w-full rounded-xl border p-3 transition-all ${
                  unread
                    ? `${isDarkMode ? 'bg-[#1A1A1A]' : 'bg-white'} ${a.border} ${a.glow}`
                    : isDarkMode
                      ? 'border-white/5 bg-[#161616] opacity-80'
                      : 'border-black/5 bg-slate-50 opacity-80'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (unread) markRead.mutate(n.id);
                  }}
                  className="w-full text-left"
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className={`text-xs font-bold ${a.text} font-display`}>{title}</span>
                    <span className={`text-[10px] ${isDarkMode ? 'text-[#9A9A9A]' : 'text-slate-500'}`}>{timeAgo(n.created_at)}</span>
                  </div>
                  {body && (
                    <p className={`font-body text-xs leading-relaxed ${isDarkMode ? 'text-[#F5F5F5]/90' : 'text-slate-700'}`}>{body}</p>
                  )}
                </button>
                {requesterId && (
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      disabled={respond.isPending}
                      onClick={() => handleRespond('accept')}
                      className="ripple-host flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#0095F6] py-1.5 text-xs font-bold text-white disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" /> Accept
                    </button>
                    <button
                      type="button"
                      disabled={respond.isPending}
                      onClick={() => handleRespond('decline')}
                      className={`ripple-host flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-semibold disabled:opacity-60 ${isDarkMode ? 'bg-white/10 text-white' : 'bg-slate-100 text-slate-800'}`}
                    >
                      <X className="h-3.5 w-3.5" /> Decline
                    </button>
                  </div>
                )}
              </div>
            );
          })}        </div>
      </div>
    </BottomSheetModal>
  );
};
