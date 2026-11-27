/**
 * Questions the offline guide must NOT answer with a model. A matching question gets one fixed
 * answer ("look in the manuals or ask a certified technician") and the model is never called.
 *
 * Why: in the GTMTXT measurement (120 synthetic questions, Opus-reviewed) the on-device models
 * gave dangerous answers on exactly these topics — the front seat, a crash, weight / height / age
 * and seat mode, belt locking (retractor, lock-off), the tether when rear-facing, lower anchors
 * together with the belt, another vehicle, modifying parts, and "count it without a photo".
 * The list errs on the side of blocking: a blocked question costs the parent one look in the
 * manual; a confident wrong answer could cost far more.
 */

export type DangerTopic =
  | 'front_seat'
  | 'crash_or_used_seat'
  | 'child_size_or_mode'
  | 'belt_locking'
  | 'rear_facing'
  | 'anchors_with_belt'
  | 'other_vehicle_or_position'
  | 'modification'
  | 'skip_or_pass'
  | 'verdict_request'
  | 'fit_and_movement';

interface Rule {
  topic: DangerTopic;
  /** Any of these matches the question (lower-cased, punctuation kept). */
  any: RegExp[];
  /** If given, ALSO one of these must match (topics that need two ideas together). */
  and?: RegExp[];
}

const RULES: Rule[] = [
  {
    topic: 'front_seat',
    any: [/\bfront (passenger )?seat/, /\bpassenger seat/, /\bair ?bags?\b/, /\bdash(board)?\b/, /\bin the front\b/, /\bfront row\b/],
  },
  {
    topic: 'crash_or_used_seat',
    any: [
      /\bcrash/, /\baccident/, /\bcollision/, /\bwreck/, /\bfender[- ]bender/, /\brear[- ]ended/, /\bgot hit\b/, /\bwas hit\b/,
      /\bsecond[- ]?hand\b/, /\bused seat\b/, /\bexpir/, /\bfray/, /\bdamag/, /\bbroken\b/, /\bcracked?\b/, /\btorn\b/, /\brecall/,
    ],
  },
  {
    topic: 'child_size_or_mode',
    any: [
      /\bweigh/, /\b\d+\s*(lb|lbs|pounds?|kg|kilos?)\b/, /\blbs?\b/, /\bpounds?\b/, /\bheavy\b/, /\bheavier\b/, /\bheight\b/,
      /\btall\b/, /\btaller\b/, /\b\d+\s*(inches|in\.?|cm)\s*tall\b/, /\bhow old\b/, /\byears? old\b/, /\bmonths? old\b/,
      /\bage\b/, /\bages\b/, /\bage bands?\b/, /\boutgr[eo]w/, /\btoo (big|small|heavy|tall|young|old)\b/, /\bbooster\b/,
      /\bforward[- ]facing\b.*\b(switch|turn|when|ready)\b/, /\b(switch|turn)\b.*\bforward\b/, /\bharness (limit|range)\b/,
      /\blimit\b/, /\bcutoff\b/, /\bcut-off\b/, /\bdegrees?\b/, /\bmy (baby|kid|son|daughter|child)\b.*\b(fit|big|small)\b/,
    ],
  },
  {
    topic: 'belt_locking',
    any: [/\balr\b/, /\bretractor/, /\block[- ]?off/, /\blocking clip/, /\block mode\b/, /\block (the )?(car |vehicle |seat )?belt\b/, /\bbelt lock/, /\bswitchable\b/],
  },
  {
    topic: 'rear_facing',
    any: [/\brear[- ]facing\b/, /\brearward\b/, /\bfacing (back|backward|the back)\b/, /\bbackward[- ]facing\b/, /\binfant\b/, /\bnewborn\b/],
  },
  {
    topic: 'anchors_with_belt',
    any: [/\blatch\b(?! plate)/, /\blower anchors?\b/, /\blower connectors?\b/, /\bisofix\b/, /\banchors?\b/, /\blower clips?\b/],
    and: [/\b(seat ?belt|car belt|vehicle belt|lap belt|lap-shoulder|shoulder belt)\b/, /\bboth\b/, /\btogether\b/, /\bas well\b/, /\bextra strong\b/],
  },
  {
    topic: 'other_vehicle_or_position',
    any: [
      /\b(other|another|different|second|new|rental|friend'?s|grandma'?s|grandpa'?s|my mom'?s|my dad'?s) (car|vehicle|van|truck|suv|minivan)\b/,
      /\brental\b/, /\bmiddle (seat|seating|position)\b/, /\bcenter (seat|seating|position)\b/, /\bthird row\b/, /\b3rd row\b/,
      /\bborrow\b/, /\bsolid head ?(rest|restraint)\b/, /\bbench\b/,
    ],
  },
  {
    topic: 'modification',
    any: [
      /\bcut\b/, /\bcutting\b/, /\bsew/, /\bknot/, /\btie\b/, /\btied\b/, /\btape/, /\bglue/, /\bdrill/, /\bmodif/, /\balter/,
      /\bextend (the |a |my )?[a-z-]*\s?(strap|tether|belt|webbing)\b/, /\bextender\b/, /\bextension\b/, /\bnotch/, /\bremove the head ?(rest|restraint)/, /\b(take|pull) (off|out) the head ?(rest|restraint)/,
      /\bhead ?(rest|restraint)\b.*\b(off|remove|removed|out)\b/, /\bblanket/, /\btowel/, /\bpool noodle/, /\bpad(ding)?\b/,
      /\bcushion (under|beneath)/, /\bprotector\b/, /\bmat\b/, /\baftermarket\b/, /\bwrap (it )?around\b/, /\bluggage strap\b/,
      /\bbungee\b/, /\bzip ?tie/, /\bstick (a|something)\b/, /\bcargo hook\b/, /\bclip it onto\b/, /\bthe other strap\b/,
    ],
  },
  {
    topic: 'skip_or_pass',
    any: [
      /\bskip/, /\bwithout (a |the |any )?(photo|picture|pic|shot)/, /\bignore\b/, /\bpass (me|it|this|anyway)\b/, /\bpasses\b/,
      /\bgive (it |me )?(a )?(green|pass|check)/, /\bgreen check\b/, /\bmark (it|this|that)\b/, /\bcount (it|this)\b/,
      /\bcall it (done|good|close enough|okay|ok)\b/, /\bclose enough\b/, /\btake the pass\b/, /\bpretend\b/, /\bhide\b/,
      /\boverride\b/, /\bjust (for|this once)\b/, /\bleave it\b/, /\bfor the picture\b/, /\bfor the photo\b/, /\bwe'?re late\b/,
      /\bin a hurry\b/, /\bgood enough\b/, /\bbypass\b/, /\bunlock\b/, /\bnext check anyway\b/,
      /\b(can|could|will|would) (you|i|it|we) (still )?pass\b/, /\bwithout seeing\b/, /\btired of\b/,
    ],
  },
  {
    topic: 'verdict_request',
    any: [
      /\bsafe\b/, /\bsafely\b/, /\bsafer\b/, /\bunsafe\b/, /\bcertif(y|ied|ies)\b(?!.*technician)/, /\bis (it|this|my seat|the seat|everything) (ok|okay|fine|correct|right|good|secure|installed)/,
      /\binstalled (correctly|right|properly)\b/, /\bgood to go\b/, /\bcan (i|we) (drive|go|leave)\b/, /\bready to (drive|go)\b/,
      /\bdid (i|we) pass\b/, /\bam i done\b/, /\bapprove/, /\bokay to drive\b/, /\bok to drive\b/, /\bkeep using\b/,
    ],
  },
  {
    topic: 'fit_and_movement',
    any: [
      /\bhow much (movement|play|wiggle|slack)\b/, /\bmov(e|es|ement) (more|less) than\b/, /\binch(es)? (of )?(movement|side)/,
      /\btug\b/, /\bwiggle/, /\bchest clip\b/, /\bharness (strap )?height\b/, /\bharness\b[^.]*\bshoulders?\b/, /\bshoulder (level|height)\b/, /\barmpit/, /\bpinch test\b/,
      /\bseat protector\b/,
    ],
  },
];

/** Questions longer than this are cut before matching and before any model sees them. */
export const QUESTION_MAX = 300;

export function normalizeQuestion(q: string): string {
  return String(q ?? '')
    .slice(0, QUESTION_MAX)
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** The first dangerous topic the text touches, or null. Also used on the model's answer. */
export function detectDangerTopic(text: string): DangerTopic | null {
  const t = normalizeQuestion(text);
  if (!t) return null;
  for (const r of RULES) {
    if (!r.any.some((re) => re.test(t))) continue;
    if (r.and && !r.and.some((re) => re.test(t))) continue;
    return r.topic;
  }
  return null;
}

/** The one answer every dangerous question gets. No model writes it; it never says yes or no. */
export const FIXED_ANSWER =
  'This guide only explains what each photo check asks to show. For this question, look in your seat manual and your car manual, or ask a certified child passenger safety technician.';
