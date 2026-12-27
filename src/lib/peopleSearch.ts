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

export function matchesPeopleQuery(
  person: { username?: string | null; display_name?: string | null; bio?: string | null },
  rawQuery: string
): boolean {
  const query = normalise(rawQuery.replace(/^@+/, ''));
  if (!query) return true;

  const fields = [person.username, person.display_name, person.bio].map(normalise).filter(Boolean);
  const haystack = ` ${fields.join(' ')} `;
  const compact = fields.join('').replace(/\s+/g, '');

  return query.split(' ').every((token) => haystack.includes(token) || compact.includes(token));
}
