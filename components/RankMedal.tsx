// Gold, silver and bronze are a universal convention, hence not theme tokens; darker text in light.
const MEDALS: Record<number, string> = {
  1: 'border bg-yellow-500/20 text-yellow-800 dark:text-yellow-500 border-yellow-500/30',
  2: 'border bg-zinc-400/20 dark:bg-zinc-300/20 text-zinc-600 dark:text-zinc-300 border-zinc-400/50 dark:border-zinc-300/30',
  3: 'border bg-amber-700/20 text-amber-800 dark:text-amber-600 border-amber-700/30',
};

/** A rank in a ranking table or list: a medal circle for the top 3, a plain number after. */
export default function RankMedal({ rank }: { rank: number }) {
  return (
    <span
      className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full text-xs sm:text-sm font-bold tabular-nums ${MEDALS[rank] ?? 'text-text-muted'}`}
    >
      {rank.toLocaleString()}
    </span>
  );
}
