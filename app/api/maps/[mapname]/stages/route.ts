import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { validateSearchQuery } from '@/lib/validators';
import { resolveMapnameParam, parsePageParam, apiError, SEARCH_CACHE_CONTROL, RECORDS_CACHE_CONTROL } from '@/lib/api-utils';
import { MIN_SEARCH_LENGTH, parseIntParam, RECORDS_PAGE_SIZE } from '@/lib/utils';
import { getStageRecordsFromCache, searchStageRecordsFromCache } from '@/lib/map-records-cache';
import { getStagesByMapFromCache } from '@/lib/registry-cache';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mapname: string }> }
) {
  const { mapname } = await params;
  const validMapname = resolveMapnameParam(mapname);
  if (validMapname instanceof NextResponse) return validMapname;

  const searchParams = request.nextUrl.searchParams;
  const stage = parseIntParam(searchParams.get('stage'), { fallback: 1, min: 1 });
  const rawQuery = searchParams.get('q');

  try {
    // The registry lists only stages with records; reject others before any stage query.
    const stageExists = (await getStagesByMapFromCache(validMapname)).includes(stage);

    // Search mode: every match (up to 100), with true global ranks.
    if (rawQuery !== null) {
      const query = validateSearchQuery(rawQuery);
      if (query.length < MIN_SEARCH_LENGTH || !stageExists) {
        return NextResponse.json({ stages: [], total: 0 }, { headers: { 'Cache-Control': SEARCH_CACHE_CONTROL } });
      }
      const { stages } = await searchStageRecordsFromCache(validMapname, stage, query);
      return NextResponse.json({ stages, total: stages.length }, {
        headers: { 'Cache-Control': SEARCH_CACHE_CONTROL },
      });
    }

    const page = parsePageParam(searchParams);
    const pageSize = RECORDS_PAGE_SIZE;

    if (!stageExists) {
      return NextResponse.json({
        stages: [],
        pagination: { stage, page, pageSize, offset: (page - 1) * pageSize, total: 0, totalPages: 0 },
      }, {
        headers: { 'Cache-Control': RECORDS_CACHE_CONTROL },
      });
    }

    const data = await getStageRecordsFromCache(validMapname, stage, page, pageSize);

    return NextResponse.json(data, {
      headers: { 'Cache-Control': RECORDS_CACHE_CONTROL },
    });
  } catch (error: unknown) {
    return rawQuery === null
      ? apiError(`[API] Failed to fetch stage records for ${validMapname}`, error, 'Failed to fetch stage records')
      : apiError(`[API] Stage search failed for ${validMapname}`, error, 'Search failed');
  }
}
