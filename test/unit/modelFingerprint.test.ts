import { describe, expect, it } from 'vitest';
import {
  REFERENCE_IMAGE_SIZE,
  classifyTokens,
  detectDeviceModel,
  type LanguageModelApi,
  type PromptSessionLike,
} from '../../src/device/modelFingerprint';
import { RC_DEFAULTS, readAppConfig } from '../../src/config/rc';
import { STRINGS, findBannedWord } from '../../src/ui/strings';
import tm1 from '../fixtures/tm1-fingerprint.json';

const table = readAppConfig(() => undefined).fingerprint;
type Frame = { width: number; height: number; image_tokens: number[] };
const frames = (m: 'gemma4' | 'v3nano') => tm1.models[m].frames as Frame[];

describe('fingerprint on the values TM-L1 saved (Chrome Beta 159, 5 frames × 5 repeats)', () => {
  it.each(['gemma4', 'v3nano'] as const)('every saved %s value is recognised as that model', (m) => {
    const all = frames(m).flatMap((f) => f.image_tokens);
    expect(all).toHaveLength(25);
    for (const n of all) expect(classifyTokens(n, table)).toBe(m);
  });

  it.each(['gemma4', 'v3nano'] as const)('%s: the five repeats of each frame are identical (stable within a session)', (m) => {
    for (const f of frames(m)) expect(new Set(f.image_tokens).size).toBe(1);
  });

  it('at the reference size (960×540) each model gives exactly one value, and they differ', () => {
    const at = (m: 'gemma4' | 'v3nano') =>
      new Set(
        frames(m)
          .filter((f) => f.width === REFERENCE_IMAGE_SIZE.width && f.height === REFERENCE_IMAGE_SIZE.height)
          .flatMap((f) => f.image_tokens),
      );
    expect([...at('gemma4')]).toEqual([272]);
    expect([...at('v3nano')]).toEqual([263]);
  });

  it('Gemma 4 depends on the image size (so the reference size is fixed in code); Nano v3 does not', () => {
    const g = new Map(frames('gemma4').map((f) => [`${f.width}x${f.height}`, f.image_tokens[0]]));
    expect(g.get('960x540')).toBe(272);
    expect(g.get('960x734')).toBe(274);
    expect(new Set(frames('v3nano').flatMap((f) => f.image_tokens))).toEqual(new Set([263]));
  });

  it('text alone cannot tell the models apart (same count and window on both)', () => {
    expect(tm1.models.gemma4.text_tokens).toEqual(tm1.models.v3nano.text_tokens);
    expect(tm1.models.gemma4.context_window).toBe(tm1.models.v3nano.context_window);
  });

  it('the Remote Config defaults are exactly the measured values, with no overlap', () => {
    const measured = (m: 'gemma4' | 'v3nano') => [...new Set(frames(m).flatMap((f) => f.image_tokens))].sort();
    expect([...table.gemma4].sort()).toEqual(measured('gemma4'));
    expect([...table.v3nano].sort()).toEqual(measured('v3nano'));
    expect(table.gemma4.filter((n) => table.v3nano.includes(n))).toEqual([]);
    expect(RC_DEFAULTS.device_fp_gemma4).toBe('272,274');
  });

  it('an unknown count is "unknown", never Gemma 4', () => {
    for (const n of [0, 262, 264, 271, 273, 275, 1000, Number.NaN]) expect(classifyTokens(n, table)).not.toBe('gemma4');
    expect(classifyTokens(null, table)).toBe('unknown');
  });
});

function fakeLM(opts: {
  availability?: string | Promise<string>;
  tokens?: number;
  measure?: 'context' | 'input' | 'none';
  createFails?: boolean;
}): LanguageModelApi & { created: number; destroyed: number; inputs: unknown[] } {
  const lm = {
    created: 0,
    destroyed: 0,
    inputs: [] as unknown[],
    availability: async () => opts.availability ?? 'available',
    create: async () => {
      if (opts.createFails) throw new Error('create failed');
      lm.created++;
      const s: PromptSessionLike = { destroy: () => void lm.destroyed++ };
      const measure = async (input: unknown) => {
        lm.inputs.push(input);
        return opts.tokens ?? 272;
      };
      if ((opts.measure ?? 'context') === 'context') s.measureContextUsage = measure;
      if (opts.measure === 'input') s.measureInputUsage = measure;
      return s;
    },
  };
  return lm;
}
const ref = async () => 'REFERENCE';

describe('detectDeviceModel', () => {
  it('Gemma 4 → hint on, no flag text', async () => {
    const lm = fakeLM({ tokens: 272 });
    const i = await detectDeviceModel(lm, table, { reference: ref });
    expect(i).toMatchObject({ status: 'available', kind: 'gemma4', tokens: 272, showHint: true, flagBanner: false });
    expect(lm.inputs).toEqual([[{ role: 'user', content: [{ type: 'image', value: 'REFERENCE' }] }]]);
    expect(lm.destroyed).toBe(1);
  });

  it('Nano v3 (Chrome default) → no hint, flag text', async () => {
    const i = await detectDeviceModel(fakeLM({ tokens: 263 }), table, { reference: ref });
    expect(i).toMatchObject({ kind: 'v3nano', showHint: false, flagBanner: true });
  });

  it('an unknown count → no hint, flag text', async () => {
    const i = await detectDeviceModel(fakeLM({ tokens: 300 }), table, { reference: ref });
    expect(i).toMatchObject({ kind: 'unknown', tokens: 300, showHint: false, flagBanner: true });
  });

  it('falls back to the older measureInputUsage name', async () => {
    const i = await detectDeviceModel(fakeLM({ tokens: 274, measure: 'input' }), table, { reference: ref });
    expect(i.kind).toBe('gemma4');
  });

  it('no measuring call at all → unknown', async () => {
    const i = await detectDeviceModel(fakeLM({ measure: 'none' }), table, { reference: ref });
    expect(i).toMatchObject({ kind: 'unknown', showHint: false, flagBanner: true });
  });

  it('create failure → unknown with the error kept for the log', async () => {
    const i = await detectDeviceModel(fakeLM({ createFails: true }), table, { reference: ref });
    expect(i).toMatchObject({ kind: 'unknown', showHint: false, error: 'create failed' });
  });

  it('no Prompt API → none, flag text', async () => {
    expect(await detectDeviceModel(undefined, table, { reference: ref })).toMatchObject({
      status: 'no_api',
      kind: 'none',
      showHint: false,
      flagBanner: true,
    });
  });

  it('On-device AI off (unavailable) → none, flag text', async () => {
    expect(await detectDeviceModel(fakeLM({ availability: 'unavailable' }), table, { reference: ref })).toMatchObject({
      kind: 'none',
      flagBanner: true,
    });
  });

  it('model not downloaded yet → not measured, the download state is shown instead of the flag text', async () => {
    for (const status of ['downloadable', 'downloading']) {
      const lm = fakeLM({ availability: status });
      const i = await detectDeviceModel(lm, table, { reference: ref });
      expect(i).toMatchObject({ status, kind: 'unknown', showHint: false, flagBanner: false });
      expect(lm.created).toBe(0);
    }
  });

  it('a hanging availability() → unresponsive, none', async () => {
    const i = await detectDeviceModel(fakeLM({ availability: new Promise<string>(() => {}) }), table, { reference: ref, timeoutMs: 20 });
    expect(i).toMatchObject({ status: 'unresponsive', kind: 'none', showHint: false });
  });

  it('no reference image (no OffscreenCanvas) → unknown', async () => {
    const i = await detectDeviceModel(fakeLM({}), table, { reference: async () => null });
    expect(i).toMatchObject({ kind: 'unknown', showHint: false });
  });
});

describe('flag text', () => {
  it('names the flag, the setting and the Chrome version, and has no banned word', () => {
    expect(STRINGS.deviceEnableGemma4).toContain('#gemma4-for-built-in-ai');
    expect(STRINGS.deviceEnableGemma4).toContain('chrome://settings/ai');
    expect(STRINGS.deviceEnableGemma4).toContain('Chrome 159');
    expect(findBannedWord(STRINGS.deviceEnableGemma4)).toBeNull();
  });
});
