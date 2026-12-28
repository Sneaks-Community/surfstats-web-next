import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { validateRecordSort, validateSearchQuery } from '@/lib/validators';
import { resolveMapnameParam, parsePageParam, apiError, SEARCH_CACHE_CONTROL, RECORDS_CACHE_CONTROL } from '@/lib/api-utils';
import { ITEMS_PER_PAGE, MIN_SEARCH_LENGTH, parseIntParam } from '@/lib/utils';
import { getBonusRecordsFromCache, searchBonusRecordsFromCache, getRecordCountsFromCache } from '@/lib/map-records-cache';
import { getBonusGroupsByMapFromCache } from '@/lib/registry-cache';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mapname: string }> }
) {
  const { mapname } = await params;
  const validMapname = resolveMapnameParam(mapname);
  if (validMapname instanceof NextResponse) return validMapname;

  const searchParams = request.nextUrl.searchParams;
  const bonus = parseIntParam(searchParams.get('bonus'), { fallback: 1, min: 1 });
  const rawQuery = searchParams.get('q');
  const sort = validateRecordSort(searchParams.get('sort'), searchParams.get('dir'));
  if (!sort) return NextResponse.json({ error: 'Invalid sort' }, { status: 400 });

  try {
    // Reject bonus zones that don't exist for this map before any heavy query.
    const bonusExists = (await getBonusGroupsByMapFromCache(validMapname)).includes(bonus);

    // Search mode: every match (up to 100) in this bonus.
    if (rawQuery !== null) {
      const query = validateSearchQuery(rawQuery);
      if (query.length < MIN_SEARCH_LENGTH || !bonusExists) {
        return NextResponse.json({ records: [], total: 0 }, { headers: { 'Cache-Control': SEARCH_CACHE_CONTROL } });
      }

      const { records } = await searchBonusRecordsFromCache(validMapname, bonus, query);
      return NextResponse.json({ records, total: records.length }, {
        headers: { 'Cache-Control': SEARCH_CACHE_CONTROL },
      });
    }

    const page = parsePageParam(searchParams);
    const pageSize = ITEMS_PER_PAGE;

    if (!bonusExists) {
      return NextResponse.json({
        bonuses: [],
        pagination: { bonus, page, pageSize, offset: (page - 1) * pageSize, total: 0, totalPages: 0 },
      }, {
        headers: { 'Cache-Control': RECORDS_CACHE_CONTROL },
      });
    }

    // Clamp like records/route.ts to bound cache keys and OFFSET. The count spans every bonus, so
    // it can over-estimate but never truncate; the records tab warms its key (no new query shape).
    const { counts } = await getRecordCountsFromCache(validMapname);
    const totalPages = Math.max(1, Math.ceil(counts.bonusesTotal / pageSize));
    const data = await getBonusRecordsFromCache(validMapname, bonus, Math.min(page, totalPages), pageSize, sort);

    return NextResponse.json(data, {
      headers: { 'Cache-Control': RECORDS_CACHE_CONTROL },
    });
  } catch (error: unknown) {
    return rawQuery === null
      ? apiError(`[API] Failed to fetch bonus records for ${validMapname}`, error, 'Failed to fetch bonus records')
      : apiError(`[API] Bonus search failed for ${validMapname}`, error, 'Search failed');
  }
}
