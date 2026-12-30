import { create } from 'zustand';
import { TabType, PostWithAuthor } from '../types';

export interface ContentWarningNotice {
  /** 1-based strike number; null when the server could not count it */
  count: number | null;
  reason: string;
  categories: string[];
  /** True on the third strike — the account is now suspended */
  banned: boolean;
}

interface UIStore {
  activeTab: TabType;
  setActiveTab: (tab: TabType) => void;
  isComposerOpen: boolean;
  setComposerOpen: (open: boolean) => void;
  isNotificationsOpen: boolean;
  setNotificationsOpen: (open: boolean) => void;
  isMessagesOpen: boolean;
  setMessagesOpen: (open: boolean) => void;
  /** Content warning shown after a post is removed by moderation */
  contentWarning: ContentWarningNotice | null;
  setContentWarning: (notice: ContentWarningNotice | null) => void;
  /** Shown when a post is held for a human safety check */
  reviewNotice: string | null;
  setReviewNotice: (notice: string | null) => void;
  isOnboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  selectedPostId: string | null;
  setSelectedPostId: (id: string | null) => void;
  selectedCourseId: string | null;
  setSelectedCourseId: (id: string | null) => void;
  isDarkMode: boolean;
  themeMode: 'system' | 'light' | 'dark';
  toggleDarkMode: () => void;
  syncSystemTheme: (prefersDark: boolean) => void;
  /** Post opened from a shared link (?post=<id>) */
  sharedPostId: string | null;
  setSharedPostId: (id: string | null) => void;
  /** Community opened from an invite link (?community=<id>) */
  pendingCommunityId: string | null;
  setPendingCommunityId: (id: string | null) => void;
  /** Profile opened by tapping an author/avatar anywhere in the app */
  publicProfileUsername: string | null;
  setPublicProfileUsername: (username: string | null) => void;
  /** Reel to scroll to when the Reels tab opens (feed video tap) */
  reelFocusPostId: string | null;
  setReelFocusPostId: (id: string | null) => void;
  /** Post opened from a profile grid tile (full viewer with media + actions) */
  viewerPost: PostWithAuthor | null;
  setViewerPost: (post: PostWithAuthor | null) => void;
  /** Open overlays (sheets, story viewer, dashboard) for hardware-back handling, topmost last */
  storyAuthorId: string | null;
  setStoryAuthorId: (id: string | null) => void;
  overlayStack: { id: string; close: () => void }[];
  registerOverlay: (id: string, close: () => void) => void;
  unregisterOverlay: (id: string) => void;
  /** Transient confirmation message ("Link copied") */
  toast: string | null;
  showToast: (message: string) => void;
  clearToast: () => void;
  /** Live upload banner at the top of the screen: "Uploading video — 45%" */
  uploadNotice: { label: string; percent: number } | null;
  setUploadNotice: (notice: { label: string; percent: number } | null) => void;
}

type ThemeMode = 'system' | 'light' | 'dark';

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

/** Follow the device by default; preserve an explicitly chosen legacy theme. */
function initialThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem('sanairo.theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;

    // v1.8.1 stored only explicit manual toggles under this key.
    const legacy = localStorage.getItem('sanairo.darkMode');
    if (legacy === '0' || legacy === '1') {
      const migrated: ThemeMode = legacy === '1' ? 'dark' : 'light';
      localStorage.setItem('sanairo.theme', migrated);
      localStorage.removeItem('sanairo.darkMode');
      return migrated;
    }
  } catch {
    /* private mode / storage blocked */
  }
  return 'system';
}

function rememberThemeMode(value: ThemeMode): void {
  try {
    localStorage.setItem('sanairo.theme', value);
    localStorage.removeItem('sanairo.darkMode');
  } catch {
    /* ignore */
  }
}

const initialTheme = initialThemeMode();

export const useUIStore = create<UIStore>((set) => ({
  activeTab: 'feed',
  setActiveTab: (tab) => set({ activeTab: tab }),
  isComposerOpen: false,
  setComposerOpen: (open) => set({ isComposerOpen: open }),
  isNotificationsOpen: false,
  setNotificationsOpen: (open) => set({ isNotificationsOpen: open }),
  isMessagesOpen: false,
  setMessagesOpen: (open) => set({ isMessagesOpen: open }),
  contentWarning: null,
  setContentWarning: (notice) => set({ contentWarning: notice }),
  reviewNotice: null,
  setReviewNotice: (notice) => set({ reviewNotice: notice }),
  isOnboardingOpen: false,
  setOnboardingOpen: (open) => set({ isOnboardingOpen: open }),
  selectedPostId: null,
  setSelectedPostId: (id) => set({ selectedPostId: id }),
  selectedCourseId: null,
  setSelectedCourseId: (id) => set({ selectedCourseId: id }),
  themeMode: initialTheme,
  isDarkMode: initialTheme === 'system' ? systemPrefersDark() : initialTheme === 'dark',
  toggleDarkMode: () =>
    set((state) => {
      // Cycle System → Light → Dark → System, so users can always return to OS sync.
      const nextMode: ThemeMode =
        state.themeMode === 'system' ? 'light' : state.themeMode === 'light' ? 'dark' : 'system';
      rememberThemeMode(nextMode);
      return {
        themeMode: nextMode,
        isDarkMode: nextMode === 'system' ? systemPrefersDark() : nextMode === 'dark',
      };
    }),
  syncSystemTheme: (prefersDark) =>
    set((state) => (state.themeMode === 'system' ? { isDarkMode: prefersDark } : state)),
  sharedPostId: null,
  setSharedPostId: (id) => set({ sharedPostId: id }),
  pendingCommunityId: null,
  setPendingCommunityId: (id) => set({ pendingCommunityId: id }),
  publicProfileUsername: null,
  setPublicProfileUsername: (username) => set({ publicProfileUsername: username }),
  reelFocusPostId: null,
  setReelFocusPostId: (id) => set({ reelFocusPostId: id }),
  viewerPost: null,
  setViewerPost: (post) => set({ viewerPost: post }),
  storyAuthorId: null,
  setStoryAuthorId: (id) => set({ storyAuthorId: id }),
  overlayStack: [],
  registerOverlay: (id, close) =>
    set((state) => ({
      overlayStack: [...state.overlayStack.filter((o) => o.id !== id), { id, close }],
    })),
  unregisterOverlay: (id) =>
    set((state) => ({ overlayStack: state.overlayStack.filter((o) => o.id !== id) })),
  toast: null,
  showToast: (message) => {
    set({ toast: message });
    window.setTimeout(() => {
      // Only clear if the same message is still showing.
      set((state) => (state.toast === message ? { toast: null } : state));
    }, 2600);
  },
  clearToast: () => set({ toast: null }),
  uploadNotice: null,
  setUploadNotice: (notice) => set({ uploadNotice: notice }),
}));
