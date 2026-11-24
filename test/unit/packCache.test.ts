import { describe, expect, it, vi } from 'vitest';
import { MemoryPackCache, TwoLevelPackCache, getOrBuildPack, packKey, type PackCache } from '../../src/cloud/packCache';
import type { Pack } from '../../src/schema';

const pack: Pack = {
  seat: 'demo-seat',
  car: 'sienna',
  car_year: 2026,
  seat_edition: 'rev-2024-03',
  car_edition: 'om08082u',
  checks: ['a', 'b', 'c', 'd', 'e'].map((id) => ({
    id,
    title: `Check ${id}`,
    photo_must_show: 'x',
    seat_page: 44,
    car_page: 70,
    safety_tag: true,
  })),
};

const ED = { seat: 'Rev 2024-03', car: 'OM08082U' };

describe('packKey', () => {
  it('joins seat, car, model year and both manual editions with a double underscore', () => {
    expect(packKey('Demo Seat', 'Toyota Sienna', 2026, ED)).toBe('demo-seat__toyota-sienna__2026__rev-2024-03__om08082u');
  });

  it('never produces a slash or an empty part', () => {
    const k = packKey('a/b', '  ', 2026, { seat: ' ', car: '' });
    expect(k).not.toContain('/');
    expect(k.split('__').every((h) => h.length > 0)).toBe(true);
  });

  it('is stable for the same request written differently', () => {
    expect(packKey('DEMO  seat', 'sienna_le', 2026, { seat: 'REV 2024/03', car: 'om08082u' })).toBe(
      packKey('demo seat', 'Sienna LE', 2026, { seat: 'rev-2024-03', car: 'OM08082U' }),
    );
  });

  it('another model year or another manual edition never shares a pack (TM-05)', () => {
    const k = packKey('s', 'c', 2026, ED);
    expect(packKey('s', 'c', 2025, ED)).not.toBe(k);
    expect(packKey('s', 'c', 2026, { ...ED, car: 'OM0E232U' })).not.toBe(k);
    expect(packKey('s', 'c', 2026, { ...ED, seat: 'Rev 2022-01' })).not.toBe(k);
  });

  it('adds the child details that change the installation method', () => {
    expect(packKey('s', 'c', 2026, ED, { direction: 'forward', childWeightLb: 31 })).toBe('s__c__2026__rev-2024-03__om08082u__forward-31lb');
    expect(packKey('s', 'c', 2026, ED, { direction: 'rear' })).toBe('s__c__2026__rev-2024-03__om08082u__rear');
    expect(packKey('s', 'c', 2026, ED, { childWeightLb: 31.6 })).toBe('s__c__2026__rev-2024-03__om08082u__32lb');
    expect(packKey('s', 'c', 2026, ED, {})).toBe('s__c__2026__rev-2024-03__om08082u');
  });

  it('different children never share a pack', () => {
    expect(packKey('s', 'c', 2026, ED, { direction: 'rear', childWeightLb: 20 })).not.toBe(
      packKey('s', 'c', 2026, ED, { direction: 'forward', childWeightLb: 20 }),
    );
  });

  it('matches the key pattern the Firestore rules accept', () => {
    const rule = /^[a-z0-9-]{1,60}__[a-z0-9-]{1,60}__(19|20|21)[0-9]{2}__[a-z0-9-]{1,40}__[a-z0-9-]{1,40}(__[a-z0-9-]{1,40})?$/;
    const long = 'x'.repeat(200);
    for (const k of [
      packKey('Demo Seat', 'Toyota Sienna', 2026, ED),
      packKey(long, long, 1990, { seat: long, car: long }, { direction: 'forward', childWeightLb: 65 }),
    ])
      expect(k).toMatch(rule);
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

  it('rebuilds when a valid-looking cached pack fails the caller check (pages, seat, car)', async () => {
    const cache = new MemoryPackCache();
    await cache.put('k', { ...pack, car: 'some-other-car' });
    const fresh = { ...pack };
    const out = await getOrBuildPack(cache, 'k', async () => fresh, (p) => p.car === 'sienna-2026');
    expect(out).toMatchObject({ from: 'cloud', pack: fresh });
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

describe('TwoLevelPackCache', () => {
  it('reads the shared (read-only) cache first, then the user cache', async () => {
    const shared = new MemoryPackCache();
    const user = new MemoryPackCache();
    await user.put('k', { ...pack, seat: 'user-copy' });
    const c = new TwoLevelPackCache(shared, user);
    expect((await c.get('k'))!.seat).toBe('user-copy');
    await shared.put('k', pack);
    expect((await c.get('k'))!.seat).toBe('demo-seat');
  });

  it('writes only to the user cache', async () => {
    const shared = new MemoryPackCache();
    const user = new MemoryPackCache();
    await new TwoLevelPackCache(shared, user).put('k', pack);
    expect(await shared.get('k')).toBeNull();
    expect(await user.get('k')).toEqual(pack);
  });

  it('falls back to the user cache when the shared read fails', async () => {
    const shared: PackCache = { get: async () => Promise.reject(new Error('denied')), put: async () => {} };
    const user = new MemoryPackCache();
    await user.put('k', pack);
    expect(await new TwoLevelPackCache(shared, user).get('k')).toEqual(pack);
  });
});
