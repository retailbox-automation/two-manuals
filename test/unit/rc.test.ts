import { describe, expect, it } from 'vitest';
import { RC_DEFAULTS, readAppConfig } from '../../src/config/rc';

const getter = (values: Record<string, string>) => (key: string) => values[key];

describe('readAppConfig', () => {
  it('uses code defaults when Remote Config has nothing', () => {
    const c = readAppConfig(getter({}));
    expect(c.packModel).toBe('gemini-3.5-flash-lite');
    expect(c.cloudCheckModel).toBe('gemini-3.5-flash-lite');
    expect(c.deviceApproach).toBe(RC_DEFAULTS.device_approach);
    expect(c.deviceApproach).toBe('A');
    expect(c.fingerprint).toEqual({ gemma4: [272, 274], v3nano: [263] });
    expect(c.packMinChecks).toBe(5);
    expect(c.packMaxChecks).toBe(7);
  });

  it('reads remote values', () => {
    const c = readAppConfig(
      getter({ pack_model: 'gemini-3.8-flash', device_approach: 'B', device_fp_gemma4: ' 272, 273 ', device_timeout_ms: '9000' }),
    );
    expect(c.packModel).toBe('gemini-3.8-flash');
    expect(c.deviceApproach).toBe('B');
    expect(c.fingerprint.gemma4).toEqual([272, 273]);
    expect(c.deviceTimeoutMs).toBe(9000);
  });

  it('ignores an unknown approach and keeps the default', () => {
    expect(readAppConfig(getter({ device_approach: 'Z' })).deviceApproach).toBe(RC_DEFAULTS.device_approach);
  });

  it('ignores non-numeric and out-of-range numbers', () => {
    const c = readAppConfig(getter({ device_timeout_ms: 'soon', pack_min_checks: '0', pack_max_checks: '50' }));
    expect(c.deviceTimeoutMs).toBe(Number(RC_DEFAULTS.device_timeout_ms));
    expect(c.packMinChecks).toBe(5);
    expect(c.packMaxChecks).toBe(7);
  });

  it('keeps min not above max', () => {
    const c = readAppConfig(getter({ pack_min_checks: '7', pack_max_checks: '6' }));
    expect(c.packMinChecks).toBeLessThanOrEqual(c.packMaxChecks);
  });

  it('ignores a malformed fingerprint list and keeps the default', () => {
    for (const bad of ['', 'abc', '272,,274', '-1', '0', '272;274', '1234567'])
      expect(readAppConfig(getter({ device_fp_v3nano: bad })).fingerprint.v3nano, bad).toEqual([263]);
  });

  it('no route switches are left that could let the device decide', () => {
    for (const k of ['unsure_to_cloud', 'safety_second_look', 'second_look_all_shown']) expect(k in RC_DEFAULTS, k).toBe(false);
  });

  it('rejects an empty model name', () => {
    expect(readAppConfig(getter({ cloud_check_model: '  ' })).cloudCheckModel).toBe('gemini-3.5-flash-lite');
  });

  it('every default is a string (Remote Config defaultConfig format)', () => {
    for (const v of Object.values(RC_DEFAULTS)) expect(typeof v).toBe('string');
  });
});
