import { describe, expect, it } from 'vitest';
import { adaptGenerativeModel, type GenerativeModelLike } from '../../src/firebase/models';

const gm = (text: string, inferenceSource?: string, modelVersion?: string): GenerativeModelLike & { got: unknown[]; inits: number } => {
  const o = {
    got: [] as unknown[],
    inits: 0,
    async generateContent(req: unknown) {
      o.got.push(req);
      return { response: { text: () => text, inferenceSource, modelVersion } };
    },
    async initializeDeviceModel(cb?: (p: number) => void) {
      o.inits++;
      cb?.(0.5);
    },
  };
  return o;
};

describe('adaptGenerativeModel', () => {
  it('maps on_device to a device reply with the device label', async () => {
    const m = adaptGenerativeModel(gm('{"result":"SHOWN"}', 'on_device'), { device: 'chrome-prompt-api', cloud: 'gemini-3.5-flash-lite' });
    expect(await m.generate([{ text: 'q' }])).toEqual({ text: '{"result":"SHOWN"}', source: 'device', model: 'chrome-prompt-api' });
  });

  it('maps in_cloud to a cloud reply and prefers the served model version', async () => {
    const m = adaptGenerativeModel(gm('x', 'in_cloud', 'gemini-3.5-flash-lite-002'), { device: 'd', cloud: 'gemini-3.5-flash-lite' });
    expect(await m.generate([{ text: 'q' }])).toMatchObject({ source: 'cloud', model: 'gemini-3.5-flash-lite-002' });
  });

  it('treats a missing inferenceSource as cloud (the SDK default), never as device', async () => {
    const m = adaptGenerativeModel(gm('x'), { device: 'd', cloud: 'c' });
    expect((await m.generate([{ text: 'q' }])).source).toBe('cloud');
  });

  it('passes parts through unchanged', async () => {
    const g = gm('x', 'on_device');
    const parts = [{ text: 'q' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }];
    await adaptGenerativeModel(g, { device: 'd', cloud: 'c' }).generate(parts);
    expect(g.got[0]).toEqual(parts);
  });

  it('initialize calls initializeDeviceModel with the progress callback', async () => {
    const g = gm('x');
    const seen: number[] = [];
    await adaptGenerativeModel(g, { device: 'd', cloud: 'c' }).initialize((p) => seen.push(p));
    expect(g.inits).toBe(1);
    expect(seen).toEqual([0.5]);
  });
});
