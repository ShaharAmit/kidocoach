import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { accountLaunchEmails, launchEmailConsentText, signUpOptInSettled } from '../services/earlyAccess';
import { trackEvent } from '../services/analytics';
import { Card, Notice } from './ui';

/**
 * Creating an account is not consent to marketing email, so parents opt in here with a box that starts
 * unticked. The state lives on the server (`early_access`), shared with the email unsubscribe links.
 */
export default function LaunchEmailOptIn({ uid, email }: { uid: string; email: string }) {
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setSubscribed(null);
    signUpOptInSettled()
      .then(() => accountLaunchEmails('get'))
      .then((value) => { if (!cancelled) setSubscribed(value); })
      .catch(() => { if (!cancelled) setSubscribed(false); });
    return () => { cancelled = true; };
  }, [uid]);

  async function toggle(next: boolean) {
    setBusy(true);
    setError('');
    try {
      setSubscribed(await accountLaunchEmails(next ? 'subscribe' : 'unsubscribe'));
      trackEvent(next ? 'launch_emails_opt_in' : 'launch_emails_opt_out');
    } catch {
      setError('Could not save your choice right now. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card aria-labelledby="launch-email-heading">
      <h2 id="launch-email-heading">Launch emails</h2>
      <label className="check-row">
        <input type="checkbox" checked={subscribed === true} disabled={busy || subscribed === null}
          onChange={(event) => void toggle(event.target.checked)} />
        <span>{launchEmailConsentText(email)}</span>
      </label>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <p className="fineprint">See our <Link to="/privacy">Privacy Policy</Link>.</p>
    </Card>
  );
}
