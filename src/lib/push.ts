/**
 * Native push notifications (FCM) for the Android app.
 *
 * The device's FCM registration token is stored in `public.device_tokens`
 * through the `register_device_token` RPC (one device belongs to whoever is
 * signed in on it). When a row is inserted into `public.notifications`, the
 * `on_notification_push` trigger calls the `push-dispatch` Edge Function,
 * which sends the FCM message. Tapping the notification opens the post,
 * conversation, community or profile inside the app.
 *
 * Web keeps using the in-app notification list + browser notifications; this
 * module is a no-op outside the native shell.
 */
import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase';
import { deliverNotification } from './notifications';
import { useUIStore } from '../stores/useUIStore';

const TOKEN_KEY = 'sanairo.push.token';

let initialized = false;

function navigateFromPush(data: Record<string, unknown> | null | undefined): void {
  const st = useUIStore.getState();
  const get = (key: string): string | null => {
    const value = data?.[key];
    return value === null || value === undefined || value === '' ? null : String(value);
  };

  st.setNotificationsOpen(false);

  const postId = get('post_id');
  if (postId) {
    st.setSharedPostId(postId);
    st.setActiveTab('feed');
    return;
  }
  if (get('conversation_id')) {
    st.setMessagesOpen(true);
    return;
  }
  const communityId = get('community_id');
  if (communityId) {
    st.setPendingCommunityId(communityId);
    st.setActiveTab('discover');
    return;
  }
  const username = get('username');
  if (username) {
    st.setPublicProfileUsername(username);
    return;
  }
  st.setNotificationsOpen(true);
}

/**
 * Ask for notification permission (Android 13+), register with FCM and store
 * the token for the signed-in user. Safe to call more than once.
 */
export async function initPushNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  let PushNotifications: typeof import('@capacitor/push-notifications').PushNotifications;
  try {
    ({ PushNotifications } = await import('@capacitor/push-notifications'));
  } catch {
    return;
  }

  try {
    let receive = (await PushNotifications.checkPermissions()).receive;
    if (receive === 'prompt' || receive === 'prompt-with-rationale') {
      receive = (await PushNotifications.requestPermissions()).receive;
    }
    if (receive !== 'granted') return;

    if (!initialized) {
      initialized = true;

      await PushNotifications.addListener('registration', async ({ value }) => {
        try {
          localStorage.setItem(TOKEN_KEY, value);
          const { error } = await supabase.rpc('register_device_token', {
            p_token: value,
            p_platform: 'android',
          });
          if (error) console.warn('Push token could not be saved:', error.message);
        } catch (err) {
          console.warn('Push token could not be saved:', err);
        }
      });

      await PushNotifications.addListener('registrationError', (err) => {
        console.warn('Push registration failed:', err);
      });

      // Foreground arrival: the OS does not show the tray notification for us,
      // so reuse the existing local-notification helper and toast.
      await PushNotifications.addListener('pushNotificationReceived', (notification) => {
        const title = notification.title || 'Sanairo';
        const body = notification.body || '';
        void deliverNotification(title, body);
        useUIStore.getState().showToast(body ? `${title}: ${body}` : title);
      });

      // Tap on a notification (background or cold start).
      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        navigateFromPush(action.notification?.data as Record<string, unknown> | undefined);
      });
    }

    await PushNotifications.register();
  } catch (err) {
    console.warn('Push notifications unavailable:', err);
  }
}

/** Detach this device from the account that is signing out. */
export async function unregisterPushNotifications(): Promise<void> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
  if (!token) return;
  try {
    await supabase.rpc('unregister_device_token', { p_token: token });
  } catch {
    /* best effort — the next sign-in reassigns the token anyway */
  }
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}
