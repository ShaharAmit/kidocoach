# Pre-launch status

Checked on **2026-12-12** by going through `docs/`, `README.md` and `website/README.md`, plus the live App Store Connect, Paddle and activity media status. Rules and full checklists live in `docs/LAUNCH_RULES.md` and `docs/WEB_ANALYTICS.md` §5. Update this file (with the date) when an item changes.

## Still open

### Blocking (from `docs/LAUNCH_RULES.md`)

- [ ] **Play Console privacy policy URL**: App content → Privacy policy = `https://kidocoach.app/privacy`. (Website footer and App Store Connect are done.)
- [ ] **Play Console Data safety form**: enter the answers from *Store privacy answers* in `docs/LAUNCH_RULES.md`. (App Store privacy labels were published 2026-11-27.)
- [ ] **Lawyer review** of the privacy policy and terms.

### Website payments still run in the Paddle sandbox

- [ ] The website uses a `test_` client token (`VITE_PADDLE_CLIENT_TOKEN`) and the server reads `PADDLE_SANDBOX_API_KEY` (`functions/src/billing.ts`). Going live needs:
  - a live Paddle account: catalog/prices, API key, `live_` client token, website approval, branding (`website/README.md` → Paddle steps);
  - Paddle's website review needs the legal name (TipYourTone) in the Terms and a refund policy linked from the site navigation: added on 2026-12-15 (`/terms#refunds`, footer and menu link), **not deployed yet**. Prices are visible only after sign-in, so upload a screenshot of the plans on `/profile` with the review;
  - the checkout and receipt seller name is the account's display name; only Paddle support can set it to `KidoCoach` (the legal name stays TipYourTone);
  - the Paddle account email is `support@kidocoach.app` (Cloudflare Email Routing → both founders); the sandbox was switched on 2026-12-15, use the same on the live account;
  - a RevenueCat Paddle app for the live account, with its products attached to the same entitlement;
  - live webhook secret (`PADDLE_WEBHOOK_SECRET`) and live API key wired into the functions, then redeploy the functions and the website.
- [ ] Run the **release acceptance** tests in `website/README.md`: web ↔ native access both ways, closing the tab during checkout, cancel vs expire, refund, renewal, coupons, partner link → commission (and refund reversal), account deletion cancels Paddle, offline mobile launch.

### Release checks

- [ ] **iOS 27 simulator launch test** before each release (UIScene lifecycle, ADR-025; iOS 26 simulators don't show the crash).
- [ ] **Android merge test on a real device from a release build** (R8 broke Media3 before, ADR-030).
- [ ] **Promote the store builds**: Android's latest build is a draft on the internal track; iOS needs App Store submission.
- [ ] Decide whether the **partner program** opens at launch: `npm run affiliates -- program open` (functions). Closed by default; only invited emails see it (ADR-021).

### Not blocking

- Activity media: Spanish and Hebrew are 16/16 complete. English is published for all 16 activities, but 12 archive folders lack the TTS WAV and `player.html` (`kidocoach-assets/routines/STATUS.md`, generated 2026-12-01). The app is unaffected.

## Done (verified in the docs)

Owner name in the privacy policy, postal address for marketing emails, Google Cloud / GA4 / Paddle / RevenueCat data processing terms, GA4 retention / signals / sharing settings, GA4 custom dimensions, BigQuery link, automatic analytics deletion, RevenueCat secret key with customer write, website with no third-party requests before consent, an app build with the current profile shape, Firestore backups (35 days), App Store privacy labels and privacy policy URL.

## TestFlight testers (2026-12-12)

- Invited a new tester (Nitsan) to the App Store Connect team as **Developer**, with access to the KidoCoach app only and no device provisioning. The invitation expires on **2026-12-15**. Internal testers must be team members, so Apple refuses to add them to the internal group **"KidoCoach testers"** (every build) until they accept. Add them there once they do.
- Meanwhile they were added to the **"External Testers"** group. Its only build (6) had expired, so build **16** was added to the group and submitted for Beta App Review (state `WAITING_FOR_REVIEW`). TestFlight emails external testers once the review passes.
