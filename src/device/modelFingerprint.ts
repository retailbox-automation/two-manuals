/**
 * Which on-device model does this Chrome have? Chrome's Prompt API has no "model name" field, so
 * the app measures how many tokens one fixed reference image costs:
 *   session.measureContextUsage([{ role: 'user', content: [{ type: 'image', value: <JPEG> }] }])
 * TM-L1 (Chrome Beta 159, 5 frames × 5 repeats, every repeat identical): Gemma 4 (behind the
 * flag #gemma4-for-built-in-ai) → 272 on 960×540 frames and 274 on a 960×734 frame; Nano v3
 * (Chrome's default) → 263 on every frame. Text costs the same on both (21 tokens), so only an
 * image tells them apart. The reference image is drawn in code at 960×540.
 *
 * Only Gemma 4 gives a hint the app shows. Nano v3, an unknown number or no model → no hint and
 * the "turn on the flag" state; the cloud still gives every verdict (router.ts).
 */
import { DEVICE_CREATE_OPTIONS, getDeviceStatus, type DeviceStatus, type LanguageModelLike } from './photoCheck';
import { withTimeout } from '../ai/types';

export type DeviceModelKind = 'gemma4' | 'v3nano' | 'unknown' | 'none';

export interface DeviceModelInfo {
  status: DeviceStatus;
  kind: DeviceModelKind;
  /** Tokens the reference image cost, or null when not measured. */
  tokens: number | null;
  /** Show the on-device hint (Gemma 4 only). */
  showHint: boolean;
  /** Show the text "turn on Gemma 4 in Chrome" (STRINGS.deviceEnableGemma4). */
  flagBanner: boolean;
  /** Why the model could not be identified (create or measure failed), for the log. */
  error?: string;
}

/** Token counts of the reference image per model; defaults come from Remote Config (rc.ts). */
export interface FingerprintTable {
  gemma4: readonly number[];
  v3nano: readonly number[];
}

/** Size the reference image is drawn at; TM-L1 measured 960×540 frames. */
export const REFERENCE_IMAGE_SIZE = { width: 960, height: 540 } as const;

export interface PromptSessionLike {
  measureContextUsage?(input: unknown): Promise<number>;
  /** Older name of the same call in earlier Chrome versions. */
  measureInputUsage?(input: unknown): Promise<number>;
  destroy?(): void;
}

export interface LanguageModelApi extends LanguageModelLike {
  create?(options?: object): Promise<PromptSessionLike>;
}

export function classifyTokens(tokens: number | null, table: FingerprintTable): DeviceModelKind {
  if (tokens === null || !Number.isFinite(tokens)) return 'unknown';
  if (table.gemma4.includes(tokens)) return 'gemma4';
  if (table.v3nano.includes(tokens)) return 'v3nano';
  return 'unknown';
}

const NO_MODEL: DeviceStatus[] = ['no_api', 'unavailable', 'unresponsive'];

function info(status: DeviceStatus, kind: DeviceModelKind, tokens: number | null, error?: string): DeviceModelInfo {
  const showHint = kind === 'gemma4' && status === 'available';
  // While the model downloads the UI shows the download state instead of the flag text.
  const flagBanner = !showHint && status !== 'downloadable' && status !== 'downloading';
  return { status, kind, tokens, showHint, flagBanner, ...(error ? { error } : {}) };
}

/**
 * Draws the reference image (960×540 JPEG). Returns null outside a browser with OffscreenCanvas.
 * The picture itself does not matter for the count; the size does.
 */
export async function makeReferenceImage(): Promise<Blob | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const { width, height } = REFERENCE_IMAGE_SIZE;
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#7a7f86';
  g.fillRect(0, 0, width, height);
  g.fillStyle = '#2b2f33';
  g.fillRect(120, 90, 300, 360);
  g.fillStyle = '#c9cdd2';
  g.fillRect(540, 180, 300, 60);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

/**
 * Identifies the on-device model. Needs no click when the model is already downloaded
 * ("available"); for "downloadable" call it again after DeviceChecker.prepare().
 */
export async function detectDeviceModel(
  lm: LanguageModelApi | undefined,
  table: FingerprintTable,
  opts: { reference?: () => Promise<unknown>; timeoutMs?: number } = {},
): Promise<DeviceModelInfo> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const status = await getDeviceStatus(lm, DEVICE_CREATE_OPTIONS, timeoutMs);
  if (NO_MODEL.includes(status)) return info(status, 'none', null);
  if (status !== 'available' || !lm || typeof lm.create !== 'function') return info(status, 'unknown', null);

  let session: PromptSessionLike | undefined;
  try {
    const image = await (opts.reference ?? makeReferenceImage)();
    if (!image) return info(status, 'unknown', null, 'no reference image');
    session = await withTimeout(lm.create(DEVICE_CREATE_OPTIONS), timeoutMs, 'LanguageModel.create');
    const measure = session.measureContextUsage ?? session.measureInputUsage;
    if (typeof measure !== 'function') return info(status, 'unknown', null, 'no measureContextUsage');
    const tokens = await withTimeout(
      measure.call(session, [{ role: 'user', content: [{ type: 'image', value: image }] }]),
      timeoutMs,
      'measureContextUsage',
    );
    return info(status, classifyTokens(tokens, table), tokens);
  } catch (e) {
    return info(status, 'unknown', null, e instanceof Error ? e.message : String(e));
  } finally {
    try {
      session?.destroy?.();
    } catch {
      // a session that cannot be destroyed is left to the browser
    }
  }
}
