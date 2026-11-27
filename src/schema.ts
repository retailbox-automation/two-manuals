import { z } from 'zod';

/** Upper bound for a verdict reason shown in the UI. */
export const REASON_MAX = 120;
/** Hard bounds of a pack; the active bounds come from Remote Config. */
export const PACK_MAX_CHECKS = 7;

const Page = z.number().int().positive().nullable();

/** Longest manual quote shown on a check card (one short sentence). */
export const QUOTE_MAX = 200;
/** At most this many text reminders (checks a photo of an empty seat cannot prove). */
export const REMINDERS_MAX = 4;

/** How the child seat is held: by the lower anchors (LATCH) or by the vehicle seat belt. */
export const InstallPathSchema = z.enum(['lower_anchors', 'seat_belt']);
export type InstallPath = z.infer<typeof InstallPathSchema>;

/**
 * Something the manuals ask that a photo of the EMPTY installed seat cannot show (harness at the
 * child's shoulders, chest clip at armpit level, "less than an inch of movement"). Shown as a
 * text reminder with its page; it never gets a verdict and never opens or closes a step.
 */
export const ReminderSchema = z
  .object({
    id: z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/, 'id must be a lowercase slug'),
    text: z.string().min(1).max(160),
    seat_page: Page,
    car_page: Page,
  })
  .refine((r) => r.seat_page !== null || r.car_page !== null, {
    message: 'a reminder must cite at least one manual page',
  });
export type Reminder = z.infer<typeof ReminderSchema>;

/** Model year range accepted for a vehicle (key part and stored field). */
export const CAR_YEAR_MIN = 1990;
export const CAR_YEAR_MAX = 2100;
/**
 * A manual edition as a lowercase slug: the publisher's document number or revision date,
 * e.g. "om08082u" for a Toyota owner's manual or "2024-03" for a seat manual revision.
 */
export const EditionSchema = z.string().regex(/^[a-z0-9-]{1,40}$/, 'edition must be a lowercase slug of 1–40 characters');

export const CheckSchema = z
  .object({
    id: z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/, 'id must be a lowercase slug'),
    title: z.string().min(1).max(120),
    /** What a photo must show for this check to count as visible. Read by the photo model. */
    photo_must_show: z.string().min(1).max(400),
    /** PDF page number in the seat manual, or null if only the car manual covers it. */
    seat_page: Page,
    /** PDF page number in the car manual, or null if only the seat manual covers it. */
    car_page: Page,
    /** Checks with this tag always get a cloud second look before they pass. */
    safety_tag: z.boolean(),
    /** Short verbatim sentence from the seat manual page (shown in "What the manuals ask"). */
    seat_quote: z.string().min(1).max(QUOTE_MAX).optional(),
    /** Short verbatim sentence from the car manual page. */
    car_quote: z.string().min(1).max(QUOTE_MAX).optional(),
    /**
     * Set only on checks that belong to one installation method. The parent picks the method
     * at the start; checks of the other method show as "Not used" and are never "passed".
     */
    install_path: InstallPathSchema.optional(),
  })
  .refine((c) => c.seat_page !== null || c.car_page !== null, {
    message: 'a check must cite at least one manual page',
  });

export const PackSchema = z
  .object({
    seat: z.string().min(1).max(80),
    car: z.string().min(1).max(80),
    /** Model year of the vehicle: the same model name can have another manual in another year. */
    car_year: z.number().int().min(CAR_YEAR_MIN).max(CAR_YEAR_MAX),
    /** Editions of the two manuals the pack was built from; a new edition means a new pack. */
    seat_edition: EditionSchema,
    car_edition: EditionSchema,
    checks: z.array(CheckSchema).min(1).max(PACK_MAX_CHECKS),
    reminders: z.array(ReminderSchema).max(REMINDERS_MAX).optional(),
  })
  .refine((p) => new Set(p.checks.map((c) => c.id)).size === p.checks.length, {
    message: 'check ids must be unique',
  });

export const VerdictResultSchema = z.enum(['SHOWN', 'NOT_SHOWN', 'UNSURE']);
export const VerdictSourceSchema = z.enum(['device', 'cloud']);

export const VerdictSchema = z.object({
  check_id: z.string().min(1),
  result: VerdictResultSchema,
  reason: z.string().max(REASON_MAX),
  source: VerdictSourceSchema,
  /** Model that produced the verdict, e.g. "gemini-3.5-flash-lite" or "chrome-prompt-api". */
  model: z.string().min(1),
});

export type Check = z.infer<typeof CheckSchema>;
export type Pack = z.infer<typeof PackSchema>;
export type VerdictResult = z.infer<typeof VerdictResultSchema>;
export type VerdictSource = z.infer<typeof VerdictSourceSchema>;
export type Verdict = z.infer<typeof VerdictSchema>;

export class SchemaError extends Error {
  override name = 'SchemaError';
}

export function parsePack(input: unknown): Pack {
  const r = PackSchema.safeParse(input);
  if (!r.success) throw new SchemaError(`invalid pack: ${z.prettifyError(r.error)}`);
  return r.data;
}

/** Validates a verdict; a reason longer than the UI limit is cut, not rejected. */
export function parseVerdict(input: unknown): Verdict {
  const obj = (input ?? {}) as Record<string, unknown>;
  const reason = typeof obj.reason === 'string' ? obj.reason.trim().slice(0, REASON_MAX) : obj.reason;
  const r = VerdictSchema.safeParse({ ...obj, reason });
  if (!r.success) throw new SchemaError(`invalid verdict: ${z.prettifyError(r.error)}`);
  return r.data;
}
