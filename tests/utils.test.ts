import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatPlaytime,
  formatPlaytimeToggle,
  formatTime,
  isSurfMap,
  mapImageUrl,
  matchesQuery,
  parseIntParam,
  sortRecords,
  wrDiff,
  matchMapName,
  mapNameDistance,
  compareMaps,
  formatTimeDiff,
  isValidTimeZone,
  getDisplayTz,
  DEFAULT_DISPLAY_TZ,
  relatedMaps,
  nameInitials,
} from '../lib/utils';

// Every page route clamps `?page=` through this; a NaN must never reach an OFFSET.
describe('parseIntParam', () => {
  it('falls back on missing or non-numeric input', () => {
    expect(parseIntParam(undefined)).toBe(1);
    expect(parseIntParam(null)).toBe(1);
    expect(parseIntParam('abc')).toBe(1);
    expect(parseIntParam('', { fallback: 7 })).toBe(7);
  });

  it('clamps to the range', () => {
    expect(parseIntParam('-5')).toBe(1);
    expect(parseIntParam('9999999', { max: 42 })).toBe(42);
    expect(parseIntParam('3', { min: 5 })).toBe(5);
    expect(parseIntParam('0', { min: 0 })).toBe(0);
  });

  it('takes the leading integer of a mixed value', () => {
    expect(parseIntParam('12abc')).toBe(12);
    expect(parseIntParam('3.9')).toBe(3);
  });
});

describe('formatTime', () => {
  it('pads seconds so times sort and align', () => {
    expect(formatTime(65.5)).toBe('1:05.500');
    expect(formatTime(9.123)).toBe('0:09.123');
    expect(formatTime(0)).toBe('0:00.000');
    expect(formatTime(605.789)).toBe('10:05.789');
    expect(formatTime(3600)).toBe('60:00.000');
  });

  it('carries a rounded-up second into the minute', () => {
    expect(formatTime(59.9994)).toBe('0:59.999');
    expect(formatTime(59.9999)).toBe('1:00.000');
    expect(formatTime(3599.9999)).toBe('60:00.000');
  });
});

describe('formatPlaytime', () => {
  it('omits days only when there are none', () => {
    expect(formatPlaytime(0)).toBe('0h 0m');
    expect(formatPlaytime(3600)).toBe('1h 0m');
    expect(formatPlaytime(451_200)).toBe('5d 5h 20m');
    expect(formatPlaytimeToggle(451_200)).toBe('125h 20m');
  });
});

// The zone is explicit, so server and client renders can't silently default to different zones.
describe('formatDate', () => {
  it('formats in the given zone and survives bad input', () => {
    // month and day are both 'numeric', so neither is zero-padded
    expect(formatDate('2026-02-24T19:15:18.000Z', 'UTC')).toBe('2/24/2026');
    expect(formatDate(new Date('2026-01-01T00:00:00.000Z'), 'UTC')).toBe('1/1/2026');
    expect(formatDate('2026-12-31T23:59:59.000Z', 'UTC')).toBe('12/31/2026');
    expect(formatDate(null, 'UTC')).toBe('N/A');
    expect(formatDate('', 'UTC')).toBe('N/A');
    expect(formatDate('not a date', 'UTC')).toBe('N/A');
  });

  it('renders the same instant on a different calendar day per zone', () => {
    // 00:30 UTC is still the previous evening in New York.
    expect(formatDate('2026-03-10T00:30:00.000Z', 'UTC')).toBe('3/10/2026');
    expect(formatDate('2026-03-10T00:30:00.000Z', 'America/New_York')).toBe('3/9/2026');
  });

  it('falls back to N/A rather than throwing on an unknown zone', () => {
    expect(formatDate('2026-02-24T19:15:18.000Z', 'Not/AZone')).toBe('N/A');
  });
});

describe('isValidTimeZone / getDisplayTz', () => {
  it('accepts real IANA zones and rejects junk', () => {
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('reads DISPLAY_TZ, falling back to UTC when unset or unknown', () => {
    const original = process.env.DISPLAY_TZ;
    try {
      delete process.env.DISPLAY_TZ;
      expect(getDisplayTz()).toBe(DEFAULT_DISPLAY_TZ);

      process.env.DISPLAY_TZ = 'Europe/Berlin';
      expect(getDisplayTz()).toBe('Europe/Berlin');

      // An invalid value would otherwise throw inside a render.
      process.env.DISPLAY_TZ = 'Not/AZone';
      expect(getDisplayTz()).toBe(DEFAULT_DISPLAY_TZ);
    } finally {
      if (original === undefined) delete process.env.DISPLAY_TZ;
      else process.env.DISPLAY_TZ = original;
    }
  });
});

describe('mapImageUrl', () => {
  it('replaces anything outside the map-name charset', () => {
    expect(mapImageUrl('https://cdn/', 'surf_utopia')).toBe('https://cdn/surf_utopia.jpg');
    expect(mapImageUrl('https://cdn/', '../../etc/passwd')).toBe(
      'https://cdn/______etc_passwd.jpg'
    );
    expect(mapImageUrl('https://cdn/', null)).toBe('https://cdn/.jpg');
  });
});

// Server cards link only surf maps; KZ/Bhop maps have no ckSurf map page.
describe('isSurfMap', () => {
  it('accepts only names with the surf_ prefix', () => {
    expect(isSurfMap('surf_beginner')).toBe(true);
    expect(isSurfMap('kz_beginnerblock_go')).toBe(false);
    expect(isSurfMap('bhop_arcane')).toBe(false);
    expect(isSurfMap('workshop/123/surf_beginner')).toBe(false);
    expect(isSurfMap(undefined)).toBe(false);
  });

  // The name comes from a game server's reply and becomes a link, so only map-page names pass.
  it('rejects names no map page can have', () => {
    expect(isSurfMap('surf_beginner/../../players')).toBe(false);
    expect(isSurfMap('surf_beginner/../..//evil.example/x')).toBe(false);
    expect(isSurfMap('surf_beginner\u00a0')).toBe(false);
    expect(isSurfMap(`surf_${'a'.repeat(123)}`)).toBe(true);
    expect(isSurfMap(`surf_${'a'.repeat(124)}`)).toBe(false);
  });
});

describe('sortRecords and matchesQuery', () => {
  it('sorts a copy in both directions', () => {
    const rows = [{ n: 2 }, { n: 1 }, { n: 3 }];
    const asc = sortRecords(rows, 'asc', (a, b) => a.n - b.n);

    expect(asc.map((r) => r.n)).toEqual([1, 2, 3]);
    expect(sortRecords(rows, 'desc', (a, b) => a.n - b.n).map((r) => r.n)).toEqual([3, 2, 1]);
    expect(rows.map((r) => r.n)).toEqual([2, 1, 3]);
  });

  it('matches case-insensitively across fields', () => {
    expect(matchesQuery('UTOPIA', 'surf_utopia', 'author')).toBe(true);
    expect(matchesQuery('nope', 'surf_utopia', 'author')).toBe(false);
  });
});

// Shared by both record tables; each uses wrDiff as a sort comparator.
describe('wrDiff and formatTimeDiff', () => {
  it('sorts records with no WR last, whichever direction', () => {
    const rows = [
      { time: 70, wr: 60 },
      { time: 65, wr: null },
      { time: 61, wr: 60 },
    ];
    const sorted = sortRecords(rows, 'asc', (a, b) => wrDiff(a.time, a.wr) - wrDiff(b.time, b.wr));

    expect(sorted.map(r => r.time)).toEqual([61, 70, 65]);
  });

  it('renders the gap, and a dash for the record itself', () => {
    expect(formatTimeDiff(70, 60)).toBe('+0:10.000');
    expect(formatTimeDiff(60, 60)).toBe('-');
    expect(formatTimeDiff(59, 60)).toBe('-'); // a new record beside an older cached one
    expect(formatTimeDiff(70, null)).toBe('-');
    expect(formatTimeDiff(100.99996, 41)).toBe('+1:00.000');
  });
});

describe('relatedMaps', () => {
  const mk = (mapname: string, tier: number, extra: Partial<{ stages: number; checkpoints: number; bonuses: number; wr_time: number | null; mappersteam: string | null }> = {}) =>
    ({ mapname, tier, stages: 0, checkpoints: 0, bonuses: 0, wr_time: 60, mappersteam: null, ...extra });
  const names = (list: Array<{ mapname: string }>) => list.map((m) => m.mapname);

  // Alphabetical order disagrees with similarity order on purpose.
  const maps = [
    mk('surf_a', 3, { stages: 8, mappersteam: 'STEAM_1:0:1' }),
    mk('surf_b', 3, { checkpoints: 2 }),
    mk('surf_c', 3, { stages: 2, bonuses: 1, mappersteam: 'STEAM_1:0:1' }),
    mk('surf_d', 3, { stages: 2, bonuses: 1, wr_time: 30 }),
    mk('surf_e', 3, { stages: 2 }),
    mk('surf_f', 3, { checkpoints: 9, mappersteam: 'STEAM_1:0:1' }),
    mk('surf_g', 2, { checkpoints: 2 }),
    mk('surf_h', 4, { checkpoints: 2 }),
    mk('surf_i', 3, { stages: 5, mappersteam: 'STEAM_1:0:1' }),
    mk('surf_j', 1),
    mk('surf_k', 6, { mappersteam: 'STEAM_1:0:2' }),
  ];
  // Expected order: j g | b f | e d c i a | h | k

  it('orders by tier, type, stage or checkpoint count, bonuses, then WR time', () => {
    expect(names(relatedMaps(maps, maps[4]).similar)).toEqual(['g', 'b', 'f', 'd', 'c', 'i'].map((n) => `surf_${n}`));
  });

  it('shifts the window at the ends instead of wrapping', () => {
    expect(names(relatedMaps(maps, maps[9]).similar)).toEqual(['g', 'b', 'f', 'e', 'd', 'c'].map((n) => `surf_${n}`));
    expect(names(relatedMaps(maps, maps[10]).similar)).toEqual(['e', 'd', 'c', 'i', 'a', 'h'].map((n) => `surf_${n}`));
  });

  it('links every map from at least one other map', () => {
    const linked = new Set(maps.flatMap((m) => names(relatedMaps(maps, m).similar)));
    expect(maps.filter((m) => !linked.has(m.mapname))).toEqual([]);
  });

  it('groups by mapper Steam ID in similarity order, and skips maps without one', () => {
    expect(names(relatedMaps(maps, maps[0]).sameMapper)).toEqual(['surf_f', 'surf_c', 'surf_i']);
    expect(relatedMaps(maps, maps[1]).sameMapper).toEqual([]);
  });

  it('returns nothing when the map has no other map to list', () => {
    expect(relatedMaps([maps[10]], maps[10])).toEqual({ similar: [], sameMapper: [] });
    expect(relatedMaps(maps, maps[10]).sameMapper).toEqual([]);
  });
});

describe('nameInitials', () => {
  it('takes the first letter or digit of the first two words, skipping tags and symbols', () => {
    expect(nameInitials('spokey gost')).toBe('SG');
    expect(nameInitials('the ultimate power walker')).toBe('TU');
    expect(nameInitials('Mr.Dragon')).toBe('M');
    expect(nameInitials('[TAG] ★ 1337')).toBe('T1');
    expect(nameInitials('élan')).toBe('É');
  });

  it('falls back to ? for a name with no letters or digits', () => {
    expect(nameInitials('')).toBe('?');
    expect(nameInitials(null)).toBe('?');
    expect(nameInitials('★ ~~')).toBe('?');
  });
});

describe('matchMapName', () => {
  it('grades exact, prefix and contained matches, with the surf_ prefix optional', () => {
    expect(matchMapName('surf_beginner', 'SURF_BEGINNER')).toBe(0);
    expect(matchMapName('surf_beginner', 'beginner')).toBe(0);
    expect(matchMapName('surf_beginner', 'surf beginner')).toBe(0);
    expect(matchMapName('surf_beginner', 'surf_b')).toBe(1);
    expect(matchMapName('surf_beginner', 'beg')).toBe(1);
    expect(matchMapName('surf_beginner', 'ginner')).toBe(2);
    expect(matchMapName('surf_beginner', 'mesa')).toBeNull();
  });
});

describe('mapNameDistance', () => {
  it('counts edits, ignoring case and the surf_ prefix', () => {
    expect(mapNameDistance('surf_beginer', 'surf_beginner')).toBe(1);
    expect(mapNameDistance('Mesa', 'surf_mesa')).toBe(0);
    expect(mapNameDistance('surf_', 'surf_abc')).toBe(3);
  });
});

describe('compareMaps', () => {
  it('orders by name, by completions, or by tier with completions within it', () => {
    const maps = [
      { mapname: 'surf_a', tier: 2, completions: 5 },
      { mapname: 'surf_b', tier: 1, completions: 5 },
      { mapname: 'surf_c', tier: 1, completions: 9 },
    ];
    const order = (sort: 'name' | 'completions' | 'tier') => [...maps].reverse().sort(compareMaps(sort)).map((m) => m.mapname.slice(-1)).join('');
    expect(order('name')).toBe('abc');
    expect(order('completions')).toBe('cab');
    expect(order('tier')).toBe('cba');
  });
});
