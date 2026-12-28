'use client';

import { Fragment, useMemo } from 'react';
import ChartEmptyState from '@/components/ChartEmptyState';
import { HEATMAP_MAX_SESSIONS } from '@/lib/utils';
import { useDisplayTz } from '@/lib/ClientConfigContext';

interface HeatmapDataPoint {
  dayOfWeek: number; // 0=Sunday, 1=Monday, ..., 6=Saturday
  hour: number;      // 0-23
  count: number;
}

interface ActivityHeatmapChartProps {
  data: HeatmapDataPoint[];
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_FULL_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 12-hour label with am/pm. */
const formatHour = (hour: number): string => {
  if (hour === 0) return '12am';
  if (hour < 12) return `${hour}am`;
  if (hour === 12) return '12pm';
  return `${hour - 12}pm`;
};

// Cold to hot, each step darker than the last on light and brighter on dark, so the order
// survives without the hue.
const RAMP = [
  'bg-blue-200 dark:bg-blue-400/30',
  'bg-blue-400/60 dark:bg-blue-400/65',
  'bg-pink-400/70 dark:bg-pink-400/65',
  'bg-red-500/75 dark:bg-red-500/90',
  'bg-red-700/95 dark:bg-red-400',
];
const EMPTY = 'bg-surface-hover';

/** Five equal steps up to the busiest hour. */
const getCellClass = (count: number, maxCount: number): string =>
  count === 0 ? EMPTY : RAMP[Math.ceil((count / maxCount) * RAMP.length) - 1];

export default function ActivityHeatmapChart({ data }: ActivityHeatmapChartProps) {
  const displayTz = useDisplayTz();
  const safeData = useMemo(() => Array.isArray(data) ? data : [], [data]);

  const heatmapGrid = useMemo(() => {
    const grid: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    
    let maxCount = 0;
    for (const point of safeData) {
      grid[point.dayOfWeek][point.hour] = point.count;
      if (point.count > maxCount) {
        maxCount = point.count;
      }
    }

    return { grid, maxCount };
  }, [safeData]);

  const peakTime = useMemo(() => {
    if (safeData.length === 0) return null;
    const peak = safeData.reduce((max, d) => d.count > max.count ? d : max, safeData[0]);
    return {
      day: DAY_NAMES[peak.dayOfWeek],
      dayFull: DAY_FULL_NAMES[peak.dayOfWeek],
      hour: formatHour(peak.hour),
      count: `${peak.count.toLocaleString()} ${peak.count === 1 ? 'session' : 'sessions'}`,
    };
  }, [safeData]);

  if (safeData.length === 0) {
    return <ChartEmptyState title="Activity Heatmap" message="No connection data" />;
  }

  return (
    <div className="bg-surface border border-border rounded-xl p-4 h-full flex flex-col">
      <div className="flex items-start justify-between mb-3 gap-3">
        <div>
          <h2 className="text-sm font-semibold text-text">Activity Heatmap</h2>
          {/* Query keeps only the newest N connections; don't imply it's the full history. */}
          <p className="text-xs text-text-muted">
            Last {HEATMAP_MAX_SESSIONS.toLocaleString()} sessions • times in {displayTz}
          </p>
        </div>
        {peakTime && (
          <div className="flex items-center gap-3 text-xs text-text-muted whitespace-nowrap">
            <span>Peak: <span className="text-text font-medium">{peakTime.day} {peakTime.hour}</span></span>
          </div>
        )}
      </div>

      <div
        role="img"
        aria-label={`Activity Heatmap: sessions by weekday and hour, busiest on ${peakTime?.dayFull} at ${peakTime?.hour} with ${peakTime?.count}.`}
        className="flex-1 min-h-[150px] grid grid-cols-[auto_repeat(24,minmax(0,1fr))] grid-rows-[auto_repeat(7,minmax(0,1fr))] gap-px text-xs text-text-muted"
      >
        <span />
        {/* Every third hour over the cell it names; every sixth on phones, where they would touch. */}
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} className={`col-span-3 pb-0.5 ${i % 2 === 1 ? 'max-sm:invisible' : ''}`}>{formatHour(i * 3)}</span>
        ))}
        {heatmapGrid.grid.map((hours, day) => (
          <Fragment key={day}>
            <span className="flex items-center justify-end pr-2">{DAY_NAMES[day]}</span>
            {hours.map((count, hour) => (
              <span
                key={hour}
                title={`${DAY_FULL_NAMES[day]} ${formatHour(hour)}: ${count} ${count === 1 ? 'session' : 'sessions'}`}
                className={`transition-opacity hover:opacity-80 ${getCellClass(count, heatmapGrid.maxCount)}`}
              />
            ))}
          </Fragment>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-end gap-x-3 whitespace-nowrap text-xs text-text-muted" aria-hidden>
        <span className="flex items-center gap-2">
          <span className={`h-3 w-3 ${EMPTY}`} />
          None
        </span>
        <span className="flex items-center gap-2">
          Fewer
          <span className="flex gap-px">
            {RAMP.map((step) => <span key={step} className={`h-3 w-3 ${step}`} />)}
          </span>
          {heatmapGrid.maxCount.toLocaleString()} sessions
        </span>
      </div>
    </div>
  );
}
