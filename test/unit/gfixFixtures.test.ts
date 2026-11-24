// Fixtures from GCODE → GFIX, accepted and translated to route (c) by CT2411-TMW (see the "about"
// field of each file). Every case runs through the real code: verdictFromText, createRouter, buildPack.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { verdictFromText } from '../../src/ai/verdictParse';
import { createRouter, photoKey, type DeviceVerdictSource } from '../../src/device/router';
import type { CloudChecker } from '../../src/cloud/cloudChecker';
import { buildPack, type PackRequest } from '../../src/cloud/packBuilder';
import { parsePack, type Check, type Verdict } from '../../src/schema';
import type { PhotoInput } from '../../src/device/photoCheck';
import { FakeModel } from '../helpers/fakes';

const fx = (n: string) => JSON.parse(readFileSync(new URL(`../fixtures/gfix/${n}`, import.meta.url), 'utf8'));

describe('gfix/pack.json', () => {
  it('is a valid pack under the current schema (model year and editions included)', () => {
    expect(parsePack(fx('pack.json')).checks).toHaveLength(7);
  });
});

describe('gfix/verdict-from-text.json through the real verdictFromText', () => {
  const cases = fx('verdict-from-text.json').cases as Array<{ id: string; name: string; args: [Check, string, 'device' | 'cloud', string]; expected: Verdict }>;
  it('has 5 cases', () => expect(cases).toHaveLength(5));
  it.each(cases.map((c) => [`${c.id} ${c.name}`, c] as const))('%s', (_n, c) => {
    expect(verdictFromText(...c.args)).toEqual(c.expected);
  });
});

type Stub = { kind: 'verdict'; value: Verdict } | { kind: 'error'; message: string } | { kind: 'must_not_call' };
type RouterCase = {
  id: string;
  name: string;
  stubs: { device: Stub; cloud: Stub };
  args: [Check, PhotoInput, { cloudConsent: boolean; device: { showHint: boolean } }];
  expected: Record<string, unknown> & { cloudCalls: number; deviceCalls: number };
};

function stub(s: Stub, count: () => void): (c: Check, p: PhotoInput) => Promise<Verdict> {
  return async () => {
    count();
    if (s.kind === 'verdict') return s.value;
    if (s.kind === 'error') throw new Error(s.message);
    throw new Error('must_not_call was called');
  };
}

describe('gfix/router.json through the real router (route (c))', () => {
  const cases = fx('router.json').cases as RouterCase[];
  it('has 7 cases, none with a route switch left', () => {
    expect(cases).toHaveLength(7);
    for (const c of cases) expect(c).not.toHaveProperty('config_rc_overrides');
  });
  it.each(cases.map((c) => [`${c.id} ${c.name}`, c] as const))('%s', async (_n, c) => {
    let deviceCalls = 0;
    let cloudCalls = 0;
    const device: DeviceVerdictSource = { check: stub(c.stubs.device, () => deviceCalls++) };
    const cloud: CloudChecker = { check: stub(c.stubs.cloud, () => cloudCalls++) };
    const [check, photo, opts] = c.args;
    const r = await createRouter({ device, cloud }).check(check, photo, opts);
    const e = c.expected;
    expect(r.check_id).toBe(check.id);
    expect(r.photoKey).toBe(photoKey(photo));
    expect(r.final).toEqual(e.final);
    expect(r.hint).toEqual(e.hint);
    expect(r.route).toBe(e.route);
    expect(r.pending).toBe(e.pending);
    expect(r.heldReason ?? null).toBe(e.heldReason);
    expect(r.cloudError ?? null).toBe(e.cloudError);
    expect(r.disagreement).toBe(e.disagreement);
    expect(r.handoff).toBe(e.handoff);
    expect(r.steps).toEqual(e.steps);
    expect(cloudCalls).toBe(e.cloudCalls);
    expect(deviceCalls).toBe(e.deviceCalls);
    // route (c): a verdict, when there is one, is the cloud's
    if (r.final) expect(r.final.source).toBe('cloud');
  });
});

describe('gfix/build-pack.json through the real buildPack', () => {
  const cases = fx('build-pack.json').cases as Array<{
    id: string;
    name: string;
    request: PackRequest;
    limits: { minChecks: number; maxChecks: number };
    model_stub: { text: string; model: string };
    expected: { pack?: unknown; model?: string; dropped?: unknown; rejects?: { code: string }; modelCalls?: number };
  }>;
  it('has 4 cases', () => expect(cases).toHaveLength(4));
  it.each(cases.map((c) => [`${c.id} ${c.name}`, c] as const))('%s', async (_n, c) => {
    const model = new FakeModel('cloud', c.model_stub.model).reply(c.model_stub.text);
    if (c.expected.rejects) {
      await expect(buildPack(c.request, model, c.limits)).rejects.toMatchObject({ code: c.expected.rejects.code });
      if (c.expected.modelCalls !== undefined) expect(model.calls).toHaveLength(c.expected.modelCalls);
      return;
    }
    const out = await buildPack(c.request, model, c.limits);
    expect(out.pack).toEqual(c.expected.pack);
    expect(out.model).toBe(c.expected.model);
    expect(out.dropped).toEqual(c.expected.dropped);
  });
});
