import Link from '@/components/Link';
import PlayerAvatar from '@/components/PlayerAvatar';
import CountryBadge from '@/components/CountryBadge';
import RankMedal from '@/components/RankMedal';

export interface TopPlayerEntry {
  steamid: string;
  name: string;
  country: string;
  points: number;
  finishedmaps: number;
  rank: number;
  /** Steam avatar URL (medium), or null when unavailable. */
  avatar: string | null;
}

/** Top-ranked players preview, giving newcomers something to climb toward. */
export default function TopPlayersPreview({ players }: { players: TopPlayerEntry[] }) {
  if (players.length === 0) return null;

  return (
    <ol className="divide-y divide-border">
      {players.map((p) => (
        <li key={p.steamid}>
          <Link
            href={`/players/${p.steamid}`}
            className="group flex items-center gap-3 px-4 py-2.5 hover:bg-surface-hover/50 transition-colors"
          >
            <RankMedal rank={p.rank} />
            <PlayerAvatar src={p.avatar} name={p.name} className="h-9 w-9 rounded-full text-xs" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-primary group-hover:underline truncate">{p.name || 'Unknown'}</div>
              <div className="mt-0.5">
                <CountryBadge countryCode={p.country} />
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-sm font-semibold text-text tabular-nums">{p.points.toLocaleString()}</div>
              <div className="text-xs text-text-muted tabular-nums">{p.finishedmaps.toLocaleString()} maps</div>
            </div>
          </Link>
        </li>
      ))}
    </ol>
  );
}
