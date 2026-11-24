// Live pack build through Firebase AI Logic (ONLY_IN_CLOUD, gemini-3.5-flash-lite — free tier).
// One generateContent call per test. Inputs come from outside the repo (publisher PDFs are not
// committed): TM_CAR_SECTION_JSON (+ TM_CAR_SECTION_PDF for the pdf variant) from
// tools/slice_manual.py. Set TM_LIVE_OUT to a directory to keep the packs for inspection.
//   LIVE=1 TM_LIVE_INPUT=text TM_CAR_SECTION_JSON=... npx vitest run --config vitest.live.config.ts test/live/packBuilder.live.test.ts
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeApp } from 'firebase/app';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { FIREBASE_WEB_CONFIG } from '../../src/firebase/config';
import { packModel } from '../../src/firebase/models';
import { buildPack, type ManualSection } from '../../src/cloud/packBuilder';
import seatJson from '../fixtures/synthetic-seat-manual.json';

const live = process.env.LIVE === '1' && !!process.env.TM_CAR_SECTION_JSON;
const input = (process.env.TM_LIVE_INPUT ?? 'text') as 'text' | 'pdf';
const MODEL = process.env.TM_PACK_MODEL ?? 'gemini-3.5-flash-lite';

function carSection(): ManualSection {
  const j = JSON.parse(readFileSync(process.env.TM_CAR_SECTION_JSON!, 'utf8'));
  const base = { manual: 'car' as const, title: j.title, firstPage: j.firstPage, lastPage: j.lastPage };
  if (input === 'pdf') {
    return { ...base, content: { kind: 'pdf', base64: readFileSync(process.env.TM_CAR_SECTION_PDF!).toString('base64') } };
  }
  return { ...base, content: { kind: 'text', pages: j.pages } };
}

const seatSection: ManualSection = {
  manual: 'seat',
  title: seatJson.title,
  firstPage: seatJson.firstPage,
  lastPage: seatJson.lastPage,
  content: { kind: 'text', pages: seatJson.pages },
};

describe.runIf(live)(`live pack build (${input} input, ${MODEL})`, () => {
  it('returns 5–7 checks citing pages inside the given sections of both manuals', async () => {
    const app = initializeApp(FIREBASE_WEB_CONFIG, `pack-${Date.now()}`);
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    const t0 = Date.now();
    const out = await buildPack(
      {
        seat: 'demo-convertible-seat',
        car: 'toyota-sienna',
        carYear: 2026,
        editions: { seat: 'synthetic-1', car: process.env.TM_CAR_EDITION ?? 'OM08082U' },
        sections: [carSection(), seatSection],
        facts: { childWeightLb: 31, direction: 'forward', seatPosition: 'second row, right' },
      },
      packModel(ai, MODEL),
      { minChecks: 5, maxChecks: 7 },
    );
    const ms = Date.now() - t0;
    const summary = { input, model: out.model, ms, dropped: out.dropped, pack: out.pack };
    console.log(JSON.stringify(summary, null, 2));
    if (process.env.TM_LIVE_OUT) writeFileSync(join(process.env.TM_LIVE_OUT, `pack-${input}.json`), JSON.stringify(summary, null, 2));

    expect(out.pack.checks.length).toBeGreaterThanOrEqual(5);
    expect(out.pack.checks.some((c) => c.car_page !== null)).toBe(true);
    expect(out.pack.checks.some((c) => c.seat_page !== null)).toBe(true);
    expect(out.model).toContain('gemini-3.5-flash-lite');
  });
});
