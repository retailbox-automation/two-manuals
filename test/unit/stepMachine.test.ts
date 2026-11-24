import { describe, expect, it } from 'vitest';
import { canAdvance, createFlow, current, reduce, technicianPack, type FlowState } from '../../src/flow/stepMachine';
import type { RouteResult } from '../../src/device/router';
import type { Pack, Verdict } from '../../src/schema';

const pack: Pack = {
  seat: 'demo-seat',
  car: 'sienna-2026',
  checks: ['a', 'b', 'c'].map((id, i) => ({
    id,
    title: `Check ${id}`,
    photo_must_show: 'x',
    seat_page: 40 + i,
    car_page: i === 2 ? null : 70 + i,
    safety_tag: i === 0,
  })),
};

const verdict = (check_id: string, result: Verdict['result'], source: Verdict['source'] = 'device'): Verdict => ({
  check_id,
  result,
  reason: `r ${result}`,
  source,
  model: 'm',
});
const routed = (check_id: string, result: Verdict['result'], over: Partial<RouteResult> = {}): RouteResult => ({
  final: verdict(check_id, result),
  photoKey: 'image/jpeg:4:abc',
  steps: [verdict(check_id, result)],
  route: 'device',
  pending: null,
  disagreement: false,
  handoff: result === 'UNSURE',
  ...over,
});

function photoAndResult(s: FlowState, result: Verdict['result'], over: Partial<RouteResult> = {}): FlowState {
  const id = current(s)!.checkId;
  const taken = reduce(s, { type: 'photo_taken', checkId: id });
  return reduce(taken, { type: 'result', checkId: id, attempt: current(taken)!.attempts, result: routed(id, result, over) });
}

describe('step machine', () => {
  it('starts at the first check, waiting for a photo, locked', () => {
    const s = createFlow(pack);
    expect(current(s)).toMatchObject({ checkId: 'a', status: 'waiting_photo', attempts: 0 });
    expect(canAdvance(s)).toBe(false);
  });

  it('the next check stays locked without a photo', () => {
    const s = reduce(createFlow(pack), { type: 'next' });
    expect(current(s)!.checkId).toBe('a');
    expect(s.notice).toBe('locked');
  });

  it('NOT_SHOWN keeps the lock and asks for a retake', () => {
    const s = photoAndResult(createFlow(pack), 'NOT_SHOWN');
    expect(current(s)!.status).toBe('retake');
    expect(canAdvance(s)).toBe(false);
    expect(reduce(s, { type: 'next' }).index).toBe(0);
  });

  it('UNSURE keeps the lock', () => {
    const s = photoAndResult(createFlow(pack), 'UNSURE');
    expect(current(s)!.status).toBe('unsure');
    expect(canAdvance(s)).toBe(false);
    const after = reduce(s, { type: 'next' });
    expect(after.index).toBe(0);
    expect(after.notice).toBe('locked');
  });

  it('a safety check held for a second look keeps the lock', () => {
    const s = photoAndResult(createFlow(pack), 'UNSURE', { pending: 'second_look', handoff: false });
    expect(current(s)!.status).toBe('awaiting_second_look');
    expect(canAdvance(s)).toBe(false);
    expect(reduce(s, { type: 'next' }).index).toBe(0);
  });

  it('only SHOWN opens the next check', () => {
    let s = photoAndResult(createFlow(pack), 'NOT_SHOWN');
    s = photoAndResult(s, 'SHOWN');
    expect(current(s)!.attempts).toBe(2);
    expect(canAdvance(s)).toBe(true);
    s = reduce(s, { type: 'next' });
    expect(current(s)).toMatchObject({ checkId: 'b', status: 'waiting_photo' });
    expect(s.steps[0]!.status).toBe('shown');
  });

  it('finishes after the last SHOWN check', () => {
    let s = createFlow(pack);
    for (let i = 0; i < 3; i++) s = reduce(photoAndResult(s, 'SHOWN'), { type: 'next' });
    expect(s.finished).toBe(true);
    expect(s.handoff).toBe(false);
  });

  it('ignores a result that belongs to another check (late answer after moving on)', () => {
    let s = reduce(photoAndResult(createFlow(pack), 'SHOWN'), { type: 'next' });
    s = reduce(s, { type: 'photo_taken', checkId: 'b' });
    const before = s;
    s = reduce(s, { type: 'result', checkId: 'a', attempt: 1, result: routed('a', 'NOT_SHOWN') });
    expect(s).toBe(before);
  });

  it('a result whose verdict names another check than the event is ignored', () => {
    let s = reduce(createFlow(pack), { type: 'photo_taken', checkId: 'a' });
    const before = s;
    s = reduce(s, { type: 'result', checkId: 'a', attempt: 1, result: routed('b', 'SHOWN') });
    expect(s).toBe(before);
  });

  it('a result without a photo first is ignored', () => {
    const s0 = createFlow(pack);
    expect(reduce(s0, { type: 'result', checkId: 'a', attempt: 0, result: routed('a', 'SHOWN') })).toBe(s0);
  });

  it('a late result from an earlier photo cannot open the lock after a retake', async () => {
    // photo 1 is held for a second look; the parent retakes (photo 2); photo 1's late SHOWN arrives
    let s = photoAndResult(createFlow(pack), 'UNSURE', { pending: 'second_look', handoff: false });
    s = reduce(s, { type: 'photo_taken', checkId: 'a' }); // attempt 2
    const late = reduce(s, { type: 'result', checkId: 'a', attempt: 1, result: routed('a', 'SHOWN') });
    expect(late).toBe(s);
    expect(canAdvance(late)).toBe(false);
    const fresh = reduce(s, { type: 'result', checkId: 'a', attempt: 2, result: routed('a', 'NOT_SHOWN') });
    expect(current(fresh)!.status).toBe('retake');
  });

  it('a device error returns the step to the photo state with a notice', () => {
    let s = reduce(createFlow(pack), { type: 'photo_taken', checkId: 'a' });
    s = reduce(s, { type: 'error', checkId: 'a', code: 'not_initialized' });
    expect(current(s)!.status).toBe('waiting_photo');
    expect(s.notice).toBe('not_initialized');
  });

  it('sending to a technician hands off this and every remaining check, without passing them', () => {
    let s = reduce(photoAndResult(createFlow(pack), 'SHOWN'), { type: 'next' });
    s = photoAndResult(s, 'UNSURE');
    s = reduce(s, { type: 'send_to_technician' });
    expect(s.finished).toBe(true);
    expect(s.handoff).toBe(true);
    expect(s.steps.map((x) => x.status)).toEqual(['shown', 'technician', 'technician']);
  });

  it('cannot hand off before any photo of the current check', () => {
    const s = reduce(createFlow(pack), { type: 'send_to_technician' });
    expect(s.handoff).toBe(false);
    expect(s.notice).toBe('locked');
  });

  it('a held safety check opens once the second look confirms it', () => {
    let s = photoAndResult(createFlow(pack), 'UNSURE', { pending: 'second_look', handoff: false });
    s = reduce(s, { type: 'result', checkId: 'a', attempt: 1, result: routed('a', 'SHOWN', { route: 'device+cloud' }) });
    expect(canAdvance(s)).toBe(true);
  });
});

describe('technician pack', () => {
  it('lists checks with pages and verdicts, never photos', () => {
    let s = photoAndResult(createFlow(pack), 'UNSURE');
    s = reduce(s, { type: 'send_to_technician' });
    const tp = technicianPack(s);
    expect(tp.seat).toBe('demo-seat');
    expect(tp.items).toHaveLength(3);
    expect(tp.items[0]).toMatchObject({ check_id: 'a', status: 'technician', seat_page: 40, car_page: 70 });
    expect(tp.items[0]!.verdicts[0]).toMatchObject({ result: 'UNSURE', source: 'device' });
    expect(JSON.stringify(tp)).not.toMatch(/base64|inlineData|image\//);
  });
});
