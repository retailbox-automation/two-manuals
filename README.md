# Two Manuals

Two Manuals checks a car seat installation against the seat manual and the car manual, one step at a time.

The cloud reads the child-seat sections of two long manuals once and turns them into 5–7 photo
checks, each with the page it comes from. In the car, the computer's own model looks at one photo
per check and says only what the photo shows: **shown**, **not shown** or **unsure**. The next
check opens only after a photo that shows the current one. The app never calls an installation
"approved"; anything unclear goes to a cloud second look (with consent) or to a certified technician.

> Status: core modules without product screens (screens are being designed as images first).
> A plain test stand lives in `stand/`.

## Hybrid inference with Firebase AI Logic

| Step | Where | Firebase AI Logic |
|---|---|---|
| Read two manual sections → pack of checks with pages | cloud | `getGenerativeModel(ai, { mode: ONLY_IN_CLOUD })`, JSON `responseSchema` (`src/cloud/packBuilder.ts`) |
| Cache the pack per seat × car × child details | Firestore `packs/{key}` (shared, read-only for clients) and `users/{uid}/packs/{key}` (own) | security rules: shared packs are written only by an admin tool, own packs are created once with a validated shape; cached packs are re-checked against the request (`firestore.rules`, `src/cloud/packCache.ts`) |
| Photo → SHOWN / NOT_SHOWN / UNSURE | on device (Chrome built-in model) | `mode: ONLY_ON_DEVICE`, `initializeDeviceModel()` after a click, `responseConstraint` (`src/device/photoCheck.ts`) |
| UNSURE, or a safety-tagged check seen as SHOWN → second look | cloud, only with consent | `mode: ONLY_IN_CLOUD` (`src/cloud/cloudChecker.ts`, `src/device/router.ts`) |
| Step lock | code | pure reducer (`src/flow/stepMachine.ts`) |
| Model names, thresholds, texts | Remote Config | defaults in code (`src/config/rc.ts`), server template `config/remote-config.template.json` |
| Abuse protection | App Check | reCAPTCHA Enterprise; debug provider in development |
| Identity for the cache | Firebase Auth | anonymous sign-in |

Why both halves: photos of the car interior stay on the computer; the on-device model cannot read
two PDFs of hundreds of pages, and the answer needs both manuals at once.

## Privacy guards in code

- `firebase/ai` sends an `ONLY_ON_DEVICE` request to the cloud when the browser has no
  `LanguageModel` global (no on-device adapter is created). The device checker therefore checks
  availability first and rejects any reply whose `inferenceSource` is not `on_device`.
- A photo goes to the cloud only when `cloudConsent` is true for that check.
- Unreadable or out-of-enum model output becomes UNSURE, never SHOWN.
- The technician pack carries checks, pages and verdicts — never photos.
- A held cloud second look runs only with consent and only for the same check and the same photo
  the device looked at; step results carry the attempt number, so a late answer about an earlier
  photo cannot open the next step.

## Modules

| Path | What |
|---|---|
| `src/schema.ts` | zod schemas: `Pack`, `Check`, `Verdict` |
| `src/config/rc.ts` | Remote Config keys and in-code defaults |
| `src/ui/strings.ts` | every user-facing text; banned-word guard |
| `src/cloud/packBuilder.ts` | sections of both manuals → validated pack; pages outside the given sections are dropped |
| `src/cloud/packCache.ts` | two-level Firestore cache (shared read-only + own), `packKey` with child details, `getOrBuildPack` |
| `src/cloud/manualSource.ts` | load a sliced manual section from Hosting |
| `src/device/photoCheck.ts` | on-device check, approaches A (direct) and B (describe → decide), typed errors |
| `src/device/router.ts` | device first; cloud second look rules |
| `src/flow/stepMachine.ts` | step lock and technician pack |
| `src/firebase/*` | web config, start-up (App Check, Auth, Remote Config, AI Logic), model adapters |
| `tools/slice_manual.py` | cut a manual section by bookmark (PDF + per-page text with printed labels) |
| `tools/rules-test.mjs`, `tools/deploy-rules.mjs` | test and deploy Firestore rules through the Rules REST API |
| `tools/publish-rc.mjs` | publish the Remote Config template (dry run by default) |

## Develop and test

```bash
npm install
npx tsc --noEmit
npx vitest run                                   # unit tests with fake models
GCP_TOKEN="$(gcloud auth print-access-token)" node tools/rules-test.mjs   # Firestore rules (Rules API, nothing deployed)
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
`VITE_APPCHECK_DEBUG_TOKEN` (git-ignored). On-device inference needs desktop Chrome with the
built-in model enabled (`chrome://settings/ai` → On-device AI; multimodal input flag).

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
