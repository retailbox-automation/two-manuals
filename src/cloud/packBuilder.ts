/**
 * Pack builder: the cloud half of Two Manuals. A cloud model (ONLY_IN_CLOUD) reads the
 * child-seat sections of the two manuals — cut by bookmarks, never the whole manual — and
 * returns 5–7 photo checks, each with the PDF page it comes from.
 *
 * Measured by TM-L1 on 24.11.2026: a 776-page owner's manual in one request timed out (503),
 * the 20-page "Child safety" section answered correctly in 4.6 s.
 */
import {
  CAR_YEAR_MAX,
  CAR_YEAR_MIN,
  EditionSchema,
  PACK_MAX_CHECKS,
  QUOTE_MAX,
  REMINDERS_MAX,
  parsePack,
  type Check,
  type InstallPath,
  type Pack,
  type Reminder,
} from '../schema';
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
          seat_quote: { type: 'string', nullable: true },
          car_quote: { type: 'string', nullable: true },
          install_path: { type: 'string', enum: ['lower_anchors', 'seat_belt'], nullable: true },
        },
        required: ['id', 'title', 'photo_must_show', 'seat_page', 'car_page', 'safety_tag', 'seat_quote', 'car_quote', 'install_path'],
      },
    },
    reminders: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          text: { type: 'string' },
          seat_page: { type: 'integer', nullable: true },
          car_page: { type: 'integer', nullable: true },
        },
        required: ['id', 'text', 'seat_page', 'car_page'],
      },
    },
  },
  required: ['checks', 'reminders'],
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
    'The photo is of the EMPTY installed car seat, with no child in it. Only write checks such a photo can prove.',
    'Anything that needs the child in the seat (harness straps at the shoulders, chest clip at armpit level) or that a',
    'photo cannot prove (for example "less than one inch of movement" at the belt path) goes into "reminders", never into checks.',
    'Do not write checks or reminders about the child\'s weight or age: the app compares those numbers with the manual limits itself.',
    'If both manuals allow two installation methods for this child (the lower anchors, and the vehicle seat belt), write',
    'one check for each method and set install_path to "lower_anchors" or "seat_belt"; the parent picks one method and',
    'the other check is skipped. Checks that apply to both methods get install_path null. Read the limits exactly.',
    'A check about the vehicle seat belt must ask the photo to show the belt through the belt path AND the belt\'s latch',
    'plate inserted into the buckle.',
    'If the vehicle manual says how the top tether strap must pass the head restraint, include that as its own check.',
    'For every check give:',
    '- id: short lowercase slug;',
    '- title: one short line;',
    '- photo_must_show: the exact parts a photo must show for the check to count as visible;',
    '- seat_page / car_page: the PDF page number where the manual says it, using the PDF page numbers stated',
    '  for each section below (not the printed page labels); null if that manual does not cover the check;',
    '- safety_tag: true if a mistake in this check can stop the seat from holding the child in a crash;',
    '- seat_quote / car_quote: ONE short sentence (at most 25 words) copied word for word from that page of that manual',
    '  which states the instruction; null if that manual is not cited or the page has no such sentence;',
    '- install_path: "lower_anchors", "seat_belt" or null (see above).',
    `Reminders (at most ${REMINDERS_MAX}): id, text (one short line), seat_page / car_page as above.`,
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

/** Things a photo of the empty seat cannot prove; such "checks" are turned into reminders. */
const NOT_PHOTO_PROVABLE = /\b(chest clip|armpit|harness strap|harness straps|at or (below|above) the (child'?s )?shoulders?|shoulder level|inch of movement|less than (one|1|an) inch|moves? (no )?more than)\b/i;
/** A check about routing or buckling the vehicle seat belt. */
const BELT_CHECK = /\b(vehicle|car|lap[- ]shoulder|lap) (seat )?belt\b|\bseat belt\b/i;
const BUCKLE_CLAUSE = "and the belt's latch plate inserted into the buckle";

function normText(t: string): string {
  return t
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d"'`]/g, '')
    .replace(/-\s*\n\s*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Text of one PDF page in the given text sections, or null (PDF sections cannot be checked here). */
function pageText(req: PackRequest, manual: ManualKind, page: number): string | null {
  for (const s of req.sections) {
    if (s.manual !== manual || s.content.kind !== 'text') continue;
    const p = s.content.pages.find((x) => x.page === page);
    if (p) return p.text;
  }
  return null;
}

/**
 * A quote is kept only if it is word for word on the cited page (ignoring case, punctuation and
 * line breaks). Quotes against PDF attachments cannot be checked in code and are dropped.
 */
export function verifiedQuote(req: PackRequest, manual: ManualKind, page: number | null, raw: unknown): string | null {
  if (page === null || typeof raw !== 'string') return null;
  const q = raw.trim().replace(/\s+/g, ' ');
  if (!q || q.length > QUOTE_MAX || q.split(' ').length > 30) return null;
  const text = pageText(req, manual, page);
  if (text === null) return null;
  const nq = normText(q);
  return nq.length >= 8 && normText(text).includes(nq) ? q : null;
}

function installPath(raw: unknown): InstallPath | undefined {
  return raw === 'lower_anchors' || raw === 'seat_belt' ? raw : undefined;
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
  const moved: Reminder[] = [];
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
    if (NOT_PHOTO_PROVABLE.test(`${title} ${photo_must_show}`)) {
      dropped.push({ id, why: 'needs the child in the seat or is not provable by a photo: kept as a reminder' });
      moved.push({ id, text: title.slice(0, 160), seat_page: seat_page as number | null, car_page: car_page as number | null });
      return;
    }
    let mustShow = photo_must_show;
    if (BELT_CHECK.test(`${title} ${photo_must_show}`) && /belt path/i.test(`${title} ${photo_must_show}`) && !/buckle/i.test(mustShow)) {
      mustShow = `${mustShow.replace(/[.\s]+$/, '')}, ${BUCKLE_CLAUSE}.`.slice(0, MUST_SHOW_MAX);
      dropped.push({ id, why: 'photo_must_show had no buckle; added the latch plate in the buckle' });
    }
    seen.add(id);
    const sp = seat_page as number | null;
    const cp = car_page as number | null;
    const seat_quote = verifiedQuote(req, 'seat', sp, rc.seat_quote);
    const car_quote = verifiedQuote(req, 'car', cp, rc.car_quote);
    if (rc.seat_quote && !seat_quote) dropped.push({ id, why: 'seat_quote is not word for word on the cited page' });
    if (rc.car_quote && !car_quote) dropped.push({ id, why: 'car_quote is not word for word on the cited page' });
    const path = installPath(rc.install_path);
    checks.push({
      id,
      title,
      photo_must_show: mustShow,
      seat_page: sp,
      car_page: cp,
      safety_tag: rc.safety_tag === true,
      ...(seat_quote ? { seat_quote } : {}),
      ...(car_quote ? { car_quote } : {}),
      ...(path ? { install_path: path } : {}),
    });
  });

  const reminders: Reminder[] = [];
  const rawReminders = (raw as { reminders?: unknown })?.reminders;
  for (const [i, item] of [...(Array.isArray(rawReminders) ? rawReminders : []), ...moved].entries()) {
    if (!item || typeof item !== 'object') continue;
    const rr = item as Record<string, unknown>;
    const text = String(rr.text ?? '').trim().slice(0, 160);
    let sp = rr.seat_page ?? null;
    let cp = rr.car_page ?? null;
    if (sp !== null && !inRanges(sp, seatRanges)) sp = null;
    if (cp !== null && !inRanges(cp, carRanges)) cp = null;
    if (!text || (sp === null && cp === null)) continue;
    let rid = slug(rr.id, `reminder-${i + 1}`);
    while (reminders.some((r) => r.id === rid)) rid = `${rid}-${i + 1}`;
    reminders.push({ id: rid, text, seat_page: sp as number | null, car_page: cp as number | null });
  }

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
      ...(reminders.length ? { reminders: reminders.slice(0, REMINDERS_MAX) } : {}),
    });
  } catch (e) {
    throw new PackError('bad_output', e instanceof Error ? e.message : String(e));
  }
  return { pack, model: reply.model, dropped };
}
