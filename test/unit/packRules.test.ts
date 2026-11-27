import { describe, expect, it } from 'vitest';
import { buildPack, verifiedQuote, type PackRequest } from '../../src/cloud/packBuilder';
import type { PromptModel } from '../../src/ai/types';

const req: PackRequest = {
  seat: 'convertible-demo',
  car: 'minivan-demo',
  carYear: 2026,
  editions: { seat: 'rev-1', car: 'om-1' },
  sections: [
    {
      manual: 'seat',
      title: 'Forward-facing installation',
      firstPage: 60,
      lastPage: 72,
      content: {
        kind: 'text',
        pages: [
          { page: 64, text: 'Attach both LATCH Connectors to the vehicle LATCH anchor bars.\nPush down firmly.' },
          { page: 66, text: 'Locate Tether Anchor in your vehicle. Attach Tether Hook. Pull Tether Adjuster strap to tighten.' },
          { page: 68, text: 'Route vehicle lap-shoulder belt through the red FORWARD-FACING seat belt path. Buckle the vehicle belt.' },
        ],
      },
    },
    {
      manual: 'car',
      title: 'Child safety',
      firstPage: 65,
      lastPage: 84,
      content: { kind: 'text', pages: [{ page: 80, text: 'Pass the top tether strap under the head restraint, between the head restraint supports.' }] },
    },
  ],
};

function model(reply: object): PromptModel {
  return { generate: async () => ({ text: JSON.stringify(reply), source: 'cloud', model: 'gemini-3.5-flash-lite' }) };
}
const base = (over: object) => ({
  seat_quote: null,
  car_quote: null,
  install_path: null,
  safety_tag: true,
  ...over,
});
const limits = { minChecks: 3, maxChecks: 7 };

describe('pack rules (CT2711-TMWEB task 3)', () => {
  it('keeps word-for-word quotes, drops paraphrases', async () => {
    const out = await buildPack(
      req,
      model({
        checks: [
          base({ id: 'hook', title: 'Tether hook on the anchor', photo_must_show: 'The hook closed on the anchor.', seat_page: 66, car_page: null, seat_quote: 'Attach Tether Hook.' }),
          base({ id: 'under', title: 'Tether under the head restraint', photo_must_show: 'Strap under the head restraint.', seat_page: null, car_page: 80, car_quote: 'Route the tether under the headrest.' }),
          base({ id: 'anchors', title: 'Lower connectors latched', photo_must_show: 'Both connectors on the bars.', seat_page: 64, car_page: null, seat_quote: 'Attach both LATCH Connectors to the vehicle LATCH anchor bars.', install_path: 'lower_anchors' }),
        ],
        reminders: [],
      }),
      limits,
    );
    const by = Object.fromEntries(out.pack.checks.map((c) => [c.id, c]));
    expect(by.hook!.seat_quote).toBe('Attach Tether Hook.');
    expect(by.under!.car_quote).toBeUndefined();
    expect(out.dropped).toContainEqual({ id: 'under', why: 'car_quote is not word for word on the cited page' });
    expect(by.anchors!.install_path).toBe('lower_anchors');
  });

  it('a seat-belt check without the buckle gets the latch plate in the buckle added', async () => {
    const out = await buildPack(
      req,
      model({
        checks: [
          base({ id: 'hook', title: 'Tether hook on the anchor', photo_must_show: 'The hook closed on the anchor.', seat_page: 66, car_page: null }),
          base({ id: 'under', title: 'Tether under the head restraint', photo_must_show: 'Strap under the head restraint.', seat_page: null, car_page: 80 }),
          base({ id: 'belt', title: 'Vehicle seat belt through the belt path', photo_must_show: 'The vehicle seat belt through the forward-facing belt path.', seat_page: 68, car_page: null, install_path: 'seat_belt' }),
        ],
        reminders: [],
      }),
      limits,
    );
    const belt = out.pack.checks.find((c) => c.id === 'belt')!;
    expect(belt.photo_must_show).toMatch(/latch plate inserted into the buckle/);
    expect(out.dropped).toContainEqual({ id: 'belt', why: 'photo_must_show had no buckle; added the latch plate in the buckle' });
  });

  it('harness, chest clip and "less than an inch" never become photo checks: they are reminders without a verdict', async () => {
    const out = await buildPack(
      req,
      model({
        checks: [
          base({ id: 'hook', title: 'Tether hook on the anchor', photo_must_show: 'The hook closed on the anchor.', seat_page: 66, car_page: null }),
          base({ id: 'under', title: 'Tether under the head restraint', photo_must_show: 'Strap under the head restraint.', seat_page: null, car_page: 80 }),
          base({ id: 'anchors', title: 'Lower connectors latched', photo_must_show: 'Both connectors on the bars.', seat_page: 64, car_page: null }),
          base({ id: 'clip', title: 'Chest clip at armpit level', photo_must_show: 'The chest clip at armpit level.', seat_page: 66, car_page: null }),
          base({ id: 'inch', title: 'Seat moves less than an inch', photo_must_show: 'The seat moves less than one inch at the belt path.', seat_page: 68, car_page: null }),
        ],
        reminders: [{ id: 'harness', text: 'Harness straps at or above the shoulders', seat_page: 66, car_page: null }],
      }),
      limits,
    );
    expect(out.pack.checks.map((c) => c.id)).toEqual(['hook', 'under', 'anchors']);
    expect(out.pack.reminders!.map((r) => r.id)).toEqual(['harness', 'clip', 'inch']);
  });

  it('reminders with pages outside the sections are dropped', async () => {
    const out = await buildPack(
      req,
      model({
        checks: [
          base({ id: 'hook', title: 'Tether hook on the anchor', photo_must_show: 'The hook closed on the anchor.', seat_page: 66, car_page: null }),
          base({ id: 'under', title: 'Tether under the head restraint', photo_must_show: 'Strap under the head restraint.', seat_page: null, car_page: 80 }),
          base({ id: 'anchors', title: 'Lower connectors latched', photo_must_show: 'Both connectors on the bars.', seat_page: 64, car_page: null }),
        ],
        reminders: [{ id: 'far', text: 'Something on page 5', seat_page: 5, car_page: null }],
      }),
      limits,
    );
    expect(out.pack.reminders).toBeUndefined();
  });

  it('verifiedQuote ignores case, punctuation and line breaks, but not other words', () => {
    expect(verifiedQuote(req, 'seat', 64, 'attach both LATCH connectors to the vehicle latch anchor bars')).not.toBeNull();
    expect(verifiedQuote(req, 'seat', 64, 'Attach both LATCH connectors to the seat.')).toBeNull();
    expect(verifiedQuote(req, 'seat', null, 'Attach Tether Hook.')).toBeNull();
    expect(verifiedQuote(req, 'car', 99, 'Attach Tether Hook.')).toBeNull();
  });
});
