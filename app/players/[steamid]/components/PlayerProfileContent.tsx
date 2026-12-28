import Link from '@/components/Link';
import { getSteamProfileUrl, type SteamAvatarSet } from '@/lib/steam';
import { Map as MapIcon, Star } from 'lucide-react';
import ArtLight from '@/components/ArtLight';
import { PageLight } from '@/components/PageLight';
import PlayerAvatar from '@/components/PlayerAvatar';
import { formatDate, getDisplayTz } from '@/lib/utils';
import { validatePlayerName } from '@/lib/validators';
import CountryBadge from '@/components/CountryBadge';
import { getCountryCodeFromName, getPrimaryCountryName, UNKNOWN_COUNTRY_CODE } from '@/lib/countries';
import PageTabs from '@/components/PageTabs';
import StatTile from '@/components/StatTile';
import PlayerRecordsTabs from './PlayerRecordsTabs';
import ProgressBar from '@/components/ProgressBar';
import ChartEmptyState from '@/components/ChartEmptyState';
import PlayerTimeDisplay from './PlayerTimeDisplay';
import ActivityHeatmapChart from './ActivityHeatmapChart';
import {
  TierDistributionChart,
  CompletionPercentileChart,
  CompletionBreakdownChart,
  CareerTimelineChart,
  MapEngagementChart,
} from './LazyPlayerCharts';
import type { MapEngagementPoint } from '@/lib/player-analytics';

interface PlayerProfileContentProps {
  // Cheap getPlayerOverviewFromCache data (no full lists): header, stat cards, progress bars.
  overview: {
    player: {
      steamid: string;
      name: string;
      country: string;
      points: number;
      lastseen: string;
      rank: number | null;
    };
    counts: {
      maps: number;
      bonuses: number;
      stages: number;
    };
    top10: number;
  };
  totals: {
    totalMaps: number;
    totalBonuses: number;
    totalStages: number;
  };
  steamAvatars: Map<string, SteamAvatarSet> | null;
  playtimeData: {
    totalSeconds: number;
  } | null;
  linearVsStagedPerTier: Array<{
    tier: number;
    linear: number;
    staged: number;
  }>;
  wrPerformanceData: Array<{
    mapname: string;
    wrPercentage: number;
    tier: number;
    date: string;
  }>;
  activityHeatmap: Array<{
    dayOfWeek: number;
    hour: number;
    count: number;
  }> | null;
  mapEngagement: MapEngagementPoint[] | null;
  steamid: string;
  /** Maps whose current WR the player holds. */
  worldRecords: number;
}

export default function PlayerProfileContent({
  overview,
  totals,
  steamAvatars,
  playtimeData,
  linearVsStagedPerTier,
  wrPerformanceData,
  activityHeatmap,
  mapEngagement,
  steamid,
  worldRecords,
}: PlayerProfileContentProps) {
  const player = overview.player;
  const counts = overview.counts;
  const avatarUrl = steamAvatars?.get(steamid)?.avatarfull;
  const hasPlaytime = playtimeData !== null && playtimeData.totalSeconds > 0;
  // Standing in the record book, set as type beside the name; the tiles below are volume.
  const standing = [
    { label: 'Global Rank', value: player.rank === null ? 'Unranked' : `#${player.rank}` },
    { label: 'World Records', value: worldRecords.toLocaleString() },
    { label: 'Top 10 Times', value: overview.top10.toLocaleString() },
  ];

  // Above the Overview | Times tabs, so the player stays on screen on both.
  const profileHeader = (
    <div className="bg-surface border border-border rounded-xl overflow-hidden">
      {avatarUrl ? (
        <ArtLight src={avatarUrl} className="relative h-20" />
      ) : (
        <div className="h-20 bg-gradient-to-r from-primary-200 dark:from-primary-900 to-background-secondary"></div>
      )}
        <div className="px-4 sm:px-6 pb-4 relative">
          <div className="flex flex-col sm:flex-row sm:flex-wrap lg:flex-nowrap gap-3 items-start sm:items-end -mt-8 sm:-mt-10 mb-4">
            {(() => {
              const profileUrl = getSteamProfileUrl(steamid);
              return profileUrl ? (
                <a
                  href={profileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative h-16 w-16 sm:h-24 sm:w-24 rounded-xl overflow-hidden border-4 border-surface flex-shrink-0"
                >
                  <PlayerAvatar src={avatarUrl} name={validatePlayerName(player.name)} alt={player.name} className="h-full w-full text-2xl sm:text-4xl" />
                </a>
              ) : (
                <div className="relative h-16 w-16 sm:h-24 sm:w-24 rounded-xl overflow-hidden border-4 border-surface bg-surface-hover flex-shrink-0">
                  <PlayerAvatar src={avatarUrl} name={validatePlayerName(player.name)} alt={player.name} className="h-full w-full text-2xl sm:text-4xl" />
                </div>
              );
            })()}
            <div className="flex-1 min-w-0 pb-2">
              <h1 className="text-3xl font-bold text-text wrap-anywhere">{validatePlayerName(player.name)}</h1>
              <div className="flex flex-wrap items-center gap-4 mt-2 text-sm text-text-muted">
                {(() => {
                  const profileUrl = getSteamProfileUrl(steamid);
                  if (!profileUrl) {
                    return (
                      <span className="font-mono bg-surface-hover px-2 py-1 rounded text-text">
                        {player.steamid}
                      </span>
                    );
                  }
                  return (
                    <a
                      href={profileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono bg-surface-hover px-2 py-1 rounded text-text hover:opacity-80 transition-opacity"
                    >
                      {player.steamid}
                    </a>
                  );
                })()}
                {player.country && (
                  (() => {
                    const countryCode = getCountryCodeFromName(player.country);
                    if (countryCode === UNKNOWN_COUNTRY_CODE) return null;
                    return (
                      <Link
                        href={`/players/countries/${countryCode}`}
                        className="flex items-center gap-2 hover:opacity-80 transition-opacity"
                      >
                        <CountryBadge countryCode={player.country} showName={false} />
                        <span>{getPrimaryCountryName(countryCode) ?? player.country}</span>
                      </Link>
                    );
                  })()
                )}
                <span>Last Seen: {player.lastseen ? formatDate(player.lastseen, getDisplayTz()) : 'Unknown'}</span>
              </div>
            </div>
            {/* Its own line until lg, where it fits beside the name. */}
            <dl className="flex shrink-0 divide-x divide-border pb-2 sm:basis-full lg:basis-auto lg:pb-0">
              {standing.map(({ label, value }) => (
                <div key={label} className="flex flex-col-reverse px-4 first:pl-0 last:pr-0 sm:px-5">
                  <dt className="mt-1.5 text-xs font-semibold uppercase tracking-wider text-text-muted">{label}</dt>
                  <dd className="text-2xl sm:text-3xl font-bold leading-none text-text tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          
          <div className={`grid grid-cols-2 gap-2 ${hasPlaytime ? 'lg:grid-cols-3 xl:grid-cols-[1fr_1fr_1fr_2fr]' : 'xl:grid-cols-[1fr_1fr_2fr]'}`}>
            <StatTile icon={MapIcon} value={counts.maps} label="Maps Completed" accent="secondary" />
            <StatTile icon={Star} value={player.points} label="Points" detail="From runs and ranks" accent="primary" />
            {hasPlaytime && (
              // Spans the row while tiles sit two-up, so the third tile isn't left alone.
              <div className="col-span-2 lg:col-span-1 grid">
                <PlayerTimeDisplay totalSeconds={playtimeData.totalSeconds} />
              </div>
            )}
            {/* Progress bars: below the tiles, beside them from xl. */}
            <div className={`bg-surface border border-border rounded-xl p-3 col-span-2 xl:col-span-1 xl:row-start-1 flex flex-col justify-center space-y-3 ${hasPlaytime ? 'lg:col-span-3 xl:col-start-4' : 'xl:col-start-3'}`}>
              <ProgressBar label="Map" current={counts.maps} total={totals.totalMaps} color="blue" />
              <ProgressBar label="Bonus" current={counts.bonuses} total={totals.totalBonuses} color="purple" />
              <ProgressBar label="Stage" current={counts.stages} total={totals.totalStages} color="orange" />
            </div>
          </div>
        </div>
      </div>
  );

  // Analytic charts shown under the Overview tab.
  const overviewSection = (
    <div className="space-y-3">
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
      <div className="lg:col-span-1 h-[280px] min-h-[280px]">
        {linearVsStagedPerTier.length > 0 ? (
          <TierDistributionChart data={linearVsStagedPerTier} />
        ) : (
          <ChartEmptyState title="Tier Distribution" message="No data available" />
        )}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:col-span-3">
        <div className="h-[280px] lg:h-auto">
          {wrPerformanceData.length > 0 ? (
            <CompletionPercentileChart data={wrPerformanceData} />
          ) : (
            <ChartEmptyState title="Completion Percentile" message="No completions" />
          )}
        </div>
        <div className="h-[280px] lg:h-auto">
          {activityHeatmap && activityHeatmap.length > 0 ? (
            <ActivityHeatmapChart data={activityHeatmap} />
          ) : (
            <ChartEmptyState title="Activity Heatmap" message="No connection data" />
          )}
        </div>
      </div>
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <div className="h-[280px]">
        {counts.maps + counts.bonuses + counts.stages > 0 ? (
          <CompletionBreakdownChart counts={counts} />
        ) : (
          <ChartEmptyState title="Completion Breakdown" message="No completions" />
        )}
      </div>
      <div className="h-[280px]">
        {wrPerformanceData.length > 0 ? (
          <CareerTimelineChart data={wrPerformanceData} />
        ) : (
          <ChartEmptyState title="Career Timeline" message="No completions" />
        )}
      </div>
      <div className="h-[280px]">
        {mapEngagement && mapEngagement.length > 0 ? (
          <MapEngagementChart data={mapEngagement} />
        ) : (
          <ChartEmptyState title="Map Engagement" message="No connection data" />
        )}
      </div>
    </div>
    </div>
  );

  // Fetches its full lists only once the Times tab opens: never on initial render or for crawlers.
  const timesSection = <PlayerRecordsTabs steamid={steamid} counts={counts} />;

  return (
    <div className="space-y-4">
      {avatarUrl && <PageLight src={avatarUrl} />}
      {profileHeader}
      <PageTabs overview={overviewSection} times={timesSection} />
    </div>
  );
}
