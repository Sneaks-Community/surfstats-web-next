'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Search, X, ChevronDown, ChevronUp } from 'lucide-react';
import { useCallback, useState, useTransition, useMemo, useEffect, useRef } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import { MAP_SORTS, type MapSort } from '@/lib/utils';

interface TierOption {
  tier: number;
  count: number;
}

interface MapFiltersProps {
  tierOptions: TierOption[];
}

const parseTiers = (tiersParam: string | null): number[] => {
  if (!tiersParam) return [];
  return tiersParam.split(',').map(t => parseInt(t)).filter(t => !isNaN(t));
};

/** Everything in the query but the page, in a fixed order, so two URLs compare by their filters. */
const filterString = (params: URLSearchParams): string => {
  const filters = new URLSearchParams(params);
  filters.delete('page');
  filters.sort();
  return filters.toString();
};

const SORT_LABELS: Record<MapSort, string> = {
  name: 'Name A to Z',
  completions: 'Most completed',
  tier: 'Easiest tier',
};

const SELECT_CLASSES =
  'block pl-3 pr-10 py-2 border border-border rounded-md leading-5 bg-background-secondary text-text focus:outline-none focus:border-border-focus focus:ring-1 focus:ring-border-focus sm:text-sm transition-colors';

function MapFiltersForm({
  tierOptions,
  initialQ,
  initialMapper,
  initialType,
  initialBonuses,
  initialTiers,
  initialSort,
  onForeignUrl,
}: MapFiltersProps & {
  initialQ: string;
  initialMapper: string;
  initialType: string;
  initialBonuses: string;
  initialTiers: number[];
  initialSort: MapSort;
  /** Called when the URL's filters are not the ones this form set. */
  onForeignUrl: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [isExpanded, setIsExpanded] = useState(false);
  
  const [search, setSearch] = useState(initialQ);
  const debouncedSearch = useDebounce(search, 300);
  const [mapper, setMapper] = useState(initialMapper);
  const debouncedMapper = useDebounce(mapper, 300);
  const [type, setType] = useState(initialType);
  const [bonuses, setBonuses] = useState(initialBonuses);
  const [selectedTiers, setSelectedTiers] = useState<number[]>(initialTiers);
  const [sort, setSort] = useState(initialSort);
  const searchRef = useRef<HTMLInputElement>(null);
  const sortRef = useRef<HTMLSelectElement>(null);

  // Text typed or a sort picked before hydration fires no onChange, so read both fields once.
  useEffect(() => {
    if (searchRef.current) setSearch(searchRef.current.value);
    if (sortRef.current) setSort(sortRef.current.value as MapSort);
  }, []);

  // The filters the URL holds because of this form; any other URL (Back, a nav link) reseeds it.
  const ownFilters = useRef(filterString(searchParams));

  useEffect(() => {
    if (filterString(searchParams) !== ownFilters.current) onForeignUrl();
  }, [searchParams, onForeignUrl]);

  // Live search: push the URL when the debounced filters change.
  useEffect(() => {
    const params = new URLSearchParams();
    if (debouncedSearch) params.set('q', debouncedSearch);
    if (debouncedMapper) params.set('mapper', debouncedMapper);
    if (type !== 'all') params.set('type', type);
    if (bonuses !== 'all') params.set('bonuses', bonuses);
    if (selectedTiers.length > 0) params.set('tiers', selectedTiers.join(','));
    if (sort !== 'name') params.set('sort', sort);

    // Only on a real change: the mount run would otherwise drop `?page=N` from a shared link.
    const queryString = filterString(params);
    if (queryString === ownFilters.current) return;
    ownFilters.current = queryString;

    startTransition(() => {
      router.push(queryString ? `/maps?${queryString}` : '/maps');
    });
  }, [debouncedSearch, debouncedMapper, type, bonuses, selectedTiers, sort, router]);

  const toggleTier = (tier: number) => {
    setSelectedTiers(prev =>
      prev.includes(tier)
        ? prev.filter(t => t !== tier)
        : [...prev, tier]
    );
  };

  const clearFilters = () => {
    setSearch('');
    setMapper('');
    setType('all');
    setBonuses('all');
    setSelectedTiers([]);
  };

  // Non-default filters in the collapsible section, for the badge.
  const advancedFiltersCount = useMemo(
    () => {
      let count = 0;
      if (mapper) count++;
      if (type !== 'all') count++;
      if (bonuses !== 'all') count++;
      if (selectedTiers.length > 0) count++;
      return count;
    },
    [mapper, type, bonuses, selectedTiers]
  );

  const hasFilters = useMemo(
    () => search || mapper || type !== 'all' || bonuses !== 'all' || selectedTiers.length > 0,
    [search, mapper, type, bonuses, selectedTiers]
  );

  return (
    <div className="bg-surface border border-border rounded-xl p-4 space-y-4">
      {/* Always-visible row: search, sort and the More Filters toggle */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search className="h-4 w-4 text-text-placeholder" />
          </div>
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="block w-full pl-10 pr-3 py-2 border border-border rounded-md leading-5 bg-background-secondary text-text placeholder-text-placeholder focus:outline-none focus:bg-surface-hover focus:border-border-focus focus:ring-1 focus:ring-border-focus sm:text-sm transition-colors"
            placeholder="Search maps..."
            aria-label="Search maps"
          />
        </div>
        <div className="flex gap-3">
          <select
            ref={sortRef}
            value={sort}
            onChange={(e) => setSort(e.target.value as MapSort)}
            aria-label="Sort maps"
            className={`${SELECT_CLASSES} min-w-0 flex-1 sm:w-44 sm:flex-none`}
          >
            {MAP_SORTS.map((s) => (
              <option key={s} value={s}>{SORT_LABELS[s]}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="px-4 py-2 bg-surface-hover hover:bg-surface-active text-text-muted hover:text-text text-sm font-medium rounded-md transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            aria-expanded={isExpanded}
            aria-controls="advanced-filters"
          >
            <span>More Filters</span>
            {advancedFiltersCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-xs font-semibold rounded-full bg-primary/10 text-primary">
                {advancedFiltersCount}
              </span>
            )}
            {isExpanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      <div
        id="advanced-filters"
        // max-h-0 only clips the panel; without inert its controls stay focusable and typeable
        inert={!isExpanded}
        className={`space-y-4 overflow-hidden transition-all duration-200 ${isExpanded ? 'max-h-[500px] opacity-100' : 'max-h-0 opacity-0'}`}
      >
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-4 w-4 text-text-placeholder" />
            </div>
            <input
              type="text"
              value={mapper}
              onChange={(e) => setMapper(e.target.value)}
              className="block w-full pl-10 pr-3 py-2 border border-border rounded-md leading-5 bg-background-secondary text-text placeholder-text-placeholder focus:outline-none focus:bg-surface-hover focus:border-border-focus focus:ring-1 focus:ring-border-focus sm:text-sm transition-colors"
              placeholder="Search by mapper..."
              aria-label="Search by mapper"
            />
          </div>
          <select
            value={type}
            onChange={(e) => setType(e.target.value)}
            aria-label="Map type"
            className={`${SELECT_CLASSES} w-full sm:w-32`}
          >
            <option value="all">All Types</option>
            <option value="linear">Linear</option>
            <option value="staged">Staged</option>
          </select>
          <select
            value={bonuses}
            onChange={(e) => setBonuses(e.target.value)}
            aria-label="Number of bonuses"
            className={`${SELECT_CLASSES} w-full sm:w-38`}
          >
            <option value="all">All Bonuses</option>
            <option value="0">0 Bonuses</option>
            <option value="1">1 Bonus</option>
            <option value="2">2 Bonuses</option>
            <option value="3">3 Bonuses</option>
            <option value="4+">4+ Bonuses</option>
          </select>
        </div>
        
        <div className="flex flex-wrap items-center gap-2">
          {tierOptions.filter(tier => tier.tier >= 1 && tier.tier <= 10).map((tier) => (
            <button
              key={tier.tier}
              type="button"
              onClick={() => toggleTier(tier.tier)}
              aria-pressed={selectedTiers.includes(tier.tier)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] min-w-[44px] rounded-md text-sm font-medium cursor-pointer transition-colors ${
                selectedTiers.includes(tier.tier)
                  ? 'bg-primary/10 text-primary border border-primary/50'
                  : 'bg-surface-hover text-text-muted border border-border hover:border-border-hover'
              }`}
            >
              <span>T{tier.tier}</span>
              <span className="text-xs text-text-placeholder">({tier.count})</span>
            </button>
          ))}
        </div>
        
        {hasFilters && (
          <div className="flex gap-3">
            <button
              type="button"
              onClick={clearFilters}
              disabled={isPending}
              className="px-4 py-2 bg-surface-hover hover:bg-surface-active disabled:bg-surface-hover/50 text-text-muted hover:text-text text-sm font-medium rounded-md transition-colors inline-flex items-center gap-2"
            >
              <X className="h-4 w-4" />
              Clear Filters
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Seeds the form from the URL, again whenever something other than the form changes the URL. */
export default function MapFilters({ tierOptions }: MapFiltersProps) {
  const searchParams = useSearchParams();
  const [seed, setSeed] = useState(0);
  const reseed = useCallback(() => setSeed((n) => n + 1), []);

  return (
    <MapFiltersForm
      key={seed}
      tierOptions={tierOptions}
      onForeignUrl={reseed}
      initialQ={searchParams.get('q') || ''}
      initialMapper={searchParams.get('mapper') || ''}
      initialType={searchParams.get('type') || 'all'}
      initialBonuses={searchParams.get('bonuses') || 'all'}
      initialTiers={parseTiers(searchParams.get('tiers'))}
      initialSort={MAP_SORTS.find((s) => s === searchParams.get('sort')) ?? 'name'}
    />
  );
}
