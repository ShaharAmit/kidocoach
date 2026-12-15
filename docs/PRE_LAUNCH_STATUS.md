# Pre-launch status

Checked on **2026-12-12** by going through `docs/`, `README.md` and `website/README.md`, plus the live App Store Connect, Paddle and activity media status. Rules and full checklists live in `docs/LAUNCH_RULES.md` and `docs/WEB_ANALYTICS.md` §5. Update this file (with the date) when an item changes.

## Still open

### Blocking (from `docs/LAUNCH_RULES.md`)

- [ ] **Play Console privacy policy URL**: App content → Privacy policy = `https://kidocoach.app/privacy`. (Website footer and App Store Connect are done.)
- [ ] **Play Console Data safety form**: enter the answers from *Store privacy answers* in `docs/LAUNCH_RULES.md`. (App Store privacy labels were published 2026-11-27.)
- [ ] **Lawyer review** of the privacy policy and terms.

### Website payments still run in the Paddle sandbox (live account ready, awaiting approval)

- [ ] **Live Paddle account (TipYourTone, seller 505312) is set up; waiting for Paddle approval.** Done on 2026-12-15:
  - catalog: product `pro_01m9x7r41sf080n8dxw5ftjxtn`, Yearly $49.99 `pri_01m9x7r48r2fe1qrhanggchb6s`, 3 Months $24.99 `pri_01m9x7r4edj6h79hcqgm6yd8qx` (no live coupon yet; sandbox `WEB10` was a test);
  - API key in secret `PADDLE_API_KEY`, `live_` client token, webhook `paddleWebhook` (traffic `platform`, secret `PADDLE_LIVE_WEBHOOK_SECRET`);
  - statement descriptor `KIDOCOACH`, overlay colour `#126480`, account email `support@kidocoach.app`; tax, payment methods and checkout features match the sandbox;
  - RevenueCat Paddle app `appdaf7393133` (live) with both products on `kidocoach_pro`, `$rc_annual` and `$rc_three_month`; RevenueCat created its own live Paddle destination;
  - Terms name the business and link a refund policy (`/terms#refunds`), deployed;
  - functions switch accounts with `PADDLE_ENVIRONMENT` (`functions/src/paddleConfig.ts`); still `sandbox`.
- [ ] Waiting on Paddle: account verification (ID, bank) and the `kidocoach.app` checkout domain (`pending_review`). Prices are visible only after sign-in, so upload a screenshot of the plans on `/profile` if the review asks.
- [ ] Ask Paddle support to set the display name (checkout and receipt seller name) to `KidoCoach`; the legal name stays TipYourTone.
- [ ] After approval: set the live default payment link `https://kidocoach.app/profile`, switch `PADDLE_ENVIRONMENT=live`, the live price ids, RevenueCat Paddle key and `live_` client token (values in `functions/.env.kids-routine-coach-app` and `website/.env`), deploy functions then website, and run a $0 live purchase with a single-use 100% discount.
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
