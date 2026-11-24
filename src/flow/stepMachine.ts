/**
 * Step lock, in code (not in a prompt): the next check opens only after a photo whose final
 * verdict is SHOWN. NOT_SHOWN asks for a retake; UNSURE offers a cloud second look or a
 * certified technician; a safety check waiting for its second look stays locked.
 * Pure reducer — no I/O, no timers — so every rule is unit-tested.
 */
import type { RouteResult } from '../device/router';
import type { Pack, Verdict } from '../schema';

export type StepStatus =
  | 'waiting_photo'
  | 'checking'
  | 'retake'
  | 'unsure'
  | 'awaiting_second_look'
  | 'shown'
  | 'technician';

export interface StepState {
  checkId: string;
  status: StepStatus;
  attempts: number;
  last?: RouteResult;
}

export type Notice = 'locked' | string;

export interface FlowState {
  pack: Pack;
  index: number;
  steps: StepState[];
  finished: boolean;
  /** The parent chose to send the remaining checks to a certified technician. */
  handoff: boolean;
  /** Last refusal or error for the UI (e.g. "locked", a DeviceModelError code). */
  notice: Notice | null;
}

export type FlowEvent =
  | { type: 'photo_taken'; checkId: string }
  /** `attempt` is the step's attempt number when the photo was taken; older answers are dropped. */
  | { type: 'result'; checkId: string; attempt: number; result: RouteResult }
  | { type: 'error'; checkId: string; code: string }
  | { type: 'next' }
  | { type: 'send_to_technician' };

export function createFlow(pack: Pack): FlowState {
  return {
    pack,
    index: 0,
    steps: pack.checks.map((c) => ({ checkId: c.id, status: 'waiting_photo', attempts: 0 })),
    finished: false,
    handoff: false,
    notice: null,
  };
}

export function current(s: FlowState): StepState | undefined {
  return s.finished ? undefined : s.steps[s.index];
}

export function canAdvance(s: FlowState): boolean {
  return current(s)?.status === 'shown';
}

function withStep(s: FlowState, patch: Partial<StepState>, notice: Notice | null = null): FlowState {
  const steps = s.steps.slice();
  steps[s.index] = { ...steps[s.index]!, ...patch };
  return { ...s, steps, notice };
}

function statusFor(r: RouteResult): StepStatus {
  if (r.final.result === 'SHOWN') return 'shown';
  if (r.final.result === 'NOT_SHOWN') return 'retake';
  return r.pending === 'second_look' ? 'awaiting_second_look' : 'unsure';
}

const PHOTO_OK: StepStatus[] = ['waiting_photo', 'retake', 'unsure', 'awaiting_second_look'];
const RESULT_OK: StepStatus[] = ['checking', 'unsure', 'awaiting_second_look'];
const HANDOFF_OK: StepStatus[] = ['retake', 'unsure', 'awaiting_second_look'];

export function reduce(s: FlowState, e: FlowEvent): FlowState {
  const step = current(s);
  if (!step) return s;

  switch (e.type) {
    case 'photo_taken':
      if (e.checkId !== step.checkId || !PHOTO_OK.includes(step.status)) return s;
      return withStep(s, { status: 'checking', attempts: step.attempts + 1 });

    case 'result':
      if (e.checkId !== step.checkId || e.result.final.check_id !== step.checkId) return s;
      if (e.attempt !== step.attempts || !RESULT_OK.includes(step.status)) return s;
      return withStep(s, { status: statusFor(e.result), last: e.result });

    case 'error':
      if (e.checkId !== step.checkId || step.status !== 'checking') return s;
      return withStep(s, { status: 'waiting_photo' }, e.code);

    case 'next': {
      if (step.status !== 'shown') return { ...s, notice: 'locked' };
      const index = s.index + 1;
      return { ...s, index: Math.min(index, s.steps.length - 1), finished: index >= s.steps.length, notice: null };
    }

    case 'send_to_technician': {
      if (!HANDOFF_OK.includes(step.status)) return { ...s, notice: 'locked' };
      const steps = s.steps.map((st, i) => (i >= s.index ? { ...st, status: 'technician' as const } : st));
      return { ...s, steps, finished: true, handoff: true, notice: null };
    }
  }
}

export interface TechnicianItem {
  check_id: string;
  title: string;
  seat_page: number | null;
  car_page: number | null;
  safety_tag: boolean;
  status: StepStatus;
  attempts: number;
  /** Model verdicts only — photos never go into the pack. */
  verdicts: Verdict[];
}

export interface TechnicianPack {
  seat: string;
  car: string;
  items: TechnicianItem[];
}

export function technicianPack(s: FlowState): TechnicianPack {
  return {
    seat: s.pack.seat,
    car: s.pack.car,
    items: s.pack.checks.map((c, i) => {
      const st = s.steps[i]!;
      return {
        check_id: c.id,
        title: c.title,
        seat_page: c.seat_page,
        car_page: c.car_page,
        safety_tag: c.safety_tag,
        status: st.status,
        attempts: st.attempts,
        verdicts: st.last?.steps ?? [],
      };
    }),
  };
}
