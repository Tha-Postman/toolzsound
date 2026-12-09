
const $ = selector => document.querySelector(selector);

let beats = [];
let currency = localStorage.getItem("tm_currency") || "NGN";
let activeAudio = null;
let activeBeatId = null;
let playbackToken = 0;

const formatMoney = (amount, selectedCurrency = currency) =>
  new Intl.NumberFormat(
    selectedCurrency === "NGN" ? "en-NG" : "en-US",
    {
      style: "currency",
      currency: selectedCurrency,
      maximumFractionDigits: 2
    }
  ).format(Number(amount || 0));

function toast(message) {
  const element = $("#toast");
  if (!element) return;

  element.textContent = message;
  element.classList.add("show");
  setTimeout(() => element.classList.remove("show"), 3000);
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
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

function safeImageUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function icon(name) {
  const icons = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zm6 0h4v14h-4z" fill="currentColor"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  return icons[name] || "";
}

function getOfferPrices(beat) {
  return (beat.offers || [])
    .map(offer => Number(
      currency === "NGN" ? offer.price_ngn : offer.price_usd
    ))
    .filter(price => Number.isFinite(price) && price > 0);
}

function getMinimumPrice(beat) {
  const prices = getOfferPrices(beat);
  return prices.length ? Math.min(...prices) : null;
}

function updateCurrencyButton() {
  const button = $("#currencyToggle");
  if (!button) return;

  button.innerHTML =
    `${currency === "NGN" ? "₦ NGN" : "$ USD"} <span>${icon("arrow")}</span>`;
}

function stopActiveAudio() {
  playbackToken++;

  if (activeAudio) {
    activeAudio.pause();
    activeAudio.removeAttribute("src");
    activeAudio.load();
  }

  activeAudio = null;
  activeBeatId = null;

  document.querySelectorAll(".track-play").forEach(button => {
    button.innerHTML = icon("play");
    button.classList.remove("is-playing");
    button.setAttribute("aria-label", "Play preview");
  });

  document.querySelectorAll(".track-row").forEach(row => {
    row.classList.remove("is-playing");
  });
}

function resetTrackButton(beatId) {
  const row = document.querySelector(
    `.track-row[data-beat-id="${CSS.escape(String(beatId))}"]`
  );

  if (!row) return;

  const button = row.querySelector(".track-play");

  if (button) {
    button.innerHTML = icon("play");
    button.classList.remove("is-playing");
    button.disabled = false;
    button.setAttribute("aria-label", "Play preview");
  }

  row.classList.remove("is-playing");
}

async function playBeat(beat) {
  const beatId = String(beat.id);

  if (activeBeatId === beatId && activeAudio) {
    if (activeAudio.paused) {
      try {
        await activeAudio.play();
      } catch {
        toast("Could not resume this preview.");
      }
    } else {
      activeAudio.pause();
    }

    updatePlayingState(beatId);
    return;
  }

  stopActiveAudio();

  const token = playbackToken;
  const row = document.querySelector(
    `.track-row[data-beat-id="${CSS.escape(beatId)}"]`
  );
  const button = row?.querySelector(".track-play");

  if (!button) return;

  button.disabled = true;
  button.innerHTML = '<span class="track-loading"></span>';

  try {
    const response = await fetch(
      `/api/beats/${encodeURIComponent(beatId)}/preview`,
      { cache: "no-store" }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data.preview_url) {
      throw new Error(data.error || "Preview unavailable.");
    }

    // Ignore an older request if the user has already selected another beat.
    if (token !== playbackToken) return;

    const audio = new Audio(data.preview_url);
    audio.preload = "none";

    activeAudio = audio;
    activeBeatId = beatId;

    audio.addEventListener("play", () => updatePlayingState(beatId));
    audio.addEventListener("pause", () => updatePlayingState(beatId));

    audio.addEventListener("ended", () => {
      if (activeBeatId === beatId) {
        activeAudio = null;
        activeBeatId = null;
        resetTrackButton(beatId);
      }
    });

    audio.addEventListener("error", () => {
      if (activeBeatId === beatId) {
        activeAudio = null;
        activeBeatId = null;
        resetTrackButton(beatId);
        toast("Could not play this preview.");
      }
    });

    await audio.play();
    updatePlayingState(beatId);
  } catch (error) {
    if (token === playbackToken) {
      resetTrackButton(beatId);
      toast(error.message || "Could not load the preview.");
    }
  } finally {
    if (token === playbackToken && button.isConnected) {
      button.disabled = false;
    }
  }
}

function updatePlayingState(beatId) {
  const row = document.querySelector(
    `.track-row[data-beat-id="${CSS.escape(String(beatId))}"]`
  );

  if (!row || !activeAudio) return;

  const button = row.querySelector(".track-play");
  const isPlaying = !activeAudio.paused;

  if (button) {
    button.innerHTML = icon(isPlaying ? "pause" : "play");
    button.classList.toggle("is-playing", isPlaying);
    button.setAttribute(
      "aria-label",
      isPlaying ? "Pause preview" : "Play preview"
    );
  }

  row.classList.toggle("is-playing", isPlaying);
}


async function loadProfile() {
  if (!window.sb) return;

  const { data, error } = await sb
    .from("site_settings")
    .select("key,value");

  if (error) {
    console.warn("Could not load producer profile:", error.message);
    return;
  }

  const settings = Object.fromEntries(
    (data || []).map(item => [item.key, item.value])
  );

  // Homepage hero image
  const heroPhoto = $(".hero-photo");
  const heroImageUrl = safeImageUrl(settings.hero_image || "");

  if (heroPhoto && heroImageUrl) {
    const image = document.createElement("img");

    image.src = heroImageUrl;
    image.alt = "TOOLZ MR. PRODUCER";
    image.className = "hero-image";

    image.style.width = "100%";
    image.style.height = "100%";
    image.style.objectFit = "cover";
    image.style.position = "relative";
    image.style.zIndex = "1";

    heroPhoto.replaceChildren(image);
  }

  // Producer bio
  if (settings.bio && $("#producerBio")) {
    $("#producerBio").textContent = settings.bio;
  }

  // Instagram homepage button
  const instagramLink = $("#instagramLink");

  if (instagramLink && settings.instagram) {
    instagramLink.href = settings.instagram;
  }

  // Other Instagram links
  if (settings.instagram) {
    document.querySelectorAll("[data-instagram]").forEach(link => {
      link.href = settings.instagram;
    });
  }

  // Email
  if (settings.email && $("#emailLink")) {
    $("#emailLink").href = `mailto:${settings.email}`;
  }

  // YouTube
  if (settings.youtube) {
    document.querySelectorAll("[data-youtube]").forEach(link => {
      link.href = settings.youtube;
    });
  }
}


async function loadBeats() {
  const grid = $("#beatGrid");
  if (!grid) return;

  if (!window.sb) {
    grid.innerHTML = `
      <div class="empty-state">
        Connect Supabase using the setup guide to load the beat catalogue.
      </div>
    `;
    return;
  }

  const { data, error } = await sb
    .from("beats")
    .select(`
      id,title,genre,bpm,musical_key,mood,description,
      cover_url,preview_path,preview_seconds,created_at,
      offers(id,label,format,price_ngn,price_usd,duration_seconds)
    `)
    .eq("is_published", true)
    .order("created_at", { ascending: false });

  if (error) {
    grid.innerHTML = `
      <div class="empty-state">
        Catalogue is temporarily unavailable. Please try again.
      </div>
    `;
    console.error("Catalogue error:", error);
    return;
  }

  beats = data || [];

  const genres = [
    ...new Set(beats.map(beat => beat.genre).filter(Boolean))
  ].sort();

  const genreFilter = $("#genreFilter");

  if (genreFilter) {
    genreFilter.innerHTML =
      '<option value="">All genres</option>' +
      genres.map(genre =>
        `<option value="${escapeHtml(genre)}">${escapeHtml(genre)}</option>`
      ).join("");
  }

  renderBeats();
}

function renderBeats() {
  const grid = $("#beatGrid");
  if (!grid) return;

  const query = ($("#beatSearch")?.value || "").toLowerCase().trim();
  const genre = $("#genreFilter")?.value || "";
  const sort = $("#sortBeats")?.value || "newest";

  const rows = beats.filter(beat => {
    const matchesGenre = !genre || beat.genre === genre;

    const searchableText = [
      beat.title,
      beat.genre,
      beat.mood,
      beat.description
    ].join(" ").toLowerCase();

    return matchesGenre && searchableText.includes(query);
  });

  rows.sort((a, b) => {
    if (sort === "price-low") {
      return (getMinimumPrice(a) ?? Infinity) -
        (getMinimumPrice(b) ?? Infinity);
    }

    if (sort === "price-high") {
      return (getMinimumPrice(b) ?? -Infinity) -
        (getMinimumPrice(a) ?? -Infinity);
    }

    return new Date(b.created_at) - new Date(a.created_at);
  });

  grid.innerHTML = rows.length
    ? rows.map((beat, index) => {
        const minimumPrice = getMinimumPrice(beat);
        const cover = safeImageUrl(beat.cover_url);
        const priceText = minimumPrice !== null
          ? formatMoney(minimumPrice)
          : "Price unavailable";

        const fullDuration = getBeatDuration(beat);

        const durationText = fullDuration
          ? `${formatDuration(fullDuration)} full beat`
          : "Full duration unavailable";

        const previewDuration = Number(beat.preview_seconds);

        const previewText = previewDuration > 0
          ? `${Math.min(previewDuration, 60)} sec preview`
          : "Preview";

        const metadata = [
          beat.genre,
          beat.mood,
          beat.bpm ? `${beat.bpm} BPM` : "",
          beat.musical_key || ""
        ].filter(Boolean).join(" · ");

        return `
          <article class="track-row" data-beat-id="${escapeHtml(beat.id)}">
            <div class="track-art">
              ${cover
                ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy">`
                : `<span class="track-art-placeholder">TM</span>`
              }
            </div>

            <button
              class="track-play"
              type="button"
              data-play-beat="${escapeHtml(beat.id)}"
              aria-label="Play preview"
              title="Play preview"
            >
              ${icon("play")}
            </button>

            <div class="track-details">
              <a
                class="track-title"
                href="/beat.html?id=${encodeURIComponent(beat.id)}"
              >${escapeHtml(beat.title)}</a>

              <p>${escapeHtml(metadata || "Original instrumental")}</p>
            <small>
              ${escapeHtml(durationText)} · ${escapeHtml(previewText)}
            </small>
            </div>

            <div class="track-price">
              <strong>${escapeHtml(priceText)}</strong>
              <a
                class="track-view"
                href="/beat.html?id=${encodeURIComponent(beat.id)}"
                aria-label="View ${escapeHtml(beat.title)}"
              >View beat ${icon("arrow")}</a>
            </div>

            <span class="track-number">${String(index + 1).padStart(2, "0")}</span>
          </article>
        `;
      }).join("")
    : '<div class="empty-state">No beats match your search yet.</div>';
}

$("#beatGrid")?.addEventListener("click", event => {
  const button = event.target.closest("[data-play-beat]");
  if (!button) return;

  const beat = beats.find(
    item => String(item.id) === String(button.dataset.playBeat)
  );

  if (beat) playBeat(beat);
});

$("#beatSearch")?.addEventListener("input", renderBeats);
$("#genreFilter")?.addEventListener("change", renderBeats);
$("#sortBeats")?.addEventListener("change", renderBeats);

$("#currencyToggle")?.addEventListener("click", () => {
  currency = currency === "NGN" ? "USD" : "NGN";
  localStorage.setItem("tm_currency", currency);

  updateCurrencyButton();
  renderBeats();
});

/* =========================================
   PUBLIC MOBILE NAVIGATION
========================================= */

const publicHeader = $(".site-header");
const publicMenu = $("#mainNav");
const publicMenuToggle = $("#menuToggle");

function closePublicMenu() {
  publicMenu?.classList.remove("nav-open");

  if (publicMenuToggle) {
    publicMenuToggle.setAttribute("aria-expanded", "false");
    publicMenuToggle.setAttribute("aria-label", "Open navigation");
    publicMenuToggle.innerHTML =
      '<i class="fa-solid fa-bars" aria-hidden="true"></i>';
  }
}

function openPublicMenu() {
  publicMenu?.classList.add("nav-open");

  if (publicMenuToggle) {
    publicMenuToggle.setAttribute("aria-expanded", "true");
    publicMenuToggle.setAttribute("aria-label", "Close navigation");
    publicMenuToggle.innerHTML =
      '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
  }
}

publicMenuToggle?.addEventListener("click", event => {
  event.stopPropagation();

  if (publicMenu?.classList.contains("nav-open")) {
    closePublicMenu();
  } else {
    openPublicMenu();
  }
});

// Close when a navigation link is selected.
publicMenu?.querySelectorAll("a").forEach(link => {
  link.addEventListener("click", closePublicMenu);
});

// Close when the user clicks outside the header.
document.addEventListener("click", event => {
  if (!publicMenu?.classList.contains("nav-open")) return;
  if (publicHeader?.contains(event.target)) return;

  closePublicMenu();
});

// Close when the page scrolls.
window.addEventListener("scroll", closePublicMenu, {
  passive: true
});

// Close with Escape.
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closePublicMenu();
  }
});

if ($("#year")) {
  $("#year").textContent = new Date().getFullYear();
}

updateCurrencyButton();
loadProfile();
loadBeats();
