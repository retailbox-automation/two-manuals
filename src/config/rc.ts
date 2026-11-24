/**
 * Remote Config keys and in-code defaults. The app works with these defaults when Remote
 * Config is unreachable (offline in the garage). Values are strings, as Remote Config stores them.
 */
export const RC_DEFAULTS = {
  /** Cloud model that reads the two manual sections and writes the pack. */
  pack_model: 'gemini-3.5-flash-lite',
  /** Cloud model for the second look at a photo. */
  cloud_check_model: 'gemini-3.5-flash-lite',
  /**
   * On-device prompt: "A" asks for the enum directly; "B" first describes the parts the photo
   * must show, then decides. Provisional "B" until the TM-L1 measurement picks the default.
   */
  device_approach: 'B',
  /** Device UNSURE → cloud second look (only with the user's consent). */
  unsure_to_cloud: 'true',
  /** Checks with safety_tag need a cloud second look before they pass. */
  safety_second_look: 'true',
  /** Every device SHOWN gets a cloud second look (TM-L1 route P3). Off by default; set from the measurement. */
  second_look_all_shown: 'false',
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
  unsureToCloud: boolean;
  safetySecondLook: boolean;
  secondLookAllShown: boolean;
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

function bool(get: RcGetter, key: RcKey): boolean {
  const v = get(key)?.trim().toLowerCase();
  if (v === 'true' || v === 'false') return v === 'true';
  return RC_DEFAULTS[key] === 'true';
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
    unsureToCloud: bool(get, 'unsure_to_cloud'),
    safetySecondLook: bool(get, 'safety_second_look'),
    secondLookAllShown: bool(get, 'second_look_all_shown'),
    deviceTimeoutMs: int(get, 'device_timeout_ms', 1000, 600_000),
    cloudTimeoutMs: int(get, 'cloud_timeout_ms', 1000, 600_000),
    packMinChecks,
    packMaxChecks,
    uiStringsOverride: get('ui_strings_override') ?? RC_DEFAULTS.ui_strings_override,
  };
}
