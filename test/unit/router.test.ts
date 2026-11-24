import { describe, expect, it } from 'vitest';
import { createCloudChecker } from '../../src/cloud/cloudChecker';
import { createRouter, type DeviceVerdictSource } from '../../src/device/router';
import { DeviceModelError, type PhotoInput } from '../../src/device/photoCheck';
import { readAppConfig } from '../../src/config/rc';
import type { Check, Verdict } from '../../src/schema';
import { FakeModel } from '../helpers/fakes';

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

function setup(opts: { device: Verdict | Error; cloud?: object | Error; rc?: Record<string, string> }) {
  const device: DeviceVerdictSource = {
    check: async () => {
      if (opts.device instanceof Error) throw opts.device;
      return opts.device;
    },
  };
  const cloudModel = new FakeModel('cloud', 'gemini-3.5-flash-lite');
  if (opts.cloud instanceof Error) cloudModel.fail(opts.cloud);
  else if (opts.cloud) cloudModel.reply(opts.cloud);
  const cloud = createCloudChecker({ model: cloudModel, timeoutMs: 1000 });
  const config = readAppConfig((k) => opts.rc?.[k]);
  return { router: createRouter({ device, cloud, config }), cloudModel };
}

describe('cloud checker', () => {
  it('sends the check, what the photo must show and the photo, and returns a cloud verdict', async () => {
    const m = new FakeModel('cloud', 'gemini-3.5-flash-lite').reply({ result: 'SHOWN', reason: 'Hook closed on the bar.' });
    const v = await createCloudChecker({ model: m, timeoutMs: 1000 }).check(mk(true), photo);
    expect(v).toMatchObject({ result: 'SHOWN', source: 'cloud', model: 'gemini-3.5-flash-lite' });
    expect(m.promptText()).toContain('Never answer SHOWN from a label');
    expect(m.calls[0]).toContainEqual({ inlineData: { mimeType: 'image/jpeg', data: '/9j/' } });
  });
});

describe('router', () => {
  const plain = mk(false);
  const safety = mk(true);

  it('device SHOWN on a plain check passes without the cloud', async () => {
    const { router, cloudModel } = setup({ device: dv(plain, 'SHOWN') });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(r.final.result).toBe('SHOWN');
    expect(r.route).toBe('device');
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('device NOT_SHOWN asks for a retake, no cloud call', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'NOT_SHOWN') });
    const r = await router.check(safety, photo, { cloudConsent: true });
    expect(r.final.result).toBe('NOT_SHOWN');
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('device UNSURE goes to the cloud when the user agreed', async () => {
    const { router } = setup({ device: dv(plain, 'UNSURE'), cloud: { result: 'NOT_SHOWN', reason: 'Strap twisted.' } });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(r.final).toMatchObject({ result: 'NOT_SHOWN', source: 'cloud' });
    expect(r.route).toBe('device+cloud');
    expect(r.steps.map((s) => s.source)).toEqual(['device', 'cloud']);
  });

  it('device UNSURE without consent stays UNSURE and offers the technician; photo not sent', async () => {
    const { router, cloudModel } = setup({ device: dv(plain, 'UNSURE'), cloud: { result: 'SHOWN', reason: 'x' } });
    const r = await router.check(plain, photo, { cloudConsent: false });
    expect(r.final.result).toBe('UNSURE');
    expect(r.handoff).toBe(true);
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('device UNSURE with unsure_to_cloud=false stays on the device', async () => {
    const { router, cloudModel } = setup({ device: dv(plain, 'UNSURE'), cloud: { result: 'SHOWN', reason: 'x' }, rc: { unsure_to_cloud: 'false' } });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(r.final.result).toBe('UNSURE');
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('safety check: device SHOWN and cloud SHOWN → SHOWN', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'Hook on anchor.' } });
    const r = await router.check(safety, photo, { cloudConsent: true });
    expect(r.final.result).toBe('SHOWN');
    expect(r.route).toBe('device+cloud');
  });

  it('safety check: device SHOWN but cloud NOT_SHOWN → UNSURE (disagreement) and technician', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'NOT_SHOWN', reason: 'Only the label.' } });
    const r = await router.check(safety, photo, { cloudConsent: true });
    expect(r.final.result).toBe('UNSURE');
    expect(r.disagreement).toBe(true);
    expect(r.handoff).toBe(true);
  });

  it('safety check without consent: SHOWN is held until a cloud second look', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'SHOWN') });
    const r = await router.check(safety, photo, { cloudConsent: false });
    expect(r.final.result).toBe('UNSURE');
    expect(r.pending).toBe('second_look');
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('safety check with safety_second_look=false passes on the device alone', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), rc: { safety_second_look: 'false' } });
    const r = await router.check(safety, photo, { cloudConsent: false });
    expect(r.final.result).toBe('SHOWN');
    expect(r.route).toBe('device');
  });

  it('second_look_all_shown=true also sends a plain SHOWN to the cloud (route P3 of TM-L1)', async () => {
    const { router, cloudModel } = setup({ device: dv(plain, 'SHOWN'), cloud: { result: 'NOT_SHOWN', reason: 'twisted' }, rc: { second_look_all_shown: 'true' } });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(cloudModel.calls).toHaveLength(1);
    expect(r.final.result).toBe('UNSURE');
    expect(r.disagreement).toBe(true);
  });

  it('safety check: cloud error (offline, quota, App Check) holds the step for a second look', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: new Error('429 quota') });
    const r = await router.check(safety, photo, { cloudConsent: true });
    expect(r.final.result).toBe('UNSURE');
    expect(r.pending).toBe('second_look');
    expect(r.cloudError).toContain('429');
  });

  it('UNSURE + cloud error → UNSURE with technician', async () => {
    const { router } = setup({ device: dv(plain, 'UNSURE'), cloud: new Error('offline') });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(r.final.result).toBe('UNSURE');
    expect(r.handoff).toBe(true);
    expect(r.cloudError).toBe('offline');
  });

  it('no on-device model + consent → cloud only', async () => {
    const { router } = setup({ device: new DeviceModelError('no_api', 'x'), cloud: { result: 'SHOWN', reason: 'ok' } });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(r.route).toBe('cloud');
    expect(r.final.source).toBe('cloud');
  });

  it('no on-device model without consent → the device error reaches the UI', async () => {
    const { router } = setup({ device: new DeviceModelError('unavailable', 'x') });
    await expect(router.check(plain, photo, { cloudConsent: false })).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('a device model that still needs a click is reported, not routed to the cloud', async () => {
    const { router, cloudModel } = setup({ device: new DeviceModelError('not_initialized', 'x'), cloud: { result: 'SHOWN', reason: 'x' } });
    await expect(router.check(plain, photo, { cloudConsent: true })).rejects.toMatchObject({ code: 'not_initialized' });
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('a device timeout counts as UNSURE and follows the UNSURE path', async () => {
    const { router } = setup({ device: new DeviceModelError('timeout', 'slow'), cloud: { result: 'SHOWN', reason: 'ok' } });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(r.steps[0]).toMatchObject({ result: 'UNSURE', source: 'device' });
    expect(r.final.result).toBe('SHOWN');
  });

  it('secondLook later confirms a held safety check', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'Hook on anchor.' } });
    const held = await router.check(safety, photo, { cloudConsent: false });
    const r = await router.secondLook(safety, photo, held, { cloudConsent: true });
    expect(r.final.result).toBe('SHOWN');
    expect(r.pending).toBeNull();
    expect(r.steps.map((s) => s.source)).toEqual(['device', 'cloud']);
  });

  it('secondLook without consent does not send the photo', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'x' } });
    const held = await router.check(safety, photo, { cloudConsent: false });
    const r = await router.secondLook(safety, photo, held, { cloudConsent: false });
    expect(r).toBe(held);
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('secondLook refuses a different check or a different photo', async () => {
    const { router, cloudModel } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'SHOWN', reason: 'x' } });
    const held = await router.check(safety, photo, { cloudConsent: false });
    expect(await router.secondLook(plain, photo, held, { cloudConsent: true })).toBe(held);
    expect(await router.secondLook(safety, { mimeType: 'image/jpeg', base64: 'OTHER' }, held, { cloudConsent: true })).toBe(held);
    expect(cloudModel.calls).toHaveLength(0);
  });

  it('records why a step is held', async () => {
    const a = await setup({ device: dv(safety, 'SHOWN') }).router.check(safety, photo, { cloudConsent: false });
    expect(a.heldReason).toBe('no_consent');
    const b = await setup({ device: dv(safety, 'SHOWN'), cloud: new Error('offline') }).router.check(safety, photo, { cloudConsent: true });
    expect(b.heldReason).toBe('cloud_error');
  });

  it('no on-device model + cloud failure → UNSURE with technician, not a raw error', async () => {
    const { router } = setup({ device: new DeviceModelError('no_api', 'x'), cloud: new Error('429 quota') });
    const r = await router.check(plain, photo, { cloudConsent: true });
    expect(r.final.result).toBe('UNSURE');
    expect(r.handoff).toBe(true);
    expect(r.cloudError).toContain('429');
  });

  it('every final reason fits the UI limit', async () => {
    const { router } = setup({ device: dv(safety, 'SHOWN'), cloud: { result: 'NOT_SHOWN', reason: 'z'.repeat(500) } });
    const r = await router.check(safety, photo, { cloudConsent: true });
    for (const v of [r.final, ...r.steps]) expect(v.reason.length).toBeLessThanOrEqual(120);
  });
});
