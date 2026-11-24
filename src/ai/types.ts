import type { VerdictSource } from '../schema';

/** Same shape as a Firebase AI Logic `Part` (text or inline data), so it passes through unchanged. */
export type PromptPart = { text: string } | { inlineData: { mimeType: string; data: string } };

export interface ModelReply {
  text: string;
  /** Where inference actually ran, as reported by the SDK (`inferenceSource`). */
  source: VerdictSource;
  /** Model name used, e.g. "gemini-3.5-flash-lite" or "chrome-prompt-api". */
  model: string;
}

/** The only thing the app needs from a model. Real ones wrap Firebase AI Logic; tests use fakes. */
export interface PromptModel {
  generate(parts: PromptPart[]): Promise<ModelReply>;
}

export class TimeoutError extends Error {
  override name = 'TimeoutError';
}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`${what} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}
