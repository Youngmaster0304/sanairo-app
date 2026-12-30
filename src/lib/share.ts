/**
 * Sharing a post out of the app.
 *
 * Native (Android) uses the OS share sheet through @capacitor/share, the web
 * uses the Web Share API when the browser has it, and as a last resort the
 * link is copied to the clipboard so the action never silently does nothing.
 *
 * Like Instagram, shared links always carry the product's own domain
 * (https://sanairo.com/app/...). On Android that host is a verified App Link
 * (assetlinks.json at the domain root + the autoVerify intent filter in
 * AndroidManifest.xml), so tapping a shared link opens the post/profile
 * directly inside Sanairo instead of a browser, GitHub Pages or a store page.
 * Inside the Android WebView `location.origin` is `https://localhost`, so the
 * link is built from the configured public URL, never from the window.
 */
import { Capacitor } from '@capacitor/core';

/** Public web app (sanairo.com/app). Overridable at build time with VITE_PUBLIC_APP_URL. */
const FALLBACK_PUBLIC_URL = 'https://sanairo.com/app';

export interface ShareablePost {
  id: string;
  caption?: string | null;
  author?: { username?: string | null } | null;
}

function publicAppUrl(): string {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');

  // No configured URL (e.g. a local dev build): share the origin the app is
  // actually served from, falling back to the canonical domain on localhost.
  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
    if (!local) {
      const dir = window.location.pathname.replace(/[^/]*$/, '').replace(/\/+$/, '');
      return `${window.location.origin}${dir}`;
    }
  }
  return FALLBACK_PUBLIC_URL;
}

export function postWebLink(postId: string): string {
  return `${publicAppUrl()}/?post=${encodeURIComponent(postId)}`;
}

export function communityInviteLink(communityId: string): string {
  return `${publicAppUrl()}/?community=${encodeURIComponent(communityId)}`;
}

export async function copyCommunityInviteLink(communityId: string): Promise<boolean> {
  return copyToClipboard(communityInviteLink(communityId));
}

function shareText(post: ShareablePost): string {
  const author = post.author?.username ? `@${post.author.username}` : 'Someone';
  const caption = post.caption?.trim();
  return caption ? `${author} on Sanairo: “${caption}”` : `${author} shared a post on Sanairo`;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export type ShareOutcome = 'shared' | 'copied' | 'failed';

export async function sharePost(post: ShareablePost): Promise<ShareOutcome> {
  const url = postWebLink(post.id);
  const text = shareText(post);

  // Native share sheet (Android).
  if (Capacitor.isNativePlatform()) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: 'Sanairo', text, url, dialogTitle: 'Share this post' });
      return 'shared';
    } catch (err) {
      const message = String((err as Error)?.message || err);
      // Dismissing the chooser is a normal action, not a failure.
      if (/cancel/i.test(message)) return 'shared';
      // Anything else: fall through to the clipboard so the tap still works.
    }
  } else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'Sanairo', text, url });
      return 'shared';
    } catch (err) {
      const name = String((err as Error)?.name || err);
      if (/abort|cancel/i.test(name)) return 'shared';
    }
  }

  const copied = await copyToClipboard(`${text}\n${url}`);
  return copied ? 'copied' : 'failed';
}

/** Share a profile: the link opens the app, the text names the account. */
export async function shareProfile(username: string): Promise<ShareOutcome> {
  const url = `${publicAppUrl()}/?u=${encodeURIComponent(username)}`;
  const text = `Follow @${username} on Sanairo`;

  if (Capacitor.isNativePlatform()) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: 'Sanairo', text, url, dialogTitle: 'Share profile' });
      return 'shared';
    } catch (err) {
      if (/cancel/i.test(String((err as Error)?.message || err))) return 'shared';
    }
  } else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'Sanairo', text, url });
      return 'shared';
    } catch (err) {
      if (/abort|cancel/i.test(String((err as Error)?.name || err))) return 'shared';
    }
  }

  const copied = await copyToClipboard(`${text}\n${url}`);
  return copied ? 'copied' : 'failed';
}

/** Explicit "copy link" action, used where a share sheet is not appropriate. */
export async function copyPostLink(postId: string): Promise<boolean> {
  return copyToClipboard(postWebLink(postId));
}
