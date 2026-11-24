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
  /** Every model verdict in order (device first). */
  steps: Verdict[];
  route: 'device' | 'device+cloud' | 'cloud';
  /** A safety check the device saw as SHOWN that still waits for its cloud second look. */
  pending: 'second_look' | null;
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

export interface Router {
  check(check: Check, photo: PhotoInput, opts: RouteOptions): Promise<RouteResult>;
  /** Runs the held cloud second look for a safety check (call when online and consented). */
  secondLook(check: Check, photo: PhotoInput, held: RouteResult): Promise<RouteResult>;
}

export function createRouter(deps: { device: DeviceVerdictSource; cloud: CloudChecker; config: AppConfig }): Router {
  const { device, cloud, config } = deps;

  const result = (final: Verdict, steps: Verdict[], over: Partial<RouteResult> = {}): RouteResult => ({
    final,
    steps,
    route: steps.some((s) => s.source === 'device') ? (steps.length > 1 ? 'device+cloud' : 'device') : 'cloud',
    pending: null,
    disagreement: false,
    handoff: false,
    ...over,
  });

  const held = (dev: Verdict, cloudError?: string): RouteResult =>
    result(
      { ...dev, result: 'UNSURE', reason: 'Waiting for a cloud second look before this check counts.' },
      [dev],
      { pending: 'second_look', ...(cloudError ? { cloudError } : {}) },
    );

  async function confirmSafety(check: Check, photo: PhotoInput, dev: Verdict): Promise<RouteResult> {
    let cv: Verdict;
    try {
      cv = await cloud.check(check, photo);
    } catch (e) {
      return held(dev, errText(e));
    }
    if (cv.result === 'SHOWN') return result(cv, [dev, cv]);
    return result(
      { ...cv, result: 'UNSURE', reason: 'The phone and the cloud read this photo differently.' },
      [dev, cv],
      { disagreement: true, handoff: true },
    );
  }

  return {
    async check(check, photo, opts) {
      let dev: Verdict;
      try {
        dev = await device.check(check, photo);
      } catch (e) {
        if (e instanceof DeviceModelError && NO_DEVICE_MODEL.has(e.code) && opts.cloudConsent) {
          const cv = await cloud.check(check, photo);
          return result(cv, [cv], { handoff: cv.result === 'UNSURE' });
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

      if (dev.result === 'NOT_SHOWN') return result(dev, [dev]);

      if (dev.result === 'UNSURE') {
        if (!config.unsureToCloud || !opts.cloudConsent) return result(dev, [dev], { handoff: true });
        try {
          const cv = await cloud.check(check, photo);
          return result(cv, [dev, cv], { handoff: cv.result === 'UNSURE' });
        } catch (e) {
          return result(dev, [dev], { handoff: true, cloudError: errText(e) });
        }
      }

      // device SHOWN
      const needsSecondLook = (check.safety_tag && config.safetySecondLook) || config.secondLookAllShown;
      if (!needsSecondLook) return result(dev, [dev]);
      if (!opts.cloudConsent) return held(dev);
      return confirmSafety(check, photo, dev);
    },

    async secondLook(check, photo, prev) {
      const dev = prev.steps[0];
      if (prev.pending !== 'second_look' || !dev) return prev;
      return confirmSafety(check, photo, dev);
    },
  };
}
