import { describe, expect, it, vi } from 'vitest';

describe('cacheLock', () => {
  // Next loads lib modules once per bundle; a lock per copy would let two copies query one key.
  it('shares in-flight loads across module copies', async () => {
    const { cacheLock } = await import('../lib/cache-lock');
    vi.resetModules();
    const copy = await import('../lib/cache-lock');

    let resolve: (value: number) => void = () => undefined;
    const load = new Promise<number>((r) => (resolve = r)); // one promise, so a second call can't hang
    const factory = vi.fn(() => load);
    const first = cacheLock.acquire('k', factory);
    const second = copy.cacheLock.acquire('k', factory);
    resolve(1);

    expect(await Promise.all([first, second])).toEqual([1, 1]);
    expect(factory).toHaveBeenCalledTimes(1);
  });
});
