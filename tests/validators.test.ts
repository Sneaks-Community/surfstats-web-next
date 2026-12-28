import { describe, expect, it } from 'vitest';
import {
  EMPTY_SEARCH,
  decodePageParam,
  validateMapName,
  validatePlayerName,
  validateRecordSort,
  validateSearchQuery,
  validateSteamId,
} from '../lib/validators';

describe('validateSteamId', () => {
  it('accepts SteamID2 and SteamID64', () => {
    expect(validateSteamId('STEAM_1:0:12345')).toBe('STEAM_1:0:12345');
    expect(validateSteamId('STEAM_0:1:7')).toBe('STEAM_0:1:7');
    expect(validateSteamId('76561197960287930')).toBe('76561197960287930');
    expect(validateSteamId('  STEAM_1:0:12345  ')).toBe('STEAM_1:0:12345');
  });

  it('rejects malformed input', () => {
    for (const bad of ['', 'STEAM_1:2:5', 'STEAM_6:0:5', "STEAM_1:0:1' OR 1=1", 'abc']) {
      expect(validateSteamId(bad)).toBeNull();
    }
  });
});

describe('validateMapName', () => {
  it('accepts the ckSurf charset and rejects anything else', () => {
    expect(validateMapName('surf_beginner_hell')).toBe('surf_beginner_hell');
    expect(validateMapName('surf-utopia-v3')).toBe('surf-utopia-v3');
    expect(validateMapName('')).toBeNull();
    expect(validateMapName('foo.bar')).toBeNull();
    expect(validateMapName('surf_%')).toBeNull();
    expect(validateMapName('a'.repeat(129))).toBeNull();
  });
});

describe('validateSearchQuery', () => {
  it('sanitizes without rejecting ordinary queries', () => {
    expect(validateSearchQuery('surf')).toBe('surf');
    expect(validateSearchQuery('  surf   utopia ')).toBe('surf utopia');
    expect(validateSearchQuery('surf_1day')).toBe('surf_1day');
  });

  // Junk that sanitizes away must not reach the DB as LIKE '%%', which matches
  // every row in ck_playerrank.
  it('strips dangerous characters, which can empty the query entirely', () => {
    expect(validateSearchQuery('<<<<')).toBe('');
    expect(validateSearchQuery('&&&&&')).toBe('');
    expect(validateSearchQuery('<script>x')).toBe('scriptx');
  });

  it('escapes the LIKE wildcard but leaves underscore alone', () => {
    expect(validateSearchQuery('100%')).toBe('100\\%');
    expect(validateSearchQuery('a_b')).toBe('a_b');
  });

  it('returns an empty string for missing or oversized input', () => {
    expect(validateSearchQuery(undefined)).toBe('');
    expect(validateSearchQuery('')).toBe('');
    expect(validateSearchQuery('a'.repeat(101))).toBe('');
  });

  it('keeps every script and emoji, but refuses control characters and broken surrogates', () => {
    for (const name of ['café', 'им cinder', 'مريض نفسي', '小明明', 'a😀b']) {
      expect(validateSearchQuery(name)).toBe(name);
    }
    expect(validateSearchQuery('a\u0000bc')).toBe('');
    expect(validateSearchQuery('abc\ud83d')).toBe('');
  });

  // The warmer writes playersListKey(page, ''); the read path writes
  // playersListKey(page, EMPTY_SEARCH). Drift here warms pages nobody reads.
  it('mints an empty branded term equal to the warmer key', () => {
    expect(EMPTY_SEARCH).toBe('');
  });
});

describe('validatePlayerName', () => {
  it('trims, and falls back to Unknown for missing, blank or overlong names', () => {
    expect(validatePlayerName('bhop enjoyer')).toBe('bhop enjoyer');
    expect(validatePlayerName(null)).toBe('Unknown');
    expect(validatePlayerName(undefined)).toBe('Unknown');
    expect(validatePlayerName('')).toBe('Unknown');
    expect(validatePlayerName('   ')).toBe('Unknown');
    expect(validatePlayerName('n'.repeat(65))).toBe('Unknown');
  });
});

// The pair picks a fixed ORDER BY on the server, so anything off the list must be refused, not passed on.
describe('validateRecordSort', () => {
  it('defaults to rank ascending', () => {
    expect(validateRecordSort(null, null)).toEqual({ sort: 'rank', dir: 'asc' });
    expect(validateRecordSort('date', null)).toEqual({ sort: 'date', dir: 'asc' });
  });

  it('accepts every column in both directions', () => {
    for (const sort of ['rank', 'player', 'time', 'speed', 'wrDiff', 'date']) {
      expect(validateRecordSort(sort, 'desc')).toEqual({ sort, dir: 'desc' });
    }
  });

  it('refuses unknown values', () => {
    expect(validateRecordSort('name; DROP TABLE ck_playertimes', 'asc')).toBeNull();
    expect(validateRecordSort('time', 'sideways')).toBeNull();
    expect(validateRecordSort('', null)).toBeNull();
  });
});

// Pages get route params percent-encoded (`/players/STEAM_1:0:5` arrives as `STEAM_1%3A0%3A5`).
describe('decodePageParam', () => {
  it('decodes an encoded SteamID so it validates', () => {
    expect(validateSteamId(decodePageParam('STEAM_1%3A1%3A572471663'))).toBe('STEAM_1:1:572471663');
  });

  it('leaves plain values unchanged', () => {
    expect(decodePageParam('surf_frost')).toBe('surf_frost');
  });

  it('returns a malformed escape as-is for the validator to reject, without throwing', () => {
    expect(decodePageParam('%')).toBe('%');
    expect(validateSteamId(decodePageParam('%'))).toBeNull();
    expect(validateMapName(decodePageParam('surf_%zz'))).toBeNull();
  });
});
