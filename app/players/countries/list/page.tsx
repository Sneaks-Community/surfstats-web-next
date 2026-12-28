import Link from '@/components/Link';
import { ArrowLeft } from 'lucide-react';
import { getCountriesRankingFromCache, sortCountries } from '@/lib/country-cache';
import type { CountrySortKey } from '@/lib/country-cache';
import { getPrimaryCountryName } from '@/lib/countries';
import { getPlayerCountFromCache } from '@/lib/registry-cache';
import CountryBadge from '@/components/CountryBadge';
import RankMedal from '@/components/RankMedal';
import Pagination from '@/components/Pagination';
import SortableTableHeader from '@/components/SortableTableHeader';
import CountriesTableSkeleton from '@/components/CountriesTableSkeleton';
import { SkeletonScreen } from '@/components/Skeleton';
import { NavigationPendingProvider, PendingContent } from '@/components/NavigationPending';
import { ITEMS_PER_PAGE, parseIntParam, type SortDirection } from '@/lib/utils';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'All Countries - Players',
  description: 'Full country rankings based on total player points',
  alternates: { canonical: '/players/countries/list' },
};

const BASE_URL = '/players/countries/list';

export default async function CountriesListPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string; order?: string; page?: string }>;
}) {
  const params = await searchParams;

  const sort = (typeof params.sort === 'string' ? params.sort : undefined) as CountrySortKey | undefined || 'points';
  const order = (typeof params.order === 'string' ? params.order : undefined) as SortDirection | undefined || 'desc';

  const validSortColumns: CountrySortKey[] = ['rank', 'country', 'points', 'players'];
  const validatedSort = validSortColumns.includes(sort) ? sort : 'points';

  const validatedOrder: SortDirection = order === 'asc' ? 'asc' : 'desc';

  // Both reads are fixed cache keys, so an out-of-range `?page=` mints none; clamp to the ranking.
  const [ranking, playerCount] = await Promise.all([
    getCountriesRankingFromCache(),
    getPlayerCountFromCache(),
  ]);

  const sorted = sortCountries(ranking, validatedSort, validatedOrder);
  const totalPages = Math.max(1, Math.ceil(sorted.length / ITEMS_PER_PAGE));
  const page = parseIntParam(params.page, { max: totalPages });
  const offset = (page - 1) * ITEMS_PER_PAGE;
  const countries = sorted.slice(offset, offset + ITEMS_PER_PAGE);

  const queryParams: Record<string, string> = {};
  if (validatedSort !== 'points') queryParams.sort = validatedSort;
  if (validatedOrder !== 'desc') queryParams.order = validatedOrder;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/players/countries"
          className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text transition-colors mb-3"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Countries
        </Link>
        <h1 className="text-3xl font-bold text-text">All Countries</h1>
        <p className="text-text-muted">
          Country rankings by total points • {ranking.length.toLocaleString()} countries • {playerCount.toLocaleString()} players
        </p>
      </div>

      {/* The provider shows the skeleton instantly on sort/pagination; loading.tsx only covers
          the initial route load. */}
      <NavigationPendingProvider>
        <PendingContent fallback={<SkeletonScreen label="Loading countries..."><CountriesTableSkeleton /></SkeletonScreen>}>
          <div className="bg-surface border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-surface/50">
                  <tr>
                    <SortableTableHeader
                      column="rank"
                      label="Rank"
                      currentSort={validatedSort}
                      currentOrder={validatedOrder}
                      baseUrl={BASE_URL}
                      queryParams={queryParams}
                      defaultOrder="asc"
                    />
                    <SortableTableHeader
                      column="country"
                      label="Country"
                      currentSort={validatedSort}
                      currentOrder={validatedOrder}
                      baseUrl={BASE_URL}
                      queryParams={queryParams}
                      defaultOrder="asc"
                    />
                    <SortableTableHeader
                      column="points"
                      label="Points"
                      currentSort={validatedSort}
                      currentOrder={validatedOrder}
                      baseUrl={BASE_URL}
                      queryParams={queryParams}
                      defaultOrder="desc"
                    />
                    <SortableTableHeader
                      column="players"
                      label="Players"
                      currentSort={validatedSort}
                      currentOrder={validatedOrder}
                      baseUrl={BASE_URL}
                      queryParams={queryParams}
                      defaultOrder="desc"
                    />
                  </tr>
                </thead>
                <tbody className="bg-surface divide-y divide-border">
                  {countries.map((country) => (
                    <tr key={country.country_code} className="hover:bg-surface-hover/50 transition-colors">
                      <td className="px-4 py-2 whitespace-nowrap">
                        <RankMedal rank={country.rank} />
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        <Link
                          href={`/players/countries/${country.country_code}`}
                          className="flex w-fit items-center gap-2 text-sm font-medium text-primary hover:underline"
                        >
                          <CountryBadge
                            countryCode={country.country_code}
                            showName={false}
                          />
                          {getPrimaryCountryName(country.country_code) ?? country.country}
                        </Link>
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap text-sm text-text tabular-nums">
                        {country.total_points.toLocaleString()}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap text-sm text-text tabular-nums">
                        {country.player_count.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {countries.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-6 py-8 text-center text-text-muted">
                        No countries found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 border-t border-border">
                <Pagination
                  currentPage={page}
                  totalPages={totalPages}
                  baseUrl={BASE_URL}
                  queryParams={queryParams}
                />
              </div>
            )}
          </div>
        </PendingContent>
      </NavigationPendingProvider>
    </div>
  );
}
