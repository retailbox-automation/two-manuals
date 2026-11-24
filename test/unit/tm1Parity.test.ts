// The stand and the app must send what TM-L1 measured: the same check sentence (the pack's
// `title`), the same photo_must_show and the same prompt wording. Otherwise numbers taken from
// RESULT TM1 describe a different prompt than the one the app sends.
import { describe, expect, it } from 'vitest';
import { promptDecide, promptDescribe, promptDirect } from '../../src/ai/prompts';
import { SAMPLE_PACK } from '../../stand/samplePack';
import tm1 from '../fixtures/tm1-checks.json';

const fill = (tpl: string, c: { check: string; photo_must_show: string }, desc = '') =>
  tpl.replaceAll('{check}', c.check).replaceAll('{must}', c.photo_must_show).replaceAll('{desc}', desc);
const tm1ById = new Map(tm1.checks.map((c) => [c.id.toLowerCase(), c]));
const pairs = SAMPLE_PACK.checks.map((s) => [s.id, s, tm1ById.get(s.id.toLowerCase())] as const);

describe('stand sample pack = the checks TM-L1 measured', () => {
  it('covers all seven measured checks, each once', () => {
    expect(SAMPLE_PACK.checks.map((c) => c.id.toLowerCase()).sort()).toEqual([...tm1ById.keys()].sort());
  });

  it.each(pairs)('%s: title is the measured check sentence, photo_must_show and safety tag are the same', (_id, s, t) => {
    expect(t, 'no TM-L1 check with this id').toBeDefined();
    expect(s.title).toBe(t!.check);
    expect(s.photo_must_show).toBe(t!.photo_must_show);
    expect(s.safety_tag).toBe(t!.safety_tag);
  });
});

describe('prompt wording = TM-L1 templates', () => {
  it.each(pairs)('%s: device A, device B (both steps) and cloud C prompts match word for word', (_id, s, t) => {
    expect(promptDirect(s)).toBe(fill(tm1.prompts.device_A, t!));
    expect(promptDescribe(s)).toBe(fill(tm1.prompts.device_B1, t!));
    expect(promptDecide(s, 'an observer text')).toBe(fill(tm1.prompts.device_B2, t!, 'an observer text'));
    expect(promptDecide(s)).toBe(fill(tm1.prompts.cloud_C, t!));
  });
});
