import { ChevronRight } from 'lucide-react';
import Link from '@/components/Link';
import TierBadge from '@/components/TierBadge';

/** Rows of map names with their tier, each row one link. */
export default function MapNameList({ maps }: { maps: ReadonlyArray<{ mapname: string; tier: number }> }) {
  return (
    <div className="bg-surface border border-border rounded-xl overflow-hidden divide-y divide-border">
      {maps.map((m) => (
        <Link
          key={m.mapname}
          href={`/maps/${m.mapname}`}
          className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-hover/50 transition-colors group"
        >
          <span className="font-medium text-primary group-hover:underline truncate">{m.mapname}</span>
          <span className="flex items-center gap-3 shrink-0">
            <TierBadge tier={m.tier} />
            <ChevronRight className="h-4 w-4 text-text-placeholder group-hover:text-text-muted transition-colors" />
          </span>
        </Link>
      ))}
    </div>
  );
}
