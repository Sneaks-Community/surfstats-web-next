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
}

// Theme tokens, never palette colors, so tiles follow the env theme and light/dark mode.
const ACCENT_CLASSES: Record<Accent, string> = {
  primary: 'bg-primary/10 text-primary',
  secondary: 'bg-secondary/10 text-secondary',
};

// Stacked below sm, where tiles sit two-up; a row from sm, dense in the 6-up xl layout.
const TILE_CLASSES =
  'bg-surface border border-border rounded-xl p-3 sm:p-4 xl:p-3 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-4 xl:gap-3';
const ACTIVE_CLASSES = 'hover:border-primary/50 transition-colors';

/** One headline metric: icon chip, large value and caption, in the app's card chrome. */
export default function StatTile({ icon: Icon, value, label, detail, href, onClick, ariaLabel, accent = 'primary' }: StatTileProps) {
  const display = typeof value === 'number' ? value.toLocaleString() : value;

  // Spans only, so the body is valid inside a button.
  const body = (
    <>
      <span className={`flex items-center justify-center h-9 w-9 sm:h-11 sm:w-11 xl:h-9 xl:w-9 rounded-lg shrink-0 ${ACCENT_CLASSES[accent]}`}>
        <Icon className="h-5 w-5 sm:h-6 sm:w-6 xl:h-5 xl:w-5" />
      </span>
      <span className="block min-w-0 max-w-full">
        {/* Smaller in the dense 6-up xl layout so totals fit; truncate + title catch wider ones. */}
        <span className="block text-xl sm:text-2xl xl:text-base font-bold text-text leading-tight tabular-nums truncate" title={display}>{display}</span>
        <span className="block text-xs xl:text-[10px] text-text-muted uppercase tracking-wider xl:tracking-normal font-semibold mt-0.5 sm:whitespace-nowrap">{label}</span>
        {detail && <span className="block text-xs text-text-muted truncate mt-0.5" title={detail}>{detail}</span>}
      </span>
    </>
  );

  if (href) {
    return <Link href={href} className={`${TILE_CLASSES} ${ACTIVE_CLASSES}`}>{body}</Link>;
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={ariaLabel} className={`${TILE_CLASSES} ${ACTIVE_CLASSES} w-full text-left cursor-pointer`}>
        {body}
      </button>
    );
  }
  return <div className={TILE_CLASSES}>{body}</div>;
}
