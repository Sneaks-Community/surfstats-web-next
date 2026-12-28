import { headers } from 'next/headers';
import { Search } from 'lucide-react';
import Link from '@/components/Link';
import MapNameList from '@/components/MapNameList';
import { closestMaps, getMapMetadataFromCache } from '@/lib/map-cache';
import { decodePageParam, validateMapName } from '@/lib/validators';

/** 404 for a map name: says which one, and offers a search and the nearest names. Next renders this
 * with every map page and passes no params, hence the path header and the early return. */
export default async function MapNotFound() {
  const path = (await headers()).get('x-pathname') ?? '';
  const mapname = validateMapName(decodePageParam(path.split('/')[2] ?? ''));
  if (mapname && (await getMapMetadataFromCache(mapname))) return null;

  const closest = mapname ? await closestMaps(mapname, 5) : [];

  return (
    <div className="mx-auto max-w-2xl space-y-6 py-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold text-text">Map Not Found</h1>
        <p className="text-text-muted wrap-anywhere">
          {mapname ? (
            <>There is no map called <span className="font-semibold text-text">{mapname}</span> here.</>
          ) : (
            'That is not a valid map name.'
          )}{' '}
          A map gets a page once it has a tier and at least one completion.
        </p>
      </div>

      <form action="/maps" className="flex gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-placeholder" aria-hidden />
          <input
            type="text"
            name="q"
            defaultValue={mapname ?? ''}
            aria-label="Search maps"
            placeholder="Search maps..."
            className="block w-full pl-10 pr-3 py-2 border border-border rounded-md leading-5 bg-background-secondary text-text placeholder-text-placeholder focus:outline-none focus:bg-surface focus:border-border-focus focus:ring-1 focus:ring-border-focus sm:text-sm transition-colors"
          />
        </div>
        <button type="submit" className="shrink-0 rounded-md bg-primary px-4 py-2 text-sm font-medium text-on-primary transition-opacity hover:opacity-90">
          Search Maps
        </button>
      </form>

      {closest.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-text">Closest Names</h2>
          <MapNameList maps={closest} />
        </section>
      )}

      <Link href="/maps" className="inline-block text-sm text-primary hover:underline">All maps →</Link>
    </div>
  );
}
