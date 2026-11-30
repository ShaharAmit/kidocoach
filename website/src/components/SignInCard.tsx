import { useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword, getAdditionalUserInfo, sendPasswordResetEmail, signInWithEmailAndPassword,
  type UserCredential,
} from 'firebase/auth';
import { auth } from '../services/firebase';
import { getAuthErrorMessage, signInWithProvider, type SignInProvider } from '../services/accountAuth';
import ProviderSignInButton from './ProviderSignInButton';
import { Button, Card, Field, Notice, type NoticeTone } from './ui';
import { setAnalyticsUserProperties, trackEvent } from '../services/analytics';
import { readReferral } from '../services/referral';

type AuthMethod = 'password' | SignInProvider;

/**
 * `sign_up` for new accounts, `login` otherwise. The partner code is read before signing in,
 * because the saved link is claimed and cleared as soon as the account is signed in.
 */
function trackAuth(credential: UserCredential, method: AuthMethod, partner: string | undefined): void {
  const isNew = getAdditionalUserInfo(credential)?.isNewUser === true;
  if (isNew) setAnalyticsUserProperties({ signup_method: method });
  trackEvent(isNew ? 'sign_up' : 'login', {
    method, via_partner_link: Boolean(partner), affiliate_code: partner,
  });
}

function messageFor(error: unknown): string {
  const authMessage = getAuthErrorMessage(error);
  if (authMessage) return authMessage;
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

/** Email/password, Google and Apple sign-in for the parent (or partner) account. */
export default function SignInCard({ title }: { title?: string }) {
  const [register, setRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingProvider, setPendingProvider] = useState<SignInProvider | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: NoticeTone } | null>(null);

  async function run(operation: () => Promise<unknown>, provider?: SignInProvider) {
    if (busy) return;
    setBusy(true);
    setPendingProvider(provider ?? null);
    setMessage(null);
    try {
      await operation();
    } catch (error) {
      console.warn('[Auth] Sign-in failed:', error);
      setMessage({ text: messageFor(error), tone: 'error' });
    } finally {
      setBusy(false);
      setPendingProvider(null);
    }
  }

  function authenticate(event: FormEvent) {
    event.preventDefault();
    const partner = readReferral()?.code;
    void run(async () => trackAuth(await (register
      ? createUserWithEmailAndPassword(auth, email.trim(), password)
      : signInWithEmailAndPassword(auth, email.trim(), password)), 'password', partner));
  }

  function signInWith(provider: SignInProvider) {
    const partner = readReferral()?.code;
    void run(async () => trackAuth(await signInWithProvider(provider), provider, partner), provider);
  }

  function resetPassword() {
    if (!email.trim()) {
      setMessage({ text: 'Enter your email above, then choose "Forgot password?" again.', tone: 'info' });
      return;
    }
    void run(async () => {
      await sendPasswordResetEmail(auth, email.trim());
      setMessage({ text: 'If an account exists, you will receive a password reset email.', tone: 'success' });
    });
  }

  return (
    <Card>
      <h2>{title ?? (register ? 'Create an account' : 'Sign in')}</h2>
      <div className="provider-buttons">
        <ProviderSignInButton provider="google" disabled={busy}
          onClick={() => signInWith('google')} />
        <ProviderSignInButton provider="apple" disabled={busy}
          onClick={() => signInWith('apple')} />
      </div>
      {pendingProvider && <div>
        <Notice role="status" aria-live="polite">
          Waiting for {pendingProvider === 'apple' ? 'Apple' : 'Google'}.
          If you closed the sign-in window, cancel below to try again.
        </Notice>
        <Button variant="secondary" block onClick={() => {
          // Firebase cannot abort a popup request; reload prevents a late result racing a retry.
          window.location.reload();
        }}>Cancel sign-in</Button>
      </div>}
      <div className="or-divider">or use email</div>
      <form className="form" onSubmit={authenticate}>
        <Field label="Email">
          <input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required value={email}
            onChange={(e) => setEmail(e.target.value)} disabled={busy} />
        </Field>
        <Field label="Password" hint={register ? 'At least 6 characters.' : undefined}>
          <input type="password" autoComplete={register ? 'new-password' : 'current-password'}
            required minLength={register ? 6 : undefined} value={password}
            onChange={(e) => setPassword(e.target.value)} disabled={busy} />
        </Field>
        <Button type="submit" size="lg" block disabled={busy}>{register ? 'Create account' : 'Sign in'}</Button>
      </form>
      {message && <Notice tone={message.tone} role="status" aria-live="polite">{message.text}</Notice>}
      <div className="btn-row btn-row--between sign-in-links">
        <Button variant="link" disabled={busy} onClick={() => setRegister(!register)}>
          {register ? 'Already have an account? Sign in' : 'New here? Create an account'}
        </Button>
        {!register && <Button variant="link" disabled={busy} onClick={resetPassword}>Forgot password?</Button>}
      </div>
    </Card>
  );
}
