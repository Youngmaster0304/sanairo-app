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

/** True when `a` and `b` differ by at most one typo (insert, delete, change or
 * swap of two adjacent letters). Used for forgiving name search like Instagram:
 * "rakseh" still finds "Rakesh". */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    // One changed letter, or two adjacent letters swapped.
    const diffs: number[] = [];
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) diffs.push(i);
      if (diffs.length > 2) return false;
    }
    if (diffs.length === 1) return true;
    return (
      diffs.length === 2 &&
      diffs[1] === diffs[0] + 1 &&
      a[diffs[0]] === b[diffs[1]] &&
      a[diffs[1]] === b[diffs[0]]
    );
  }
  // One missing or extra letter.
  const [short, long] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i++;
      j++;
    } else if (++edits > 1) {
      return false;
    } else {
      j++;
    }
  }
  return true;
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
 * 5. every query word exists in username/display-name/bio (one typo allowed)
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
  const identityWords = identity.split(' ').filter(Boolean);
  const pieces = tokens.flatMap((token) => {
    const parts = token.match(/[a-z]+|\d+/g) || [token];
    return parts.length > 1 ? parts : [token];
  });
  const isStrongPiece = (piece: string) =>
    identity.includes(piece) || compactUsername.includes(piece) || compactName.includes(piece);
  // One typo is tolerated for words of 4+ letters so a misspelled name still
  // recommends the right accounts. Short fragments need an exact match.
  const isSimilarPiece = (piece: string) =>
    piece.length >= 4 &&
    identityWords.some(
      (word) => Math.abs(word.length - piece.length) <= 1 && withinOneEdit(word, piece)
    );
  const allPiecesMatch = pieces.every((piece) => isStrongPiece(piece) || isSimilarPiece(piece));
  if (allPiecesMatch) {
    const strongCoverage = pieces.filter(isStrongPiece).length;
    return 60 + (strongCoverage / Math.max(1, pieces.length)) * 20;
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
