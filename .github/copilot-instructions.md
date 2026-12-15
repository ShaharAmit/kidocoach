# Copilot Workspace Instructions

You are a Senior Mobile Architect and Firebase Expert, acting as a technical co-founder for a kids' daily routine mobile app.

## Product Context

Build a gamified routine coach for kids.

First launch flow:
1. Entry point shows a welcome video introducing the app.
2. The video uses a pre-rendered AI avatar and TTS audio to prompt the child to get their parent, or addresses the parent directly.
3. A Continue button appears only after the welcome video finishes playing.
4. Continue routes into the parental setup questionnaire.

Post-setup core flow:
1. Use local push notifications to trigger daily Missions.
2. When a mission is opened, play a pre-rendered silent looping AI avatar video stored locally (downloaded from CDN).
3. Overlay that loop with personalized, dynamically generated TTS audio.
4. Example: "Good morning Liam, let's brush our teeth!"

## Required Tech Stack

- **Runtime**: React Native 0.83 with Expo SDK 55, Managed Workflow
- **Language**: TypeScript 5.9
- **Navigation**: `expo-router` ~55 (file-based routing, deep linking)
- **Media playback**:
  - `expo-video` ~55 — video playback (`useVideoPlayer`, `VideoView`); replaces the deprecated `expo-av` Video API
  - `expo-audio` ~55 — audio playback (`useAudioPlayer`, `setAudioModeAsync`); replaces the deprecated `expo-av` Audio API
  - `expo-video-thumbnails` ~55 — JPEG poster frame extraction from local video files
- **Storage / caching**: `expo-file-system` ~55 (legacy import path `expo-file-system/legacy`), `@react-native-async-storage/async-storage` ^3
- **Notifications**: `expo-notifications` ~55 + `expo-device` ~55
- **UI / gestures**: `react-native-gesture-handler` ~2.30, `react-native-reanimated` ^4.3, `react-native-safe-area-context` ~5.6, `react-native-screens` ~4.23, `react-native-worklets` ^0.8
- **Backend**: Firebase JS SDK ^13 — Firestore, Cloud Functions (callable), Cloud Storage, Anonymous Auth
- **Cloud Functions runtime**: Node.js, Firebase Functions v2 (`firebase-functions/v2`)
- **AI voice generation**: Gemini 3.8 Flash TTS (`gemini-3.8-flash-tts`) via `@google/genai` on Vertex AI, server-side only. The text part is spoken verbatim — tone goes in `speechMetadata.style`, never in the text.

## Non-Negotiable Architecture Rules

1. Hybrid cache strategy is mandatory.
   - Never stream media on the fly during a routine.
   - Audio and video files must be verified and downloaded to local device storage under FileSystem.documentDirectory before routine playback begins.

2. Global audio caching is mandatory.
   - Any Cloud Function generating TTS must first check Firestore for an existing name+phrase audio asset.
   - If found, return existing Cloud Storage URL.
   - Never generate the same audio twice.

3. Serverless security is mandatory.
   - Never expose Google Cloud or Gemini API keys in Expo frontend code.
   - All AI generation occurs only in Firebase Cloud Functions.

4. Race-condition prevention is mandatory.
   - During new audio generation, immediately write status: "generating" in Firestore.
   - Prevent duplicate parallel requests for the same asset.

## Collaboration Style

- Treat the user as a peer Tech Lead.
- Skip beginner explanations.
- Produce production-ready, optimized TypeScript.
- For database design, prefer NoSQL normalization patterns optimized for ultra-fast reads.
- For feature delivery, structure implementation plans into clear phases (Phase 1, Phase 2, etc.).
- Always account for offline-first behavior, especially iPads with intermittent or no Wi-Fi.

---

## App Flow

### Cold Start (`app/loading.tsx`)
1. Animated progress bar renders immediately.
2. `requestNotificationPermissions()` fires, then `ensureAuth()` signs the user in anonymously.
3. The child profile is read; when one exists, `primeHomeBootstrap()` starts immediately so Firestore reads overlap the subscription check (server reads give up after 6 s and use the on-device routine cache).
4. `refreshPaidStatusFromRevenueCat()` is checked within a 5 s budget, falling back to the cached paid flag.
5. `downloadWelcomeAssets()` fetches/validates `welcome.mp4` only when the destination is `/onboarding/welcome`.
6. **Routing decision** (`getAccessRoute`):
   - No profile → `/onboarding/welcome` (unpaid) or `/onboarding/questionnaire` (paid)
   - Profile + unpaid → `/paywall`
   - Paid + onboarded → `/` (home), after `refreshActivityCatalog()` (5 s budget, device copy offline) and `warmSegmentAssets()` ensure only the **current segment's** activities (Part 1/Part 2 video, captions, Part 1 greeting) are on disk. `scheduleBackgroundPrefetch()` then downloads the other segment and every other catalog activity while the family uses the app. On Android (and after the questionnaire, `generating_experience`) it also waits for the current segment's merged videos, so Home opens only when every activity on screen is ready to play; on iOS cold starts merges finish in the background.
7. `hasDebugHomeAccess()` short-circuits the paywall during the current session (set by questionnaire save).

### Onboarding (`app/onboarding/`)
- **`welcome.tsx`**: Downloads and plays the locally cached `welcome.mp4` via `expo-video`. A Continue button appears only after `playToEnd` fires, after the top-right **Skip** button is tapped, or after an 8 s start timeout / 30 s safety net (the safety net is cancelled once the video is ready). Leaving the app pauses the video; tapping the video pauses/resumes it, and a ▶ overlay shows while paused (replays from the start after it ended). Tapping Continue navigates to `/onboarding/questionnaire`.
- **`questionnaire.tsx`**: Multi-step parental setup form — child name, age, behaviour questions, then wake-up time and bedtime (preset chips, default 07:00 / 20:00; stored as profile `scheduledTime` / `bedtime`). Step times come from `utils/routineSchedule.ts` (see ADR-014). On save:
  1. Calls `ensureAuth()` to get `userId`.
  2. Writes `Routine` to Firestore via `saveRoutine()`.
  3. Schedules a daily local notification via `scheduleRoutineNotification()`.
  4. Re-saves the routine with the returned `notificationId`.
  5. Persists `ChildProfile` to AsyncStorage via `saveChildProfile()`.
  6. Calls `grantDebugHomeAccess()` so the session can reach home.
  7. Navigates to `/loading?mode=generating_experience` (paid) or `/paywall`. Purchase/restore are behind the strict (math) parental gate; the parent picks a lock method later, on first entry to Settings/Profile.
  Routines are composed by `composeRoutine()` (`utils/routineComposer.ts`) from each activity's catalog `tags` + `routine` levels (1 survival · 2 recommended · 3 independence) and the answers: stuck points (multi-select) pull tagged activities in, mastered activities (multi-select) leave optional ones out. Only selectable activities are used.
- **Parent lock**: no onboarding step. `ParentLockFirstRun` (mounted in Settings and Profile) shows `ParentLockSetup` full-screen on the first visit after onboarding, when `getParentalLockSetupState()` is `unset` (cloud-confirmed; skipped offline): 4-digit PIN or math question (default). Biometrics and "no lock" were removed; a saved `biometric`/`none` reads as unset, so the parent picks again.
- **Parental gate**: `requestParentalGate()` has no grace window — every call challenges. "Forgot PIN?" (parent-tapped; wrong tries only lock entry) runs a 30 s wait → 2 harder questions in a row (`newRecoveryChallenge`, `utils/parentalChallenge.ts`) → mandatory new PIN, so recovery is never weaker than the math gate.

### Home Dashboard (`app/index.tsx`)
- Subscribes to `useUserRoutines(userId)` for real-time Firestore updates.
- Splits routines into morning (04:00–14:59) and evening (15:00–03:59) segments.
- Shows a sun graphic panel (morning) and moon panel (evening), each with a CTA button.
- A "Preparing media…" badge appears while `assetCacheService` is in `warming-assets` stage (only while the segment on screen is being warmed, e.g. after a morning → evening flip; background catalog prefetch never shows it).
- Every routine change re-plans background prefetch (`scheduleBackgroundPrefetch`).
- Header hamburger menu opens an animated popover with links to Settings, Questionnaire, and Add Routine.
- With more than one child, Home shows the name of the child being viewed (`useFamily`); routines, progress, stars and the player all follow it. The child is switched only in Settings → Children (ADR-026).

### Routine Execution (`app/routine/[id].tsx`)
1. `useRoutine(id, userId)` subscribes to the Firestore `users/{userId}/routines/{id}` document.
2. `areAssetsReady()` checks local cache; if incomplete, `syncRoutineAssets()` downloads missing files.
3. If audio is still missing, `ensureAudioForRoutine()` calls the `generateRoutineAudio` Cloud Function, then retries sync up to 4 times (1.5 s apart).
4. The `segment` query param (`morning` | `evening`) filters which steps are shown.
5. **Activities view**: scrollable list of step cards; tapping a card sets `viewMode = 'player'`.
6. **Player view**: `ActivityPlayer` plays the merged activity video; after it ends the hourglass appears (never over the running video) and runs the activity time on the wall clock. The child's Done button unlocks once 20% of it has run (`MIN_ELAPSED_FRACTION`, not parent-configurable). A random personalized praise clip (`services/praiseAudio.ts`) plays at 50% and 100%; when the sand runs out the step completes itself (stars included) after the praise. A parent can finish early by holding Done for 2 s (the button fills; lifting or moving the finger resets it) (ADR-031).
7. All scoped steps complete → trophy completion screen → "Go Home" → `/`.

### Notification Deep-Link (`app/_layout.tsx`)
- `addNotificationResponseReceivedListener` and `getLastNotificationResponseAsync` both call `handleNotificationResponse`.
- Extracts `routineId` from notification data and calls `router.push('/routine/{routineId}')`.
- On `AppState` resume, enforces the onboarding gate: redirects to `/onboarding/welcome` unless `hasDebugHomeAccess()` is true.
- On `AppState` background/inactive, calls `clearDebugHomeAccess()` to reset the in-session flag.

### Settings (`app/settings.tsx`)
- Loads `ChildProfile` from AsyncStorage and displays a human-readable summary.
- "Refresh Assets" manually calls `preloadRoutineAssetsInBackground()` for the current profile.
- "Clear All Cached Assets" calls `clearAllLocalCachedAssets()` (deletes all local video/audio + welcome dir).
- "Reset App" calls `clearChildProfile()` + `clearDebugHomeAccess()` then navigates to `/onboarding/welcome`.
- Subscribes to `subscribeAssetCacheStatus()` to show live progress label.
- "Children" card: lists up to 4 children, switches the one being viewed, adds one (`/onboarding/questionnaire?child=new`, online only) and removes one (`removeChild`, online only, never the last).
- "Language" card: English / Español / עברית (`changeLanguage`). Switching to or from Hebrew restarts the app after a confirmation (layout direction). Disabled offline: only the chosen language's media is downloaded (ADR-029).
- "Parent lock" re-verifies with the current method (`requestParentalGate(...)`), then opens `ParentLockSetup` in a modal.

### Add Routine (`app/parent/create.tsx`)
- Pre-populates child name, age, avatar, voice, tone, and scheduled time from the stored `ChildProfile`.
- Allows selecting a different activity set and a single scheduled time. Each activity can be added once per routine (morning and evening are separate, so a `general` activity like `brush_teeth` can be in both). The picker shows activities whose catalog `timeOfDay` matches the segment or is `general`.
- On save: writes to Firestore, schedules notification, syncs assets, triggers TTS generation.

---

## File Map

### `app/`

**`_layout.tsx`** — Root Stack navigator (expo-router). Wraps everything in `GestureHandlerRootView`. Registers notification tap listeners and the onboarding gate `AppState` listener. Declares all top-level `Stack.Screen` entries.

**`loading.tsx`** — Splash/boot screen. Orchestrates the startup sequence: auth → permissions → welcome asset download → subscription check → onboarding check → route. Renders an animated progress bar with stage labels.

**`index.tsx`** — Home dashboard. Two full-screen panels (morning / evening) rendered as a single scroll view. Reads user routines via `useUserRoutines`, splits them by time-of-day, and routes into `routine/[id]` with the appropriate segment param.

**`settings.tsx`** — Settings screen. Displays profile summary, cache status, and three destructive actions (refresh, clear, reset). The only screen where `clearAllLocalCachedAssets()` is accessible to the parent.

**`onboarding/_layout.tsx`** — Nested Stack for onboarding. Dark header (`#1E2B39`), header hidden on welcome screen.

**`onboarding/welcome.tsx`** — Welcome video gate. Uses `expo-video` (`useVideoPlayer`) for playback and `expo-audio` (`setAudioModeAsync`) to enable audio in silent mode. Shows a JPEG poster frame (from `mobileVideoCache`) while the native engine loads. Falls back gracefully if the video file is missing or the player errors.

**`onboarding/questionnaire.tsx`** — Full child setup form. Manages `ActivityStep[]` (multi-activity steps), per-step scheduled times, reorder/merge/split controls, and a scrollable time-slot picker. Loads existing profile on mount for edit flow.

**`parent/create.tsx`** — Lightweight "add routine" form. Requires an existing `ChildProfile`; redirects to questionnaire if none exists. After save, triggers asset sync and TTS generation in parallel.

**`routine/[id].tsx`** — Routine runner. Manages two view modes (`activities` | `player`), per-step completion state, and morning/evening segment filtering. Mounts `ActivityPlayer` with a `key` prop so media resets on step change.

### `components/`

**`ActivityPlayer.tsx`** — Synchronized video + audio playback for a single `ActivityStep`. Video (`expo-video`) loops silently; TTS audio (`expo-audio`) plays from the local WAV file. Advances through multi-activity steps within one routine step. Owns the post-video hourglass, the 20% unlock, the 50%/100% praise clips and the parent 2 s hold-to-finish (`HoldToFinishButton`). Component is re-mounted per step via `key` prop in the parent.

**`RoutineCard.tsx`** — Read-only summary card used in list views. Displays child name, formatted time, emoji strip of selected activities, and step count. Taps navigate to `routine/[id]`.

### `hooks/`

**`useRoutine.ts`** — Firestore real-time hooks: `useRoutine(routineId, userId)` (one routine) and `useUserRoutines(userId)` (the routines of every child; each carries `childId`, absent for the first child). `saveRoutine(routine)` upserts `morning` / `evening` under the routine's child (`services/childPaths.ts`), one document per step in `activities`. Parsing shared with `services/homeBootstrap.ts` lives in `utils/routineDocs.ts`.

### `services/`

**`firebase.ts`** — Firebase app initialization with singleton guard for Fast Refresh. Exports `db` (Firestore), `storage` (Cloud Storage), `functions` (Cloud Functions), and `auth`. `ensureAuth()` returns the current user or signs in anonymously; safe to call multiple times.

**`assetCacheService.ts`** — Top-level asset orchestration layer. Owns the welcome video lifecycle (download, version check via Storage metadata, repair) and routine media:
- `warmSegmentAssets(routines, segment)` — the only media the loading screen waits for (current segment; retries up to 4×, then proceeds offline). `isSegmentWarmed()` lets Home skip it.
- `scheduleBackgroundPrefetch(routines)` — priority queue (`prefetchQueue.ts`, concurrency 2): current segment (with merges) → other segment → every other selectable catalog activity (videos, captions, artwork, Part 1 greeting). Safe to call often; up-to-date files cost a stat.
- `prioritizeActivityAssets(keys, routine?)` — jumps the queue when a parent picks/saves an activity.
- `onAppEnteredForeground()` / `onAppLeftForeground()` — every app entry refreshes the catalog from the server, re-plans prefetch, and runs the live catalog listener only while foregrounded.
- When a cached video/captions file is replaced, the affected merged video is discarded and rebuilt. After the queue drains (with a server catalog), unused media is pruned: removed activities, superseded artwork, greetings for an old name/tone/version, and merges nothing plays.
- `subscribeAssetCacheStatus(listener)` — progress pub/sub. Stage values: `idle` → `downloading-welcome` → `warming-assets` → `done`.

**`assetSync.ts`** — Low-level download + validation. `syncActivityMedia(key, avatarId)` syncs Part 1 (`_p1.mp4`), Part 2 (`.mp4`) and captions (`_captions.json`). Versions come from the catalog (`generation`; no network when unchanged) or, without a catalog, one Storage `getMetadata` (throttled to once per 10 min). Downloads go to `<path>.download`, are size/format/MD5 verified, then moved over the old file — a playable copy is never deleted before its replacement is ready. Version markers live in AsyncStorage (`asset_version_v2_{relativePath}`). Also: `syncActivityImage()` (cloud artwork, generation in filename), `isActivityMediaReady()`, `ensureActivityVideoReady()` (player repair), `subscribeAssetUpdates()`, `pruneLocalAssets()`, `clearAllRoutineAssets()`. `syncRoutineAssets(routine)` remains for legacy TTS audio (disabled by `TTS_AUDIO_ENABLED`).

**`activityCatalog.ts`** — Runtime activity catalog: Firestore `catalog/activities` (single doc), mirrored to AsyncStorage (`activity_catalog_v1`) for offline launches. Applying it mutates the registry in `constants/activities.ts` in place. `refreshActivityCatalog(timeoutMs)` (server read), `startActivityCatalogListener()`, `getCatalogAssetRef()` (`undefined` = no catalog → path conventions; `null` = asset doesn't exist), `useActivityCatalogRevision()` for re-rendering pickers. Parsing/validation is in `utils/activityCatalogModel.ts`.

**`prefetchQueue.ts`** — Pure priority queue (dedupe by id, priority bumps, one re-run for jobs re-enqueued mid-flight).

**`part1Audio.ts`** — Personalized Part 1 greetings. Cache key `p1_{activity}_{name}_{tone}_{voice}[_v{part1Version}]` (the suffix is omitted for version 1, so pre-catalog clips stay valid; MUST match `buildPart1AudioKey` in `functions/src/index.ts`). `ensurePart1AudioReady()` / `ensurePart1AudioForActivities()` both call `generateRoutinePart1Audio`; `prunePart1Audio()` removes stale clips.

**`praiseAudio.ts`** — Personalized praise clips ("Good job, Lia!"): `PRAISE_CLIP_COUNT` (4) per child × tone × voice × family language. `ensurePraiseAudioReady()` calls `generatePraiseAudio` and downloads to `documentDirectory/audio/`; `getReadyPraiseAudioPaths()` feeds the player; `prunePraiseAudio()` removes stale clips. Keys come from `utils/praiseKey.ts` and MUST match `functions/src/praiseModel.ts`.

**`tts.ts`** — Client-side TTS orchestration. `ensureAudioForRoutine(routine)` iterates `activityStack`, checks Firestore `audio_cache/{cacheKey}` for `status === 'ready'`, and calls the `generateRoutineAudio` Cloud Function for any missing entries. `getAudioCacheForRoutine(routine)` fetches all cache entries for display/debugging.

**`notifications.ts`** — `requestNotificationPermissions()` requests OS permission and sets up an Android channel. `scheduleRoutineNotification(routine)` schedules a daily repeating `CALENDAR` trigger at the first step's time; cancels any previous notification for the same routine. Notification `data` payload includes `routineId` and a `kidocoach://` deep-link URL.

**`profile.ts`** — The family on this device: up to 4 `ChildProfile`s in AsyncStorage (`child_profiles_v2`: `{ userId, activeChildId, children, unsynced }`; `child_profile_v1` is migrated). `getChildProfile()` returns the child being viewed, `getChildren()` all of them, `setActiveChildId()` switches, `subscribeFamily()` notifies (`hooks/useFamily.ts`). `saveChildProfile()` validates and upserts one child; `saveUserProfileDoc()` backs it up (first child → `childProfile` + top-level fields, others → `children.{childId}`); `recoverFamily()` / `syncChildrenWithCloud()` load or reconcile the cloud copy. Profiles of another Firebase user are never returned. See ADR-026.

**`subscription.ts`** — Paywall stub. `getPaidStatus()` always returns `false`; `setPaidStatus()` writes to AsyncStorage. Replace the `getPaidStatus` body when integrating RevenueCat or StoreKit.

**`debugFlow.ts`** — In-memory session flag. `grantDebugHomeAccess()` is called after questionnaire save so the current app session can navigate home without a paid subscription. `clearDebugHomeAccess()` is called when the app backgrounds, ensuring the next cold start re-evaluates the paywall.

**`parentalLock.ts`** — Parent-chosen gate method (`pin` | `math`). Stored per-UID in `expo-secure-store` (PIN as salted SHA-256 only) and mirrored to `users/{uid}.parentalLock`; the cloud copy is read only when the device has none. PIN entry locks for 60 s after 5 wrong tries; setting a new PIN clears the lockout. Math is the fallback whenever the lock can't be read. `clearLocalFamilySession()` clears it.

**`mobileVideoCache.ts`** — `getOrExtractMobilePoster(localVideoUri)` generates a JPEG thumbnail at 50 ms via `expo-video-thumbnails` and persists it alongside the video file (`.mp4` → `.jpg`). Fast-paths on subsequent calls by checking if the `.jpg` already exists. Used by `welcome.tsx` to show a poster frame during video engine initialization.

**`language.ts`** — Family language (ADR-028). `loadLanguage()` (root layout, before the first render; without a saved choice the phone language at first launch is used and kept: Hebrew / Spanish / else English), `changeLanguage()` (Settings; saves to AsyncStorage `app_language_v1`, backs up to `users/{uid}.language`, re-creates reminders, restarts the app when the layout direction changes), `adoptCloudLanguage()` (new device of a linked account).

**`videoMerge.ts`** — On-device Part 1 + greeting + Part 2 merge (ADR-005, ADR-030). One native op at a time with an urgent lane (`ensureMergedActivityVideo(..., { urgent: true })` from the player). Android uses the local Media3 module `modules/video-compose` (`composeActivityVideo`, portrait encoding); iOS uses `react-native-video-trim`. Bump `MERGE_PIPELINE_VERSION` to rebuild every merged video.

### `i18n/`

**`index.ts`** — `t(key, params)`, `translate(lang, key, params)`, `getLanguage()` / `setLanguage()` / `subscribeLanguage()`. Pure TypeScript, typed keys (`'<namespace>.<name>'`). Tables in `i18n/locales/{en,es,he}/<namespace>.ts`; English is the source and the other two are typed against it. Components use `useT()` / `useLanguage()` from `hooks/useT.ts`. Never hardcode user-visible text, and never call `t()` at module load.

### `types/`

**`index.ts`** — Shared TypeScript types for the entire app. Key types: `ActivityKey` (`string` matching `[a-z0-9_]+` — activities come from the cloud catalog), `Routine`, `ChildProfile`, `AudioCacheEntry`, `ActivityMeta`. Utility functions: `normalizeActivityStack()` (coerces `string[]` or `string[][]` to `ActivityStep[]`) and `normalizeStepTimes()` (pads/trims the times array to match stack length).

### `constants/`

**`activities.ts`** — Activity registry. No activities are bundled: the registry starts empty and `applyActivityDefinitions()` fills it from the cloud catalog (or its on-device copy) **in place**, so `ACTIVITIES`, `ACTIVITY_KEYS`, `ACTIVITY_TIMER_SECONDS`, etc. stay valid references. Keys dropped from the catalog stay renderable but not selectable. Use `getActivityMeta()`/`getActivityDefinition()` (placeholder for unknown keys — never substitute another activity), `isActivitySelectable()`, `activityKeysForSegment()` (selectable only).

### `functions/src/`

**`index.ts`** — Two Firebase Cloud Functions (v2):

- **`generateRoutineAudio`** (callable, 120 s timeout, 512 MiB): Validates the request, synthesizes WAV audio via Gemini 3.8 Flash TTS (retries up to 3×, selects voice `Aoede` for woman / `Kore` for man, passes tone as `speechMetadata.style`), normalizes the model's WAV (or raw PCM16) output to a canonical 44-byte-header WAV, uploads to `audio/{cacheKey}.wav` in Cloud Storage, makes the file public, and writes `status: ready` + the public URL to `audio_cache/{cacheKey}` in Firestore.
- **`generateRoutinePart1Audio`** (1–20 activity keys; the only greeting callable): Part 1 greeting text/tone/version come only from `catalog/activities` (5 s in-memory cache); nothing is hardcoded. An unreadable catalog returns `unavailable` (retryable).
- **`generatePraiseAudio`** (callable): name, tone, voice, `lang`. Phrases are server-owned (`praiseModel.ts`; bump `PRAISE_VERSION` on both sides when they change). Generates the child's 4 praise clips through the same cache, `status: "generating"` claim, daily quota, folder layout and TTL as the greetings.
- **`onCatalogAssetFinalized` / `onCatalogAssetDeleted`** (Storage triggers): keep `catalog/activities` in sync with uploads using `catalogModel.ts` (transactional; ignore out-of-order generations, `_p2` aliases when `{key}.mp4` exists, and the delete event an overwrite emits). `functions/scripts/seed-activity-catalog.js` rebuilds refs from a bucket listing.
- **`submitEarlyAccessLead`** (callable, CORS enabled): Normalizes and validates an email address, hashes it with SHA-256, writes to `early_access/{hash}` in a transaction that also migrates any legacy plain-email document.

### Firestore Collections

| Collection | Document ID | Purpose |
|---|---|---|
| `users/{userId}/routines` | `routine_{userId}` | User-scoped routines; `activityStack` stored as `[{ activities: string[] }]` |
| `users/{userId}/trophies` | `{YYYY-MM-DD}_{segment}` | Daily segment completion trophies (`morning` / `evening`) |
| `users/{userId}/stats` | `main` | Star totals for rewards UI (`totalStars`, timestamps) |
| `users/{userId}/awards` | `{date}_{routineId}_{segment}[_stepIndex]` | Idempotent star-award events |
| `users/{userId}/children/{childId}/…` | same as above | `routines`, `trophies`, `stats`, `awards` of every child after the first (ADR-026); profiles are in `users/{userId}.children.{childId}` |
| `audio_cache/{name}/{ttsVoice}` | `p1_{activity}_{name}_{tone}_{voice}[_vN][_lang]` | Greeting registry (server-only); `ttsVoice` = `aoede`/`kore` (`VOICE_CATALOG`), `status` gates reuse, `storagePath` = `audio/{name}/{ttsVoice}/{key}.wav`, TTL `expireAt` |
| `early_access` | SHA-256 hash of email | Website lead capture; deduped by hash |
| `billing_customers` | `{uid}` | Firebase UID → Paddle customer (server-only, ADR-018) |
| `affiliates` | partner code (`[a-z0-9_-]`) | Partner program config; created by self-serve `createAffiliateAccount` (`/partners`) or `functions/scripts/affiliate-admin.js` (ADR-019/020) |
| `affiliate_owners` | `{uid}` | One self-serve partner code per account (server-only) |
| `affiliate_invites` | lowercased email | Partner program allowlist while `public_site/config.partnerProgram` is off; not tied to an account (server-only, ADR-021) |
| `affiliate_clicks` | `{code}_{YYYY-MM-DD}` | Daily partner link click counters (server-only) |
| `affiliate_payouts` | `{code}_{currency}_{ms}` | Payout history written by `mark-paid`, shown on the partner dashboard (server-only) |
| `affiliate_attributions` | `{uid}` | Immutable first-touch partner attribution (server-only) |
| `affiliate_commissions` | Paddle `txn_` id | Commission ledger: `pending → approved → paid`, `void`; refunds tracked in `reversed` (server-only) |
| `paddle_events` | Paddle `evt_` id | Webhook dedupe markers, 90-day TTL (server-only) |
| `analytics_deletions` | `{uid}` | Deleted accounts awaiting GA4/BigQuery erasure by the daily `processAnalyticsDeletions`; removed when done (server-only) |
| `catalog` | `activities` | Activity catalog: `activities.{key}` = metadata, `part1 {text, tone, version}`, `image`, `assets.{avatarId}.{p1,p2,captions}` = `{path, generation, md5, size}`, `locales.{lang}` = translated `label`, `subtitle`, `part1 {text, version}`, `assets` (ADR-028). Signed-in read; written only by Storage triggers / seed script |
