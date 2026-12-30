/**
 * Sanairo GraphQL client (Supabase pg_graphql, `POST /graphql/v1`).
 *
 * The social-graph reads — follow counts, mutual connections and "people you
 * may know" suggestions — go through GraphQL, the same way Instagram's clients
 * talk to a GraphQL API layer. Postgres stays the single source of truth and
 * row-level security still applies (the views are `security_invoker`), so the
 * request carries the signed-in user's JWT exactly like the REST client does.
 *
 * Writes and RPC-backed actions (follow, block, mute, RLS-protected inserts)
 * stay on the existing supabase-js REST helpers.
 */
import { supabase, supabaseAnonKey, supabaseUrl } from './supabase';
import type { Profile } from '../../lib/types';

export class GraphQLRequestError extends Error {
  constructor(message: string, readonly errors?: { message?: string }[]) {
    super(message);
    this.name = 'GraphQLRequestError';
  }
}

/** Send one GraphQL document to pg_graphql and unwrap `data`. */
export async function graphqlRequest<T>(
  query: string,
  variables: Record<string, unknown> = {}
): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;

  const res = await fetch(`${supabaseUrl}/graphql/v1`, {
    method: 'POST',
    headers: {
      apikey: supabaseAnonKey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new GraphQLRequestError(`GraphQL request failed (${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`);
  }

  const json = (await res.json()) as { data?: T | null; errors?: { message?: string }[] };
  if (json.errors && json.errors.length > 0) {
    throw new GraphQLRequestError(
      json.errors.map((e) => e.message || 'GraphQL error').join('; '),
      json.errors
    );
  }
  if (!json.data) throw new GraphQLRequestError('GraphQL response contained no data');
  return json.data;
}

/** pg_graphql returns Postgres bigint counts as strings. */
const toCount = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export interface ProfileStats {
  followers: number;
  following: number;
  /** Mutual follows (people who follow you and are followed back). */
  connections: number;
}

/**
 * Live follower / following / mutual counts from `profileStatsCollection`
 * (view `graph_profile_stats`).
 */
export async function fetchProfileStats(userId: string): Promise<ProfileStats> {
  const data = await graphqlRequest<{
    profileStatsCollection: {
      edges: {
        node: {
          followers_count: string | number | null;
          following_count: string | number | null;
          connections_count: string | number | null;
        };
      }[];
    };
  }>(
    `query ProfileStats($id: UUID!) {
      profileStatsCollection(filter: { user_id: { eq: $id } }) {
        edges { node { followers_count following_count connections_count } }
      }
    }`,
    { id: userId }
  );

  const node = data.profileStatsCollection.edges[0]?.node;
  return {
    followers: toCount(node?.followers_count),
    following: toCount(node?.following_count),
    connections: toCount(node?.connections_count),
  };
}

export interface SuggestedProfile {
  profile: Profile;
  /** How many people you follow also follow this account. */
  mutualCount: number;
  isFollowing: boolean;
}

const PROFILE_GQL_FIELDS = `
  id
  username
  display_name
  avatar_url
  bio
  is_internal
  is_private
  created_at
  updated_at
`;

interface ProfileNode {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  is_internal: boolean | null;
  is_private: boolean | null;
  created_at: string | null;
  updated_at: string | null;
}

/** Map the GraphQL profile row onto the app's Profile shape. */
const toProfile = (node: ProfileNode): Profile => ({
  id: node.id,
  username: node.username,
  display_name: node.display_name,
  avatar_url: node.avatar_url,
  bio: node.bio,
  interests: null,
  role: 'user',
  is_internal: !!node.is_internal,
  is_private: !!node.is_private,
  warning_count: 0,
  is_banned: false,
  created_at: node.created_at || '',
  updated_at: node.updated_at || node.created_at || '',
});

/** Fetch profiles for a set of ids in one GraphQL round trip. */
async function fetchProfilesByIds(ids: string[]): Promise<Map<string, Profile>> {
  const out = new Map<string, Profile>();
  if (ids.length === 0) return out;

  const data = await graphqlRequest<{
    profilesCollection: { edges: { node: ProfileNode }[] };
  }>(
    `query ProfilesByIds($ids: [UUID!]!) {
      profilesCollection(filter: { id: { in: $ids } }) {
        edges { node { ${PROFILE_GQL_FIELDS} } }
      }
    }`,
    { ids }
  );

  for (const edge of data.profilesCollection.edges) {
    out.set(edge.node.id, toProfile(edge.node));
  }
  return out;
}

/**
 * Second-degree follow suggestions from `followSuggestionCollection`
 * (view `graph_follow_suggestions`): people followed by accounts you follow,
 * ranked by how many mutuals you share, excluding blocked / muted / restricted
 * accounts and accounts you already follow.
 */
export async function fetchFollowSuggestions(limit = 5): Promise<SuggestedProfile[]> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const data = await graphqlRequest<{
    followSuggestionCollection: {
      edges: { node: { suggested_user_id: string; mutual_count: string | number | null } }[];
    };
  }>(
    `query FollowSuggestions($me: UUID!) {
      followSuggestionCollection(filter: { user_id: { eq: $me } }, first: 50) {
        edges { node { suggested_user_id mutual_count } }
      }
    }`,
    { me: user.id }
  );

  const ranked = data.followSuggestionCollection.edges
    .map((e) => ({
      id: e.node.suggested_user_id,
      mutualCount: toCount(e.node.mutual_count),
    }))
    .sort((a, b) => b.mutualCount - a.mutualCount)
    .filter((row) => row.id !== user.id)
    .slice(0, limit);

  if (ranked.length === 0) return [];

  const profiles = await fetchProfilesByIds(ranked.map((r) => r.id));
  return ranked
    .map((row) => {
      const profile = profiles.get(row.id);
      if (!profile || profile.is_internal) return null;
      return { profile, mutualCount: row.mutualCount, isFollowing: false } as SuggestedProfile;
    })
    .filter((row): row is SuggestedProfile => row !== null);
}

export interface MutualConnections {
  /** How many mutual follows the profile has in total. */
  total: number;
  /** The most recent mutual connections, for the avatar row. */
  people: Profile[];
}

/**
 * Mutual follows for a profile from `connectionCollection`
 * (view `graph_connections`), plus a few of the people themselves.
 */
export async function fetchMutualConnections(
  userId: string,
  previewLimit = 3
): Promise<MutualConnections> {
  const [countData, listData] = await Promise.all([
    graphqlRequest<{
      profileStatsCollection: { edges: { node: { connections_count: string | number | null } }[] };
    }>(
      `query ConnectionCount($id: UUID!) {
        profileStatsCollection(filter: { user_id: { eq: $id } }) {
          edges { node { connections_count } }
        }
      }`,
      { id: userId }
    ),
    graphqlRequest<{
      connectionCollection: { edges: { node: { connection_id: string } }[] };
    }>(
      `query Connections($id: UUID!) {
        connectionCollection(filter: { user_id: { eq: $id } }, first: 12) {
          edges { node { connection_id } }
        }
      }`,
      { id: userId }
    ),
  ]);

  const total = toCount(
    countData.profileStatsCollection.edges[0]?.node?.connections_count
  );
  const ids = listData.connectionCollection.edges
    .map((e) => e.node.connection_id)
    .slice(0, previewLimit);
  const profiles = await fetchProfilesByIds(ids);

  return {
    total,
    people: ids.map((id) => profiles.get(id)).filter((p): p is Profile => !!p),
  };
}
