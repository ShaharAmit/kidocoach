import fs from 'node:fs';
import path from 'node:path';
import { createServer, defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { GUIDE_FAQS, type GuideVariant } from './src/content/guideFaqs';

const SITE_URL = 'https://kidocoach.app';
// Public IndexNow key (Bing, Yandex, Naver, Seznam). It must be served at /<key>.txt.
const INDEXNOW_KEY = 'c19e05475e55128f5fb9d2e68a194ce4';
const INDEXED_ROUTES = [
  '/',
  '/morning-routine-for-kids',
  '/bedtime-routine-for-kids',
  '/visual-routine-schedule-for-kids',
  '/profile',
  '/terms',
  '/privacy',
];

type PrerenderedRoute = {
  path: string;
  fileName: string;
  title: string;
  description: string;
  /** Hand-written body; without it the page's React component is rendered (src/prerender.tsx). */
  bodyHtml?: string;
  guide?: GuideVariant;
};

const PRERENDERED_ROUTES: PrerenderedRoute[] = [
  {
    path: '/terms',
    fileName: 'terms/index.html',
    title: 'Terms and Conditions | Kidocoach',
    description:
      'Read the Terms and Conditions for Kidocoach, covering our daily routine app for kids, website, Early Access list, subscription prices, and refunds.',
  },
  {
    path: '/privacy',
    fileName: 'privacy/index.html',
    title: 'Privacy Policy | Kidocoach',
    description:
      'Read the Kidocoach Privacy Policy to learn how we protect parent and family data, handle subscriptions, and respect your privacy choices.',
  },
  {
    // The sign-in app replaces this on load; crawlers and agents get a real page instead of the home HTML.
    path: '/profile',
    fileName: 'profile/index.html',
    title: 'Parent Profile & Routine Setup | Kidocoach',
    description:
      'Sign in or create your Kidocoach parent account to customize your child’s morning and bedtime routines on iPhone, iPad, Android and the web.',
    bodyHtml: `
      <main style="max-width: 920px; margin: 0 auto; padding: 72px 24px 48px; color: #173d4b; font-family: Nunito, Avenir Next, sans-serif;">
        <h1>Parent Profile &amp; Routine Setup</h1>
        <p>Sign in with Apple, Google or email to manage your Kidocoach parent account. The same account works on iPhone, iPad, Android and the web.</p>
        <p><strong>Launching soon:</strong> <a href="https://kidocoach.app/#early-access">join Early Access</a> to get launch updates and the Founder&rsquo;s Pass discount.</p>
        <h2>What you can do here</h2>
        <ul>
          <li><strong>Set up your child's routine:</strong> answer the 2-minute, 7-step questionnaire (name, age, wake-up time, bedtime and where mornings get stuck) and Kidocoach builds a morning and bedtime routine.</li>
          <li><strong>Pricing:</strong> we&rsquo;re in pre-launch, so subscriptions aren&rsquo;t available yet. At launch, plans will be $49.99 per year or $24.99 every 3 months (US prices; local prices may vary). At launch you subscribe in the iOS or Android app; one subscription covers up to 4 children on every device.</li>
          <li><strong>Manage or cancel:</strong> App Store and Google Play subscriptions are managed in those stores. Cancel anytime and keep access until the end of the paid period.</li>
        </ul>
        <p><a href="https://kidocoach.app/">Learn more about Kidocoach</a> or read our <a href="https://kidocoach.app/privacy">Privacy Policy</a>.</p>
      </main>`,
  },
  {
    path: '/morning-routine-for-kids',
    guide: 'morning',
    fileName: 'morning-routine-for-kids/index.html',
    title: 'Morning Routine App for Kids (Ages 2–12) | Kidocoach',
    description:
      'End morning battles before school with Kidocoach—a playful daily routine app for kids with an animated coach that calls your child by name.',
  },
  {
    path: '/bedtime-routine-for-kids',
    guide: 'bedtime',
    fileName: 'bedtime-routine-for-kids/index.html',
    title: 'Bedtime Routine App for Kids & Calm Evenings | Kidocoach',
    description:
      'Build smoother bedtime routines for kids ages 2–12 with calm voice prompts, step-by-step visual activities, and story-time wind-downs.',
  },
  {
    path: '/visual-routine-schedule-for-kids',
    guide: 'visual',
    fileName: 'visual-routine-schedule-for-kids/index.html',
    title: 'Visual Routine Schedule & Step-by-Step Timer for Kids | Kidocoach',
    description:
      'Help easily distracted and visual-learning kids stay on track with one clear step at a time, personalized voice cues, and Mission Complete rewards.',
  },
];

const LLMS_TXT = `# KidoCoach (kidocoach.app)

> KidoCoach is a daily routine app for kids (ages 2–12) that helps families build calmer mornings, smoother bedtime routines, and independent daily habits using an animated routine coach and personalized voice prompts that speak the child's name.

## Product Overview
- **Product Name:** KidoCoach (Kidocoach)
- **Category:** Kids Daily Routine App / Parenting & Family Habit Tracker (LifestyleApplication)
- **Target Audience:** Parents and families with children ages 2 to 12 (including visual learners and kids who get easily distracted during daily transitions)
- **Platforms:** iOS (iPhone, iPad), Android, and Web account & routine setup at https://kidocoach.app/profile
- **App Languages:** English, Spanish and Hebrew (coach videos, personalized greetings, captions and app text; the website is in English)
- **Family Plan:** Up to 4 children per parent account, each with their own routines, stars and reminders, on one subscription
- **Launch Status:** Preparing for public launch. Parents can join the Early Access list on https://kidocoach.app/ (Join Early Access) for launch updates and the Founder's Pass discount.
- **Pricing:** Pre-launch: subscriptions are not available yet. At launch, plans from $49.99/year or $24.99 every 3 months (US prices; local prices may vary by country and store). Early Access members get an exclusive founder's discount at launch.
- **Website:** https://kidocoach.app/
- **Support Contact:** admin@kidocoach.app
- **Disclaimer:** KidoCoach is a consumer family habit-building and educational routine app, not a medical or clinical device.

## How KidoCoach Works
1. **7-Step Parent Setup (2 Minutes):** Parents configure their child's name, age (2–12), wake-up and bedtime schedule, morning stuck points (getting out of bed, getting dressed, brushing teeth, putting screens away), motivation style, and independence level.
2. **Guided Animated Avatar Coach:** At routine time, a friendly animated avatar calls the child by their actual name using personalized voice audio and demonstrates the current activity step.
3. **One Task at a Time & Mission Complete:** Instead of overwhelming kids with a long checklist, KidoCoach shows one timed visual activity at a time. Children tap the giant "Mission Complete" button to advance and earn stars.
4. **Offline-First Playback:** The mobile app pre-downloads routine video loops and personalized voice tracks to the device so routines start reliably even without Wi-Fi.
5. **Cross-Platform Family Access:** One parent account and subscription unlocks KidoCoach across iOS, Android, and Web.

## Key Pages
- [Home — Daily Routine App for Kids](https://kidocoach.app/): Product overview, welcome coach video, interactive routine preview, features, and FAQ.
- [Morning Routine App for Kids](https://kidocoach.app/morning-routine-for-kids): Step-by-step morning routine guide (wake up, wash face, brush teeth, get dressed, eat breakfast, pack backpack).
- [Bedtime Routine App for Kids](https://kidocoach.app/bedtime-routine-for-kids): Calm evening routine flow (tidy toys, pajamas, brush teeth, bedtime story, sleep).
- [Visual Routine Schedule for Kids](https://kidocoach.app/visual-routine-schedule-for-kids): How single-task visual timers and personalized voice prompts help visual learners and easily distracted children.
- [Parent Profile & Routine Setup](https://kidocoach.app/profile): Parent sign-in and child routine setup (opens to all families at launch; join Early Access first). Subscriptions are bought in the iOS/Android app.
- [Terms and Conditions](https://kidocoach.app/terms): Service terms, Early Access list, subscription prices and refund policy.
- [Privacy Policy](https://kidocoach.app/privacy): Family data privacy, Firebase & Paddle security, and cookie/analytics consent details.
- [Full AI Context (llms-full.txt)](https://kidocoach.app/llms-full.txt): Extended product, FAQ, and policy documentation for AI agents.

## Home Page Videos (Transcripts)
- **Meet Becky (welcome video, 27 s):** "Late for work again because the morning routine fell apart? Bedtime turning into a negotiation? Hi, I'm Becky. We're building a gamified coach that turns your kids' daily routines into fun, independent adventures. We're opening early access soon. Drop your email below to reserve your founder's pass, locking in an exclusive lifetime early adopter discount. Let's get your mornings back."
- **Sample, Jonathan (Morning Wake-Up):** "Good morning, Jonathan! The sun is up, and a brand new adventure is waiting for us!" (https://kidocoach.app/samples/jonathan.mp4)
- **Sample, Maya (Brush Teeth):** "Toothbrush time, Maya! Let's make those teeth sparkle!" (https://kidocoach.app/samples/maya.mp4)
- **Sample, Leo (Get Dressed):** "Let's get dressed, Leo! Time to put on comfy clothes and get ready for an amazing day." (https://kidocoach.app/samples/leo.mp4)
- **Sample, Emma (Bedtime Wind-Down):** "Time to transform for the night, Emma! Let's put on our cozy pajamas." (https://kidocoach.app/samples/emma.mp4)
`;

const LLMS_FULL_TXT = `${LLMS_TXT}
## Frequently Asked Questions (FAQ)

### What is KidoCoach and how does it help with kids' routines?
KidoCoach is a daily routine app for kids (ages 2–12) that replaces parent nagging with a playful animated routine coach. It guides children through sequential morning and bedtime habits—like getting out of bed, getting dressed, brushing teeth, eating breakfast, and putting toys away—using visual avatar loops, personalized voice audio that says your child's name, and a rewarding "Mission Complete" flow.

### What age group is KidoCoach designed for?
KidoCoach is tailored for children ages 2 to 12. During the 7-step setup, the routine adapts to your child's age, natural morning pace (fast and energetic, slow and dreamy, or easily distracted), and how much independence or step-by-step support they need.

### How does KidoCoach help kids who get easily distracted or overwhelmed?
Instead of overwhelming kids with a long checklist, KidoCoach presents one visual, timed activity at a time with encouraging voice cues and immediate positive feedback, making transitions easier for slow, dreamy, or easily distracted mornings. KidoCoach is an educational habit-building tool for families, not a medical or clinical device.

### Which platforms does KidoCoach support?
KidoCoach is available for iOS (iPhone and iPad) and Android, with a parent account you can also open on the web at https://kidocoach.app/profile. At launch you subscribe in the app through the App Store or Google Play. One parent subscription unlocks the app across all of your family's devices.

### How do I get started or join Early Access?
KidoCoach is preparing for its public launch. Click Join Early Access on https://kidocoach.app/ and enter your email to reserve your Founder's Pass. We'll email launch updates and let you know as soon as you can download the app and set up your child's routine.

### How much does KidoCoach cost?
KidoCoach is in pre-launch, so subscriptions aren't available yet. At launch, plans will be $49.99 per year or $24.99 every 3 months (US prices; local prices may vary by country and store). One subscription covers up to 4 children on iOS, Android, and Web. Early Access members get an exclusive founder's discount at launch.

### How is family privacy handled?
KidoCoach does not sell, rent, or trade parent email addresses or family data. Analytics are strictly opt-in (and respect Global Privacy Control signals), and analytics never record a child's name, birth date, or gender. In-app purchases are processed by the App Store and Google Play; web payments, once available, are processed securely by Paddle as merchant of record.
`;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// The home graph's FAQPage only matches the home page's visible FAQ, so other pages get
// their own FAQPage (guides) or none (legal pages).
function routeJsonLd(json: string, route: PrerenderedRoute, canonicalUrl: string): string {
  const data = JSON.parse(json) as { '@graph': Array<Record<string, unknown>> };
  data['@graph'] = data['@graph'].filter((node) => node['@type'] !== 'FAQPage');
  if (route.guide) {
    data['@graph'].push({
      '@type': 'FAQPage',
      '@id': `${canonicalUrl}#faq`,
      mainEntity: GUIDE_FAQS[route.guide].map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    });
  }
  return JSON.stringify(data, null, 2).replace(/</g, '\\u003c');
}

function buildRouteHtml(baseHtml: string, route: PrerenderedRoute, bodyHtml: string): string {
  const canonicalUrl = `${SITE_URL}${route.path}`;
  return baseHtml
    // The home videos aren't on the guide pages, so their VideoObjects don't belong there.
    .replace(/\s*<script type="application\/ld\+json" id="ld-home-videos">[\s\S]*?<\/script>/, '')
    .replace(
      /(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/,
      (_match, open: string, json: string, close: string) =>
        `${open}\n${routeJsonLd(json, route, canonicalUrl)}\n    ${close}`
    )
    .replace(/\s*<link rel="preload"[^>]*data-home-only[^>]*>/g, '')
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${route.title}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
      `<meta name="description" content="${route.description}" />`
    )
    .replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/>/,
      `<link rel="canonical" href="${canonicalUrl}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/,
      `<meta property="og:title" content="${route.title}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/,
      `<meta property="og:description" content="${route.description}" />`
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/>/,
      `<meta property="og:url" content="${canonicalUrl}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/,
      `<meta name="twitter:title" content="${route.title}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/,
      `<meta name="twitter:description" content="${route.description}" />`
    )
    .replace(
      /<div id="root">[\s\S]*?<\/div>/,
      () => `<div id="root">${bodyHtml}\n    </div>`
    );
}

function buildNotFoundHtml(baseHtml: string): string {
  return baseHtml
    .replace(/\s*<script type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/g, '')
    .replace(/\s*<link\s+rel="canonical"\s+href="[^"]*"\s*\/>/, '')
    .replace(/\s*<link rel="preload"[^>]*data-home-only[^>]*>/g, '')
    .replace(/<meta\s+name="robots"\s+content="[^"]*"\s*\/>/, '<meta name="robots" content="noindex" />')
    .replace(/<title>[\s\S]*?<\/title>/, '<title>Page not found | Kidocoach</title>')
    .replace(
      /<div id="root">[\s\S]*?<\/div>/,
      '<div id="root"><main><h1>Page not found</h1><p><a href="/">Go to the Kidocoach home page</a></p></main>\n    </div>'
    );
}

// Loads src/prerender.tsx through Vite's SSR loader, so pages render with the same JSX/TS setup as the app.
async function loadPageRenderer(): Promise<{ render: (path: string) => string | null; close: () => Promise<void> }> {
  const server = await createServer({
    configFile: false,
    plugins: [react()],
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });
  const mod = (await server.ssrLoadModule('/src/prerender.tsx')) as { renderPage: (path: string) => string | null };
  return { render: mod.renderPage, close: () => server.close() };
}

function createSeoFilesPlugin(): Plugin {
  return {
    name: 'create-seo-files',
    apply: 'build' as const,
    generateBundle() {
      const now = new Date().toISOString();
      const urls = INDEXED_ROUTES.map((route) => {
        const loc = route === '/' ? `${SITE_URL}/` : `${SITE_URL}${route}`;
        return [
          '  <url>',
          `    <loc>${loc}</loc>`,
          `    <lastmod>${now}</lastmod>`,
          '    <changefreq>weekly</changefreq>',
          route === '/' ? '    <priority>1.0</priority>' : '    <priority>0.7</priority>',
          '  </url>',
        ].join('\n');
      }).join('\n');

      const sitemap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        urls,
        '</urlset>',
      ].join('\n');

      const robots = [
        'User-agent: *',
        'Allow: /',
        'Disallow: /email-preferences',
        '',
        'User-agent: OAI-SearchBot',
        'Allow: /',
        '',
        'User-agent: ChatGPT-User',
        'Allow: /',
        '',
        'User-agent: PerplexityBot',
        'Allow: /',
        '',
        'User-agent: ClaudeBot',
        'Allow: /',
        '',
        'User-agent: Google-Extended',
        'Allow: /',
        '',
        'User-agent: Applebot-Extended',
        'Allow: /',
        '',
        `Sitemap: ${SITE_URL}/sitemap.xml`,
      ].join('\n');

      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: sitemap,
      });

      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: robots,
      });

      this.emitFile({
        type: 'asset',
        fileName: `${INDEXNOW_KEY}.txt`,
        source: INDEXNOW_KEY,
      });


      this.emitFile({
        type: 'asset',
        fileName: 'llms.txt',
        source: LLMS_TXT,
      });

      this.emitFile({
        type: 'asset',
        fileName: 'llms-full.txt',
        source: LLMS_FULL_TXT,
      });
    },
    async writeBundle(options) {
      const outDir = options.dir ?? path.resolve(process.cwd(), 'dist');
      const indexHtmlPath = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexHtmlPath)) return;
      const baseHtml = fs.readFileSync(indexHtmlPath, 'utf8');
      const renderPage = await loadPageRenderer();
      try {
        for (const route of PRERENDERED_ROUTES) {
          const bodyHtml = route.bodyHtml ?? renderPage.render(route.path);
          if (!bodyHtml) throw new Error(`No prerendered HTML for ${route.path}`);
          const targetPath = path.join(outDir, route.fileName);
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, buildRouteHtml(baseHtml, route, bodyHtml), 'utf8');
        }
      } finally {
        await renderPage.close();
      }
      // Firebase Hosting serves 404.html with a real 404 status for URLs that aren't pages or app routes.
      fs.writeFileSync(path.join(outDir, '404.html'), buildNotFoundHtml(baseHtml), 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), createSeoFilesPlugin()],
});
