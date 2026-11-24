// Live cloud second look on one photo (ONLY_IN_CLOUD, gemini-3.5-flash-lite — free tier).
// The photo comes from outside the repo (TM_PHOTO; photo licences stay with their owners).
//   LIVE=1 TM_PHOTO=/path/Isofix_anchorpoints.jpg TM_EXPECT=NOT_SHOWN npx vitest run --config vitest.live.config.ts test/live/cloudCheck.live.test.ts
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeApp } from 'firebase/app';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { FIREBASE_WEB_CONFIG } from '../../src/firebase/config';
import { cloudCheckModel } from '../../src/firebase/models';
import { createCloudChecker } from '../../src/cloud/cloudChecker';
import { SAMPLE_PACK } from '../../stand/samplePack';

const live = process.env.LIVE === '1' && !!process.env.TM_PHOTO;
const checkId = process.env.TM_CHECK ?? 'c3_lower_anchors_attached';

describe.runIf(live)('live cloud photo check', () => {
  it('returns a schema-valid cloud verdict for the photo', async () => {
    const app = initializeApp(FIREBASE_WEB_CONFIG, `cloud-${Date.now()}`);
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    const check = SAMPLE_PACK.checks.find((c) => c.id === checkId)!;
    const path = process.env.TM_PHOTO!;
    const photo = {
      mimeType: (path.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg') as 'image/png' | 'image/jpeg',
      base64: readFileSync(path).toString('base64'),
    };
    const t0 = Date.now();
    const v = await createCloudChecker({ model: cloudCheckModel(ai, 'gemini-3.5-flash-lite'), timeoutMs: 60_000 }).check(check, photo);
    const summary = JSON.stringify({ ms: Date.now() - t0, check: check.id, verdict: v });
    console.log(summary);
    if (process.env.TM_LIVE_OUT) writeFileSync(join(process.env.TM_LIVE_OUT, `cloud-${check.id}.json`), summary);
    expect(v.source).toBe('cloud');
    expect(v.check_id).toBe(check.id);
    expect(['SHOWN', 'NOT_SHOWN', 'UNSURE']).toContain(v.result);
    if (process.env.TM_EXPECT) expect(v.result).toBe(process.env.TM_EXPECT);
  });
});
