import { describe, expect, it } from 'vitest';
import { buildPack, packFitsRequest, PackError, type ManualSection } from '../../src/cloud/packBuilder';
import { FakeModel } from '../helpers/fakes';

const carSection: ManualSection = {
  manual: 'car',
  title: '1-2. Child safety',
  firstPage: 65,
  lastPage: 84,
  content: { kind: 'pdf', base64: 'JVBERi0xLjQK' },
};
const seatSection: ManualSection = {
  manual: 'seat',
  title: 'Installing with tether',
  firstPage: 40,
  lastPage: 48,
  content: {
    kind: 'text',
    pages: [
      { page: 44, label: '42', text: 'Attach the tether hook to the tether anchor.' },
      { page: 45, text: 'Tighten the tether strap.' },
    ],
  },
};

const ck = (id: string, seat_page: number | null, car_page: number | null, safety_tag = true) => ({
  id,
  title: `Check ${id}`,
  photo_must_show: `Photo shows ${id}`,
  seat_page,
  car_page,
  safety_tag,
});

const req = {
  seat: 'demo-seat',
  car: 'sienna',
  carYear: 2026,
  editions: { seat: 'Rev 2024-03', car: 'OM08082U' },
  sections: [carSection, seatSection],
};
const limits = { minChecks: 5, maxChecks: 7 };

describe('buildPack', () => {
  it('returns a validated pack with the model name', async () => {
    const m = new FakeModel('cloud', 'gemini-3.5-flash-lite').reply({
      checks: [ck('a', 44, 79), ck('b', 45, 80), ck('c', null, 70), ck('d', 44, null), ck('e', 46, 66)],
    });
    const out = await buildPack(req, m, limits);
    expect(out.pack.seat).toBe('demo-seat');
    expect(out.pack.car).toBe('sienna');
    expect(out.pack).toMatchObject({ car_year: 2026, seat_edition: 'rev-2024-03', car_edition: 'om08082u' });
    expect(out.pack.checks.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(out.model).toBe('gemini-3.5-flash-lite');
    expect(out.dropped).toEqual([]);
  });

  it('sends sections, not whole manuals: one PDF part per pdf section and page markers for text', async () => {
    const m = new FakeModel().reply({ checks: ['a', 'b', 'c', 'd', 'e'].map((id) => ck(id, 44, 70)) });
    await buildPack(req, m, limits);
    const parts = m.calls[0]!;
    const pdfParts = parts.filter((p) => 'inlineData' in p);
    expect(pdfParts).toHaveLength(1);
    expect(pdfParts[0]).toEqual({ inlineData: { mimeType: 'application/pdf', data: 'JVBERi0xLjQK' } });
    const text = m.promptText();
    expect(text).toContain('PDF pages 65 to 84');
    expect(text).toContain('seat manual, PDF page 44 (printed page 42)');
    expect(text).toContain('seat manual, PDF page 45 ---');
  });

  it('drops a page outside the given sections and keeps the check if the other page is valid', async () => {
    const m = new FakeModel().reply({
      checks: [ck('a', 44, 200), ck('b', 45, 80), ck('c', null, 70), ck('d', 44, null), ck('e', 46, 66)],
    });
    const out = await buildPack(req, m, limits);
    const a = out.pack.checks.find((c) => c.id === 'a')!;
    expect(a.car_page).toBeNull();
    expect(a.seat_page).toBe(44);
    expect(out.dropped).toEqual([{ id: 'a', why: 'car_page 200 is outside the car manual sections' }]);
  });

  it('removes a check whose every page is invented', async () => {
    const m = new FakeModel().reply({
      checks: [ck('a', 3, 500), ck('b', 45, 80), ck('c', null, 70), ck('d', 44, null), ck('e', 46, 66), ck('f', 47, 67)],
    });
    const out = await buildPack(req, m, limits);
    expect(out.pack.checks.map((c) => c.id)).toEqual(['b', 'c', 'd', 'e', 'f']);
  });

  it('throws too_few_checks when fewer than the minimum survive', async () => {
    const m = new FakeModel().reply({ checks: [ck('a', 44, 79), ck('b', 3, 3)] });
    await expect(buildPack(req, m, limits)).rejects.toMatchObject({ code: 'too_few_checks' });
  });

  it('keeps at most maxChecks', async () => {
    const m = new FakeModel().reply({ checks: 'abcdefghi'.split('').map((id) => ck(id, 44, 70)) });
    const out = await buildPack(req, m, limits);
    expect(out.pack.checks).toHaveLength(7);
  });

  it('normalises ids to unique slugs', async () => {
    const m = new FakeModel().reply({
      checks: [ck('Top Tether!', 44, 79), ck('top-tether', 45, 80), ck('c', null, 70), ck('d', 44, null), ck('e', 46, 66)],
    });
    const out = await buildPack(req, m, limits);
    const ids = out.pack.checks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe('top-tether');
  });

  it('throws bad_output on non-JSON model text', async () => {
    const m = new FakeModel().reply('Sure! Here are the checks: ...');
    await expect(buildPack(req, m, limits)).rejects.toBeInstanceOf(PackError);
    await expect(buildPack(req, new FakeModel().reply('nope'), limits)).rejects.toMatchObject({ code: 'bad_output' });
  });

  it('puts the model year into the prompt', async () => {
    const m = new FakeModel().reply({ checks: ['a', 'b', 'c', 'd', 'e'].map((id) => ck(id, 44, 70)) });
    await buildPack(req, m, limits);
    expect(m.promptText()).toContain('(model year 2026)');
  });

  it.each([
    ['no model year', { carYear: Number.NaN }],
    ['a model year out of range', { carYear: 1899 }],
    ['a fractional model year', { carYear: 2026.5 }],
    ['no seat manual edition', { editions: { seat: ' ', car: 'OM08082U' } }],
    ['no car manual edition', { editions: { seat: 'Rev 1', car: '' } }],
  ])('refuses %s before calling the cloud', async (_n, over) => {
    const m = new FakeModel();
    await expect(buildPack({ ...req, ...over }, m, limits)).rejects.toMatchObject({ code: 'bad_request' });
    expect(m.calls).toHaveLength(0);
  });

  it('refuses to build without both manuals', async () => {
    const m = new FakeModel();
    await expect(buildPack({ ...req, sections: [carSection] }, m, limits)).rejects.toMatchObject({
      code: 'missing_manual',
    });
    expect(m.calls).toHaveLength(0);
  });

  it('puts the child facts into the prompt when given', async () => {
    const m = new FakeModel().reply({ checks: ['a', 'b', 'c', 'd', 'e'].map((id) => ck(id, 44, 70)) });
    await buildPack({ ...req, facts: { childWeightLb: 31, direction: 'forward', seatPosition: 'second row right' } }, m, limits);
    const text = m.promptText();
    expect(text).toContain('31 lb');
    expect(text).toContain('forward');
    expect(text).toContain('second row right');
  });

  it('asks only for photo-provable checks and leaves weight and age numbers to the app', async () => {
    const m = new FakeModel().reply({ checks: ['a', 'b', 'c', 'd', 'e'].map((id) => ck(id, 44, 70)) });
    await buildPack(req, m, limits);
    const text = m.promptText();
    expect(text).toMatch(/weight or age/i);
    expect(text).toMatch(/head restraint/i);
    expect(text).toMatch(/installation method/i);
  });

  it('skips non-object check items instead of crashing', async () => {
    const m = new FakeModel().reply({ checks: [null, 'x', 7, ck('a', 44, 79), ck('b', 45, 80), ck('c', null, 70), ck('d', 44, null), ck('e', 46, 66)] });
    const out = await buildPack(req, m, limits);
    expect(out.pack.checks).toHaveLength(5);
    expect(out.dropped.filter((d) => d.why === 'not an object')).toHaveLength(3);
  });

  it('clips over-long titles and photo descriptions instead of failing', async () => {
    const long = { ...ck('a', 44, 79), title: 'T'.repeat(300), photo_must_show: 'P'.repeat(900) };
    const m = new FakeModel().reply({ checks: [long, ck('b', 45, 80), ck('c', null, 70), ck('d', 44, null), ck('e', 46, 66)] });
    const out = await buildPack(req, m, limits);
    expect(out.pack.checks[0]!.title.length).toBeLessThanOrEqual(120);
    expect(out.pack.checks[0]!.photo_must_show.length).toBeLessThanOrEqual(400);
  });
});

describe('packFitsRequest (check of a cached pack)', () => {
  const good = {
    seat: 'demo-seat',
    car: 'sienna',
    car_year: 2026,
    seat_edition: 'rev-2024-03',
    car_edition: 'om08082u',
    checks: [{ id: 'a', title: 't', photo_must_show: 'p', seat_page: 44, car_page: 79, safety_tag: true }],
  };

  it('accepts a pack whose pages lie in the sections of the request', () => {
    expect(packFitsRequest(good, req)).toBe(true);
  });

  it('rejects another seat or car', () => {
    expect(packFitsRequest({ ...good, car: 'other' }, req)).toBe(false);
    expect(packFitsRequest({ ...good, seat: 'other' }, req)).toBe(false);
  });

  it('rejects another model year or another manual edition (TM-05: wrong pair of manuals)', () => {
    expect(packFitsRequest({ ...good, car_year: 2025 }, req)).toBe(false);
    expect(packFitsRequest({ ...good, car_edition: 'om0e232u' }, req)).toBe(false);
    expect(packFitsRequest({ ...good, seat_edition: 'rev-2022-01' }, req)).toBe(false);
  });

  it('rejects a page outside the sections', () => {
    expect(packFitsRequest({ ...good, checks: [{ ...good.checks[0]!, car_page: 300 }] }, req)).toBe(false);
    expect(packFitsRequest({ ...good, checks: [{ ...good.checks[0]!, seat_page: 1 }] }, req)).toBe(false);
  });
});
