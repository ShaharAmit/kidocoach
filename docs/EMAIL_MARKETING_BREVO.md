# Launch emails with Brevo (plan, not built yet)

Status: **planned**. Today the list lives only in Firestore and is exported by hand
(`docs/WEB_ANALYTICS.md` §6). This document is the design for connecting it to Brevo, so the website and
the emails share one list with no CSVs.

## Why Brevo

| | Brevo | MailerLite |
|---|---|---|
| Free plan | 300 emails/day, up to 100k contacts | 1,000 subscribers, 12k emails/month |
| Unsubscribe webhook to our server | Yes | Yes |
| Re-subscribe through the API | Yes (`emailBlacklisted: false`) | Restricted (usually needs a new confirmation) |
| Custom fields (consent version, source) | Yes (contact attributes) | Yes |
| Transactional email in the same account | Yes | No (MailerSend) |

Brevo wins on re-subscribe: when a parent ticks the box again, our server can unblock them in Brevo by
itself. Free plan adds a small Brevo logo to the footer (~$9/month removes it). Check current limits on
brevo.com before starting.

## One list, one source of truth

**Firestore `early_access` is the master list. Brevo is a mirror.** Every change, wherever it happens,
ends up in both:

```
 Website form / Profile tick ──┐
 Profile untick ───────────────┤──► our Cloud Function ──► Firestore (master)
 /email-preferences link ──────┘                     └──► Brevo API (mirror)

 Brevo unsubscribe link / spam complaint / hard bounce
          └──► Brevo webhook ──► our Cloud Function ──► Firestore (marked unsubscribed)
```

| Event | Where it starts | What happens |
|---|---|---|
| Sign-up (form or Profile tick) | Website | Function writes Firestore, then creates/updates the Brevo contact (`emailBlacklisted: false`). |
| Re-subscribe (was unsubscribed) | Website | Same as sign-up; `emailBlacklisted: false` unblocks them in Brevo. `resubscribedAt` is set in Firestore. |
| Untick on Profile | Website | Function writes the Firestore suppression record, then sets `emailBlacklisted: true` in Brevo. |
| Our `/email-preferences` unsubscribe link | Email → website | Same as untick. |
| Brevo's own unsubscribe link | Email → Brevo | Brevo blocks the contact and calls our webhook, which writes the Firestore suppression record. |
| Spam complaint / hard bounce | Brevo | Webhook → Firestore suppression record (never mail them again). |
| Account deletion (`deleteAccount`) | App / website | Also delete the Brevo contact (ADR-024 rule 7). |

So yes: unsubscribe and re-subscribe work from **both** the website and the email, and our functions
report every website change to Brevo directly. No manual export or sync step remains.

## What to build

1. **`functions/src/brevo.ts`**: small REST client (`https://api.brevo.com/v3`, header `api-key`).
   - `upsertContact(email, { listId, attributes, blacklisted })` → `POST /contacts` with `updateEnabled: true`.
   - `blockContact(email)` → `PUT /contacts/{email}` `{ emailBlacklisted: true }`.
   - `deleteContact(email)` → `DELETE /contacts/{email}`.
   - Attributes: `CONSENT_VERSION`, `CONSENT_AT`, `SOURCE`. Never child data (ADR-024).
2. **Hook it into the existing writers** in `functions/src/earlyAccess.ts`, *after* the Firestore
   transaction commits: `addLead` (form + Profile tick), `accountLaunchEmails` unsubscribe,
   `updateEarlyAccessPreference` unsubscribe. A Brevo failure must not fail the user's request: log it and
   let the nightly reconcile (step 4) fix it.
3. **`brevoWebhook`** (HTTPS function): handles `unsubscribed`, `spam`, `hard_bounce`. Writes the same
   suppression record as the email link (`emailHash`, `unsubscribeToken`, `unsubscribedAt`, plus
   `unsubscribeSource: 'brevo_<event>'`). Verify the request (secret token in the webhook URL or Basic auth
   configured in Brevo) and dedupe by event id/timestamp.
4. **Nightly reconcile** (scheduled function): compare Firestore mailable leads with the Brevo list; push
   missing contacts, block contacts suppressed in Firestore. Catches any missed API call or webhook.
5. **Backfill once**: push every mailable lead (`isMailable`) to Brevo. Legacy leads without consent
   (`needs_reconfirm`) go to a separate Brevo list and get **one** re-confirm email only.
6. **Account deletion**: `deleteAccount` calls `deleteContact` for the account email.
7. Tests in `tests/earlyAccess.test.cjs` with a mocked Brevo client (tick → upsert, untick → block,
   webhook → suppression, re-subscribe → unblock).

## Setup (manual, before building)

1. Create the Brevo account (company: KidoCoach, sender address in the footer).
2. **Senders & domains** → add `kidocoach.app`; add the DKIM/SPF/DMARC/Brevo-code DNS records in
   Cloudflare. Sender: e.g. `hello@kidocoach.app`.
3. **Cloudflare Email Routing**: forward `hello@kidocoach.app` to a real inbox, so replies ("stop") are read.
4. Create a contact list "Launch" (and "Re-confirm" for legacy leads); note the list ids.
5. Create an API key and store it in **GCP Secret Manager** as `BREVO_API_KEY` (never in code or `.env`
   committed files). Functions read it with `defineSecret('BREVO_API_KEY')`.
6. After the webhook function is deployed: **Transactional/Marketing → Webhooks** → add its URL for
   `unsubscribed`, `spam`, `hard_bounce`.

## Every email must have

- Subject starts with **"פרסומת"** for Israeli recipients (Communications Law, Amendment 40).
- Sender name and physical/business address in the footer (CAN-SPAM).
- One-click unsubscribe (Brevo adds the `List-Unsubscribe` header; Gmail/Yahoo bulk-sender rule).
- Sent only to the "Launch" list (consented, not unsubscribed).

## Privacy updates when this ships

- Add Brevo as a processor in the privacy policy, `docs/RECORD_OF_PROCESSING.md` and `docs/DPIA.md`
  (ADR-023/024): email address and consent metadata only.
- Retention: an unsubscribed contact stays in Brevo as **blocked** (needed so it's never mailed again,
  like our hash-only suppression record); the contact is deleted on account deletion or on request.
- Remove the manual CSV steps from `docs/WEB_ANALYTICS.md` §6 once the sync is live.
