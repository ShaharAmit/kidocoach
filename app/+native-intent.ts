import { isAppleAuthDeepLink } from '../utils/appleWebAuth';

/**
 * `kidocoach://apple-auth?...` carries the Sign in with Apple result back from the browser on
 * Android (ADR-027). It is consumed by the pending sign-in in services/accountAuth.ts, not a
 * screen: keep the parent on Profile, where the sign-in started. If the app was restarted by the
 * link, the pending sign-in is gone, so boot normally.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  try {
    if (isAppleAuthDeepLink(path)) return initial ? '/' : '/profile';
    return path;
  } catch {
    return '/';
  }
}
