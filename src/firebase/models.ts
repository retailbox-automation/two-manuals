/**
 * Firebase AI Logic models behind the app's small PromptModel interface.
 *
 * - Pack builder and cloud second look: getGenerativeModel(..., { mode: ONLY_IN_CLOUD }) with
 *   a JSON responseSchema.
 * - Photo check: getGenerativeModel(..., { mode: ONLY_ON_DEVICE }) with a responseConstraint.
 *
 * Gotcha found in firebase/ai 3.1.0 (firebase 13.4.0): when the browser has no `LanguageModel`
 * global, the SDK creates no on-device adapter and an ONLY_ON_DEVICE request is sent to the
 * cloud. The device checker therefore checks availability first and rejects any reply whose
 * `inferenceSource` is not on_device.
 */
import { getGenerativeModel, InferenceMode, type AI } from 'firebase/ai';
import type { DevicePromptModel } from '../device/photoCheck';
import { DEVICE_CREATE_OPTIONS, DEVICE_MODEL_LABEL } from '../device/photoCheck';
import { VERDICT_RESPONSE_SCHEMA } from '../ai/prompts';
import { PACK_RESPONSE_SCHEMA } from '../cloud/packBuilder';
import type { ModelReply, PromptModel, PromptPart } from '../ai/types';

/** The part of firebase/ai GenerativeModel the app uses (fakes implement it in tests). */
export interface GenerativeModelLike {
  generateContent(request: PromptPart[]): Promise<{
    response: { text(): string; inferenceSource?: string; modelVersion?: string };
  }>;
  initializeDeviceModel?(onDownloadProgress?: (progress: number) => void): Promise<void>;
}

export function adaptGenerativeModel(
  gm: GenerativeModelLike,
  names: { device: string; cloud: string },
): DevicePromptModel {
  return {
    async generate(parts: PromptPart[]): Promise<ModelReply> {
      const { response } = await gm.generateContent(parts);
      const onDevice = response.inferenceSource === 'on_device';
      return {
        text: response.text(),
        source: onDevice ? 'device' : 'cloud',
        model: onDevice ? names.device : (response.modelVersion ?? names.cloud),
      };
    },
    async initialize(onProgress) {
      await gm.initializeDeviceModel?.(onProgress);
    },
  };
}

/** Cloud model returning JSON that matches `schema`. */
export function cloudJsonModel(ai: AI, model: string, schema: object): PromptModel {
  const gm = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model,
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema as never },
    },
  });
  return adaptGenerativeModel(gm as unknown as GenerativeModelLike, { device: DEVICE_MODEL_LABEL, cloud: model });
}

export const packModel = (ai: AI, model: string) => cloudJsonModel(ai, model, PACK_RESPONSE_SCHEMA);
export const cloudCheckModel = (ai: AI, model: string) => cloudJsonModel(ai, model, VERDICT_RESPONSE_SCHEMA);

/**
 * On-device models for the photo check. `constrained` adds the verdict JSON constraint
 * (approach A and step 2 of B); the unconstrained one writes approach B's description.
 */
export function deviceModel(ai: AI, constrained: boolean): DevicePromptModel {
  const gm = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: { ...DEVICE_CREATE_OPTIONS } as never,
      ...(constrained ? { promptOptions: { responseConstraint: VERDICT_RESPONSE_SCHEMA } } : {}),
    },
  });
  return adaptGenerativeModel(gm as unknown as GenerativeModelLike, { device: DEVICE_MODEL_LABEL, cloud: 'unexpected-cloud' });
}

/**
 * On-device TEXT model for the offline guide (Gemma 4 only; the caller checks the fingerprint).
 * ONLY_ON_DEVICE, so it never needs the network; a reply that came from the cloud is discarded by
 * the guide (see the SDK gotcha above).
 */
export function deviceTextModel(ai: AI): DevicePromptModel {
  const gm = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: {
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      } as never,
    },
  });
  return adaptGenerativeModel(gm as unknown as GenerativeModelLike, { device: DEVICE_MODEL_LABEL, cloud: 'unexpected-cloud' });
}
