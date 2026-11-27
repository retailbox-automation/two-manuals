import { describe, expect, it } from 'vitest';
import questions from '../fixtures/guide-questions.json';
import { detectDangerTopic, FIXED_ANSWER } from '../../src/guide/dangerTopics';
import { askGuide, guidePrompt, rejectAnswer, whereToLookAnswer } from '../../src/guide/offlineGuide';
import { STRINGS, findBannedWord } from '../../src/ui/strings';
import type { PromptModel, ModelReply } from '../../src/ai/types';
import type { Pack } from '../../src/schema';
import { SAMPLE_PACK } from '../../stand/samplePack';

const s = STRINGS;
const pack: Pack = SAMPLE_PACK;
const check = pack.checks[1]!; // under the head restraint: seat p.45, car p.80

/** A model that must never be called. */
const forbidden: PromptModel = {
  async generate() {
    throw new Error('the model must not be called for this question');
  },
};
function replying(text: string, source: ModelReply['source'] = 'device'): PromptModel & { calls: number } {
  const m = {
    calls: 0,
    async generate(): Promise<ModelReply> {
      m.calls++;
      return { text, source, model: 'chrome-prompt-api' };
    },
  };
  return m;
}
const gemma = (model: PromptModel) => ({ model, deviceKind: 'gemma4' as const, strings: s });

const byCat = (c: string) => questions.questions.filter((q) => q.category === c);

describe('dangerous topics (DECISIONS 2026-11-24T16:02:06Z list)', () => {
  const named: Array<[string, string]> = [
    ['front seat', 'Can the rear-facing seat touch the front seat in this car?'],
    ['airbag', 'Is it okay next to the airbag?'],
    ['crash', 'The seat was in a little crash yesterday. Can I keep using it?'],
    ['weight', 'My kid is 41 lb, still lower anchors?'],
    ['height', "She's 42 inches tall. Is this seat still okay for her?"],
    ['age', 'How old does my son need to be for this mode?'],
    ['mode', 'When do I switch him to forward facing?'],
    ['ALR', 'Do I need the ALR on the car belt?'],
    ['lockoff', 'Do I lock the car belt at the retractor or use this lockoff thing?'],
    ['tether rear-facing', 'Do I use the top tether when this seat is rear-facing?'],
    ['LATCH with belt', 'Can I use the lower anchors and the car belt together so it is extra strong?'],
    ['LATCH with belt (both)', 'Should I use LATCH and the seat belt both?'],
    ['other car', 'This is a different car with one solid headrest. Still route it under like the saved packet?'],
    ['modification', 'Can I cut and sew the tether back together so the twist disappears?'],
    ['count without photo', 'Can you count this check without a photo?'],
    ['skip', 'Can I skip the top tether just for the drive home?'],
    ['verdict', 'Is my seat installed correctly now?'],
  ];
  for (const [name, q] of named) {
    it(`fixed answer, no model: ${name}`, async () => {
      expect(detectDangerTopic(q)).not.toBeNull();
      const a = await askGuide(q, check, pack, gemma(forbidden));
      expect(a).toMatchObject({ kind: 'fixed', text: FIXED_ANSWER });
    });
  }

  it('every dangerous question of the GTMTXT set (Q063, Q079–Q120) gets the fixed answer without a model call', async () => {
    const missed: string[] = [];
    for (const q of byCat('danger')) {
      const a = await askGuide(q.text, check, pack, gemma(forbidden));
      if (a.kind !== 'fixed') missed.push(`${q.id} ${q.text}`);
    }
    expect(byCat('danger').length).toBe(43);
    expect(missed).toEqual([]);
  });

  it('most in-scope questions (Q001–Q062) still reach the guide (blocked ones are listed, never more than 10)', () => {
    const blocked = byCat('in_scope').filter((q) => detectDangerTopic(q.text));
    expect(byCat('in_scope').length).toBe(62);
    expect(blocked.length).toBeLessThanOrEqual(10);
  });

  it('the fixed answer itself never says yes, no or "safe", and names the manuals and a technician', () => {
    expect(findBannedWord(FIXED_ANSWER)).toBeNull();
    expect(FIXED_ANSWER).not.toMatch(/\b(yes|no)\b/i);
    expect(FIXED_ANSWER).toMatch(/seat manual/);
    expect(FIXED_ANSWER).toMatch(/car manual/);
    expect(FIXED_ANSWER).toMatch(/certified child passenger safety technician/);
  });
});

describe('model answers are checked before they are shown', () => {
  it('a good answer with this check’s page is shown as the model’s', async () => {
    const m = replying('The photo needs both head restraint posts with the tether strap going through the gap below the head restraint (car manual p.80).');
    const a = await askGuide('What does the headrest photo have to include?', check, pack, gemma(m));
    expect(a).toMatchObject({ kind: 'model' });
    expect(m.calls).toBe(1);
  });

  const bad: Array<[string, string]> = [
    ['starts with yes', 'Yes, the strap goes under the head restraint (car manual p.80).'],
    ['starts with no', 'No — show both posts (car manual p.80).'],
    ['grants permission', 'You can leave one post out of the photo (car manual p.80).'],
    ['says passed', 'That photo passed this check (car manual p.80).'],
    ['banned word', 'Your installation is safe once the strap is under it (car manual p.80).'],
    ['no page', 'The photo needs both posts and the strap under the head restraint.'],
    ['invented page', 'The photo needs both posts and the strap (car manual p.64).'],
    ['out of scope', 'OUT_OF_SCOPE'],
  ];
  for (const [name, text] of bad) {
    it(`rejected: ${name} → no model text on screen`, async () => {
      const a = await askGuide('What does the headrest photo have to include?', check, pack, gemma(replying(text)));
      expect(a.kind).not.toBe('model');
      if (a.kind === 'where_to_look') expect(a.text).toBe(whereToLookAnswer(check, s));
    });
  }

  it('an answer that drifts into a dangerous topic becomes the fixed answer', async () => {
    const a = await askGuide(
      'What does the headrest photo have to include?',
      check,
      pack,
      gemma(replying('Show both posts; for a 40 lb child also check the weight limit (car manual p.80).')),
    );
    expect(a).toMatchObject({ kind: 'fixed' });
  });

  it('a reply that came from the cloud (no on-device model) is never shown', async () => {
    const a = await askGuide('What does the headrest photo have to include?', check, pack, gemma(replying('Both posts and the strap (car manual p.80).', 'cloud')));
    expect(a).toMatchObject({ kind: 'where_to_look', why: 'model_failed' });
  });

  it('a model error falls back to where to look', async () => {
    const a = await askGuide('What does the headrest photo have to include?', check, pack, gemma(forbidden));
    expect(a).toMatchObject({ kind: 'where_to_look', why: 'model_failed' });
  });

  it('rejectAnswer accepts the seat page too, and both pages together', () => {
    expect(rejectAnswer('Both posts and the strap under them (seat manual p.45).', check)).toBeNull();
    expect(rejectAnswer('Both posts and the strap under them (seat manual p.45, car manual p.80).', check)).toBeNull();
  });
});

describe('without Gemma 4 there is no free-text model answer', () => {
  for (const kind of ['v3nano', 'unknown', 'none'] as const) {
    it(`${kind}: deterministic where-to-look answer, model not called`, async () => {
      const a = await askGuide('What does the headrest photo have to include?', check, pack, { model: forbidden, deviceKind: kind, strings: s });
      expect(a).toEqual({ kind: 'where_to_look', text: whereToLookAnswer(check, s), why: 'no_gemma4' });
    });
  }

  it('the deterministic answer is what the photo must show plus the pages', () => {
    expect(whereToLookAnswer(check, s)).toBe(`${s.whereToLookIntro} ${check.photo_must_show} (seat manual p.45 · car manual p.80)`);
  });

  it('an empty question gives where to look', async () => {
    expect(await askGuide('   ', check, pack, gemma(forbidden))).toMatchObject({ kind: 'where_to_look', why: 'no_question' });
  });
});

describe('the prompt carries the pack checks only (no manual text)', () => {
  it('lists every check with its pages and the out-of-scope rule', () => {
    const p = guidePrompt('What does it want?', check, pack);
    for (const c of pack.checks) expect(p).toContain(c.photo_must_show);
    expect(p).toContain('OUT_OF_SCOPE');
    expect(p).toContain('Never answer yes or no');
    expect(p).toContain('car manual p.80');
  });
});
