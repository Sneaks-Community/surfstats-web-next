import { z } from 'zod';
import {
  MAP_NAME_MAX_LENGTH,
  MAP_NAME_PATTERN,
  RECORD_SORT_FIELDS,
  type RecordSortField,
  type SortDirection,
} from './utils';

export const steamIdSchema = z.string().trim().min(1).max(64).regex(
  /^(STEAM_[0-5]:[0-1]:[0-9]+|[0-9]+)$/,
  'Invalid SteamID format',
);

export const mapNameSchema = z.string().trim().min(1).max(MAP_NAME_MAX_LENGTH).regex(
  MAP_NAME_PATTERN,
  'Map name contains invalid characters',
);

/** Any script, as player names use them all; only control characters and broken surrogates are
 * refused. `_` is left unescaped so `surf_1day` matches; parameterized queries guard injection. */
export const searchQuerySchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}\p{Cs}]+$/u, 'Search query contains invalid characters')
  .transform((query) => {
    let sanitized = query.replace(/[<>"'&;\\]/g, '');
    sanitized = sanitized.replace(/\s+/g, ' ').trim();
    // LIKE escape; `\` too, so it can't unescape a `%`
    sanitized = sanitized.replace(/[\\%]/g, '\\$&');
    return sanitized;
  });

/** Pages get route params percent-encoded (`%3A` for `:`), unlike route handlers. A malformed escape
 * comes back as-is, so the validator rejects it instead of the page throwing. */
export function decodePageParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function validateSteamId(steamid: string): string | null {
  const result = steamIdSchema.safeParse(steamid);
  return result.success ? result.data : null;
}

export function validateMapName(mapname: string): string | null {
  const result = mapNameSchema.safeParse(mapname);
  return result.success ? result.data : null;
}

/** Only {@link validateSearchQuery} produces this, so cache functions can't take an unvalidated term. */
export type SearchQuery = string & { readonly __brand: 'SearchQuery' };

/** Returns '' for missing or invalid input. */
export function validateSearchQuery(query: string | undefined): SearchQuery {
  if (!query || typeof query !== 'string') return '' as SearchQuery;
  const result = searchQuerySchema.safeParse(query);
  return (result.success ? result.data : '') as SearchQuery;
}

export const EMPTY_SEARCH = validateSearchQuery('');

export interface RecordSort {
  sort: RecordSortField;
  dir: SortDirection;
}

export const DEFAULT_RECORD_SORT: RecordSort = { sort: 'rank', dir: 'asc' };

const recordSortSchema = z.object({
  sort: z.enum(RECORD_SORT_FIELDS).default('rank'),
  dir: z.enum(['asc', 'desc']).default('asc'),
});

/** `?sort=` and `?dir=` of a records request; absent means rank ascending, an unknown value null. */
export function validateRecordSort(sort: string | null, dir: string | null): RecordSort | null {
  const result = recordSortSchema.safeParse({ sort: sort ?? undefined, dir: dir ?? undefined });
  return result.success ? result.data : null;
}

/** Trimmed name, or 'Unknown' if missing, blank or over 64 chars. React escapes it on render. */
export function validatePlayerName(name: string | null | undefined): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  return trimmed && trimmed.length <= 64 ? trimmed : 'Unknown';
}
