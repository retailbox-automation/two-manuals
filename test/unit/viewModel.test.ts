import { describe, expect, it } from 'vitest';
import { checkCard, checkStrip, reminderList, whereToLook } from '../../src/ui/viewModel';
import { createFlow, reduce, type FlowState } from '../../src/flow/stepMachine';
import type { RouteResult } from '../../src/device/router';
import { STRINGS, findBannedWord } from '../../src/ui/strings';
import type { Verdict } from '../../src/schema';
import { SAMPLE_PACK } from '../../stand/samplePack';

const s = STRINGS;
const v = (check_id: string, result: Verdict['result'], source: Verdict['source']): Verdict => ({
  check_id,
  result,
  reason: `${source} ${result}`,
  source,
  model: source === 'cloud' ? 'gemini-3.5-flash-lite' : 'chrome-prompt-api',
});
function routed(id: string, over: Partial<RouteResult>): RouteResult {
  return { check_id: id, final: null, hint: null, photoKey: 'k', steps: [], route: 'cloud', pending: null, disagreement: false, handoff: false, ...over };
}
function withResult(flow: FlowState, r: RouteResult): FlowState {
  const id = flow.pack.checks[flow.index]!.id;
  const taken = reduce(flow, { type: 'photo_taken', checkId: id });
  return reduce(taken, { type: 'result', checkId: id, attempt: taken.steps[taken.index]!.attempts, result: r });
}
const first = SAMPLE_PACK.checks[0]!.id;

describe('screen B strings', () => {
  it('has the headings, chips and buttons of screen B, with no banned word', () => {
    expect(s.sectionManualsAsk).toBe('What the manuals ask');
    expect(s.sectionPhotoShows).toBe('What the photo shows');
    expect([s.chipShown, s.chipNotShown, s.chipNotSure]).toEqual(['Shown', 'Not shown', 'Not sure']);
    expect([s.btnRetake, s.btnWhereToLook, s.sendToTechnician]).toEqual([
      'Take another photo',
      'Show me where to look',
      'Send to a certified technician',
    ]);
    for (const t of Object.values(s)) expect(findBannedWord(t)).toBeNull();
  });
});

describe('check strip', () => {
  it('lists every check with its number and pages; the first is current; no chips yet', () => {
    const strip = checkStrip(createFlow(SAMPLE_PACK), s);
    expect(strip).toHaveLength(SAMPLE_PACK.checks.length);
    expect(strip[0]).toMatchObject({ number: 1, current: true, chip: null, pageRef: 'seat manual p.44 · car manual p.79' });
    expect(strip.slice(1).every((x) => !x.current)).toBe(true);
  });

  it('shows the cloud answer as the chip, never the device hint', () => {
    const flow = withResult(createFlow(SAMPLE_PACK), routed(first, { hint: v(first, 'SHOWN', 'device'), final: v(first, 'NOT_SHOWN', 'cloud') }));
    expect(checkStrip(flow, s)[0]!.chip).toEqual({ kind: 'not_shown', label: 'Not shown' });
  });

  it('a check waiting for the cloud shows the waiting chip', () => {
    const flow = withResult(createFlow(SAMPLE_PACK), routed(first, { hint: v(first, 'SHOWN', 'device'), pending: 'cloud_verdict', heldReason: 'offline' }));
    expect(checkStrip(flow, s)[0]!.chip).toEqual({ kind: 'waiting', label: s.chipWaiting });
  });
});

describe('check card', () => {
  it('before a photo: what the manuals ask, no answer, take a photo or see where to look', () => {
    const card = checkCard(createFlow(SAMPLE_PACK), s)!;
    expect(card.manualsAsk).toEqual({
      heading: 'What the manuals ask',
      text: SAMPLE_PACK.checks[0]!.title,
      pageRef: 'seat manual p.44 · car manual p.79',
      quotes: [
        { manual: 'car', label: 'Car manual', page: 79, quote: null },
        { manual: 'seat', label: 'Seat manual', page: 44, quote: null },
      ],
    });
    expect(card.photoShows).toBeNull();
    expect(card.actions).toEqual(['take_photo', 'where_to_look']);
  });

  it('cloud SHOWN: answer with its source, hint labelled as a hint, next check', () => {
    const flow = withResult(createFlow(SAMPLE_PACK), routed(first, { hint: v(first, 'NOT_SHOWN', 'device'), final: v(first, 'SHOWN', 'cloud') }));
    const card = checkCard(flow, s)!;
    expect(card.photoShows).toEqual({ heading: 'What the photo shows', chip: { kind: 'shown', label: 'Shown' }, reason: 'cloud SHOWN', source: s.sourceCloud });
    expect(card.hint).toEqual({ chip: { kind: 'not_shown', label: 'Not shown' }, reason: 'device NOT_SHOWN', source: s.sourceDevice });
    expect(card.actions).toEqual(['next']);
    expect(reduce(flow, { type: 'next' }).index).toBe(1);
  });

  it('cloud NOT_SHOWN or UNSURE: take another photo, show where to look, send to a technician', () => {
    for (const result of ['NOT_SHOWN', 'UNSURE'] as const) {
      const flow = withResult(createFlow(SAMPLE_PACK), routed(first, { final: v(first, result, 'cloud') }));
      const card = checkCard(flow, s)!;
      expect(card.actions).toEqual(['retake', 'where_to_look', 'send_to_technician']);
      expect(reduce(flow, { type: 'send_to_technician' }).notice).toBeNull();
    }
  });

  it('waiting for the cloud: the reason in words and the right button', () => {
    const noConsent = checkCard(withResult(createFlow(SAMPLE_PACK), routed(first, { pending: 'cloud_verdict', heldReason: 'no_consent' })), s)!;
    expect(noConsent.waiting).toBe(s.awaitingCloudConsent);
    expect(noConsent.actions[0]).toBe('ask_consent');
    const offline = checkCard(withResult(createFlow(SAMPLE_PACK), routed(first, { pending: 'cloud_verdict', heldReason: 'offline' })), s)!;
    expect(offline.waiting).toBe(s.awaitingCloudOffline);
    expect(offline.actions).toEqual(['retry_cloud', 'retake', 'send_to_technician']);
    expect(offline.photoShows).toBeNull();
  });

  it('a device verdict that slipped in as final is never shown as the answer', () => {
    const flow = withResult(createFlow(SAMPLE_PACK), routed(first, { final: v(first, 'SHOWN', 'device') }));
    const card = checkCard(flow, s)!;
    expect(card.photoShows).toBeNull();
    expect(card.actions).not.toContain('next');
  });

  it('the last check offers no "next" after SHOWN; a finished flow has no card', () => {
    let flow = createFlow(SAMPLE_PACK);
    for (let i = 0; i < SAMPLE_PACK.checks.length - 1; i++) {
      const id = SAMPLE_PACK.checks[i]!.id;
      flow = reduce(withResult(flow, routed(id, { final: v(id, 'SHOWN', 'cloud') })), { type: 'next' });
    }
    const lastId = SAMPLE_PACK.checks.at(-1)!.id;
    flow = withResult(flow, routed(lastId, { final: v(lastId, 'SHOWN', 'cloud') }));
    expect(checkCard(flow, s)!.actions).toEqual([]);
    expect(checkCard(reduce(flow, { type: 'next' }), s)).toBeNull();
  });
});

describe('show me where to look', () => {
  it('gives what the photo must show and the pages', () => {
    const c = SAMPLE_PACK.checks[0]!;
    expect(whereToLook(c, s)).toEqual({ intro: s.whereToLookIntro, mustShow: c.photo_must_show, pageRef: 'seat manual p.44 · car manual p.79' });
  });
});

describe('installation method: checks of the other method are "Not used", never passed', () => {
  const pack = {
    ...SAMPLE_PACK,
    checks: SAMPLE_PACK.checks.map((c) =>
      c.id === 'c3_lower_anchors_attached'
        ? { ...c, install_path: 'lower_anchors' as const, seat_quote: 'Attach the lower connectors.' }
        : c.id === 'c6_belt_through_path_buckled'
          ? { ...c, install_path: 'seat_belt' as const }
          : c,
    ),
    reminders: [{ id: 'harness_shoulders', text: 'Harness straps at or above the shoulders.', seat_page: 30, car_page: null }],
  };

  it('lower anchors: the belt-path check shows "Not used" and has no answer chip of its own', () => {
    const strip = checkStrip(createFlow(pack, 'lower_anchors'), s);
    const belt = strip.find((x) => x.checkId === 'c6_belt_through_path_buckled')!;
    expect(belt.status).toBe('not_used');
    expect(belt.chip).toEqual({ kind: 'not_used', label: 'Not used' });
    expect(strip.find((x) => x.checkId === 'c3_lower_anchors_attached')!.status).toBe('waiting_photo');
  });

  it('seat belt: the lower-anchor check is "Not used" instead', () => {
    const strip = checkStrip(createFlow(pack, 'seat_belt'), s);
    expect(strip.find((x) => x.checkId === 'c3_lower_anchors_attached')!.chip?.kind).toBe('not_used');
    expect(strip.find((x) => x.checkId === 'c6_belt_through_path_buckled')!.status).toBe('waiting_photo');
  });

  it('quotes come from the pack, car manual first', () => {
    let flow = createFlow(pack, 'lower_anchors');
    while (flow.pack.checks[flow.index]!.id !== 'c3_lower_anchors_attached') {
      const id = flow.pack.checks[flow.index]!.id;
      flow = withResult(flow, routed(id, { final: v(id, 'SHOWN', 'cloud') }));
      flow = reduce(flow, { type: 'next' });
    }
    const card = checkCard(flow, s)!;
    expect(card.manualsAsk.quotes.map((q) => q.manual)).toEqual(['car', 'seat']);
    expect(card.manualsAsk.quotes[1]!.quote).toBe('Attach the lower connectors.');
  });

  it('reminders are listed with their pages and carry no verdict', () => {
    expect(reminderList(pack, s)).toEqual([{ id: 'harness_shoulders', text: 'Harness straps at or above the shoulders.', pageRef: 'seat manual p.30' }]);
  });
});
