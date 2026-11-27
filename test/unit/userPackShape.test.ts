import { describe, expect, it, vi } from 'vitest';

const written: Array<Record<string, unknown>> = [];
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: async () => ({ exists: () => false }),
  setDoc: async (_ref: unknown, data: Record<string, unknown>) => {
    written.push(data);
  },
  serverTimestamp: () => 'ts',
}));

import { FirestorePackCache } from '../../src/cloud/packCache';
import type { Pack } from '../../src/schema';

describe("a user's own pack keeps only what firestore.rules accepts", () => {
  it('writes six fields per check and no reminders (quotes and method stay in shared packs)', async () => {
    const pack: Pack = {
      seat: 's',
      car: 'c',
      car_year: 2026,
      seat_edition: 'r1',
      car_edition: 'o1',
      checks: [
        {
          id: 'a',
          title: 'A',
          photo_must_show: 'x',
          seat_page: 1,
          car_page: null,
          safety_tag: true,
          seat_quote: 'Attach it.',
          install_path: 'lower_anchors',
        },
      ],
      reminders: [{ id: 'r', text: 'Harness at the shoulders', seat_page: 1, car_page: null }],
    };
    await new FirestorePackCache({} as never, 'users/u/packs', 'u', 'm').put('k', pack);
    const d = written[0]!;
    expect(Object.keys(d).sort()).toEqual(['car', 'car_edition', 'car_year', 'checks', 'createdAt', 'createdBy', 'model', 'seat', 'seat_edition'].sort());
    expect(Object.keys((d.checks as object[])[0]!).sort()).toEqual(['car_page', 'id', 'photo_must_show', 'safety_tag', 'seat_page', 'title']);
  });
});
