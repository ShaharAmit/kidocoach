async function callable<Req, Res>(name: string) {
  const [{ functions }, { httpsCallable }] = await Promise.all([import('./firebaseFunctions'), import('firebase/functions')]);
  return httpsCallable<Req, Res>(functions, name, { timeout: 10_000 });
}

type SubmitEarlyAccessLeadResponse = {
  status: 'created' | 'exists';
};

/**
 * Bump when the consent text under the early-access form changes; the server stores it with each
 * email as proof of what the person agreed to (docs/WEB_ANALYTICS.md, "Email collection").
 */
export const EARLY_ACCESS_CONSENT_VERSION = 'early_access_v1';

export async function submitEarlyAccessLead(email: string): Promise<SubmitEarlyAccessLeadResponse> {
  const normalizedEmail = email.trim().toLowerCase();

  const submit = await callable<{ email: string; consentVersion: string }, SubmitEarlyAccessLeadResponse>(
    'submitEarlyAccessLead',
  );
  const result = await submit({
    email: normalizedEmail, consentVersion: EARLY_ACCESS_CONSENT_VERSION,
  });
  return result.data;
}

/**
 * The /profile launch-email checkbox for the signed-in account's email. The server stores the consent
 * as `profile_opt_in_v1`; unsubscribing leaves the same suppression record as the email link.
 */
export async function accountLaunchEmails(action: 'get' | 'subscribe' | 'unsubscribe'): Promise<boolean> {
  const call = await callable<{ action: string }, { subscribed: boolean }>('accountLaunchEmails');
  const result = await call({ action });
  return result.data.subscribed;
}

let pendingSignUpOptIn: Promise<unknown> = Promise.resolve();

/** Consent wording of the /profile checkbox and the sign-up form; both record `profile_opt_in_v1`. */
export function launchEmailConsentText(email: string): string {
  return `Yes, KidoCoach may email me launch updates and the Founder's Pass offer at ${email}. I can `
    + 'untick this or unsubscribe with the link in every email anytime.';
}

/**
 * Saves the launch-email box ticked on the sign-up form. Profile opens as soon as the account exists, so
 * its checkbox waits for this (`signUpOptInSettled`) instead of reading the list before the write lands.
 */
export function subscribeAfterSignUp(): Promise<boolean> {
  const request = accountLaunchEmails('subscribe');
  pendingSignUpOptIn = request.catch(() => undefined);
  return request;
}

export function signUpOptInSettled(): Promise<unknown> {
  return pendingSignUpOptIn;
}
export type EmailPreferenceAction = 'confirm' | 'unsubscribe';
export type EmailPreferenceStatus = 'confirmed' | 'unsubscribed' | 'invalid';

/** Wording on /email-preferences when a lead confirms from an email (double opt-in / re-confirmation). */
export const EARLY_ACCESS_CONFIRM_VERSION = 'early_access_confirm_v1';

export async function updateEmailPreference(
  id: string, token: string, action: EmailPreferenceAction,
): Promise<EmailPreferenceStatus> {
  const update = await callable<
    { id: string; token: string; action: EmailPreferenceAction; consentVersion: string },
    { status: EmailPreferenceStatus }
  >('updateEarlyAccessPreference');
  const result = await update({
    id, token, action, consentVersion: EARLY_ACCESS_CONFIRM_VERSION,
  });
  return result.data.status;
}
