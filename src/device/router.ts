/**
 * Route (c) of the TM-L1 measurement: the on-device model gives an instant HINT, the cloud
 * gives the VERDICT on every check. The device never decides — not for safety checks, not for
 * plain ones, not when the cloud is unreachable.
 *
 *   consent + online      → cloud verdict; the device hint runs in parallel when its model is
 *                           good enough to show (Gemma 4, see modelFingerprint.ts)
 *   no consent            → no verdict, the step stays locked (pending cloud_verdict, no_consent);
 *                           the photo is not sent
 *   offline / cloud error → no verdict, the step stays locked until retryCloud() succeeds
 *   cloud UNSURE          → offer a certified technician
 *
 * Why: in TM-L1 Chrome's default model (Nano v3) said "shown" for most photos that did not show
 * the part, and Gemma 4 missed most photos that did; only the cloud was usable as a verdict.
 */
import { DeviceModelError, type PhotoInput } from './photoCheck';
import type { DeviceModelInfo } from './modelFingerprint';
import type { CloudChecker } from '../cloud/cloudChecker';
import type { Check, Verdict } from '../schema';

export interface DeviceVerdictSource {
  check(check: Check, photo: PhotoInput): Promise<Verdict>;
}

/**
 * Slot for the "phone as a filter" idea that lane CT2411-TMPH is measuring: a local model that
 * could keep some photos away from the cloud. NOT WIRED: the router never calls it, and there is
 * no Remote Config key for it, until that decision is recorded. Until then every photo the user
 * agreed to send goes to the cloud for its verdict.
 */
export interface PreCloudFilter {
  screen(check: Check, photo: PhotoInput): Promise<{ skipCloud: false } | { skipCloud: true; reason: string }>;
}

export interface RouteOptions {
  /** The user agreed that this photo may leave the device. Without it there is no verdict. */
  cloudConsent: boolean;
  /** What on-device model this browser has; the hint runs only when `device.showHint`. */
  device: Pick<DeviceModelInfo, 'showHint'>;
  /** Called as soon as the device hint is ready (usually before the cloud verdict). */
  onHint?: (hint: Verdict) => void;
}

export type HeldReason = 'no_consent' | 'offline' | 'cloud_error';

export interface RouteResult {
  check_id: string;
  /** The verdict. Always from the cloud; null while the check waits for the cloud. */
  final: Verdict | null;
  /** The on-device hint, shown while waiting. Never opens a step. */
  hint: Verdict | null;
  /** Why there is no hint (model not shown, device error code, or "late"). */
  hintError?: string;
  /** Fingerprint of the photo these verdicts are about (a retry must use the same photo). */
  photoKey: string;
  /** Every model verdict in order (hint first, then the cloud). */
  steps: Verdict[];
  route: 'cloud' | 'device+cloud' | 'device' | 'none';
  /** The check waits for its cloud verdict. */
  pending: 'cloud_verdict' | null;
  heldReason?: HeldReason;
  cloudError?: string;
  /** Hint and cloud read the photo differently (the cloud counts). */
  disagreement: boolean;
  /** Suggest sending this check to a certified technician (the cloud was unsure). */
  handoff: boolean;
}

export interface Router {
  check(check: Check, photo: PhotoInput, opts: RouteOptions): Promise<RouteResult>;
  /**
   * Asks the cloud again for a check that is waiting (offline, cloud error, or consent given
   * later). Returns `prev` unchanged without consent, or when the check or photo differ.
   */
  retryCloud(check: Check, photo: PhotoInput, prev: RouteResult, opts: RouteOptions): Promise<RouteResult>;
}

export interface RouterDeps {
  device: DeviceVerdictSource;
  cloud: CloudChecker;
  /** Network state; default: assume online and let the cloud call fail. */
  isOnline?: () => boolean;
}

/** Cheap photo fingerprint (length + FNV-1a over the base64 text); not a security hash. */
export function photoKey(photo: PhotoInput): string {
  let h = 0x811c9dc5;
  const s = photo.base64;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${photo.mimeType}:${s.length}:${h.toString(16)}`;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

type HintOutcome = { hint: Verdict | null; hintError?: string };
const LATE: HintOutcome = { hint: null, hintError: 'late' };

export function createRouter(deps: RouterDeps): Router {
  const { device, cloud } = deps;
  const online = deps.isOnline ?? (() => true);

  /** Runs the device for a hint only. Errors become `hintError`; nothing here can be a verdict. */
  function startHint(check: Check, photo: PhotoInput, opts: RouteOptions): Promise<HintOutcome> {
    if (!opts.device.showHint) return Promise.resolve({ hint: null, hintError: 'model_not_shown' });
    return device.check(check, photo).then(
      (v): HintOutcome => {
        if (v.source !== 'device' || v.check_id !== check.id) return { hint: null, hintError: 'not_from_device' };
        return { hint: v };
      },
      (e): HintOutcome => ({ hint: null, hintError: e instanceof DeviceModelError ? e.code : 'inference_failed' }),
    );
  }

  function build(
    check: Check,
    key: string,
    h: HintOutcome,
    cv: Verdict | null,
    held?: { reason: HeldReason; cloudError?: string },
  ): RouteResult {
    const steps = [h.hint, cv].filter((v): v is Verdict => v !== null);
    const route = h.hint && cv ? 'device+cloud' : cv ? 'cloud' : h.hint ? 'device' : 'none';
    return {
      check_id: check.id,
      // The only two values a verdict can take: a cloud verdict, or nothing yet.
      final: cv,
      hint: h.hint,
      ...(h.hintError ? { hintError: h.hintError } : {}),
      photoKey: key,
      steps,
      route,
      pending: cv ? null : 'cloud_verdict',
      ...(held ? { heldReason: held.reason } : {}),
      ...(held?.cloudError ? { cloudError: held.cloudError } : {}),
      disagreement: !!(h.hint && cv && h.hint.result !== cv.result),
      handoff: cv?.result === 'UNSURE',
    };
  }

  /** Cloud verdict for one photo, or the reason there is none. */
  async function askCloud(check: Check, photo: PhotoInput): Promise<{ cv: Verdict } | { held: HeldReason; cloudError?: string }> {
    if (!online()) return { held: 'offline' };
    // PreCloudFilter (CT2411-TMPH) would run here, before the photo leaves; not wired.
    try {
      const v = await cloud.check(check, photo);
      if (v.source !== 'cloud' || v.check_id !== check.id) return { held: 'cloud_error', cloudError: 'answer did not come from the cloud' };
      return { cv: v };
    } catch (e) {
      return { held: 'cloud_error', cloudError: errText(e) };
    }
  }

  return {
    async check(check, photo, opts) {
      const key = photoKey(photo);
      let settled = false;
      const hintP = startHint(check, photo, opts).then((h) => {
        if (h.hint && !settled) opts.onHint?.(h.hint);
        return h;
      });

      if (!opts.cloudConsent) {
        const h = await hintP;
        settled = true;
        return build(check, key, h, null, { reason: 'no_consent' });
      }

      const cloudP = askCloud(check, photo);
      // Take the hint if it is ready by the time the cloud answers; never hold the verdict for it.
      const h = await Promise.race([hintP, cloudP.then(() => LATE)]);
      const c = await cloudP;
      settled = true;
      if ('cv' in c) return build(check, key, h, c.cv);
      // No verdict: the hint is all there is to show, so wait for it.
      const hint = h === LATE ? await hintP : h;
      return build(check, key, hint, null, { reason: c.held, cloudError: c.cloudError });
    },

    async retryCloud(check, photo, prev, opts) {
      if (prev.pending !== 'cloud_verdict' || !opts.cloudConsent) return prev;
      if (prev.check_id !== check.id || photoKey(photo) !== prev.photoKey) return prev;
      const h: HintOutcome = { hint: prev.hint, ...(prev.hintError ? { hintError: prev.hintError } : {}) };
      const c = await askCloud(check, photo);
      if ('cv' in c) return build(check, prev.photoKey, h, c.cv);
      return build(check, prev.photoKey, h, null, { reason: c.held, cloudError: c.cloudError });
    },
  };
}
