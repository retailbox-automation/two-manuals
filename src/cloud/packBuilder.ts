/**
 * Pack builder: the cloud half of Two Manuals. A cloud model (ONLY_IN_CLOUD) reads the
 * child-seat sections of the two manuals — cut by bookmarks, never the whole manual — and
 * returns 5–7 photo checks, each with the PDF page it comes from.
 *
 * Measured by TM-L1 on 24.11.2026: a 776-page owner's manual in one request timed out (503),
 * the 20-page "Child safety" section answered correctly in 4.6 s.
 */
import { CAR_YEAR_MAX, CAR_YEAR_MIN, EditionSchema, PACK_MAX_CHECKS, parsePack, type Check, type Pack } from '../schema';
import type { PromptModel, PromptPart } from '../ai/types';

export type ManualKind = 'seat' | 'car';

export interface ManualSection {
  manual: ManualKind;
  /** Bookmark title of the section, e.g. "1-2. Child safety". */
  title: string;
  /** First and last PDF page of the section in the original manual (1-based, inclusive). */
  firstPage: number;
  lastPage: number;
  content:
    | { kind: 'pdf'; base64: string }
    /** `label` is the printed page label (what the parent sees in the paper manual). */
    | { kind: 'text'; pages: Array<{ page: number; text: string; label?: string | null }> };
}

export interface ChildFacts {
  childWeightLb?: number;
  direction?: 'rear' | 'forward';
  seatPosition?: string;
}

export interface ManualEditions {
  /** Seat manual edition (document number or revision), any case; stored as a slug. */
  seat: string;
  /** Vehicle owner's manual edition, e.g. the publisher's document number. */
  car: string;
}

export interface PackRequest {
  seat: string;
  car: string;
  /** Model year of the vehicle. */
  carYear: number;
  editions: ManualEditions;
  sections: ManualSection[];
  facts?: ChildFacts;
}

/** Lowercase slug of a manual edition, as stored in a pack and in its cache key. */
export function editionId(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function requestError(req: PackRequest): string | null {
  if (!Number.isInteger(req.carYear) || req.carYear < CAR_YEAR_MIN || req.carYear > CAR_YEAR_MAX) {
    return `car model year must be a whole number from ${CAR_YEAR_MIN} to ${CAR_YEAR_MAX}`;
  }
  for (const m of ['seat', 'car'] as const) {
    if (!EditionSchema.safeParse(editionId(req.editions?.[m] ?? '')).success) return `the ${m} manual edition is missing`;
  }
  return null;
}

export interface PackLimits {
  minChecks: number;
  maxChecks: number;
}

export interface PackBuildResult {
  pack: Pack;
  model: string;
  /** Pages or checks removed because they pointed outside the sections the model was given. */
  dropped: Array<{ id: string; why: string }>;
}

export type PackErrorCode = 'missing_manual' | 'bad_request' | 'bad_output' | 'too_few_checks';

export class PackError extends Error {
  override name = 'PackError';
  constructor(
    readonly code: PackErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** JSON schema for the cloud model's structured output (plain JSON schema, accepted by AI Logic). */
export const PACK_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    checks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          photo_must_show: { type: 'string' },
          seat_page: { type: 'integer', nullable: true },
          car_page: { type: 'integer', nullable: true },
          safety_tag: { type: 'boolean' },
        },
        required: ['id', 'title', 'photo_must_show', 'seat_page', 'car_page', 'safety_tag'],
      },
    },
  },
  required: ['checks'],
} as const;

const TITLE_MAX = 120;
const MUST_SHOW_MAX = 400;

function describeFacts(f?: ChildFacts): string {
  if (!f) return 'No child details were given.';
  const bits: string[] = [];
  if (f.childWeightLb !== undefined) bits.push(`child weight ${f.childWeightLb} lb`);
  if (f.direction) bits.push(`${f.direction}-facing`);
  if (f.seatPosition) bits.push(`vehicle seat: ${f.seatPosition}`);
  return bits.length ? `Child details: ${bits.join(', ')}.` : 'No child details were given.';
}

function instructions(req: PackRequest, limits: PackLimits): string {
  return [
    `You prepare a photo checklist for installing the child car seat "${req.seat}" in the vehicle "${req.car}" (model year ${req.carYear}).`,
    'You are given sections of two manuals: the car seat manual and the vehicle owner\'s manual.',
    describeFacts(req.facts),
    `Write between ${limits.minChecks} and ${limits.maxChecks} checks a parent can prove with ONE photo each.`,
    'Each check must follow from what these sections say (where both manuals matter, cite both).',
    'Only write checks about installation parts a photo can show. Do not write checks about the child\'s weight or age:',
    'the app compares those numbers with the manual limits itself. Do use the child details to pick the installation method',
    'both manuals allow for this child (for example lower anchors or the vehicle belt), and read the limits exactly.',
    'If the vehicle manual says how the top tether strap must pass the head restraint, include that as its own check.',
    'For every check give:',
    '- id: short lowercase slug;',
    '- title: one short line;',
    '- photo_must_show: the exact parts a photo must show for the check to count as visible;',
    '- seat_page / car_page: the PDF page number where the manual says it, using the PDF page numbers stated',
    '  for each section below (not the printed page labels); null if that manual does not cover the check;',
    '- safety_tag: true if a mistake in this check can stop the seat from holding the child in a crash.',
    'Never describe an installation as acceptable or approved; describe only what must be visible.',
  ].join('\n');
}

function sectionParts(s: ManualSection): PromptPart[] {
  const who = s.manual === 'seat' ? 'car seat manual' : "vehicle owner's manual";
  if (s.content.kind === 'pdf') {
    return [
      {
        text: `The next attachment is the ${who} section "${s.title}", PDF pages ${s.firstPage} to ${s.lastPage}; its first page is PDF page ${s.firstPage}.`,
      },
      { inlineData: { mimeType: 'application/pdf', data: s.content.base64 } },
    ];
  }
  const label = s.manual === 'seat' ? 'seat manual' : 'car manual';
  const body = s.content.pages
    .map((p) => `--- ${label}, PDF page ${p.page}${p.label ? ` (printed page ${p.label})` : ''} ---\n${p.text}`)
    .join('\n');
  return [{ text: `Section "${s.title}" of the ${who}, PDF pages ${s.firstPage} to ${s.lastPage}:\n${body}` }];
}

function slug(raw: unknown, fallback: string): string {
  const s = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

function inRanges(page: unknown, ranges: Array<[number, number]>): boolean {
  return typeof page === 'number' && Number.isInteger(page) && ranges.some(([a, b]) => page >= a && page <= b);
}

function ranges(req: PackRequest, manual: ManualKind): Array<[number, number]> {
  return req.sections.filter((s) => s.manual === manual).map((s): [number, number] => [s.firstPage, s.lastPage]);
}

/**
 * True when a (cached) pack belongs to this request: same seat, car, model year and manual
 * editions, every page inside the sections.
 */
export function packFitsRequest(pack: Pack, req: PackRequest): boolean {
  if (pack.seat !== req.seat || pack.car !== req.car || pack.car_year !== req.carYear) return false;
  if (pack.seat_edition !== editionId(req.editions.seat) || pack.car_edition !== editionId(req.editions.car)) return false;
  const seat = ranges(req, 'seat');
  const car = ranges(req, 'car');
  return pack.checks.every(
    (c) => (c.seat_page === null || inRanges(c.seat_page, seat)) && (c.car_page === null || inRanges(c.car_page, car)),
  );
}

export async function buildPack(req: PackRequest, model: PromptModel, limits: PackLimits): Promise<PackBuildResult> {
  const bad = requestError(req);
  if (bad) throw new PackError('bad_request', bad);
  const seatRanges = ranges(req, 'seat');
  const carRanges = ranges(req, 'car');
  if (!seatRanges.length || !carRanges.length) {
    throw new PackError('missing_manual', 'a pack needs at least one section from each of the two manuals');
  }

  const parts: PromptPart[] = [{ text: instructions(req, limits) }, ...req.sections.flatMap(sectionParts)];
  const reply = await model.generate(parts);

  let raw: unknown;
  try {
    raw = JSON.parse(reply.text);
  } catch {
    throw new PackError('bad_output', 'the cloud model did not return JSON');
  }
  const rawChecks = (raw as { checks?: unknown })?.checks;
  if (!Array.isArray(rawChecks)) throw new PackError('bad_output', 'the cloud model returned no checks array');

  const dropped: PackBuildResult['dropped'] = [];
  const seen = new Set<string>();
  const checks: Check[] = [];
  rawChecks.forEach((item: unknown, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      dropped.push({ id: `item-${i + 1}`, why: 'not an object' });
      return;
    }
    const rc = item as Record<string, unknown>;
    let id = slug(rc.id, `check-${i + 1}`);
    while (seen.has(id)) id = `${id}-${i + 1}`;
    let seat_page = rc.seat_page ?? null;
    let car_page = rc.car_page ?? null;
    if (seat_page !== null && !inRanges(seat_page, seatRanges)) {
      dropped.push({ id, why: `seat_page ${String(seat_page)} is outside the seat manual sections` });
      seat_page = null;
    }
    if (car_page !== null && !inRanges(car_page, carRanges)) {
      dropped.push({ id, why: `car_page ${String(car_page)} is outside the car manual sections` });
      car_page = null;
    }
    if (seat_page === null && car_page === null) return;
    const title = String(rc.title ?? '').trim().slice(0, TITLE_MAX);
    const photo_must_show = String(rc.photo_must_show ?? '').trim().slice(0, MUST_SHOW_MAX);
    if (!title || !photo_must_show) {
      dropped.push({ id, why: 'missing title or photo_must_show' });
      return;
    }
    seen.add(id);
    checks.push({
      id,
      title,
      photo_must_show,
      seat_page: seat_page as number | null,
      car_page: car_page as number | null,
      safety_tag: rc.safety_tag === true,
    });
  });

  const max = Math.min(limits.maxChecks, PACK_MAX_CHECKS);
  if (checks.length < limits.minChecks) {
    throw new PackError(
      'too_few_checks',
      `only ${checks.length} checks cite pages inside the given sections (need ${limits.minChecks})`,
    );
  }
  let pack: Pack;
  try {
    pack = parsePack({
      seat: req.seat,
      car: req.car,
      car_year: req.carYear,
      seat_edition: editionId(req.editions.seat),
      car_edition: editionId(req.editions.car),
      checks: checks.slice(0, max),
    });
  } catch (e) {
    throw new PackError('bad_output', e instanceof Error ? e.message : String(e));
  }
  return { pack, model: reply.model, dropped };
}
