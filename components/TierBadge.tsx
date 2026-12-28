import { getTierColor } from '@/lib/tierColors';
import { Mountain } from 'lucide-react';

interface TierBadgeProps {
  tier: number;
  className?: string;
  /** compact: 20px "T3" for rows and lists. full: "Tier 3" for the map header. image: "T3" over map art. */
  variant?: 'compact' | 'full' | 'image';
}

const SIZE_CLASSES = {
  compact: 'h-5 px-1.5 text-xs',
  full: 'px-3 py-1 text-sm',
  image: 'px-2 py-1 text-xs',
};

/** The one tier marker, colored by tier. */
export default function TierBadge({ tier, className = '', variant = 'compact' }: TierBadgeProps) {
  const colors = getTierColor(tier);
  // Near-opaque over map art, so the tier reads on a bright sky.
  const surface =
    variant === 'image' ? `bg-black/80 ring-1 ring-white/10 ${colors.imageText}` : `border ${colors.bg} ${colors.text} ${colors.border}`;

  return (
    <span
      title={`Tier ${tier}`}
      className={`inline-flex shrink-0 items-center gap-1 rounded font-bold uppercase tracking-wider ${SIZE_CLASSES[variant]} ${surface} ${className}`}
    >
      <Mountain className="h-3 w-3" aria-hidden />
      {variant === 'full' ? `Tier ${tier}` : `T${tier}`}
    </span>
  );
}
