import { useLocation } from 'react-router-dom';
import { usePartnerProgramOpen } from '../hooks/usePartnerProgramOpen';
import PageShell from '../components/PageShell';
import '../styles/legal.css';

export default function TermsPage() {
  const programOpen = usePartnerProgramOpen() === true;
  const { hash } = useLocation();
  // Partner terms are shown while the program is public, or when opened from the partner page.
  const showPartnerTerms = programOpen || hash === '#partners';
  return (
    <PageShell width="legal">
      <article className="card legal-card">
        <h1>Terms and Conditions</h1>
        <p className="meta">Kidocoach | Last updated: December 18, 2026</p>

        <p>
          Welcome to Kidocoach! These terms cover the Kidocoach app, our website, the Early Access list, and subscriptions.
        </p>

        <section>
          <h2>1. The Service</h2>
          <p>
            Kidocoach is a daily routine app for kids on iPhone, iPad and Android, with an
            account and subscriptions you can manage on this website. We are preparing for our public
            launch. Until then, you can join the Early Access list to receive launch updates and the
            Founder&apos;s Pass offer. Joining the list does not create an account or a subscription.
          </p>
        </section>

        <section>
          <h2>2. Communication</h2>
          <p>
            By submitting your email to the Early Access list, or by ticking the launch-emails box in your
            Profile, you agree to receive promotional and informational emails from Kidocoach about our
            launch and the Founder&apos;s Pass offer. Creating an account alone does not sign you up. You can
            withdraw this consent at any time by clicking &quot;Unsubscribe&quot; in our emails or by unticking
            the box in your Profile.
          </p>
        </section>

        <section>
          <h2>3. App Features and Pricing</h2>
          <p>
            Kidocoach is in pre-launch, and subscriptions are not available for purchase yet. At launch,
            plans will be $49.99 per year or $24.99 every 3 months (US prices; local prices and taxes may
            vary). The price and renewal terms shown at checkout apply. We may add, change or remove
            features over time.
          </p>
        </section>

        <section>
          <h2>Subscriptions and Promotions</h2>
          <ul>
            <li>
              <strong>Buyer and seller:</strong> web subscriptions are bought by a parent or guardian. Our
              order process is conducted by our online reseller Paddle.com, which is the merchant of record for web
              orders and handles customer service inquiries and returns for them.
            </li>
            <li>
              <strong>Price and renewal:</strong> the checkout displays the price, billing interval, applicable
              taxes, trial or discount terms, and renewal terms before payment. Recurring subscriptions renew
              until cancelled.
            </li>
            <li>
              <strong>Managing or cancelling:</strong> use the Paddle customer portal linked from your
              profile page for web subscriptions; Apple and Google purchases are managed in their stores.
            </li>
            <li>
              <strong>Refunds:</strong> subject to the applicable provider rules and your statutory rights (see
              Refund Policy below).
            </li>
            <li>
              <strong>One account, every device:</strong> subscription access follows your parent account, not
              your device. Use the same sign-in method on web and mobile.
            </li>
            <li>
              <strong>Coupons and discounts:</strong> web coupon codes apply only to eligible web purchases.
              Discount eligibility and duration are shown at checkout; a discount may replace a trial or
              introductory offer. Affiliate links do not guarantee a discount.
            </li>
          </ul>
        </section>

        <section id="refunds">
          <h2>Refund Policy</h2>
          <ul>
            <li>
              Web subscriptions are sold by Paddle.com, our merchant of record, and refunds follow the{' '}
              <a href="https://www.paddle.com/legal/refund-policy" target="_blank" rel="noopener noreferrer">Paddle Refund Policy</a>.
            </li>
            <li>
              You can request a refund within 14 days of a payment through{' '}
              <a href="https://paddle.net" target="_blank" rel="noopener noreferrer">paddle.net</a> or the Paddle
              customer portal linked from your profile page, or ask us at support@kidocoach.app. Approved
              refunds go back to the original payment method.
            </li>
            <li>
              Cancelling stops future renewals; access continues until the end of the period you paid for.
              This does not limit any statutory right you have to withdraw from the purchase.
            </li>
            <li>
              Purchases made through the App Store or Google Play are refunded by Apple or Google under their
              own policies.
            </li>
          </ul>
        </section>

        {showPartnerTerms && <section id="partners">
          <h2>Partner Program</h2>
          <ul>
            <li>
              <strong>Who can join:</strong> anyone 18 or older who has access to the partner program may join
              it at kidocoach.app/partners with their own account. We may open the program publicly, limit it
              to invited partners, or close it to new partners at any time.
            </li>
            <li>
              <strong>Commission:</strong> partners earn the commission shown on their dashboard (currently 15%
              of the price paid before tax, after discounts) on web subscriptions bought on kidocoach.app by
              families who first arrived through their link, for up to 12 months after that family&apos;s first
              payment. App Store and Google Play purchases are not eligible.
            </li>
            <li>
              <strong>Crediting:</strong> a family is credited to the first partner link it used within 60 days.
              Visitors who don&apos;t click &quot;Accept&quot; on our privacy banner (or whose browser sends a
              Global Privacy Control signal) are credited only if they sign in during the visit that used the link.
            </li>
            <li>
              <strong>Holds and reversals:</strong> commissions are held for 30 days. Refunds and chargebacks
              reverse them; if the commission was already paid, the amount is deducted from the next payout.
            </li>
            <li>
              <strong>Payouts:</strong> approved commissions are paid monthly through Wise or PayPal to the
              payout email chosen on the dashboard. The partner is responsible for claiming
              the payment, keeping these details current, and any fees or taxes on their side.
            </li>
            <li>
              <strong>Not allowed:</strong> self-referrals, buying through your own link, spam, misleading
              claims, paid search ads on the Kidocoach name, and impersonating Kidocoach. We may pause a partner
              account and withhold unpaid commissions for violations.
            </li>
            <li>We may change these terms for future sales with notice.</li>
          </ul>
        </section>}

        <section>
          <h2>4. Disclaimer of Warranties</h2>
          <p>
            The app, the website and the Early Access list are provided &quot;as is.&quot; We work hard to keep
            Kidocoach reliable, but we cannot guarantee uninterrupted service or a specific launch date.
            We will announce the launch by email to Early Access members.
          </p>
        </section>

        <section id="who-we-are">
          <h2>5. Who We Are</h2>
          <p>
            Kidocoach is operated by Liron David (TipYourTone), a sole proprietor located in Kibbutz Yiron,
            Israel. Contact: support@kidocoach.app. These terms are governed by the laws of Israel.
          </p>
        </section>
      </article>
    </PageShell>
  );
}
