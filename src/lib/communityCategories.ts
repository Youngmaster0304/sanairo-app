/**
 * Community categories shown in the Explore filter chips and the
 * New community form. A fixed list keeps retired topics (for example Music or
 * Gaming from older groups) from reappearing as filter chips.
 */
export const COMMUNITY_CATEGORIES = [
  'Study & Focus',
  'Tech & Code',
  'Fitness',
  'Design',
  'Books',
  'Cooking',
  'Business',
] as const;

export const COMMUNITY_CATEGORY_OTHER = 'Other';

export const COMMUNITY_CATEGORY_OPTIONS: string[] = [
  ...COMMUNITY_CATEGORIES,
  COMMUNITY_CATEGORY_OTHER,
];

/** True for a category outside the current list (e.g. a legacy Gaming group). */
export function isLegacyCommunityCategory(category: string | null | undefined): boolean {
  const value = (category || '').trim();
  return (
    !!value &&
    value !== COMMUNITY_CATEGORY_OTHER &&
    !(COMMUNITY_CATEGORIES as readonly string[]).includes(value)
  );
}

/** The "Other" chip also collects groups with a retired or empty category. */
export function communityCategoryMatches(
  category: string | null | undefined,
  filter: string
): boolean {
  if (filter === 'All') return true;
  if (filter === COMMUNITY_CATEGORY_OTHER) {
    return (
      !category ||
      category === COMMUNITY_CATEGORY_OTHER ||
      isLegacyCommunityCategory(category)
    );
  }
  return category === filter;
}
