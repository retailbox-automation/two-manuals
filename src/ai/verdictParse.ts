import { REASON_MAX, VerdictResultSchema, type Check, type Verdict, type VerdictSource } from '../schema';

/**
 * Turns a model's JSON answer into a Verdict. Anything unreadable becomes UNSURE: an
 * unclear answer must never count as "the photo shows it".
 */
export function verdictFromText(check: Check, text: string, source: VerdictSource, model: string): Verdict {
  let obj: { result?: unknown; reason?: unknown } = {};
  try {
    obj = JSON.parse(text);
  } catch {
    obj = {};
  }
  const parsed = VerdictResultSchema.safeParse(obj?.result);
  const reason = typeof obj?.reason === 'string' ? obj.reason.trim() : '';
  if (!parsed.success) {
    return { check_id: check.id, result: 'UNSURE', reason: 'The model answer could not be read.', source, model };
  }
  return { check_id: check.id, result: parsed.data, reason: reason.slice(0, REASON_MAX), source, model };
}
