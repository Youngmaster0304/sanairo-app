import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { useNotifications } from '../../hooks/useSupabase';
import { useUIStore } from '../../stores/useUIStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { describeNotification, NotificationRecord } from '../../lib/notificationText';
import { deliverNotification } from '../../lib/notifications';

/**
 * Top-of-screen notification bar.
 *
 * When a new notification arrives in realtime (a like, comment, repost, a
 * followed creator's new post/video, or the "your post is live" confirmation)
 * it slides in at the top for a few seconds and is also delivered to the
 * device notification bar / system notifications when permission is granted.
 */
export const NotificationBanner: React.FC = () => {
  const userId = useAuthStore((s) => s.user?.id);
  const { data: notifications } = useNotifications();
  const setNotificationsOpen = useUIStore((s) => s.setNotificationsOpen);
  const isDarkMode = useUIStore((s) => s.isDarkMode);
  const [banner, setBanner] = useState<NotificationRecord | null>(null);
  const seededUserRef = useRef<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hideTimerRef = useRef<number | undefined>(undefined);

  // First load records existing notifications without flashing them.
  useEffect(() => {
    if (!userId) {
      seededUserRef.current = null;
      seenIdsRef.current = new Set();
      setBanner(null);
      return;
    }
    // Wait for the first real fetch so existing notifications are recorded as
    // seen instead of popping up as if they had just arrived.
    if (notifications === undefined) return;
    const rows = notifications as NotificationRecord[];
    if (seededUserRef.current !== userId) {
      // Mark the user as seeded even with zero rows: their first real
      // notification must still show the banner instead of being swallowed.
      seededUserRef.current = userId;
      seenIdsRef.current = new Set(rows.map((row) => row.id));
      return;
    }

    const now = Date.now();
    const fresh = rows.filter(
      (row) =>
        !seenIdsRef.current.has(row.id) &&
        !row.read &&
        now - Date.parse(row.created_at) < 5 * 60_000
    );
    for (const row of rows) seenIdsRef.current.add(row.id);
    if (fresh.length === 0) return;

    const newest = fresh[0];
    setBanner(newest);
    const { title, body } = describeNotification(newest);
    void deliverNotification(title, body);
    window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setBanner(null), 5500);
  }, [notifications, userId]);

  useEffect(() => () => window.clearTimeout(hideTimerRef.current), []);

  // Tapping a device notification (Android) opens the notifications sheet.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => unknown } | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { LocalNotifications } = await import('@capacitor/local-notifications');
        if (cancelled) return;
        handle = await LocalNotifications.addListener('localNotificationActionPerformed', () => {
          useUIStore.getState().setNotificationsOpen(true);
        });
      } catch {
        /* plugin unavailable on this build */
      }
    })();
    return () => {
      cancelled = true;
      handle?.remove();
    };
  }, []);

  if (!banner) return null;
  const { title, body } = describeNotification(banner);

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[205] flex justify-center px-3 pt-[max(0.5rem,env(safe-area-inset-top))]">
      <div
        role="status"
        aria-live="polite"
        aria-label="New notification"
        className={`pointer-events-auto flex w-full max-w-sm animate-fade-up items-start gap-2.5 rounded-2xl border px-3.5 py-3 shadow-xl ${
          isDarkMode ? 'border-white/10 bg-[#17171A] text-[#F5F5F5]' : 'border-black/10 bg-white text-[#111111]'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            window.clearTimeout(hideTimerRef.current);
            setBanner(null);
            setNotificationsOpen(true);
          }}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
        >
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0095F6]/15 text-[#0095F6]">
            <Bell className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-bold">{title}</span>
            {body && (
              <span className={`mt-0.5 block line-clamp-2 text-[12px] leading-snug ${isDarkMode ? 'text-[#A8A8A8]' : 'text-slate-500'}`}>
                {body}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={() => {
            window.clearTimeout(hideTimerRef.current);
            setBanner(null);
          }}
          className={`shrink-0 rounded-full p-1 ${isDarkMode ? 'text-[#A8A8A8] hover:bg-white/10' : 'text-slate-500 hover:bg-black/5'}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>,
    document.body
  );
};
