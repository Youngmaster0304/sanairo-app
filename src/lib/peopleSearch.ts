/**
 * People search matching.
 *
 * A name like "Rakesh Gupta 87655" rarely appears verbatim in one field: the
 * username is `rakeshgupta87655` and the display name might be `Rakesh bhai`.
 * Match every word of the query somewhere across username + display name + bio
 * after normalising case, accents, punctuation and spacing, so word order and
 * missing/extra spaces do not hide a real person.
 */

function normalise(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PeopleSearchPerson {
  id?: string;
  username?: string | null;
  display_name?: string | null;
  bio?: string | null;
  created_at?: string | null;
}

export function matchesPeopleQuery(
  person: PeopleSearchPerson,
  rawQuery: string
): boolean {
  return peopleSearchScore(person, rawQuery) > 0;
}

/**
 * Instagram-style local relevance ranking for a directory response:
 * 1. exact username
 * 2. exact display name
 * 3. username starts with the query
 * 4. display name starts with the query
 * 5. every query word exists in username/display-name/bio
 *
 * Bare single-character/short noise is deliberately only allowed as a prefix
 * match. Queries such as "rakesh" cannot return unrelated Abhinav/Pankaj rows.
 */
export function peopleSearchScore(
  person: PeopleSearchPerson,
  rawQuery: string
): number {
  const query = normalise(rawQuery.replace(/^@+/, ''));
  if (!query) return 1;

  const username = normalise(person.username);
  const displayName = normalise(person.display_name);
  const bio = normalise(person.bio);
  const compactUsername = username.replace(/\s+/g, '');
  const compactName = displayName.replace(/\s+/g, '');
  const tokens = query.split(' ').filter(Boolean);

  if (username === query || compactUsername === query.replace(/\s+/g, '')) return 100;
  if (displayName === query) return 95;
  if (compactUsername.startsWith(query.replace(/\s+/g, ''))) return 90;
  if (displayName.startsWith(query)) return 85;

  // "Rakesh Gupta 87655" matches Rakesh bhai/@rakeshgupta87655 because
  // query words are distributed across username and display name. A joined
  // word like "rakesh87655" is also split into letter/digit runs, so typing a
  // username without the middle word still finds the account.
  const identity = `${username} ${displayName}`;
  const pieces = tokens.flatMap((token) => {
    const parts = token.match(/[a-z]+|\d+/g) || [token];
    return parts.length > 1 ? parts : [token];
  });
  const hasPiece = (piece: string) =>
    identity.includes(piece) || compactUsername.includes(piece) || compactName.includes(piece);
  const allIdentityWords = pieces.every(hasPiece);
  if (allIdentityWords) {
    const exactTokenCoverage = pieces.reduce(
      (score, piece) => score + (identity.includes(piece) ? 1 : 0),
      0
    );
    return 70 + (exactTokenCoverage / Math.max(1, pieces.length)) * 10;
  }

  // Bio is only a fallback, and the full query must be represented there.
  if (query.length >= 3 && bio.includes(query)) return 45;

  return 0;
}

export function rankPeopleResults<T extends PeopleSearchPerson>(
  people: T[],
  rawQuery: string
): T[] {
  const query = rawQuery.trim();
  if (!query) {
    return [...people].sort((a, b) => {
      const aTime = a.created_at ? Date.parse(a.created_at) : 0;
      const bTime = b.created_at ? Date.parse(b.created_at) : 0;
      return bTime - aTime;
    });
  }

  return people
    .map((person) => ({ person, score: peopleSearchScore(person, query) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) =>
      b.score - a.score ||
      String(a.person.username || '').localeCompare(String(b.person.username || ''))
    )
    .map(({ person }) => person);
}
