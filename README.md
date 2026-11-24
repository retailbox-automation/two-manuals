# Two Manuals

Two Manuals checks a car seat installation against the seat manual and the car manual, one step at a time.

The cloud reads the child-seat sections of two long manuals once and turns them into 5–7 photo
checks, each with the page it comes from. For every check the parent takes one photo. The
computer's own model gives an instant hint while the cloud looks at the same photo and gives the
answer: **shown**, **not shown** or **unsure**. The next check opens only after the cloud says the
photo shows the current one. The app never calls an installation "approved"; anything unclear goes
to a certified technician.

> Status: core modules without product screens (screens are being designed as images first).
> A plain test stand lives in `stand/`.

## Hybrid inference with Firebase AI Logic

| Step | Where | Firebase AI Logic |
|---|---|---|
| Read two manual sections → pack of checks with pages | cloud | `getGenerativeModel(ai, { mode: ONLY_IN_CLOUD })`, JSON `responseSchema` (`src/cloud/packBuilder.ts`) |
| Cache the pack per seat × car × model year × manual editions × child details | Firestore `packs/{key}` (shared, read-only for clients) and `users/{uid}/packs/{key}` (own) | security rules: shared packs are written only by an admin tool, own packs are created once with a validated shape, and the model year and editions in the key must match the document; cached packs are re-checked against the request (`firestore.rules`, `src/cloud/packCache.ts`) |
| Photo → instant hint | on device (Chrome built-in model), only when the model is Gemma 4 | `mode: ONLY_ON_DEVICE`, `initializeDeviceModel()` after a click, `responseConstraint` (`src/device/photoCheck.ts`) |
| Photo → the answer: SHOWN / NOT_SHOWN / UNSURE, on every check | cloud, only with consent | `mode: ONLY_IN_CLOUD` (`src/cloud/cloudChecker.ts`, `src/device/router.ts`) |
| Which on-device model this Chrome has | on device | Prompt API `measureContextUsage` of a fixed reference image (`src/device/modelFingerprint.ts`) |
| Step lock | code | pure reducer; only a cloud SHOWN opens the next check (`src/flow/stepMachine.ts`) |
| Model names, thresholds, texts | Remote Config | defaults in code (`src/config/rc.ts`), server template `config/remote-config.template.json` |
| Abuse protection | App Check | reCAPTCHA Enterprise; debug provider in development |
| Identity for the cache | Firebase Auth | anonymous sign-in |

Why both halves: the on-device model cannot read two PDFs of hundreds of pages, and the pack needs
both manuals at once; the on-device model answers in under a second and without a connection, so
the parent sees a hint at once while the cloud answer is on its way.

### Route: the device hints, the cloud decides

We measured the photo check on Chrome's built-in models and on the cloud model before writing this
code. Neither on-device model was good enough to decide a child-seat check: Chrome's default model
(Nano v3) often answered "shown" for photos that did not show the part, and Gemma 4 missed most
photos that did. So the app never lets the device decide:

- every check gets its answer from the cloud (`gemini-3.5-flash-lite` by default, set in Remote Config);
- the device hint runs at the same time and is shown only as a hint, only when the model is Gemma 4;
- without consent, without a connection, or when the cloud call fails, the check waits — the next
  check stays locked until the cloud has answered;
- a test runs every combination of device answer, device error, safety tag, consent, connection and
  cloud answer and checks that the answer always comes from the cloud (`test/unit/router.test.ts`).

### On-device model in Chrome

Photo hints on the computer need **Chrome 159 or later with `chrome://flags/#gemma4-for-built-in-ai`
enabled and On-device AI turned on in `chrome://settings/ai`**. Without the flag Chrome serves Nano v3;
the app recognises it and shows no device hint — every check still gets its answer from the cloud.

The Prompt API does not name its model, so the app measures how many tokens a fixed 960×540
reference image costs (`session.measureContextUsage`): Gemma 4 and Nano v3 give different counts.
The counts live in Remote Config (`device_fp_gemma4`, `device_fp_v3nano`); an unknown count is
treated as "not Gemma 4".

Known limit: stable Chrome before 159 (stable from 8 December 2026 on the Chrome release schedule)
serves Nano v3, so a reviewer on stable Chrome sees no device hint until they enable the flag;
the cloud answer works either way.

## Privacy guards in code

- `firebase/ai` (3.1.0 in Firebase JS SDK 13.4.0) silently sends an `ONLY_ON_DEVICE` request to
  the cloud when the browser has no `LanguageModel` global: no on-device adapter is created and the
  reply reports `inferenceSource: in_cloud`. The device checker therefore checks availability first
  and rejects any reply whose `inferenceSource` is not `on_device`, and the router drops a "device"
  answer that did not come from the device.
- A photo goes to the cloud only when `cloudConsent` is true for that check; without it there is no
  answer and the check stays locked.
- Unreadable or out-of-enum model output becomes UNSURE, never SHOWN.
- The technician pack carries checks, pages and model answers — never photos.
- A retried cloud call runs only with consent and only for the same check and the same photo; step
  results carry the attempt number, so a late answer about an earlier photo cannot open the next step.

## Modules

| Path | What |
|---|---|
| `src/schema.ts` | zod schemas: `Pack`, `Check`, `Verdict` |
| `src/config/rc.ts` | Remote Config keys and in-code defaults |
| `src/ui/strings.ts` | every user-facing text; banned-word guard |
| `src/cloud/packBuilder.ts` | sections of both manuals → validated pack; pages outside the given sections are dropped |
| `src/cloud/packCache.ts` | two-level Firestore cache (shared read-only + own), `packKey` with child details, `getOrBuildPack` |
| `src/cloud/manualSource.ts` | load a sliced manual section from Hosting |
| `src/device/photoCheck.ts` | on-device hint, approaches A (direct) and B (describe → decide), typed errors |
| `src/device/modelFingerprint.ts` | which on-device model Chrome has (Gemma 4 / Nano v3 / none) |
| `src/device/router.ts` | cloud answer on every check, device hint in parallel, waiting state and retry |
| `src/flow/stepMachine.ts` | step lock and technician pack |
| `src/firebase/*` | web config, start-up (App Check, Auth, Remote Config, AI Logic), model adapters |
| `tools/slice_manual.py` | cut a manual section by bookmark (PDF + per-page text with printed labels) |
| `tools/rules-test.mjs`, `tools/deploy-rules.mjs` | test and deploy Firestore rules through the Rules REST API |
| `firebase/rules-test/` | Firestore rules tests on the local emulator |
| `tools/publish-rc.mjs` | publish the Remote Config template (dry run by default) |

## Develop and test

```bash
npm install
npx tsc --noEmit
npx vitest run                                   # unit tests with fake models
GCP_TOKEN="$(gcloud auth print-access-token)" node tools/rules-test.mjs   # Firestore rules (Rules API, nothing deployed)
(cd firebase/rules-test && npm install && npx firebase emulators:exec --only firestore \
  --project demo-two-manuals --config ../../firebase.json 'npx vitest run')  # Firestore rules on the emulator (needs Java)
npm run dev                                      # test stand: http://localhost:5173/stand/
```

Live tests call Firebase AI Logic on the free `gemini-3.5-flash-lite` model; inputs that are not
ours (manual sections, photos) are passed by path and are not in the repo:

```bash
LIVE=1 npx vitest run --config vitest.live.config.ts test/live/firestoreRules.live.test.ts
LIVE=1 TM_LIVE_INPUT=text TM_CAR_SECTION_JSON=/path/section.json npx vitest run --config vitest.live.config.ts test/live/packBuilder.live.test.ts
LIVE=1 TM_PHOTO=/path/photo.jpg npx vitest run --config vitest.live.config.ts test/live/cloudCheck.live.test.ts
```

App Check in development: register a debug token and put it into `.env.local` as
`VITE_APPCHECK_DEBUG_TOKEN` (git-ignored). On-device hints need desktop Chrome 159+ with the flag
and setting above.

## Data

- Vehicle manual sections are cut from the publisher's public PDF at build time and are not
  committed (`public/manuals/` is git-ignored).
- `test/fixtures/synthetic-seat-manual.json` is a synthetic seat manual written for tests; it
  describes no real product.
- No photos are stored in this repository.

## Audience

For parents and caregivers (adults). Two Manuals does not replace a certified child passenger
safety technician; it shows what the manuals ask and what a photo shows.

## Pre-existing work

- **Idea of the step loop** — "one step → one photo → the next step opens only after the photo" —
  comes from our earlier project StepSpotter (RetailBox Automation, submitted to other hackathons in
  September 2026). No StepSpotter code is used here; this repository was written from scratch
  during the #BuildHybridAI submission period.
- **Prompt wording and the A/B/C approaches** come from the accuracy measurement we ran for this
  project during the submission period (not pre-existing).
- Third-party open-source packages: Firebase JS SDK, zod, Vite, Vitest, TypeScript, pypdf
  (used by the slicing tool) — under their own licences.

## License

Apache-2.0 — see `LICENSE`.
