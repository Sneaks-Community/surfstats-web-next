import { createSocket } from 'node:dgram';
import { afterAll, expect, it, vi } from 'vitest';

// The real GameDig against a game server on this machine that loses the first two requests.
const LOST = 2;
let requests = 0;
const text = (s: string) => Buffer.from(`${s}\0`);
const server = createSocket('udp4');
server.on('message', (message, from) => {
  if (message[4] !== 0x54 || ++requests <= LOST) return; // 0x54 asks for the totals
  const totals = Buffer.from([0xda, 0x02, 3, 32, 1, 0x64, 0x6c, 0, 1]); // app 730, 3 connected, 32 slots, 1 bot
  server.send(
    Buffer.concat([Buffer.from([255, 255, 255, 255, 0x49, 17]), text('Surf'), text('surf_test'), text('csgo'), text('CS:GO'), totals, text('1'), text('')]),
    from.port, from.address
  );
});
await new Promise<void>((resolve) => { server.bind(0, '127.0.0.1', resolve); });
afterAll(() => { server.close(); });

vi.mock('../lib/env', () => ({ getServerConfigs: () => [{ name: 'Surf', ip: '127.0.0.1', port: server.address().port }] }));
vi.mock('../lib/cached-fetch', () => ({ cachedFetch: vi.fn() }));
vi.mock('../lib/logger', () => ({ default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { fetchServersFromGame } = await import('../lib/server-status');

it('keeps a server online when two requests in a row are lost', async () => {
  const [status] = await fetchServersFromGame();

  expect(status).toMatchObject({ online: true, players: 2, bots: 1, maxplayers: 32 });
}, 10_000);
