// The hue per tier is the same in both themes; only the text shade darkens in light, for contrast.

export interface TierColor {
  bg: string;
  /** For the tier's own tint or a page surface. */
  text: string;
  /** For dark chips over map images, which stay dark in both themes. */
  imageText: string;
  border: string;
}

/** Tailwind classes from green (tier 1, easiest) to red (tier 6+, hardest). */
export function getTierColor(tier: number | string): TierColor {
  // Tier can arrive as a string after React serialization.
  const numericTier = typeof tier === 'string' ? parseInt(tier, 10) : tier;
  
  if (numericTier <= 1) {
    return {
      bg: 'bg-emerald-500/20',
      text: 'text-emerald-800 dark:text-emerald-400',
      imageText: 'text-emerald-400',
      border: 'border-emerald-500/30',
    };
  } else if (numericTier === 2) {
    return {
      bg: 'bg-lime-500/20',
      text: 'text-lime-800 dark:text-lime-400',
      imageText: 'text-lime-400',
      border: 'border-lime-500/30',
    };
  } else if (numericTier === 3) {
    return {
      bg: 'bg-yellow-500/20',
      text: 'text-yellow-800 dark:text-yellow-400',
      imageText: 'text-yellow-400',
      border: 'border-yellow-500/30',
    };
  } else if (numericTier === 4) {
    return {
      bg: 'bg-orange-500/20',
      text: 'text-orange-800 dark:text-orange-400',
      imageText: 'text-orange-400',
      border: 'border-orange-500/30',
    };
  } else if (numericTier === 5) {
    return {
      bg: 'bg-orange-600/20',
      text: 'text-orange-900 dark:text-orange-500',
      imageText: 'text-orange-500',
      border: 'border-orange-600/30',
    };
  } else {
    return {
      bg: 'bg-red-500/20',
      text: 'text-red-800 dark:text-red-400',
      imageText: 'text-red-400',
      border: 'border-red-500/30',
    };
  }
}
