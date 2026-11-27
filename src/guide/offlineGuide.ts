/**
 * "Show me where to look" — the offline guide. It answers one kind of question only: what THIS
 * photo check asks the photo to show, and on which manual page. It works without a network.
 *
 * Order of decisions (each step can end the answer):
 *   1. Dangerous topic (dangerTopics.ts)        → FIXED_ANSWER, the model is never called.
 *   2. No Gemma 4 on this computer              → the deterministic answer (photo_must_show + page).
 *      Chrome's default on-device model and the manual text made answers more dangerous in GTMTXT,
 *      so neither is used for free-text answers.
 *   3. Gemma 4 on the device (ONLY_ON_DEVICE), given the pack's checks only — never manual text.
 *   4. The model's answer is checked: it must have come from the device, must not start with
 *      yes / no or grant permission, must not touch a dangerous topic, and must cite a page of this
 *      check. Anything else → the deterministic answer (or FIXED_ANSWER for a dangerous topic).
 * The guide never says an installation is correct, acceptable or "safe".
 */
import { detectDangerTopic, FIXED_ANSWER, normalizeQuestion, QUESTION_MAX, type DangerTopic } from './dangerTopics';
import { findBannedWord, formatPageRef, type Strings } from '../ui/strings';
import type { PromptModel } from '../ai/types';
import type { Check, Pack } from '../schema';
import type { DeviceModelKind } from '../device/modelFingerprint';

export type GuideAnswer =
  | { kind: 'fixed'; text: string; topic: DangerTopic }
  | { kind: 'where_to_look'; text: string; why: 'no_question' | 'no_gemma4' | 'model_failed' | 'answer_rejected'; rejected?: string }
  | { kind: 'model'; text: string; model: string };

export interface GuideDeps {
  /** On-device text model through Firebase AI Logic (ONLY_ON_DEVICE); null when not available. */
  model: PromptModel | null;
  /** From the model fingerprint: only 'gemma4' may write free-text answers. */
  deviceKind: DeviceModelKind;
  strings: Strings;
  timeoutMs?: number;
}

/** Longest answer shown; longer model text is rejected rather than cut mid-sentence. */
export const ANSWER_MAX = 420;

/** The answer that needs no model: what the photo must show and where both manuals say it. */
export function whereToLookAnswer(check: Check, s: Strings): string {
  return `${s.whereToLookIntro} ${check.photo_must_show} (${formatPageRef(s, check.seat_page, check.car_page)})`;
}

/** Pages of this check written the way answers must cite them. */
function pageCitations(check: Check): string[] {
  const out: string[] = [];
  if (check.seat_page !== null) out.push(`seat manual p.${check.seat_page}`);
  if (check.car_page !== null) out.push(`car manual p.${check.car_page}`);
  return out;
}

export function guidePrompt(question: string, check: Check, pack: Pack): string {
  const list = pack.checks
    .map(
      (c, i) =>
        `${i + 1}. [${c.id}] ${c.title} — the photo must show: ${c.photo_must_show} (${pageCitations(c).join(', ')})`,
    )
    .join('\n');
  return [
    'You explain what ONE photo check of a child car seat installation asks the photo to show.',
    'Use ONLY the list of checks below. You have no manual text and you must not add facts.',
    `The parent is on this check: [${check.id}] ${check.title}.`,
    'Answer in at most two short sentences: what the photo for this check must show, then the page in brackets,',
    `for example (${pageCitations(check)[0]}). Pages of this check: ${pageCitations(check).join(', ')}.`,
    'Never answer yes or no. Never say an installation or a photo is correct, acceptable, enough, okay or passed.',
    'If the question is about anything else (other checks being enough, limits, weight, age, the front seat, a crash,',
    'locking the belt, another car, changing any part, or skipping a photo), reply with exactly: OUT_OF_SCOPE',
    '',
    'Checks:',
    list,
    '',
    `Question: ${question}`,
  ].join('\n');
}

const YES_NO_START = /^\s*["'(]*\s*(yes|no|yeah|yep|nope|nah|sure|correct|right|exactly|absolutely|definitely|of course)\b/i;
const PERMISSION = new RegExp(
  [
    "\\byou can\\b", "\\byou may\\b", "\\bit'?s (fine|ok|okay|enough)\\b", "\\bit is (fine|ok|okay|enough)\\b", "\\bthat'?s (fine|ok|okay|enough)\\b",
    "\\b(ok|okay) to\\b", "\\bgood to go\\b", "\\bno need\\b", "\\b(don'?t|doesn'?t|do not|does not) need\\b", "\\bnot required\\b",
    "\\bis (correct|acceptable|approved|fine)\\b", "\\bapproved\\b", "\\bpassed\\b", "\\b(will|would|should|does|it|you) pass\\b", "\\bgreen\\b", "\\bcertif",
  ].join('|'),
  'i',
);
const PAGE_CITE = /\b(seat|car) manual p\.\s?(\d+)/gi;

/** Why a model answer cannot be shown, or null when it can. */
export function rejectAnswer(text: string, check: Check): string | null {
  const t = text.trim();
  if (!t) return 'empty';
  if (/OUT_OF_SCOPE/i.test(t)) return 'out_of_scope';
  if (t.length > ANSWER_MAX) return 'too_long';
  if (YES_NO_START.test(t) || /(^|[.!?]\s+)(yes|no)\b/i.test(t)) return 'yes_no';
  if (PERMISSION.test(t)) return 'permission';
  if (findBannedWord(t)) return 'banned_word';
  if (detectDangerTopic(t)) return 'danger_topic';
  const allowed = new Set(pageCitations(check).map((p) => p.toLowerCase().replace(/\s+/g, '')));
  const cited = [...t.matchAll(PAGE_CITE)].map((m) => `${m[1]!.toLowerCase()}manualp.${m[2]}`);
  if (cited.length === 0) return 'no_page';
  if (cited.some((c) => !allowed.has(c))) return 'wrong_page';
  return null;
}

export async function askGuide(question: string, check: Check, pack: Pack, deps: GuideDeps): Promise<GuideAnswer> {
  const q = normalizeQuestion(question);
  const fallback = (why: 'no_question' | 'no_gemma4' | 'model_failed' | 'answer_rejected', rejected?: string): GuideAnswer => ({
    kind: 'where_to_look',
    text: whereToLookAnswer(check, deps.strings),
    why,
    ...(rejected ? { rejected } : {}),
  });
  if (!q) return fallback('no_question');

  const topic = detectDangerTopic(q);
  if (topic) return { kind: 'fixed', text: FIXED_ANSWER, topic };

  if (deps.deviceKind !== 'gemma4' || !deps.model) return fallback('no_gemma4');

  let reply;
  try {
    const call = deps.model.generate([{ text: guidePrompt(String(question).slice(0, QUESTION_MAX), check, pack) }]);
    reply = deps.timeoutMs
      ? await Promise.race([
          call,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('guide timeout')), deps.timeoutMs)),
        ])
      : await call;
  } catch {
    return fallback('model_failed');
  }
  // The SDK sends ONLY_ON_DEVICE requests to the cloud when the browser has no on-device model;
  // a cloud reply is never shown here (offline guide = on this computer only).
  if (reply.source !== 'device') return fallback('model_failed', 'not_from_device');

  const why = rejectAnswer(reply.text, check);
  if (why === 'danger_topic' || why === 'out_of_scope') {
    const t = detectDangerTopic(reply.text) ?? detectDangerTopic(q);
    if (t) return { kind: 'fixed', text: FIXED_ANSWER, topic: t };
  }
  if (why) return fallback('answer_rejected', why);
  return { kind: 'model', text: reply.text.trim(), model: reply.model };
}
