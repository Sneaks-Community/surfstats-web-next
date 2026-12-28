import 'server-only';
import pool from '@/lib/db';
import type { RowDataPacket } from 'mysql2';
import logger from '@/lib/logger';
import { getPlayerCountFromCache } from '@/lib/registry-cache';
import type { SearchQuery } from './validators';
import { ITEMS_PER_PAGE } from './utils';
import { cachedFetch } from './cached-fetch';
import { cacheSetMany } from './valkey-cache';
import { getErrorCode, getErrorMessage } from './errors';
import { getEnv } from './env';
import { searchRows } from './search-query';

const { PLAYERS_LIST_WARM_PAGES, PLAYERS_LIST_WARM_INTERVAL_MS } = getEnv();

// Warmed pages: a safety net at 3x the refresher's interval. Others: short, as a miss costs under ~250ms.
const WARMED_PAGE_TTL = Math.ceil((3 * PLAYERS_LIST_WARM_INTERVAL_MS) / 1000);
const ON_DEMAND_PAGE_TTL = 300; // 5 minutes

/** `search` is the sanitized term; the default (no-search) listing passes `''`. */
function playersListKey(page: number, search: string): string {
  return `surfstats:players:list:${page}:${search}`;
}

export interface PlayerRank extends RowDataPacket {
  steamid: string;
  name: string;
  country: string;
  points: number;
  finishedmaps: number;
  lastseen: string;
  rank: number;
}

export interface PlayerSearchResult {
  steamid: string;
  name: string;
  points: number;
}

export interface PlayerNameResult {
  name: string;
}

export interface PlayersResult {
  players: PlayerRank[];
  total: number;
  totalPages: number;
}

/** Last players-list page, from the cached player count. Routes clamp `?page=` to it so an
 * out-of-range value can't mint a fresh cache key or a huge OFFSET. */
export async function getPlayerPageCeiling(): Promise<number> {
  const total = await getPlayerCountFromCache();
  return Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
}

// Global rank of each score: 1 + the players with more points, summed from per-score counts
// (~17k groups off the points index), so no window has to sort every player.
const RANKS_CTE = `ranks AS (
  SELECT points,
    1 + COALESCE(SUM(c) OVER (ORDER BY points DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS \`rank\`
  FROM (SELECT points, COUNT(*) AS c FROM ck_playerrank WHERE points > 0 GROUP BY points) grouped
)`;

// Full rows for the page's ids only. finishedmaps is the game server's column; a COUNT over
// ck_playertimes cost ~5.5s per uncached page.
const PAGE_ROWS = `
  SELECT p.steamid, p.name, p.country, p.points, p.finishedmaps, p.lastseen, r.\`rank\`
  FROM page
  JOIN ck_playerrank p ON p.steamid = page.steamid
  JOIN ranks r ON r.points = p.points
  ORDER BY p.points DESC, p.steamid DESC`;

const SEARCH_WHERE = 'points > 0 AND (name LIKE ? OR steamid LIKE ?)';

// Index entries a search page may walk before scanning just the matches is cheaper: measured on
// MySQL 8.4 and MariaDB 11.4/12.3 at ~1-1.6us per entry, against ~90ms plus a sort for the scan.
const MAX_INDEX_WALK = 100_000;

async function fetchPlayersInternal(
  page: number,
  sanitizedSearch: SearchQuery
): Promise<PlayersResult> {
  logger.debug(`[PlayerCache] Fetching players list (page: ${page}, search: "${sanitizedSearch || 'none'}")`);

  const limit = ITEMS_PER_PAGE;
  const result = (players: PlayerRank[], total: number): PlayersResult => {
    logger.debug(`[PlayerCache] Retrieved ${players.length} players (page ${page} of ${Math.ceil(total / limit)}, ${total} total)`);
    return { players, total, totalPages: Math.ceil(total / limit) };
  };

  // The page's ids come off the points index (steamid is its PK suffix), not from full rows.
  if (!sanitizedSearch) {
    const [rows] = await pool.query<PlayerRank[]>(
      `WITH page AS (
        SELECT steamid FROM ck_playerrank WHERE points > 0
        ORDER BY points DESC, steamid DESC LIMIT ? OFFSET ?
      ), ${RANKS_CTE} ${PAGE_ROWS}`,
      [limit, (page - 1) * limit]
    );
    return result(rows, await getPlayerCountFromCache());
  }

  const like = `%${sanitizedSearch}%`;
  const countRows = await searchRows(`SELECT COUNT(*) as total FROM ck_playerrank WHERE ${SEARCH_WHERE}`, [like, like]);
  const total = Number(countRows[0]?.total ?? 0);
  if (total === 0) return result([], 0);
  // A page past the last match gets the last one: callers bound `page` by the whole list only.
  const offset = (Math.min(page, Math.ceil(total / limit)) - 1) * limit;

  // Walking the index in rank order reads about ranked/total entries per match, so sparse matches
  // scan just the matches instead; the LIMIT keeps that subquery from being merged into a walk.
  const walk = ((offset + limit) * (await getPlayerCountFromCache())) / total;
  const pageIds = walk > MAX_INDEX_WALK
    ? `SELECT steamid FROM (SELECT steamid, points FROM ck_playerrank WHERE ${SEARCH_WHERE} LIMIT 18446744073709551615) matches`
    : `SELECT steamid FROM ck_playerrank WHERE ${SEARCH_WHERE}`;
  const [rows] = await pool.query<PlayerRank[]>(
    `WITH page AS (${pageIds} ORDER BY points DESC, steamid DESC LIMIT ? OFFSET ?), ${RANKS_CTE} ${PAGE_ROWS}`,
    [like, like, limit, offset]
  );
  return result(rows, total);
}

export async function getPlayersFromCache(
  page: number,
  search: SearchQuery
): Promise<{
  players: PlayerRank[];
  total: number;
  totalPages: number;
}> {
  // `search` is sanitized by its type; the page still needs bounding so a malformed value
  // can't spawn arbitrary distinct keys.
  const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;

  return cachedFetch(
    playersListKey(safePage, search),
    !search && safePage <= PLAYERS_LIST_WARM_PAGES ? WARMED_PAGE_TTL : ON_DEMAND_PAGE_TTL,
    () => fetchPlayersInternal(safePage, search),
    {
      lock: true,
      expensive: true,
      onError: (error) => {
        logger.error(`[PlayerCache] Failed to fetch players: ${getErrorMessage(error)} (code: ${getErrorCode(error)})`);
        throw error;
      },
    }
  );
}

/** Pre-fills the first `pageCount` no-search pages (run by the players-list refresher) so browsing
 * never runs the full-table rank query. One indexed top-k query, ranked in JS: exact RANK(), as
 * the slice starts at the top. */
export async function warmPlayersListCache(pageCount: number): Promise<void> {
  const pageSize = ITEMS_PER_PAGE;
  const k = Math.max(1, pageCount) * pageSize;

  // Same order as the read path, so tied players never repeat or vanish across pages; steamid DESC,
  // not ASC, so a backward scan of the points index (PK as its suffix) serves it without a sort.
  const [rows] = await pool.query<PlayerRank[]>(
    `SELECT steamid, name, country, points, finishedmaps, lastseen
     FROM ck_playerrank
     WHERE points > 0
     ORDER BY points DESC, steamid DESC
     LIMIT ?`,
    [k]
  );

  // Ties share a rank; the next distinct value jumps to its position.
  let rank = 0;
  let prevPoints: number | null = null;
  const ranked: PlayerRank[] = rows.map((row, i) => {
    if (row.points !== prevPoints) {
      rank = i + 1;
      prevPoints = row.points;
    }
    return { ...row, rank };
  });

  const total = await getPlayerCountFromCache();
  const totalPages = Math.ceil(total / pageSize);

  // Same key builder as the read path, so the warmed key can't drift.
  const pages = Array.from({ length: Math.ceil(ranked.length / pageSize) }, (_, i) => ({
    key: playersListKey(i + 1, ''),
    value: { players: ranked.slice(i * pageSize, (i + 1) * pageSize), total, totalPages },
  }));
  await cacheSetMany(pages, WARMED_PAGE_TTL);

  logger.debug(`[PlayerCache] Warmed ${pages.length} players-list page(s) from top ${ranked.length} players`);
}

async function searchPlayersInternal(sanitizedQuery: string): Promise<PlayerSearchResult[]> {
  // An empty term would be `LIKE '%%'`, a full scan matching every row. Callers bound the
  // length; this backstops them.
  if (!sanitizedQuery) {
    logger.debug('[PlayerCache] Empty search query after sanitization, skipping query');
    return [];
  }

  logger.debug(`[PlayerCache] Searching players for: "${sanitizedQuery}"`);

  const rows = await searchRows(`
    SELECT steamid, name, points
    FROM ck_playerrank
    WHERE points > 0 AND (name LIKE ? OR steamid LIKE ?)
    ORDER BY points DESC, steamid DESC
    LIMIT 10
  `, [`%${sanitizedQuery}%`, `%${sanitizedQuery}%`]);

  return rows.map(row => ({
    steamid: row.steamid,
    name: row.name,
    points: row.points
  }));
}

const PLAYER_SEARCH_KEY = 'surfstats:players:search';
const PLAYER_SEARCH_TTL = 300; // 5 minutes

/** Search-page lookup by name or SteamID. */
export async function searchPlayersFromCache(query: SearchQuery): Promise<PlayerSearchResult[]> {
  // Lowercasing keeps the schema's guarantees, so the key is still sanitized.
  const normalizedQuery = query.toLowerCase();
  const cacheKey = `${PLAYER_SEARCH_KEY}:${normalizedQuery}`;

  return cachedFetch(
    cacheKey,
    PLAYER_SEARCH_TTL,
    () => searchPlayersInternal(normalizedQuery),
    {
      lock: true,
      expensive: true,
      onError: (error) => {
        logger.error(`[PlayerCache] Failed to search players: ${getErrorMessage(error)} (code: ${getErrorCode(error)})`);
        throw error;
      },
    }
  );
}

/** An unknown SteamID gets an empty name, cached for {@link PLAYER_NAME_MISS_TTL}. */
async function getPlayerNameInternal(steamid: string): Promise<PlayerNameResult> {
  logger.debug(`[PlayerCache] Fetching player name for: ${steamid}`);

  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT name FROM ck_playerrank WHERE steamid = ?',
    [steamid]
  );

  if (rows.length === 0) {
    logger.warn(`[PlayerCache] No player found with SteamID: ${steamid}`);
    return { name: '' };
  }

  return { name: rows[0].name };
}

const PLAYER_NAME_KEY = 'surfstats:player:name';
const PLAYER_NAME_TTL = 86400; // 24 hours
// Short, so a profile opened before the player first joined gets its title within minutes.
const PLAYER_NAME_MISS_TTL = 300;

/** The name for the profile page's metadata; an empty name means no such player. */
export async function getPlayerNameFromCache(steamid: string): Promise<{ name: string }> {
  const cacheKey = `${PLAYER_NAME_KEY}:${steamid}`;
  const ttl = ({ name }: { name: string }) => (name ? PLAYER_NAME_TTL : PLAYER_NAME_MISS_TTL);

  return cachedFetch(cacheKey, ttl, () => getPlayerNameInternal(steamid), {
    onError: (error) => {
      logger.error(`[PlayerCache] Failed to fetch player name for ${steamid}: ${getErrorMessage(error)} (code: ${getErrorCode(error)})`);
      throw error;
    },
  });
}
