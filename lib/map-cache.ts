import 'server-only';
import pool from '@/lib/db';
import type { RowDataPacket } from 'mysql2';
import logger from '@/lib/logger';
import { cachedFetch, type RefreshOptions } from './cached-fetch';
import { cacheSetMany } from './valkey-cache';
import { mapKey } from './cache-keys';
import { getErrorCode, getErrorMessage } from './errors';
import { compareMaps, mapNameDistance, matchMapName } from './utils';
import { validateMapName, type SearchQuery } from './validators';

export interface MapMetadata {
  mapname: string;
  tier: number;
  mapper: string;
  mappersteam: string | null;
  bonuses: number;
  stages: number;
  checkpoints: number;
  completions: number;
  wr_time: number | null;
  wr_holder: string | null;
  wr_holder_steamid: string | null;
  wr_date: string | null;
}

/** Every map's metadata in one query, JOINing pre-aggregated subqueries instead of correlated ones. */
async function fetchAllMapMetadata(): Promise<Map<string, MapMetadata>> {
  const startTime = Date.now();

  try {
    logger.debug('[MapCache] Fetching all map metadata from database...');

    const [rows] = await pool.query<RowDataPacket[]>(`
      SELECT
        m.mapname,
        m.tier,
        m.mapper,
        m.mappersteam,
        COALESCE(pt_cnt.completions, 0) as completions,
        COALESCE(b_cnt.bonus_count, 0) as bonuses,
        COALESCE(s_cnt.stage_count, 0) as stages,
        COALESCE(c_cnt.checkpoint_count, 0) as checkpoints,
        wr.min_runtime as wr_time,
        wr_holder.name as wr_holder,
        wr_holder.steamid as wr_holder_steamid,
        wr_holder.date as wr_date
      FROM ck_maptier m
      LEFT JOIN (
        SELECT mapname, COUNT(*) as completions
        FROM ck_playertimes
        GROUP BY mapname
      ) pt_cnt ON m.mapname = pt_cnt.mapname
      LEFT JOIN (
        SELECT mapname, COUNT(DISTINCT zonegroup) as bonus_count
        FROM ck_zones
        WHERE zonegroup > 0
        GROUP BY mapname
      ) b_cnt ON m.mapname = b_cnt.mapname
      LEFT JOIN (
        SELECT mapname, COUNT(*) + 1 as stage_count
        FROM ck_zones
        WHERE zonetype = 3
        GROUP BY mapname
      ) s_cnt ON m.mapname = s_cnt.mapname
      LEFT JOIN (
        SELECT mapname, COUNT(*) as checkpoint_count
        FROM ck_zones
        WHERE zonetype = 4
        GROUP BY mapname
      ) c_cnt ON m.mapname = c_cnt.mapname
      -- MIN() + self-join, NOT ROW_NUMBER(): MIN is a loose index scan (~862 entries), the
      -- window a full sort of ck_playertimes' 1.6M rows (100ms vs >300s).
      LEFT JOIN (
        SELECT mapname, MIN(runtimepro) as min_runtime
        FROM ck_playertimes
        GROUP BY mapname
      ) wr ON m.mapname = wr.mapname
      LEFT JOIN ck_playertimes wr_holder
        ON wr.mapname = wr_holder.mapname
        AND wr.min_runtime = wr_holder.runtimepro
      -- Untiered maps and tiers outside 1-10 are excluded app-wide.
      WHERE pt_cnt.completions > 0 AND m.tier BETWEEN 1 AND 10
      -- One row per tied WR holder; the sort fixes which one the loop below keeps.
      -- Cheap: it orders the ~1038 joined rows, not the base table.
      ORDER BY m.mapname ASC, wr_holder.date ASC, wr_holder.steamid ASC
    `);
    
    const metadataMap = new Map<string, MapMetadata>();
    
    for (const row of rows) {
      // First row per map wins: a tied WR goes to the earliest run, then the lowest steamid,
      // rather than whichever row MySQL returned last.
      if (metadataMap.has(row.mapname)) continue;

      metadataMap.set(row.mapname, {
        mapname: row.mapname,
        tier: row.tier,
        mapper: row.mapper ?? '', // the column is nullable; callers treat mapper as a string
        mappersteam: row.mappersteam,
        bonuses: row.bonuses || 0,
        stages: row.stages || 0,
        checkpoints: row.checkpoints || 0,
        completions: row.completions || 0,
        wr_time: row.wr_time,
        wr_holder: row.wr_holder,
        wr_holder_steamid: row.wr_holder_steamid,
        wr_date: row.wr_date,
      });
    }
    
    const duration = Date.now() - startTime;
    logger.debug(`[MapCache] Fetched ${metadataMap.size} maps in ${duration}ms`);
    
    return metadataMap;
  } catch (error: unknown) {
    const duration = Date.now() - startTime;
    logger.error(`[MapCache] Failed to fetch map metadata after ${duration}ms`);
    logger.error(`[MapCache] Error: ${getErrorMessage(error)}`);
    throw error;
  }
}

// Progress-bar totals, counted from the cached metadata blob instead of rerunning the join: the two
// never disagree, the join runs once per its TTL, and being derived it needs no nested lock.
async function getTotals(): Promise<{
  totalMaps: number;
  totalBonuses: number;
  totalStages: number;
}> {
  const allMetadata = await getAllMapMetadataFromCache();

  let totalBonuses = 0;
  let totalStages = 0;
  
  for (const map of allMetadata.values()) {
    totalBonuses += map.bonuses || 0;
    totalStages += map.stages || 0;
  }
  
  return {
    totalMaps: allMetadata.size,
    totalBonuses,
    totalStages,
  };
}

const MAP_METADATA_KEY = 'surfstats:map:metadata';
const MAP_METADATA_TTL = 5400; // 3x the 30min refresh

const TOTALS_KEY = 'surfstats:totals:data';
const TOTALS_TTL = 900; // 3x the 5min totals refresh

/** Stored as a plain object for JSON serialization, rehydrated on read. */
export async function getAllMapMetadataFromCache({ force }: RefreshOptions = {}): Promise<Map<string, MapMetadata>> {
  const stored = await cachedFetch(
    MAP_METADATA_KEY,
    MAP_METADATA_TTL,
    async () => {
      const metadata = await fetchAllMapMetadata();
      // Same rows as the blob, so a map's own key never lags the maps list.
      await cacheSetMany(
        Array.from(metadata.values(), (map) => ({ key: mapKey(map.mapname, 'metadata'), value: map })),
        MAP_METADATA_TTL
      );
      return Object.fromEntries(metadata);
    },
    { lock: true, force }
  );

  return new Map(Object.entries(stored));
}

/** Namespaced: unsuffixed, a map called `metadata` would collide with the full blob. */
export async function getMapMetadataFromCache(mapname: string): Promise<MapMetadata | null> {
  const validMapname = validateMapName(mapname);
  if (!validMapname) return null;

  return cachedFetch(
    mapKey(validMapname, 'metadata'),
    MAP_METADATA_TTL,
    async () => (await getAllMapMetadataFromCache()).get(validMapname) ?? null
  );
}

/** The stored spelling of a map whose name differs only in case, or null. Scans the cached
 * all-maps blob, so an unknown name never reaches the DB. */
export async function findMapNameIgnoringCase(mapname: string): Promise<string | null> {
  const lower = mapname.toLowerCase();
  for (const name of (await getAllMapMetadataFromCache()).keys()) {
    if (name.toLowerCase() === lower) return name;
  }
  return null;
}

export async function getTierDistributionFromCache({ force }: RefreshOptions = {}): Promise<Map<number, number>> {
  const stored = await cachedFetch(
    `${MAP_METADATA_KEY}:tier_distribution`,
    MAP_METADATA_TTL,
    async () => {
      // Derived from the cached blob, not the DB, so there's no nested lock.
      const metadata = await getAllMapMetadataFromCache();
      const distribution: Record<number, number> = {};
      for (const map of metadata.values()) {
        distribution[map.tier] = (distribution[map.tier] || 0) + 1;
      }
      return distribution;
    },
    { force }
  );

  return new Map(Object.entries(stored).map(([k, v]) => [Number(k), v]));
}

export async function getTotalsFromCache({ force }: RefreshOptions = {}): Promise<{
  totalMaps: number;
  totalBonuses: number;
  totalStages: number;
}> {
  return cachedFetch(TOTALS_KEY, TOTALS_TTL, getTotals, {
    force,
    onError: (error) => {
      logger.error(`[TotalsCache] Failed to fetch totals: ${getErrorMessage(error)} (code: ${getErrorCode(error)})`);
      throw error;
    },
  });
}

type MapName = Pick<MapMetadata, 'mapname' | 'tier'>;

/** The `limit` lowest-scoring maps, most completed first among equals; a null score leaves a map out. */
async function bestMaps(score: (mapname: string) => number | null, limit: number): Promise<MapName[]> {
  const byCompletions = compareMaps('completions');
  return Array.from((await getAllMapMetadataFromCache()).values(), (map) => ({ map, score: score(map.mapname) }))
    .filter((entry): entry is { map: MapMetadata; score: number } => entry.score !== null)
    .sort((a, b) => a.score - b.score || byCompletions(a.map, b.map))
    .slice(0, limit)
    .map(({ map }) => ({ mapname: map.mapname, tier: map.tier }));
}

/** Maps whose name contains `query`: exact, then prefix, then the rest, most completed first. */
export async function searchMaps(query: SearchQuery, limit: number): Promise<MapName[]> {
  return bestMaps((mapname) => matchMapName(mapname, query), limit);
}

/** Maps a missing `mapname` may have meant: names containing it, then those within a third of its length in edits. */
export async function closestMaps(mapname: string, limit: number): Promise<MapName[]> {
  const maxEdits = Math.ceil(mapname.replace(/^surf_/i, '').length / 3);
  return bestMaps((name) => {
    if (matchMapName(name, mapname) !== null) return 0;
    const edits = mapNameDistance(name, mapname);
    return edits <= maxEdits ? edits : null;
  }, limit);
}
