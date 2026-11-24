/**
 * Cloud second look at a photo (ONLY_IN_CLOUD). Used only with the user's consent: for an
 * UNSURE device verdict, and for checks with safety_tag before they pass.
 */
import { withTimeout, type PromptModel } from '../ai/types';
import { promptDecide } from '../ai/prompts';
import { verdictFromText } from '../ai/verdictParse';
import type { Check, Verdict } from '../schema';
import type { PhotoInput } from '../device/photoCheck';

export interface CloudChecker {
  check(check: Check, photo: PhotoInput): Promise<Verdict>;
}

export function createCloudChecker(o: { model: PromptModel; timeoutMs: number }): CloudChecker {
  return {
    async check(check, photo) {
      const reply = await withTimeout(
        o.model.generate([
          { text: promptDecide(check) },
          { inlineData: { mimeType: photo.mimeType, data: photo.base64 } },
        ]),
        o.timeoutMs,
        'cloud model',
      );
      return verdictFromText(check, reply.text, 'cloud', reply.model);
    },
  };
}
