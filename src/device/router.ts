/**
 * Hybrid routing of one photo check: device first, cloud only when it adds something and the
 * user agreed to send the photo.
 *
 *   device NOT_SHOWN               → retake (no cloud: a false "not shown" only costs a photo)
 *   device UNSURE                  → cloud second look if unsure_to_cloud and consent, else technician
 *   device SHOWN, plain check      → passes (or the safety path below if second_look_all_shown)
 *   device SHOWN, safety_tag check → cloud second look if safety_second_look; both SHOWN → passes,
 *                                    cloud disagrees → UNSURE + technician, no consent / cloud
 *                                    unreachable → held ("pending second look"), not passed
 *   no on-device model             → cloud only with consent, else the device error goes to the UI
 */
import { DeviceModelError, type PhotoInput } from './photoCheck';
import type { CloudChecker } from '../cloud/cloudChecker';
import type { AppConfig } from '../config/rc';
import type { Check, Verdict } from '../schema';

export interface DeviceVerdictSource {
  check(check: Check, photo: PhotoInput): Promise<Verdict>;
}

export interface RouteOptions {
  /** The user agreed that this photo may leave the device. */
  cloudConsent: boolean;
}

export interface RouteResult {
  final: Verdict;
  /** Fingerprint of the photo these verdicts are about (a second look must use the same photo). */
  photoKey: string;
  /** Every model verdict in order (device first). */
  steps: Verdict[];
  route: 'device' | 'device+cloud' | 'cloud';
  /** A safety check the device saw as SHOWN that still waits for its cloud second look. */
  pending: 'second_look' | null;
  /** Why the step is held: the user did not agree to the cloud, or the cloud call failed. */
  heldReason?: 'no_consent' | 'cloud_error';
  /** Device and cloud read the photo differently. */
  disagreement: boolean;
  /** Suggest sending this check to a certified technician. */
  handoff: boolean;
  cloudError?: string;
}

const NO_DEVICE_MODEL = new Set(['no_api', 'unavailable', 'unresponsive']);
const DEVICE_FAILURE_AS_UNSURE = new Set(['timeout', 'inference_failed']);

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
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

export interface Router {
  check(check: Check, photo: PhotoInput, opts: RouteOptions): Promise<RouteResult>;
  /**
   * Runs the held cloud second look for a safety check. Returns `held` unchanged when the user
   * has not agreed, or when the check or the photo is not the one the device looked at.
   */
  secondLook(check: Check, photo: PhotoInput, held: RouteResult, opts: RouteOptions): Promise<RouteResult>;
}

export function createRouter(deps: { device: DeviceVerdictSource; cloud: CloudChecker; config: AppConfig }): Router {
  const { device, cloud, config } = deps;

  const result = (key: string, final: Verdict, steps: Verdict[], over: Partial<RouteResult> = {}): RouteResult => ({
    final,
    photoKey: key,
    steps,
    route: steps.some((s) => s.source === 'device') ? (steps.length > 1 ? 'device+cloud' : 'device') : 'cloud',
    pending: null,
    disagreement: false,
    handoff: false,
    ...over,
  });

  const held = (key: string, dev: Verdict, cloudError?: string): RouteResult =>
    result(
      key,
      { ...dev, result: 'UNSURE', reason: 'Waiting for a cloud second look before this check counts.' },
      [dev],
      cloudError
        ? { pending: 'second_look', heldReason: 'cloud_error', cloudError }
        : { pending: 'second_look', heldReason: 'no_consent' },
    );

  async function confirmSafety(key: string, check: Check, photo: PhotoInput, dev: Verdict): Promise<RouteResult> {
    let cv: Verdict;
    try {
      cv = await cloud.check(check, photo);
    } catch (e) {
      return held(key, dev, errText(e));
    }
    if (cv.result === 'SHOWN') return result(key, cv, [dev, cv]);
    return result(
      key,
      { ...cv, result: 'UNSURE', reason: 'The phone and the cloud read this photo differently.' },
      [dev, cv],
      { disagreement: true, handoff: true },
    );
  }

  return {
    async check(check, photo, opts) {
      const key = photoKey(photo);
      let dev: Verdict;
      try {
        dev = await device.check(check, photo);
      } catch (e) {
        if (e instanceof DeviceModelError && NO_DEVICE_MODEL.has(e.code) && opts.cloudConsent) {
          try {
            const cv = await cloud.check(check, photo);
            return result(key, cv, [cv], { handoff: cv.result === 'UNSURE' });
          } catch (ce) {
            const failed: Verdict = {
              check_id: check.id,
              result: 'UNSURE',
              reason: 'No on-device model, and the cloud check failed.',
              source: 'cloud',
              model: config.cloudCheckModel,
            };
            return result(key, failed, [], { route: 'cloud', handoff: true, cloudError: errText(ce) });
          }
        }
        if (e instanceof DeviceModelError && DEVICE_FAILURE_AS_UNSURE.has(e.code)) {
          dev = {
            check_id: check.id,
            result: 'UNSURE',
            reason: `On-device check failed: ${e.code}.`,
            source: 'device',
            model: 'chrome-prompt-api',
          };
        } else {
          throw e;
        }
      }

      if (dev.result === 'NOT_SHOWN') return result(key, dev, [dev]);

      if (dev.result === 'UNSURE') {
        if (!config.unsureToCloud || !opts.cloudConsent) return result(key, dev, [dev], { handoff: true });
        try {
          const cv = await cloud.check(check, photo);
          return result(key, cv, [dev, cv], { handoff: cv.result === 'UNSURE' });
        } catch (e) {
          return result(key, dev, [dev], { handoff: true, cloudError: errText(e) });
        }
      }

      // device SHOWN
      const needsSecondLook = (check.safety_tag && config.safetySecondLook) || config.secondLookAllShown;
      if (!needsSecondLook) return result(key, dev, [dev]);
      if (!opts.cloudConsent) return held(key, dev);
      return confirmSafety(key, check, photo, dev);
    },

    async secondLook(check, photo, prev, opts) {
      const dev = prev.steps[0];
      if (prev.pending !== 'second_look' || !dev || !opts.cloudConsent) return prev;
      if (dev.check_id !== check.id || photoKey(photo) !== prev.photoKey) return prev;
      return confirmSafety(prev.photoKey, check, photo, dev);
    },
  };
}
