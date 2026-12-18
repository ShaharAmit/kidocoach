import { Link } from 'react-router-dom';
import { openPrivacyChoices } from '../services/analytics';
import PageShell from '../components/PageShell';
import '../styles/legal.css';

export default function PrivacyPage() {
  return (
    <PageShell width="legal">
      <article className="card legal-card">
        <h1>Privacy Policy</h1>
        <p className="meta">Kidocoach | Last updated: December 18, 2026</p>

        <p>
          This policy covers the Kidocoach app (iPhone, iPad and Android) and this website, run by
          TipYourTone (see Contact Us).
        </p>

        <section>
          <h2>1. What Information We Collect</h2>
          <ul>
            <li>
              <strong>Your email</strong>, when you join the Early Access list or create a parent account.
              Parent sign-in is handled by Firebase Authentication; if you sign in with Apple or Google, they
              share your email with us.
            </li>
            <li>
              <strong>Subscription records:</strong> account identifiers, subscription status, and transaction
              records. Payment details are handled by Paddle, our merchant of record, and never stored by us.
            </li>
            <li>
              <strong>Your child&apos;s information</strong>, which you, the parent, give us when you set up
              Kidocoach in the app or on this website: first name, date of birth (or age), your questionnaire
              answers, wake-up and bedtime, and the activities in the routine. The app also records stars and
              completed routines.
            </li>
          </ul>
          <p>
            We keep your child&apos;s information in your account and on your device only to build and
            personalize your child&apos;s routines; we never use it for advertising or share it with partners.
            To create the coach&apos;s spoken greetings, only the first name is sent to Google&apos;s
            text-to-speech service. Children don&apos;t create accounts or give us information themselves.
            Deleting your account (in the app&apos;s Profile screen, or by emailing us) permanently deletes
            this information.
          </p>
          <p>
            You need to give us an email (or sign in with Apple or Google) and your child&apos;s first name and
            age to use Kidocoach, because the app is built around them. Everything else, like launch emails
            and analytics, is optional.
          </p>
        </section>

        <section>
          <h2>2. How We Use Your Information</h2>
          <ul>
            <li>
              <strong>Account and subscription:</strong> to provide access across your devices and help
              manage purchases.
            </li>
            <li>
              <strong>Launch emails:</strong> if you join the Early Access list, or tick the launch-emails box
              in your website Profile, we use your email for launch updates and the Founder&apos;s Pass
              (launch-rate) offer, based on your consent, and keep a record of when and where you agreed.
              Creating an account alone does not sign you up. You can unsubscribe at any time with the link
              in every email or by unticking the box in your Profile; deleting your account unsubscribes you
              too. When you unsubscribe, we delete your address and keep only a one-way code of it so it
              isn&apos;t added again by mistake.
            </li>
            <li>
              <strong>Coupon links</strong> save the promotion code you clicked in your browser for up to 30
              days, so the discount can be applied at checkout.
            </li>
            <li>
              <strong>Partner (affiliate) links:</strong> we keep the partner code and link it to your account
              if you sign in during that visit, so the partner can be credited if you subscribe on the
              website. Only if you click &quot;Accept&quot; (see Analytics and Cookies) do we also save the
              partner code in your browser for up to 60 days, so the partner is credited if you come back
              later; otherwise it is forgotten when you leave the page. Partners see only counts, sale
              amounts, dates and commission totals, never your name, email, or payment details.
            </li>
            <li>
              <strong>Partner program:</strong> if you join it, we keep your partner name, account email,
              payout method and email, daily link click counts, and commission and payout records to run the
              program and for accounting.
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Data Sharing and Security</h2>
          <p>
            We do not sell, rent, or trade your email address to anyone. Period. We share data only with the
            providers that run the service:
          </p>
          <ul>
            <li>
              <strong>Google Firebase and Google Cloud:</strong> secure, industry-standard storage, and the
              spoken greetings.
            </li>
            <li><strong>Paddle:</strong> processes web payments as merchant of record.</li>
            <li><strong>RevenueCat:</strong> manages subscription access across web, Apple, and Android.</li>
            <li>
              <strong>Wise or PayPal:</strong> only for partners, to send commission payouts to the payout
              email you choose.
            </li>
          </ul>
          <p>
            Purchases in the App Store or Google Play are handled by Apple or Google under their own privacy
            policies.
          </p>
          <p>
            <strong>International transfers.</strong> Our servers and most of these providers are located in the
            United States (Paddle is in the United Kingdom), so your information is transferred to and stored there. For people in the
            EU/EEA, UK and Switzerland, these transfers rely on the EU-U.S. Data Privacy Framework (and its
            UK and Swiss extensions) where the provider is certified, and on the European Commission&apos;s
            Standard Contractual Clauses in our data processing terms with each provider. You can ask for a
            copy of these safeguards at privacy@kidocoach.app.
          </p>
        </section>

        <section id="analytics">
          <h2>4. Analytics and Cookies</h2>
          <p>
            Only if you click &quot;Accept&quot; do we use Google Analytics for Firebase to understand how
            parents find and use this website:
          </p>
          <ul>
            <li>
              <strong>What we record:</strong> pages viewed, how you arrived (for example a partner, coupon or
              campaign link and the referring website&apos;s name), sign-up and sign-in method, progress through
              the setup questionnaire, and checkout steps. For the questionnaire we record only answer
              categories and an age range, never your child&apos;s name or birth date.
            </li>
            <li>
              <strong>Your account:</strong> when you are signed in, events are linked to your account&apos;s
              internal ID (never your email) so we can measure our sign-up and setup funnel.
            </li>
            <li>
              <strong>Cookies:</strong> Google Analytics sets first-party cookies (names starting with _ga).
            </li>
            <li>
              <strong>No advertising:</strong> Google processes this data for us as our service provider; we
              do not use it for advertising, we turn off Google signals and ad personalization, and we do not
              sell or share it for cross-context behavioral advertising.
            </li>
            <li>
              <strong>Retention:</strong> up to 2 months in Google Analytics and up to 3 months in our
              analytics database.
            </li>
            <li>
              <strong>Partner links:</strong> the same choice lets us remember a partner link in your browser
              for up to 60 days (see How We Use Your Information).
            </li>
          </ul>
          <p>
            If you do nothing or click &quot;Reject&quot;, no analytics script is loaded, nothing is sent, and
            no partner code is saved on your device. We also treat a Global Privacy Control signal from your
            browser as a rejection. You can change your choice at any time:{' '}
            <button type="button" className="privacy-choices" onClick={openPrivacyChoices}>Privacy choices</button>.
          </p>
        </section>

        <section>
          <h2>5. Why We Use Your Information</h2>
          <p>We use your information only for these reasons:</p>
          <ul>
            <li>
              <strong>To run Kidocoach for you:</strong> your account, your child&apos;s profile and routines,
              the spoken greetings, your subscription and, if you join, the partner program.
            </li>
            <li>
              <strong>Because you said yes:</strong> analytics, remembering a partner link on your device, and
              launch emails. You can change your mind at any time.
            </li>
            <li>
              <strong>Because the law requires it:</strong> payment, commission and payout records for tax and
              accounting.
            </li>
            <li>
              <strong>To keep Kidocoach safe:</strong> limited technical logs that help us prevent abuse.
            </li>
          </ul>
          <p>
            No important decisions about you are made automatically. The routine we suggest from your
            questionnaire answers is just a starting point you can change.
          </p>
        </section>

        <section>
          <h2>6. Data Retention</h2>
          <ul>
            <li>
              <strong>Account, child profile, routine and parent lock information, and the subscription record
              at RevenueCat:</strong> until you delete your account.
            </li>
            <li><strong>Spoken greetings:</strong> deleted after a year without use.</li>
            <li><strong>Early Access email:</strong> until you unsubscribe (then only a one-way code of it).</li>
            <li>
              <strong>Analytics:</strong> up to 2 months in Google Analytics and up to 3 months in our
              analytics database.
            </li>
            <li>
              <strong>Codes saved in your browser:</strong> coupon codes up to 30 days; partner codes up to
              60 days.
            </li>
            <li>
              <strong>Payment, commission and payout records:</strong> as long as tax and accounting laws
              require (deleting your account cancels any web subscription; Paddle, as merchant of record,
              keeps its own payment records under its tax obligations).
            </li>
            <li><strong>Security logs and payment-notification records:</strong> up to 90 days.</li>
            <li><strong>Backups:</strong> deleted information is removed from our backups within 35 days.</li>
          </ul>
        </section>

        <section>
          <h2>7. For Kids</h2>
          <p>
            Hi! Kidocoach helps you with your morning and bedtime routines. Your grown-up told us your first
            name so the coach can say hello to you. We only use it for that. We don&apos;t show you ads, and
            we never sell your name. If you have a question, ask your grown-up to email us.
          </p>
        </section>

        <section>
          <h2>8. Your Rights</h2>
          <p>You&apos;re in control of your information. You can ask us to:</p>
          <ul>
            <li>show you your information or send you a copy;</li>
            <li>correct it;</li>
            <li>delete it;</li>
            <li>stop or limit how we use it.</li>
          </ul>
          <p>
            You can also withdraw your consent or unsubscribe from our emails at any time (every email has an
            &quot;Unsubscribe&quot; link). To make a request, just email privacy@kidocoach.app. Asking never
            affects how we treat you. If you&apos;re not happy with our answer, you can contact your local data
            protection authority. We never sell your personal information.
          </p>
          <p id="delete-account">
            <strong>Deleting your account:</strong> in the app, open Profile (behind the parent lock) and tap
            Delete account. Or email privacy@kidocoach.app from your account&apos;s email and we&apos;ll delete
            it within 30 days. This deletes your child profile, routines, stars, trophies, sign-in account and
            the website analytics linked to your account, and cancels any web subscription. App Store and
            Google Play subscriptions are cancelled in the store. Payment records are kept only as tax law requires (see section 6).
          </p>
        </section>

        <section>
          <h2>9. Changes to This Policy</h2>
          <p>
            If we change this policy, we&apos;ll update the date at the top. For important changes, we&apos;ll
            tell you in the app or by email first, and ask for your consent again where the law requires it.
          </p>
        </section>

        <section>
          <h2>10. Contact Us</h2>
          <p>
            Kidocoach is run by Liron David (TipYourTone), a sole proprietor in Kibbutz Yiron, Israel, who is
            responsible for your information (the &quot;controller&quot;). If you have any questions about this
            policy, email us at privacy@kidocoach.app.
          </p>
        </section>
      </article>
    </PageShell>
  );
}
