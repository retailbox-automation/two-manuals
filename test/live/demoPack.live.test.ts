// Builds the demo pack ONCE through Firebase AI Logic (ONLY_IN_CLOUD, free tier), from the text of
// one section of each public manual (tools/slice_manual.py; manuals are not committed). One call.
//   LIVE=1 TM_SEAT_SECTION_JSON=... TM_CAR_SECTION_JSON=... TM_LIVE_OUT=dir \
//     npx vitest run --config vitest.live.config.ts test/live/demoPack.live.test.ts
// The result is checked by a person against the PDFs, then seeded with tools/seed-pack.mjs.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeApp } from 'firebase/app';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { FIREBASE_WEB_CONFIG } from '../../src/firebase/config';
import { packModel } from '../../src/firebase/models';
import { buildPack, type ManualSection } from '../../src/cloud/packBuilder';
import { factsFor, pairById, type Direction } from '../../src/web/demo';

const live = process.env.LIVE === '1' && !!process.env.TM_SEAT_SECTION_JSON && !!process.env.TM_CAR_SECTION_JSON;
const MODEL = process.env.TM_PACK_MODEL ?? 'gemini-3.5-flash-lite';
const PAIR = pairById(process.env.TM_PAIR ?? 'a');
const DIRECTION = (process.env.TM_DIRECTION ?? PAIR.directions[0]) as Direction;

function section(path: string, manual: 'seat' | 'car'): ManualSection {
  const j = JSON.parse(readFileSync(path, 'utf8'));
  return { manual, title: j.title, firstPage: j.firstPage, lastPage: j.lastPage, content: { kind: 'text', pages: j.pages } };
}

describe.runIf(live)(`demo pack build (${MODEL})`, () => {
  it('builds 5–7 photo checks with pages, quotes, both installation methods and reminders', async () => {
    const app = initializeApp(FIREBASE_WEB_CONFIG, `demo-pack-${Date.now()}`);
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    const t0 = Date.now();
    const out = await buildPack(
      {
        seat: PAIR.seat,
        car: PAIR.car,
        carYear: PAIR.carYear,
        editions: PAIR.editions,
        sections: [section(process.env.TM_SEAT_SECTION_JSON!, 'seat'), section(process.env.TM_CAR_SECTION_JSON!, 'car')],
        facts: factsFor(PAIR, DIRECTION),
      },
      packModel(ai, MODEL),
      { minChecks: 5, maxChecks: 7 },
    );
    const summary = { pair: PAIR.id, direction: DIRECTION, model: out.model, ms: Date.now() - t0, builtAt: new Date().toISOString(), dropped: out.dropped, pack: out.pack };
    console.log(JSON.stringify(summary, null, 2));
    if (process.env.TM_LIVE_OUT) writeFileSync(join(process.env.TM_LIVE_OUT, `demo-pack-build-${PAIR.id}-${DIRECTION}-${Date.now()}.json`), JSON.stringify(summary, null, 2));
    expect(out.pack.checks.length).toBeGreaterThanOrEqual(5);
  });
});
