/**
 * What screen B shows, as plain data (no DOM): the strip of checks with pages, the two halves of
 * the current check ("What the manuals ask" / "What the photo shows"), the answer chip with its
 * source, the device hint, and which buttons apply. Screens render this; the rules stay here and
 * in the step machine, where they are tested.
 */
import { current, type FlowState, type StepStatus } from '../flow/stepMachine';
import { formatPageRef, type Strings } from './strings';
import type { Check, Pack, Verdict } from '../schema';

export type ChipKind = 'shown' | 'not_shown' | 'not_sure' | 'waiting' | 'not_used';

export interface Chip {
  kind: ChipKind;
  label: string;
}

export interface StripItem {
  checkId: string;
  /** 1-based position in the strip. */
  number: number;
  title: string;
  pageRef: string;
  status: StepStatus;
  /** The cloud answer for this check, if any (never the device hint). */
  chip: Chip | null;
  current: boolean;
}

export type Action = 'take_photo' | 'retake' | 'where_to_look' | 'send_to_technician' | 'retry_cloud' | 'ask_consent' | 'next';

/** One manual's words on a check card: which manual, its page, and the short quote if the pack has one. */
export interface ManualQuote {
  manual: 'seat' | 'car';
  label: string;
  page: number;
  quote: string | null;
}

export interface CheckCard {
  checkId: string;
  number: number;
  total: number;
  /** "What the manuals ask": the check and where both manuals say it. */
  manualsAsk: { heading: string; text: string; pageRef: string; quotes: ManualQuote[] };
  /** "What the photo shows": the cloud answer (null before the first photo). */
  photoShows: { heading: string; chip: Chip; reason: string; source: string } | null;
  /** The on-device hint, labelled as a hint; shown only while it is all there is or next to the answer. */
  hint: { chip: Chip; reason: string; source: string } | null;
  /** Text for a check that waits for the cloud (no consent, offline, cloud error). */
  waiting: string | null;
  actions: Action[];
}

function chipFor(v: Verdict, s: Strings): Chip {
  if (v.result === 'SHOWN') return { kind: 'shown', label: s.chipShown };
  if (v.result === 'NOT_SHOWN') return { kind: 'not_shown', label: s.chipNotShown };
  return { kind: 'not_sure', label: s.chipNotSure };
}

/** The cloud answer the step machine accepted, or null. A device verdict is never returned here. */
function cloudAnswer(flow: FlowState, i: number): Verdict | null {
  const v = flow.steps[i]?.last?.final ?? null;
  return v && v.source === 'cloud' ? v : null;
}

export function checkStrip(flow: FlowState, s: Strings): StripItem[] {
  const cur = current(flow);
  return flow.pack.checks.map((c, i) => {
    const st = flow.steps[i]!;
    const answer = cloudAnswer(flow, i);
    return {
      checkId: c.id,
      number: i + 1,
      title: c.title,
      pageRef: formatPageRef(s, c.seat_page, c.car_page),
      status: st.status,
      chip: answer
        ? chipFor(answer, s)
        : st.status === 'awaiting_cloud'
          ? { kind: 'waiting', label: s.chipWaiting }
          : st.status === 'not_used'
            ? { kind: 'not_used', label: s.chipNotUsed }
            : null,
      current: cur?.checkId === c.id,
    };
  });
}

function actionsFor(status: StepStatus, heldReason: string | undefined, isLast: boolean): Action[] {
  switch (status) {
    case 'waiting_photo':
      return ['take_photo', 'where_to_look'];
    case 'checking':
      return [];
    case 'retake':
    case 'unsure':
      return ['retake', 'where_to_look', 'send_to_technician'];
    case 'awaiting_cloud':
      return [heldReason === 'no_consent' ? 'ask_consent' : 'retry_cloud', 'retake', 'send_to_technician'];
    case 'shown':
      return isLast ? [] : ['next'];
    case 'technician':
    case 'not_used':
      return [];
  }
}

function waitingText(heldReason: string | undefined, s: Strings): string {
  if (heldReason === 'no_consent') return s.awaitingCloudConsent;
  if (heldReason === 'offline') return s.awaitingCloudOffline;
  return s.awaitingCloud;
}

/** The card of the current check, or null when the flow is finished. */
export function checkCard(flow: FlowState, s: Strings): CheckCard | null {
  const step = current(flow);
  if (!step) return null;
  const i = flow.index;
  const c = flow.pack.checks[i]!;
  const last = step.last;
  const answer = cloudAnswer(flow, i);
  const hint = last?.hint && last.hint.source === 'device' ? last.hint : null;
  return {
    checkId: c.id,
    number: i + 1,
    total: flow.pack.checks.length,
    manualsAsk: { heading: s.sectionManualsAsk, text: c.title, pageRef: formatPageRef(s, c.seat_page, c.car_page), quotes: manualQuotes(c, s) },
    photoShows: answer ? { heading: s.sectionPhotoShows, chip: chipFor(answer, s), reason: answer.reason, source: s.sourceCloud } : null,
    hint: hint ? { chip: chipFor(hint, s), reason: hint.reason, source: s.sourceDevice } : null,
    waiting: step.status === 'awaiting_cloud' ? waitingText(last?.heldReason, s) : null,
    actions: actionsFor(step.status, last?.heldReason, i === flow.pack.checks.length - 1),
  };
}

/** The car manual first, then the seat manual (the order of screen B), only manuals that cite a page. */
export function manualQuotes(c: Check, s: Strings): ManualQuote[] {
  const out: ManualQuote[] = [];
  if (c.car_page !== null) out.push({ manual: 'car', label: s.carManual, page: c.car_page, quote: c.car_quote ?? null });
  if (c.seat_page !== null) out.push({ manual: 'seat', label: s.seatManual, page: c.seat_page, quote: c.seat_quote ?? null });
  return out;
}

/** Text reminders of the pack (no verdict, no photo): what the parent checks with the child in the seat. */
export function reminderList(pack: Pack, s: Strings): Array<{ id: string; text: string; pageRef: string }> {
  return (pack.reminders ?? []).map((r) => ({ id: r.id, text: r.text, pageRef: formatPageRef(s, r.seat_page, r.car_page) }));
}

/** "Show me where to look": what the photo has to show and the pages that say so. */
export function whereToLook(check: Check, s: Strings): { intro: string; mustShow: string; pageRef: string } {
  return { intro: s.whereToLookIntro, mustShow: check.photo_must_show, pageRef: formatPageRef(s, check.seat_page, check.car_page) };
}
