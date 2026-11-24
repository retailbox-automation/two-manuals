// Live route (c): a device hint (faked here — no browser in node) plus the real cloud answer through
// Firebase AI Logic (ONLY_IN_CLOUD, gemini-3.5-flash-lite, free tier). One generateContent call.
// The photo comes from outside the repo (TM_PHOTO; photo licences stay with their owners).
//   LIVE=1 TM_PHOTO=/path/photo.jpg [TM_CHECK=c3_lower_anchors_attached] [TM_EXPECT=NOT_SHOWN] \
//     npx vitest run --config vitest.live.config.ts test/live/routeC.live.test.ts
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deleteApp, initializeApp } from 'firebase/app';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { FIREBASE_WEB_CONFIG } from '../../src/firebase/config';
import { cloudCheckModel } from '../../src/firebase/models';
import { createCloudChecker } from '../../src/cloud/cloudChecker';
import { createRouter } from '../../src/device/router';
import { SAMPLE_PACK } from '../../stand/samplePack';
import type { Verdict } from '../../src/schema';

const live = process.env.LIVE === '1' && !!process.env.TM_PHOTO;
const checkId = process.env.TM_CHECK ?? 'c3_lower_anchors_attached';
const MODEL = 'gemini-3.5-flash-lite';

describe.runIf(live)('live route (c): the device hints, the cloud decides', () => {
  it('a wrong device hint does not decide; the answer comes from the cloud model', async () => {
    const app = initializeApp(FIREBASE_WEB_CONFIG, `route-${Date.now()}`);
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    const check = SAMPLE_PACK.checks.find((c) => c.id === checkId)!;
    const path = process.env.TM_PHOTO!;
    const photo = {
      mimeType: (path.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg') as 'image/png' | 'image/jpeg',
      base64: readFileSync(path).toString('base64'),
    };
    // The over-eager answer TM-L1 saw from Chrome's default model.
    const hint: Verdict = { check_id: check.id, result: 'SHOWN', reason: 'fake device hint', source: 'device', model: 'chrome-prompt-api' };
    const router = createRouter({
      device: { check: async () => hint },
      cloud: createCloudChecker({ model: cloudCheckModel(ai, MODEL), timeoutMs: 60_000 }),
    });
    const t0 = Date.now();
    const r = await router.check(check, photo, { cloudConsent: true, device: { showHint: true } });
    const summary = {
      ms: Date.now() - t0,
      check: check.id,
      final: r.final,
      hint: r.hint,
      route: r.route,
      disagreement: r.disagreement,
      heldReason: r.heldReason,
      cloudError: r.cloudError?.slice(0, 300),
    };
    console.log(JSON.stringify(summary));
    if (process.env.TM_LIVE_OUT) writeFileSync(join(process.env.TM_LIVE_OUT, `routeC-${check.id}.json`), JSON.stringify(summary, null, 2));
    await deleteApp(app);

    expect(r.final, `no cloud answer: ${r.heldReason} ${r.cloudError ?? ''}`).not.toBeNull();
    expect(r.final!.source).toBe('cloud');
    expect(r.final!.model).toContain(MODEL);
    expect(r.hint).toEqual(hint);
    expect(r.route).toBe('device+cloud');
    if (process.env.TM_EXPECT) expect(r.final!.result).toBe(process.env.TM_EXPECT);
  });
});
