import { describe, expect, it } from 'vitest';
import { getDeviceStatus, DeviceModelError, createDeviceChecker, type DevicePromptModel } from '../../src/device/photoCheck';
import type { Check } from '../../src/schema';
import type { ModelReply, PromptPart } from '../../src/ai/types';
import { FakeModel } from '../helpers/fakes';

const check: Check = {
  id: 'tether_hook_on_anchor',
  title: 'Top tether hook clipped to the tether anchor',
  photo_must_show: 'The metal tether hook closed around the anchor bar.',
  seat_page: 44,
  car_page: 79,
  safety_tag: true,
};
const jpeg = { mimeType: 'image/jpeg' as const, base64: '/9j/4AAQ' };

class FakeDevice extends FakeModel implements DevicePromptModel {
  initialized = 0;
  constructor(model = 'chrome-prompt-api') {
    super('device', model);
  }
  async initialize(onProgress?: (p: number) => void): Promise<void> {
    this.initialized++;
    onProgress?.(1);
  }
}

const lm = (value: string | Promise<string>) => ({ availability: async () => value });

describe('getDeviceStatus', () => {
  it('reports no_api when the browser has no LanguageModel', async () => {
    expect(await getDeviceStatus(undefined)).toBe('no_api');
  });

  it.each(['available', 'downloadable', 'downloading', 'unavailable'])('passes through "%s"', async (s) => {
    expect(await getDeviceStatus(lm(s))).toBe(s);
  });

  it('reports unresponsive when availability() hangs', async () => {
    expect(await getDeviceStatus(lm(new Promise<string>(() => {})), {}, 20)).toBe('unresponsive');
  });

  it('reports unavailable when availability() throws', async () => {
    const bad = { availability: async () => Promise.reject(new Error('boom')) };
    expect(await getDeviceStatus(bad)).toBe('unavailable');
  });
});

function checker(opts: { approach?: 'A' | 'B'; status?: string; decide?: FakeDevice; describe?: FakeDevice; timeoutMs?: number } = {}) {
  const decide = opts.decide ?? new FakeDevice();
  const describe = opts.describe ?? new FakeDevice();
  const c = createDeviceChecker({
    decide,
    describe,
    approach: opts.approach ?? 'A',
    timeoutMs: opts.timeoutMs ?? 1000,
    status: async () => (opts.status ?? 'available') as never,
  });
  return { c, decide, describe };
}

describe('device checker, approach A', () => {
  it('returns a device verdict from one constrained call with the photo', async () => {
    const { c, decide, describe } = checker();
    decide.reply({ result: 'NOT_SHOWN', reason: 'Only the anchor label is visible.' });
    const v = await c.check(check, jpeg);
    expect(v).toEqual({
      check_id: 'tether_hook_on_anchor',
      result: 'NOT_SHOWN',
      reason: 'Only the anchor label is visible.',
      source: 'device',
      model: 'chrome-prompt-api',
    });
    expect(decide.calls).toHaveLength(1);
    expect(describe.calls).toHaveLength(0);
    expect(decide.calls[0]).toContainEqual({ inlineData: { mimeType: 'image/jpeg', data: '/9j/4AAQ' } });
    expect(decide.promptText()).toContain('Top tether hook clipped to the tether anchor');
  });

  it('turns unreadable model output into UNSURE instead of guessing', async () => {
    const { c, decide } = checker();
    decide.reply('SHOWN probably');
    const v = await c.check(check, jpeg);
    expect(v.result).toBe('UNSURE');
  });

  it('turns an out-of-enum result into UNSURE', async () => {
    const { c, decide } = checker();
    decide.reply({ result: 'SAFE', reason: 'x' });
    expect((await c.check(check, jpeg)).result).toBe('UNSURE');
  });

  it('cuts the reason to 120 characters', async () => {
    const { c, decide } = checker();
    decide.reply({ result: 'SHOWN', reason: 'r'.repeat(400) });
    expect((await c.check(check, jpeg)).reason).toHaveLength(120);
  });
});

describe('device checker, approach B (describe, then decide)', () => {
  it('describes the parts first, then decides with the description and the photo', async () => {
    const { c, decide, describe } = checker({ approach: 'B' });
    describe.reply('Anchor bar visible behind the seat; hook not visible.');
    decide.reply({ result: 'NOT_SHOWN', reason: 'The hook is not on the anchor.' });
    const v = await c.check(check, jpeg);
    expect(v.result).toBe('NOT_SHOWN');
    expect(describe.promptText()).toContain(check.photo_must_show);
    expect(decide.promptText()).toContain('Anchor bar visible behind the seat; hook not visible.');
    expect(decide.calls[0]).toContainEqual({ inlineData: { mimeType: 'image/jpeg', data: '/9j/4AAQ' } });
  });

  it('limits the description passed to the second step to 600 characters', async () => {
    const { c, decide, describe } = checker({ approach: 'B' });
    describe.reply('d'.repeat(5000));
    decide.reply({ result: 'UNSURE', reason: 'x' });
    await c.check(check, jpeg);
    expect(decide.promptText()).not.toContain('d'.repeat(601));
  });
});

describe('device checker errors the UI can explain', () => {
  it.each([
    ['no_api', 'no_api'],
    ['unavailable', 'unavailable'],
    ['unresponsive', 'unresponsive'],
    ['downloadable', 'not_initialized'],
    ['downloading', 'downloading'],
  ])('status %s → %s', async (status, code) => {
    const { c } = checker({ status });
    await expect(c.check(check, jpeg)).rejects.toMatchObject({ name: 'DeviceModelError', code });
  });

  it('rejects photo types the on-device model cannot read', async () => {
    const { c } = checker();
    await expect(c.check(check, { mimeType: 'image/heic' as never, base64: 'x' })).rejects.toMatchObject({
      code: 'unsupported_image',
    });
  });

  it('times out a hanging model call', async () => {
    const { c, decide } = checker({ timeoutMs: 20 });
    decide.hang();
    await expect(c.check(check, jpeg)).rejects.toMatchObject({ code: 'timeout' });
  });

  it('refuses a reply that ran in the cloud (the photo must not leave the device)', async () => {
    const cloudy: DevicePromptModel = {
      initialize: async () => {},
      generate: async (_p: PromptPart[]): Promise<ModelReply> => ({
        text: JSON.stringify({ result: 'SHOWN', reason: 'x' }),
        source: 'cloud',
        model: 'gemini',
      }),
    };
    const c = createDeviceChecker({
      decide: cloudy,
      describe: cloudy,
      approach: 'A',
      timeoutMs: 1000,
      status: async () => 'available',
    });
    await expect(c.check(check, jpeg)).rejects.toMatchObject({ code: 'inference_failed' });
  });

  it('wraps a model exception as inference_failed', async () => {
    const { c, decide } = checker();
    decide.fail(new Error('session crashed'));
    await expect(c.check(check, jpeg)).rejects.toMatchObject({ code: 'inference_failed' });
  });

  it('DeviceModelError is an Error with a code', () => {
    const e = new DeviceModelError('timeout', 'x');
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('timeout');
  });
});

describe('prepare (call it from a user gesture)', () => {
  it('initialises both models and reports progress', async () => {
    const { c, decide, describe } = checker({ status: 'downloadable', approach: 'B' });
    const seen: number[] = [];
    await c.prepare((p) => seen.push(p));
    expect(decide.initialized).toBe(1);
    expect(describe.initialized).toBe(1);
    expect(seen.length).toBeGreaterThan(0);
  });

  it('after prepare, a downloadable status no longer blocks a check', async () => {
    const { c, decide } = checker({ status: 'downloadable' });
    await c.prepare();
    decide.reply({ result: 'SHOWN', reason: 'Hook on anchor.' });
    expect((await c.check(check, jpeg)).result).toBe('SHOWN');
  });

  it('fails fast when the browser cannot run the model at all', async () => {
    const { c, decide } = checker({ status: 'no_api' });
    await expect(c.prepare()).rejects.toMatchObject({ code: 'no_api' });
    expect(decide.initialized).toBe(0);
  });
});
