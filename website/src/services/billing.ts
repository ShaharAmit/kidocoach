import { httpsCallable } from 'firebase/functions';
import { auth, functions } from './firebase';
import { openPaddleCheckout } from './paddle';
import { readReferral } from './referral';

export type BillingStore = 'app_store' | 'mac_app_store' | 'play_store' | 'stripe' | 'rc_billing' |
  'promotional' | 'amazon' | 'paddle' | 'unknown';

export interface WebAccess {
  active: boolean;
  store: BillingStore | null;
  expiresAt: string | null;
  managementUrl: string | null;
  /** true = renews automatically, false = auto-renew is off (access ends at `expiresAt`), null = unknown. */
  willRenew?: boolean | null;
}

export interface WebPlan {
  priceId: string;
  name: string;
  amount: number;
  currency: string;
  interval: string;
  intervalCount: number;
  trialDays: number | null;
}

const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx',
  'vnd', 'vuv', 'xaf', 'xof', 'xpf']);

function requireParent(uid: string): void {
  if (auth.currentUser?.uid !== uid || auth.currentUser.isAnonymous) {
    throw new Error('Sign in to your parent account before managing a subscription.');
  }
}

function assertSameUser(uid: string): void {
  if (auth.currentUser?.uid !== uid) throw new Error('Your account changed. Please try again.');
}

/** Price in major units (e.g. 9.99), as shown to the parent and reported to analytics. */
export function planMajorAmount(plan: WebPlan): number {
  return ZERO_DECIMAL.has(plan.currency) ? plan.amount : plan.amount / 100;
}

export function formatPlanPrice(plan: WebPlan, locale?: string): string {
  const amount = planMajorAmount(plan);
  const price = new Intl.NumberFormat(locale, { style: 'currency', currency: plan.currency.toUpperCase() })
    .format(amount);
  const every = plan.intervalCount === 1 ? plan.interval : `${plan.intervalCount} ${plan.interval}s`;
  return `${price} / ${every}`;
}

const MONTHS_PER_INTERVAL: Record<string, number> = { day: 12 / 365, week: 12 / 52, month: 1, year: 12 };

/** Price per month in major units, for comparing plans with different billing intervals. */
export function planMonthlyAmount(plan: WebPlan): number | null {
  const months = (MONTHS_PER_INTERVAL[plan.interval] ?? 0) * plan.intervalCount;
  return months > 0 ? planMajorAmount(plan) / months : null;
}

export function formatMonthlyPrice(plan: WebPlan, locale?: string): string | null {
  const monthly = planMonthlyAmount(plan);
  if (monthly === null) return null;
  return `${new Intl.NumberFormat(locale, { style: 'currency', currency: plan.currency.toUpperCase() })
    .format(monthly)} / month`;
}

/** Whole-percent saving of each plan against the priciest per-month plan in the same currency. */
export function planSavings(plans: WebPlan[]): Map<string, number> {
  const savings = new Map<string, number>();
  for (const plan of plans) {
    const monthly = planMonthlyAmount(plan);
    const peers = plans.filter((p) => p.currency === plan.currency)
      .map(planMonthlyAmount).filter((m): m is number => m !== null);
    const highest = Math.max(...peers);
    if (monthly === null || !(highest > 0)) continue;
    const percent = Math.floor((1 - monthly / highest) * 100);
    if (percent >= 5) savings.set(plan.priceId, percent);
  }
  return savings;
}

/** Card title for a plan, from its billing period (plan names are often the same product name). */
export function planPeriodLabel(plan: WebPlan): string {
  const n = plan.intervalCount;
  if (n === 1) return ({ day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' } as Record<string, string>)[plan.interval]
    ?? plan.name;
  return `Every ${n} ${plan.interval}s`;
}

/** Plain-language auto-renewal disclosure shown next to each plan, before checkout. */
export function planRenewalTerms(plan: WebPlan, locale?: string): string {
  const price = formatPlanPrice(plan, locale);
  const start = plan.trialDays
    ? `Free for ${plan.trialDays} days, then ${price}.`
    : `${price}, charged today.`;
  return `${start} Renews automatically until you cancel. Cancel anytime; you keep access until the end of the period you paid for.`;
}

export function storeLabel(store: BillingStore | null): string {
  switch (store) {
    case 'app_store': case 'mac_app_store': return 'the App Store';
    case 'play_store': return 'Google Play';
    case 'paddle': case 'stripe': case 'rc_billing': return 'the website';
    case 'promotional': return 'a KidoCoach promotion';
    default: return 'another store';
  }
}

export async function loadBilling(uid: string): Promise<{ access: WebAccess; plans: WebPlan[] }> {
  requireParent(uid);
  const result = await httpsCallable<void, { access: WebAccess; plans: WebPlan[] }>(functions, 'getWebBilling')();
  assertSameUser(uid);
  return result.data;
}

/**
 * Creates the Paddle transaction on the server, then opens Paddle's checkout overlay.
 * Resolves with the paid transaction id, or null if the parent closed checkout.
 */
export async function startCheckout(uid: string, priceId: string, coupon: string): Promise<string | null> {
  requireParent(uid);
  const result = await httpsCallable<
    { priceId: string; discountCode?: string; referral?: string }, { transactionId: string }
  >(functions, 'createPaddleCheckout')({
    priceId,
    discountCode: coupon.trim() || undefined,
    // The server only uses this to claim a first attribution; checkout trusts its own record.
    referral: readReferral()?.code,
  });
  assertSameUser(uid);
  return openPaddleCheckout(result.data.transactionId, auth.currentUser?.email);
}

/** Imports the family's Paddle purchase into RevenueCat so the apps unlock right away. */
export async function syncPurchases(uid: string, transactionId?: string): Promise<WebAccess> {
  requireParent(uid);
  const result = await httpsCallable<{ transactionId?: string }, { access: WebAccess }>(
    functions, 'syncPaddlePurchases',
  )(transactionId ? { transactionId } : {});
  assertSameUser(uid);
  return result.data.access;
}

export async function openBillingPortal(uid: string): Promise<string> {
  requireParent(uid);
  const result = await httpsCallable<void, { url: string }>(functions, 'createPaddlePortal')();
  assertSameUser(uid);
  return result.data.url;
}
