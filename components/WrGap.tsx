import { formatTimeDiff } from '@/lib/utils';

/** Time behind the WR: muted so the run time leads, green for the WR itself. */
export default function WrGap({ time, wrTime }: { time: number; wrTime: number | null }) {
  return (
    <span className={`font-mono ${wrTime !== null && time <= wrTime ? 'text-green-800 dark:text-green-400' : 'text-text-muted'}`}>
      {formatTimeDiff(time, wrTime)}
    </span>
  );
}
