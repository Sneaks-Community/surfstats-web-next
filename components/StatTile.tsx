import type { LucideIcon } from 'lucide-react';
import Link from '@/components/Link';

type Accent = 'primary' | 'secondary';

interface StatTileProps {
  icon: LucideIcon;
  value: number | string;
  label: string;
  /** Line under the label, kept in its own case (e.g. a player name). */
  detail?: string;
  /** Makes the whole tile a link, so the touch target is the full card. */
  href?: string;
  /** Makes the whole tile a button, e.g. a format toggle. */
  onClick?: () => void;
  /** Accessible name for a button tile whose text doesn't say what activating it does. */
  ariaLabel?: string;
  /** Icon chip hue. */
  accent?: Accent;
  /** Compacts the tile from xl, for a 6-up row: smaller chip and value. */
  dense?: boolean;
  /** Sets the value in monospace, as every run time is. */
  mono?: boolean;
}

// Theme tokens, never palette colors, so tiles follow the env theme and light/dark mode.
const ACCENT_CLASSES: Record<Accent, string> = {
  primary: 'bg-primary/10 text-primary',
  secondary: 'bg-secondary/10 text-secondary',
};

// Stacked below sm, where tiles sit two-up; a row from sm.
const TILE_CLASSES =
  'bg-surface border border-border rounded-xl p-3 sm:p-4 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-4';
const ACTIVE_CLASSES = 'hover:border-primary/50 transition-colors';
// Smaller values and tighter captions, so six totals fit in one row.
const DENSE = {
  tile: 'xl:p-3 xl:gap-3',
  chip: 'xl:h-9 xl:w-9',
  icon: 'xl:h-5 xl:w-5',
  value: 'xl:text-base',
  caption: 'xl:tracking-normal',
};

/** One headline metric: icon chip, large value and caption, in the app's card chrome. */
export default function StatTile({ icon: Icon, value, label, detail, href, onClick, ariaLabel, accent = 'primary', dense = false, mono = false }: StatTileProps) {
  const display = typeof value === 'number' ? value.toLocaleString() : value;
  const tileClasses = `${TILE_CLASSES} ${dense ? DENSE.tile : ''}`;

  // Spans only, so the body is valid inside a button.
  const body = (
    <>
      <span className={`flex items-center justify-center h-9 w-9 sm:h-11 sm:w-11 rounded-lg shrink-0 ${dense ? DENSE.chip : ''} ${ACCENT_CLASSES[accent]}`}>
        <Icon className={`h-5 w-5 sm:h-6 sm:w-6 ${dense ? DENSE.icon : ''}`} />
      </span>
      <span className="block min-w-0 max-w-full">
        <span className={`block text-xl sm:text-2xl font-bold text-text leading-tight tabular-nums truncate ${dense ? DENSE.value : ''} ${mono ? 'font-mono' : ''}`} title={display}>{display}</span>
        <span className={`block text-xs text-text-muted uppercase tracking-wider font-semibold mt-0.5 ${dense ? DENSE.caption : ''}`}>{label}</span>
        {detail && <span className="block text-xs text-text-muted truncate mt-0.5" title={detail}>{detail}</span>}
      </span>
    </>
  );

  if (href) {
    return <Link href={href} className={`${tileClasses} ${ACTIVE_CLASSES}`}>{body}</Link>;
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={ariaLabel} className={`${tileClasses} ${ACTIVE_CLASSES} w-full text-left cursor-pointer`}>
        {body}
      </button>
    );
  }
  return <div className={tileClasses}>{body}</div>;
}
