# Pre-launch status

Checked on **2026-12-12** by going through `docs/`, `README.md` and `website/README.md`, plus the live App Store Connect, Paddle and activity media status. Rules and full checklists live in `docs/LAUNCH_RULES.md` and `docs/WEB_ANALYTICS.md` §5. Update this file (with the date) when an item changes.

## Still open

### Blocking (from `docs/LAUNCH_RULES.md`)

- [ ] **Play Console privacy policy URL**: App content → Privacy policy = `https://kidocoach.app/privacy`. (Website footer and App Store Connect are done.)
- [ ] **Play Console Data safety form**: enter the answers from *Store privacy answers* in `docs/LAUNCH_RULES.md`. (App Store privacy labels were published 2026-11-27.)
- [ ] **Lawyer review** of the privacy policy and terms.

### Website payments are live on Paddle, but checkout is hidden

- [x] 2026-12-15: Paddle verified the account (seller 505312, legal name Liron David) and approved `kidocoach.app` (Apple Pay verified). Default payment link `https://kidocoach.app/profile`. Functions run with `PADDLE_ENVIRONMENT=live`, live price ids and the live RevenueCat Paddle app (`appdaf7393133`); the website uses the `live_` client token.
- [ ] Checkout is hidden from the public (`WEB_PAYMENTS_PUBLIC = false` in `website/src/pages/Profile.tsx`); production builds contain no checkout code or Paddle token. For internal tests, run the site with `npm run dev` and open `/profile?checkout=preview`. Flip the constant to open web sales.
- [x] 2026-12-15 live test: a $0 yearly purchase (coupon `LIVETEST100`) granted `kidocoach_pro` in RevenueCat (production) and reached `paddleWebhook`. The test subscription was cancelled and the coupon archived.
- [ ] Ask Paddle support to set the display name (checkout and receipt seller name) to `KidoCoach`; it is `TipYourTone` now.
- [ ] Run the **release acceptance** tests in `website/README.md`: web ↔ native access both ways, closing the tab during checkout, cancel vs expire, refund, renewal, coupons, partner link → commission (and refund reversal), account deletion cancels Paddle, offline mobile launch.

### Release checks

- [ ] **iOS 27 simulator launch test** before each release (UIScene lifecycle, ADR-025; iOS 26 simulators don't show the crash).
- [ ] **Android merge test on a real device from a release build** (R8 broke Media3 before, ADR-030).
- [ ] **Promote the store builds**: Android's latest build is a draft on the internal track; iOS needs App Store submission.
- [ ] Decide whether the **partner program** opens at launch: `npm run affiliates -- program open` (functions). Closed by default; only invited emails see it (ADR-021).

### Website at launch

- [ ] **Store badges → real store links** once the apps are public. Today both badges open the Early Access sign-up (`floating-store-links` in `website/src/pages/Home.tsx`). Make them `<a href>` links to the App Store (`id6774532766`) and Google Play (`com.kidocoach.app`), check `public_site/config.appStoreUrl` / `playStoreUrl`, and add both URLs to `sameAs` in the Organization JSON-LD in `website/index.html`. Optional: `<meta name="apple-itunes-app" content="app-id=6774532766">` for Safari's install banner.
- [ ] **Website translations (Spanish, Hebrew)**: per-language prerendered pages (`PRERENDERED_ROUTES` in `website/vite.config.ts`) with `hreflang` alternates, sitemap entries, and `lang`/`dir="rtl"` for Hebrew. Then drop "the website is in English" from `llms.txt`.
- [ ] **Google Search Console** (domain property `kidocoach.app`, DNS-verified): submit `https://kidocoach.app/sitemap.xml` and request indexing for the guide pages. Optionally import the site into Bing Webmaster Tools from GSC for reports.
- [ ] **Re-ping search engines after content changes**: IndexNow (Bing, Yandex, Naver, Seznam) uses the public key `INDEXNOW_KEY` in `website/vite.config.ts`, served at `/<key>.txt`. After a deploy, POST the changed URLs to `https://api.indexnow.org/indexnow` with `{host, key, keyLocation, urlList}`. First submitted 2026-12-18.

### Not blocking

- Activity media: Spanish and Hebrew are 16/16 complete. English is published for all 16 activities, but 12 archive folders lack the TTS WAV and `player.html` (`kidocoach-assets/routines/STATUS.md`, generated 2026-12-01). The app is unaffected.

## Done (verified in the docs)

Owner name in the privacy policy, postal address for marketing emails, Google Cloud / GA4 / Paddle / RevenueCat data processing terms, GA4 retention / signals / sharing settings, GA4 custom dimensions, BigQuery link, automatic analytics deletion, RevenueCat secret key with customer write, website with no third-party requests before consent, an app build with the current profile shape, Firestore backups (35 days), App Store privacy labels and privacy policy URL.

2026-12-18 website speed and search: Lighthouse mobile 39 → 98–99 (main content at 2.2 s, was 10.5 s; page 0.8 MB, was 13 MB), SEO 100. Unknown URLs return a real 404 page. The page, JSON-LD and `llms.txt` mention 4 children and English/Spanish/Hebrew (commits e929636, 3b6947d).

2026-12-18 prices: the US base price is the same on all three channels: App Store, Google Play and web (Paddle). Yearly is $49.99 and 3 months is $24.99. Other countries differ because each store converts on its own (e.g. App Store €59.99 / £49.99 / ₪149.90 yearly, Play €54.99 / £46.49 / ₪149.90). The web charges USD everywhere, and Paddle adds tax by location. The website now shows "Plans from $49.99/year or $24.99 every 3 months (US prices; local prices may vary). Early Access members get an exclusive founder's discount at launch" in the home FAQ (React and static fallback), the FAQ JSON-LD and `llms.txt` / `llms-full.txt` (`website/vite.config.ts`). **If the base price changes, update all four places.**

## TestFlight testers (2026-12-12)

- Invited a new tester (Nitsan) to the App Store Connect team as **Developer**, with access to the KidoCoach app only and no device provisioning. The invitation expires on **2026-12-15**. Internal testers must be team members, so Apple refuses to add them to the internal group **"KidoCoach testers"** (every build) until they accept. Add them there once they do.
- Meanwhile they were added to the **"External Testers"** group. Its only build (6) had expired, so build **16** was added to the group and submitted for Beta App Review (state `WAITING_FOR_REVIEW`). TestFlight emails external testers once the review passes.
