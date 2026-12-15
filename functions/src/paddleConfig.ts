import { defineSecret, defineString } from 'firebase-functions/params';

/**
 * Sandbox and live are separate Paddle accounts with their own API key and webhook secret.
 * `PADDLE_ENVIRONMENT` picks one; the price ids, RevenueCat Paddle key and the website's client
 * token must be switched with it (see website/README.md "Going live").
 */
const paddleEnvironment = defineString('PADDLE_ENVIRONMENT', {
  default: 'sandbox',
  description: 'Paddle account the functions use: sandbox or live.',
});
const sandboxApiKey = defineSecret('PADDLE_SANDBOX_API_KEY');
const liveApiKey = defineSecret('PADDLE_API_KEY');
const sandboxWebhookSecret = defineSecret('PADDLE_WEBHOOK_SECRET');
const liveWebhookSecret = defineSecret('PADDLE_LIVE_WEBHOOK_SECRET');

export const paddleApiKeySecrets = [sandboxApiKey, liveApiKey];
export const paddleWebhookSecrets = [sandboxWebhookSecret, liveWebhookSecret];

export function isPaddleLive(): boolean {
  const value = paddleEnvironment.value();
  if (value === 'live') return true;
  if (value === 'sandbox') return false;
  throw new Error(`PADDLE_ENVIRONMENT must be "sandbox" or "live", got "${value}".`);
}

export function paddleApiKeyValue(): string {
  return (isPaddleLive() ? liveApiKey : sandboxApiKey).value();
}

export function paddleWebhookSecretValue(): string {
  return (isPaddleLive() ? liveWebhookSecret : sandboxWebhookSecret).value();
}
