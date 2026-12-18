---
applyTo: '**'
---

# Architecture Decisions

Decisions that are already made. Don't undo them without the user's agreement. Add new entries at the bottom, using the same format.

## ADR-001: Routines are composed from catalog rules, not static templates (2026-10)

**Decision.** Onboarding routines come from `composeRoutine()` (`utils/routineComposer.ts`). It takes the child's age and the questionnaire answers and uses per-activity `tags` + `routine` levels. There are no hardcoded per-age activity lists.

- `routine.{morning|evening} = { position, levels: { "<fromAge>": 0|1|2|3 } }`. The entry with the highest age ≤ the child's age applies. 1 = survival (always), 2 = recommended, 3 = independence, 0 = never auto-added.
- `pickMorningTier()` maps the answers to a tier (the POC "smart bundles" table: ages 2–3 / 4–5 / 6+). "Slow and dreamy" then caps the result at tier 2, overriding answers that would pick independence. The evening always uses tier 2.
- Stuck points (`STUCK_POINT_TAGS`) pull in age-eligible activities with matching tags at any level, in the morning **and** the evening.
- Mastered activities (`MASTERED_TASK_TAGS`) leave out level 2–3 activities with matching tags. Level 1 is never dropped, and parents can still add any activity manually.
- Only `selectable` activities (complete media) are composed.

**Why not an LLM.** Results stay the same every time, it works offline (iPads without Wi-Fi), it can be unit tested (`tests/routineComposer.test.cjs` locks in the POC table), and it costs no latency or money. A new activity joins generated routines by adding data, with no app release. AI may later *suggest* tags at publish time, but never at runtime.

## ADR-002: Firebase is the single source of routine composition data (2026-10)

**Decision.** `tags` and `routine` live **only** in Firestore `catalog/activities`, which is written by the Storage triggers from `catalog/activities/{key}.json` or by the seed script. The app bundles none (see ADR-013).

- The questionnaire calls `refreshActivityCatalog()` before composing. It falls back to the AsyncStorage copy. If there's still nothing to compose, it shows a "No connection" alert and doesn't save an empty routine.
- The server validator (`functions/src/catalogModel.ts` `validateCatalogMetadata`) and the client parser (`parseRoutineRules` / `parseActivityTags`) must accept the same shape. The seed JSON (`functions/scripts/activity-catalog.seed.json`) carries the values for re-seeding.
- **Changing the catalog shape:** deploy `onCatalogAssetFinalized` / `onCatalogAssetDeleted` *before* uploading details JSONs that use new fields. The old validator silently drops unknown fields, and `applyMetadata` replaces the entry's metadata.
- To edit live values without re-uploading, use field-level Firestore updates (`activities.{key}.tags` / `.routine`). Never overwrite other metadata.

## ADR-003: Multi-select questionnaire answers use new field names (2026-10)

**Decision.** "Where do mornings get stuck" (`stuckPoints`) and "Which activities does {name} already handle like a pro" (`masteredTasks`) are multi-select arrays. `everything_negotiation` / `none_yet` are exclusive options. The other questions stay single-select, because each maps to one setting (e.g. motivation → TTS tone).

- The arrays are stored under **new** keys. The legacy single `morningStuck` / `masteredTask` values are migrated on read in `normalizeChildProfile()`. Older app builds reject unknown values on *known* keys but ignore unknown keys, so reusing the old names would make older builds treat cloud profiles as invalid.
- Re-answering the questionnaire does not rebuild existing routines (`saveRoutineIfMissing`).

## ADR-004: Activities are cloud data, so adding one needs no app release (2026-10)

**Decision.** An activity is published by uploading files to Firebase Storage (`avatars/{avatarId}/{key}_p1.mp4`, `{key}.mp4`, `{key}_captions.json`, `catalog/activities/{key}.json` + artwork). The Storage triggers `onCatalogAssetFinalized` / `onCatalogAssetDeleted` keep the single Firestore doc `catalog/activities` in sync. On every foreground the app refreshes it and applies it in place to the registry in `constants/activities.ts`. A new activity appears, auto-joins composed routines (ADR-001/002) and starts prefetching on the next app open. See `docs/ADDING_ACTIVITIES.md` and the `publish-activity` skill.

- `ActivityKey` is any `[a-z0-9_]+` string, not a union type. Keys are never renamed once live.
- An activity is `selectable` only when both videos and the details file exist. `enabled: false` hides it. `minAppVersion` hides it from older builds, so new catalog fields can ship safely.
- Keys dropped from the catalog stay renderable in existing routines, using a placeholder. Never substitute another activity.
- Catalog writes come only from the triggers or `functions/scripts/seed-activity-catalog.js`, never from the app. The triggers are transactional and ignore out-of-order generations.
- Updates use the same filename. Devices compare the catalog `generation`/`md5`, so they download only what changed.
- The app bundles no activity definitions (ADR-013).

## ADR-005: Pre-rendered two-part avatar videos; personalization is greeting audio only (2026-10)

**Decision.** No per-child video is rendered. Each activity has **Part 1** (a short greeting ending on a calm pose, whose audio the app replaces with the child's personalized greeting) and **Part 2** (name-independent instructions with the narration baked in). On the device, the app merges and pads them and shifts the caption timings (`services/twoPartVideoService.ts`, `services/videoMerge.ts`). If the greeting is longer than the clip, Part 1 is extended by holding its last ~100 ms.

- Greeting cache key `p1_{activity}_{name}_{tone}_{voice}[_v{version}]` must match `buildPart1AudioKey` in `functions/src/index.ts`. Bumping `part1.version` regenerates the greeting for every child.
- Full-routine TTS overlays (`generateRoutineAudio`) are kept but switched off with `TTS_AUDIO_ENABLED` (`constants/featureFlags.ts`), because Part 2 already carries its narration.

## ADR-006: Offline-first hybrid cache with priority prefetch (2026-10)

**Decision.** Media is never streamed during a routine. Everything plays from `documentDirectory`.

- On a cold start the app waits only for the **current segment** (`warmSegmentAssets`). Everything else goes through `scheduleBackgroundPrefetch` (priority queue, concurrency 2): current segment → other segment → the rest of the catalog. When a parent picks an activity, `prioritizeActivityAssets` moves it to the front.
- On Android, `warmSegmentAssets` also waits for the current segment's merged videos (loading screen and Home segment flips), so Home opens only when every activity on screen plays without an on-the-spot merge. iOS waits for merges only after the questionnaire.
- Downloads go to `<path>.download`, are verified (size, format, MD5), then moved over the old file. A playable copy is never deleted before its replacement is ready.
- The loading screen has a time budget for each network step (auth, RevenueCat 5 s, catalog 5 s, Firestore 6 s). When a step runs out, it falls back to the cached copy, so iPads without Wi-Fi still launch.
- Unused media is pruned only after the queue drains with a **server** catalog. An offline catalog never deletes files.

## ADR-007: All AI generation is server-side, cached globally, and deduplicated (2026-10)

**Decision.** Gemini TTS (`gemini-3.8-flash-tts` via `@google/genai` on Vertex AI) runs only in Cloud Functions, and no keys ship in the app. Before generating, each function checks Firestore (`audio_cache/{key}`) and returns any existing URL. A new generation first writes `status: "generating"`, so parallel requests don't create duplicates.

- The text part is spoken verbatim. Tone goes only in `speechMetadata.style`.
- Greeting clips are grouped by child name, then TTS voice (`functions/src/audioCacheModel.ts`): Firestore `audio_cache/{name}/{ttsVoice}/{cacheKey}`, Storage `audio/{name}/{ttsVoice}/{cacheKey}.wav` (`name` = lowercased, separators as `_`; `ttsVoice` = lowercased Gemini voice, e.g. `aoede`). Lookups are still a direct get by path. Not per avatar: the clip depends on the voice, so avatars sharing a voice share clips. `VOICE_CATALOG` maps the stable app voice ids (`woman` → Aoede, `man` → Kore), which profiles and cache keys keep; a new voice gets a new app id, a catalog entry and an `expireAt` TTL entry for its collection group in `firestore.indexes.json` (tested). The callable returns the doc's `storagePath`. Older layouts are moved by `npm run migrate:audio-cache` (functions).
- Voices: **Aoede** for woman/default, **Kore** for man. The offline renders use the same model and voice, so the dubbed greeting and the baked-in narration sound like one speaker.

## ADR-008: Avatar media pipeline: Gemini TTS → HeyGen Avatar V on the Becky gesture avatar (2026-10)

**Decision.** Renders use `engine: avatar_v` on the API-created photo avatar `6a9c3f4eaab4239be0bab3ee340fa6e5`, lip-synced to **our** TTS WAV. They use no `motionPrompt` and no HeyGen voice. The full process is in `docs/TTS_HEYGEN_PIPELINE.md` and the `activity-media-pipeline` skill.

- Rejected: Avatar IV (renders opened with closed eyes and invented props) and Avatar IV Custom Motion (it always added a watch or bracelets, and retries don't change the result because there is no seed). Avatar III barely moves.
- Hand gestures come from the source still (mid-torso framing), not from prompts.
- Render Part 1, then Part 2, one at a time. Part 1's last frame is the seam reference (SSIM ≥ 0.8; `pack_backpack` shipped at 0.76 after a visual check).
- `qa_check.sh` must pass before transcoding: eyes open, bare hands, no props or text. Keep every take as a backup and archive the sources in `kidocoach-assets/routines`.
- Alternatives (Hedra, OmniHuman, Runway Act-Two plus lip-sync) were evaluated but not adopted.

## ADR-009: Word-aligned captions on the combined timeline (2026-10)

**Decision.** Captions are built with Whisper plus wav2vec2 forced alignment (`generate-activity-captions` skill). Cue 0 is the Part 1 greeting and spans exactly `[0, Part 1 duration]`. Part 2 cues are offset by the Part 1 duration. The name is templated, and the app shifts cues by the difference between the baked and authored greeting lengths.

- Known gap: devices that already have captions don't re-check them for updates until the cache is cleared.

## ADR-010: Anonymous-first identity; restoring a purchase is separate from recovering data (2026-10)

**Decision.** Every install signs in anonymously (`ensureAuth`). Paid access comes from the RevenueCat entitlement, with a cached flag as the offline fallback. Restore Purchases confirms entitlement only and never identifies the family. To keep data across devices, the parent explicitly links Apple, Google or email to the anonymous account from Profile (`services/accountAuth.ts`, `linkWithCredential`). The profile is mirrored to `users/{uid}.childProfile` and recovered after sign-in.

- Routing (`utils/accessRoute.ts`): no profile + unpaid → welcome; no profile + paid → questionnaire (never pay twice); profile + unpaid → paywall; paid with a profile → home.

## ADR-011: Parent lock is a PIN or a math question, with no bypass (2026-10)

**Decision.** The parent chooses a lock on the first visit to Settings/Profile (`ParentLockFirstRun`), not during onboarding. The options are a 4-digit PIN (salted SHA-256 in SecureStore, mirrored to `users/{uid}.parentalLock` and read only when the device has no copy) or a math question (the default and the fallback).

- Biometrics and "no lock" were removed (kids often know the device passcode). A saved `biometric`/`none` reads as unset.
- No grace window: every gated action challenges. Five wrong PINs → 60 s lockout.
- "Forgot PIN?" requires a 30 s wait → 2 harder questions → a mandatory new PIN, so recovery is never weaker than the math gate. Purchases, restores and outside links are always gated (store requirement).

## ADR-012: Stack baseline (2026-10)

**Decision.** Expo SDK 58 (managed), React Native 0.88, React 19.3, Firebase JS SDK 13; Cloud Functions on Node 22 with `firebase-functions` 7 (v2 APIs) and `firebase-admin` 14 (modular imports only). Media uses `expo-video` / `expo-audio` (no `expo-av`). Upgrades must keep every native package on the SDK-compatible version (`npx expo install --check`). Read the matching versioned Expo docs before writing code.

## ADR-013: The app bundles no activities; the catalog is the only source (2026-10)

**Decision.** `constants/activities.ts` holds no activity data. The registry starts empty and is filled only from Firestore `catalog/activities` or its AsyncStorage copy (`activity_catalog_v1`). `parseActivityCatalog()` merges nothing from the app, so every entry needs its own `label`. Omitted fields use generic defaults, and an entry with no `part1.text` renders but can't be selected.

- **No catalog on the device and no connection:** `app/loading.tsx` stops with "Connect to the internet" and a Try again button. With a cached copy, the app launches offline as before.
- Routine keys that aren't in the registry render with the placeholder from `getActivityMeta()`. Reminders are still scheduled for them, with a placeholder label.
- Tests build their definitions from `functions/scripts/activity-catalog.seed.json` through the real parser.
- Card artwork is cloud-only too (`catalog/activities/{key}.png`, about 640 px). `warmSegmentAssets` fetches the current segment's artwork. Without artwork a card shows the sun fallback. Originals are archived in `kidocoach-assets/artwork/`.
- The server hardcodes no activities either. Part 1 greetings come only from `catalog/activities` (`PART1_TEMPLATES` was removed), and an unreadable catalog returns `unavailable`.

## ADR-014: Generated schedules are anchored on wake-up time and bedtime (2026-10)

**Decision.** The questionnaire's last step asks for the child's wake-up time and bedtime (preset chips). The profile stores them as `scheduledTime` (wake-up) and `bedtime`. `utils/routineSchedule.ts` turns them into step times:

- Ordinary activities share one **30-min window**, split evenly. An activity with catalog `scheduleMinutes` (1–240, e.g. `eat_dinner: 60`) gets its own slot on top of the window.
- Morning runs forward from wake-up. Evening is planned backwards so the last step ends at bedtime, and it never starts before 16:00 (`EVENING_START_MINUTES`), so every step stays on the evening panel.
- Each routine's reminder fires at its first step. Like ADR-003, answering the questionnaire again doesn't re-time existing routines.
- `scheduleMinutes` is catalog data (ADR-002): deploy the Storage triggers before uploading details JSONs that use it. Older builds ignore it.


## ADR-015: Offline after first launch; stars sync later; editing activities needs a connection (2026-10)

**Decision.** After one online launch, the app starts and plays routines from the device (ADR-006 fallbacks). `expo-network` is the only connectivity signal (`hooks/useIsOnline.ts`, optimistic until the first reading). There's no offline write queue except the one for stars.

- **Stars:** completions queue in AsyncStorage (`pending_step_awards_{uid}`) and are flushed by `flushPendingStepStars` on Home mount, on foreground, after each completion and when the connection returns. Totals are shown as `getDisplayedTotalStars()`: the last known server total plus pending stars.
- **Editing activities:** the Home "+" / "Create Routine" buttons, the Settings "Activity Manager" card and the Activity Manager Save button are disabled offline. New activities need a Firestore write and media downloads, so they never run offline.
- **Profile (account):** the Profile tab and the "Parent sign in" links on Loading/Welcome are disabled offline. If the connection drops while Profile is open, its cards are grayed and untappable. Linking, sign-in, backup and deletion all need the server.
- **Boot:** `warmSegmentAssets` skips download retries and doesn't wait for artwork when offline, so a partly cached segment launches immediately with what's on disk.
- Known gap: the first online launch only blocks on the current segment. The other segment is ready offline only after the background prefetch finishes.

## ADR-016: Web billing shares Firebase identity; affiliate evidence is server-owned (2026-10)

> Checkout, affiliate and webhook parts superseded by ADR-018 (Paddle Billing) and ADR-019 (in-house affiliates).

**Decision.** Website `/subscribe` uses RevenueCat Billing with the same Firebase Auth UID and
RevenueCat project/full-access entitlement as iOS and Android. A parent must sign in before
checkout; existing guest families link their account in mobile Profile first. Native store
payments remain native; web checkout is not linked from the child-facing app.

- Web discount codes are applied and validated by RevenueCat, never by local price arithmetic.
- Affiliate URLs use `ref`; a server callable validates active partners, rejects self-referrals,
  and records immutable first-account attribution. Production initial purchases within 30 days
  of that claim are candidates only, never earned commissions.
- An authenticated RevenueCat webhook stores deduplicated, environment-separated billing evidence
  in server-only collections. SDK CustomerInfo remains the entitlement authority; cancellation
  events alone never revoke access. Offline native cached access is preserved.
- Commission calculation, refund reconciliation, affiliate portals and payouts require separate
  business rules and are not automated by this integration. Setup lives in `website/README.md`.

## ADR-017: Web Profile gates affiliate navigation and shares native customer setup (2026-10)

> Affiliate membership/report parts superseded by ADR-018; the shared questionnaire setup still applies.

**Decision.** Website navigation exposes Profile, never an affiliate report link. Profile uses
Firebase sign-in; `getAccountMembership` derives affiliate access only from server-owned
`affiliates/{code}.ownerUid`. Client-written user roles, purchases and referral codes cannot
grant affiliate access. Reports remain counts-only and reject customers without assigned codes.

- Customers without a child profile complete the native seven-step questionnaire before web
  checkout. Native and web share `utils/questionnaire.ts`, catalog parsing, composition, schedule,
  and profile normalization. Shared catalog types live in `types/activityDefinition.ts`.
- Web saves a recoverable child profile and missing morning/evening routine/activity documents
  transactionally, preserving existing routines and other user fields. Device notifications and
  media preparation stay in the mobile app. Affiliate-only accounts need no child setup.
- Affiliate membership and customer subscription are independent; one account may have both.
  Referral counts are not earnings. Commission terms and payouts remain separately configured,
  never inferred from a customer-paid RevenueCat entitlement.

## ADR-017: One phone design, scaled per device and centered on tablets (2026-10)

**Decision.** iPhone and iPad share one layout. `theme/responsive.ts` is the only place that decides phone vs tablet sizing:

- **Size** (`s`/`vs`/`ms`/`fs`) is fixed per device from its portrait dimensions (shorter side → width scale, longer side → height scale, capped at 1.6×). Rotating, Split View and Stage Manager never change it. iPads measure the full screen, so a launch in a small window still gets tablet sizes.
- **Layout width**: every screen's content goes in `contentColumn` (max `CONTENT_MAX_WIDTH`, centered). On phones the cap is wider than the screen, so it has no effect. On iPads, backgrounds stay full-bleed and content stops stretching edge to edge. New screens must spread `contentColumn` into their scroll content / card wrapper.
- Anything sized from the window (e.g. the activity video) uses `useWindowDimensions` / `useContentWidth`, never module-level `Dimensions.get`, so it re-fits on rotation.
- Portrait 9:16 videos shown with `cover` are fitted with `fitCoverBox` (at most 20% crop), so a wide window never crops the avatar to a face strip.
- iPad keeps all four orientations (Expo default with `supportsTablet`). Tests: `tests/responsive.test.cjs`.

## ADR-018: Web pays through Paddle Billing; RevenueCat is the one entitlement; Tolt owns affiliates (2026-10)

> Affiliate part (Tolt) superseded by ADR-019 (in-house affiliates). Billing and entitlement parts still apply.

**Decision.** The website sells subscriptions through **Paddle Billing** (merchant of record; Stripe doesn't accept Israeli businesses). Cloud Functions (`functions/src/billing.ts`, raw REST, `Paddle-Version: 1`) create the transaction; the site only opens Paddle's overlay (`@paddle/paddle-js`, client-side token). Each Paddle subscription is imported into **RevenueCat** (`POST /v1/receipts`, `X-Platform: paddle`) under the parent's Firebase UID, the App User ID the native apps use. One family = one UID = one entitlement on every platform.

- `createPaddleCheckout` checks RevenueCat (secret key) and refuses checkout when the UID already has access from any store (App Store, Google Play or Paddle). It also imports the UID's existing live Paddle subscriptions first.
- Transactions carry `custom_data.app_user_id`, which RevenueCat's Paddle notifications read, so purchases sync even if the page closes. `syncPaddlePurchases` verifies the transaction belongs to the caller's UID before importing.
- `billing_customers/{uid}` (server-only) maps the UID to a Paddle customer, stored only after a paid server-created transaction. Portal sessions and `deleteAccount` cancellation act only on subscriptions whose `custom_data.app_user_id` is this UID (a Paddle customer is keyed by email and may be shared).
- Coupons are Paddle discount codes resolved server-side (`?discount_code=` / `?coupon=`). Prices come from Paddle (`PADDLE_PRICE_IDS`), never hardcoded in the site.
- **Affiliates:** Tolt (Rewardful supports only Paddle Classic). `window.tolt_referral` is sent as `custom_data.tolt_referral`; Tolt computes commissions and pays partners. The homegrown `affiliates` / `billing_attributions` / report / RevenueCat webhook were removed. Only web purchases are attributable.
- No Paddle API key or RevenueCat secret is in the website; `@revenuecat/purchases-js` is not used on the web.

## ADR-019: In-house affiliates on Paddle webhooks replace Tolt (2026-10)

**Decision.** Partner tracking, commissions and payouts are our own server code (`functions/src/affiliates.ts`, pure rules in `affiliateModel.ts`). Tolt was dropped: ~$49+/month and it couldn't connect to the Paddle sandbox. Paddle (payments) and RevenueCat (entitlement) are unchanged (ADR-018).

- **Data (server-only, rules deny all clients):** `affiliates/{code}` (name, email, status `active|disabled`, `commissionRateBps` default 1500, `recurringMonths` default 12, optional `ownerUid`, optional partner `discountCode`, `payoutEmail`); `affiliate_attributions/{uid}`; `affiliate_commissions/{transactionId}`; `paddle_events/{eventId}` (dedupe, 90-day TTL). Partners are created with `functions/scripts/affiliate-admin.js`, never by the app.
- **Capture:** the website keeps `?ref={code}` (first touch) and saves it in localStorage for 60 days only after consent (ADR-022; in memory for the visit otherwise), and calls `claimAffiliateReferral` after sign-in. The attribution is **first-touch and immutable**. Self-referrals (partner UID or email), disabled/unknown codes and families that already bought on the web (`billing_customers/{uid}`) are refused. A checkout with a partner's coupon attributes an unattributed family too.
- **Checkout:** `createPaddleCheckout` stamps `custom_data.affiliate_code` **from the server attribution only** (the client's `referral` is just a claim hint), and only within 60 days of the claim. Affiliate errors never block a purchase. Paddle copies custom_data to the subscription and its renewals.
- **Commissions:** the `paddleWebhook` (HMAC `Paddle-Signature`, 5-min replay window, secret `PADDLE_WEBHOOK_SECRET`) handles `transaction.completed` → `rate × (total − tax)`, i.e. pre-tax after discounts. It requires the stamped code to match the attribution and the payment to be after the claim; renewals earn for `recurringMonths` after the first paid charge. $0 trials earn nothing. Approved `adjustment.*` refunds/chargebacks reverse commission proportionally (once per adjustment id); `chargeback_reverse` restores it. Each event commits atomically with its dedupe marker.
- **Payouts:** commissions are held 30 days, then `approveAffiliateCommissions` (daily) approves them, conditional on the doc being unchanged. Monthly, `npm run affiliates -- report` lists what each partner is owed (refunds after a payout appear as negative clawbacks) and `mark-paid --amount` settles exactly that total after paying manually (PayPal/Wise), in one transaction that aborts if anything changed since the report. No automatic money movement.
- Partners with `ownerUid` see counts and totals (no customer PII) on `/profile` via `getAffiliateSummary`.
- Only web (Paddle) purchases are attributable; App Store / Google Play purchases are invisible to the program. Account deletion removes the attribution; commission records stay for accounting.

## ADR-020: Partners sign up and track their own sales at /partners (2026-10)

**Decision.** Like Rewardful / Tolt / Amazon Associates, anyone with a (non-anonymous) account joins the affiliate program themselves at `kidocoach.app/partners` and gets a dashboard there. Commission rules, attribution and payouts are unchanged (ADR-019).

- **Join:** the partner picks their own link code (`checkAffiliateCode` live check; `selfServeCodeProblem` reserves brand/route words), name and payout email, and accepts the partner terms (`/terms#partners`). `createAffiliateAccount` creates an **active** partner on the default rate/months (auto-approval; payouts are still manual after the 30-day hold, so abuse is caught before money moves). One code per account (`affiliate_owners/{uid}` in the same transaction); codes are never renamed or reused.
- **Payout method:** the partner picks `wise` (default; cheapest for us and them) or `paypal` plus a payout email; both providers can pay an email address without a prior account (the recipient claims it). `report` lists `payout_method` and `payout_email`. No bank details are stored by us.
- **Self-service limits:** partners may edit only name, payout method and payout email (`updateAffiliateSettings`). Rate, recurring months, coupon and status stay admin-only (`affiliate-admin.js`).
- **Tracking:** `trackAffiliateClick` counts link visits per day (`affiliate_clicks/{code}_{day}`; the site sends at most one per browser, code and day; inactive codes aren't counted). `getAffiliateSummary` returns clicks, sign-ups, paying families, earnings, the last 50 sales (date, type, sale, commission, status, never a family identifier) and payouts (`affiliate_payouts`, written by `mark-paid`).
- Account deletion pauses the partner's code and clears `ownerUid`; ledger records stay.


## ADR-021: The partner program is hidden unless switched on or the email is invited (2026-10)

**Decision.** `public_site/config.partnerProgram` is the switch for self-serve partners (ADR-020). Only the boolean `true` opens it; a missing or other value means closed, so the program starts closed after deploy. While it is closed, people who aren't partners see no trace of it: no `/partners` page (redirects to `/profile`), no menu link, no partner terms section (still reachable at `/terms#partners`), and no Profile card.

- **Invites** are server-only allowlist entries `affiliate_invites/{lowercased email}` with `allowed: true`. They are keyed by email only and aren't tied to an account. They count only for a **verified** sign-in email (`email_verified`), because email/password sign-up doesn't prove ownership. Unverified invitees get a "verify your email" card.
- **The server decides** (`partnerAccess` in `affiliateModel.ts`: partner → open → invited + verified). `checkAffiliateCode` and `createAffiliateAccount` refuse other callers (`permission-denied` / `not_available`) before any validation, so nothing about the program leaks. `getAffiliateSummary` returns `access` for the UI.
- Existing partners always keep their dashboard. Links, claims, clicks and commissions keep working whatever the switch says, and removing an invite never removes a partner.
- **Entry points:** the Home menu shows "Become a partner" when the program is open or the signed-in account is invited (`join` / `verify_email`), and "Partner dashboard" for partners (`usePartnerMenuLink`, which lazy-loads auth and asks the server once per account). Signed-out visitors to `/partners` while it's closed see only "Sign in to continue", so invite links work without revealing the program.
- Admin: `npm run affiliates -- program open|closed`, `invite`, `uninvite`, `invites`. Tests: `tests/affiliates.test.cjs`.


## ADR-022: Website analytics is Firebase Analytics, opt-in for every visitor (2026-10)

**Decision.** The website uses the Firebase Analytics SDK (GA4 `G-0FTH9R3J1D`, the Firebase web app's `measurementId`) instead of a raw gtag snippet, so events, the user ID and BigQuery export all live in the Firebase project. Every event and parameter is documented in `docs/WEB_ANALYTICS.md`. Add new events there in the same change.

- **Consent:** opt-in everywhere (US, CA, AU, EU/UK), because we can't reliably detect region in the browser and Quebec/EU require opt-in. Nothing is loaded, stored or sent before Accept. Events from the current page view wait in memory and are dropped on Reject. Global Privacy Control counts as Reject. "Privacy choices" reopens the banner; withdrawing disables collection and deletes `_ga*` cookies.
- **No ads:** ad storage/personalization denied, Google signals off, no ad-platform links.
- **Data:** user ID is the Firebase UID (never email). No names, birth dates, child gender or free text; the child's age is sent only as a band. Page URLs keep only `ref`, `coupon`, `discount_code`, `utm_*`.
- **Partner links share the consent:** Accept also allows saving the partner link on the device (EU ePrivacy treats affiliate storage as non-essential). Without it the link lives in memory for the visit, so a same-visit sign-up is still credited; a saved link is erased on Reject. Coupon links stay stored without consent (strictly necessary for the requested discount).
- **Email list:** early-access sign-ups store a versioned consent record. Every email carries `/email-preferences` confirm (double opt-in / re-confirmation) and unsubscribe links. Unsubscribing deletes the address and keeps only its hash for suppression. Admin: `npm run early-access` (functions).
- **Source of truth:** GA covers consented visitors only, so it's for rates and funnels. Absolute counts and money come from Firestore (`users`, `affiliate_*`) and Paddle, joined to GA in BigQuery by UID.


## ADR-023: EU/UK privacy baseline (2026-11)

**Decision.** Kidocoach (Israel, no EU/UK establishment) serves EU/UK families under GDPR / UK GDPR and the UK Children's Code with these rules. Details: `docs/WEB_ANALYTICS.md` §5, `docs/RECORD_OF_PROCESSING.md`, `docs/DPIA.md`.

- **No third-party requests before consent.** The website self-hosts fonts (`@fontsource`) and store badges. Google Fonts, CDN images and embeds send the visitor's IP to a third party (a German court fined Google Fonts in 2022), so self-host them or load them only after Accept. Firebase/Paddle calls needed for the service are processors and are fine.
- **Retention is defined** and must match the privacy policy: account data until deletion, greetings 1 year without use (TTL), GA 2 months (Explorations only; standard reports are aggregated), BigQuery GA export tables 3 months / 92 days (dataset default expiration, also set per existing table), `paddle_events` 90 days.
- **EU/UK representative (Art. 27):** not appointed while EU/UK use is occasional. Server location doesn't change this. Appoint a representative service once EU/UK families subscribe regularly, or stop selling there.
- **Child data changes** (new fields, providers, in-app analytics, voice/camera, social features) require updating the DPIA, the record of processing and the privacy policy in the same change. The privacy policy covers both the app and the website and is linked from the paywall and Settings (behind the parental gate).
- **Data minimisation:** the child's gender is not collected (it was only used for a Settings emoji). `normalizeChildProfile` ignores a legacy `gender` field, so profiles from older builds still load. Don't ask for a child field unless a feature uses it.

## ADR-024: Privacy rules that never change (2026-11)

**Decision.** These rules apply to every feature. Breaking one needs the user's agreement and updated DPIA, record of processing and privacy policy (`docs/LAUNCH_RULES.md`).

1. **Collect only what a feature uses.** Child data is limited to first name, birth date/age, questionnaire answers, wake-up/bedtime, routines, stars and trophies. No gender, photos, voice, location or free text.
2. **No ads or tracking of children.** The app has no analytics or ad SDK. Website analytics is opt-in, only for parents, and never receives names, emails, birth dates or gender (ADR-022).
3. **No third-party requests before consent on the website** (ADR-023).
4. **The parent is the user.** Purchases, sign-in, outside links and settings are always behind the parental gate (ADR-011).
5. **AI runs on the server only.** Only the child's first name goes to Gemini TTS (ADR-007).
6. **Retention matches the privacy policy** (ADR-023). A new collection or bucket needs a defined retention (TTL, expiry or "until account deletion").
7. **Account deletion deletes everything** about the family (Firestore user data, Auth account, attribution, RevenueCat customer, website analytics in GA4 and BigQuery) and cancels the Paddle subscription. Only commission and payment records stay, for accounting.

## ADR-025: iOS uses the UIScene lifecycle (2026-11)

**Decision.** The iOS app adopts the UIScene lifecycle. Apps built with the iOS 27 SDK that don't adopt UIScene are killed at launch on iOS 27 (`_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`; TestFlight build 10 crashed this way). Since Expo SDK 58, prebuild generates it natively: `SceneDelegate.swift` plus a `UIApplicationSceneManifest` in `Info.plist`, which forward deep links, user activities and lifecycle events. (On SDK 57 this needed `expo-build-properties` → `ios.enableSceneSupport: true`; the flag was removed on SDK 58, where it is redundant.)

- Never hand-edit `ios/` (CNG; it's regenerated). After an SDK upgrade, check that prebuild still emits `SceneDelegate.swift` and the scene manifest.
- iOS 26 simulators don't reproduce the crash. Test launches on an iOS 27 simulator before each release.


## ADR-026: Up to four children per family; the first child keeps the single-child layout (2026-11)

**Decision.** One account (and one subscription) holds up to `MAX_CHILDREN = 4` children. Each child has its own profile, routines, reminders, stars and trophies. `utils/children.ts` is the only place that knows the layout; `functions/src/familyModel.ts` mirrors it on the server.

- **First child (`primary`)**: unchanged paths, so older builds and the website keep working: `users/{uid}.childProfile` + the top-level `childName/age/voice/tone/avatarId` fields, `users/{uid}/routines|trophies|stats|awards`.
- **Other children (`c` + 8 chars)**: profile in the map `users/{uid}.children.{childId}`; data under `users/{uid}/children/{childId}/routines|trophies|stats|awards`. Older builds never read these, so they just don't show the extra children.
- **Routine ids** are app-wide unique: `morning` / `evening` for the first child, `{childId}_{segment}` for the others (`routineIdFor`, `parseRoutineId`). Reminders, completion keys, warm-up state and star awards all key on the routine id, so they are per child without further changes.
- **On the device**: `child_profiles_v2` in AsyncStorage holds `{ userId, activeChildId, children[], unsynced[] }` (`child_profile_v1` is migrated on first read). `getChildProfile()` returns the child being viewed; Home, Rewards, Settings and the Activity Manager follow it (`hooks/useFamily.ts`). Home remounts per child, so no progress or player state leaks between siblings. The child being viewed is switched only in Settings → Children (behind the parental gate); Home shows the name but has no switcher. A reminder tap switches to its child.
- **Adding** runs the questionnaire with `?child=new` (Settings → Children). Names must be unique in a family (merged videos and greetings are keyed by name). A new child takes the `primary` slot when it is free.
- **Removing** is the `removeChild` callable: data first, then the profile field, so a failed call is safe to retry and a reused slot never inherits leftovers. It refuses the last child. "Reset questionnaire" is the `resetFamily` callable (stars are not client-writable).
- **Stars**: `awardRoutineStepStar` takes an optional `childId` (absent = first child) and refuses children that are no longer in the family.
- **Two devices** (linked accounts): `syncSignedInFamily()` runs on boot (5 s budget) and on foreground. The cloud decides who is in the family; a device copy wins only while it is `unsynced` (`planChildSync`). An empty cloud never wipes a device. Guests have one device and don't sync.
- **Media**: only the child on screen blocks the launch; all children's routines are prefetched. Routine prefetch jobs are keyed per child, because siblings sharing an activity each need their own greeting and merged video.
- **Deploy order**: Firestore rules and functions before an app build that can add children (an older `awardRoutineStepStar` would credit every star to the first child).
- No new child data fields (ADR-024); only more children. Tests: `tests/children.test.cjs`.

## ADR-027: One account and one subscription on iPhone, iPad and Android (2026-11)

**Decision.** A parent signs in with the same account on every device and gets the same family and the same paid access. Email/password, Google and Apple are offered on **both** platforms. Nothing about the subscription is tied to a store account: RevenueCat's App User ID is the Firebase UID (ADR-010/018), and the single entitlement has products from every store attached.

- **Buying** still happens in the device's own store (or on the website). To use it on the other platform the parent links an account on the first device (Profile), then signs in on the second. The paywall says so and links to sign-in; Restore Purchases only covers the same store.
- **Google**: `@react-native-google-signin`. iOS needs `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (OAuth client of the Firebase iOS app `com.kidocoach.app`); Android needs the SHA-1 of every signing key (debug, upload, Play App Signing) on the Firebase Android app.
- **Apple on iOS**: native sheet (`expo-apple-authentication`), audience = bundle ID.
- **Apple on Android**: Apple's web flow against the Services ID (`EXPO_PUBLIC_APPLE_SERVICE_ID`, `com.kidocoach.web`) in a browser tab (`expo-web-browser`). Apple posts the result to `https://kidocoach.app/auth/apple/callback` (Hosting rewrite → `appleSignInCallback`), which redirects to `intent://apple-auth…;package=com.kidocoach.app` so only our app receives it. The app checks `state`, and the ID token is bound to a nonce only the app knows, so an intercepted or forged response can't sign anyone in. Firebase accepts both audiences, and Apple gives the same user id to the app and the Services ID, so both platforms reach the same Firebase account. `app/+native-intent.ts` keeps expo-router from treating the callback as a screen.
- **Revocation** (store rule for account deletion): Apple only accepts a code or token from the client it was issued to, so `registerAppleAuthorization` takes `client: 'service'` for Android and `apple_tokens/{uid}.client` records which client secret to revoke with.
- **Setup outside the repo**: the return URL and domain must be registered on the Services ID at Apple; the functions and Hosting must be deployed. Without `EXPO_PUBLIC_APPLE_SERVICE_ID` (or in a build without `expo-web-browser`) Apple is simply not offered on Android.

## ADR-028: Three languages; English is the default and the fallback (2026-12)

**Decision.** The app is translated into English (default), Spanish and Hebrew. One family language covers the app text, activity names, the coach's videos, the personalized greeting and the captions. The parent picks it in Settings → Language. The website stays English.

- **App text**: `i18n/` (pure TypeScript, no library). `i18n/locales/{en,es,he}/<namespace>.ts`; English is the source and `es` / `he` are typed against it, so a missing key fails `tsc`. Components use `useT()` (`hooks/useT.ts`); services and helpers call `t()` at call time, never at module load. Placeholders are `{name}`; counted text uses `_one` / `_other` keys with `count`.
- **Where the language lives**: on the device (`app_language_v1` in AsyncStorage), backed up to `users/{uid}.language`. The device copy decides. The cloud copy is read only when the device has no choice yet (sign-in on a new device, `adoptCloudLanguage`). With neither, the phone's primary language (`expo-localization` `getLocales()[0]`, iOS and Android) picks the default: Hebrew (`he`/`iw`) → Hebrew, any Spanish (`es-*`) → Spanish, anything else → English (`languageFromLocaleTag`). It is decided once, on the first launch, and kept (`app_language_first_launch_v1`, separate from the parent's choice so a linked account's language can still replace it); changing the phone language later doesn't switch the app. Settings overrides it. It is a parent setting, not child data (ADR-024).
- **Hebrew is right-to-left**: `I18nManager.forceRTL`, which React Native applies on the next launch, so switching to or from Hebrew restarts the app (`reloadAppAsync`) after a confirmation. English ↔ Spanish switches at once. Layout uses RN's automatic mirroring; only glyphs need care (`utils/rtl.ts`: `FORWARD_CHEVRON`, `BACK_CHEVRON`, `IS_RTL`). The PIN pad stays left-to-right. Spanish and Hebrew show times on the 24-hour clock.
- **Activities (catalog)**: English keeps its Storage paths and top-level catalog fields, so older builds are unaffected. A translation is `avatars/{avatarId}/{lang}/{key}_p1.mp4 | {key}.mp4 | {key}_captions.json` plus `locales.{lang} = { label, subtitle, part1: { text } }` in the details JSON. The Storage triggers write `activities.{key}.locales.{lang}` = `label`, `subtitle`, `part1 { text, version }`, `assets.{avatarId}.{p1,p2,captions}`. Tone, timing, tags and artwork are shared. Any two-letter folder other than `en` is a language, so a new language's media needs no deploy (the app still needs its text tables).
- **Fallback is per activity, all or nothing for media**: `parseActivityCatalog(raw, { language })` uses the translation's videos, captions, greeting text and version only when Part 1, Part 2 and the greeting text all exist; otherwise that activity plays fully in English (never a Spanish video with an English greeting, or English captions over a Hebrew video). The translated name and subtitle are used whenever they exist. The result is `ActivityDefinition.language` (absent = English).
- **Greeting**: `generateRoutinePart1Audio` takes `lang` (absent = English) and reads `locales.{lang}.part1.text`; it never substitutes English. The cache key ends with `_{lang}`, omitted for English, so existing clips stay valid; it must match in `services/part1Audio.ts` and `functions/src/index.ts`. The app sends one request per language.
- **On the device**: cached file names carry the language (`becky_wake_up.es.mp4`, `.es` before `_merged.mp4`, `…_v2_es.wav`); English names are unchanged. A language change re-reads the catalog, clears the "warmed" flags, re-plans the prefetch and re-creates the reminders in the new language. Files of the previous language are removed by the normal prune.
- **Deploy order**: the Storage triggers and `generateRoutinePart1Audio` before uploading details JSONs with `locales` (the old validator drops unknown fields) and before an app build that can switch language. Media uploaded to `{lang}/` folders before the triggers were deployed is registered by `npm run seed:activity-catalog` (functions).
- **Not translated**: the welcome video (English audio), the legal pages and the website. Store-provided text (prices, Apple's sign-in button) follows the device language.
- Tests: `tests/languages.test.cjs` (table parity, catalog fallback, cache names, server model).

## ADR-029: Only the family language's media is downloaded; names for every language come with the catalog (2026-12)

**Decision.** The device downloads videos, captions and greetings **only for the language the family picked** (or English, per activity, when that activity isn't recorded in it; ADR-028). Other languages' media is never prefetched. Translated names, subtitles and greeting texts for every language are part of the single `catalog/activities` doc, so they cost nothing extra.

- **Why not all languages:** the media is about 180 MB per language for 16 activities, plus a merged video for each child and activity. Three languages would triple storage and the first download on iPads with little space or slow Wi-Fi. Families rarely switch, and a switch is a parent action in Settings.
- **Switching needs a connection:** the Settings language chips (other than the current one) are disabled offline with a hint, like the other online-only actions (ADR-015). After a switch the current segment is warmed in the new language first, then the background prefetch covers the rest. The previous language's files are removed by the normal prune only after the queue drains with a server catalog, so they are never deleted before the new ones are on disk.
- **Translated texts don't wait for media:** an activity shows its translated name and subtitle as soon as `locales.{lang}.label` / `subtitle` exist, even while its videos are still English. The seed script (`npm run seed:activity-catalog`, functions) merges `locales` from `activity-catalog.seed.json` into existing entries without touching other fields (`applyLocaleTexts`); the texts' source of truth is `kidocoach-assets/routines/{key}/option_a/{lang}/{key}.locale.json`.
- Known gap: if the connection drops right after a switch, activities whose new-language media hasn't arrived can't play until it does.

## ADR-030: Android merges with a local Media3 module; iOS keeps react-native-video-trim (2026-12)

**Decision.** The on-device merge (ADR-005) uses each platform's native media stack. Android uses `modules/video-compose`, a local Expo module (Kotlin) built on **Media3 Transformer**: Part 1 with its audio removed, an optional hold frame, then Part 2, with the greeting as a separate audio sequence, written as H.264/AAC on the hardware codecs (about 3 s per activity on a Mi 9). iOS keeps `react-native-video-trim` (AVFoundation), which already worked. `react-native.config.js` unlinks react-native-video-trim on Android, so its ffmpeg build isn't in the APK.

- **Why not ffmpeg on Android:** with react-native-video-trim, Snapdragon encoders rejected planar `yuv420p`, MIUI reported about 1 fps as the capture rate, and the software fallback took 20–60 s. Fixing it needed a fork-style patch of the library. Media3 is Google's maintained API for this job.
- **Portrait encoding is required:** `setPortraitEncodingEnabled(true)`. By default Media3 stores portrait video as landscape plus a rotation flag, and expo-video's `videoTrack.size` ignores the flag, so the player cropped the video to half its height. If an encoder refuses portrait, the module retries once with the default (rotated) encoding.
- The JS side (`services/videoMerge.ts`) still owns caching, probing and the output checks on both platforms. `modules/video-compose/index.ts` throws on any platform other than Android.
- **R8 must not touch Media3:** `modules/video-compose/android/consumer-rules.pro` keeps `androidx.media3.**`. Without it the minified Play build (versionCode 2) failed every export at start on a Mi 9 (Android 10), while debug builds and emulators worked. Test merges on a real device from a Play (release) build, not only debug.

## ADR-031: The hourglass unlocks at 20%, praises by name, and a parent can hold to finish (2026-12)

**Decision.** For 3–6 year olds the hourglass after the video is a motivation tool, not a wall. It never covers the video: it appears when the video ends and stays until the step is finished. Coming back from the background remounts the video view, resumes a clip that was playing or redraws the last frame of one that had ended (the OS drops the surface).

- **Unlock:** the child's Done button unlocks once 20% of the activity time has run (`MIN_ELAPSED_FRACTION` in `components/ActivityPlayer.tsx`), for every activity. It is not a parent setting: the Activity Manager's fixed/variable "Finish timing" picker was removed. `durationMode` is still saved and kept in the catalog for older builds, but current builds ignore it. The timer uses the wall clock, so a locked screen doesn't freeze it.
- **Praise:** each child gets `PRAISE_CLIP_COUNT` (4) personalized voice clips ("Good job, Lia!") per tone, voice and family language. One plays at random (never the same twice in a row) when the hourglass reaches 50% and 100%. Voice only, no extra UI. The phrases live only on the server (`functions/src/praiseModel.ts`), so clients can't have arbitrary text synthesized. `generatePraiseAudio` uses the greeting pipeline (ADR-007): global cache, a `generating` claim, the daily quota, `audio_cache/{name}/voices/{voice}/greetings`, and the 1-year TTL. Keys `praise{i}_{name}_{tone}_{voice}[_vN][_lang]` must match `utils/praiseKey.ts` (tested). Clips are prefetched with the current segment and pruned like greetings. A missing clip just plays nothing.
- **Auto-finish:** when the sand runs out the step finishes by itself and earns its stars, as if Done was tapped. It waits 2.5 s (0.8 s without praise clips) so the 100% praise is heard. One finish per activity: a tap, a hold and the auto-finish can't double-complete or skip the next activity.
- **Parent override:** pressing and holding the locked Done button fills it over 2 s and then finishes the step. Lifting the finger or moving it more than 12 px resets it. Once the child's 20% has run, a normal tap works. Small children rarely hold still for 2 s, and a hold that resets on movement is hard to hit by accident.
- **Privacy:** only the first name goes to TTS, as with greetings (ADR-024 rule 5). The DPIA and the record of processing mention praise clips.
- **Deploy order:** deploy `generatePraiseAudio` before an app build that requests it. Older functions return `not-found`, and the player then simply has no praise.

