/** Shared utilities, safe in both client and server components. */

/** Display timezone used when `DISPLAY_TZ` is unset or unknown to the runtime. */
export const DEFAULT_DISPLAY_TZ = 'UTC';

/** Whether this runtime's `Intl` knows the IANA zone; boot-time env validation uses it so an
 * unknown `DISPLAY_TZ` fails at startup, not inside a render. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The configured `DISPLAY_TZ`, or UTC. Server only: the env var is undefined in the browser, so client
 * components use `useDisplayTz()`; otherwise the two sides format in different zones and hydration breaks. */
export function getDisplayTz(): string {
  const configured = process.env.DISPLAY_TZ;
  return configured && isValidTimeZone(configured) ? configured : DEFAULT_DISPLAY_TZ;
}

// Cached per timezone: constructing Intl.DateTimeFormat is the expensive part.
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      timeZone,
    });
    dateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Format a date as `M/D/YYYY` (`N/A` when missing or invalid). `timeZone` is required so server and
 * client render the same day: server callers pass {@link getDisplayTz}, client callers `useDisplayTz()`. */
export function formatDate(date: string | Date | null | undefined, timeZone: string): string {
  if (!date) return 'N/A';
  try {
    return dateFormatter(timeZone).format(new Date(date));
  } catch {
    return 'N/A';
  }
}

/** Fractional seconds to `M:SS.mmm`, e.g. `1:23.456`. */
export function formatTime(seconds: number): string {
  const ms = Math.round(seconds * 1000); // round first so 59.9999 carries into the minute
  const mins = Math.floor(ms / 60_000);
  const secs = ((ms % 60_000) / 1000).toFixed(3);
  return `${mins}:${secs.padStart(6, '0')}`;
}

/** Seconds behind the WR; `Infinity` without one so those rows sort last. */
export function wrDiff(time: number, wrTime: number | null): number {
  return wrTime ? time - wrTime : Infinity;
}

/** The WR gap rendered as `+M:SS.mmm`, or `-` for no-WR rows and the WR itself, including a run
 * faster than a WR that was cached earlier. */
export function formatTimeDiff(time: number, wrTime: number | null): string {
  if (!wrTime || time <= wrTime) return '-';
  return `+${formatTime(time - wrTime)}`;
}

/** Rows per page in the client-side record tables (map, bonus, stage, player). */
export const ITEMS_PER_PAGE = 20;

/** Page size (and max) for the record/stage/bonus endpoints; keeps cache entries under 2MB.
 * The map page's first page, those routes and the client load-all loop must agree, and clients
 * can't import `server-only` `api-utils`, so it lives here and is re-exported there. */
export const RECORDS_PAGE_SIZE = 100;

/** Newest connections the activity heatmap considers. Lives here, not in the `server-only`
 * analytics module, because the client chart states the cap in its subtitle. */
export const HEATMAP_MAX_SESSIONS = 10000;

export type SortDirection = 'asc' | 'desc';

/** Map and bonus leaderboard columns, sorted by the records API; the stage tab sorts its top 100 in the browser. */
export const RECORD_SORT_FIELDS = ['rank', 'player', 'time', 'speed', 'wrDiff', 'date'] as const;
export type RecordSortField = (typeof RECORD_SORT_FIELDS)[number];

export const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME || 'SurfStats';
/** Homepage `<title>` and H1. */
export const SITE_TITLE = process.env.NEXT_PUBLIC_SITE_TITLE || 'SurfStats - CS:GO Surf Community';
export const SITE_DESCRIPTION =
  process.env.NEXT_PUBLIC_SITE_DESCRIPTION ||
  'Statistics, leaderboards, and server information for our CS:GO surf community.';

/** Whether a map is staged rather than linear; client-safe so the map page's tabs match the server.
 * `stages` is `COUNT(*) + 1` over stage zones (linear 0, staged >= 2, never 1); route every check
 * through here so a query change can't split the filter from the badge. */
export function isStagedMap(metadata: { stages: number }): boolean {
  return metadata.stages > 1;
}

interface RelatedMapFields {
  mapname: string;
  tier: number;
  stages: number;
  checkpoints: number;
  bonuses: number;
  wr_time: number | null;
  mappersteam: string | null;
}

/** Tier, then linear before staged, stage (or checkpoint) count, bonuses, WR time. */
function bySimilarity(a: RelatedMapFields, b: RelatedMapFields): number {
  const staged = isStagedMap(a);
  return a.tier - b.tier
    || Number(staged) - Number(isStagedMap(b))
    || (staged ? a.stages - b.stages : a.checkpoints - b.checkpoints)
    || a.bonuses - b.bonuses
    || (a.wr_time ?? Infinity) - (b.wr_time ?? Infinity) // NaN when both null: falls through
    || a.mapname.localeCompare(b.mapname);
}

/** The 6 maps nearest `map` in the similarity order, overall and by its mapper (grouped by Steam ID:
 * placeholder mappers have none). The window shifts at the ends, so every map is listed by its neighbours. */
export function relatedMaps<T extends RelatedMapFields>(all: readonly T[], map: RelatedMapFields): { similar: T[]; sameMapper: T[] } {
  const sorted = [...all].sort(bySimilarity);
  const around = (group: T[]): T[] => {
    const i = group.findIndex((m) => m.mapname === map.mapname);
    const start = Math.min(Math.max(i - 3, 0), Math.max(group.length - 7, 0));
    return group.slice(start, start + 7).filter((m) => m.mapname !== map.mapname).slice(0, 6);
  };
  return {
    similar: around(sorted),
    sameMapper: map.mappersteam ? around(sorted.filter((m) => m.mappersteam === map.mappersteam)) : [],
  };
}

const bareMapName = (name: string): string => name.toLowerCase().replace(/^surf_/, '');

/** How well a map name answers a search: 0 exact, 1 prefix, 2 contains, null no match. The `surf_`
 * prefix is optional and a space counts as `_`, so "beginner" and "surf beginner" both find surf_beginner. */
export function matchMapName(mapname: string, query: string): 0 | 1 | 2 | null {
  const name = mapname.toLowerCase();
  const needle = query.toLowerCase().replaceAll(' ', '_');
  if (!name.includes(needle)) return null;
  if (bareMapName(name) === bareMapName(needle)) return 0;
  return name.startsWith(needle) || bareMapName(name).startsWith(needle) ? 1 : 2;
}

/** Whether a search is after a map, so maps list before players. */
export function isMapQuery(query: string): boolean {
  return /^surf[ _]/i.test(query);
}

/** Edits (insert, delete, replace) between two map names, ignoring case and the `surf_` prefix. */
export function mapNameDistance(a: string, b: string): number {
  const from = bareMapName(a);
  const to = bareMapName(b);
  let row = Array.from({ length: to.length + 1 }, (_, i) => i);
  for (let i = 1; i <= from.length; i++) {
    const next = [i];
    for (let j = 1; j <= to.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (from[i - 1] === to[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[to.length];
}

export const MAP_SORTS = ['name', 'completions', 'tier'] as const;
export type MapSort = (typeof MAP_SORTS)[number];

/** Maps list order: A to Z, most completed first, or easiest tier first (most completed within one). */
export function compareMaps(sort: MapSort) {
  interface Fields { mapname: string; tier: number; completions: number }
  return (a: Fields, b: Fields): number =>
    (sort === 'tier' ? a.tier - b.tier : 0) ||
    (sort === 'name' ? 0 : b.completions - a.completions) ||
    a.mapname.localeCompare(b.mapname);
}

/** Shortest search that reaches the DB. It counts the sanitized query, so `ab'` gets empty results,
 * not an error. */
export const MIN_SEARCH_LENGTH = 3;

/** Parse a URL page/index param: NaN returns `fallback`, anything else clamps to `[min, max]`,
 * so `?page=abc`, `-5` or huge values never become NaN or negative offsets. */
export function parseIntParam(
  value: string | null | undefined,
  { fallback = 1, min = 1, max = Number.MAX_SAFE_INTEGER }: { fallback?: number; min?: number; max?: number } = {}
): number {
  const n = parseInt(value ?? String(fallback), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Sorted copy (input not mutated). `comparator` gives ascending order and is negated for `desc`,
 * so call sites only supply the field comparison. */
export function sortRecords<T>(
  records: readonly T[],
  direction: SortDirection,
  comparator: (a: T, b: T) => number
): T[] {
  const sorted = [...records];
  sorted.sort((a, b) => (direction === 'asc' ? comparator(a, b) : -comparator(a, b)));
  return sorted;
}

/** Case-insensitive substring match of a raw (not lowercased) query against any field. */
export function matchesQuery(query: string, ...fields: string[]): boolean {
  const q = query.toLowerCase();
  return fields.some((field) => field.toLowerCase().includes(q));
}

/** Total time on server as `Xd Yh Zm`, e.g. `5d 3h 20m` (days omitted when 0). */
export function formatPlaytime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  
  const parts: string[] = [];
  if (days > 0) parts.push(`${days.toLocaleString()}d`);
  parts.push(`${hours.toLocaleString()}h`);
  parts.push(`${minutes}m`);
  
  return parts.join(' ');
}

/** Seconds as `Xh Ym`, e.g. `125h 30m`, for the playtime toggle. */
export function formatPlaytimeToggle(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  return `${hours.toLocaleString()}h ${minutes}m`;
}

const DEFAULT_MAP_IMAGES_URL = 'https://image.gametracker.com/images/maps/160x120/csgo/';

/** Map-thumbnail base URL: `MAP_IMAGES_URL`, else the default CDN. The env var is server only,
 * so client callers always get the default. */
export function getMapImagesUrl(): string {
  return process.env.MAP_IMAGES_URL || DEFAULT_MAP_IMAGES_URL;
}

/** Build `${baseUrl}${map}.jpg`, replacing characters outside `mapNameSchema`'s charset with `_`
 * so every call site builds the same well-formed URL. */
export function mapImageUrl(baseUrl: string, map: string | null | undefined): string {
  const safeMap = (map ?? '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${baseUrl}${safeMap}.jpg`;
}

/** Charset and length a map name needs for a map page; `mapNameSchema` enforces the same. */
export const MAP_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const MAP_NAME_MAX_LENGTH = 128;

/** Whether a live server's map is a surf map with a map page; other servers' maps (KZ, Bhop) have none.
 * The name comes from the game server, so it must also pass the map-name rules before it becomes a link. */
export function isSurfMap(map: string | null | undefined): map is `surf_${string}` {
  return !!map && map.startsWith('surf_') && map.length <= MAP_NAME_MAX_LENGTH && MAP_NAME_PATTERN.test(map);
}
/** Up to two initials for an avatar placeholder: the first letter or digit of the name's first two
 * words, uppercased; `?` when there is none. */
export function nameInitials(name: string | null | undefined): string {
  const initials = (name ?? '')
    .split(/\s+/)
    .map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? '')
    .filter(Boolean)
    .slice(0, 2)
    .join('');
  return initials.toUpperCase() || '?';
}
