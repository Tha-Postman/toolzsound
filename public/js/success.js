
const params = new URLSearchParams(location.search);

const reference =
  params.get("reference") ||
  params.get("trxref") ||
  params.get("payment_id");

const title = document.querySelector("#successTitle");
const message = document.querySelector("#successMessage");

const MAX_ATTEMPTS = 10;
const CHECK_INTERVAL = 3000;

const wait = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function checkPayment() {
  if (!reference) {
    title.textContent = "Payment not confirmed";
    message.textContent =
      "No payment reference was provided. If you completed payment, contact the producer with your receipt.";
    return;
  }

  title.textContent = "Verifying your payment…";
  message.textContent =
    "Please wait while we confirm your transaction. Do not make another payment.";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(
        `/api/payment-status?reference=${encodeURIComponent(reference)}`,
        { cache: "no-store" }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to check payment status.");
      }

      if (data.status === "paid") {
        title.textContent = "Your purchase is confirmed.";

        if (data.email_sent === true || data.email_sent_at) {
          message.textContent =
            "Your payment has been verified. Your receipt and secure download link have been sent to your email.";
        } else {
          message.textContent =
            "Your payment has been verified. Your secure download link and receipt are being prepared and will be sent to your email.";
        }

        return;
      }

      if (data.status === "failed" || data.status === "cancelled") {
        title.textContent = "Payment was not completed.";
        message.textContent =
          "The transaction was not confirmed as successful. If money was deducted, contact the producer with your payment reference before trying again.";
        return;
      }

      title.textContent = "Payment is still processing.";
      message.textContent =
        "We're waiting for confirmation from the payment provider. Please do not pay again.";

    } catch (error) {
      console.error("Payment verification error:", error);

      title.textContent = "Checking your payment…";
      message.textContent =
        "We haven't been able to verify your transaction yet. Please wait while we try again.";
    }

    if (attempt < MAX_ATTEMPTS) {
      await wait(CHECK_INTERVAL);
    }
  }

  title.textContent = "Payment verification is taking longer than expected.";
  message.textContent =
    "Your transaction may still be processing. Please contact the producer with your payment reference if the status does not update. Do not pay again until the transaction has been checked.";
}

checkPayment();
