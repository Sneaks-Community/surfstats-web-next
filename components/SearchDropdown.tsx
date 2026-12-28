'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from '@/components/Link';
import Image from 'next/image';
import PlayerAvatar from '@/components/PlayerAvatar';
import TierBadge from '@/components/TierBadge';
import { useRouter } from 'next/navigation';
import { Search, User, Map } from 'lucide-react';
import { useMapImagesUrl } from '@/lib/ClientConfigContext';
import { isMapQuery, mapImageUrl, MIN_SEARCH_LENGTH } from '@/lib/utils';
import { clientError } from '@/lib/client-logger';
import { getErrorMessage, isAbortError } from '@/lib/errors';
import { fetchJson } from '@/lib/fetch-json';
import { useDebounce } from '@/hooks/useDebounce';

interface PlayerResult {
  steamid: string;
  name: string;
  points: number;
  avatar: string | null;
  avatarmedium: string | null;
}

interface MapResult {
  mapname: string;
  tier: number;
}

interface SearchResponse {
  players: PlayerResult[];
  maps: MapResult[];
}

const DEBOUNCE_MS = 300;

export function SearchDropdown() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResponse>({ players: [], maps: [] });
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  // The term `results` answers, once a search for it completed; null before then, so an empty
  // list never reads as "no matches" while the first request is still out.
  const [resultsQuery, setResultsQuery] = useState<string | null>(null);


  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const mapImagesUrl = useMapImagesUrl();

  const totalResults = results.players.length + results.maps.length;
  const mapsFirst = isMapQuery(resultsQuery ?? '');
  const searchHref = `/search?q=${encodeURIComponent(query)}`;
  const noMatches = resultsQuery !== null && totalResults === 0 && error === null;

  // Aborts the previous request so a stale response can't overwrite a newer one.
  const performSearch = useCallback(async (searchQuery: string) => {
    if (searchQuery.length < MIN_SEARCH_LENGTH) {
      setResults({ players: [], maps: [] });
      setResultsQuery(null);
      setIsOpen(false);
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    abortControllerRef.current = new AbortController();

    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchJson<SearchResponse>(`/api/search?q=${encodeURIComponent(searchQuery)}`, {
        signal: abortControllerRef.current.signal,
      });
      // No setIsOpen here: a late response must not reopen a menu the user closed.
      setResults(data);
      setResultsQuery(searchQuery);
      setSelectedIndex(-1);
    } catch (error) {
      // Expected when a newer search cancels this one.
      if (isAbortError(error)) {
        return;
      }
      clientError(`Search error: ${getErrorMessage(error)}`);
      setResults({ players: [], maps: [] });
      setResultsQuery(null);
      // Surface it: a 429/503 must not read as "no matches".
      setError(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, []);

  const debouncedQuery = useDebounce(query, DEBOUNCE_MS);

  // Too short closes at once, not after the debounce.
  useEffect(() => {
    if (query.length >= MIN_SEARCH_LENGTH) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Syncing results with query length
    setResults({ players: [], maps: [] });
    setResultsQuery(null);
    setError(null);
    setIsOpen(false);
  }, [query]);

  useEffect(() => {
    if (debouncedQuery.length < MIN_SEARCH_LENGTH) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the request is the external system this syncs with
    void performSearch(debouncedQuery);
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [debouncedQuery, performSearch]);

  // Text typed before hydration fires no onChange, so read the field once; it opens the results
  // only if the visitor is still in it. After the effect above, which closes on an empty query.
  useEffect(() => {
    const input = inputRef.current;
    if (!input?.value) return;
    setQuery(input.value);
    setIsOpen(document.activeElement === input);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex(prev =>
          prev < (totalResults > 0 ? totalResults : -1) ? prev + 1 : prev
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex(prev => prev > 0 ? prev - 1 : -1);
        break;
      case 'Enter':
        e.preventDefault();
        if (selectedIndex >= 0) {
          navigateToSelected();
        } else if (query.length >= MIN_SEARCH_LENGTH) {
          // Same as the form submit, but client-side.
          router.push(searchHref);
        }
        setIsOpen(false);
        setSelectedIndex(-1);
        break;
      case 'Tab':
        setIsOpen(false);
        break;
      case 'Escape':
        e.preventDefault();
        setIsOpen(false);
        setSelectedIndex(-1);
        inputRef.current?.blur();
        break;
    }
  };

  // Options in display order: the two result sections, then the "All results" row.
  const navigateToSelected = () => {
    const players = results.players.map((player) => `/players/${player.steamid}`);
    const maps = results.maps.map((map) => `/maps/${map.mapname}`);
    const hrefs = [...(mapsFirst ? [...maps, ...players] : [...players, ...maps]), searchHref];
    if (hrefs[selectedIndex]) router.push(hrefs[selectedIndex]);
  };

  // The highlighted option belongs to the old text, so Enter must not open it after an edit.
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value);
    setSelectedIndex(-1);
    setIsOpen(true);
  };

  const handleInputFocus = () => {
    if (query.length >= MIN_SEARCH_LENGTH && (totalResults > 0 || noMatches)) {
      setIsOpen(true);
    }
  };

  const optionId = (index: number) => `search-option-${index}`;

  const showDropdown = isOpen && query.length >= MIN_SEARCH_LENGTH && (totalResults > 0 || error !== null || noMatches);

  const playersSection = results.players.length > 0 && (
    <div>
      <div className="px-3 py-1 text-xs font-medium text-text-muted uppercase tracking-wider flex items-center gap-1">
        <User className="h-3 w-3" />
        Players
      </div>
      {results.players.map((player, index) => {
        const itemIndex = (mapsFirst ? results.maps.length : 0) + index;
        return (
          <Link
            key={player.steamid}
            id={optionId(itemIndex)}
            href={`/players/${player.steamid}`}
            onClick={() => setIsOpen(false)}
            className={`flex items-center gap-2 px-3 py-1.5 hover:bg-surface-hover transition-colors ${
              selectedIndex === itemIndex ? 'bg-surface-hover' : ''
            }`}
            role="option"
            aria-selected={selectedIndex === itemIndex}
          >
            <PlayerAvatar src={player.avatarmedium} name={player.name} className="h-6 w-6 rounded-full text-[10px]" />
            <span className="text-text text-sm font-medium truncate flex-1">
              {player.name}
            </span>
            <span className="text-text-muted text-xs shrink-0">
              {player.points.toLocaleString()} pts
            </span>
          </Link>
        );
      })}
    </div>
  );

  const mapsSection = results.maps.length > 0 && (
    <div>
      <div className="px-3 py-1 text-xs font-medium text-text-muted uppercase tracking-wider flex items-center gap-1">
        <Map className="h-3 w-3" />
        Maps
      </div>
      {results.maps.map((map, index) => {
        const itemIndex = (mapsFirst ? 0 : results.players.length) + index;
        const imageSrc = mapImageUrl(mapImagesUrl, map.mapname);
        return (
          <Link
            key={map.mapname}
            id={optionId(itemIndex)}
            href={`/maps/${map.mapname}`}
            onClick={() => setIsOpen(false)}
            className={`flex items-center gap-2 px-3 py-1.5 hover:bg-surface-hover transition-colors ${
              selectedIndex === itemIndex ? 'bg-surface-hover' : ''
            }`}
            role="option"
            aria-selected={selectedIndex === itemIndex}
          >
            <div className="w-6 h-6 rounded bg-zinc-800 overflow-hidden shrink-0 relative">
              <Image
                src={imageSrc}
                alt=""
                fill
                sizes="24px"
                className="object-cover"
                unoptimized
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = 'none';
                }}
              />
            </div>
            <span className="text-text text-sm font-medium truncate flex-1">
              {map.mapname}
            </span>
            <TierBadge tier={map.tier} />
          </Link>
        );
      })}
    </div>
  );

  return (
    <div className="relative" ref={dropdownRef}>
      <form action="/search" method="GET" className="relative">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Search className="h-4 w-4 text-text-placeholder" />
        </div>
        <input
          ref={inputRef}
          type="text"
          name="q"
          value={query}
          onChange={handleInputChange}
          onFocus={handleInputFocus}
          onKeyDown={handleKeyDown}
          role="combobox"
          aria-label="Search players or maps"
          aria-controls="search-dropdown"
          aria-expanded={showDropdown}
          aria-activedescendant={selectedIndex >= 0 ? optionId(selectedIndex) : undefined}
          aria-autocomplete="list"
          className="block w-full pl-10 pr-3 py-2 border border-border rounded-md leading-5 bg-surface text-text placeholder-text-placeholder focus:outline-none focus:bg-background-secondary focus:border-border-focus focus:ring-1 focus:ring-border-focus sm:text-sm transition-colors"
          placeholder="Search players or maps..."
          autoComplete="off"
        />
        {isLoading && (
          <div className="absolute inset-y-0 right-0 pr-3 flex items-center">
            <div className="w-4 h-4 border-2 border-text-placeholder border-t-transparent rounded-full animate-spin" />
          </div>
        )}
      </form>

      {showDropdown && (
        <div
          id="search-dropdown"
          role="listbox"
          className="absolute z-50 mt-1 w-full bg-surface border border-border divide-y divide-border rounded-md shadow-lg"
        >
          {error && (
            <div className="px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-text-muted text-sm">Search failed: {error}</span>
              <button
                onClick={() => void performSearch(query)}
                className="text-primary text-sm font-medium hover:underline shrink-0"
              >
                Try again
              </button>
            </div>
          )}

          {noMatches && (
            <p className="px-3 py-2 text-text-muted text-sm">No players or maps match “{resultsQuery}”</p>
          )}

          {mapsFirst ? <>{mapsSection}{playersSection}</> : <>{playersSection}{mapsSection}</>}

          {totalResults > 0 && (
            <Link
              id={optionId(totalResults)}
              href={searchHref}
              onClick={() => setIsOpen(false)}
              className={`block truncate px-3 py-2 text-sm text-primary hover:bg-surface-hover transition-colors ${
                selectedIndex === totalResults ? 'bg-surface-hover' : ''
              }`}
              role="option"
              aria-selected={selectedIndex === totalResults}
            >
              All results for “{query.trim()}”
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
