import { Capacitor } from '@capacitor/core';

/** Canonical public legal pages (hosted on the landing project, routed to the app build). */
export const PRIVACY_URL = 'https://sanairo.com/privacy';
export const TERMS_URL = 'https://sanairo.com/terms';
export const ACCOUNT_DELETION_URL = 'https://sanairo.com/account-deletion';

/** Open a legal page in the in-app browser on Android, or a new tab on the web. */
export async function openLegalUrl(url: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
