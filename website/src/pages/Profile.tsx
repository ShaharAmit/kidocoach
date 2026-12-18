import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { auth } from '../services/firebase';
import {
  formatMonthlyPrice, formatPlanPrice, loadBilling, planMajorAmount, planMonthlyAmount, planPeriodLabel,
  planRenewalTerms, planSavings, openBillingPortal, startCheckout, storeLabel,
  syncPurchases,
  type WebAccess, type WebPlan,
} from '../services/billing';
import { parseCampaign, readCampaign } from '../services/campaign';
import { loadChildProfile } from '../services/registration';
import RegistrationQuestionnaire from '../components/RegistrationQuestionnaire';
import SignInCard from '../components/SignInCard';
import LaunchEmailOptIn from '../components/LaunchEmailOptIn';
import PartnerPanel from '../components/PartnerPanel';
import PageShell from '../components/PageShell';
import { AccountBar, Button, Card, Field, Loading, Notice, PageHead, type NoticeTone } from '../components/ui';
import { claimSavedReferral, readReferral } from '../services/referral';
import { getAuthErrorMessage } from '../services/accountAuth';
import { identifyUser, setAnalyticsUserProperties, trackEvent } from '../services/analytics';
import type { ChildProfile } from '../../../types';
import '../styles/subscribe.css';

// Web checkout is hidden for now; flip to true to show the subscription/payment card to everyone.
const WEB_PAYMENTS_PUBLIC = false;
// Internal tests only: in a dev build (`npm run dev`), `/profile?checkout=preview` shows it for the
// rest of the browser tab. Production builds strip this, so the public site never shows checkout.
const SHOW_WEB_PAYMENTS = WEB_PAYMENTS_PUBLIC || (import.meta.env.DEV && hasCheckoutPreview());

function hasCheckoutPreview(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (new URLSearchParams(window.location.search).get('checkout') === 'preview') {
      window.sessionStorage.setItem('checkout_preview', '1');
    }
    return window.sessionStorage.getItem('checkout_preview') === '1';
  } catch {
    return false;
  }
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Plain-language renewal state for the active subscription (null when unknown or lifetime). */
function renewalLine(access: WebAccess): string | null {
  if (!access.expiresAt) return null;
  if (access.willRenew === true) return `Renews automatically on ${formatDate(access.expiresAt)}.`;
  if (access.willRenew === false) return `Auto-renewal is off. Your access ends on ${formatDate(access.expiresAt)}.`;
  return `Current period ends on ${formatDate(access.expiresAt)}.`;
}

function renewalCadence(plan: WebPlan): string {
  if (plan.interval === 'year' && plan.intervalCount === 1) return 'every year';
  if (plan.interval === 'month' && plan.intervalCount === 1) return 'every month';
  return `every ${plan.intervalCount} ${plan.interval}s`;
}

function messageFor(error: unknown): string {
  const authMessage = getAuthErrorMessage(error);
  if (authMessage) return authMessage;
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export default function ProfilePage() {
  const location = useLocation();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [discount, setDiscount] = useState(() => readCampaign()?.discountCode ?? '');
  const [access, setAccess] = useState<WebAccess | null>(null);
  const [plans, setPlans] = useState<WebPlan[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: NoticeTone } | null>(null);
  const refreshVersion = useRef(0);
  const actionInFlight = useRef(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profile, setProfile] = useState<ChildProfile | null>(null);
  const [accountError, setAccountError] = useState('');
  const [accountRevision, setAccountRevision] = useState(0);
  const [selectedPriceId, setSelectedPriceId] = useState<string | null>(null);
  const [showCoupon, setShowCoupon] = useState(false);

  useEffect(() => {
    if (!user || user.isAnonymous) return;
    let cancelled = false;
    loadChildProfile(user.uid).then((child) => {
      if (cancelled || auth.currentUser?.uid !== user.uid) return;
      setProfile(child);
      setProfileLoaded(true);
      setAnalyticsUserProperties({ has_child_profile: child ? 'yes' : 'no' });
    }).catch((failure: unknown) => {
      console.warn('[Profile] Could not load account:', failure);
      if (!cancelled) setAccountError('Could not load your profile. Check your connection and try again.');
    });
    return () => { cancelled = true; };
  }, [user, accountRevision]);

  useEffect(() => {
    try {
      setDiscount(parseCampaign(location.search)?.discountCode ?? readCampaign()?.discountCode ?? '');
    } catch (error) {
      setMessage({ text: messageFor(error), tone: 'error' });
    }
  }, [location.search]);

  useEffect(() => onAuthStateChanged(auth, (next) => {
    refreshVersion.current += 1;
    setAccess(null);
    setPlans([]);
    setProfile(null);
    setProfileLoaded(false);
    setAccountError('');
    setMessage(null);
    setUser(next);
    setAuthReady(true);
    identifyUser(next && !next.isAnonymous ? next.uid : null);
    if (next && !next.isAnonymous) {
      // A partner link saved before sign-in follows the account (first touch, checked on the server).
      const code = readReferral()?.code;
      claimSavedReferral().then((status) => {
        if (!status) return;
        trackEvent('referral_claim', { status, affiliate_code: code });
        if (status === 'claimed' && code) setAnalyticsUserProperties({ first_partner_code: code });
      }).catch((error: unknown) => console.warn('[Referral] Claim failed; will retry:', error));
    }
  }), []);

  async function refresh(uid: string) {
    const version = ++refreshVersion.current;
    setLoading(true);
    try {
      const billing = await loadBilling(uid);
      if (version !== refreshVersion.current || auth.currentUser?.uid !== uid) return;
      setAccess(billing.access);
      setPlans(billing.plans);
      setAnalyticsUserProperties({
        subscriber: billing.access.active ? 'yes' : 'no',
        subscription_store: billing.access.store ?? 'none',
      });
    } catch (error) {
      if (version === refreshVersion.current) setMessage({ text: messageFor(error), tone: 'error' });
    } finally {
      if (version === refreshVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (!SHOW_WEB_PAYMENTS || !user || user.isAnonymous || !profile) return;
    void refresh(user.uid);
    const onFocus = () => {
      if (!actionInFlight.current && document.visibilityState === 'visible') void refresh(user.uid);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      refreshVersion.current += 1;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [user, profile]);

  async function run(operation: () => Promise<unknown>) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await operation();
    } catch (error) {
      console.warn('[WebBilling] Operation failed:', error);
      setMessage({ text: messageFor(error), tone: 'error' });
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }

  async function purchase(plan: WebPlan) {
    if (!user) return;
    const uid = user.uid;
    const price = planMajorAmount(plan);
    const checkout = {
      currency: plan.currency.toUpperCase(),
      // Charged today: 0 during a free trial. Paddle stays the source of truth for revenue.
      value: plan.trialDays ? 0 : price,
      coupon: discount.trim() || undefined,
      plan_interval: plan.intervalCount === 1 ? plan.interval : `${plan.intervalCount}_${plan.interval}`,
      trial_days: plan.trialDays ?? 0,
      items: [{ item_id: plan.priceId, item_name: plan.name, price, quantity: 1 }],
    };
    trackEvent('begin_checkout', checkout);
    const paidTransaction = await startCheckout(uid, plan.priceId, discount);
    if (!paidTransaction) {
      trackEvent('checkout_closed', { currency: checkout.currency, value: checkout.value, coupon: checkout.coupon });
      setMessage({ text: 'Checkout closed. You have not been charged.', tone: 'info' });
      return;
    }
    trackEvent('purchase', { ...checkout, transaction_id: paidTransaction });
    // Import the purchase into RevenueCat right away so the mobile apps unlock too.
    const synced = await syncPurchases(uid, paidTransaction);
    if (auth.currentUser?.uid !== uid) return;
    setAccess(synced);
    const receipt = ' Paddle has emailed your receipt; the charge shows as PADDLE.NET* KIDOCOACH.';
    setMessage({
      tone: 'success',
      text: synced.active
        ? `Your subscription is active. Sign in to the mobile app with this same parent account.${receipt}`
        : `Payment received. Access can take a minute to appear; use Refresh subscription status.${receipt}`,
    });
  }

  async function manage() {
    if (!user) return;
    window.location.assign(await openBillingPortal(user.uid));
  }

  async function refreshStatus(uid: string) {
    const synced = await syncPurchases(uid);
    if (auth.currentUser?.uid === uid) setAccess(synced);
    await refresh(uid);
  }

  const active = access?.active === true;
  const savings = planSavings(plans);
  const bestValueId = plans.length > 1
    ? [...plans].sort((a, b) => (planMonthlyAmount(a) ?? Infinity) - (planMonthlyAmount(b) ?? Infinity))[0].priceId
    : null;
  // Default to the best-value plan; keep the parent's pick while it still exists.
  const selectedPlan = plans.find((plan) => plan.priceId === selectedPriceId)
    ?? plans.find((plan) => plan.priceId === bestValueId) ?? plans[0] ?? null;
  const signedIn = Boolean(user && !user.isAnonymous);
  const notice = message && (
    <Notice tone={message.tone} role={message.tone === 'error' ? 'alert' : 'status'} aria-live="polite">
      {message.text}
    </Notice>
  );
  return (
    <PageShell>
      <PageHead title="Your profile" lead={SHOW_WEB_PAYMENTS
        ? (signedIn ? 'Manage your family account and subscription.' : 'Sign in to manage your family account and subscription.')
        : (signedIn ? 'Manage your family account.' : 'Sign in to manage your family account.')} />
      {!authReady ? <Loading label="Loading your account..." /> : !signedIn || !user ? (
        <>
          <SignInCard />
          <Notice>Parents: use the <strong>same account</strong> on every device.
            If you already use the app as a guest, link your account in the app&apos;s Profile first.</Notice>
        </>
      ) : (
        <>
          <AccountBar email={user.email ?? 'parent'} busy={busy} onSignOut={() => void run(() => signOut(auth))} />
          {user.email && <LaunchEmailOptIn uid={user.uid} email={user.email} />}
          {accountError ? (
            <Card>
              <Notice tone="error" role="alert">{accountError}</Notice>
              <Button onClick={() => { setAccountError(''); setAccountRevision((value) => value + 1); }}>Retry profile</Button>
            </Card>
          ) : !profileLoaded ? <Card><Loading label="Loading your profile..." /></Card> : !profile ? (
            <RegistrationQuestionnaire
              key={user.uid} uid={user.uid} onSaved={(saved) => {
                if (auth.currentUser?.uid === user.uid) setProfile(saved);
              }} />
          ) : (
            <>
              <Card aria-labelledby="child-heading">
                <h2 id="child-heading">{profile.childName}&apos;s profile</h2>
                <ul className="chip-row">
                  <li>Age {profile.age}</li>
                  <li>Wake-up {profile.scheduledTime}</li>
                  <li>Bedtime {profile.bedtime ?? 'not set'}</li>
                </ul>
                <p className="fineprint">Your questionnaire and routines sync to the mobile app with this same account.</p>
              </Card>
              {SHOW_WEB_PAYMENTS && <Card aria-labelledby="plan-heading">
                {loading && !access ? <Loading label="Checking subscription..." /> : active ? (
                  <>
                    <div className="card-head">
                      <h2 id="plan-heading">Your subscription</h2>
                      <span className="badge badge--success">Active</span>
                    </div>
                    <p>Access is shared across web, Apple, and Android with this account. Routines play in the mobile app.</p>
                    {renewalLine(access) && <p className="renewal-status"><strong>{renewalLine(access)}</strong></p>}
                    {access.store === 'paddle' ? (<>
                      <Button disabled={busy} variant={access.willRenew === false ? 'primary' : 'secondary'}
                        onClick={() => void run(manage)}>
                        {access.willRenew === false ? 'Manage subscription' : 'Cancel auto-renewal'}
                      </Button>
                      <p className="checkout-fineprint">{access.willRenew === false
                        ? 'Changed your mind? Resume the subscription, update your card or download invoices in Paddle\'s secure portal.'
                        : 'Opens Paddle\'s secure portal, where you can cancel auto-renewal, update your card or download invoices. '
                          + 'If you cancel, you are not charged again and keep access until the end of the period you paid for.'}</p>
                    </>) : <>
                      <p>This subscription was bought through {storeLabel(access.store)}; manage or cancel it there.</p>
                      {access.managementUrl && <a className="btn btn--secondary" href={access.managementUrl}
                        target="_blank" rel="noopener noreferrer">Manage subscription</a>}
                    </>}
                  </>
                ) : (
                  <>
                    <h2 id="plan-heading">Choose your plan</h2>
                    {access && plans.length > 0 && (
                      <div className="plan-cards" role="radiogroup" aria-label="Subscription plans">
                        {plans.map((plan) => {
                          const selected = plan.priceId === selectedPlan?.priceId;
                          const saving = savings.get(plan.priceId);
                          const monthly = plan.intervalCount === 1 && plan.interval === 'month' ? null : formatMonthlyPrice(plan);
                          return (
                            <label key={plan.priceId} className={`plan-card${selected ? ' is-selected' : ''}`}>
                              <input type="radio" name="plan" value={plan.priceId} checked={selected}
                                disabled={busy} onChange={() => setSelectedPriceId(plan.priceId)} />
                              {plan.priceId === bestValueId && <span className="plan-badge">Best value</span>}
                              <span className="plan-title">{planPeriodLabel(plan)}</span>
                              <span className="plan-price">{formatPlanPrice(plan)}</span>
                              {monthly && <span className="plan-sub">{monthly}</span>}
                              {plan.trialDays ? <span className="plan-perk">{plan.trialDays}-day free trial</span> : null}
                              {saving ? <span className="plan-perk">Save {saving}%</span> : null}
                            </label>
                          );
                        })}
                      </div>
                    )}
                    {access && plans.length === 0 && <p className="empty-line">No plans are available right now.</p>}
                    {selectedPlan && <>
                      <div className="coupon-row">
                        {showCoupon || discount ? (
                          <Field label="Coupon code">
                            <input value={discount} maxLength={32} autoComplete="off"
                              onChange={(e) => setDiscount(e.target.value)} disabled={busy} />
                          </Field>
                        ) : (
                          <Button variant="link" onClick={() => setShowCoupon(true)}>Have a coupon code?</Button>
                        )}
                      </div>
                      <p className="renewal-status"><strong>Auto-renews {renewalCadence(selectedPlan)}. Cancel anytime
                        on this page.</strong></p>
                      <Button size="lg" block busy={busy} disabled={loading}
                        onClick={() => void run(() => purchase(selectedPlan))}>
                        {selectedPlan.trialDays ? `Start ${selectedPlan.trialDays}-day free trial` : 'Continue to secure checkout'}
                      </Button>
                      <p className="checkout-fineprint">{planRenewalTerms(selectedPlan)} Taxes and the final total are shown
                        before you pay. By subscribing you agree to our <Link to="/terms">Terms</Link> and{' '}
                        <Link to="/privacy">Privacy Policy</Link>.</p>
                      <div className="checkout-trust">
                        <span><span aria-hidden="true">🔒</span> Secure checkout by <strong>Paddle</strong></span>
                        <ul className="payment-methods" aria-label="Accepted payment methods">
                          <li>Card</li><li>Apple Pay</li><li>PayPal</li>
                        </ul>
                      </div>
                      <details className="checkout-faq">
                        <summary>Who is Paddle?</summary>
                        <p>Paddle is our authorized reseller and merchant of record. They process the payment and send your
                          receipt; we never see or store your card details. The charge shows on your statement as{' '}
                          <strong>PADDLE.NET* KIDOCOACH</strong>. Refunds follow Paddle&apos;s refund policy and your
                          statutory rights.</p>
                      </details>
                    </>}
                  </>
                )}
                {notice}
                <hr className="card-divider" />
                <div className="btn-row btn-row--between">
                  <span className="field-hint">Just paid, or subscribed in the app?</span>
                  <Button variant="secondary" size="sm" disabled={busy || loading}
                    onClick={() => void run(() => refreshStatus(user.uid))}>
                    Refresh subscription status
                  </Button>
                </div>
              </Card>}
            </>
          )}
          <PartnerPanel uid={user.uid} defaultEmail={user.email ?? ''} />
        </>
      )}
      {!(SHOW_WEB_PAYMENTS && signedIn && profile) && notice}
      {SHOW_WEB_PAYMENTS && <p className="fineprint">Web coupons apply to web checkout only, not App Store or Google Play purchases.
        Already subscribed elsewhere? Sign in instead of buying again.</p>}
    </PageShell>
  );
}
