import { describe, expect, it } from 'vitest';
import { canAdvance, createFlow, current, reduce, technicianPack, type FlowState } from '../../src/flow/stepMachine';
import type { RouteResult } from '../../src/device/router';
import type { Pack, Verdict } from '../../src/schema';

const pack: Pack = {
  seat: 'demo-seat',
  car: 'sienna',
  car_year: 2026,
  seat_edition: 'rev-2024-03',
  car_edition: 'om08082u',
  checks: ['a', 'b', 'c'].map((id, i) => ({
    id,
    title: `Check ${id}`,
    photo_must_show: 'x',
    seat_page: 40 + i,
    car_page: i === 2 ? null : 70 + i,
    safety_tag: i === 0,
  })),
};

const verdict = (check_id: string, result: Verdict['result'], source: Verdict['source'] = 'cloud'): Verdict => ({
  check_id,
  result,
  reason: `r ${result}`,
  source,
  model: 'm',
});
const routed = (check_id: string, result: Verdict['result'], over: Partial<RouteResult> = {}): RouteResult => ({
  check_id,
  final: verdict(check_id, result),
  hint: null,
  photoKey: 'image/jpeg:4:abc',
  steps: [verdict(check_id, result)],
  route: 'cloud',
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

  it('a check waiting for its cloud verdict keeps the lock', () => {
    const s = photoAndResult(createFlow(pack), 'UNSURE', { final: null, pending: 'cloud_verdict', heldReason: 'offline', handoff: false });
    expect(current(s)!.status).toBe('awaiting_cloud');
    expect(canAdvance(s)).toBe(false);
    expect(reduce(s, { type: 'next' }).index).toBe(0);
  });

  it('a device SHOWN never opens the lock, even if it arrives as `final`', () => {
    const fromDevice = verdict('a', 'SHOWN', 'device');
    const s = photoAndResult(createFlow(pack), 'SHOWN', { final: fromDevice, steps: [fromDevice], route: 'device' });
    expect(current(s)!.status).toBe('awaiting_cloud');
    expect(canAdvance(s)).toBe(false);
  });

  it('a hint alone (no verdict yet) never opens the lock', () => {
    const hint = verdict('a', 'SHOWN', 'device');
    const s = photoAndResult(createFlow(pack), 'SHOWN', { final: null, hint, steps: [hint], route: 'device', pending: 'cloud_verdict' });
    expect(current(s)!.status).toBe('awaiting_cloud');
    expect(canAdvance(s)).toBe(false);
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
    s = reduce(s, { type: 'result', checkId: 'a', attempt: 1, result: { ...routed('a', 'SHOWN'), final: verdict('b', 'SHOWN') } });
    expect(s).toBe(before);
  });

  it('a result without a photo first is ignored', () => {
    const s0 = createFlow(pack);
    expect(reduce(s0, { type: 'result', checkId: 'a', attempt: 0, result: routed('a', 'SHOWN') })).toBe(s0);
  });

  it('a late result from an earlier photo cannot open the lock after a retake', async () => {
    // photo 1 waits for the cloud; the parent retakes (photo 2); photo 1's late SHOWN arrives
    let s = photoAndResult(createFlow(pack), 'UNSURE', { final: null, pending: 'cloud_verdict', handoff: false });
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

  it('a waiting check opens once the cloud verdict (retryCloud) says SHOWN', () => {
    let s = photoAndResult(createFlow(pack), 'UNSURE', { final: null, pending: 'cloud_verdict', heldReason: 'cloud_error', handoff: false });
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
    expect(tp.items[0]!.verdicts[0]).toMatchObject({ result: 'UNSURE', source: 'cloud' });
    expect(JSON.stringify(tp)).not.toMatch(/base64|inlineData|image\//);
  });
});

describe('installation method (lower anchors or seat belt)', () => {
  const methodPack: Pack = {
    ...pack,
    checks: [
      { ...pack.checks[0]! },
      { ...pack.checks[1]!, id: 'anchors', install_path: 'lower_anchors' },
      { ...pack.checks[2]!, id: 'belt', install_path: 'seat_belt' },
      { ...pack.checks[0]!, id: 'last', safety_tag: false },
    ],
  };

  it('checks of the other method start as not_used; the rest wait for a photo', () => {
    const s = createFlow(methodPack, 'lower_anchors');
    expect(s.steps.map((x) => x.status)).toEqual(['waiting_photo', 'waiting_photo', 'not_used', 'waiting_photo']);
    expect(s.installPath).toBe('lower_anchors');
  });

  it('next skips a not_used check and never marks it shown', () => {
    let s = createFlow(methodPack, 'lower_anchors');
    s = reduce(photoAndResult(s, 'SHOWN'), { type: 'next' });
    expect(current(s)!.checkId).toBe('anchors');
    s = reduce(photoAndResult(s, 'SHOWN'), { type: 'next' });
    expect(current(s)!.checkId).toBe('last');
    expect(s.steps[2]!.status).toBe('not_used');
    s = reduce(photoAndResult(s, 'SHOWN'), { type: 'next' });
    expect(s.finished).toBe(true);
    expect(s.steps[2]!.status).toBe('not_used');
  });

  it('seat belt: the anchors check is skipped instead', () => {
    let s = createFlow(methodPack, 'seat_belt');
    s = reduce(photoAndResult(s, 'SHOWN'), { type: 'next' });
    expect(current(s)!.checkId).toBe('belt');
  });

  it('a photo for a not_used check is ignored (it cannot be "passed")', () => {
    const s = createFlow(methodPack, 'lower_anchors');
    const after = reduce(s, { type: 'photo_taken', checkId: 'belt' });
    expect(after).toBe(s);
  });

  it('sending to a technician keeps not_used checks as not_used', () => {
    let s = createFlow(methodPack, 'lower_anchors');
    s = photoAndResult(s, 'NOT_SHOWN');
    s = reduce(s, { type: 'send_to_technician' });
    expect(s.steps.map((x) => x.status)).toEqual(['technician', 'technician', 'not_used', 'technician']);
    expect(technicianPack(s).installPath).toBe('lower_anchors');
  });

  it('without a method every check is used (old behaviour)', () => {
    expect(createFlow(methodPack).steps.every((x) => x.status === 'waiting_photo')).toBe(true);
  });

  it('a pack whose first check is of the other method starts at the first used one', () => {
    const p: Pack = { ...methodPack, checks: [methodPack.checks[2]!, methodPack.checks[0]!] };
    const s = createFlow(p, 'lower_anchors');
    expect(current(s)!.checkId).toBe('a');
  });
});
