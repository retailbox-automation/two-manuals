/**
 * Remote Config keys and in-code defaults. The app works with these defaults when Remote
 * Config is unreachable (offline in the garage). Values are strings, as Remote Config stores them.
 */
export const RC_DEFAULTS = {
  /** Cloud model that reads the two manual sections and writes the pack. */
  pack_model: 'gemini-3.5-flash-lite',
  /** Cloud model that gives the verdict on every photo check (route (c) of TM-L1). */
  cloud_check_model: 'gemini-3.5-flash-lite',
  /**
   * On-device HINT prompt (the hint never decides): "A" asks for the enum directly (TM-L1:
   * 0.9 s median on Gemma 4); "B" first describes the parts the photo must show, then decides.
   */
  device_approach: 'A',
  /** Token counts of the 960×540 reference image that mean Gemma 4 (TM-L1: 272; 274 at 960×734). */
  device_fp_gemma4: '272,274',
  /** Token counts of the reference image that mean Nano v3, Chrome's default model (TM-L1: 263). */
  device_fp_v3nano: '263',
  device_timeout_ms: '60000',
  cloud_timeout_ms: '60000',
  pack_min_checks: '5',
  pack_max_checks: '7',
  /** JSON object overriding entries of STRINGS; entries with banned words are ignored. */
  ui_strings_override: '',
} as const;

export type RcKey = keyof typeof RC_DEFAULTS;
export type DeviceApproach = 'A' | 'B';

export interface AppConfig {
  packModel: string;
  cloudCheckModel: string;
  deviceApproach: DeviceApproach;
  /** Reference-image token counts per on-device model (modelFingerprint.ts). */
  fingerprint: { gemma4: number[]; v3nano: number[] };
  deviceTimeoutMs: number;
  cloudTimeoutMs: number;
  packMinChecks: number;
  packMaxChecks: number;
  uiStringsOverride: string;
}

/** Reads one raw value; returns undefined when Remote Config has no value for the key. */
export type RcGetter = (key: RcKey) => string | undefined;

function str(get: RcGetter, key: RcKey): string {
  const v = get(key)?.trim();
  return v ? v : RC_DEFAULTS[key];
}

/** Comma-separated positive integers; anything malformed falls back to the default list. */
function intList(get: RcGetter, key: RcKey): number[] {
  const parse = (raw: string) => raw.split(',').map((x) => x.trim());
  const parts = parse(get(key)?.trim() || RC_DEFAULTS[key]);
  const ok = parts.length > 0 && parts.every((x) => /^\d{1,6}$/.test(x) && Number(x) > 0);
  return (ok ? parts : parse(RC_DEFAULTS[key])).map(Number);
}

function int(get: RcGetter, key: RcKey, min: number, max: number): number {
  const fallback = Number(RC_DEFAULTS[key]);
  const raw = get(key)?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return n >= min && n <= max ? n : fallback;
}

export function readAppConfig(get: RcGetter): AppConfig {
  const approach = str(get, 'device_approach');
  let packMinChecks = int(get, 'pack_min_checks', 1, 7);
  const packMaxChecks = int(get, 'pack_max_checks', 1, 7);
  if (packMinChecks > packMaxChecks) packMinChecks = packMaxChecks;
  return {
    packModel: str(get, 'pack_model'),
    cloudCheckModel: str(get, 'cloud_check_model'),
    deviceApproach: approach === 'A' || approach === 'B' ? approach : (RC_DEFAULTS.device_approach as DeviceApproach),
    fingerprint: { gemma4: intList(get, 'device_fp_gemma4'), v3nano: intList(get, 'device_fp_v3nano') },
    deviceTimeoutMs: int(get, 'device_timeout_ms', 1000, 600_000),
    cloudTimeoutMs: int(get, 'cloud_timeout_ms', 1000, 600_000),
    packMinChecks,
    packMaxChecks,
    uiStringsOverride: get('ui_strings_override') ?? RC_DEFAULTS.ui_strings_override,
  };
}
