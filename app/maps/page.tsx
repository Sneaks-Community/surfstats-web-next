import Link from '@/components/Link';
import { Map as MapIcon, Layers, Target, Users, Flag } from 'lucide-react';
import { Suspense } from 'react';
import MapImage from '@/components/MapImage';
import MapFilters from '@/components/MapFilters';
import MapsGridSkeleton from '@/components/MapsGridSkeleton';
import { SkeletonScreen } from '@/components/Skeleton';
import { NavigationPendingProvider, PendingContent } from '@/components/NavigationPending';
import TierBadge from '@/components/TierBadge';
import { mapImageUrl, getMapImagesUrl, parseIntParam, isStagedMap, matchMapName, compareMaps, MAP_SORTS, ITEMS_PER_PAGE } from '@/lib/utils';
import Pagination from '@/components/Pagination';
import type { MapMetadata } from '@/lib/map-cache';
import { getAllMapMetadataFromCache, getTierDistributionFromCache } from '@/lib/map-cache';
import { validateSearchQuery } from '@/lib/validators';
import type { Metadata } from 'next';

// Filtered views are robots-blocked, so only the page number reaches a crawler's canonical.
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }): Promise<Metadata> {
  const { page } = await searchParams;
  const n = parseIntParam(Array.isArray(page) ? page[0] : page);
  return {
    title: 'Maps',
    alternates: { canonical: n > 1 ? `/maps?page=${n}` : '/maps' },
  };
}

export default async function MapsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    page?: string | string[];
    type?: string | string[];
    tiers?: string | string[];
    mapper?: string | string[];
    bonuses?: string | string[];
    sort?: string | string[];
  }>;
}) {
  const params = await searchParams;
  // First value of a possibly repeated search param.
  const getParam = (value: string | string[] | undefined, defaultValue = ''): string => {
    if (Array.isArray(value)) return value[0] || defaultValue;
    return value || defaultValue;
  };

  // Every value of a possibly repeated param, for multi-selects like tiers.
  const getParamArray = (value: string | string[] | undefined): string[] => {
    if (Array.isArray(value)) return value;
    if (value) return [value];
    return [];
  };

  const q = validateSearchQuery(getParam(params.q));
  const requestedPage = parseIntParam(getParam(params.page, '1'));
  const type = getParam(params.type, 'all');
  // Tiers arrive comma-separated, as repeated params, or both.
  const tiersParams = getParamArray(params.tiers);
  const tiers = tiersParams.flatMap(t => t.split(',').map(tier => parseInt(tier.trim(), 10)).filter(tier => !isNaN(tier)));
  const mapper = getParam(params.mapper);
  const bonuses = getParam(params.bonuses, 'all');
  const sort = MAP_SORTS.find((s) => s === getParam(params.sort)) ?? 'name';

  const allMetadata = await getAllMapMetadataFromCache();

  const filteredMaps: MapMetadata[] = [];
  for (const metadata of allMetadata.values()) {
    if (q && matchMapName(metadata.mapname, q) === null) continue;

    if (type === 'linear' && isStagedMap(metadata)) continue;
    if (type === 'staged' && !isStagedMap(metadata)) continue;

    if (tiers.length > 0 && !tiers.includes(metadata.tier)) continue;

    if (mapper && !metadata.mapper.toLowerCase().includes(mapper.toLowerCase())) continue;

    if (bonuses !== 'all') {
      if (bonuses === '0' && metadata.bonuses !== 0) continue;
      if (bonuses === '4+' && metadata.bonuses < 4) continue;
      if (!['0', '4+'].includes(bonuses) && parseInt(bonuses, 10) !== metadata.bonuses) continue;
    }

    filteredMaps.push(metadata);
  }

  filteredMaps.sort(compareMaps(sort));

  // The filtered set is in memory, so clamp to the real page count: an out-of-range `?page=`
  // shows the last page, not an empty grid.
  const total = filteredMaps.length;
  const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * ITEMS_PER_PAGE;
  const paginatedMaps = filteredMaps.slice(offset, offset + ITEMS_PER_PAGE);

  const tierDistribution = await getTierDistributionFromCache();
  const filterOptions = {
    tiers: Array.from(tierDistribution.entries())
      .map(([tier, count]) => ({ tier, count }))
      .sort((a, b) => a.tier - b.tier),
  };

  const mapImagesUrl = getMapImagesUrl();

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-text">Maps</h1>
            <p className="text-text-muted">
              {total === allMetadata.size
                ? `Browse ${total.toLocaleString()} surf maps`
                : `${total.toLocaleString()} of ${allMetadata.size.toLocaleString()} surf maps ${total === 1 ? 'matches' : 'match'}`}
            </p>
          </div>
        </div>

        <Suspense fallback={<div className="bg-surface border border-border rounded-xl p-4 h-32 animate-pulse" />}>
          <MapFilters tierOptions={filterOptions.tiers} />
        </Suspense>
      </div>

      {/* Pagination navigates through the provider, which shows the skeleton
          instantly. loading.tsx only covers the initial route load. */}
      <NavigationPendingProvider>
        <PendingContent className="space-y-6" fallback={<SkeletonScreen label="Loading maps..."><MapsGridSkeleton count={paginatedMaps.length || ITEMS_PER_PAGE} /></SkeletonScreen>}>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {paginatedMaps.map((map, i) => (
              <Link href={`/maps/${map.mapname}`} key={map.mapname} className="group block bg-surface border border-border rounded-xl overflow-hidden hover:border-primary/50 transition-colors">
                <div className="relative aspect-video bg-surface-hover w-full overflow-hidden">
                  <MapImage
                    src={mapImageUrl(mapImagesUrl, map.mapname)}
                    alt={map.mapname}
                    unoptimized
                    fill
                    loading={i < 4 ? 'eager' : undefined} // first row: the LCP image
                    className="object-cover group-hover:scale-105 transition-transform duration-300"
                    referrerPolicy="no-referrer"
                  />
                  {/* Dark at the bottom so the white name reads over bright, dark and missing images. */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/50 via-50% to-transparent" />
                  <div className="absolute bottom-2 left-3 right-3">
                    <h2 className="text-lg font-bold text-white truncate drop-shadow-lg">{map.mapname}</h2>
                    <TierBadge tier={map.tier} variant="image" className="mt-1" />
                  </div>
                <div className="absolute top-2 right-2 flex items-center gap-3 px-2 py-1 bg-black/50 backdrop-blur-sm rounded-md text-xs text-white">
                  <span className="flex items-center gap-1">
                    <Users className="h-3 w-3" />
                    {map.completions.toLocaleString()}
                  </span>
                  <span className="flex items-center gap-1">
                    <Target className="h-3 w-3" />
                    {map.bonuses || 0}
                  </span>
                  <span className="flex items-center gap-1">
                    {isStagedMap(map) ? (
                      <>
                        <Layers className="h-3 w-3" />
                        {map.stages}
                      </>
                    ) : map.checkpoints > 0 ? (
                      <>
                        <Flag className="h-3 w-3" />
                        {map.checkpoints}
                      </>
                    ) : (
                      'Linear'
                    )}
                  </span>
                </div>
                </div>
              </Link>
            ))}
          </div>

          {paginatedMaps.length === 0 && (
            <div className="text-center py-12 bg-surface border border-border rounded-xl">
              <MapIcon className="h-12 w-12 text-text-placeholder mx-auto mb-4" />
              <h2 className="text-lg font-medium text-text">No maps found</h2>
              <p className="text-text-muted mt-1">Try adjusting your search or filters.</p>
            </div>
          )}

          {totalPages > 1 && (
            <Pagination
              currentPage={page}
              totalPages={totalPages}
              baseUrl="/maps"
              queryParams={{
                ...(q && { q }),
                ...(type !== 'all' && { type }),
                ...(tiers.length > 0 && { tiers: tiers.join(',') }),
                ...(mapper && { mapper }),
                ...(bonuses !== 'all' && { bonuses }),
                ...(sort !== 'name' && { sort }),
              }}
            />
          )}
        </PendingContent>
      </NavigationPendingProvider>
    </div>
  );
}
