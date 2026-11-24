/**
 * On-device photo check: the device half of Two Manuals. Firebase AI Logic in ONLY_ON_DEVICE
 * mode runs Chrome's built-in model (Prompt API) on the photo; the photo never leaves the
 * computer. Every failure maps to a DeviceModelError code the UI can explain in plain words.
 */
import { withTimeout, TimeoutError, type PromptModel, type PromptPart } from '../ai/types';
import { DESCRIPTION_MAX, promptDecide, promptDescribe, promptDirect } from '../ai/prompts';
import { verdictFromText } from '../ai/verdictParse';
import type { Check, Verdict } from '../schema';
import type { DeviceApproach } from '../config/rc';

export type DeviceStatus = 'no_api' | 'unavailable' | 'unresponsive' | 'downloadable' | 'downloading' | 'available';

export type DeviceErrorCode =
  | 'no_api'
  | 'unavailable'
  | 'unresponsive'
  | 'not_initialized'
  | 'downloading'
  | 'unsupported_image'
  | 'timeout'
  | 'inference_failed';

export class DeviceModelError extends Error {
  override name = 'DeviceModelError';
  constructor(
    readonly code: DeviceErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** The part of Chrome's `LanguageModel` global we use. */
export interface LanguageModelLike {
  availability(options?: object): Promise<string>;
}

/** A device model also needs a one-time initialise/download, started from a user gesture. */
export interface DevicePromptModel extends PromptModel {
  initialize(onProgress?: (progress: number) => void): Promise<void>;
}

export interface PhotoInput {
  mimeType: 'image/jpeg' | 'image/png';
  base64: string;
}

/** Same expected inputs as the device model session, so availability() answers for image+text. */
export const DEVICE_CREATE_OPTIONS = {
  expectedInputs: [{ type: 'image' }, { type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
} as const;

/**
 * Asks Chrome whether the on-device model can run. TM-L1 saw availability() hang for more
 * than 15 s in Chrome for Testing, so a hang is reported as "unresponsive" instead of waiting.
 */
export async function getDeviceStatus(
  lm: LanguageModelLike | undefined,
  options: object = DEVICE_CREATE_OPTIONS,
  timeoutMs = 10_000,
): Promise<DeviceStatus> {
  if (!lm || typeof lm.availability !== 'function') return 'no_api';
  try {
    const s = await withTimeout(lm.availability(options), timeoutMs, 'availability');
    if (s === 'available' || s === 'downloadable' || s === 'downloading' || s === 'unavailable') return s;
    return 'unavailable';
  } catch (e) {
    return e instanceof TimeoutError ? 'unresponsive' : 'unavailable';
  }
}

export interface DeviceCheckerOptions {
  /** Model with the verdict responseConstraint (approach A, and step 2 of approach B). */
  decide: DevicePromptModel;
  /** Model without a constraint, for the free-text description of approach B. */
  describe: DevicePromptModel;
  approach: DeviceApproach;
  timeoutMs: number;
  status: () => Promise<DeviceStatus>;
}

export interface DeviceChecker {
  /** Start the model download/initialisation. Must run inside a click or key handler. */
  prepare(onProgress?: (progress: number) => void): Promise<void>;
  check(check: Check, photo: PhotoInput): Promise<Verdict>;
}

const STATUS_ERRORS: Partial<Record<DeviceStatus, [DeviceErrorCode, string]>> = {
  no_api: ['no_api', 'This browser has no on-device model API.'],
  unavailable: ['unavailable', 'The on-device model is not available on this computer.'],
  unresponsive: ['unresponsive', 'The on-device model did not answer the availability check.'],
};

export function createDeviceChecker(o: DeviceCheckerOptions): DeviceChecker {
  let prepared = false;

  async function ensureRunnable(): Promise<void> {
    const status = await o.status();
    const err = STATUS_ERRORS[status];
    if (err) throw new DeviceModelError(err[0], err[1]);
    if (prepared || status === 'available') return;
    if (status === 'downloading') throw new DeviceModelError('downloading', 'The on-device model is still downloading.');
    throw new DeviceModelError('not_initialized', 'The on-device model needs to be started with a click first.');
  }

  async function ask(model: DevicePromptModel, parts: PromptPart[]): Promise<{ text: string; model: string }> {
    let reply;
    try {
      reply = await withTimeout(model.generate(parts), o.timeoutMs, 'on-device model');
    } catch (e) {
      if (e instanceof TimeoutError) throw new DeviceModelError('timeout', e.message);
      throw new DeviceModelError('inference_failed', e instanceof Error ? e.message : String(e));
    }
    if (reply.source !== 'device') {
      throw new DeviceModelError('inference_failed', 'The answer did not come from the on-device model.');
    }
    return { text: reply.text, model: reply.model };
  }

  return {
    async prepare(onProgress) {
      const status = await o.status();
      const err = STATUS_ERRORS[status];
      if (err) throw new DeviceModelError(err[0], err[1]);
      const models = o.approach === 'B' ? [o.decide, o.describe] : [o.decide];
      for (const m of models) await m.initialize(onProgress);
      prepared = true;
    },

    async check(check, photo) {
      if (photo.mimeType !== 'image/jpeg' && photo.mimeType !== 'image/png') {
        throw new DeviceModelError('unsupported_image', 'The on-device model reads only JPEG and PNG photos.');
      }
      await ensureRunnable();
      const image: PromptPart = { inlineData: { mimeType: photo.mimeType, data: photo.base64 } };
      let answer: { text: string; model: string };
      if (o.approach === 'A') {
        answer = await ask(o.decide, [{ text: promptDirect(check) }, image]);
      } else {
        const described = await ask(o.describe, [{ text: promptDescribe(check) }, image]);
        answer = await ask(o.decide, [{ text: promptDecide(check, described.text.slice(0, DESCRIPTION_MAX)) }, image]);
      }
      return verdictFromText(check, answer.text, 'device', answer.model);
    },
  };
}

/**
 * Chrome's Prompt API exposes no model version, so device verdicts carry this label.
 * (TM-L1: Chrome Beta 159 serves v3Nano by default and Gemma 4 behind a flag.)
 */
export const DEVICE_MODEL_LABEL = 'chrome-prompt-api';
