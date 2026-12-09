
# TOOLZ MR. PRODUCER — Beat Store & Producer Dashboard

A black-and-silver beat-selling platform with a public catalogue, audio previews, producer dashboard, multiple licence and format offers, separate NGN/USD pricing, licence agreement acceptance, private original files, server-side payment initiation and verified payment webhooks.

## Important launch note

This project is an implementation scaffold, not a claim that payment providers, merchant accounts, email senders, domains or hosting services have already been configured.

Before accepting real payments, complete the setup and security checks below. Payment providers may require business verification and may restrict available currencies, payment methods and settlement options depending on the merchant account and jurisdiction.

Do not use live payment credentials until end-to-end testing has passed.

## Stack

- Static HTML, CSS and JavaScript frontend
- Node.js and Express API
- Vercel-compatible deployment
- Supabase Auth, PostgreSQL, Row Level Security and private Storage
- Paystack payment integration
- Flutterwave alternative
- NOWPayments cryptocurrency integration
- Brevo transactional email through its HTTP API

## 1. Requirements

- Node.js 20+
- Supabase account
- Vercel account or another compatible Node.js hosting service
- Paystack merchant account
- Optional Flutterwave and NOWPayments merchant accounts
- Brevo account with a verified sender address or domain

## 2. Create the Supabase project

1. Create a new Supabase project.
2. Open SQL Editor and run `supabase/schema.sql`.
3. Open Authentication → Users and create the producer's admin user.
4. Copy the new user's UUID.
5. Run the following SQL, replacing the placeholder with that UUID:

   ```sql
   insert into public.producer_admins(user_id)
   values ('YOUR-AUTH-USER-UUID');
   ```

6. Open Project Settings → API and copy the Project URL and anon/publishable key.
7. Add the Project URL and anon key to `public/js/config.js`.
8. Copy the service-role key into the server's `.env` file only.

**Never expose the service-role key in frontend JavaScript or commit it to GitHub.**

### Storage security

Both `originals` and `previews` buckets are private.

The website requests a preview URL from the backend. The backend verifies that the beat is published before generating a short-lived signed URL for its preview file.

Preview signed URLs expire after approximately five minutes. This is the URL's access lifetime, not the permitted playback duration.

Original files have no public read policy. The backend generates a short-lived signed download URL only after independently verifying successful payment.

The sample buyer delivery link expires after 72 hours. A signed URL can still be shared while valid, so it is not a substitute for a full buyer account and download-control system.

For stronger production security, consider an authenticated buyer portal, one-time download grants, rate limiting and download audit logs.

## 3. Configure environment variables

Copy `.env.example` to `.env` and enter the appropriate values.

Never commit `.env`.

### Supabase

- `SUPABASE_URL`: Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: private server-side service-role key.
- `SUPABASE_ANON_KEY`: public anon key. The frontend uses this in `public/js/config.js`; it is not a substitute for the service-role key.

### Website

- `SITE_URL`: website origin, without a trailing slash.
- `ALLOWED_ORIGINS`: exact allowed website origins, comma-separated.
- `ADMIN_EMAIL`: example administrator email setting; do not treat this value as an access-control mechanism. Actual admin access is determined through Supabase authentication and `producer_admins`.

### Paystack

- `PAYSTACK_SECRET_KEY`: server-side Paystack secret key.
- `PAYSTACK_PUBLIC_KEY`: public Paystack key, if required by a frontend integration. The current server-side checkout flow uses the secret key.
- `PAYSTACK_CURRENCIES`: comma-separated currencies enabled in the application, for example `NGN` or `NGN,USD`.

### Flutterwave

- `FLUTTERWAVE_SECRET_KEY`: server-side API secret.
- `FLUTTERWAVE_SECRET_HASH`: webhook secret hash.
- `FLUTTERWAVE_CURRENCIES`: comma-separated currencies enabled in the application.

### NOWPayments

- `NOWPAYMENTS_API_KEY`: NOWPayments API key.
- `NOWPAYMENTS_IPN_SECRET`: secret used to verify incoming IPN notifications.
- `NOWPAYMENTS_PRICE_CURRENCY`: pricing currency sent to NOWPayments. The sample configuration uses `USD`.

The current integration selects BTC as its payment currency in the server code. The USD pricing currency and BTC payment currency are two different settings.

### Brevo

- `BREVO_API_KEY`: Brevo API key.
- `BREVO_SENDER_EMAIL`: verified sender email.
- `BREVO_SENDER_NAME`: sender display name.

The `.env.example` file contains placeholders. Replace them with actual credentials only when the corresponding services have been configured.

## 4. Payment setup

### Paystack — primary option

1. Create and verify the merchant account.
2. Start with test credentials.
3. Check whether international payments and USD transactions are enabled for your account.
4. Confirm the settlement requirements and supported currencies directly with Paystack.
5. Configure the webhook URL:

   `https://YOUR_DOMAIN/api/webhooks/paystack`

6. Add the appropriate secret key to the hosting environment.
7. Test successful, failed, abandoned and duplicate webhook scenarios.

A currency being supported by a provider does not guarantee that it is enabled for every merchant account.

Official documentation:

- https://paystack.com/docs/api/
- https://support.paystack.com/en/articles/2130690

### Flutterwave — alternative

1. Create and verify the merchant account.
2. Start with test credentials.
3. Configure the webhook URL:

   `https://YOUR_DOMAIN/api/webhooks/flutterwave`

4. Configure a strong webhook secret hash.
5. Add the API secret and webhook hash to the server environment.
6. Confirm which payment methods, currencies and settlement options are enabled for your account.

Official documentation:

- https://developer.flutterwave.com/docs/payment-methods
- https://developer.flutterwave.com/docs/coverage

### NOWPayments — cryptocurrency

1. Confirm that NOWPayments accepts and can serve your merchant account in your jurisdiction.
2. Complete merchant verification and API setup.
3. Configure the IPN callback URL:

   `https://YOUR_DOMAIN/api/webhooks/nowpayments`

4. Configure an IPN secret and add it to the server environment.
5. Test using the provider's available test or sandbox process before going live.

The current sample integration selects BTC as the payment currency and uses USD as the pricing currency.

Do not change the selected cryptocurrency without confirming that your merchant account supports it.

Crypto settlement, payment confirmations, volatility, refunds and compliance must be reviewed before launch.

## 5. Brevo HTTP API

1. Verify a sender address or domain in Brevo.
2. Generate an API key.
3. Add `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` and `BREVO_SENDER_NAME` to the hosting environment.
4. The backend sends transactional email using:

   `POST https://api.brevo.com/v3/smtp/email`

5. Complete a test purchase and inspect the delivery logs in Brevo.

Supabase Auth password-reset and email-change confirmation messages are handled separately by Supabase Auth. Configure Supabase's email provider or SMTP settings if you want those authentication emails to use your preferred sender.

The order delivery email is sent by the application backend through Brevo's HTTP API.

Payment confirmation and email delivery are separate operations. A successful payment does not guarantee that the delivery email was successfully sent. Failed fulfilment must be monitored and recovered before production.

## 6. Run locally

Install dependencies:

```bash
npm install
```

Copy the example environment file:

```bash
cp .env.example .env
```

On Windows Command Prompt, you can use:

```cmd
copy .env.example .env
```

Edit `.env` and `public/js/config.js` with the appropriate local configuration.

Start the Vercel development environment:

```bash
npm run dev
```

Open the local URL printed by the Vercel CLI.

Alternatively:

```bash
npm start
```

This starts the Express API on port 3000. It does not independently serve the frontend static pages. For local testing, use `vercel dev`, or serve the `public` directory at the same origin and proxy `/api` to the Express server.

Run the JavaScript syntax checks with:

```bash
npm run check
```

## 7. Upload a beat

1. Open `/admin.html`.
2. Sign in with the admin user created in Supabase.
3. Confirm the user's UUID exists in `producer_admins`.
4. Open Beat Manager → Add a beat.
5. Enter the title, genre, BPM, key, mood, cover image URL and description.
6. Upload a preview audio file.
7. Add one or more offers.
8. Each offer can have its own label, format, NGN price, USD price and original audio file.
9. Enter the licence agreement text.
10. Publish the beat.
11. Confirm that it appears in the public catalogue.
12. Test that original files cannot be accessed by anonymous visitors.

**Important:** The preview-seconds setting does not physically trim or transcode an uploaded audio file. Prepare a preview file that is already 60 seconds or shorter before uploading it.

## 8. Currency and pricing

The store allows buyers to switch between NGN and USD.

Prices are entered separately for every offer. The application does not automatically convert between currencies.

The configured payment gateway must support the selected currency for the specific merchant account.

The following environment variables control the application's configured gateway currencies:

- `PAYSTACK_CURRENCIES`
- `FLUTTERWAVE_CURRENCIES`
- `NOWPAYMENTS_PRICE_CURRENCY`

These settings do not enable payment methods or settlement options at the provider level.

Confirm merchant eligibility and settlement requirements before enabling a currency in production.

## 9. Security and production checklist

- [ ] Replace all placeholder Supabase values.
- [ ] Keep service-role keys and gateway secrets server-side.
- [ ] Create only the intended producer admin account.
- [ ] Verify the `producer_admins` UUID and RLS policies.
- [ ] Verify that both Storage buckets are private.
- [ ] Check for unexpected or legacy Storage policies.
- [ ] Configure HTTPS and exact allowed origins.
- [ ] Set provider webhook URLs and secrets.
- [ ] Confirm payment amount, currency, reference and status before marking an order paid.
- [ ] Test duplicate webhook delivery and idempotency.
- [ ] Test that pending and failed orders cannot access original files.
- [ ] Add durable rate limiting before public launch.
- [ ] Add monitoring and a recovery process for failed fulfilment.
- [ ] Test email failures and delivery recovery.
- [ ] Add refund and reversal handling.
- [ ] Confirm payment-provider eligibility and settlement arrangements.
- [ ] Review licensing language with a qualified legal professional.
- [ ] Publish a privacy policy and terms of service.
- [ ] Review applicable tax and payment compliance obligations.
- [ ] Use test credentials until the full end-to-end test suite passes.

## 10. Known implementation boundaries

- The current delivery flow emails a signed download URL that expires after 72 hours. It is not a full buyer account portal.
- Preview playback uses a short-lived signed URL.
- `controlsList="nodownload"` is only a browser hint, not copy protection.
- The preview-seconds field does not transcode or trim uploaded audio.
- Replacing uploaded files can leave old objects in private Storage. These should be cleaned up after successful replacement.
- The current fulfilment process uses database states to prevent concurrent duplicate processing, but email delivery cannot be guaranteed exactly once.
- Rate limiting must be implemented using infrastructure suitable for the deployment environment. An in-memory limiter alone is not sufficient for a serverless deployment.
- A secure administrative recovery mechanism is needed for failed fulfilment.
- Payment-provider availability, settlement and supported currencies must be confirmed directly with each provider.
- Production requires monitoring, backups, recovery procedures, refunds, legal pages and end-to-end QA.

## 11. Recommended future development

1. Add an authenticated buyer account and purchases page.
2. Add download audit records and short-lived download grants.
3. Add true preview transcoding to 60 seconds using a server-side media worker.
4. Add admin management for licence templates, coupon codes, social links and featured beats.
5. Add refund, reversal and payment-reconciliation tools.
6. Add automated tests for webhook signatures and amount/currency verification.
7. Add durable rate limiting and monitoring.
8. Add a secure admin fulfilment-retry workflow.

---

Built for TOOLZ MR. PRODUCER · Black / Silver Edition
#   t o o l z s o u n d  
 