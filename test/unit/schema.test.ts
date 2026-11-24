import { describe, expect, it } from 'vitest';
import { PackSchema, VerdictSchema, parsePack, parseVerdict } from '../../src/schema';

const check = (over: Record<string, unknown> = {}) => ({
  id: 'tether_hook_on_anchor',
  title: 'Top tether hook clipped to the tether anchor',
  photo_must_show: 'The metal tether hook closed around the anchor bar behind the seat.',
  seat_page: 44,
  car_page: 79,
  safety_tag: true,
  ...over,
});

const pack = (checks: unknown[], over: Record<string, unknown> = {}) => ({
  seat: 'demo-seat',
  car: 'sienna',
  car_year: 2026,
  seat_edition: 'rev-2024-03',
  car_edition: 'om08082u',
  checks,
  ...over,
});

describe('PackSchema', () => {
  it('accepts a pack of 5 checks with pages', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const r = PackSchema.safeParse(pack(ids.map((id) => check({ id }))));
    expect(r.success).toBe(true);
  });

  it('rejects a check where both pages are missing', () => {
    const r = PackSchema.safeParse(pack([check({ seat_page: null, car_page: null })]));
    expect(r.success).toBe(false);
  });

  it('accepts a check that cites only one manual', () => {
    const r = PackSchema.safeParse(pack([check({ seat_page: null })]));
    expect(r.success).toBe(true);
  });

  it('rejects duplicate check ids', () => {
    const r = PackSchema.safeParse(pack([check(), check()]));
    expect(r.success).toBe(false);
  });

  it('rejects non-positive page numbers', () => {
    expect(PackSchema.safeParse(pack([check({ car_page: 0 })])).success).toBe(false);
    expect(PackSchema.safeParse(pack([check({ car_page: 3.5 })])).success).toBe(false);
  });

  it('rejects more than 7 checks', () => {
    const many = Array.from({ length: 8 }, (_, i) => check({ id: `c${i}` }));
    expect(PackSchema.safeParse(pack(many)).success).toBe(false);
  });

  it('needs the model year and both manual editions', () => {
    const ok = [check()];
    expect(PackSchema.safeParse(pack(ok)).success).toBe(true);
    for (const over of [
      { car_year: undefined },
      { car_year: '2026' },
      { car_year: 1989 },
      { car_year: 2026.5 },
      { seat_edition: undefined },
      { car_edition: 'OM08082U' },
      { car_edition: '' },
      { seat_edition: 'x'.repeat(41) },
    ])
      expect(PackSchema.safeParse(pack(ok, over)).success, JSON.stringify(over)).toBe(false);
  });

  it('parsePack throws a readable error on bad input', () => {
    expect(() => parsePack({ seat: 'x' })).toThrow(/pack/i);
  });
});

describe('VerdictSchema', () => {
  const v = (over: Record<string, unknown> = {}) => ({
    check_id: 'tether_hook_on_anchor',
    result: 'NOT_SHOWN',
    reason: 'The hook is not on the anchor.',
    source: 'device',
    model: 'chrome-prompt-api',
    ...over,
  });

  it('accepts a device verdict', () => {
    expect(VerdictSchema.safeParse(v()).success).toBe(true);
  });

  it('accepts only SHOWN, NOT_SHOWN, UNSURE', () => {
    expect(VerdictSchema.safeParse(v({ result: 'SAFE' })).success).toBe(false);
  });

  it('accepts only device or cloud as source', () => {
    expect(VerdictSchema.safeParse(v({ source: 'server' })).success).toBe(false);
  });

  it('rejects a reason longer than 120 characters', () => {
    expect(VerdictSchema.safeParse(v({ reason: 'x'.repeat(121) })).success).toBe(false);
  });

  it('parseVerdict truncates a long model reason to 120 characters', () => {
    const out = parseVerdict(v({ reason: 'y'.repeat(300) }));
    expect(out.reason.length).toBe(120);
  });
});
