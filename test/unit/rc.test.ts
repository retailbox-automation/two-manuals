import { describe, expect, it } from 'vitest';
import { RC_DEFAULTS, readAppConfig } from '../../src/config/rc';

const getter = (values: Record<string, string>) => (key: string) => values[key];

describe('readAppConfig', () => {
  it('uses code defaults when Remote Config has nothing', () => {
    const c = readAppConfig(getter({}));
    expect(c.packModel).toBe('gemini-3.5-flash-lite');
    expect(c.cloudCheckModel).toBe('gemini-3.5-flash-lite');
    expect(c.deviceApproach).toBe(RC_DEFAULTS.device_approach);
    expect(c.unsureToCloud).toBe(true);
    expect(c.safetySecondLook).toBe(true);
    expect(c.secondLookAllShown).toBe(false);
    expect(c.packMinChecks).toBe(5);
    expect(c.packMaxChecks).toBe(7);
  });

  it('reads remote values', () => {
    const c = readAppConfig(
      getter({ pack_model: 'gemini-3.8-flash', device_approach: 'A', unsure_to_cloud: 'false', device_timeout_ms: '9000' }),
    );
    expect(c.packModel).toBe('gemini-3.8-flash');
    expect(c.deviceApproach).toBe('A');
    expect(c.unsureToCloud).toBe(false);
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

  it('rejects an empty model name', () => {
    expect(readAppConfig(getter({ cloud_check_model: '  ' })).cloudCheckModel).toBe('gemini-3.5-flash-lite');
  });

  it('every default is a string (Remote Config defaultConfig format)', () => {
    for (const v of Object.values(RC_DEFAULTS)) expect(typeof v).toBe('string');
  });
});
