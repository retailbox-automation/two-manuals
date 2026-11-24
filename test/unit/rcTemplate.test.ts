import { describe, expect, it } from 'vitest';
import { RC_DEFAULTS } from '../../src/config/rc';
import template from '../../config/remote-config.template.json';

describe('Remote Config server template', () => {
  it('has exactly the keys of the in-code defaults, with the same default values', () => {
    const params = template.parameters as Record<string, { defaultValue: { value: string }; valueType: string }>;
    expect(Object.keys(params).sort()).toEqual(Object.keys(RC_DEFAULTS).sort());
    for (const [k, v] of Object.entries(RC_DEFAULTS)) expect(params[k]!.defaultValue.value, k).toBe(v);
  });

  it('declares a value type for every parameter', () => {
    for (const p of Object.values(template.parameters)) expect(['STRING', 'BOOLEAN', 'NUMBER', 'JSON']).toContain(p.valueType);
  });
});
