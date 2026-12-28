import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { useAuthStore } from '../../stores/useAuthStore';
import { useUIStore } from '../../stores/useUIStore';
import {
  getNotificationPermission,
  requestNotificationPermission,
} from '../../lib/notifications';

const dismissKey = (userId: string) => `sanairo.notifyPromptDismissed.${userId}`;

/**
 * Pop-up shown when the app opens (once per user/device) offering to turn on
 * notifications. Accepting asks the OS/browser for permission; declining
 * remembers the choice so the user is not asked again on every launch.
 */
export const NotificationPermissionPrompt: React.FC = () => {
  const userId = useAuthStore((s) => s.user?.id);
  const showToast = useUIStore((s) => s.showToast);
  const onboardingOpen = useUIStore((s) => s.isOnboardingOpen);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!userId) {
      setOpen(false);
      return;
    }
    // Don't stack this on top of the first-run interests sheet.
    if (onboardingOpen) return;
    try {
      if (localStorage.getItem(dismissKey(userId)) === '1') return;
    } catch {
      /* storage blocked: still ask once per session */
    }
    let cancelled = false;
    // Wait for the app shell to settle after the opening animation.
    const timer = window.setTimeout(() => {
      void getNotificationPermission().then((permission) => {
        if (!cancelled && permission === 'prompt') setOpen(true);
      });
    }, 1800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [userId, onboardingOpen]);

  const dismiss = () => {
    if (userId) {
      try {
        localStorage.setItem(dismissKey(userId), '1');
      } catch {
        /* ignore */
      }
    }
    setOpen(false);
  };

  const enable = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const permission = await requestNotificationPermission();
      dismiss();
      if (permission === 'granted') {
        showToast('Notifications enabled');
      } else if (permission === 'denied') {
        showToast('Notifications are blocked in your device settings');
      } else if (permission === 'unsupported') {
        showToast('Notifications are not supported on this device');
      } else {
        showToast('Notifications were not enabled');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheetModal isOpen={open} onClose={dismiss} title="Enable notifications">
      <div className="flex flex-col items-center px-2 pb-1 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#0095F6]/12 text-[#0095F6]">
          <Bell className="h-7 w-7" />
        </span>
        <h3 className="mt-3 text-base font-bold text-inherit">Never miss what matters</h3>
        <p className="mt-1.5 max-w-[300px] text-[13px] leading-relaxed opacity-70">
          Get notified when someone likes, comments on or reposts your post, and when people you
          follow share a new photo or video.
        </p>
        <div className="mt-5 flex w-full flex-col gap-2">
          <button
            type="button"
            onClick={() => void enable()}
            disabled={busy}
            aria-label="Enable notifications"
            className="ripple-host w-full rounded-xl bg-[#0095F6] py-3 text-sm font-bold text-white transition-colors hover:bg-[#0084DA] disabled:opacity-60"
          >
            {busy ? 'Enabling…' : 'Enable notifications'}
          </button>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Not now"
            className="ripple-host w-full rounded-xl py-2.5 text-sm font-semibold opacity-70 transition-opacity hover:opacity-100"
          >
            Not now
          </button>
        </div>
      </div>
    </BottomSheetModal>
  );
};
