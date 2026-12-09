
const $ = s => document.querySelector(s);

const element = $("#beatDetail");
const params = new URLSearchParams(location.search);
const beatId = params.get("id");

let currentBeat = null;
let currency = localStorage.getItem("tm_currency") === "USD"
  ? "USD"
  : "NGN";

const escapeHtml = value =>
  String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));

const formatMoney = (amount, selectedCurrency) =>
  new Intl.NumberFormat(
    selectedCurrency === "NGN" ? "en-NG" : "en-US",
    {
      style: "currency",
      currency: selectedCurrency,
      maximumFractionDigits: 2
    }
  ).format(Number(amount || 0));

function safeImageUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

async function loadPreview() {
  const response = await fetch(
    `/api/beats/${encodeURIComponent(beatId)}/preview`,
    { cache: "no-store" }
  );

  const data = await response.json();

  if (!response.ok || !data.preview_url) {
    throw new Error(data.error || "Preview is currently unavailable.");
  }

  return data.preview_url;
}

function renderOffers() {
  const offerList = $("#offerList");

  if (!offerList || !currentBeat) return;

  offerList.innerHTML = (currentBeat.offers || []).map(offer => {
    const rawPrice = currency === "NGN"
      ? offer.price_ngn
      : offer.price_usd;

    const price = Number(rawPrice);
    const validPrice = rawPrice !== null &&
      rawPrice !== undefined &&
      rawPrice !== "" &&
      Number.isFinite(price) &&
      price > 0;

    return `
      <article class="offer">
        <div>
          <b>${escapeHtml(offer.label)}</b>
        <small>
          ${escapeHtml(offer.format || "Digital licence")} ·
          ${validPrice
            ? formatMoney(price, currency)
            : "Unavailable in " + currency}
          · Full audio: ${formatDuration(offer.duration_seconds)}
        </small>
        </div>

        <button
          class="button button-light small"
          data-offer="${escapeHtml(offer.id)}"
          ${validPrice ? "" : "disabled"}
        >
          Select licence
        </button>
      </article>
    `;
  }).join("") || `
    <p class="form-note">No licences are currently available for this beat.</p>
  `;
}

function updateCurrencyButton() {
  const button = $("#detailCurrencyToggle");

  if (!button) return;

  const nextCurrency = currency === "NGN" ? "USD" : "NGN";

  button.innerHTML = `
    <span>Prices in ${currency}</span>
    <span aria-hidden="true"> · Switch to ${nextCurrency}</span>
  `;

  button.setAttribute(
    "aria-label",
    `Prices are displayed in ${currency}. Switch to ${nextCurrency}.`
  );
}

function selectCurrency() {
  currency = currency === "NGN" ? "USD" : "NGN";

  localStorage.setItem("tm_currency", currency);

  updateCurrencyButton();
  renderOffers();
}

async function init() {
  if (!window.sb) {
    element.textContent = "Connect Supabase to view this beat.";
    return;
  }

  if (!beatId) {
    element.textContent = "Beat not found.";
    return;
  }

  const { data: beat, error } = await window.sb
    .from("beats")
    .select("*,offers(*)")
    .eq("id", beatId)
    .eq("is_published", true)
    .single();

  if (error || !beat) {
    element.textContent = "This beat is unavailable.";
    return;
  }

  currentBeat = beat;

  const cover = safeImageUrl(beat.cover_url);

  element.innerHTML = `
    <div class="detail-layout">

      <div
        class="detail-art"
        ${cover
          ? `style="background-image:url('${escapeHtml(cover)}')"`
          : ""}
      >
        <span>TOOLZ / ORIGINAL PRODUCTION</span>
      </div>

      <div class="detail-copy">

        <p class="eyebrow">
          ${escapeHtml(beat.genre || "ORIGINAL BEAT")}
          ${beat.bpm ? " · " + escapeHtml(beat.bpm) + " BPM" : ""}
        </p>

        <h1>${escapeHtml(beat.title)}</h1>

        <p class="detail-duration">
            Full beat duration:
            ${formatDuration(getBeatDuration(beat))}
        </p>

        <p>${escapeHtml(beat.description || "")}</p>

        <div class="detail-tags">
          ${[beat.mood, beat.musical_key]
            .filter(Boolean)
            .map(value => `<span>${escapeHtml(value)}</span>`)
            .join("")}
        </div>

        <h3>One-minute preview</h3>

        <div id="previewArea">
          <p>Loading preview…</p>
        </div>

        <div class="licence-heading">
          <h3>Choose your licence</h3>

          <button
            type="button"
            class="currency-detail-toggle"
            id="detailCurrencyToggle"
          ></button>
        </div>

        <div class="offer-list" id="offerList"></div>

      </div>
    </div>
  `;

  updateCurrencyButton();
  renderOffers();

  $("#detailCurrencyToggle").addEventListener("click", selectCurrency);

  element.addEventListener("click", event => {
    const button = event.target.closest("[data-offer]");

    if (!button || button.disabled) return;

    const selectedOffer = button.dataset.offer;

    location.href =
      `/checkout.html?beat=${encodeURIComponent(currentBeat.id)}` +
      `&offer=${encodeURIComponent(selectedOffer)}` +
      `&currency=${currency}`;
  });

  const previewArea = $("#previewArea");

  try {
    if (!beat.preview_path) {
      throw new Error("Preview not available yet.");
    }

    const previewUrl = await loadPreview();

    const audio = document.createElement("audio");
    audio.controls = true;
    audio.preload = "none";
    audio.src = previewUrl;
    audio.setAttribute("controlsList", "nodownload noplaybackrate");

    previewArea.replaceChildren(audio);
  } catch (error) {
    previewArea.textContent =
      error.message || "Preview unavailable.";
  }
}

function formatDuration(seconds) {
  const value = Number(seconds);

  if (!Number.isFinite(value) || value <= 0) {
    return "Duration unavailable";
  }

  const total = Math.floor(value);
  const minutes = Math.floor(total / 60);
  const remainingSeconds = total % 60;

  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function getBeatDuration(beat) {
  const durations = (beat.offers || [])
    .map(offer => Number(offer.duration_seconds))
    .filter(value => Number.isFinite(value) && value > 0);

  return durations.length ? Math.max(...durations) : null;
}

init().catch(error => {
  console.error(error);
  element.textContent = "Unable to load this beat. Please try again.";
});
