const $ = selector => document.querySelector(selector);

const params = new URLSearchParams(location.search);

const beatId = params.get("beat");
const offerId = params.get("offer");

let currency =
  (params.get("currency") || localStorage.getItem("tm_currency") || "NGN")
    .toUpperCase();

let currentBeat = null;
let currentOffer = null;
let paymentOptions = null;
let submitting = false;

const currencyNames = {
  NGN: "Nigerian Naira",
  USD: "US Dollar"
};

const gatewayNames = {
  paystack: "Paystack",
  flutterwave: "Flutterwave",
  nowpayments: "NOWPayments"
};

function showError(message) {
  const error = $("#checkoutError");

  error.textContent = message;
  error.hidden = false;
}

function clearError() {
  const error = $("#checkoutError");

  error.textContent = "";
  error.hidden = true;
}

function formatPrice(amount, selectedCurrency) {
  const number = Number(amount);

  if (!Number.isFinite(number)) return "Price unavailable";

  return new Intl.NumberFormat(
    selectedCurrency === "NGN" ? "en-NG" : "en-US",
    {
      style: "currency",
      currency: selectedCurrency,
      maximumFractionDigits: selectedCurrency === "NGN" ? 0 : 2
    }
  ).format(number);
}

function setLoading(message) {
  $("#checkoutLoading").textContent = message;
  $("#checkoutLoading").hidden = false;
  $("#checkoutContent").hidden = true;
}

function showCheckout() {
  $("#checkoutLoading").hidden = true;
  $("#checkoutContent").hidden = false;
}

function getOfferPrice(offer, selectedCurrency) {
  return selectedCurrency === "NGN"
    ? offer.price_ngn
    : offer.price_usd;
}

function renderSummary() {
  const amount = getOfferPrice(currentOffer, currency);

  $("#orderSummary").replaceChildren();

  const title = document.createElement("p");
  title.textContent = currentBeat.title;

  const licence = document.createElement("p");
  licence.textContent =
    `Selected licence: ${currentOffer.label || currentOffer.format || "Licence"}`;

  const price = document.createElement("p");
  price.className = "checkout-total";
  price.textContent = formatPrice(amount, currency);

  $("#orderSummary").append(title, licence, price);

  $("#currencySelect").value = currency;
}

function renderPaymentOptions() {
  const select = $("#gatewaySelect");
  const available = [];

  select.replaceChildren();

  for (const gateway of Object.keys(gatewayNames)) {
    const option = paymentOptions?.[gateway];

    if (
      option?.enabled &&
      Array.isArray(option.currencies) &&
      option.currencies.includes(currency)
    ) {
      available.push(gateway);
    }
  }

  if (!available.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No payment methods available";

    select.appendChild(option);
    select.disabled = true;

    $("#paymentInfo").textContent =
      `No payment provider is currently configured for ${currency}.`;

    $("#payButton").disabled = true;
    return;
  }

  select.disabled = false;
  $("#payButton").disabled = false;

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select a payment method";

  select.appendChild(placeholder);

  for (const gateway of available) {
    const option = document.createElement("option");

    option.value = gateway;
    option.textContent = gatewayNames[gateway];

    select.appendChild(option);
  }

  select.value = available[0];

  $("#paymentInfo").textContent =
    available.length === 1
      ? `${gatewayNames[available[0]]} is available for ${currency}.`
      : `Choose one of the available payment providers for ${currency}.`;
}

function updateCurrency(nextCurrency) {
  if (!["NGN", "USD"].includes(nextCurrency)) return;

  currency = nextCurrency;

  localStorage.setItem("tm_currency", currency);

  renderSummary();
  renderPaymentOptions();

  const url = new URL(location.href);
  url.searchParams.set("currency", currency);

  history.replaceState({}, "", url);
}

async function loadPaymentOptions() {
  const response = await fetch("/api/payment-options", {
    headers: {
      Accept: "application/json"
    },
    cache: "no-store"
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Could not load payment methods.");
  }

  paymentOptions = data;
}

async function loadBeatAndOffer() {
  if (!beatId || !offerId) {
    throw new Error("Your checkout link is incomplete. Please select a licence again.");
  }

  if (!["NGN", "USD"].includes(currency)) {
    currency = "NGN";
  }

  if (!window.sb) {
    throw new Error("The store could not connect to its database.");
  }

  const { data: beat, error } = await window.sb
    .from("beats")
    .select(`
      id,
      title,
      agreement_text,
      is_published,
      offers (
        id,
        label,
        format,
        price_ngn,
        price_usd
      )
    `)
    .eq("id", beatId)
    .eq("is_published", true)
    .single();

  if (error || !beat) {
    throw new Error("This beat is unavailable or has been removed.");
  }

  const offer = (beat.offers || []).find(
    item => String(item.id) === String(offerId)
  );

  if (!offer) {
    throw new Error("The selected licence is unavailable.");
  }

  if (!beat.agreement_text?.trim()) {
    throw new Error("The licence agreement is currently unavailable.");
  }

  const price = Number(getOfferPrice(offer, currency));

  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(
      `This licence does not have a valid ${currency} price.`
    );
  }

  currentBeat = beat;
  currentOffer = offer;

  $("#agreementText").textContent = beat.agreement_text;

  renderSummary();
}

async function initializeCheckout() {
  try {
    setLoading("Loading your selected beat…");

    await loadBeatAndOffer();
    await loadPaymentOptions();

    renderPaymentOptions();
    showCheckout();

  } catch (error) {
    setLoading(error.message || "Could not load checkout.");

    const message = document.createElement("p");
    message.className = "form-error";
    message.textContent = error.message || "Could not load checkout.";

    $("#checkoutLoading").replaceChildren(message);
  }
}

$("#currencySelect").addEventListener("change", event => {
  updateCurrency(event.target.value);
});

$("#gatewaySelect").addEventListener("change", () => {
  clearError();
});

$("#checkoutForm").addEventListener("submit", async event => {
  event.preventDefault();

  if (submitting) return;

  clearError();

  const buyerName = $("#buyerName").value.trim();
  const buyerEmail = $("#buyerEmail").value.trim();
  const buyerCountry = $("#buyerCountry").value.trim();
  const gateway = $("#gatewaySelect").value;
  const acceptedAgreement = $("#acceptAgreement").checked;

  if (!buyerName || !buyerEmail || !buyerCountry) {
    showError("Please complete all your details.");
    return;
  }

  if (!gateway) {
    showError("Please select an available payment method.");
    return;
  }

  if (!acceptedAgreement) {
    showError("You must accept the licence agreement before continuing.");
    return;
  }

  const supported = paymentOptions?.[gateway];

  if (
    !supported?.enabled ||
    !supported.currencies?.includes(currency)
  ) {
    showError("This payment method is unavailable for your selected currency.");
    return;
  }

  submitting = true;

  const button = $("#payButton");
  const originalText = button.textContent;

  button.disabled = true;
  button.textContent = "Preparing secure payment…";

  try {
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        beat_id: currentBeat.id,
        offer_id: currentOffer.id,
        currency,
        buyer_name: buyerName,
        buyer_email: buyerEmail,
        buyer_country: buyerCountry,
        gateway,
        accepted_agreement: true
      })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.error || "Could not start your payment.");
    }

    const paymentUrl = data.authorization_url || data.payment_url;

    if (
      !paymentUrl ||
      !/^https:\/\//i.test(paymentUrl)
    ) {
      throw new Error("The payment provider returned an invalid payment link.");
    }

    location.assign(paymentUrl);

  } catch (error) {
    showError(error.message || "Something went wrong. Please try again.");

    submitting = false;
    button.disabled = false;
    button.textContent = originalText;
  }
});

initializeCheckout();