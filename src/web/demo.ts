/**
 * The demo pair a judge can open without their own manuals: one public convertible-seat manual and
 * one public 2026 minivan owner's manual (titles, editions and links: README "Demo data" and
 * ATTRIBUTION.md). On screen the pair has neutral labels, without brand names or logos.
 * The pack itself was built once by the cloud pack builder and stored in the shared, read-only
 * `packs/` collection; a copy ships in /demo-pack.json for offline use.
 */
import type { ChildFacts, ManualEditions } from '../cloud/packBuilder';
import type { Check, InstallPath } from '../schema';

export interface PhotoCredit {
  author: string;
  license: string;
  licenseUrl: string;
  /** File page on Wikimedia Commons. */
  source: string;
  /** What we changed (crop, scale), if anything. */
  changes?: string;
}

export interface SamplePhoto {
  /** Served path under /samples/. */
  file: string;
  /** What the sample shows, in plain words (shown under the thumbnail). */
  label: string;
  credit: PhotoCredit;
}

export type CheckTopic = 'tether_hook' | 'under_head_restraint' | 'lower_anchors' | 'strap_flat' | 'tether_tight' | 'seat_belt_path' | 'recline';

export const DEMO = {
  /** Pack identity (slugs used in the pack key; not shown on screen). */
  seat: 'convertible-demo-seat',
  car: 'minivan-demo-2026',
  carYear: 2026,
  editions: { seat: 'is0200e-01', car: 'om08082u' } satisfies ManualEditions,
  facts: { direction: 'forward', childWeightLb: 31, seatPosition: 'second row, right' } satisfies ChildFacts,
  /** Neutral labels for the screen and the technician summary (contest rules: no third-party marks). */
  display: {
    seat: 'Convertible car seat',
    seatNote: 'forward-facing, 5-point harness',
    car: '2026 minivan',
    carNote: "owner's manual, child-restraint section",
    position: 'rear right',
    child: '31 lb',
  },
  /** Page counts of the two public manuals the pack was read from. */
  pages: { seat: 106, car: 776 },
  defaultPath: 'lower_anchors' as InstallPath,
};

/** Which topic a check of the demo pack is about (by its id and title). */
export function topicOf(c: Pick<Check, 'id' | 'title'>): CheckTopic | null {
  const t = `${c.id} ${c.title}`.toLowerCase();
  if (/head ?(rest|restraint)/.test(t)) return 'under_head_restraint';
  if (/recline|bubble|level indicator/.test(t)) return 'recline';
  if (/belt path|seat belt|vehicle belt|lap/.test(t)) return 'seat_belt_path';
  if (/lower|latch|anchor bar/.test(t)) return 'lower_anchors';
  if (/twist|flat/.test(t)) return 'strap_flat';
  if (/tight|slack|taut/.test(t)) return 'tether_tight';
  if (/hook|tether anchor|tether/.test(t)) return 'tether_hook';
  return null;
}

/**
 * Sample photos per topic (Wikimedia Commons, free licences, credited under every photo and in
 * ATTRIBUTION.md). Filled from samples.json at start-up so photos can change without a rebuild.
 */
export type SampleCatalog = Partial<Record<CheckTopic, SamplePhoto[]>>;

export async function loadSamples(): Promise<SampleCatalog> {
  try {
    const r = await fetch('/samples/samples.json', { cache: 'no-cache' });
    if (!r.ok) return {};
    return (await r.json()) as SampleCatalog;
  } catch {
    return {};
  }
}
