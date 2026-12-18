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
- [x] 2026-12-18 **Google Search Console** (domain property `kidocoach.app`, DNS-verified): sitemap submitted and indexing requested. Check that Sitemaps shows "Success" (1–3 days). Request indexing again only for pages whose main content changes. Optional: import into Bing Webmaster Tools.
- [ ] **Re-ping search engines after content changes**: IndexNow (Bing, Yandex, Naver, Seznam) uses the public key `INDEXNOW_KEY` in `website/vite.config.ts`, served at `/<key>.txt`. After a deploy, POST the changed URLs to `https://api.indexnow.org/indexnow` with `{host, key, keyLocation, urlList}`. Submitted 2026-12-18 (all 7 pages, twice); ping again after the pre-launch copy changes below (commits 02e8276…39c4ac0).
- [ ] **Launch day: remove the pre-launch wording and open sales.** The site says it's in pre-launch, subscriptions aren't available yet, and web checkout and the apps open at launch. At launch:
  - set `WEB_PAYMENTS_PUBLIC = true` (`website/src/pages/Profile.tsx`)
  - remove the "in pre-launch" sentences from Terms (`website/src/pages/Terms.tsx`, Service + Pricing; bump "Last updated"), the Home FAQ (`website/src/pages/Home.tsx`), `website/index.html` (FAQ JSON-LD + noscript), `llms.txt` / `llms-full.txt` and the `/profile` prerender (`website/vite.config.ts`)
  - in the JSON-LD offers, change `availability` from `PreOrder` to `InStock` (optionally point `url` back to `/profile`)
  - optionally point the "Join Early Access" CTAs (header, hero, routine preview, guide pages; all go to `/#early-access`) back to sign-up/subscribe
  - then deploy, run Lighthouse and ping IndexNow
- [ ] **Real-device website test on iPhone (Safari).** Android passed 2026-12-18 (see Done). To test the iPhone:
  1. On the iPhone (Shahar-iPhone, UDID `00008150-000C4C1C0293401C`): Settings → Apps → Safari → Advanced → turn on **Web Inspector** and **Remote Automation**. Keep it unlocked and connected by USB (or on the same Wi-Fi).
  2. Run `safaridriver -p 4444`, then create a session with `{"platformName":"iOS","browserName":"Safari","safari:deviceUDID":"<udid>"}`. Without the step-1 settings it fails with "Web Inspector is not enabled on device".
  3. Run the same checks as on Android: all 7 pages' LCP/CLS and no sideways scrolling, every Join Early Access CTA opens the form, invalid email blocked, a real submit with `shahar.amit111@gmail.com` (expect "already on the early access list"), the 404 page, no console errors. Also check the hero video tap-to-play and the safe-area insets.

### Not blocking

- Activity media: Spanish and Hebrew are 16/16 complete. English is published for all 16 activities, but 12 archive folders lack the TTS WAV and `player.html` (`kidocoach-assets/routines/STATUS.md`, generated 2026-12-01). The app is unaffected.

## Done (verified in the docs)

Owner name in the privacy policy, postal address for marketing emails, Google Cloud / GA4 / Paddle / RevenueCat data processing terms, GA4 retention / signals / sharing settings, GA4 custom dimensions, BigQuery link, automatic analytics deletion, RevenueCat secret key with customer write, website with no third-party requests before consent, an app build with the current profile shape, Firestore backups (35 days), App Store privacy labels and privacy policy URL.

2026-12-18 website speed and search: Lighthouse mobile 39 → 98–99 (main content at 2.2 s, was 10.5 s; page 0.8 MB, was 13 MB), SEO 100. Unknown URLs return a real 404 page. The page, JSON-LD and `llms.txt` mention 4 children and English/Spanish/Hebrew (commits e929636, 3b6947d).

2026-12-18 prices: the US base price is the same on all three channels: App Store, Google Play and web (Paddle). Yearly is $49.99 and 3 months is $24.99. Other countries differ because each store converts on its own (e.g. App Store €59.99 / £49.99 / ₪149.90 yearly, Play €54.99 / £46.49 / ₪149.90). The web charges USD everywhere, and Paddle adds tax by location. The website now shows "Plans from $49.99/year or $24.99 every 3 months (US prices; local prices may vary). Early Access members get an exclusive founder's discount at launch" in the home FAQ (React and static fallback), the FAQ JSON-LD and `llms.txt` / `llms-full.txt` (`website/vite.config.ts`). **If the base price changes, update all four places.**

2026-12-18 website pre-launch and search (commits c7ecce5 → 39c4ac0, all deployed):
- per-page FAQ JSON-LD, with the guide FAQs in static HTML for AI crawlers, and the IndexNow key
- Terms, Privacy and the guide pages are prerendered from React at build time (`website/src/prerender.tsx`)
- Terms rewritten for pre-launch (prices listed, not for sale yet)
- every sign-up CTA → Join Early Access (`/#early-access` opens the modal)
- the site states pre-launch / no payments yet; web and in-app subscriptions open at launch
- the `/profile` footer layout shift and the cut-off mobile hero text were fixed

Results:
- Lighthouse, live, mobile + desktop, 7 pages: 99–100 in every category (including agentic browsing)
- schema.org validator: 0 errors
- Playwright E2E (emulated Pixel 7, iPhone 15 WebKit, desktop) passes
- **Real Android** (Mi 9, Chrome 159, via `adb forward tcp:9222 localabstract:chrome_devtools_remote` + Playwright `connectOverCDP`): every page loads its main content in 0.26–0.61 s with CLS 0 and no overflow. All CTAs and the form work, and a real submit of `shahar.amit111@gmail.com` returned `exists`.

Prices: app prices come from RevenueCat offerings (the `FALLBACK_*` values in `app/paywall.tsx` are used only if they fail to load). Web checkout prices come live from Paddle (`loadPlans()` in `functions/src/billing.ts`). Only the marketing text and the JSON-LD prices are static.

## TestFlight testers (2026-12-12)

- Invited a new tester (Nitsan) to the App Store Connect team as **Developer**, with access to the KidoCoach app only and no device provisioning. The invitation expires on **2026-12-15**. Internal testers must be team members, so Apple refuses to add them to the internal group **"KidoCoach testers"** (every build) until they accept. Add them there once they do.
- Meanwhile they were added to the **"External Testers"** group. Its only build (6) had expired, so build **16** was added to the group and submitted for Beta App Review (state `WAITING_FOR_REVIEW`). TestFlight emails external testers once the review passes.
