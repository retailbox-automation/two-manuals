import { describe, expect, it, vi } from 'vitest';
import { MemoryPackCache, getOrBuildPack, packKey, type PackCache } from '../../src/cloud/packCache';
import type { Pack } from '../../src/schema';

const pack: Pack = {
  seat: 'demo-seat',
  car: 'sienna-2026',
  checks: ['a', 'b', 'c', 'd', 'e'].map((id) => ({
    id,
    title: `Check ${id}`,
    photo_must_show: 'x',
    seat_page: 44,
    car_page: 70,
    safety_tag: true,
  })),
};

describe('packKey', () => {
  it('joins normalised seat and car with a double underscore', () => {
    expect(packKey('Demo Seat 2026', 'Toyota Sienna (2026)')).toBe('demo-seat-2026__toyota-sienna-2026');
  });

  it('never produces a slash or an empty half', () => {
    const k = packKey('a/b', '  ');
    expect(k).not.toContain('/');
    expect(k.split('__').every((h) => h.length > 0)).toBe(true);
  });

  it('is stable for the same pair written differently', () => {
    expect(packKey('DEMO  seat', 'sienna_2026')).toBe(packKey('demo seat', 'Sienna 2026'));
  });
});

describe('getOrBuildPack', () => {
  it('returns the cached pack without calling the cloud', async () => {
    const cache = new MemoryPackCache();
    await cache.put('k', pack);
    const build = vi.fn();
    const out = await getOrBuildPack(cache, 'k', build);
    expect(out).toEqual({ pack, from: 'cache' });
    expect(build).not.toHaveBeenCalled();
  });

  it('builds and stores on a miss', async () => {
    const cache = new MemoryPackCache();
    const out = await getOrBuildPack(cache, 'k', async () => pack);
    expect(out.from).toBe('cloud');
    expect(await cache.get('k')).toEqual(pack);
  });

  it('rebuilds when the cached document is not a valid pack, and does not overwrite it', async () => {
    const put = vi.fn();
    const cache: PackCache = { get: async () => ({ seat: 'x' }) as unknown as Pack, put };
    const out = await getOrBuildPack(cache, 'k', async () => pack);
    expect(out.from).toBe('cloud');
    expect(put).not.toHaveBeenCalled();
  });

  it('still returns the built pack when the cache write fails', async () => {
    const cache: PackCache = {
      get: async () => null,
      put: async () => {
        throw new Error('permission-denied');
      },
    };
    const out = await getOrBuildPack(cache, 'k', async () => pack);
    expect(out).toMatchObject({ pack, from: 'cloud', cacheError: 'permission-denied' });
  });

  it('builds when the cache read fails (offline)', async () => {
    const cache: PackCache = {
      get: async () => {
        throw new Error('unavailable');
      },
      put: async () => {},
    };
    const out = await getOrBuildPack(cache, 'k', async () => pack);
    expect(out.from).toBe('cloud');
  });
});
