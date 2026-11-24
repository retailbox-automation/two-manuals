import type { ModelReply, PromptModel, PromptPart } from '../../src/ai/types';

/** A model that returns queued replies and records every prompt it got. */
export class FakeModel implements PromptModel {
  calls: PromptPart[][] = [];
  private queue: Array<ModelReply | Error | (() => Promise<ModelReply>)> = [];

  constructor(
    private source: 'device' | 'cloud' = 'cloud',
    private model = 'fake-model',
  ) {}

  reply(text: string | object): this {
    const t = typeof text === 'string' ? text : JSON.stringify(text);
    this.queue.push({ text: t, source: this.source, model: this.model });
    return this;
  }

  fail(err: Error): this {
    this.queue.push(err);
    return this;
  }

  hang(): this {
    this.queue.push(() => new Promise<ModelReply>(() => {}));
    return this;
  }

  async generate(parts: PromptPart[]): Promise<ModelReply> {
    this.calls.push(parts);
    const next = this.queue.shift();
    if (!next) throw new Error('FakeModel: no reply queued');
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next();
    return next;
  }

  promptText(call = 0): string {
    return (this.calls[call] ?? [])
      .map((p) => ('text' in p ? p.text : `[${p.inlineData.mimeType}]`))
      .join('\n');
  }
}
