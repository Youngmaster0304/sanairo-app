const STORAGE_PREFIX = 'sanairo.storyViews.';
const STORY_VIEWED_EVENT = 'sanairo:story-viewed';
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

type StoredStoryViews = Record<string, number>;

export function storyViewsStorageKey(viewerId: string): string {
  return `${STORAGE_PREFIX}${viewerId}`;
}

function readStoredStoryViews(viewerId: string): StoredStoryViews {
  if (!viewerId || typeof window === 'undefined') return {};

  try {
    const raw = window.localStorage.getItem(storyViewsStorageKey(viewerId));
    if (!raw) return {};

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const cutoff = Date.now() - RETENTION_MS;
    return Object.fromEntries(
      Object.entries(parsed as StoredStoryViews).filter(
        ([storyId, viewedAt]) => typeof storyId === 'string' && typeof viewedAt === 'number' && viewedAt >= cutoff
      )
    );
  } catch {
    return {};
  }
}

export function getViewedStoryIds(viewerId: string): Set<string> {
  return new Set(Object.keys(readStoredStoryViews(viewerId)));
}

export function markStoryViewed(viewerId: string, storyId: string): void {
  if (!viewerId || !storyId) return;

  const views = readStoredStoryViews(viewerId);
  views[storyId] = Date.now();

  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(storyViewsStorageKey(viewerId), JSON.stringify(views));
  } catch {
    // Keep the current session's ring state correct if storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent(STORY_VIEWED_EVENT, { detail: { viewerId, storyId } }));
}

export function subscribeToStoryViews(
  viewerId: string,
  onViewed: (storyId: string) => void
): () => void {
  if (!viewerId || typeof window === 'undefined') return () => {};

  const onStoryViewed = (event: Event) => {
    const detail = (event as CustomEvent<{ viewerId?: string; storyId?: string }>).detail;
    if (detail?.viewerId === viewerId && detail.storyId) onViewed(detail.storyId);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== storyViewsStorageKey(viewerId)) return;
    onViewed('');
  };

  window.addEventListener(STORY_VIEWED_EVENT, onStoryViewed);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(STORY_VIEWED_EVENT, onStoryViewed);
    window.removeEventListener('storage', onStorage);
  };
}
