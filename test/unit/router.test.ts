import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createCloudChecker, type CloudChecker } from '../../src/cloud/cloudChecker';
import { createRouter, type DeviceVerdictSource, type RouteResult } from '../../src/device/router';
import { DeviceModelError, type DeviceErrorCode, type PhotoInput } from '../../src/device/photoCheck';
import { createFlow, current, reduce } from '../../src/flow/stepMachine';
import { REASON_MAX, type Check, type Pack, type Verdict } from '../../src/schema';
import { FakeModel } from '../helpers/fakes';

const CLOUD_MODEL = 'gemini-3.5-flash-lite';
const photo: PhotoInput = { mimeType: 'image/jpeg', base64: '/9j/' };
const mk = (safety_tag: boolean): Check => ({
  id: safety_tag ? 'tether_hook' : 'strap_flat',
  title: safety_tag ? 'Tether hook on the anchor' : 'Strap is flat',
  photo_must_show: 'parts',
  seat_page: 44,
  car_page: 79,
  safety_tag,
});
const dv = (check: Check, result: Verdict['result']): Verdict => ({
  check_id: check.id,
  result,
  reason: `device ${result}`,
  source: 'device',
  model: 'chrome-prompt-api',
});
const HINT_ON = { showHint: true };
const HINT_OFF = { showHint: false };

function setup(opts: { device: Verdict | Error | (() => Promise<Verdict>); cloud?: object | string | Error; online?: boolean }) {
  let deviceCalls = 0;
  const device: DeviceVerdictSource = {
    check: async () => {
      deviceCalls++;
      if (typeof opts.device === 'function') return opts.device();
      if (opts.device instanceof Error) throw opts.device;
      return opts.device;
    },
  };
  const cloudModel = new FakeModel('cloud', CLOUD_MODEL);
  if (opts.cloud instanceof Error) cloudModel.fail(opts.cloud);
  else if (opts.cloud !== undefined) cloudModel.reply(opts.cloud);
  const cloud = createCloudChecker({ model: cloudModel, timeoutMs: 1000 });
  const router = createRouter({ device, cloud, isOnline: () => opts.online ?? true });
  return { router, cloudModel, deviceCalls: () => deviceCalls };
}

describe('cloud checker', () => {
  it('sends the check, what the photo must show and the photo, and returns a cloud verdict', async () => {
    const m = new FakeModel('cloud', CLOUD_MODEL).reply({ result: 'SHOWN', reason: 'Hook closed on the bar.' });
    const v = await createCloudChecker({ model: m, timeoutMs: 1000 }).check(mk(true), photo);
    expect(v).toMatchObject({ result: 'SHOWN', source: 'cloud', model: CLOUD_MODEL });
    expect(m.promptText()).toContain('Never answer SHOWN from a label');
    expect(m.calls[0]).toContainEqual({ inlineData: { mimeType: 'image/jpeg', data: '/9j/' } });
  });
});

describe('router — route (c): the device hints, the cloud decides', () => {
  const plain = mk(false);
  const safety = mk(true);

  it('device SHOWN + cloud SHOWN → the cloud verdict counts, the device is only the hint', async () => {
    const { router, cloudModel } = setup({ device: dv(plain, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'ok' } });
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.final).toMatchObject({ result: 'SHOWN', source: 'cloud', model: CLOUD_MODEL });
    expect(r.hint).toMatchObject({ result: 'SHOWN', source: 'device' });
    expect(r.route).toBe('device+cloud');
    expect(r.pending).toBeNull();
    expect(cloudModel.calls).toHaveLength(1);
  });

  it('a plain check with a device SHOWN still goes to the cloud (no device-only pass)', async () => {
    const { router, cloudModel } = setup({ device: dv(plain, 'SHOWN'), cloud: { result: 'NOT_SHOWN', reason: 'strap twisted' } });
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_ON });
    expect(cloudModel.calls).toHaveLength(1);
    expect(r.final).toMatchObject({ result: 'NOT_SHOWN', source: 'cloud' });
    expect(r.disagreement).toBe(true);
    expect(r.handoff).toBe(false);
  });

  it('device NOT_SHOWN does not skip the cloud: the cloud may still say SHOWN', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'NOT_SHOWN'), cloud: { result: 'SHOWN', reason: 'hook closed' } });
    const r = await router.check(safety, photo, { cloudConsent: true, device: HINT_ON });
    expect(cloudModel.calls).toHaveLength(1);
    expect(r.final).toMatchObject({ result: 'SHOWN', source: 'cloud' });
    expect(r.disagreement).toBe(true);
  });

  it('cloud UNSURE → UNSURE with a certified technician offered', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'UNSURE', reason: 'blurry' } });
    const r = await router.check(safety, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.final).toMatchObject({ result: 'UNSURE', source: 'cloud' });
    expect(r.handoff).toBe(true);
  });

  it('no consent: no verdict, the photo is not sent, the hint is still shown', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'x' } });
    const r = await router.check(safety, photo, { cloudConsent: false, device: HINT_ON });
    expect(r.final).toBeNull();
    expect(r.pending).toBe('cloud_verdict');
    expect(r.heldReason).toBe('no_consent');
    expect(r.hint).toMatchObject({ result: 'SHOWN', source: 'device' });
    expect(r.route).toBe('device');
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('offline: the check waits for the cloud, nothing is sent', async () => {
    const { router, cloudModel } = setup({ device: dv(plain, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'x' }, online: false });
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.final).toBeNull();
    expect(r.heldReason).toBe('offline');
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('cloud error (quota, App Check, network) → waits for the cloud, with the error', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: new Error('quota exceeded') });
    const r = await router.check(safety, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.final).toBeNull();
    expect(r).toMatchObject({ pending: 'cloud_verdict', heldReason: 'cloud_error', cloudError: 'quota exceeded' });
  });

  it('a model that is not shown (Nano v3, unknown, none) is not even asked', async () => {
    const { router, deviceCalls } = setup({ device: dv(plain, 'SHOWN'), cloud: { result: 'NOT_SHOWN', reason: 'x' } });
    let hints = 0;
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_OFF, onHint: () => hints++ });
    expect(deviceCalls()).toBe(0);
    expect(hints).toBe(0);
    expect(r.hint).toBeNull();
    expect(r.hintError).toBe('model_not_shown');
    expect(r.route).toBe('cloud');
    expect(r.final).toMatchObject({ result: 'NOT_SHOWN', source: 'cloud' });
  });

  it('onHint gets the hint as soon as the device answers', async () => {
    const { router } = setup({ device: dv(plain, 'NOT_SHOWN'), cloud: { result: 'NOT_SHOWN', reason: 'x' } });
    const hints: Verdict[] = [];
    await router.check(plain, photo, { cloudConsent: true, device: HINT_ON, onHint: (h) => hints.push(h) });
    expect(hints).toEqual([dv(plain, 'NOT_SHOWN')]);
  });

  it('a device error is only a missing hint (code kept for the log)', async () => {
    const { router } = setup({ device: new DeviceModelError('timeout', 'slow'), cloud: { result: 'SHOWN', reason: 'x' } });
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.hint).toBeNull();
    expect(r.hintError).toBe('timeout');
    expect(r.final).toMatchObject({ result: 'SHOWN', source: 'cloud' });
  });

  it('a hint slower than the cloud is dropped; the verdict does not wait for it', async () => {
    let release!: (v: Verdict) => void;
    const slow = () => new Promise<Verdict>((res) => (release = res));
    const { router } = setup({ device: slow, cloud: { result: 'SHOWN', reason: 'x' } });
    let hints = 0;
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_ON, onHint: () => hints++ });
    expect(r.final).toMatchObject({ result: 'SHOWN', source: 'cloud' });
    expect(r.hint).toBeNull();
    expect(r.hintError).toBe('late');
    release(dv(plain, 'NOT_SHOWN'));
    await new Promise((res) => setTimeout(res, 0));
    expect(hints).toBe(0);
  });

  it('a "device" answer that did not come from the device is not used as a hint', async () => {
    const spoof: Verdict = { ...dv(plain, 'SHOWN'), source: 'cloud' };
    const { router } = setup({ device: spoof, cloud: { result: 'NOT_SHOWN', reason: 'x' } });
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.hint).toBeNull();
    expect(r.hintError).toBe('not_from_device');
  });

  it('a "cloud" answer that is not a cloud verdict is refused, the check waits', async () => {
    const fakeCloud: CloudChecker = { check: async (c) => ({ ...dv(c, 'SHOWN') }) };
    const device: DeviceVerdictSource = { check: async (c) => dv(c, 'SHOWN') };
    const r = await createRouter({ device, cloud: fakeCloud }).check(plain, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.final).toBeNull();
    expect(r.heldReason).toBe('cloud_error');
  });

  it('retryCloud gives the verdict once the cloud is back, keeping the hint', async () => {
    let up = false;
    const cloudModel = new FakeModel('cloud', CLOUD_MODEL).reply({ result: 'SHOWN', reason: 'hook closed' });
    const router = createRouter({
      device: { check: async (c) => dv(c, 'SHOWN') },
      cloud: createCloudChecker({ model: cloudModel, timeoutMs: 1000 }),
      isOnline: () => up,
    });
    const held = await router.check(safety, photo, { cloudConsent: true, device: HINT_ON });
    expect(held.heldReason).toBe('offline');
    up = true;
    const r = await router.retryCloud(safety, photo, held, { cloudConsent: true, device: HINT_ON });
    expect(r.final).toMatchObject({ result: 'SHOWN', source: 'cloud' });
    expect(r.hint).toEqual(held.hint);
    expect(r.pending).toBeNull();
  });

  it('retryCloud without consent does not send the photo', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'x' } });
    const held = await router.check(safety, photo, { cloudConsent: false, device: HINT_ON });
    expect(await router.retryCloud(safety, photo, held, { cloudConsent: false, device: HINT_ON })).toBe(held);
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('retryCloud with consent given later sends it then', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'NOT_SHOWN', reason: 'loose' } });
    const held = await router.check(safety, photo, { cloudConsent: false, device: HINT_ON });
    const r = await router.retryCloud(safety, photo, held, { cloudConsent: true, device: HINT_ON });
    expect(cloudModel.calls).toHaveLength(1);
    expect(r.final).toMatchObject({ result: 'NOT_SHOWN', source: 'cloud' });
  });

  it('retryCloud refuses a different check, a different photo, or a decided check', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: new Error('offline') });
    const held = await router.check(safety, photo, { cloudConsent: true, device: HINT_ON });
    expect(await router.retryCloud(plain, photo, held, { cloudConsent: true, device: HINT_ON })).toBe(held);
    expect(await router.retryCloud(safety, { mimeType: 'image/jpeg', base64: 'OTHER' }, held, { cloudConsent: true, device: HINT_ON })).toBe(held);
    const decided = await setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'x' } }).router.check(safety, photo, {
      cloudConsent: true,
      device: HINT_ON,
    });
    expect(await router.retryCloud(safety, photo, decided, { cloudConsent: true, device: HINT_ON })).toBe(decided);
  });

  it('every final reason fits the UI limit', async () => {
    const { router } = setup({ device: dv(plain, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'x'.repeat(500) } });
    const r = await router.check(plain, photo, { cloudConsent: true, device: HINT_ON });
    expect(r.final!.reason.length).toBeLessThanOrEqual(REASON_MAX);
  });
});

describe('the device never sets the verdict (every combination)', () => {
  const DEVICE_CODES: DeviceErrorCode[] = [
    'no_api',
    'unavailable',
    'unresponsive',
    'not_initialized',
    'downloading',
    'unsupported_image',
    'timeout',
    'inference_failed',
  ];
  type DeviceCase = { name: string; out: (c: Check) => Verdict | Error };
  const deviceCases: DeviceCase[] = [
    ...(['SHOWN', 'NOT_SHOWN', 'UNSURE'] as const).map((r) => ({ name: `device ${r}`, out: (c: Check) => dv(c, r) })),
    ...DEVICE_CODES.map((code) => ({ name: `device error ${code}`, out: () => new DeviceModelError(code, code) })),
    { name: 'device throws', out: () => new Error('boom') },
    { name: 'device spoofs cloud', out: (c: Check) => ({ ...dv(c, 'SHOWN'), source: 'cloud' as const }) },
  ];
  const cloudCases: Array<{ name: string; reply: object | string | Error }> = [
    { name: 'cloud SHOWN', reply: { result: 'SHOWN', reason: 'c' } },
    { name: 'cloud NOT_SHOWN', reply: { result: 'NOT_SHOWN', reason: 'c' } },
    { name: 'cloud UNSURE', reply: { result: 'UNSURE', reason: 'c' } },
    { name: 'cloud unreadable', reply: 'not json' },
    { name: 'cloud error', reply: new Error('down') },
  ];
  const cases: Array<[string, DeviceCase, boolean, boolean, boolean, boolean, (typeof cloudCases)[number]]> = [];
  for (const d of deviceCases)
    for (const safety of [true, false])
      for (const consent of [true, false])
        for (const online of [true, false])
          for (const showHint of [true, false])
            for (const c of cloudCases)
              cases.push([`${d.name} · safety ${safety} · consent ${consent} · online ${online} · hint ${showHint} · ${c.name}`, d, safety, consent, online, showHint, c]);

  it(`covers ${cases.length} combinations`, () => {
    expect(cases.length).toBe(deviceCases.length * 2 * 2 * 2 * 2 * cloudCases.length);
  });

  it.each(cases)('%s', async (_n, d, safetyTag, consent, online, showHint, c) => {
    const check = mk(safetyTag);
    let deviceCalls = 0;
    const device: DeviceVerdictSource = {
      check: async (ch) => {
        deviceCalls++;
        const out = d.out(ch);
        if (out instanceof Error) throw out;
        return out;
      },
    };
    const cloudModel = new FakeModel('cloud', CLOUD_MODEL);
    if (c.reply instanceof Error) cloudModel.fail(c.reply);
    else cloudModel.reply(c.reply);
    const router = createRouter({ device, cloud: createCloudChecker({ model: cloudModel, timeoutMs: 1000 }), isOnline: () => online });
    const r: RouteResult = await router.check(check, photo, { cloudConsent: consent, device: { showHint } });

    // the verdict is a cloud verdict or nothing
    if (r.final !== null) {
      expect(r.final.source).toBe('cloud');
      expect(r.final.model).toBe(CLOUD_MODEL);
      expect(r.final).not.toBe(r.hint);
      expect(r.pending).toBeNull();
    } else {
      expect(r.pending).toBe('cloud_verdict');
    }
    if (r.hint) expect(r.hint.source).toBe('device');
    // the photo leaves only with consent and a connection
    if (!consent || !online) {
      expect(cloudModel.calls).toHaveLength(0);
      expect(r.final).toBeNull();
    } else {
      expect(cloudModel.calls).toHaveLength(1);
    }
    if (!showHint) expect(deviceCalls).toBe(0);

    // and the step opens only when the cloud said SHOWN
    const pack: Pack = { seat: 's', car: 'c', car_year: 2026, seat_edition: 's1', car_edition: 'c1', checks: [check, mk(!safetyTag)] };
    let flow = reduce(createFlow(pack), { type: 'photo_taken', checkId: check.id });
    flow = reduce(flow, { type: 'result', checkId: check.id, attempt: 1, result: r });
    const cloudSaidShown = consent && online && typeof c.reply === 'object' && !(c.reply instanceof Error) && (c.reply as { result: string }).result === 'SHOWN';
    expect(current(flow)!.status === 'shown').toBe(cloudSaidShown);
  });
});

describe('static guard: nothing in src/ sets a verdict from the device', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.ts')) files.push(p);
    }
  };
  walk(join(__dirname, '../../src'));
  const code = (p: string) =>
    readFileSync(p, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '$1');

  it('the only place that writes RouteResult.final is router.ts, and only as the cloud verdict', () => {
    const writes: string[] = [];
    for (const p of files) for (const m of code(p).matchAll(/\bfinal\s*:\s*([^,\n}]+)/g)) writes.push(`${p.split('/src/')[1]}: final: ${m[1]!.trim()}`);
    // the RouteResult type declaration and the single value in build()
    expect(writes.sort()).toEqual(['device/router.ts: final: Verdict | null;', 'device/router.ts: final: cv'].sort());
  });

  it('the build() argument that becomes final is only ever a cloud answer or null', () => {
    const router = code(join(__dirname, '../../src/device/router.ts'));
    const calls = [...router.matchAll(/build\(check, [^,]+, [^,]+, ([^,)]+)/g)].map((m) => m[1]!.trim());
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const arg of calls) expect(['c.cv', 'null']).toContain(arg);
  });

  it('the pre-cloud filter slot is not wired (no call to screen())', () => {
    for (const p of files) expect(code(p), p).not.toMatch(/\.screen\(/);
  });
});
