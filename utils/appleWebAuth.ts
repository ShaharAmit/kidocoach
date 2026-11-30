/**
 * Sign in with Apple outside iOS (ADR-027): Apple's web flow against the Services ID. Pure helpers.
 * Apple posts the result to the HTTPS return URL (`appleSignInCallback`), which relays it to the
 * app as `kidocoach://apple-auth?...`.
 */

export const APPLE_AUTH_DEEP_LINK = 'kidocoach://apple-auth';
export const APPLE_AUTH_DEEP_LINK_PATH = 'apple-auth';

export type AppleWebAuthError = 'cancelled' | 'state-mismatch' | 'missing-token' | 'failed';

export function buildAppleAuthorizeUrl(options: {
  /** The Services ID, e.g. `com.kidocoach.web`. */
  clientId: string;
  /** Must be registered as a Return URL of the Services ID. */
  redirectUri: string;
  state: string;
  /** SHA-256 of the raw nonce; Firebase receives the raw value. */
  hashedNonce: string;
}): string {
  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: 'code id_token',
    // Apple requires form_post whenever a scope is requested.
    response_mode: 'form_post',
    scope: 'email',
    state: options.state,
    nonce: options.hashedNonce,
  });
  return `https://appleid.apple.com/auth/authorize?${params.toString()}`;
}

/** Whether a deep link is the Apple sign-in relay (expo-router must not treat it as a screen). */
export function isAppleAuthDeepLink(pathOrUrl: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:\/\/)?\/?apple-auth(?:[/?#]|$)/i.test(pathOrUrl);
}

/**
 * Reads the relayed response. A response whose `state` isn't the one this sign-in started with
 * is rejected, so a stale or foreign deep link can never complete a sign-in.
 */
export function parseAppleCallback(
  url: string,
  expectedState: string
): { idToken: string; authorizationCode?: string } | { error: AppleWebAuthError } {
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1).split('#')[0] : '';
  const params = new URLSearchParams(query);
  if (!expectedState || params.get('state') !== expectedState) return { error: 'state-mismatch' };
  const error = params.get('error');
  if (error) return { error: error === 'user_cancelled_authorize' ? 'cancelled' : 'failed' };
  const idToken = params.get('id_token');
  if (!idToken) return { error: 'missing-token' };
  return { idToken, authorizationCode: params.get('code') ?? undefined };
}
