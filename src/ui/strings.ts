/**
 * Every text the user reads. Product rule: the app never calls an installation "safe".
 * It only says what the manuals ask and what the photo shows, and sends the rest to a
 * certified technician. Tests scan these strings and the whole source tree for the banned words.
 */
export const STRINGS = {
  appTitle: 'Two Manuals',
  verdictShown: 'The photo shows this.',
  verdictNotShown: 'The photo does not show this. Adjust and take a new photo.',
  verdictUnsure: 'The photo is not clear enough to tell.',
  lockedHint: 'Take a photo that shows this check to open the next one.',
  sendToTechnician: 'Send to a certified technician',
  hintLabel: 'Quick hint from this computer (the cloud gives the answer):',
  awaitingCloud: 'Waiting for the cloud to check this photo. The next check opens after that.',
  awaitingCloudOffline: 'No connection. This check waits for the cloud; the next check opens after that.',
  awaitingCloudConsent: 'This check needs the cloud to look at the photo. Nothing was sent.',
  retryCloud: 'Try the cloud again',
  disagreement: 'The quick hint and the cloud read this photo differently. The cloud answer counts.',
  cloudConsentQuestion: 'Send this photo to the cloud to check it? It leaves this computer.',
  deviceEnableGemma4:
    'For quick photo hints on this computer, use Chrome 159 or later, turn on chrome://flags/#gemma4-for-built-in-ai and On-device AI in chrome://settings/ai. Without them every check is still answered by the cloud.',
  deviceNoApi: 'This browser has no on-device model. Use Chrome on a desktop computer.',
  deviceUnavailable: 'The on-device model is turned off or not supported on this computer.',
  deviceDownloadable: 'The on-device model needs a one-time download. Press Start to begin.',
  deviceDownloading: 'Downloading the on-device model…',
  deviceTimeout: 'The on-device model took too long. Try again.',
  unsupportedImage: 'Use a JPEG or PNG photo.',
  allChecksShown: 'Every check has a photo that shows it. A certified technician can still review the pack.',
  sourceDevice: 'Hint from this computer',
  sourceCloud: 'Answer from the cloud',
  pageRef: 'seat manual p.{seat} · car manual p.{car}',
  // Screen B: check strip, the two halves of a check, chips and buttons.
  sectionManualsAsk: 'What the manuals ask',
  sectionPhotoShows: 'What the photo shows',
  chipShown: 'Shown',
  chipNotShown: 'Not shown',
  chipNotSure: 'Not sure',
  chipWaiting: 'Waiting for the cloud',
  btnTakePhoto: 'Take a photo',
  btnRetake: 'Take another photo',
  btnWhereToLook: 'Show me where to look',
  btnNext: 'Next check',
  whereToLookIntro: 'The photo needs to show:',
  chipNotUsed: 'Not used',
  carManual: 'Car manual',
  seatManual: 'Seat manual',
} as const;

export type StringKey = keyof typeof STRINGS;
export type Strings = Record<StringKey, string>;

// "safe", "safely", "safer", "safest", "unsafe" as whole words. "safety" (the manuals'
// own section name) and unrelated words like "safeguard" are allowed.
const BANNED = /\b(un)?safe(ly|r|st)?\b/i;

export function findBannedWord(text: string): string | null {
  const m = BANNED.exec(text);
  return m ? m[0] : null;
}

/** Merges a Remote Config JSON override into the built-in strings; bad entries are dropped. */
export function applyStringsOverride(json: string): Strings {
  const out: Strings = { ...STRINGS };
  if (!json.trim()) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!(key in STRINGS) || typeof value !== 'string' || !value.trim()) continue;
    if (findBannedWord(value)) continue;
    out[key as StringKey] = value;
  }
  return out;
}

export function formatPageRef(s: Strings, seatPage: number | null, carPage: number | null): string {
  if (seatPage !== null && carPage !== null) {
    return s.pageRef.replace('{seat}', String(seatPage)).replace('{car}', String(carPage));
  }
  if (seatPage !== null) return `seat manual p.${seatPage}`;
  return `car manual p.${carPage}`;
}
