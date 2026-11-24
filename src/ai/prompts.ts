/**
 * Photo-check prompts. Wording follows the TM-L1 measurement (docs/core/two-manuals in the
 * hackathon project: tools/www/eval.html approaches A/B, tools/eval_cloud.py approach C), so
 * the measured numbers describe what the app actually sends.
 *
 * Difference to the measurement: TM-L1 used a long "check" sentence per check; a pack carries
 * `title`, which the pack builder writes as a short statement of the condition.
 */
import type { Check } from '../schema';

/** JSON schema of a verdict answer; used as on-device responseConstraint and cloud responseSchema. */
export const VERDICT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    result: { type: 'string', enum: ['SHOWN', 'NOT_SHOWN', 'UNSURE'] },
    reason: { type: 'string' },
  },
  required: ['result', 'reason'],
} as const;

/** Approach A: ask for the enum directly. */
export function promptDirect(c: Check): string {
  return (
    `You verify one step of a child car seat installation from a single photo.\nCheck: "${c.title}"\n` +
    'Answer SHOWN only if the photo clearly shows this condition is met. Answer NOT_SHOWN if the photo shows it is not met ' +
    'or the relevant part is not in the photo. Answer UNSURE if the photo is unclear. Give a short reason (max 120 chars).'
  );
}

/** Approach B, step 1: describe only the parts the photo must show. */
export function promptDescribe(c: Check): string {
  return (
    `Look at this photo of a car seat installation. A correct photo for the check "${c.title}" must show: ${c.photo_must_show}\n` +
    'Describe in at most 60 words only what you actually see of these parts: which of them are visible, where they are, ' +
    'and how they are connected. If a part is not visible, say "not visible". Do not guess.'
  );
}

/** Approach B, step 2 (and the cloud second look without the description): decide from the photo. */
export function promptDecide(c: Check, description?: string): string {
  const observer = description === undefined ? '' : `An observer described the photo: "${description}"\n`;
  return (
    `You verify one step of a child car seat installation from a single photo.\nCheck: "${c.title}"\n` +
    `A photo that proves the check must show: ${c.photo_must_show}\n` +
    observer +
    'Rules: Answer SHOWN only if every required element is clearly visible AND the condition is clearly met. ' +
    'If any required part is not visible, or the photo shows the condition is not met, answer NOT_SHOWN. ' +
    'If the photo is blurry or you cannot tell, answer UNSURE. Never answer SHOWN from a label, sticker or symbol alone. ' +
    'Reason max 120 chars.'
  );
}

/** Description from step 1 is cut before it goes into step 2 (TM-L1: 600 characters). */
export const DESCRIPTION_MAX = 600;
