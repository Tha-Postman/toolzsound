
import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import morgan from "morgan";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const app = express();

const SITE_URL = (process.env.SITE_URL || "").replace(/\/+$/, "");
const ORIGINAL_BUCKET = "originals";
const PREVIEW_BUCKET = "previews";

const DOWNLOAD_LINK_SECONDS = 72 * 60 * 60;
const PREVIEW_LINK_SECONDS = 5 * 60;
const STALE_FULFILLMENT_MINUTES = 10;

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map(x => x.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const parseCurrencies = (value, fallback = ["NGN"]) =>
  (value || fallback.join(","))
    .split(",")
    .map(x => x.trim().toUpperCase())
    .filter(x => ["NGN", "USD"].includes(x));

const paystackCurrencies = parseCurrencies(
  process.env.PAYSTACK_CURRENCIES
);

const flutterwaveCurrencies = parseCurrencies(
  process.env.FLUTTERWAVE_CURRENCIES
);

const nowpaymentsCurrency = (
  process.env.NOWPAYMENTS_PRICE_CURRENCY || "USD"
).toUpperCase();

const required = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SITE_URL"
];

for (const key of required) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
  }
}

const admin = createClient(
  process.env.SUPABASE_URL || "https://placeholder.supabase.co",
  process.env.SUPABASE_SERVICE_ROLE_KEY || "placeholder",
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
);

app.disable("x-powered-by");

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: false
}));

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);

    const normalized = origin.replace(/\/+$/, "");

    if (allowedOrigins.includes(normalized)) {
      return callback(null, true);
    }

    if (
      process.env.NODE_ENV !== "production" &&
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)
    ) {
      return callback(null, true);
    }

    return callback(new Error("Origin not allowed"));
  }
}));

app.use(morgan("tiny"));

// Webhooks must receive the original body for signature verification.
app.use(
  "/api/webhooks",
  express.raw({ type: "application/json", limit: "1mb" })
);

app.use(express.json({ limit: "1mb" }));

const jsonError = (res, status, error, extra = {}) =>
  res.status(status).json({ error, ...extra });

const cleanText = (value, max = 200) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

const validEmail = value =>
  typeof value === "string" &&
  value.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const escapeHtml = value =>
  String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);

const amountSubunits = amount =>
  Math.round(Number(amount) * 100);

const amountsMatch = (a, b) =>
  Number.isFinite(Number(a)) &&
  Number.isFinite(Number(b)) &&
  Math.round(Number(a) * 100) === Math.round(Number(b) * 100);

const randomReference = () =>
  `TM_${Date.now()}_${crypto.randomBytes(12).toString("hex")}`;

const safeEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;

  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length &&
    crypto.timingSafeEqual(left, right);
};

const parseWebhookBody = req => {
  if (!Buffer.isBuffer(req.body)) {
    throw new Error("Webhook request body was not received correctly.");
  }

  return JSON.parse(req.body.toString("utf8"));
};

const sortObject = value => {
  if (Array.isArray(value)) return value.map(sortObject);

  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((result, key) => {
      result[key] = sortObject(value[key]);
      return result;
    }, {});
  }

  return value;
};

function getPaymentOptions() {
  const paystackEnabled = Boolean(process.env.PAYSTACK_SECRET_KEY);
  const flutterwaveEnabled = Boolean(process.env.FLUTTERWAVE_SECRET_KEY);

  const nowpaymentsEnabled = Boolean(
    process.env.NOWPAYMENTS_API_KEY &&
    process.env.NOWPAYMENTS_IPN_SECRET &&
    nowpaymentsCurrency === "USD"
  );

  return {
    paystack: {
      enabled: paystackEnabled,
      currencies: paystackEnabled ? paystackCurrencies : []
    },
    flutterwave: {
      enabled: flutterwaveEnabled,
      currencies: flutterwaveEnabled ? flutterwaveCurrencies : []
    },
    nowpayments: {
      enabled: nowpaymentsEnabled,
      currencies: nowpaymentsEnabled ? ["USD"] : []
    }
  };
}

function gatewaySupports(gateway, currency) {
  const options = getPaymentOptions();

  return Boolean(
    options[gateway]?.enabled &&
    options[gateway].currencies.includes(currency)
  );
}

function assertServerConfig() {
  if (
    !process.env.SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    !SITE_URL
  ) {
    throw new Error("The server is not fully configured.");
  }

  if (
    process.env.NODE_ENV === "production" &&
    !SITE_URL.startsWith("https://")
  ) {
    throw new Error("SITE_URL must use HTTPS in production.");
  }
}

async function sendBrevo(to, subject, html) {
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) {
    throw new Error("Brevo email delivery is not configured.");
  }

  const response = await fetch(
    "https://api.brevo.com/v3/smtp/email",
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": process.env.BREVO_API_KEY,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        sender: {
          name: process.env.BREVO_SENDER_NAME || "TOOLZ MR. PRODUCER",
          email: process.env.BREVO_SENDER_EMAIL
        },
        to: [{ email: to }],
        subject,
        htmlContent: html
      }),
      signal: AbortSignal.timeout(20000)
    }
  );

  if (!response.ok) {
    const details = await response.text();
    console.error("Brevo delivery failed:", details);
    throw new Error("The purchase email could not be sent.");
  }

  return response.json().catch(() => ({}));
}


// ---------------------------------------------------------------------
// PRODUCER AUTHENTICATION HELPERS
// ---------------------------------------------------------------------

const AUTH_RESET_SECONDS = 30 * 60;
const AUTH_EMAIL_CODE_SECONDS = 10 * 60;

// Basic per-instance rate limiting.
// Database-backed expiry and one-time-use checks provide additional protection.
// Persistent, shared rate limiting through Supabase.
function hashAuthRateLimitKey(key) {
  return crypto
    .createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY)
    .update(String(key))
    .digest("hex");
}

async function checkAuthRateLimit(key, maxAttempts, windowMs) {
  const { data, error } = await admin.rpc(
    "consume_producer_auth_rate_limit",
    {
      p_key_hash: hashAuthRateLimitKey(key),
      p_max_attempts: maxAttempts,
      p_window_seconds: Math.ceil(windowMs / 1000)
    }
  );

  if (error) {
    console.error("Persistent auth rate-limit error:", error);
    throw new Error("Security verification is temporarily unavailable.");
  }

  return data === true;
}

function requestIp(req) {
  return cleanText(req.ip || req.socket?.remoteAddress || "unknown", 100);
}

function hashResetToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function hashEmailCode(userId, email, code) {
  return crypto
    .createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY)
    .update(`${userId}:${email}:${code}`)
    .digest("hex");
}

async function getProducerByEmail(email) {
  const { data: admins, error } = await admin
    .from("producer_admins")
    .select("user_id");

  if (error) throw error;

  for (const record of admins || []) {
    const { data, error: userError } =
      await admin.auth.admin.getUserById(record.user_id);

    if (userError || !data?.user) continue;

    if (
      String(data.user.email || "").toLowerCase() ===
      email.toLowerCase()
    ) {
      return data.user;
    }
  }

  return null;
}

async function getAuthenticatedProducer(req) {
  const authorization = req.headers.authorization || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);

  if (!match) return null;

  const { data, error } = await admin.auth.getUser(match[1]);

  if (error || !data?.user) return null;

  const { data: producer, error: producerError } = await admin
    .from("producer_admins")
    .select("user_id")
    .eq("user_id", data.user.id)
    .maybeSingle();

  if (producerError || !producer) return null;

  return data.user;
}

async function emailAlreadyBelongsToAnotherUser(email, currentUserId) {
  const normalizedEmail = email.toLowerCase();
  const perPage = 1000;

  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage
    });

    if (error) throw error;

    const users = data?.users || [];

    const existing = users.find(user =>
      String(user.email || "").toLowerCase() === normalizedEmail &&
      user.id !== currentUserId
    );

    if (existing) return true;

    if (users.length < perPage) return false;
  }
}

async function createOrder(body) {
  const beatId = cleanText(body?.beat_id, 100);
  const offerId = cleanText(body?.offer_id, 100);
  const currency = cleanText(body?.currency, 3).toUpperCase();
  const buyerName = cleanText(body?.buyer_name, 120);
  const buyerEmail = cleanText(body?.buyer_email, 254).toLowerCase();
  const buyerCountry = cleanText(body?.buyer_country, 100);
  const gateway = cleanText(body?.gateway, 30).toLowerCase();

  if (!beatId || !offerId || !buyerName || !buyerEmail || !buyerCountry) {
    throw new Error("Please complete all required checkout details.");
  }

  if (!validEmail(buyerEmail)) {
    throw new Error("Please enter a valid email address.");
  }

  if (body?.accepted_agreement !== true) {
    throw new Error("You must accept the licence agreement.");
  }

  if (!["NGN", "USD"].includes(currency)) {
    throw new Error("Unsupported purchase currency.");
  }

  if (!["paystack", "flutterwave", "nowpayments"].includes(gateway)) {
    throw new Error("Unsupported payment method.");
  }

  if (!gatewaySupports(gateway, currency)) {
    throw new Error(
      "This payment method is not currently available for the selected currency."
    );
  }

  const { data: beat, error: beatError } = await admin
    .from("beats")
    .select("id,title,agreement_text,is_published")
    .eq("id", beatId)
    .eq("is_published", true)
    .single();

  if (beatError || !beat) {
    throw new Error("This beat is unavailable.");
  }

  if (!cleanText(beat.agreement_text, 20000)) {
    throw new Error("The licence agreement is unavailable.");
  }

  const { data: offer, error: offerError } = await admin
    .from("offers")
    .select("id,beat_id,label,format,price_ngn,price_usd,file_path")
    .eq("id", offerId)
    .eq("beat_id", beatId)
    .single();

  if (offerError || !offer || !offer.file_path) {
    throw new Error("The selected licence or audio file is unavailable.");
  }

  const amount = Number(
    currency === "NGN" ? offer.price_ngn : offer.price_usd
  );

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(
      `This licence does not have a valid ${currency} price.`
    );
  }

  const reference = randomReference();

  const { data: order, error: insertError } = await admin
    .from("orders")
    .insert({
      reference,
      beat_id: beat.id,
      offer_id: offer.id,
      beat_title: beat.title,
      offer_label: offer.label,
      buyer_name: buyerName,
      buyer_email: buyerEmail,
      buyer_country: buyerCountry,
      amount,
      currency,
      gateway,
      status: "pending",
      accepted_agreement: true,
      agreement_snapshot: beat.agreement_text
    })
    .select()
    .single();

  if (insertError || !order) {
    console.error("Order creation failed:", insertError);
    throw new Error("Could not create your order. Please try again.");
  }

  return {
    order,
    amount,
    reference,
    buyerName,
    buyerEmail,
    currency,
    gateway
  };
}

// ---------------------------------------------------------------------
// Payment initialization
// ---------------------------------------------------------------------

async function paystackInit(order) {
  if (!process.env.PAYSTACK_SECRET_KEY) {
    throw new Error("Paystack is not configured.");
  }

  const response = await fetch(
    "https://api.paystack.co/transaction/initialize",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: order.buyerEmail,
        amount: amountSubunits(order.amount),
        currency: order.currency,
        reference: order.reference,
        callback_url:
          `${SITE_URL}/success.html?reference=${encodeURIComponent(order.reference)}`
      }),
      signal: AbortSignal.timeout(20000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.status || !data.data?.authorization_url) {
    throw new Error(data.message || "Paystack could not start the payment.");
  }

  return data.data.authorization_url;
}

async function flutterwaveInit(order) {
  if (!process.env.FLUTTERWAVE_SECRET_KEY) {
    throw new Error("Flutterwave is not configured.");
  }

  const response = await fetch(
    "https://api.flutterwave.com/v3/payments",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        tx_ref: order.reference,
        amount: order.amount,
        currency: order.currency,
        redirect_url:
          `${SITE_URL}/success.html?reference=${encodeURIComponent(order.reference)}`,
        customer: {
          email: order.buyerEmail,
          name: order.buyerName
        },
        customizations: {
          title: "TOOLZ MR. PRODUCER",
          description: "Beat licence purchase"
        }
      }),
      signal: AbortSignal.timeout(20000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok || data.status !== "success" || !data.data?.link) {
    throw new Error(data.message || "Flutterwave could not start the payment.");
  }

  return data.data.link;
}

async function nowpaymentsInit(order) {
  if (!process.env.NOWPAYMENTS_API_KEY) {
    throw new Error("NOWPayments is not configured.");
  }

  if (order.currency !== "USD" || nowpaymentsCurrency !== "USD") {
    throw new Error(
      "Crypto checkout is currently configured for USD-priced offers only."
    );
  }

  const response = await fetch(
    "https://api.nowpayments.io/v1/payment",
    {
      method: "POST",
      headers: {
        "x-api-key": process.env.NOWPAYMENTS_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        price_amount: order.amount,
        price_currency: "usd",
        pay_currency: "btc",
        order_id: order.reference,
        order_description:
          `${order.order.beat_title} — ${order.order.offer_label}`,
        ipn_callback_url: `${SITE_URL}/api/webhooks/nowpayments`,
        success_url:
          `${SITE_URL}/success.html?reference=${encodeURIComponent(order.reference)}`,
        cancel_url: `${SITE_URL}/checkout.html`
      }),
      signal: AbortSignal.timeout(20000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.payment_url) {
    throw new Error(data.message || "NOWPayments could not start the payment.");
  }

  return data.payment_url;
}

// ---------------------------------------------------------------------
// Order fulfilment
// ---------------------------------------------------------------------

async function claimFulfillment(order) {
  const now = new Date().toISOString();

  // First claim orders that have never been sent or whose last attempt failed.
  const { data: normalClaim, error: normalError } = await admin
    .from("orders")
    .update({
      fulfillment_status: "sending",
      fulfillment_attempted_at: now
    })
    .eq("id", order.id)
    .eq("status", "paid")
    .is("email_sent_at", null)
    .in("fulfillment_status", ["pending", "failed"])
    .select("id")
    .maybeSingle();

  if (normalError) throw normalError;
  if (normalClaim) return true;

  // Recover a previous attempt that was interrupted while marked "sending".
  const staleBefore = new Date(
    Date.now() - STALE_FULFILLMENT_MINUTES * 60 * 1000
  ).toISOString();

  const { data: staleClaim, error: staleError } = await admin
    .from("orders")
    .update({
      fulfillment_status: "sending",
      fulfillment_attempted_at: now
    })
    .eq("id", order.id)
    .eq("status", "paid")
    .is("email_sent_at", null)
    .eq("fulfillment_status", "sending")
    .lt("fulfillment_attempted_at", staleBefore)
    .select("id")
    .maybeSingle();

  if (staleError) throw staleError;

  return Boolean(staleClaim);
}

async function deliverPaidOrder(order) {
  if (order.email_sent_at) return;

  const claimed = await claimFulfillment(order);

  if (!claimed) return;

  try {
    const { data: offer, error: offerError } = await admin
      .from("offers")
      .select("file_path")
      .eq("id", order.offer_id)
      .single();

    if (offerError || !offer?.file_path) {
      throw new Error("The purchased audio file could not be found.");
    }

    const { data: signed, error: signedError } = await admin
      .storage
      .from(ORIGINAL_BUCKET)
      .createSignedUrl(offer.file_path, DOWNLOAD_LINK_SECONDS);

    if (signedError || !signed?.signedUrl) {
      throw new Error("Could not create the secure download link.");
    }

    const safeTitle = escapeHtml(order.beat_title);
    const safeOffer = escapeHtml(order.offer_label);
    const downloadUrl = escapeHtml(signed.signedUrl);

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#222">
        <h2>Purchase confirmed</h2>
        <p>Thank you for purchasing from TOOLZ MR. PRODUCER.</p>
        <p><strong>Beat:</strong> ${safeTitle}</p>
        <p><strong>Licence:</strong> ${safeOffer}</p>
        <p><strong>Order reference:</strong> ${escapeHtml(order.reference)}</p>
        <p>
          <a href="${downloadUrl}"
             style="display:inline-block;padding:14px 22px;background:#171717;color:#fff;text-decoration:none">
            Download your purchased audio
          </a>
        </p>
        <p>This secure download link expires in 72 hours. Keep this email as your purchase record.</p>
      </div>
    `;

    await sendBrevo(
      order.buyer_email,
      "Your TOOLZ MR. PRODUCER purchase",
      html
    );

    const sentAt = new Date();

    const { error: completeError } = await admin
      .from("orders")
      .update({
        fulfillment_status: "sent",
        email_sent_at: sentAt.toISOString(),
        download_url_expires_at: new Date(
          sentAt.getTime() + DOWNLOAD_LINK_SECONDS * 1000
        ).toISOString()
      })
      .eq("id", order.id)
      .eq("status", "paid");

    if (completeError) throw completeError;
  } catch (error) {
    const { error: failureUpdateError } = await admin
      .from("orders")
      .update({
        fulfillment_status: "failed"
      })
      .eq("id", order.id)
      .eq("status", "paid")
      .eq("fulfillment_status", "sending");

    if (failureUpdateError) {
      console.error(
        "Could not record fulfilment failure:",
        failureUpdateError
      );
    }

    throw error;
  }
}

async function markPaid(reference, gateway, providerReference) {
  const { data: existing, error: lookupError } = await admin
    .from("orders")
    .select("*")
    .eq("reference", reference)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (!existing) throw new Error("Payment order was not found.");

  if (existing.gateway !== gateway) {
    throw new Error("Payment provider does not match the order.");
  }

  if (!["pending", "paid"].includes(existing.status)) {
    throw new Error("This order is not eligible for fulfilment.");
  }

  let order = existing;

  if (existing.status === "pending") {
    const { data: updated, error: updateError } = await admin
      .from("orders")
      .update({
        status: "paid",
        provider_reference: String(providerReference || reference),
        paid_at: new Date().toISOString()
      })
      .eq("id", existing.id)
      .eq("status", "pending")
      .select()
      .maybeSingle();

    if (updateError) throw updateError;

    if (updated) {
      order = updated;
    } else {
      const { data: latest, error: latestError } = await admin
        .from("orders")
        .select("*")
        .eq("id", existing.id)
        .single();

      if (latestError || !latest || latest.status !== "paid") {
        throw new Error("Could not safely confirm this order.");
      }

      order = latest;
    }
  }

  await deliverPaidOrder(order);

  return order;
}


// ---------------------------------------------------------------------
// PRODUCER PASSWORD RECOVERY
// ---------------------------------------------------------------------


app.post("/api/auth/forgot-password", async (req, res) => {
  try {
    assertServerConfig();

    const email = cleanText(req.body?.email, 254).toLowerCase();
    const ip = requestIp(req);

    const genericMessage =
      "If the account exists, a password-reset link will be sent shortly.";

    // Limit requests by IP address.
    if (
      !(await checkAuthRateLimit(
        `reset-ip:${ip}`,
        10,
        60 * 60 * 1000
      ))
    ) {
      res.set("Cache-Control", "no-store");
      return res.json({ message: genericMessage });
    }

    if (!validEmail(email)) {
      res.set("Cache-Control", "no-store");
      return res.json({ message: genericMessage });
    }

    // Limit requests for each email address.
    // const userKey = hashResetToken(email);

    const user = await getProducerByEmail(email);

    // Do not reveal whether an email belongs to the producer account.
    if (!user) {
      res.set("Cache-Control", "no-store");
      return res.json({ message: genericMessage });
    }

    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashResetToken(token);

    const expiresAt = new Date(
      Date.now() + AUTH_RESET_SECONDS * 1000
    ).toISOString();

    // Invalidate older outstanding reset tokens.
    const { error: deleteError } = await admin
      .from("producer_password_resets")
      .delete()
      .eq("user_id", user.id)
      .is("used_at", null);

    if (deleteError) throw deleteError;

    const { error: insertError } = await admin
      .from("producer_password_resets")
      .insert({
        user_id: user.id,
        token_hash: tokenHash,
        expires_at: expiresAt
      });

    if (insertError) throw insertError;

    // The token is in the fragment, not the HTTP query string.
    const resetUrl =
      `${SITE_URL}/reset-password.html#token=${encodeURIComponent(token)}`;

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#222">
        <h2>Password reset request</h2>
        <p>A password reset was requested for your TOOLZ MR. PRODUCER account.</p>
        <p>
          <a href="${escapeHtml(resetUrl)}"
             style="display:inline-block;padding:14px 22px;background:#171717;color:#fff;text-decoration:none">
            Reset my password
          </a>
        </p>
        <p>This link expires in 30 minutes and can only be used once.</p>
        <p>If you did not request this, you can safely ignore this email.</p>
      </div>
    `;

    await sendBrevo(
      email,
      "Reset your producer account password",
      html
    );

    res.set("Cache-Control", "no-store");
    res.json({ message: genericMessage });

  } catch (error) {
    console.error("Password reset request error:", error);
    jsonError(res, 500, "Could not process the password-reset request.");
  }
});


app.post("/api/auth/reset-password", async (req, res) => {
  try {
    assertServerConfig();

        const ip = requestIp(req);

    if (
      !(await checkAuthRateLimit(
        `reset-complete-ip:${ip}`,
        20,
        60 * 60 * 1000
      ))
    ) {
      res.set("Cache-Control", "no-store");
      return jsonError(
        res,
        429,
        "Too many password-reset attempts. Please try again later."
      );
    }

    const token = cleanText(req.body?.token, 100);
    const password = typeof req.body?.password === "string"
      ? req.body.password
      : "";

    if (!/^[a-f0-9]{64}$/i.test(token)) {
      return jsonError(res, 400, "This reset link is invalid or expired.");
    }

    if (password.length < 10 || password.length > 128) {
      return jsonError(
        res,
        400,
        "Your password must be between 10 and 128 characters."
      );
    }

    const tokenHash = hashResetToken(token);

    const { data: reset, error } = await admin
      .from("producer_password_resets")
      .select("id,user_id,expires_at,used_at")
      .eq("token_hash", tokenHash)
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (error) throw error;

    if (!reset) {
      return jsonError(res, 400, "This reset link is invalid or expired.");
    }

    const { data: producer, error: producerError } = await admin
      .from("producer_admins")
      .select("user_id")
      .eq("user_id", reset.user_id)
      .maybeSingle();

    if (producerError) throw producerError;

    if (!producer) {
      return jsonError(res, 400, "This reset link is invalid or expired.");
    }

    // Claim the token before changing the password.
    // A failed password update requires a fresh reset request.
    const { data: claimed, error: claimError } = await admin
      .from("producer_password_resets")
      .update({ used_at: new Date().toISOString() })
      .eq("id", reset.id)
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("id")
      .maybeSingle();

    if (claimError) throw claimError;

    if (!claimed) {
      return jsonError(res, 400, "This reset link is invalid or expired.");
    }

    const { error: passwordError } =
      await admin.auth.admin.updateUserById(reset.user_id, {
        password
      });

    if (passwordError) {
      console.error("Password update failed:", passwordError);
      return jsonError(res, 500, "Could not update your password. Request a new reset link.");
    }

    // Invalidate every other outstanding reset token for this account.
    await admin
      .from("producer_password_resets")
      .delete()
      .eq("user_id", reset.user_id)
      .is("used_at", null);

    res.set("Cache-Control", "no-store");
    res.json({ message: "Your password has been updated successfully." });
  } catch (error) {
    console.error("Password reset completion error:", error);
    jsonError(res, 500, "Could not complete the password reset.");
  }
});

// ---------------------------------------------------------------------
// PRODUCER EMAIL CHANGE — REQUEST CODE
// ---------------------------------------------------------------------

app.post("/api/auth/email-change/request", async (req, res) => {
  try {
    assertServerConfig();

    const user = await getAuthenticatedProducer(req);

    if (!user) {
      return jsonError(res, 401, "Please sign in to your producer account.");
    }

    const email = cleanText(req.body?.email, 254).toLowerCase();

    if (!validEmail(email)) {
      return jsonError(res, 400, "Please enter a valid email address.");
    }

    if (email === String(user.email || "").toLowerCase()) {
      return jsonError(res, 400, "This is already your current email address.");
    }

    const ip = requestIp(req);

    if (
      !(await checkAuthRateLimit(
        `email-change-ip:${ip}`,
        10,
        60 * 60 * 1000
      )) ||
      !(await checkAuthRateLimit(
        `email-change-user:${user.id}`,
        5,
        60 * 60 * 1000
      ))
    ) {
      return jsonError(
        res,
        429,
        "Too many verification requests. Please try again later."
      );
    }

    if (await emailAlreadyBelongsToAnotherUser(email, user.id)) {
      return jsonError(
        res,
        400,
        "This email address is already associated with another account."
      );
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    const codeHash = hashEmailCode(user.id, email, code);

    const expiresAt = new Date(
      Date.now() + AUTH_EMAIL_CODE_SECONDS * 1000
    ).toISOString();

    // Remove previous outstanding codes for this account.
    const { error: deleteError } = await admin
      .from("producer_email_change_codes")
      .delete()
      .eq("user_id", user.id)
      .is("verified_at", null);

    if (deleteError) throw deleteError;

    const { error: insertError } = await admin
      .from("producer_email_change_codes")
      .insert({
        user_id: user.id,
        new_email: email,
        code_hash: codeHash,
        expires_at: expiresAt,
        attempts: 0
      });

    if (insertError) throw insertError;

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#222">
        <h2>Confirm your new email address</h2>
        <p>Use this verification code to change your TOOLZ MR. PRODUCER login email:</p>
        <p style="font-size:30px;font-weight:bold;letter-spacing:8px">
          ${escapeHtml(code)}
        </p>
        <p>This code expires in 10 minutes and can be used only once.</p>
        <p>If you did not request this change, you can ignore this email.</p>
      </div>
    `;

    await sendBrevo(email, "Your producer email verification code", html);

    res.set("Cache-Control", "no-store");
    res.json({
      message: "A verification code has been sent to your new email address."
    });
  } catch (error) {
    console.error("Email change request error:", error);
    jsonError(res, 500, "Could not send the email verification code.");
  }
});

// ---------------------------------------------------------------------
// PRODUCER EMAIL CHANGE — VERIFY CODE
// ---------------------------------------------------------------------

app.post("/api/auth/email-change/verify", async (req, res) => {
  try {
    assertServerConfig();

    const user = await getAuthenticatedProducer(req);

    if (!user) {
      return jsonError(res, 401, "Please sign in to your producer account.");
    }

    const email = cleanText(req.body?.email, 254).toLowerCase();
    const code = cleanText(req.body?.code, 6);

    if (!validEmail(email) || !/^\d{6}$/.test(code)) {
      return jsonError(res, 400, "Invalid or expired verification code.");
    }


    const ip = requestIp(req);

      if (
        !(await checkAuthRateLimit(
          `email-verify-ip:${ip}`,
          20,
          60 * 60 * 1000
        )) ||
        !(await checkAuthRateLimit(
          `email-verify-user:${user.id}`,
          10,
          60 * 60 * 1000
        ))
      ) {
        res.set("Cache-Control", "no-store");
        return jsonError(
          res,
          429,
          "Too many verification attempts. Please try again later."
        );
      }


    const { data: record, error } = await admin
      .from("producer_email_change_codes")
      .select("id,user_id,new_email,code_hash,attempts,expires_at,verified_at")
      .eq("user_id", user.id)
      .eq("new_email", email)
      .is("verified_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    if (!record || record.attempts >= 5) {
      return jsonError(res, 400, "Invalid or expired verification code.");
    }

    const submittedHash = hashEmailCode(user.id, email, code);

    if (!safeEqual(submittedHash, record.code_hash)) {
      const { error: attemptError } = await admin
        .from("producer_email_change_codes")
        .update({ attempts: record.attempts + 1 })
        .eq("id", record.id)
        .eq("attempts", record.attempts)
        .is("verified_at", null);

      if (attemptError) throw attemptError;

      return jsonError(res, 400, "Invalid or expired verification code.");
    }

    if (await emailAlreadyBelongsToAnotherUser(email, user.id)) {
      return jsonError(
        res,
        400,
        "This email address is already associated with another account."
      );
    }

    // Mark the code as used before changing the Auth email.
    const { data: claimed, error: claimError } = await admin
      .from("producer_email_change_codes")
      .update({ verified_at: new Date().toISOString() })
      .eq("id", record.id)
      .eq("attempts", record.attempts)
      .is("verified_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("id")
      .maybeSingle();

    if (claimError) throw claimError;

    if (!claimed) {
      return jsonError(res, 400, "Invalid or expired verification code.");
    }

    const { error: updateError } =
      await admin.auth.admin.updateUserById(user.id, {
        email,
        email_confirm: true
      });

    if (updateError) {
      console.error("Producer email update failed:", updateError);
      return jsonError(
        res,
        500,
        "The email could not be updated. Please request a new verification code."
      );
    }

    res.set("Cache-Control", "no-store");
    res.json({
      message: "Your producer login email has been updated successfully.",
      email
    });
  } catch (error) {
    console.error("Email change verification error:", error);
    jsonError(res, 500, "Could not verify the new email address.");
  }
});


// ---------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/payment-options", (req, res) => {
  res.json(getPaymentOptions());
});

app.get("/api/beats/:id/preview", async (req, res) => {
  try {
    assertServerConfig();

    const beatId = cleanText(req.params.id, 100);

    if (!beatId) {
      return jsonError(res, 400, "Invalid beat.");
    }

    const { data: beat, error } = await admin
      .from("beats")
      .select("id,preview_path,is_published")
      .eq("id", beatId)
      .eq("is_published", true)
      .single();

    if (error) {
      console.error("Preview database error:", error);
      return jsonError(res, 500, "Could not retrieve the preview record.");
    }

    if (!beat?.preview_path) {
      return jsonError(res, 404, "Preview is unavailable.");
    }

    const { data, error: signError } = await admin
      .storage
      .from(PREVIEW_BUCKET)
      .createSignedUrl(beat.preview_path, PREVIEW_LINK_SECONDS);

    if (signError) {
      console.error("Preview Storage signing error:", {
        message: signError.message,
        name: signError.name,
        status: signError.status,
        statusCode: signError.statusCode
      });

      return jsonError(res, 500, "Could not prepare the preview.");
    }

    if (!data?.signedUrl) {
      console.error("Preview signing returned no signed URL.");
      return jsonError(res, 500, "Could not prepare the preview.");
    }

    res.set("Cache-Control", "no-store");

    res.json({
      preview_url: data.signedUrl,
      expires_in: PREVIEW_LINK_SECONDS
    });
  } catch (error) {
    console.error("Preview error:", error);
    jsonError(res, 500, "Could not load the preview.");
  }
});

app.post("/api/checkout", async (req, res) => {
  let reference;

  try {
    assertServerConfig();

    const checkout = await createOrder(req.body);
    reference = checkout.reference;

    const order = {
      ...checkout,
      order: checkout.order
    };

    let paymentUrl;

    if (order.gateway === "paystack") {
      paymentUrl = await paystackInit(order);
    } else if (order.gateway === "flutterwave") {
      paymentUrl = await flutterwaveInit(order);
    } else if (order.gateway === "nowpayments") {
      paymentUrl = await nowpaymentsInit(order);
    }

    if (!paymentUrl || !/^https:\/\//i.test(paymentUrl)) {
      throw new Error("The payment provider returned an invalid payment link.");
    }

    res.json({
      authorization_url: paymentUrl,
      payment_url: paymentUrl,
      reference
    });
  } catch (error) {
    // Do not mark the order failed here.
    // A provider may have created a payment even if our request timed out
    // or its response was lost. The verified webhook must still be able
    // to confirm and fulfil that order.

    console.error("Checkout error:", error);

    jsonError(
      res,
      reference ? 502 : 400,
      error.message || "Could not start checkout.",
      reference ? { reference } : {}
    );
  }
});

app.get("/api/payment-status", async (req, res) => {
  try {
    assertServerConfig();

    const reference = cleanText(req.query.reference, 100);

    if (!/^TM_[0-9]+_[a-f0-9]{24}$/.test(reference)) {
      return jsonError(res, 400, "Invalid payment reference.");
    }

    const { data: order, error } = await admin
      .from("orders")
      .select("status,reference,fulfillment_status,email_sent_at")
      .eq("reference", reference)
      .maybeSingle();

    if (error) throw error;
    if (!order) return jsonError(res, 404, "Order not found.");

    res.set("Cache-Control", "no-store");

    res.json({
      status: order.status,
      fulfillment_status: order.fulfillment_status,
      email_sent: Boolean(order.email_sent_at)
    });
  } catch (error) {
    console.error("Payment status error:", error);
    jsonError(res, 500, "Could not check payment status.");
  }
});

// ---------------------------------------------------------------------
// Paystack webhook
// ---------------------------------------------------------------------

app.post("/api/webhooks/paystack", async (req, res) => {
  try {
    assertServerConfig();

    const signature = req.headers["x-paystack-signature"];
    const secret = process.env.PAYSTACK_SECRET_KEY;

    if (!secret || !Buffer.isBuffer(req.body)) {
      return jsonError(res, 401, "Invalid webhook.");
    }

    const expected = crypto
      .createHmac("sha512", secret)
      .update(req.body)
      .digest("hex");

    if (!safeEqual(signature, expected)) {
      return jsonError(res, 401, "Invalid webhook signature.");
    }

    const event = parseWebhookBody(req);

    if (event.event === "charge.success") {
      const reference = cleanText(event.data?.reference, 100);

      if (!reference) {
        return jsonError(res, 400, "Missing payment reference.");
      }

      const verification = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: {
            Authorization: `Bearer ${secret}`
          },
          signal: AbortSignal.timeout(20000)
        }
      );

      const result = await verification.json().catch(() => ({}));
      const transaction = result.data;

      if (
        !verification.ok ||
        !result.status ||
        transaction?.status !== "success" ||
        transaction?.reference !== reference
      ) {
        return jsonError(
          res,
          400,
          "Paystack transaction verification failed."
        );
      }

      const { data: order, error } = await admin
        .from("orders")
        .select("amount,currency,gateway")
        .eq("reference", reference)
        .maybeSingle();

      if (error) throw error;

      if (
        !order ||
        order.gateway !== "paystack" ||
        Number(transaction.amount) !== amountSubunits(order.amount) ||
        transaction.currency !== order.currency
      ) {
        return jsonError(
          res,
          400,
          "Payment details do not match the order."
        );
      }

      await markPaid(reference, "paystack", transaction.id);
    }

    res.json({ received: true });
  } catch (error) {
    console.error("Paystack webhook error:", error);
    jsonError(res, 500, "Paystack webhook processing failed.");
  }
});

// ---------------------------------------------------------------------
// Flutterwave webhook
// ---------------------------------------------------------------------

app.post("/api/webhooks/flutterwave", async (req, res) => {
  try {
    assertServerConfig();

    const secretHash = process.env.FLUTTERWAVE_SECRET_HASH;
    const receivedHash = req.headers["verif-hash"];

    if (!secretHash || !safeEqual(receivedHash, secretHash)) {
      return jsonError(res, 401, "Invalid webhook signature.");
    }

    const event = parseWebhookBody(req);
    const transactionId = event.data?.id;

    if (event.data?.status === "successful" && transactionId) {
      const verification = await fetch(
        `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(transactionId)}/verify`,
        {
          headers: {
            Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`
          },
          signal: AbortSignal.timeout(20000)
        }
      );

      const result = await verification.json().catch(() => ({}));
      const transaction = result.data;
      const reference = transaction?.tx_ref;

      if (
        !verification.ok ||
        result.status !== "success" ||
        transaction?.status !== "successful" ||
        !reference
      ) {
        return jsonError(
          res,
          400,
          "Flutterwave transaction verification failed."
        );
      }

      const { data: order, error } = await admin
        .from("orders")
        .select("amount,currency,gateway")
        .eq("reference", reference)
        .maybeSingle();

      if (error) throw error;

      if (
        !order ||
        order.gateway !== "flutterwave" ||
        !amountsMatch(transaction.amount, order.amount) ||
        transaction.currency !== order.currency
      ) {
        return jsonError(
          res,
          400,
          "Payment details do not match the order."
        );
      }

      await markPaid(reference, "flutterwave", transaction.id);
    }

    res.json({ received: true });
  } catch (error) {
    console.error("Flutterwave webhook error:", error);
    jsonError(res, 500, "Flutterwave webhook processing failed.");
  }
});

// ---------------------------------------------------------------------
// NOWPayments IPN webhook
// ---------------------------------------------------------------------

app.post("/api/webhooks/nowpayments", async (req, res) => {
  try {
    assertServerConfig();

    const secret = process.env.NOWPAYMENTS_IPN_SECRET;
    const signature = req.headers["x-nowpayments-sig"];

    if (!secret || !Buffer.isBuffer(req.body)) {
      return jsonError(res, 401, "Invalid IPN.");
    }

    const event = parseWebhookBody(req);
    const canonical = JSON.stringify(sortObject(event));

    const expected = crypto
      .createHmac("sha512", secret)
      .update(canonical)
      .digest("hex");

    if (!safeEqual(signature, expected)) {
      return jsonError(res, 401, "Invalid IPN signature.");
    }

    if (event.payment_status === "finished") {
      const reference = cleanText(event.order_id, 100);
      const paymentId = cleanText(String(event.payment_id ?? ""), 100);

      if (!reference || !paymentId) {
        return jsonError(res, 400, "Missing crypto payment details.");
      }

      const { data: order, error } = await admin
        .from("orders")
        .select("amount,currency,gateway")
        .eq("reference", reference)
        .maybeSingle();

      if (error) throw error;

      if (
        !order ||
        order.gateway !== "nowpayments" ||
        order.currency !== "USD" ||
        !amountsMatch(event.price_amount, order.amount) ||
        String(event.price_currency || "").toUpperCase() !== "USD"
      ) {
        return jsonError(
          res,
          400,
          "Crypto payment details do not match the order."
        );
      }

      await markPaid(reference, "nowpayments", paymentId);
    }

    res.json({ received: true });
  } catch (error) {
    console.error("NOWPayments webhook error:", error);
    jsonError(res, 500, "NOWPayments webhook processing failed.");
  }
});

// ---------------------------------------------------------------------
// API fallback and general error handler
// ---------------------------------------------------------------------

app.use("/api", (req, res) =>
  jsonError(res, 404, "API route not found.")
);

app.use((error, req, res, next) => {
  console.error("Server error:", error.message || error);

  if (res.headersSent) return next(error);

  jsonError(res, 500, "An unexpected server error occurred.");
});

if (process.env.NODE_ENV !== "production") {
  const port = Number(process.env.PORT || 3000);

  app.listen(port, () => {
    console.log(
      `TOOLZ MR. PRODUCER server listening on port ${port}`
    );
  });
}

export default app;
