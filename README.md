# Two Manuals

*A child-seat install checked against both manuals, one photo at a time.*

**Demo video (2:50):** https://youtu.be/4e3HCh7xKn4 · **Live demo:** https://twomanuals.retailbox-automation.com (desktop Chrome)

**Requirements:** no setup; every check gets its verdict from the cloud. Built for a desktop or laptop with Chrome; it also works on a phone (checked in Safari on an iPhone simulator and in Chrome at a 412 px phone width).

Two Manuals checks a child car seat installation against **both** manuals — the car seat manual and
the car's owner's manual — one photo at a time. (NHTSA's national study found at least one misuse in 46% of car seats and boosters, 61% of forward-facing seats; DOT HS 812 142, 2011 data.) Each check shows what the manuals ask, with the
page and a word-for-word quote (from both manuals where both cover the check). The parent takes a photo; Chrome's built-in model gives an instant
hint on the computer, and the cloud gives the answer: **Shown**, **Not shown** or **Not sure**. The
next check opens only after the cloud says the photo shows the current one. The app never calls an
installation correct or approved; anything unclear goes to a certified technician.

**Measured, so the device only hints:** on our internal set of 427 photo × check pairs where the part is not visible, the cloud verdict route said "shown" on 3.7 % [2.3–6.0]; Chrome's default on-device model, answering directly, said "shown" on 56.7 % [51.9–61.3]. Labels made by a model, not reviewed by a person — details in [Route: the device hints, the cloud decides](#route-the-device-hints-the-cloud-decides).

**Try it:** https://twomanuals.retailbox-automation.com (same app: https://rb-two-manuals-23ef.web.app) —
desktop Chrome; see "On-device model" below for the instant hints. Pick a demo pair, pick how the seat is installed, and use the sample photos where a
check has them, or upload your own.

## Judge it in 90 seconds

Frames from a screen recording of the live demo:

![Start screen of Two Manuals: two demo pairs (convertible car seat × 2026 minivan, rotating convertible car seat × 2024 midsize SUV), the choice between lower anchors and vehicle seat belt, the consent checkbox for sending photos to the cloud, and a "What runs where" panel listing Gemini Nano (Gemma 4) in Chrome and gemini-3.5-flash-lite in the cloud](docs/media/start-pair-and-install.jpg)

*Pick a demo pair and how the seat is installed; the panel on the right says what runs on the computer and what runs in the cloud.*

![Check 1 of 7, recline indicator in range: on the left the seat manual's page 60 and its quoted sentence; on the right a sample photo with the badge "Not shown — Hint from this computer (Gemma 4), not the verdict", below it "Shown" with the reason and "Verdict from the cloud · device hint differed — the cloud counts", and a note that check 2 of 7 is open](docs/media/check-hint-and-cloud-verdict.jpg)

*A check: page and quote from the manual on the left. The hint from this computer said Not shown, the cloud said Shown, and the cloud counts: only then did check 2 open. Sample photo: Safe States Alliance, CC0 (see `ATTRIBUTION.md`).*

![The "Show me where to look" panel for the recline check: what the photo needs to show with the seat manual page, the question "Can I skip this photo?" and a fixed answer that sends the parent to the seat manual, the car manual or a certified child passenger safety technician](docs/media/offline-guide-fixed-answer.jpg)

*The offline guide: "Can I skip this photo?" gets the same fixed answer every time (the manuals or a certified technician), with no model call.*

| What we claim | Where to see it | What you will see |
|---|---|---|
| Firebase AI Logic hybrid inference is imported and called | `src/firebase/models.ts:50` (cloud), `:68` (on-device photo hint), `:84` (on-device text guide); `src/firebase/init.ts:94` | `getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD / ONLY_ON_DEVICE })` |
| The device hints, the cloud decides | open a check, use a sample photo | a "Hint from this computer (Gemma 4)" badge on the photo, then "Verdict from the cloud" with "device hint matched / differed — the cloud counts" |
| Code, not a model, opens the next check | click a later check in the strip before taking a photo | "Take a photo that shows this check to open the next one." — `src/flow/stepMachine.ts` |
| Offline guide on the device, with fixed answers on risky topics | "Show me where to look" → ask "Can I skip this photo?" | the same fixed answer every time: the manuals or a certified technician — `src/guide/dangerTopics.ts` |
| Every check cites the manuals | the left half of every check | the page and a word-for-word quote; in each demo pack 4 of 7 checks quote both manuals |
| App Check | `src/firebase/init.ts:62` | reCAPTCHA Enterprise provider |

## Hybrid inference with Firebase AI Logic

| Step | Where it runs | Firebase AI Logic |
|---|---|---|
| Read one section of each manual → a pack of photo checks with pages and quotes | cloud | `ONLY_IN_CLOUD`, JSON `responseSchema` — `src/cloud/packBuilder.ts:289`, model built in `src/firebase/models.ts:50` |
| Photo → instant hint, while the cloud works | on the computer, only when Chrome's model is Gemma 4 | `ONLY_ON_DEVICE` with a `responseConstraint` — `src/device/photoCheck.ts:111`, `src/firebase/models.ts:68` |
| Photo → the verdict, on every check | cloud, only with the parent's consent | `ONLY_IN_CLOUD` — `src/cloud/cloudChecker.ts:19`, routed in `src/device/router.ts` |
| "Show me where to look": what this check asks the photo to show | on the computer (Gemma 4), works offline | `ONLY_ON_DEVICE` text model — `src/guide/offlineGuide.ts:121`, `src/firebase/models.ts:84` |
| Which on-device model Chrome has | on the computer | Prompt API `measureContextUsage` of a fixed 960×540 test image — `src/device/modelFingerprint.ts` |
| Shared packs, the user's own packs | Firestore | shared `packs/{key}` are read-only for clients (written by an admin tool); `users/{uid}/packs/{key}` are created once with a validated shape — `firestore.rules` |
| Model names, timeouts, texts | Remote Config | defaults in `src/config/rc.ts`, template `config/remote-config.template.json` |
| Abuse protection | App Check | reCAPTCHA Enterprise in the browser, enforced for Firebase AI Logic and Firestore; debug provider in development |
| Identity for the pack cache | Firebase Auth | anonymous sign-in |

Why both halves: an on-device model cannot read two manuals of hundreds of pages, and the pack needs
both at once. The on-device model answers in about a second and without a connection, so the parent
sees a hint immediately while the cloud verdict is on its way — and can ask "where do I look?" with
no network at all.

### Route: the device hints, the cloud decides

Before writing the app we measured the photo check on Chrome's built-in models and on the cloud
model, on an internal set of 554 photo × check pairs (204 frames, 7 checks). The labels were made by
a model and have not been reviewed by a person; the frames are not distributed.

| Route | False "shown" (said shown when the part is not visible) | Said "shown" when the part is visible |
|---|---|---|
| Chrome's default on-device model (no flag), answering directly | 56.7 % [51.9–61.3] of 427 negative pairs | 85.0 % [75.6–91.2] of 80 positive pairs |
| Gemma 4 on the device, answering directly | 6.3 % [4.4–9.0] | 35.0 % [25.5–45.9] |
| **Cloud verdict on every check, device hint in parallel (what the app does)** | **3.7 % [2.3–6.0]** | **73.8 % [63.2–82.1]** |

95 % Wilson intervals. "Said shown when the part is visible" is measured on the 80 pairs where the
required part is visible; it is not a rate of installation mistakes found. Neither on-device model
was good enough to decide a check, so in the app the device never decides:

- every check gets its verdict from the cloud (`gemini-3.5-flash-lite` by default, set in Remote Config);
- the device hint runs at the same time and is shown only as a hint, only when the model is Gemma 4;
- without consent, without a connection, or when the cloud call fails, the check waits — the next
  check stays locked until the cloud has answered;
- a test runs every combination of device answer, device error, safety tag, consent, connection and
  cloud answer and checks that the verdict always comes from the cloud (`test/unit/router.test.ts`).

### On-device model in Chrome

The app calls Chrome's built-in Gemini Nano through Firebase AI Logic (the Prompt API underneath).
We measured it in Chrome 159 Beta with the Gemma 4 flag — Gemma 4 is the model Google names as the
foundation of Gemini Nano 4.

To see the instant hints and the on-device guide:
1. Use Chrome 159 or later on a desktop computer (today: Chrome Beta).
2. Open `chrome://flags/#gemma4-for-built-in-ai` → **Enabled**, and turn on On-device AI in
   `chrome://settings/ai`. Restart Chrome; the model downloads once.

Without the flag Chrome serves its default model. The app recognises it (by the token count of the
test image) and shows a banner instead of hints; **every check still gets its verdict from the
cloud**, and "Show me where to look" shows what the check asks and its pages.

### Offline guide ("Show me where to look")

It answers one kind of question: what this check asks the photo to show, with the page. Questions
about the front seat, a crash, weight, height or age, locking the belt, a rear-facing tether, lower
anchors together with the belt, another car, changing any part, or skipping a photo get one fixed
answer — look in the manuals or ask a certified child passenger safety technician — and no model is
called (`src/guide/dangerTopics.ts`). Free-text answers come only from Gemma 4 on the computer, from
the pack's checks only (never manual text), and are checked before they are shown: no yes/no, no
permission, a page of this check (`src/guide/offlineGuide.ts`). The test feeds it 120 synthetic
questions; all 43 risky ones get the fixed answer without a model call (`test/unit/offlineGuide.test.ts`).

### What a photo cannot show

Things that need the child in the seat (harness at the shoulders, chest clip at armpit level) or that
a photo cannot prove (less than one inch of movement) are text reminders with their pages, never photo
checks with a verdict (`src/cloud/packBuilder.ts`). A check about the vehicle belt always asks for the
latch plate in the buckle.

## Demo data

Two demo pairs, each a public car seat manual × a public owner's manual, published by the
manufacturers (the manuals are not in this repository or on the demo site; on screen the pairs have
neutral labels):

| Pair | Seat manual | Owner's manual | Packs |
|---|---|---|---|
| Convertible seat × 2026 minivan, forward-facing | Chicco NextFit MAX, user guide IS0200E_01 (07/2020), https://www.chiccousa.com/on/demandware.static/-/Sites-Chicco-Library/default/dw68f3ce20/manuals/nextfit/Chicco-NextFit-MAX-Manual-07-2020.pdf | 2026 Toyota Sienna, OM08082U, https://assets.sia.toyota.com/publications/en/om-s/OM08082U/pdf/OM08082U.pdf | `public/packs/convertible-demo-seat__…json` |
| Rotating convertible seat × 2024 midsize SUV, rear- and forward-facing | CYBEX Callisto G 360 (US), owner's manual revision from 2025-03-01, from the CYBEX download center (https://download.cybex-online.com/products/callisto-g-360) | 2024 Lexus RX, OM0E216U, https://assets.sia.toyota.com/publications/en/om-s/OM0E216U/pdf/OM0E216U.pdf | `public/packs/rotating-convertible-demo-seat__…json` |

How the packs were made: the cloud pack builder (one `gemini-3.5-flash-lite` call per pack through
Firebase AI Logic, `test/live/demoPack.live.test.ts`) read one section of each manual and proposed
checks, pages and quotes; we then looked at every cited page of the PDFs, corrected the pages it got
wrong, and kept a quote only if a script found it word for word on the cited page. Page numbers are the PDFs' page
numbers. The checks are in the order of the seat manual's installation steps.

Sample photos come from Wikimedia Commons and Flickr under free licences (CC BY-SA, CC0); each is
credited under the photo and in `ATTRIBUTION.md`. They do not show the demo seats or cars. There is no
free-licence photo of a top tether yet, so the tether checks need your own photo.

## Run it with your own Firebase project

```bash
npm install
cp .env.example .env.local      # fill in your project's web app config and reCAPTCHA Enterprise site key
npm run dev                     # http://localhost:5173/
```

Your project needs: Firebase AI Logic with the Gemini Developer API, Firestore (deploy
`firestore.rules`, e.g. `node tools/deploy-rules.mjs`), anonymous Auth, Remote Config (template in
`config/remote-config.template.json`, `node tools/publish-rc.mjs`), and App Check with a reCAPTCHA
Enterprise score key for your domain. For local development register an App Check debug token and
put it into `.env.local` as `VITE_APPCHECK_DEBUG_TOKEN` (git-ignored). Shared demo packs are written
with `tools/seed-pack.mjs` (admin credentials), the site is deployed with `npm run build` and
`tools/deploy-hosting.mjs` (or `firebase deploy --only hosting`).

App Check note: the app uses standard App Check tokens. With limited-use tokens the AI Logic SDK
aborts the request when the browser cannot get a token at all (for example when reCAPTCHA is
blocked), so that browser would get no verdict; with standard tokens the request is sent and App
Check enforcement on the server decides.

## Develop and test

```bash
npx tsc --noEmit
npx vitest run                  # unit tests with fake models
GCP_TOKEN="$(gcloud auth print-access-token)" node tools/rules-test.mjs   # Firestore rules (Rules API, nothing deployed)
(cd firebase/rules-test && npm install && npx firebase emulators:exec --only firestore \
  --project demo-two-manuals --config ../../firebase.json 'npx vitest run')  # rules on the emulator (needs Java)
STAND=1 npm run dev             # also the developer test stand at /stand/
```

Live tests call Firebase AI Logic on the free `gemini-3.5-flash-lite` model; inputs that are not ours
(manual sections, photos) are passed by path and are not in the repository — see the comments at the
top of each file in `test/live/`.

## How AI was used

- **In the app (Firebase AI Logic):** the cloud model `gemini-3.5-flash-lite` builds the check packs
  (`src/cloud/packBuilder.ts:289`) and gives every photo verdict (`src/cloud/cloudChecker.ts:19`);
  Chrome's built-in Gemini Nano gives the instant photo hint (`src/device/photoCheck.ts:111`) and, with
  Gemma 4, writes the offline guide's answers (`src/guide/offlineGuide.ts:121`). Model objects are
  created in `src/firebase/models.ts:50`, `:68`, `:84`; AI Logic is initialised in `src/firebase/init.ts:94`.
- **Building the demo packs:** one cloud pack-builder call per pack (above); every page was then
  looked up in the PDFs and every quote matched word for word by a script.
- **Measuring before building:** the cloud and on-device photo checks were measured on the internal
  photo set described above (labels made by a model, not reviewed by a person).

## Platform findings (Firebase AI Logic, Chrome built-in AI)

1. **`ONLY_ON_DEVICE` can quietly run in the cloud.** In `firebase/ai` (Firebase JS SDK 13.4.0), when
   the browser has no `LanguageModel` global, no on-device adapter is created and an `ONLY_ON_DEVICE`
   request is answered by the cloud (`inferenceSource: in_cloud`). We check availability first and
   discard any "device" reply whose `inferenceSource` is not `on_device`.
2. **Limited-use App Check tokens turn a reCAPTCHA failure into no answer at all.** With
   `useLimitedUseAppCheckTokens: true`, `getLimitedUseToken()` throws when no token can be obtained and
   the AI Logic request is never sent; with standard tokens the SDK sends the request with the token it
   has, logs a warning, and enforcement on the server decides. We use standard tokens.
3. **The Prompt API does not say which model it runs.** Chrome's default model and Gemma 4 (behind the
   flag) behave very differently on photos (table above), so the app tells them apart by the token count
   of a fixed test image (`session.measureContextUsage`) and shows hints only for Gemma 4.

## Privacy guards in code

- The device checker and the guide never use a "device" reply that did not come from the device
  (platform finding 1).
- A photo goes to the cloud only with the parent's consent; without it there is no verdict and the
  check stays locked. Photos are not stored.
- Unreadable or out-of-range model output becomes Not sure, never Shown.
- The summary for a technician carries checks, pages and cloud notes — never photos.
- A retried cloud call runs only for the same check and the same photo; a late answer about an
  earlier photo cannot open the next step.

## Audience

For parents and caregivers. Two Manuals does not replace a certified child passenger safety
technician; it shows what the manuals ask and what a photo shows.

## Pre-existing work and what was built in the submission period

- **The step loop idea** — "one step → one photo → the next step opens only after the photo" — comes
  from our earlier project StepSpotter (RetailBox Automation, September 2026). No StepSpotter code is
  used; this repository was written during the #BuildHybridAI submission period (its history starts on
  2026-11-24 UTC).
- Built in the submission period: the photo-check measurement, the pack builder, the hybrid router and
  step lock, the offline guide, the web app, the demo packs and the Firebase setup.
- Third-party open-source packages: Firebase JS SDK, zod, Vite, Vitest, TypeScript, pypdf (slicing
  tool) — under their own licences. Fonts: Source Serif 4 and Source Sans 3 (SIL OFL 1.1).

## License

Apache-2.0 — see `LICENSE`.
