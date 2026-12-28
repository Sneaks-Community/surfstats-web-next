import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { validateRecordSort, validateSearchQuery } from '@/lib/validators';
import { resolveMapnameParam, parsePageParam, apiError, SEARCH_CACHE_CONTROL, RECORDS_CACHE_CONTROL } from '@/lib/api-utils';
import { ITEMS_PER_PAGE, MIN_SEARCH_LENGTH } from '@/lib/utils';
import {
  getRecordCountsFromCache,
  getLeaderboardRecordsFromCache,
  searchLeaderboardRecordsFromCache,
} from '@/lib/map-records-cache';
import { getMapMetadataFromCache } from '@/lib/map-cache';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mapname: string }> }
) {
  const { mapname } = await params;
  const validMapname = resolveMapnameParam(mapname);
  if (validMapname instanceof NextResponse) return validMapname;

  const searchParams = request.nextUrl.searchParams;
  const rawQuery = searchParams.get('q');
  const sort = validateRecordSort(searchParams.get('sort'), searchParams.get('dir'));
  if (!sort) return NextResponse.json({ error: 'Invalid sort' }, { status: 400 });

  try {
    // Existence check on a key the map page warms for every real map; a miss writes nothing
    // (cachedFetch never caches null). The stage and bonus routes get this from the registry.
    if (!(await getMapMetadataFromCache(validMapname))) {
      return NextResponse.json({ error: 'Map not found' }, { status: 404 });
    }

    // Search mode: every match (up to 100), by rank.
    if (rawQuery !== null) {
      const query = validateSearchQuery(rawQuery);
      if (query.length < MIN_SEARCH_LENGTH) {
        return NextResponse.json({ records: [], total: 0 }, { headers: { 'Cache-Control': SEARCH_CACHE_CONTROL } });
      }

      const { records, wr_time } = await searchLeaderboardRecordsFromCache(validMapname, query);
      return NextResponse.json({ records, wr_time, total: records.length }, {
        headers: { 'Cache-Control': SEARCH_CACHE_CONTROL },
      });
    }

    const page = parsePageParam(searchParams);
    const pageSize = ITEMS_PER_PAGE;
    const { counts } = await getRecordCountsFromCache(validMapname);
    // Clamp page to the real page count: bounds cache keys and OFFSET size.
    const totalPages = Math.max(1, Math.ceil(counts.leaderboardTotal / pageSize));
    const clampedPage = Math.min(page, totalPages);
    const { records, wr_time } = await getLeaderboardRecordsFromCache(validMapname, clampedPage, pageSize, sort);

    return NextResponse.json({
      records,
      pagination: {
        page: clampedPage,
        pageSize,
        offset: (clampedPage - 1) * pageSize,
        total: counts.leaderboardTotal,
        totalPages,
      },
      wr_time,
    }, {
      headers: { 'Cache-Control': RECORDS_CACHE_CONTROL },
    });
  } catch (error: unknown) {
    return rawQuery === null
      ? apiError(`[API] Failed to fetch records for ${validMapname}`, error, 'Failed to fetch records')
      : apiError(`[API] Search failed for ${validMapname}`, error, 'Search failed');
  }
}
