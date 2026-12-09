
const $ = s => document.querySelector(s);

let session = null;
let savingBeat = false;

let cancelBeatSaveRequested = false;
let beatUploadCancellationEnabled = false;

const activeBeatUploadRequests = new Set();


let saveProgressState = null;

function ensureSaveProgressUI() {
  let panel = $("#saveProgressPanel");

  if (panel) return panel;

  const button = $("#saveBeatBtn");
  if (!button) return null;

  panel = document.createElement("div");
  panel.id = "saveProgressPanel";
  panel.className = "save-progress-panel hidden";

  panel.innerHTML = `
    <div class="save-progress-heading">
      <strong id="saveProgressStatus">Preparing upload...</strong>
      <span id="saveProgressPercent">0%</span>
    </div>

    <div
      class="save-progress-track"
      role="progressbar"
      aria-label="Beat saving progress"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow="0"
      id="saveProgressTrack"
    >
      <div id="saveProgressBar" class="save-progress-bar"></div>
    </div>

        <small id="saveProgressFile">
      Preparing your files...
    </small>

    <button
      type="button"
      id="cancelBeatSaveBtn"
      class="button button-outline small"
    >
      Cancel upload
    </button>
  `;

  button.insertAdjacentElement("beforebegin", panel);

  $("#cancelBeatSaveBtn")?.addEventListener("click", cancelBeatSave);

  return panel;
}

function cancelBeatSave() {
  if (!savingBeat || !beatUploadCancellationEnabled) return;

  showConfirmModal({
    title: "Cancel beat upload?",
    message: "Are you sure you want to cancel this upload? Any files already uploaded will be cleaned up.",
    confirmText: "Yes, cancel upload",
    onConfirm: () => {
      cancelBeatSaveRequested = true;
      beatUploadCancellationEnabled = false;

      const button = $("#cancelBeatSaveBtn");

      if (button) {
        button.disabled = true;
        button.textContent = "Cancelling…";
      }

      updateSaveProgress(
        0,
        "Cancelling upload…",
        "Stopping active upload and cleaning up uploaded files."
      );

      activeBeatUploadRequests.forEach(xhr => {
        xhr.abort();
      });
    }
  });
}

function updateSaveProgress(percent, status, fileName = "") {
  const panel = ensureSaveProgressUI();
  if (!panel) return;

  const value = Math.max(0, Math.min(100, Math.round(percent)));

  panel.classList.remove("hidden");

  $("#saveProgressBar").style.width = `${value}%`;
  $("#saveProgressPercent").textContent = `${value}%`;
  $("#saveProgressStatus").textContent = status;
  $("#saveProgressFile").textContent = fileName;

  $("#saveProgressTrack").setAttribute(
    "aria-valuenow",
    String(value)
  );
}

function startSaveProgress(files) {

  cancelBeatSaveRequested = false;
  beatUploadCancellationEnabled = true;

  const cancelButton = $("#cancelBeatSaveBtn");

  if (cancelButton) {
    cancelButton.disabled = false;
    cancelButton.textContent = "Cancel upload";
  }

  const panel = ensureSaveProgressUI();

  if (panel) {
    panel.classList.remove("save-progress-error");
  }
  const totalBytes = files.reduce(
    (total, file) => total + file.size,
    0
  );

  saveProgressState = {
    totalBytes,
    completedBytes: 0,
    totalFiles: files.length,
    completedFiles: 0
  };

  if (totalBytes > 0) {
    updateSaveProgress(
      0,
      "Preparing uploads...",
      `${files.length} file(s) waiting to upload`
    );
  } else {
    updateSaveProgress(
      10,
      "Saving beat details...",
      "No new files selected"
    );
  }
}

function trackFileUpload(file, loaded) {
  if (!saveProgressState) return;

  const state = saveProgressState;

  const uploadedBytes = Math.min(
    file.size,
    Math.max(0, loaded)
  );

  const overallBytes = state.completedBytes + uploadedBytes;

  // Reserve the final 10% for database saving.
  const percent = state.totalBytes
    ? (overallBytes / state.totalBytes) * 90
    : 10;

  updateSaveProgress(
    percent,
    `Uploading file ${state.completedFiles + 1} of ${state.totalFiles}...`,
    file.name
  );
}

function finishFileUpload(file) {
  if (!saveProgressState) return;

  saveProgressState.completedBytes += file.size;
  saveProgressState.completedFiles += 1;

  const percent = saveProgressState.totalBytes
    ? (
        saveProgressState.completedBytes /
        saveProgressState.totalBytes
      ) * 90
    : 10;

  updateSaveProgress(
    percent,
    "File uploaded successfully",
    `${file.name} · ${saveProgressState.completedFiles} of ${saveProgressState.totalFiles} complete`
  );
}

function finishSaveProgress() {
  updateSaveProgress(
    100,
    "Beat saved successfully!",
    "All uploads and database changes are complete."
  );

  saveProgressState = null;
}

function failSaveProgress(error) {
  const message = error?.message || "An unexpected error occurred.";

  const panel = ensureSaveProgressUI();
  if (!panel) return;

  panel.classList.remove("hidden");
  panel.classList.add("save-progress-error");

  $("#saveProgressStatus").textContent = "Saving failed";
  $("#saveProgressFile").textContent = message;

  saveProgressState = null;
}


function toast(message) {
  const element = $("#toast");
  if (!element) return;
  element.textContent = message;
  element.classList.add("show");
  setTimeout(() => element.classList.remove("show"), 3200);
}

function esc(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}


function money(amount, currency = "NGN") {
  const code = String(currency || "NGN").toUpperCase();

  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: code
  }).format(Number(amount) || 0);
}


/* =========================================
   AUDIO FILE NAME HELPERS
========================================= */

function uploadedFileName(path) {
  if (!path) return "";

  let name = String(path).split("/").pop();

  try {
    name = decodeURIComponent(name);
  } catch {}

  // Remove the UUID prefix generated by uploadFile().
  name = name.replace(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i,
    ""
  );

  return name || "Uploaded audio file";
}

function displayAudioFile(element, name, status = "Saved file") {
  if (!element) return;

  element.textContent = name
    ? `${status}: ${name}`
    : "No audio file uploaded yet.";
}

function formatDuration(seconds) {
  const value = Number(seconds);

  if (!Number.isFinite(value) || value <= 0) return "Duration unavailable";

  const total = Math.floor(value);
  const minutes = Math.floor(total / 60);
  const remainingSeconds = total % 60;

  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function readAudioDurationFromUrl(url) {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    let finished = false;

    const timeout = setTimeout(() => {
      finish(new Error("Could not read the audio duration."));
    }, 15000);

    function finish(error, duration) {
      if (finished) return;
      finished = true;

      clearTimeout(timeout);
      audio.removeAttribute("src");
      audio.load();

      if (error) reject(error);
      else resolve(duration);
    }

    audio.preload = "metadata";

    audio.addEventListener("loadedmetadata", () => {
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
        finish(new Error("This audio file has no readable duration."));
        return;
      }

      finish(null, Math.round(audio.duration));
    }, { once: true });

    audio.addEventListener("error", () => {
      finish(new Error("Could not read this audio file's duration."));
    }, { once: true });

    audio.src = url;
  });
}

async function readAudioDuration(file) {
  const objectUrl = URL.createObjectURL(file);

  try {
    return await readAudioDurationFromUrl(objectUrl);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function getStoredOriginalDuration(path) {
  if (!path) return null;

  const { data, error } = await sb.storage
    .from("originals")
    .createSignedUrl(path, 60);

  if (error || !data?.signedUrl) {
    throw error || new Error("Could not access the original audio file.");
  }

  return readAudioDurationFromUrl(data.signedUrl);
}

function ensurePreviewFileNameElement() {
  let element = $("#previewFileName");

  if (element) return element;

  const input = $("#previewFile");
  if (!input) return null;

  element = document.createElement("small");
  element.id = "previewFileName";
  element.className = "audio-file-name";
  element.textContent = "No preview audio uploaded yet.";

  input.insertAdjacentElement("afterend", element);

  return element;
}

function showLogin() {
  $("#loginPanel").classList.remove("hidden");
  $("#dashboard").classList.add("hidden");
}

function showDash() {
  $("#loginPanel").classList.add("hidden");
  $("#dashboard").classList.remove("hidden");
}

/* =========================================
   PASSWORD VISIBILITY
========================================= */

document.querySelectorAll("[data-toggle-password]").forEach(button => {
  button.addEventListener("click", () => {
    const input = document.getElementById(
      button.dataset.togglePassword
    );

    if (!input) return;

    const showing = input.type === "text";
    input.type = showing ? "password" : "text";

    button.innerHTML = showing
      ? '<i class="fa-regular fa-eye" aria-hidden="true"></i>'
      : '<i class="fa-regular fa-eye-slash" aria-hidden="true"></i>';

    button.setAttribute(
      "aria-label",
      showing ? "Show password" : "Hide password"
    );

    button.setAttribute("aria-pressed", String(!showing));
  });
});

/* =========================================
   ARTWORK PREVIEW
========================================= */

let artworkObjectUrl = "";

function clearArtworkPreview() {
  if (artworkObjectUrl) {
    URL.revokeObjectURL(artworkObjectUrl);
    artworkObjectUrl = "";
  }

  const preview = $("#beatCoverPreview");
  const image = $("#beatCoverPreviewImage");

  if (preview) preview.classList.add("hidden");

  if (image) {
    image.removeAttribute("src");
  }

  const label = $("#beatCoverPreviewLabel");
  if (label) label.textContent = "Artwork preview";
}

function showArtworkPreview(url, label = "Artwork preview") {
  const preview = $("#beatCoverPreview");
  const image = $("#beatCoverPreviewImage");
  const caption = $("#beatCoverPreviewLabel");

  if (!preview || !image || !url) return;

  image.src = url;
  preview.classList.remove("hidden");

  if (caption) caption.textContent = label;
}

$("#beatCover")?.addEventListener("change", event => {
  const file = event.target.files?.[0];

  if (!file) return;

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
  ];

  if (!allowedTypes.includes(file.type)) {
    event.target.value = "";
    toast("Choose a JPEG, PNG, WebP or GIF image.");
    return;
  }

  if (file.size > 5 * 1024 * 1024) {
    event.target.value = "";
    toast("Artwork must not exceed 5MB.");
    return;
  }

  if (artworkObjectUrl) {
    URL.revokeObjectURL(artworkObjectUrl);
  }

  artworkObjectUrl = URL.createObjectURL(file);

  showArtworkPreview(artworkObjectUrl, "New artwork selected");
});

/* =========================================
   ARTWORK STORAGE HELPERS
========================================= */

function getArtworkStoragePath(publicUrl) {
  if (!publicUrl) return null;

  try {
    const url = new URL(publicUrl);

    const marker = "/storage/v1/object/public/artworks/";
    const position = url.pathname.indexOf(marker);

    if (position === -1) return null;

    const encodedPath = url.pathname.slice(
      position + marker.length
    );

    if (!encodedPath) return null;

    return decodeURIComponent(encodedPath);
  } catch {
    return null;
  }
}

async function uploadArtwork(file) {
  if (!file) return null;

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
  ];

  if (!allowedTypes.includes(file.type)) {
    throw new Error("Artwork must be JPEG, PNG, WebP or GIF.");
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Artwork must not exceed 5MB.");
  }

  const path = await uploadFile("artworks", file);

  const { data } = sb.storage
    .from("artworks")
    .getPublicUrl(path);

  if (!data?.publicUrl) {
    await removeStorageFiles("artworks", [path]);
    throw new Error("Could not create the public artwork URL.");
  }

  return {
    path,
    url: data.publicUrl
  };
}

/* =========================================
   AUTHENTICATION
========================================= */

async function authApiRequest(endpoint, body) {
  const headers = {
    "Content-Type": "application/json"
  };

  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });

  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error("The server returned an invalid response.");
  }

  if (!response.ok) {
    throw new Error(
      result.error || result.message || "The request could not be completed."
    );
  }

  return result;
}

async function ensureAdmin() {
  if (!window.sb) {
    showLogin();
    $("#loginError").textContent =
      "Supabase is not configured. Check public/js/config.js.";
    return false;
  }

  const { data, error } = await sb.auth.getSession();

  if (error || !data?.session) {
    session = null;
    showLogin();
    return false;
  }

  session = data.session;

  const { data: profile, error: profileError } = await sb
    .from("producer_admins")
    .select("user_id")
    .eq("user_id", session.user.id)
    .maybeSingle();

  if (profileError || !profile) {
    await sb.auth.signOut();
    session = null;
    showLogin();

    $("#loginError").textContent =
      "This account is not authorised as the producer administrator.";

    return false;
  }

  showDash();
  await loadDashboard();

  return true;
}

$("#loginForm").addEventListener("submit", async event => {
  event.preventDefault();

  if (!window.sb) {
    $("#loginError").textContent = "Supabase is not configured.";
    return;
  }

  $("#loginError").textContent = "";

  const button = event.submitter;

  if (button) {
    button.disabled = true;
    button.textContent = "Signing in…";
  }

  try {
    const { error } = await sb.auth.signInWithPassword({
      email: $("#loginEmail").value.trim(),
      password: $("#loginPassword").value
    });

    if (error) throw error;

    await ensureAdmin();

  } catch (error) {
    $("#loginError").textContent =
      error.message || "Unable to sign in.";

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Sign in securely";
    }
  }
});

$("#forgotPassword").addEventListener("click", async event => {
  event.preventDefault();

  const email = $("#loginEmail").value.trim();

  if (!email) {
    toast("Enter your email address first.");
    $("#loginEmail").focus();
    return;
  }

  const button = event.currentTarget;
  button.style.pointerEvents = "none";

  try {
    await authApiRequest("/api/auth/forgot-password", {
      email
    });

    toast(
      "If this address belongs to the producer account, a password reset link will be sent."
    );

  } catch (error) {
    toast(error.message || "Could not request a password reset.");

  } finally {
    button.style.pointerEvents = "";
  }
});

$("#logoutBtn").addEventListener("click", async () => {
  const { error } = await sb.auth.signOut();

  if (error) {
    toast(error.message);
    return;
  }

  session = null;
  pendingEmailChange = false;
  showLogin();
});

/* =========================================
   DASHBOARD NAVIGATION
========================================= */

/* =========================================
   DASHBOARD NAVIGATION
========================================= */

/* =========================================
   DASHBOARD NAVIGATION
========================================= */

const adminDashboard = $("#dashboard");
const adminMenuToggle = $("#adminMenuToggle");
const adminSidebar = $(".admin-sidebar");

function closeAdminMenu() {
  adminDashboard?.classList.remove("nav-open");

  if (adminMenuToggle) {
    adminMenuToggle.setAttribute("aria-expanded", "false");
    adminMenuToggle.setAttribute("aria-label", "Open navigation");
    adminMenuToggle.innerHTML =
      '<i class="fa-solid fa-bars" aria-hidden="true"></i>';
  }
}

function openAdminMenu() {
  if (!adminDashboard || !adminMenuToggle) return;

  adminDashboard.classList.add("nav-open");

  adminMenuToggle.setAttribute("aria-expanded", "true");
  adminMenuToggle.setAttribute("aria-label", "Close navigation");
  adminMenuToggle.innerHTML =
    '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
}

adminMenuToggle?.addEventListener("click", event => {
  event.stopPropagation();

  if (adminDashboard?.classList.contains("nav-open")) {
    closeAdminMenu();
  } else {
    openAdminMenu();
  }
});

// Close when the user clicks outside the sidebar.
document.addEventListener("click", event => {
  if (!adminDashboard?.classList.contains("nav-open")) return;

  if (adminSidebar?.contains(event.target)) return;
  if (adminMenuToggle?.contains(event.target)) return;

  closeAdminMenu();
});

// Close when the page scrolls.
window.addEventListener("scroll", closeAdminMenu, {
  passive: true
});

// Close with Escape.
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeAdminMenu();
  }
});

// Close the mobile drawer when switching dashboard sections.
document.querySelectorAll("[data-tab]").forEach(button => {
  button.addEventListener("click", () => goTab(button.dataset.tab));
});

document.querySelectorAll("[data-go]").forEach(button => {
  button.addEventListener("click", () => goTab(button.dataset.go));
});

function goTab(name) {
  closeAdminMenu();

  document.querySelectorAll(".admin-tab").forEach(section => {
    section.classList.add("hidden");
  });

  const target = $("#tab-" + name);
  if (!target) return;

  target.classList.remove("hidden");

  document.querySelectorAll("[data-tab]").forEach(button => {
    button.classList.toggle("active", button.dataset.tab === name);
  });

  $("#adminHeading").textContent = ({
    overview: "Overview",
    beats: "Beat manager",
    orders: "Orders",
    settings: "Settings"
  })[name] || "Dashboard";

  if (name === "beats") loadAdminBeats();
  if (name === "orders") loadOrders();
  if (name === "settings") loadSettings();
}

/* =========================================
   DASHBOARD STATISTICS
========================================= */

async function loadDashboard() {
  const [
    beatsResult,
    ordersCountResult,
    paidOrdersResult
  ] = await Promise.all([
    sb.from("beats").select("id", { count: "exact", head: true }),
    sb.from("orders").select("id", { count: "exact", head: true }),
    sb.from("orders")
      .select("amount,currency")
      .eq("status", "paid")
  ]);

  if (
    beatsResult.error ||
    ordersCountResult.error ||
    paidOrdersResult.error
  ) {
    toast("Some dashboard statistics could not be loaded.");
  }

  $("#statBeats").textContent = beatsResult.count ?? "—";
  $("#statOrders").textContent = ordersCountResult.count ?? "—";

  const totals = { NGN: 0, USD: 0 };

  (paidOrdersResult.data || []).forEach(order => {
    if (order.currency === "NGN" || order.currency === "USD") {
      totals[order.currency] += Number(order.amount || 0);
    }
  });

  $("#statRevenue").textContent =
    `${money(totals.NGN, "NGN")} NGN · ${money(totals.USD, "USD")} USD`;
}

/* =========================================
   BEAT MANAGEMENT
========================================= */

let adminBeatsCache = [];
let adminOrdersCache = [];

function renderAdminBeats() {
  const container = $("#adminBeatList");
  if (!container) return;

  const query = ($("#beatSearch")?.value || "").trim().toLowerCase();

  const filtered = adminBeatsCache.filter(beat => {
    const offers = beat.offers || [];

    const searchable = [
      beat.title,
      beat.genre,
      beat.mood,
      beat.musical_key,
      beat.bpm,
      beat.description,
      beat.is_published ? "published" : "draft",
      ...offers.flatMap(offer => [
        offer.label,
        offer.format,
        offer.price_ngn,
        offer.price_usd
      ])
    ].join(" ").toLowerCase();

    return searchable.includes(query);
  });

  if (!filtered.length) {
    container.innerHTML = `
      <div class="admin-empty">
        ${query ? "No beats match your search." : "No beats added yet."}
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(beat => {
    const offers = beat.offers || [];

    return `
      <div class="admin-compact-row">
        <div class="admin-row-main">
          <div>
            <h3>${esc(beat.title)}</h3>
            <p>
              ${esc(beat.genre || "Uncategorised")}
              · ${offers.length} licence option(s)
            </p>
          </div>

          <span class="status-badge">
            ${beat.is_published ? "Published" : "Draft"}
          </span>
        </div>

        <div class="admin-row-controls">
          <button
            type="button"
            class="button button-light"
            data-beat-details="${esc(beat.id)}"
          >See more</button>

          <button
            type="button"
            class="button button-light"
            data-edit-beat="${esc(beat.id)}"
          >Edit</button>

          <button
            type="button"
            class="button button-danger"
            data-delete-beat="${esc(beat.id)}"
          >Delete</button>
        </div>

        <div
          class="admin-expanded-details hidden"
          id="beat-details-${esc(beat.id)}"
        >
          <div class="admin-detail-grid">
            <div class="admin-detail-block">
              <strong>BPM</strong>
              <span>${esc(beat.bpm || "Not set")}</span>
            </div>

            <div class="admin-detail-block">
              <strong>Key</strong>
              <span>${esc(beat.musical_key || "Not set")}</span>
            </div>

            <div class="admin-detail-block">
              <strong>Mood</strong>
              <span>${esc(beat.mood || "Not set")}</span>
            </div>

            <div class="admin-detail-block">
              <strong>Preview length</strong>
              <span>${esc(beat.preview_seconds || "Not set")} seconds</span>
            </div>
          </div>

          <div class="admin-detail-line">
            <strong>Description:</strong>
            ${esc(beat.description || "No description")}
          </div>

          <div class="admin-detail-prices">
            <strong>Licence options</strong>

            ${
              offers.length
                ? offers.map(offer => `
                    <div class="admin-detail-line">
                      ${esc(offer.label || offer.format || "Licence")}
                      · ${money(offer.price_ngn, "NGN")}
                      · ${money(offer.price_usd, "USD")}
                      <br>
                      <small>
                        File: ${esc(uploadedFileName(offer.file_path) || "Not uploaded")}
                      </small>
                    </div>
                  `).join("")
                : "<p>No licence options.</p>"
            }
          </div>
        </div>
      </div>
    `;
  }).join("");

  container.querySelectorAll("[data-beat-details]").forEach(button => {
    button.addEventListener("click", () => {
      const id = button.dataset.beatDetails;
      const details = $(`#beat-details-${CSS.escape(id)}`);

      if (!details) return;

      details.classList.toggle("hidden");
      button.textContent = details.classList.contains("hidden")
        ? "See more"
        : "See less";
    });
  });

  container.querySelectorAll("[data-edit-beat]").forEach(button => {
    button.addEventListener("click", () => {
      editBeat(button.dataset.editBeat);
    });
  });

  container.querySelectorAll("[data-delete-beat]").forEach(button => {
    button.addEventListener("click", () => {
      deleteBeat(button.dataset.deleteBeat);
    });
  });
}

async function loadAdminBeats() {
  const container = $("#adminBeatList");
  if (!container) return;

  container.innerHTML = `<p>Loading beats...</p>`;

  const { data, error } = await sb
    .from("beats")
    .select(`
      id,
      title,
      genre,
      bpm,
      musical_key,
      mood,
      description,
      preview_seconds,
      is_published,
      preview_path,
      offers(
        id,
        label,
        format,
        price_ngn,
        price_usd,
        file_path,
        duration_seconds
      )
    `)
    .order("created_at", { ascending: false });

  if (error) {
    console.error(error);
    container.innerHTML = `<p>Could not load beats.</p>`;
    return;
  }

      adminBeatsCache = data || [];

    const searchInput = $("#beatSearch");

    if (searchInput) {
      searchInput.oninput = renderAdminBeats;
    }

    renderAdminBeats();
}

/* =========================================
   LICENCE OFFER EDITOR
========================================= */

function offerRow(offer = {}) {
  const wrapper = document.createElement("div");
  wrapper.className = "offer-editor";

  const existingPath = offer.file_path || "";
  const existingName = uploadedFileName(existingPath);
  const existingDuration = offer.duration_seconds || "";

  wrapper.innerHTML = `
    <input class="o-id" type="hidden" value="${esc(offer.id || "")}">

    <div class="form-grid">
      <label>
        Offer name
        <input class="o-label" value="${esc(offer.label || "")}"
          placeholder="WAV Premium Licence" required>
      </label>

      <label>
        Format
        <input class="o-format" value="${esc(offer.format || "WAV")}"
          placeholder="MP3 / WAV / STEMS" required>
      </label>

      <label>
        Price NGN
        <input class="o-ngn" type="number" min="0.01" step="0.01"
          value="${offer.price_ngn ?? ""}" required>
      </label>

      <label>
        Price USD
        <input class="o-usd" type="number" min="0.01" step="0.01"
          value="${offer.price_usd ?? ""}" required>
      </label>
    </div>

    <label>
      Original audio file
      <input
      class="o-file"
      type="file"
      accept=".mp3,.wav,.aiff,.aif,.m4a,.flac,.ogg,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/aiff,audio/x-aiff,audio/mp4,audio/flac,audio/ogg"
    >
    </label>

    <small class="audio-file-name o-file-name">
      ${existingName
        ? `Saved file: ${esc(existingName)}`
        : "No audio file uploaded yet."}
    </small>

    <small class="audio-file-name o-duration-name">
      Duration: ${formatDuration(existingDuration)}
    </small>

    <input class="o-duration" type="hidden"
      value="${esc(existingDuration)}">

    <input class="o-existing" type="hidden"
      value="${esc(existingPath)}">

    <button type="button" class="text-link remove-offer">
      Remove offer ×
    </button>
  `;

  const fileInput = wrapper.querySelector(".o-file");
  const fileName = wrapper.querySelector(".o-file-name");
  const durationName = wrapper.querySelector(".o-duration-name");
  const durationInput = wrapper.querySelector(".o-duration");

  let durationRequest = 0;

  fileInput.addEventListener("change", async () => {
    const selected = fileInput.files?.[0];
    const request = ++durationRequest;

    if (!selected) {
      displayAudioFile(
        fileName,
        uploadedFileName(wrapper.querySelector(".o-existing").value),
        "Saved file"
      );

      durationInput.value = existingDuration;
      durationName.textContent =
        `Duration: ${formatDuration(existingDuration)}`;

      return;
    }

    displayAudioFile(fileName, selected.name, "New file selected");

    durationInput.value = "";
    durationName.textContent = "Reading audio duration…";

    try {
      const duration = await readAudioDuration(selected);

      if (request !== durationRequest) return;

      durationInput.value = String(duration);
      durationName.textContent =
        `Duration: ${formatDuration(duration)}`;

    } catch (error) {
      if (request !== durationRequest) return;

      durationName.textContent = "Duration could not be read.";
      toast(error.message);
    }
  });

  wrapper.querySelector(".remove-offer").onclick = () => {
    wrapper.remove();
  };

  $("#offersContainer").append(wrapper);
}

$("#addOfferBtn").onclick = () => offerRow();

$("#newBeatBtn").onclick = () => openBeatForm();

$("#previewFile")?.addEventListener("change", event => {
  const file = event.target.files?.[0];

  displayAudioFile(
    ensurePreviewFileNameElement(),
    file?.name || "",
    file ? "New preview selected" : "Preview"
  );
});

$("#closeBeatForm").onclick = () => {
  $("#beatForm").classList.add("hidden");
};

/* =========================================
   OPEN / EDIT BEAT FORM
========================================= */

function openBeatForm(beat = null) {
  const form = $("#beatForm");

  form.reset();
  $("#offersContainer").innerHTML = "";

  clearArtworkPreview();

  delete form.dataset.preview;

  $("#editBeatId").value = beat?.id || "";
  $("#beatFormTitle").textContent = beat ? "Edit beat" : "Add new beat";

  const originalOfferIds = (beat?.offers || []).map(offer => offer.id);

  form.dataset.originalOfferIds = JSON.stringify(originalOfferIds);
  form.dataset.coverUrl = beat?.cover_url || "";

  if (beat) {
    $("#beatTitle").value = beat.title || "";
    $("#beatGenre").value = beat.genre || "";
    $("#beatBpm").value = beat.bpm || "";
    $("#beatKey").value = beat.musical_key || "";
    $("#beatMood").value = beat.mood || "";
    $("#beatDescription").value = beat.description || "";
    $("#beatAgreement").value = beat.agreement_text || "";
    $("#beatPublished").value = String(beat.is_published);
    $("#previewSeconds").value = beat.preview_seconds || 60;

    form.dataset.preview = beat.preview_path || "";

    displayAudioFile(
      ensurePreviewFileNameElement(),
      uploadedFileName(beat.preview_path),
      "Saved preview"
    );

    if (beat.cover_url) {
      showArtworkPreview(beat.cover_url, "Current artwork");
    }

    (beat.offers || []).forEach(offerRow);

  } else {
    $("#previewSeconds").value = 60;

    displayAudioFile(
      ensurePreviewFileNameElement(),
      "",
      "Preview"
    );

    offerRow({ label: "MP3 Basic", format: "MP3" });
    offerRow({ label: "WAV Premium", format: "WAV" });
  }

  form.classList.remove("hidden");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function editBeat(id) {
  const { data: beat, error } = await sb
    .from("beats")
    .select("*,offers(*)")
    .eq("id", id)
    .single();

  if (error) {
    toast(error.message);
    return;
  }

  for (const offer of beat.offers || []) {
    if (
      offer.file_path &&
      (!Number(offer.duration_seconds) ||
        Number(offer.duration_seconds) <= 0)
    ) {
      try {
        const duration = await getStoredOriginalDuration(offer.file_path);

        const { error: updateError } = await sb
          .from("offers")
          .update({ duration_seconds: duration })
          .eq("id", offer.id)
          .eq("beat_id", beat.id);

        if (!updateError) {
          offer.duration_seconds = duration;
        } else {
          console.warn("Could not save existing audio duration:", updateError);
        }
      } catch (durationError) {
        console.warn(
          `Could not read duration for ${offer.file_path}:`,
          durationError.message
        );
      }
    }
  }

  openBeatForm(beat);
}

/* =========================================
   STORAGE HELPERS
========================================= */


async function uploadFile(bucket, file) {
  if (!file) throw new Error("No file was selected.");

  if (savingBeat && cancelBeatSaveRequested) {
    throw new Error("Beat saving cancelled.");
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${crypto.randomUUID()}-${safeName}`;

  const { data: sessionData, error: sessionError } =
    await sb.auth.getSession();

  if (sessionError) throw sessionError;

  const accessToken = sessionData?.session?.access_token;

  if (!accessToken) {
    throw new Error("Your session has expired. Please sign in again.");
  }

  const uploadUrl =
    `${sb.supabaseUrl}/storage/v1/object/` +
    `${encodeURIComponent(bucket)}/${encodeURIComponent(path)}`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    const cancellable = savingBeat && beatUploadCancellationEnabled;

    if (cancellable) {
      activeBeatUploadRequests.add(xhr);
    }

    function cleanup() {
      activeBeatUploadRequests.delete(xhr);
    }

    xhr.open("POST", uploadUrl);

    xhr.setRequestHeader("apikey", sb.supabaseKey);
    xhr.setRequestHeader(
      "Authorization",
      `Bearer ${accessToken}`
    );
    xhr.setRequestHeader(
      "Content-Type",
      file.type || "application/octet-stream"
    );
    xhr.setRequestHeader("x-upsert", "false");

    xhr.upload.addEventListener("progress", event => {
      if (event.lengthComputable) {
        trackFileUpload(file, event.loaded);
      }
    });

    xhr.addEventListener("load", () => {
      cleanup();

      if (xhr.status >= 200 && xhr.status < 300) {
        finishFileUpload(file);
        resolve(path);
        return;
      }

      let message = `Upload failed (${xhr.status}).`;

      try {
        const response = JSON.parse(xhr.responseText);
        message = response.message || response.error || message;
      } catch {}

      reject(new Error(message));
    });

    xhr.addEventListener("error", () => {
      cleanup();

      reject(
        new Error(
          `Network error while uploading ${file.name}. Check your connection and try again.`
        )
      );
    });

    xhr.addEventListener("abort", () => {
      cleanup();

      reject(
        new Error(
          cancelBeatSaveRequested
            ? "Beat saving cancelled."
            : `Upload cancelled: ${file.name}`
        )
      );
    });

    xhr.send(file);
  });
}


async function removeStorageFiles(bucket, paths) {
  const uniquePaths = [...new Set(paths.filter(Boolean))];

  if (!uniquePaths.length) return;

  const { error } = await sb.storage.from(bucket).remove(uniquePaths);

  if (error) {
    console.warn(
      `Could not clean up ${bucket} files:`,
      error.message
    );
  }
}

/* =========================================
   SAVE BEAT
========================================= */

$("#beatForm").addEventListener("submit", async event => {
  event.preventDefault();

  if (savingBeat) return;

  const button = $("#saveBeatBtn");
  const form = $("#beatForm");

  savingBeat = true;
  button.disabled = true;
  button.textContent = "Saving…";
  $("#beatFormMessage").textContent = "";

  const uploadedOriginals = [];
  const replacedOriginals = [];
  const removedOriginals = [];

  let uploadedPreview = "";
  let uploadedArtwork = "";
  let artworkCommitted = false;

  try {
    const beatId = $("#editBeatId").value || crypto.randomUUID();

    const originalOfferIds = JSON.parse(
      form.dataset.originalOfferIds || "[]"
    );

    const oldCoverUrl = form.dataset.coverUrl || "";
    const oldPreview = form.dataset.preview || "";

    const offerElements = [
      ...$("#offersContainer").querySelectorAll(".offer-editor")
    ];

    if (!offerElements.length) {
      throw new Error("Add at least one licence offer.");
    }


    const filesToUpload = [
      ...offerElements.map(element =>
        element.querySelector(".o-file").files[0]
      ),
      $("#previewFile").files[0],
      $("#beatCover").files[0]
    ].filter(Boolean);

    startSaveProgress(filesToUpload);


    /* Prepare offers and upload selected original files. */

    const preparedOffers = [];

    for (const element of offerElements) {
      const existingId = element.querySelector(".o-id").value.trim();
      const label = element.querySelector(".o-label").value.trim();
      const format = element.querySelector(".o-format").value.trim();
      const priceNgn = Number(element.querySelector(".o-ngn").value);
      const priceUsd = Number(element.querySelector(".o-usd").value);
      const selectedFile = element.querySelector(".o-file").files[0];

      if (!label || !format) {
        throw new Error("Every offer needs a name and format.");
      }

      if (
        !Number.isFinite(priceNgn) || priceNgn <= 0 ||
        !Number.isFinite(priceUsd) || priceUsd <= 0
      ) {
        throw new Error("Enter valid NGN and USD prices for every offer.");
      }

      if (existingId && !originalOfferIds.includes(existingId)) {
        throw new Error("An offer ID does not belong to this beat.");
      }

      let filePath = element.querySelector(".o-existing").value.trim();

      let durationSeconds = Number(
        element.querySelector(".o-duration").value
      ) || null;

      if (selectedFile) {
        const previousPath = filePath;

        durationSeconds = await readAudioDuration(selectedFile);

        filePath = await uploadFile("originals", selectedFile);
        uploadedOriginals.push(filePath);

        if (previousPath) {
          replacedOriginals.push(previousPath);
        }
      }

      if (!filePath) {
        throw new Error("Every offer needs its original audio file.");
      }

      if (!durationSeconds || durationSeconds <= 0) {
        durationSeconds = await getStoredOriginalDuration(filePath);
      }

      if (!durationSeconds || durationSeconds <= 0) {
        throw new Error(
          `Could not determine the duration of ${uploadedFileName(filePath)}.`
        );
      }

      preparedOffers.push({
        id: existingId || null,
        beat_id: beatId,
        label,
        format,
        price_ngn: priceNgn,
        price_usd: priceUsd,
        file_path: filePath,
        duration_seconds: durationSeconds
      });
    }

    /* Identify removed offers. */

    const retainedIds = preparedOffers
      .map(offer => offer.id)
      .filter(Boolean);

    const removedIds = originalOfferIds.filter(
      id => !retainedIds.includes(id)
    );

    if (removedIds.length) {
      const { data: linkedOrders, error: orderCheckError } = await sb
        .from("orders")
        .select("id")
        .in("offer_id", removedIds)
        .limit(1);

      if (orderCheckError) throw orderCheckError;

      if (linkedOrders?.length) {
        throw new Error(
          "One or more removed offers have purchase history. " +
          "Keep those offers, or contact the administrator before removing them."
        );
      }

      // Save their original file paths before deleting their database rows.
      const { data: removedOffers, error: removedOffersError } = await sb
        .from("offers")
        .select("id,file_path")
        .in("id", removedIds)
        .eq("beat_id", beatId);

      if (removedOffersError) throw removedOffersError;

      removedOriginals.push(
        ...(removedOffers || []).map(offer => offer.file_path).filter(Boolean)
      );
    }

    /* Upload a replacement preview if selected. */

    let previewPath = oldPreview;
    const previewFile = $("#previewFile").files[0];

    if (previewFile) {
      previewPath = await uploadFile("previews", previewFile);
      uploadedPreview = previewPath;
    }

    /* Upload artwork only if a replacement was selected. */

    let coverUrl = oldCoverUrl;
    const artworkFile = $("#beatCover").files[0];

    if (artworkFile) {
      const artwork = await uploadArtwork(artworkFile);

      coverUrl = artwork.url;
      uploadedArtwork = artwork.path;
    }

        // All file uploads are complete.
    // Database saving will now begin.
    beatUploadCancellationEnabled = false;

    const cancelButton = $("#cancelBeatSaveBtn");

    if (cancelButton) {
      cancelButton.disabled = true;
      cancelButton.textContent = "Uploads complete";
    }

    /* Prepare the beat database record. */

    const beatRow = {
      id: beatId,
      title: $("#beatTitle").value.trim(),
      genre: $("#beatGenre").value.trim(),
      bpm: Number($("#beatBpm").value) || null,
      musical_key: $("#beatKey").value.trim(),
      mood: $("#beatMood").value.trim(),
      cover_url: coverUrl || null,
      description: $("#beatDescription").value.trim(),
      preview_path: previewPath || null,
      preview_seconds: Math.min(
        60,
        Math.max(15, Number($("#previewSeconds").value) || 60)
      ),
      is_published: $("#beatPublished").value === "true",
      agreement_text: $("#beatAgreement").value.trim()
    };

    if (!beatRow.title || !beatRow.agreement_text) {
      throw new Error("Enter a beat title and licence agreement.");
    }

    /* Save beat. */

    const { error: beatError } = await sb
      .from("beats")
      .upsert(beatRow);

    if (beatError) throw beatError;

    /*
      The database now references the new artwork.
      Do not delete it if a later offer operation fails.
    */

    artworkCommitted = true;

    form.dataset.coverUrl = beatRow.cover_url || "";
    form.dataset.preview = beatRow.preview_path || "";

    if (artworkFile) {
      $("#beatCover").value = "";
      showArtworkPreview(coverUrl, "Saved artwork");
    }

    if (previewFile) {
      $("#previewFile").value = "";

      displayAudioFile(
        ensurePreviewFileNameElement(),
        uploadedFileName(previewPath),
        "Saved preview"
      );
    }

    /* Update existing offers. */

    for (const offer of preparedOffers.filter(item => item.id)) {
      const { id, ...updateData } = offer;

      const { error } = await sb
        .from("offers")
        .update(updateData)
        .eq("id", id)
        .eq("beat_id", beatId);

      if (error) throw error;
    }

    /* Insert new offers. */

    const newOffers = preparedOffers
      .filter(item => !item.id)
      .map(({ id, ...item }) => item);

    if (newOffers.length) {
      const { error } = await sb
        .from("offers")
        .insert(newOffers);

      if (error) throw error;
    }

    /* Delete removed offers after purchase-history validation. */

    if (removedIds.length) {
      const { error } = await sb
        .from("offers")
        .delete()
        .in("id", removedIds)
        .eq("beat_id", beatId);

      if (error) throw error;
    }

    /*
      All database operations succeeded.
      Old storage files can now be cleaned up safely.
    */

    if (previewFile && oldPreview) {
      await removeStorageFiles("previews", [oldPreview]);
    }

    if (artworkFile && oldCoverUrl) {
      const oldArtworkPath = getArtworkStoragePath(oldCoverUrl);

      if (oldArtworkPath && oldArtworkPath !== uploadedArtwork) {
        await removeStorageFiles("artworks", [oldArtworkPath]);
      }
    }

    const oldOriginalPaths = [
      ...replacedOriginals,
      ...removedOriginals
    ];

    await removeStorageFiles("originals", oldOriginalPaths);

    finishSaveProgress();
    toast("Beat saved successfully.");

    form.classList.add("hidden");

    await Promise.all([
      loadAdminBeats(),
      loadDashboard()
    ]);

  } catch (error) {
    failSaveProgress(error);

        if (cancelBeatSaveRequested) {
      await removeStorageFiles("originals", uploadedOriginals);

      if (uploadedPreview) {
        await removeStorageFiles("previews", [uploadedPreview]);
      }

      if (uploadedArtwork && !artworkCommitted) {
        await removeStorageFiles("artworks", [uploadedArtwork]);
      }

      toast("Beat upload cancelled. Uploaded files have been cleaned up.");

      return;
    }
    /*
      If the beat record was not saved, the new artwork is not
      referenced by the database and can safely be removed.
    */

    if (uploadedArtwork && !artworkCommitted) {
      await removeStorageFiles("artworks", [uploadedArtwork]);
    }

    if (uploadedOriginals.length || uploadedPreview) {
      console.warn(
        "Some newly uploaded files may need storage cleanup:",
        {
          originals: uploadedOriginals,
          preview: uploadedPreview
        }
      );
    }

    toast(error.message || "Could not save beat.");

  } finally {
    cancelBeatSaveRequested = false;
    beatUploadCancellationEnabled = false;
    activeBeatUploadRequests.clear();

    const cancelButton = $("#cancelBeatSaveBtn");

    if (cancelButton) {
      cancelButton.disabled = false;
      cancelButton.textContent = "Cancel upload";
    }
    savingBeat = false;
    button.disabled = false;
    button.textContent = "Save beat";
  }
});

/* =========================================
   CUSTOM CONFIRMATION MODAL
========================================= */

function showConfirmModal({
  title = "Are you sure?",
  message = "Do you want to continue?",
  confirmText = "Confirm"
} = {}) {
  const modal = $("#confirmModal");
  const titleElement = $("#confirmModalTitle");
  const messageElement = $("#confirmModalMessage");
  const cancelButton = $("#confirmModalCancel");
  const confirmButton = $("#confirmModalConfirm");

  if (!modal || !titleElement || !messageElement ||
      !cancelButton || !confirmButton) {
    return Promise.resolve(false);
  }

  titleElement.textContent = title;
  messageElement.textContent = message;
  confirmButton.textContent = confirmText;

  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");

  return new Promise(resolve => {
    let finished = false;

    function finish(confirmed) {
      if (finished) return;
      finished = true;

      modal.classList.add("hidden");
      modal.setAttribute("aria-hidden", "true");

      cancelButton.removeEventListener("click", onCancel);
      confirmButton.removeEventListener("click", onConfirm);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKeydown);

      resolve(confirmed);
    }

    function onCancel() {
      finish(false);
    }

    function onConfirm() {
      finish(true);
    }

    function onBackdrop(event) {
      if (event.target === modal) {
        finish(false);
      }
    }

    function onKeydown(event) {
      if (event.key === "Escape") {
        finish(false);
      }
    }

    cancelButton.addEventListener("click", onCancel);
    confirmButton.addEventListener("click", onConfirm);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKeydown);

    confirmButton.focus();
  });
}


/* =========================================
   DELETE BEAT
========================================= */

async function deleteBeat(id) {
  const confirmed = await showConfirmModal({
    title: "Delete this beat?",
    message:
      "This will permanently delete the beat, its licence offers, " +
      "preview audio and artwork. Beats with purchase history cannot be deleted.",
    confirmText: "Delete beat"
  });

  if (!confirmed) return;

  try {
    const { data: existingOrders, error: orderError } = await sb
      .from("orders")
      .select("id")
      .eq("beat_id", id)
      .limit(1);

    if (orderError) throw orderError;

    if (existingOrders?.length) {
      throw new Error(
        "This beat has purchase history and cannot be deleted. " +
        "You can unpublish it instead."
      );
    }

    const { data: beat, error: beatFetchError } = await sb
      .from("beats")
      .select("id,preview_path,cover_url")
      .eq("id", id)
      .single();

    if (beatFetchError) throw beatFetchError;

    const { data: beatOffers, error: offerFetchError } = await sb
      .from("offers")
      .select("id,file_path")
      .eq("beat_id", id);

    if (offerFetchError) throw offerFetchError;

    const offerIds = (beatOffers || []).map(offer => offer.id);

    if (offerIds.length) {
      const { data: linkedOrders, error: linkedError } = await sb
        .from("orders")
        .select("id")
        .in("offer_id", offerIds)
        .limit(1);

      if (linkedError) throw linkedError;

      if (linkedOrders?.length) {
        throw new Error(
          "An offer attached to this beat has purchase history. Deletion blocked."
        );
      }

      const { error: deleteOffersError } = await sb
        .from("offers")
        .delete()
        .eq("beat_id", id);

      if (deleteOffersError) throw deleteOffersError;
    }

    const { error: deleteBeatError } = await sb
      .from("beats")
      .delete()
      .eq("id", id);

    if (deleteBeatError) throw deleteBeatError;

    const artworkPath = getArtworkStoragePath(beat.cover_url);

    await Promise.all([
      removeStorageFiles(
        "originals",
        (beatOffers || []).map(offer => offer.file_path)
      ),
      removeStorageFiles("previews", [beat.preview_path]),
      artworkPath
        ? removeStorageFiles("artworks", [artworkPath])
        : Promise.resolve()
    ]);

    toast("Beat deleted.");

    await Promise.all([
      loadAdminBeats(),
      loadDashboard()
    ]);

  } catch (error) {
    toast(error.message || "Could not delete beat.");
  }
}

/* =========================================
   CUSTOMER ORDERS
========================================= */


function renderAdminOrders() {
  const container = $("#adminOrders");
  const search = ($("#orderSearch")?.value || "").trim().toLowerCase();

  const filteredOrders = adminOrdersCache.filter(order => {
    const searchable = [
      order.id,
      order.buyer_name,
      order.buyer_email,
      order.beat_title,
      order.offer_label,
      order.amount,
      order.currency,
      order.status,
      order.gateway,
      order.fulfillment_status,
      order.created_at
    ].join(" ").toLowerCase();

    return searchable.includes(search);
  });

  container.innerHTML = filteredOrders.map(order => {
    const date = order.created_at
      ? new Date(order.created_at).toLocaleString()
      : "Date unavailable";

    return `
      <article class="admin-row order-row">
        <div class="order-main">
          <b>${esc(order.beat_title || "Untitled beat")}</b>

          <small>
            ${esc(order.buyer_name || "Unknown customer")} ·
            ${esc(order.buyer_email || "No email")}
          </small>

          <small>
            ${esc(date)}
          </small>
        </div>

        <div class="order-summary">
          <b>${money(order.amount, order.currency)}</b>

          <small>
            Payment: ${esc(order.status || "Unknown")}
          </small>

          <small>
            Fulfilment: ${esc(order.fulfillment_status || "pending")}
          </small>

          <button
            class="button button-outline small"
            type="button"
            data-view-order="${esc(order.id)}"
          >
            See more
          </button>
        </div>

        <div class="order-details" id="order-details-${esc(order.id)}" hidden>
          <small><b>Order ID:</b> ${esc(order.id)}</small>
          <small><b>Customer:</b> ${esc(order.buyer_name || "Unknown")}</small>
          <small><b>Email:</b> ${esc(order.buyer_email || "Not provided")}</small>
          <small><b>Beat:</b> ${esc(order.beat_title || "Unknown")}</small>
          <small><b>Offer:</b> ${esc(order.offer_label || "Unknown")}</small>
          <small><b>Amount:</b> ${money(order.amount, order.currency)}</small>
          <small><b>Payment status:</b> ${esc(order.status || "Unknown")}</small>
          <small><b>Gateway:</b> ${esc(order.gateway || "Unknown")}</small>
          <small><b>Fulfilment:</b> ${esc(order.fulfillment_status || "pending")}</small>
          <small><b>Date:</b> ${esc(date)}</small>
        </div>
      </article>
    `;
  }).join("") || (
    search
      ? "<p>No matching orders found.</p>"
      : "<p>No orders yet.</p>"
  );

  container.querySelectorAll("[data-view-order]").forEach(button => {
    button.onclick = () => {
      const details = $(
        `#order-details-${CSS.escape(button.dataset.viewOrder)}`
      );

      if (!details) return;

      details.hidden = !details.hidden;
      button.textContent = details.hidden ? "See more" : "Close details";
    };
  });
}

async function loadOrders() {
  const container = $("#adminOrders");

  const { data, error } = await sb
    .from("orders")
    .select(
      "id,buyer_name,buyer_email,beat_title,offer_label,amount,currency,status,gateway,fulfillment_status,created_at"
    )
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    container.textContent = "Unable to load orders: " + error.message;
    return;
  }

  adminOrdersCache = data || [];

  const searchInput = $("#orderSearch");

  if (searchInput) {
    searchInput.oninput = renderAdminOrders;
  }

  renderAdminOrders();
}


/* =========================================
   PROFILE SETTINGS
========================================= */

async function loadSettings() {
  try {
    const { data, error } = await sb
      .from("site_settings")
      .select("key,value");

    if (error) throw error;

    const settings = Object.fromEntries(
      (data || []).map(item => [item.key, item.value])
    );

    $("#settingName").value = settings.name || "TOOLZ SOUND";
    $("#settingBio").value = settings.bio || "";
    $("#settingEmail").value = settings.email || "";
    $("#settingInstagram").value = settings.instagram || "";
    $("#settingYoutube").value = settings.youtube || "";

    currentHeroImageUrl = settings.hero_image || "";
    renderHeroImagePreview(currentHeroImageUrl);

  } catch (error) {
    console.error("Could not load profile settings:", error);
    toast(error.message || "Could not load profile settings.");
  }
}

$("#settingsForm").addEventListener("submit", async event => {
  event.preventDefault();

  const form = event.currentTarget;
  const button = event.submitter || form.querySelector('[type="submit"]');

  if (button) {
    button.disabled = true;
    button.textContent = "Saving profile…";
  }

  try {
    const values = {
      name: $("#settingName").value.trim() || "TOOLZ SOUND",
      bio: $("#settingBio").value.trim(),
      email: $("#settingEmail").value.trim(),
      instagram: $("#settingInstagram").value.trim(),
      youtube: $("#settingYoutube").value.trim()
    };

    const { error } = await sb
      .from("site_settings")
      .upsert(
        Object.entries(values).map(([key, value]) => ({
          key,
          value
        })),
        { onConflict: "key" }
      );

    if (error) throw error;

    toast("Profile updated successfully.");

  } catch (error) {
    console.error("Profile save failed:", error);
    toast(error.message || "Could not update profile.");

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Save profile";
    }
  }
});

/* =========================================
   HOMEPAGE HERO IMAGE
========================================= */

let currentHeroImageUrl = "";
let savingHeroImage = false;

function renderHeroImagePreview(url) {
  const preview = $("#heroImagePreview");
  const image = $("#heroImagePreviewImage");
  const deleteButton = $("#deleteHeroImageBtn");

  if (!preview || !image || !deleteButton) return;

  if (!url) {
    image.removeAttribute("src");
    preview.classList.add("hidden");
    deleteButton.disabled = true;
    return;
  }

  image.src = url;
  preview.classList.remove("hidden");
  deleteButton.disabled = false;
}

$("#saveHeroImageBtn")?.addEventListener("click", async () => {
  if (savingHeroImage) return;

  const fileInput = $("#heroImageFile");
  const button = $("#saveHeroImageBtn");
  const file = fileInput?.files?.[0];

  if (!file) {
    toast("Choose an image first.");
    return;
  }

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
  ];

  if (!allowedTypes.includes(file.type)) {
    toast("Choose a JPEG, PNG, WebP or GIF image.");
    fileInput.value = "";
    return;
  }

  if (file.size > 5 * 1024 * 1024) {
    toast("The hero image must not exceed 5MB.");
    fileInput.value = "";
    return;
  }

  savingHeroImage = true;
  button.disabled = true;
  button.textContent = "Uploading…";

  let uploadedPath = "";

  try {
    const oldImageUrl = currentHeroImageUrl;

    // Upload the new image to the existing artworks bucket.
    uploadedPath = await uploadFile("artworks", file);

    const { data: publicData } = sb.storage
      .from("artworks")
      .getPublicUrl(uploadedPath);

    const newImageUrl = publicData?.publicUrl;

    if (!newImageUrl) {
      throw new Error("Could not generate the hero image URL.");
    }

    // Save the new image URL in site_settings.
    const { error } = await sb
      .from("site_settings")
      .upsert({
        key: "hero_image",
        value: newImageUrl
      });

    if (error) throw error;

    // The database now references the new image.
    currentHeroImageUrl = newImageUrl;

    renderHeroImagePreview(newImageUrl);

    fileInput.value = "";

    // Remove the old image only after the new setting is saved.
    const oldImagePath = getArtworkStoragePath(oldImageUrl);

    if (oldImagePath && oldImagePath !== uploadedPath) {
      const { error: removeError } = await sb.storage
        .from("artworks")
        .remove([oldImagePath]);

      if (removeError) {
        console.warn(
          "New hero image saved, but old image cleanup failed:",
          removeError.message
        );
      }
    }

    toast("Homepage hero image updated successfully.");

  } catch (error) {
    // Do not leave an unreferenced upload behind if saving failed.
    if (uploadedPath) {
      await removeStorageFiles("artworks", [uploadedPath]);
    }

    toast(error.message || "Could not update the hero image.");

  } finally {
    savingHeroImage = false;
    button.disabled = false;
    button.textContent = "Upload hero image";
  }
});


$("#deleteHeroImageBtn")?.addEventListener("click", async () => {
  if (savingHeroImage || !currentHeroImageUrl) return;

  const confirmed = await showConfirmModal({
    title: "Delete homepage hero image?",
    message:
      "This will remove the current producer image from the homepage. " +
      "The original placeholder will appear instead.",
    confirmText: "Delete image"
  });

  if (!confirmed) return;

  const button = $("#deleteHeroImageBtn");
  const oldImageUrl = currentHeroImageUrl;

  savingHeroImage = true;
  button.disabled = true;
  button.textContent = "Deleting…";

  try {
    // Clear the saved image setting first.
    const { error } = await sb
      .from("site_settings")
      .upsert({
        key: "hero_image",
        value: ""
      });

    if (error) throw error;

    currentHeroImageUrl = "";
    renderHeroImagePreview("");

    // Remove the old storage file if it belongs to our artworks bucket.
    const oldImagePath = getArtworkStoragePath(oldImageUrl);

    if (oldImagePath) {
      const { error: removeError } = await sb.storage
        .from("artworks")
        .remove([oldImagePath]);

      if (removeError) {
        console.warn(
          "Hero setting cleared, but storage cleanup failed:",
          removeError.message
        );

        toast("Hero image removed from the website, but its stored file could not be deleted.");
        return;
      }
    }

    toast("Homepage hero image deleted.");

  } catch (error) {
    toast(error.message || "Could not delete the hero image.");

  } finally {
    savingHeroImage = false;
    button.textContent = "Delete hero image";
    button.disabled = !currentHeroImageUrl;
  }
});

/* =========================================
   CHANGE PASSWORD
========================================= */

$("#passwordForm").addEventListener("submit", async event => {
  event.preventDefault();

  const button = event.submitter;
  const password = $("#newPassword").value;

  if (password.length < 10 || password.length > 128) {
    toast("Your password must contain minimum of 10 characters.");
    return;
  }

  if (button) {
    button.disabled = true;
    button.textContent = "Updating password…";
  }

  try {
    const { error } = await sb.auth.updateUser({ password });

    if (error) throw error;

    event.target.reset();

    toast("Password updated successfully.");

  } catch (error) {
    toast(error.message || "Could not update password.");

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Update password";
    }
  }
});

/* =========================================
   CHANGE LOGIN EMAIL
========================================= */

const emailForm = $("#emailForm");
const emailVerificationSection = $("#emailVerificationSection");
const emailCodeInput = $("#emailVerificationCode");
const newEmailInput = $("#newEmail");

const requestEmailCodeBtn = $("#requestEmailCodeBtn");
const verifyEmailCodeBtn = $("#verifyEmailCodeBtn");
const cancelEmailChangeBtn = $("#cancelEmailChangeBtn");

let pendingEmailChange = false;

/* Request a verification code. */

emailForm.addEventListener("submit", async event => {
  event.preventDefault();

  if (!session?.access_token) {
    toast("Your session has expired. Please sign in again.");
    return;
  }

  const email = newEmailInput.value.trim().toLowerCase();

  if (!email) {
    toast("Enter your new email address.");
    newEmailInput.focus();
    return;
  }

  requestEmailCodeBtn.disabled = true;
  requestEmailCodeBtn.textContent = "Sending code…";

  try {
    await authApiRequest("/api/auth/email-change/request", {
      email
    });

    pendingEmailChange = true;

    // Lock the address so the code cannot be submitted
    // against a different email address.
    newEmailInput.readOnly = true;

    emailCodeInput.value = "";
    emailVerificationSection.classList.remove("hidden");

    toast("Verification code sent to your new email address.");

    emailCodeInput.focus();

  } catch (error) {
    toast(error.message || "Could not send the verification code.");

  } finally {
    requestEmailCodeBtn.disabled = false;
    requestEmailCodeBtn.textContent = "Send verification code";
  }
});

/* Verify the code and update the Supabase login email. */

verifyEmailCodeBtn.addEventListener("click", async () => {
  if (!pendingEmailChange) {
    toast("Request a verification code first.");
    return;
  }

  if (!session?.access_token) {
    toast("Your session has expired. Please sign in again.");
    return;
  }

  const email = newEmailInput.value.trim().toLowerCase();
  const code = emailCodeInput.value.trim();

  if (!/^\d{6}$/.test(code)) {
    toast("Enter the six-digit verification code.");
    emailCodeInput.focus();
    return;
  }

  verifyEmailCodeBtn.disabled = true;
  verifyEmailCodeBtn.textContent = "Verifying…";

  try {
    const result = await authApiRequest(
      "/api/auth/email-change/verify",
      {
        email,
        code
      }
    );

    pendingEmailChange = false;

    emailForm.reset();
    newEmailInput.readOnly = false;
    emailVerificationSection.classList.add("hidden");

    // The backend has already updated the Auth email.
    // Refresh the current session to obtain updated user details.
    const { data, error } = await sb.auth.refreshSession();

    if (!error && data?.session) {
      session = data.session;
    }

    toast(
      `Login email updated successfully to ${result.email || email}.`
    );

  } catch (error) {
    toast(error.message || "Could not verify the email address.");

  } finally {
    verifyEmailCodeBtn.disabled = false;
    verifyEmailCodeBtn.textContent = "Verify and update email";
  }
});

/* Cancel an outstanding email change. */

cancelEmailChangeBtn.addEventListener("click", () => {
  pendingEmailChange = false;

  emailForm.reset();
  newEmailInput.readOnly = false;
  emailVerificationSection.classList.add("hidden");

  toast("Email change cancelled.");
});

/* =========================================
   SUPABASE AUTH EVENTS
========================================= */

if (window.sb) {
  sb.auth.onAuthStateChange((event, newSession) => {
    if (event === "SIGNED_OUT") {
      session = null;
      pendingEmailChange = false;

      if (emailForm) {
        emailForm.reset();
        newEmailInput.readOnly = false;
        emailVerificationSection.classList.add("hidden");
      }

      showLogin();
      return;
    }

    if (
      event === "TOKEN_REFRESHED" ||
      event === "SIGNED_IN" ||
      event === "USER_UPDATED"
    ) {
      session = newSession;
    }
  });
}

ensureAdmin();