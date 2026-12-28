'use client';

import { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Map as MapIcon, Target, Layers } from 'lucide-react';
import RecordSearchInput from '@/components/RecordSearchInput';
import {
  sortRecords,
  parseIntParam,
  wrDiff,
  ITEMS_PER_PAGE,
  RECORD_SORT_FIELDS,
  isStagedMap,
  type SortDirection,
} from '@/lib/utils';
import { useRecordSearch, type LoadError } from '@/hooks/useRecordSearch';
import { useRecordsPage } from '@/hooks/useRecordsPage';
import { useTabs } from '@/hooks/useTabs';
import { clientError } from '@/lib/client-logger';
import { getErrorMessage, isAbortError } from '@/lib/errors';
import { fetchJson } from '@/lib/fetch-json';
import type { BonusRecord, MapRecord, StageRecord } from '@/lib/map-records-cache';
import LeaderboardTable, { type LeaderboardRow, type SortField } from './LeaderboardTable';

interface MapRecordsTabsProps {
  totalRecords: number;
  mapname: string;
  numBonuses: number;
  numStages: number;
}

interface StagesResponse {
  stages?: StageRecord[];
  pagination?: { total: number };
}

type TabType = 'map' | 'bonus' | 'stages';

const TABS: readonly TabType[] = ['map', 'bonus', 'stages'];
const SORT_DIRS: readonly SortDirection[] = ['asc', 'desc'];

// Allowlist, so a crafted `?sort=` falls back instead of sending the API a value it refuses.
function oneOf<T extends string>(allowed: readonly T[], raw: string | null, fallback: T): T {
  return allowed.includes(raw as T) ? (raw as T) : fallback;
}

const MAX_STAGE_RECORDS = 100;
// The stages API returns all 100 records at once, paginated client-side.
const MAX_STAGE_PAGES = Math.ceil(MAX_STAGE_RECORDS / ITEMS_PER_PAGE);

interface SortableRecord {
  name: string;
  rank: number;
  date: string;
  startspeed: number;
  wr_time: number | null;
}

/** Browser sort for rows already loaded (stage top 100, search results); ties keep rank order. */
function compareRecords<T extends SortableRecord>(
  field: SortField,
  time: (record: T) => number
) {
  return (a: T, b: T): number => {
    switch (field) {
      case 'player':
        return a.name.localeCompare(b.name);
      case 'time':
        return time(a) - time(b);
      case 'speed':
        return a.startspeed - b.startspeed;
      case 'wrDiff':
        return wrDiff(time(a), a.wr_time) - wrDiff(time(b), b.wr_time);
      case 'date':
        // Newest first: ascending is reverse-chronological.
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      default:
        return a.rank - b.rank;
    }
  };
}

/** {@link compareRecords} plus the API's rule that runs with no speed data (-1) go last either way. */
function sortRows<T extends SortableRecord>(
  rows: T[],
  field: SortField,
  dir: SortDirection,
  time: (record: T) => number
): T[] {
  const sorted = sortRecords(rows, dir, compareRecords(field, time));
  if (field !== 'speed') return sorted;
  return [...sorted.filter((r) => r.startspeed !== -1), ...sorted.filter((r) => r.startspeed === -1)];
}

const toMapRow = (r: MapRecord): LeaderboardRow => ({
  key: `${r.steamid}-${r.date}`,
  rank: r.rank,
  steamid: r.steamid,
  name: r.name,
  time: r.runtimepro,
  wr_time: r.wr_time,
  startspeed: r.startspeed,
  date: r.date,
});

const toBonusRow = (r: BonusRecord): LeaderboardRow => ({
  key: `${r.steamid}-${r.zonegroup}`,
  rank: r.rank,
  steamid: r.steamid,
  name: r.name,
  time: r.runtime,
  wr_time: r.wr_time,
  startspeed: r.startspeed,
  date: r.date,
});

const toStageRow = (r: StageRecord): LeaderboardRow => ({
  key: `${r.steamid}-${r.stage}`,
  rank: r.rank,
  steamid: r.steamid,
  name: r.name,
  time: r.runtime,
  wr_time: r.wr_time,
  startspeed: r.startspeed,
  date: r.date,
});

export default function MapRecordsTabs({
  totalRecords,
  mapname,
  numBonuses,
  numStages,
}: MapRecordsTabsProps) {
  const searchParams = useSearchParams();
  const staged = isStagedMap({ stages: numStages });

  const initialTab = oneOf(TABS, searchParams.get('tab'), 'map');
  const initialPage = parseIntParam(searchParams.get('page'));
  const initialBonus = parseIntParam(searchParams.get('bonus'));
  const initialBonusPage = parseIntParam(searchParams.get('bonusPage'));
  const initialStage = parseIntParam(searchParams.get('stage'));
  const initialStagePage = parseIntParam(searchParams.get('stagePage'));
  const initialSortField = oneOf(RECORD_SORT_FIELDS, searchParams.get('sort'), 'rank');
  const initialSortDir = oneOf(SORT_DIRS, searchParams.get('dir'), 'asc');

  const [activeTab, setActiveTab] = useState<TabType>(initialTab);
  const [leaderboardPage, setLeaderboardPage] = useState(initialPage);
  const [selectedBonus, setSelectedBonus] = useState(initialBonus);
  const [bonusPage, setBonusPage] = useState(initialBonusPage);
  const [selectedStage, setSelectedStage] = useState(initialStage);
  const [stagePage, setStagePage] = useState(initialStagePage);
  const [sortField, setSortField] = useState<SortField>(initialSortField);
  const [sortDirection, setSortDirection] = useState<SortDirection>(initialSortDir);
  const { tablistProps, tabProps, panelProps } = useTabs(activeTab);

  const [allStageRecords, setAllStageRecords] = useState<StageRecord[]>([]);
  const [totalStageRecords, setTotalStageRecords] = useState(0);
  const [isLoadingStages, setIsLoadingStages] = useState(false);

  // The stage tab's load error; map and bonus pages and each search carry their own.
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  // One server-side search per tab; the URL closes over the map and selected bonus/stage,
  // so changing either re-runs that tab's search.
  const mapSearch = useRecordSearch<MapRecord>({
    initialQuery: searchParams.get('q') ?? '',
    url: (q) => `/api/maps/${mapname}/records?q=${encodeURIComponent(q)}`,
    rowsKey: 'records',
    label: 'MapRecordsTabs',
    order: (rows) => sortRows(rows, sortField, sortDirection, (r) => r.runtimepro),
  });
  const bonusSearch = useRecordSearch<BonusRecord>({
    initialQuery: searchParams.get('bq') ?? '',
    url: (q) => `/api/maps/${mapname}/bonuses?bonus=${selectedBonus}&q=${encodeURIComponent(q)}`,
    rowsKey: 'records',
    label: 'MapRecordsTabs bonus',
    order: (rows) => sortRows(rows, sortField, sortDirection, (r) => r.runtime),
  });
  const stageSearch = useRecordSearch<StageRecord>({
    initialQuery: searchParams.get('sq') ?? '',
    url: (q) => `/api/maps/${mapname}/stages?stage=${selectedStage}&q=${encodeURIComponent(q)}`,
    rowsKey: 'stages',
    label: 'MapRecordsTabs stage',
    order: (rows) => sortRows(rows, sortField, sortDirection, (r) => r.runtime),
  });

  // Rank ascending sends no sort params, so those requests keep their original cache keys.
  const sortParams =
    sortField === 'rank' && sortDirection === 'asc' ? '' : `&sort=${sortField}&dir=${sortDirection}`;
  const mapRecords = useRecordsPage<MapRecord>(
    activeTab === 'map' && !mapSearch.active
      ? `/api/maps/${mapname}/records?page=${leaderboardPage}&pageSize=${ITEMS_PER_PAGE}${sortParams}`
      : null,
    'records',
    'MapRecordsTabs'
  );
  const bonusRecords = useRecordsPage<BonusRecord>(
    activeTab === 'bonus' && numBonuses > 0 && !bonusSearch.active
      ? `/api/maps/${mapname}/bonuses?bonus=${selectedBonus}&page=${bonusPage}&pageSize=${ITEMS_PER_PAGE}${sortParams}`
      : null,
    'bonuses',
    'MapRecordsTabs bonus'
  );

  // Reset on map change; mapname is the only dep, to avoid pagination issues.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset on map change; page 1 then loads for the new map
    setLeaderboardPage(1);
    setAllStageRecords([]);
    setTotalStageRecords(0);
    setLoadError(null);
  }, [mapname]);

  // Loads the stage's top 100 in rank order (sorting is client-side). Aborts rather than
  // guarding in-flight, so a stale response from rapid stage switching never wins.
  useEffect(() => {
    if (activeTab !== 'stages' || !staged) return;

    const controller = new AbortController();
    void (async () => {
      setIsLoadingStages(true);
      setLoadError(null);
      try {
        const data = await fetchJson<StagesResponse>(
          `/api/maps/${mapname}/stages?stage=${selectedStage}`,
          { signal: controller.signal }
        );
        setAllStageRecords(data.stages ?? []);
        setTotalStageRecords(data.pagination?.total ?? 0);
      } catch (err: unknown) {
        if (isAbortError(err)) return;
        clientError(`Failed to load stage records: ${getErrorMessage(err)}`);
        setAllStageRecords([]);
        setTotalStageRecords(0);
        setLoadError({ message: getErrorMessage(err), retry: () => setRetryToken((t) => t + 1) });
      } finally {
        if (!controller.signal.aborted) setIsLoadingStages(false);
      }
    })();
    return () => controller.abort();
  }, [activeTab, selectedStage, staged, mapname, retryToken]);

  useEffect(() => {
    const params = new URLSearchParams();
    params.set('tab', activeTab);
    params.set('page', leaderboardPage.toString());
    params.set('bonus', selectedBonus.toString());
    params.set('bonusPage', bonusPage.toString());
    params.set('stage', selectedStage.toString());
    params.set('stagePage', stagePage.toString());
    if (mapSearch.query) params.set('q', mapSearch.query);
    if (bonusSearch.query) params.set('bq', bonusSearch.query);
    if (stageSearch.query) params.set('sq', stageSearch.query);
    // Sort is shared across tabs and written as sort/dir, the names the initializer above reads.
    if (sortField !== 'rank') params.set('sort', sortField);
    if (sortDirection !== 'asc') params.set('dir', sortDirection);

    const query = params.toString();
    if (query !== window.location.search.slice(1)) {
      window.history.replaceState(null, '', `?${query}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, leaderboardPage, selectedBonus, bonusPage, selectedStage, stagePage, mapSearch.debouncedQuery, bonusSearch.debouncedQuery, stageSearch.debouncedQuery, sortField, sortDirection]);

  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    setSortField('rank');
    setSortDirection('asc');
  };


  const handlePageChange = (page: number) => {
    if (activeTab === 'map') setLeaderboardPage(page);
    else if (activeTab === 'bonus') setBonusPage(page);
    else setStagePage(page);
  };

  // Searching resets that tab's own pagination as well as the search results'.
  const handleSearchChange = (value: string) => {
    mapSearch.onChange(value);
    setLeaderboardPage(1);
  };
  const handleBonusSearchChange = (value: string) => {
    bonusSearch.onChange(value);
    setBonusPage(1);
  };
  const handleStageSearchChange = (value: string) => {
    stageSearch.onChange(value);
    setStagePage(1);
  };

  const clearSearch = () => {
    mapSearch.clear();
    setLeaderboardPage(1);
  };
  const clearBonusSearch = () => {
    bonusSearch.clear();
    setBonusPage(1);
  };
  const clearStageSearch = () => {
    stageSearch.clear();
    setStagePage(1);
  };

  // Map and bonus tabs (sorted by the API).
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    // A new order starts over: page N of the old order is an unrelated slice of the new one.
    setLeaderboardPage(1);
    setBonusPage(1);
    mapSearch.setPage(1);
    bonusSearch.setPage(1);
  };

  const handleStageSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setStagePage(1);
    stageSearch.setPage(1);
  };

  const sortedStageRecords = useMemo(
    () => sortRows(allStageRecords, sortField, sortDirection, (r) => r.runtime),
    [allStageRecords, sortField, sortDirection]
  );

  // Search (≥3 chars) shows its results in the chosen order; otherwise map and bonus show the API's page.
  const mapRows = mapSearch.active ? mapSearch.pageRows : mapRecords.rows;
  const bonusRows = bonusSearch.active ? bonusSearch.pageRows : bonusRecords.rows;
  const stageRows = stageSearch.active
    ? stageSearch.pageRows
    : sortedStageRecords.slice((stagePage - 1) * ITEMS_PER_PAGE, stagePage * ITEMS_PER_PAGE);

  const tabButtonClass = (isActive: boolean) =>
    `px-3 py-1 rounded-md text-sm font-medium transition-colors flex items-center gap-2 ${
      isActive ? 'bg-surface-hover text-text [&>svg]:text-primary' : 'text-text-muted hover:text-text'
    }`;
  const zoneButtonClass = (isActive: boolean, activeClasses: string) =>
    `px-3 py-1.5 rounded-md border text-sm font-medium transition-colors ${
      isActive ? activeClasses : 'border-transparent bg-surface-hover text-text-muted hover:bg-surface-hover/70 hover:text-text'
    }`;

  return (
    <div className="bg-surface border border-border rounded-xl overflow-hidden">
      {/* Tabs */}
      <div className="px-3 sm:px-6 py-3 border-b border-border bg-surface/50">
        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          <div className="flex gap-1 rounded-lg border border-border p-1" {...tablistProps}>
            <button {...tabProps('map')} onClick={() => handleTabChange('map')} className={tabButtonClass(activeTab === 'map')}>
              <MapIcon className="h-4 w-4" />
              Map
            </button>
            {numBonuses > 0 && (
              <button {...tabProps('bonus')} onClick={() => handleTabChange('bonus')} className={tabButtonClass(activeTab === 'bonus')}>
                <Target className="h-4 w-4" />
                Bonus
              </button>
            )}
            {staged && (
              <button {...tabProps('stages')} onClick={() => handleTabChange('stages')} className={tabButtonClass(activeTab === 'stages')}>
                <Layers className="h-4 w-4" />
                Stages
              </button>
            )}
          </div>

          {activeTab === 'map' && (
            <RecordSearchInput
              value={mapSearch.query}
              onChange={handleSearchChange}
              onClear={clearSearch}
              placeholder="Search players..."
            />
          )}
          {activeTab === 'bonus' && (
            <RecordSearchInput
              value={bonusSearch.query}
              onChange={handleBonusSearchChange}
              onClear={clearBonusSearch}
              placeholder="Search players..."
            />
          )}
          {activeTab === 'stages' && (
            <RecordSearchInput
              value={stageSearch.query}
              onChange={handleStageSearchChange}
              onClear={clearStageSearch}
              placeholder="Search players..."
            />
          )}
        </div>

        {activeTab === 'bonus' && numBonuses > 0 && (
          <div className="flex gap-2 mt-4 flex-wrap">
            {Array.from({ length: numBonuses }, (_, i) => i + 1).map((bonusNum) => (
              <button
                key={bonusNum}
                onClick={() => {
                  setSelectedBonus(bonusNum);
                  setBonusPage(1);
                }}
                aria-pressed={selectedBonus === bonusNum}
                className={zoneButtonClass(selectedBonus === bonusNum, 'border-purple-500/30 bg-purple-500/20 text-purple-800 dark:text-purple-400')}
              >
                Bonus {bonusNum}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'stages' && staged && (
          <div className="flex gap-2 mt-4 flex-wrap items-center">
            <span className="text-xs text-text-muted font-medium px-2">Top 100 times:</span>
            {Array.from({ length: numStages }, (_, i) => i + 1).map((stageNum) => (
              <button
                key={stageNum}
                onClick={() => {
                  setSelectedStage(stageNum);
                  setStagePage(1);
                }}
                aria-pressed={selectedStage === stageNum}
                className={zoneButtonClass(selectedStage === stageNum, 'border-orange-500/30 bg-orange-500/20 text-orange-800 dark:text-orange-400')}
              >
                Stage {stageNum}
              </button>
            ))}
          </div>
        )}
      </div>

      <div {...panelProps(activeTab)}>
        {activeTab === 'map' && (
          <LeaderboardTable
            rows={mapRows.map(toMapRow)}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
            query={mapSearch.query}
            error={mapSearch.error ?? mapRecords.error}
            loading={mapSearch.isSearching || mapRecords.loading}
            loadingLabel={mapSearch.isSearching ? 'Searching all completions...' : 'Loading completions...'}
            emptyMessage={mapSearch.active ? 'No players found matching your search.' : 'No completions yet.'}
            page={mapSearch.active ? mapSearch.page : leaderboardPage}
            totalPages={mapSearch.active ? mapSearch.totalPages : Math.ceil(totalRecords / ITEMS_PER_PAGE)}
            onPageChange={mapSearch.active ? mapSearch.setPage : handlePageChange}
          />
        )}

        {activeTab === 'bonus' && numBonuses > 0 && (
          <LeaderboardTable
            rows={bonusRows.map(toBonusRow)}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
            query={bonusSearch.query}
            error={bonusSearch.error ?? bonusRecords.error}
            loading={bonusSearch.isSearching || bonusRecords.loading}
            loadingLabel={bonusSearch.isSearching ? 'Searching all completions...' : 'Loading bonus completions...'}
            emptyMessage={
              bonusSearch.active
                ? 'No players found matching your search.'
                : `No bonus completions for Bonus ${selectedBonus}.`
            }
            page={bonusSearch.active ? bonusSearch.page : bonusPage}
            totalPages={bonusSearch.active ? bonusSearch.totalPages : Math.ceil(bonusRecords.total / ITEMS_PER_PAGE)}
            onPageChange={bonusSearch.active ? bonusSearch.setPage : handlePageChange}
          />
        )}

        {activeTab === 'stages' && staged && (
          <LeaderboardTable
            rows={stageRows.map(toStageRow)}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleStageSort}
            query={stageSearch.query}
            error={stageSearch.error ?? loadError}
            loading={stageSearch.isSearching || isLoadingStages}
            loadingLabel={stageSearch.isSearching ? 'Searching all completions...' : 'Loading stage completions...'}
            emptyMessage={
              stageSearch.active
                ? 'No players found matching your search.'
                : `No stage completions for Stage ${selectedStage}.`
            }
            page={stageSearch.active ? stageSearch.page : stagePage}
            totalPages={
              stageSearch.active
                ? stageSearch.totalPages
                : Math.min(Math.ceil(totalStageRecords / ITEMS_PER_PAGE), MAX_STAGE_PAGES)
            }
            onPageChange={stageSearch.active ? stageSearch.setPage : handlePageChange}
          />
        )}
      </div>
    </div>
  );
}
