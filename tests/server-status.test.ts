import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();

vi.mock('gamedig', () => ({ GameDig: { query: () => query() } }));
vi.mock('../lib/env', () => ({ getServerConfigs: () => [{ name: 'Surf', ip: '192.0.2.1', port: 27015 }] }));
vi.mock('../lib/cached-fetch', () => ({ cachedFetch: vi.fn() }));
vi.mock('../lib/logger', () => ({ default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { fetchServersFromGame } = await import('../lib/server-status');

const named = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `player${i}`, raw: { time: i } }));

beforeEach(() => {
  vi.clearAllMocks();
});

// Shaped like GameDig's results: `numplayers` includes bots, and `players` holds the names left after
// it sets aside `numbots` of them.
describe('live server player counts', () => {
  it.each([
    ['only people', { numplayers: 3, numbots: 0, names: 3 }, { players: 3, bots: 0 }],
    ['people and bots', { numplayers: 5, numbots: 2, names: 3 }, { players: 3, bots: 2 }],
    ['only a bot', { numplayers: 1, numbots: 1, names: 0 }, { players: 0, bots: 1 }],
    ['nobody', { numplayers: 0, numbots: 0, names: 0 }, { players: 0, bots: 0 }],
    ['a hidden name list', { numplayers: 8, numbots: 1, names: 0 }, { players: 7, bots: 1 }],
    ['an incomplete name list', { numplayers: 12, numbots: 2, names: 4 }, { players: 10, bots: 2 }],
    ['no bot count', { numplayers: 5, numbots: undefined, names: 5 }, { players: 5, bots: 0 }],
    ['more bots than players', { numplayers: 1, numbots: 2, names: 0 }, { players: 0, bots: 1 }],
  ])('counts %s', async (_name, { numplayers, numbots, names }, expected) => {
    query.mockResolvedValue({ name: 'Surf', map: 'surf_test', numplayers, maxplayers: 32, ping: 20, players: named(names), raw: { numbots } });

    const [server] = await fetchServersFromGame();

    expect(server).toMatchObject({ online: true, ...expected, maxplayers: 32 });
    expect(server.playerList).toHaveLength(names);
  });
});
