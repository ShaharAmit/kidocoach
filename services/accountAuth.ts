import { Platform, TurboModuleRegistry } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  linkWithCredential,
  revokeAccessToken,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  type AuthCredential,
  type User,
} from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, ensureAuth, functions } from './firebase';
import { APPLE_AUTH_DEEP_LINK, buildAppleAuthorizeUrl, parseAppleCallback } from '../utils/appleWebAuth';
import { t, type TranslationKey } from '../i18n';

export type AccountProvider = 'apple' | 'google';

type GoogleModule = typeof import('@react-native-google-signin/google-signin');
let googleModule: GoogleModule | undefined;
let googleModulePromise: Promise<GoogleModule> | undefined;
let accountOperationInProgress = false;

class AccountAuthError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'AccountAuthError';
  }
}

function errorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) return '';
  return typeof error.code === 'string' || typeof error.code === 'number'
    ? String(error.code)
    : '';
}

async function runAccountOperation<T>(operation: () => Promise<T>): Promise<T> {
  if (accountOperationInProgress) throw new AccountAuthError('account/in-progress');
  accountOperationInProgress = true;
  try {
    return await operation();
  } finally {
    accountOperationInProgress = false;
  }
}

function normalizedEmail(email: string): string {
  const value = email.trim();
  if (!value) throw new AccountAuthError('auth/invalid-email');
  return value;
}

function validatePassword(password: string): void {
  // Password whitespace is significant; never trim it.
  if (!password) throw new AccountAuthError('account/missing-password');
}

async function anonymousUser(): Promise<User> {
  const user = await ensureAuth();
  if (!user.isAnonymous) throw new AccountAuthError('account/already-registered');
  return user;
}

function assertAnonymousSession(user: User): void {
  if (auth.currentUser?.uid !== user.uid || !auth.currentUser.isAnonymous) {
    throw new AccountAuthError('account/session-changed');
  }
}

function googleIsConfigured(): boolean {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return false;
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return false;
  if (!process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim()) return false;
  if (Platform.OS === 'ios' && !Constants.expoConfig?.ios?.googleServicesFile) {
    const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim();
    if (!iosClientId?.endsWith('.apps.googleusercontent.com')) return false;
    const scheme = `com.googleusercontent.apps.${iosClientId.replace('.apps.googleusercontent.com', '')}`;
    const hasScheme = Constants.expoConfig?.plugins?.some((plugin) =>
      Array.isArray(plugin) &&
      plugin[0] === '@react-native-google-signin/google-signin' &&
      plugin[1]?.iosUrlScheme === scheme
    );
    if (!hasScheme) return false;
  }
  return TurboModuleRegistry.get('RNGoogleSignin') !== null;
}

async function getGoogleModule(): Promise<GoogleModule> {
  if (!googleIsConfigured()) throw new AccountAuthError('account/provider-unavailable');
  if (!googleModulePromise) {
    googleModulePromise = import('@react-native-google-signin/google-signin').then((module) => {
      module.GoogleSignin.configure({
        webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim(),
        iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() || undefined,
      });
      googleModule = module;
      return module;
    });
  }
  return googleModulePromise;
}

/** Which Apple client issued a grant: the iOS app (bundle ID) or the Services ID (Android web flow). */
type AppleClient = 'app' | 'service';
type AppleGrant = { idToken: string; rawNonce: string; authorizationCode?: string; client: AppleClient };

const APPLE_SERVICE_ID = process.env.EXPO_PUBLIC_APPLE_SERVICE_ID?.trim();
const APPLE_REDIRECT_URI =
  process.env.EXPO_PUBLIC_APPLE_REDIRECT_URI?.trim() || 'https://kidocoach.app/auth/apple/callback';

/**
 * Android has no native Sign in with Apple, so it uses Apple's web flow in a browser tab.
 * Needs the Services ID (with our return URL registered at Apple) and a build that includes
 * expo-web-browser.
 */
function appleWebIsConfigured(): boolean {
  return Platform.OS === 'android' && !!APPLE_SERVICE_ID && requireOptionalNativeModule('ExpoWebBrowser') !== null;
}

async function randomHex(byteCount: number): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(byteCount);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function appleGrant(): Promise<AppleGrant> {
  const rawNonce = await randomHex(32);
  // Apple receives the hash; Firebase must receive the original nonce.
  const nonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);

  if (Platform.OS === 'ios' && await AppleAuthentication.isAvailableAsync()) {
    const result = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce,
    });
    if (!result.identityToken) throw new AccountAuthError('account/missing-token');
    return {
      idToken: result.identityToken,
      rawNonce,
      authorizationCode: result.authorizationCode ?? undefined,
      client: 'app',
    };
  }

  if (!appleWebIsConfigured()) throw new AccountAuthError('account/provider-unavailable');
  const state = await randomHex(16);
  const WebBrowser = await import('expo-web-browser');
  const session = await WebBrowser.openAuthSessionAsync(
    buildAppleAuthorizeUrl({ clientId: APPLE_SERVICE_ID!, redirectUri: APPLE_REDIRECT_URI, state, hashedNonce: nonce }),
    APPLE_AUTH_DEEP_LINK
  );
  if (session.type !== 'success') throw new AccountAuthError('account/cancelled');
  // The ID token is bound to the nonce only this app instance knows, so a response that
  // another app intercepted or forged cannot be turned into a session.
  const response = parseAppleCallback(session.url, state);
  if ('error' in response) {
    throw new AccountAuthError(response.error === 'cancelled'
      ? 'account/cancelled'
      : response.error === 'missing-token' ? 'account/missing-token' : 'account/apple-web-failed');
  }
  return { ...response, rawNonce, client: 'service' };
}

type AppleAuthorization = { code: string; client: AppleClient };

async function providerCredential(
  provider: AccountProvider
): Promise<{ credential: AuthCredential; appleAuthorization?: AppleAuthorization }> {
  if (provider === 'apple') {
    const grant = await appleGrant();
    return {
      credential: new OAuthProvider('apple.com').credential({ idToken: grant.idToken, rawNonce: grant.rawNonce }),
      appleAuthorization: grant.authorizationCode
        ? { code: grant.authorizationCode, client: grant.client } : undefined,
    };
  }
  if (provider === 'google') {
    const { GoogleSignin } = await getGoogleModule();
    if (!(await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true }))) {
      throw new AccountAuthError('account/play-services-unavailable');
    }
    const result = await GoogleSignin.signIn();
    if (result.type === 'cancelled') throw new AccountAuthError('account/cancelled');
    if (!result.data.idToken) throw new AccountAuthError('account/missing-token');
    return { credential: GoogleAuthProvider.credential(result.data.idToken) };
  }
  throw new AccountAuthError('account/provider-unavailable');
}

/**
 * Hands Apple's one-time authorization code to the backend, which keeps a refresh token so
 * account deletion can revoke the Apple grant without another Apple prompt. Best-effort: if it
 * fails, deletion falls back to {@link revokeAppleSignInWithPrompt}.
 * Resolves once the backend stored the token.
 */
function registerAppleAuthorization(authorization: AppleAuthorization | undefined): Promise<void> {
  if (!authorization) return Promise.resolve();
  // `client` is sent only for the Services ID, so iOS requests match what older backends expect.
  return httpsCallable<{ authorizationCode: string; client?: 'service' }, { stored: true }>(
    functions, 'registerAppleAuthorization'
  )({
    authorizationCode: authorization.code,
    ...(authorization.client === 'service' ? { client: 'service' as const } : {}),
  }).then(() => undefined);
}

function registerAppleAuthorizationInBackground(authorization: AppleAuthorization | undefined): void {
  registerAppleAuthorization(authorization).catch((err: unknown) => {
    console.warn('[AccountAuth] Failed to register Apple authorization for deletion:', err);
  });
}

/** Upgrade the guest account without changing its UID or switching accounts on conflicts. */
export async function registerParentWithEmail(email: string, password: string): Promise<User> {
  return runAccountOperation(async () => {
    const address = normalizedEmail(email);
    validatePassword(password);
    const user = await anonymousUser();
    assertAnonymousSession(user);
    return (await linkWithCredential(user, EmailAuthProvider.credential(address, password))).user;
  });
}

/** Explicit account switching; the caller owns profile recovery and navigation. */
export async function loginParentWithEmail(email: string, password: string): Promise<User> {
  return runAccountOperation(async () => {
    const address = normalizedEmail(email);
    validatePassword(password);
    await ensureAuth();
    return (await signInWithEmailAndPassword(auth, address, password)).user;
  });
}

export async function connectParentProvider(provider: AccountProvider): Promise<User> {
  return runAccountOperation(async () => {
    const user = await anonymousUser();
    const { credential, appleAuthorization } = await providerCredential(provider);
    assertAnonymousSession(user);
    const linkedUser = (await linkWithCredential(user, credential)).user;
    registerAppleAuthorizationInBackground(appleAuthorization);
    return linkedUser;
  });
}

export async function loginParentProvider(provider: AccountProvider): Promise<User> {
  return runAccountOperation(async () => {
    await ensureAuth();
    const { credential, appleAuthorization } = await providerCredential(provider);
    const signedInUser = (await signInWithCredential(auth, credential)).user;
    registerAppleAuthorizationInBackground(appleAuthorization);
    return signedInUser;
  });
}

export async function resetParentPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, normalizedEmail(email));
}

/** Only signs out Firebase; local profile/cache cleanup is the caller's responsibility. */
export async function signOutParent(): Promise<void> {
  return runAccountOperation(async () => {
    await auth.authStateReady();
    await signOut(auth);
  });
}

/**
 * Fallback Apple revocation for account deletion when the backend has no usable refresh token
 * (accounts linked before server-side registration, or a failed exchange). Apple requires a
 * fresh authorization code for this, so its sheet (iOS) or sign-in page (Android) is shown once.
 * Throws `account/cancelled` if the parent dismisses it.
 *
 * Returns true when the grant is already revoked (iOS: Firebase revokes it with the code).
 * Returns false on Android: the backend now holds a refresh token and revokes it on the retry.
 */
export async function revokeAppleSignInWithPrompt(): Promise<boolean> {
  if (Platform.OS === 'ios' && await AppleAuthentication.isAvailableAsync()) {
    const result = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    if (!result.authorizationCode) throw new AccountAuthError('account/missing-token');
    await revokeAccessToken(auth, result.authorizationCode);
    return true;
  }
  // Firebase's revokeAccessToken only knows the iOS client, so codes issued to the Services ID
  // are exchanged and revoked by the backend.
  const grant = await appleGrant();
  if (!grant.authorizationCode) throw new AccountAuthError('account/missing-token');
  await registerAppleAuthorization({ code: grant.authorizationCode, client: grant.client });
  return false;
}

/** Revokes the Google grant before account deletion; never prompts. */
export async function revokeGoogleSignIn(user: User): Promise<void> {
  if (!user.providerData.some((provider) => provider.providerId === 'google.com') || !googleIsConfigured()) return;
  const { GoogleSignin } = await getGoogleModule();
  await GoogleSignin.revokeAccess().catch((err: unknown) => {
    console.warn('[AccountAuth] Google revokeAccess failed:', err);
  });
}

/** Email/password is always available independently of native provider availability. */
export async function getAvailableAccountProviders(): Promise<AccountProvider[]> {
  const providers: AccountProvider[] = [];
  if ((Platform.OS === 'ios' && await AppleAuthentication.isAvailableAsync()) || appleWebIsConfigured()) {
    providers.push('apple');
  }
  if (googleIsConfigured()) providers.push('google');
  return providers;
}

export function isAccountCancellation(error: unknown): boolean {
  const code = errorCode(error);
  return ['account/cancelled', 'ERR_REQUEST_CANCELED', 'SIGN_IN_CANCELLED', '12501'].includes(code) ||
    (googleModule !== undefined && code === googleModule.statusCodes.SIGN_IN_CANCELLED);
}

export function getAccountErrorMessage(error: unknown): string {
  if (isAccountCancellation(error)) return t('services.authCancelled');
  const code = errorCode(error);
  const messages: Record<string, TranslationKey> = {
    'account/already-registered': 'services.authAlreadyRegistered',
    'account/session-changed': 'services.authSessionChanged',
    'account/in-progress': 'services.authInProgress',
    'account/provider-unavailable': 'services.authProviderUnavailable',
    'account/missing-token': 'services.authMissingToken',
    'account/missing-password': 'services.authMissingPassword',
    'account/apple-web-failed': 'services.authAppleWebFailed',
    'account/play-services-unavailable': 'services.authPlayServices',
    'auth/invalid-email': 'services.authInvalidEmail',
    'auth/weak-password': 'services.authWeakPassword',
    'auth/password-does-not-meet-requirements': 'services.authPasswordRequirements',
    'auth/email-already-in-use': 'services.authEmailInUse',
    'auth/credential-already-in-use': 'services.authCredentialInUse',
    'auth/account-exists-with-different-credential': 'services.authDifferentCredential',
    'auth/provider-already-linked': 'services.authAlreadyLinked',
    'auth/invalid-credential': 'services.authInvalidCredential',
    'auth/wrong-password': 'services.authWrongPassword',
    'auth/user-not-found': 'services.authWrongPassword',
    'auth/user-disabled': 'services.authUserDisabled',
    'auth/too-many-requests': 'services.authTooManyRequests',
    'auth/network-request-failed': 'services.authNetwork',
    'auth/operation-not-allowed': 'services.authNotAllowed',
    'auth/requires-recent-login': 'services.authRecentLogin',
    'auth/invalid-api-key': 'services.authNotConfigured',
    'auth/app-not-authorized': 'services.authNotAuthorized',
    'auth/missing-or-invalid-nonce': 'services.authAppleNonce',
    'ERR_REQUEST_NOT_HANDLED': 'services.authAppleUnavailable',
    'ERR_REQUEST_FAILED': 'services.authAppleFailed',
    'ERR_REQUEST_INVALID_RESPONSE': 'services.authAppleInvalidResponse',
    'ERR_REQUEST_UNKNOWN': 'services.authAppleFailed',
    'DEVELOPER_ERROR': 'services.authGoogleNotConfigured',
    '10': 'services.authGoogleNotConfigured',
  };
  if (googleModule && code === googleModule.statusCodes.IN_PROGRESS) {
    return t('services.authGoogleInProgress');
  }
  if (googleModule && code === googleModule.statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
    return t('services.authPlayServices');
  }
  return t(messages[code] ?? 'services.authFailed');
}
