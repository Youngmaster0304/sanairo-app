import { Capacitor } from '@capacitor/core';

export type NotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

/**
 * Notification permission + delivery.
 *
 * - Android/iOS (Capacitor): Local Notifications put the alert in the device's
 *   top notification bar. (True background push when the app is closed needs
 *   FCM credentials; foreground events use local notifications.)
 * - Web: the browser Notification API is used when the tab is in the
 *   background; in-app events always show the top notification banner.
 */
export async function getNotificationPermission(): Promise<NotificationPermissionState> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      const result = await LocalNotifications.checkPermissions();
      return result.display === 'granted' ? 'granted' : result.display === 'denied' ? 'denied' : 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission === 'granted'
    ? 'granted'
    : Notification.permission === 'denied'
      ? 'denied'
      : 'prompt';
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      const result = await LocalNotifications.requestPermissions();
      return result.display === 'granted' ? 'granted' : result.display === 'denied' ? 'denied' : 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    return result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'unsupported';
  }
}

let nativeNotificationId = 1;

export async function deliverNotification(title: string, body: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      const permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') return;
      nativeNotificationId = (nativeNotificationId % 100000) + 1;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: nativeNotificationId,
            title,
            body,
            // These are best-effort foreground activity alerts, not alarms or
            // reminders. Inexact delivery avoids Android's special exact-alarm
            // settings screen while still allowing normal notification delivery.
            isExactNotification: false,
            schedule: { at: new Date(Date.now() + 250) },
          },
        ],
      });
    } catch {
      /* notification delivery is best-effort */
    }
    return;
  }
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  // Foreground tabs show the in-app banner; the system notification is for
  // when the user is looking at another tab/app.
  if (!document.hidden) return;
  try {
    new Notification(title, { body });
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}
