import { Mountain } from 'lucide-react';
import Link from '@/components/Link';
import MapImage from '@/components/MapImage';
import MapLinkWithPreview from '@/components/MapLinkWithPreview';
import { getTierColor } from '@/lib/tierColors';
import { mapImageUrl } from '@/lib/utils';

export interface FeaturedMapEntry {
  mapname: string;
  tier: number;
  completions: number;
}

/** Thumbnail grid of the most-completed maps, giving newcomers an obvious place to start. */
export default function FeaturedMaps({
  maps,
  mapImagesUrl,
}: {
  maps: FeaturedMapEntry[];
  mapImagesUrl: string;
}) {
  if (maps.length === 0) return null;

  return (
    // Three rows even with fewer maps, so a small site's thumbnails keep the size of a full grid.
    <div className="grid grid-cols-2 sm:grid-cols-3 sm:grid-rows-3 gap-3 p-4 flex-1 auto-rows-fr">
      {maps.map((m) => (
        <div
          key={m.mapname}
          className="group flex flex-col rounded-lg overflow-hidden border border-border bg-surface-hover/30 hover:border-border-hover transition-colors"
        >
          {/* Duplicates the name link, so it stays out of the tab order and a11y tree. */}
          <Link
            href={`/maps/${m.mapname}`}
            tabIndex={-1}
            aria-hidden
            className="relative flex-1 min-h-24 overflow-hidden"
          >
            <MapImage
              src={mapImageUrl(mapImagesUrl, m.mapname)}
              alt={`${m.mapname} thumbnail`}
              unoptimized
              fill
              // Above the fold on desktop, where any of these equal-size thumbnails can be the LCP.
              loading="eager"
              className="object-cover transition-transform duration-300 group-hover:scale-105"
              referrerPolicy="no-referrer"
            />
            {/* Solid dark chip, not the translucent TierBadge, so the tier stays legible over
                bright skies (same as the /maps grid). */}
            <div className="absolute top-2 left-2">
              <span
                className={`flex items-center gap-1 rounded-md bg-black/60 backdrop-blur-sm px-2 py-1 text-xs font-bold uppercase tracking-wider ring-1 ring-white/10 ${getTierColor(m.tier).imageText}`}
              >
                <Mountain className="h-3 w-3" />
                T{m.tier}
              </span>
            </div>
          </Link>
          <div className="p-2.5">
            <MapLinkWithPreview mapname={m.mapname}>{m.mapname}</MapLinkWithPreview>
            <div className="text-xs text-text-muted mt-1 tabular-nums">
              {m.completions.toLocaleString()} completions
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
