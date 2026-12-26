/**
 * WatchStream Plus — js/player.js
 * ----------------------------------------------------------------------------
 * Custom Liquid Glass video player with MP4/HLS playback and telemetry.
 * Controls:
 *  - Loading standard MP4 or Cloudflare R2 HLS (.m3u8) streams via hls.js fallback
 *  - Custom accessible controls (play/pause, seek ±10s, scrubber, volume, speed,
 *    fullscreen, picture-in-picture, keyboard shortcuts, idle auto-hide)
 *  - Box Office playback gating via guard.js (auth + rental verification)
 *  - Precise active watch-time tracking (counts playing seconds only) and
 *    periodic batch syncing into js/db.js -> Supabase `watch_logs`
 */

import { APP_CONFIG, supabase, resolveMediaUrl, appPath } from "./config.js";
import {
  fetchMovieById,
  createRentalRecord,
  logWatchTime,
  flushTelemetryQueue,
  savePlaybackProgress,
  getPlaybackProgress,
} from "./db.js";
import { checkPlaybackGuard, buildAuthRedirectUrl } from "./guard.js";

/**
 * Format seconds into M:SS or H:MM:SS.
 */
function formatTime(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

/**
 * Format seconds into a compact metadata badge label (e.g. "10m 34s", "1h 05m", "42s").
 */
function formatDurationBadge(totalSeconds) {
  const s = Math.floor(Number(totalSeconds) || 0);
  if (!Number.isFinite(s) || s <= 0) return "";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  if (mins > 0) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  return `${secs}s`;
}

const MEDIA_HOST = "media.watchstream.app";
const MEDIA_TOKEN_ENDPOINT = "https://media.watchstream.app/_token";
const TOKEN_REFRESH_INTERVAL_MS = 4 * 60 * 1000; // Refresh every 4 minutes before the 5-minute cookie expires

let activeHls = null;
let tokenRefreshTimer = null;

function stopTokenRefresh() {
  if (tokenRefreshTimer !== null) {
    clearInterval(tokenRefreshTimer);
    tokenRefreshTimer = null;
  }
}

function destroyActiveHls() {
  stopTokenRefresh();
  if (activeHls) {
    try {
      activeHls.destroy();
    } catch {
      // Ignore cleanup errors
    }
    activeHls = null;
  }
}

/**
 * Extract the top-level <folder> segment from a media.watchstream.app HLS URL.
 * Example: https://media.watchstream.app/hls-test/master.m3u8 -> "hls-test"
 */
function extractMediaFolder(streamUrl) {
  try {
    const parsed = new URL(streamUrl, window.location.href);
    if (parsed.hostname.toLowerCase() !== MEDIA_HOST) return "";
    const segments = parsed.pathname.split("/").filter(Boolean);
    const folder = segments[0] ? decodeURIComponent(segments[0]).trim() : "";
    if (!folder || folder === "." || folder === "..") return "";
    return folder;
  } catch {
    return "";
  }
}

/**
 * Retrieve a fresh Supabase session right before authorizing /_token.
 * Calls supabase.auth.getSession() first; if missing, expired, or forceRefresh=true,
 * calls supabase.auth.refreshSession() once so we always send a fresh token.
 */
async function getFreshSessionInfo({ forceRefresh = false } = {}) {
  let session = null;

  if (!forceRefresh) {
    try {
      const { data } = await supabase.auth.getSession();
      session = data?.session || null;
    } catch (err) {
      console.warn("[player] Session lookup failed:", err?.message || err);
    }
  }

  const initiallyExpired = Date.now() / 1000 > (session?.expires_at ?? 0);
  if (forceRefresh || !session?.access_token || initiallyExpired) {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (error) {
        console.warn("[player] Session refresh warning:", error.message);
      }
      if (data?.session) {
        session = data.session;
      }
    } catch (err) {
      console.warn("[player] Session refresh failed:", err?.message || err);
    }
  }

  const accessToken = session?.access_token || "";
  const isExpired = Date.now() / 1000 > (session?.expires_at ?? 0);
  return { session, accessToken, isExpired };
}

/**
 * Request/refresh the Cloudflare Worker signed `ws` cookie for <folder>.
 * Uses fresh Supabase access tokens and retries once with refreshSession() on 401.
 */
async function requestSignedMediaCookie(folder, hasRetried = false) {
  const tokenUrl = `${MEDIA_TOKEN_ENDPOINT}?folder=${encodeURIComponent(folder)}`;
  const { accessToken } = await getFreshSessionInfo({
    forceRefresh: hasRetried,
  });

  if (!accessToken) {
    throw new Error("Sign in required to authorize stream playback.");
  }

  const response = await fetch(tokenUrl, {
    method: "GET",
    credentials: "include",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  // If Worker rejected an expired/rotated JWT with 401, refresh the session once and retry
  if (response.status === 401 && !hasRetried) {
    return requestSignedMediaCookie(folder, true);
  }

  if (!response.ok) {
    throw new Error(`Stream authorization failed (${response.status}).`);
  }
}

function clearTokenError() {
  const gate = document.getElementById("player-gate");
  if (!gate) return;
  gate.innerHTML = "";
  gate.classList.add("hidden");
}

/**
 * Clean, friendly authorization error card with a Retry Playback button.
 */
function renderTokenAuthError(onRetry = null) {
  const gate = document.getElementById("player-gate");
  if (!gate) return;

  gate.innerHTML = `
    <div class="gate-icon">
      <i data-lucide="alert-circle"></i>
    </div>
    <h2>Unable to start playback</h2>
    <p>We couldn't authorize this stream right now. Please check your connection and try again.</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-gold" id="gate-retry-btn">
        <i data-lucide="refresh-cw"></i>
        <span>Retry Playback</span>
      </button>
    </div>
  `;
  gate.classList.remove("hidden");
  window.lucide?.createIcons?.();

  if (typeof onRetry === "function") {
    document.getElementById("gate-retry-btn")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = `<span>Retrying…</span>`;
      onRetry();
    });
  }
}

const ADMIN_EMAILS = new Set(["temiloluwa809@gmail.com"]);

function isAdminUser(user) {
  if (!user) return false;
  const email = String(user.email || "").trim().toLowerCase();
  const appRole = String(user.app_metadata?.role || "").trim().toLowerCase();
  const userRole = String(user.user_metadata?.role || "").trim().toLowerCase();
  return appRole === "admin" || userRole === "admin" || ADMIN_EMAILS.has(email);
}

function renderAdminTelemetryCard(user) {
  const detailsEl = document.getElementById("watch-details");
  const card = document.getElementById("telemetry-card");
  if (!card) return;

  if (!isAdminUser(user)) {
    card.innerHTML = "";
    card.hidden = true;
    detailsEl?.classList.remove("has-telemetry");
    return;
  }

  card.innerHTML = `
    <h3>
      <i data-lucide="activity"></i>
      <span>Watch-Time Telemetry</span>
    </h3>
    <div class="telemetry-row">
      <span>Table</span>
      <strong>watch_logs</strong>
    </div>
    <div class="telemetry-row">
      <span>video_id</span>
      <strong id="telemetry-video-id">—</strong>
    </div>
    <div class="telemetry-row">
      <span>creator_id</span>
      <strong id="telemetry-creator-id">—</strong>
    </div>
    <div class="telemetry-row">
      <span>Pending Batch</span>
      <strong id="telemetry-session-sec">0s</strong>
    </div>
    <div class="telemetry-row">
      <span>Session Total</span>
      <strong id="telemetry-total-sec">0s</strong>
    </div>
    <div class="telemetry-status" id="telemetry-status">Initializing telemetry engine…</div>
  `;
  card.hidden = false;
  detailsEl?.classList.add("has-telemetry");
  window.lucide?.createIcons?.();
}

function startTokenRefresh(folder) {
  stopTokenRefresh();
  if (!folder) return;
  tokenRefreshTimer = setInterval(async () => {
    try {
      await requestSignedMediaCookie(folder);
    } catch (err) {
      console.warn("[player] Signed cookie refresh failed:", err?.message || err);
    }
  }, TOKEN_REFRESH_INTERVAL_MS);
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

/**
 * Load hls.js from our locally served npm package first, falling back to CDN
 * if deployed on a static host without Node/Express vendor routing.
 */
async function ensureHlsLoaded() {
  if (window.Hls) return window.Hls;
  try {
    await loadScript(appPath("vendor/hls/hls.min.js"));
  } catch {
    await loadScript("https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js");
  }
  return window.Hls || null;
}

/**
 * Format a quality level label (e.g., "1080p", "720p", "480p").
 */
function formatLevelLabel(level, index) {
  if (level?.height) return `${level.height}p`;
  if (level?.name) return level.name;
  if (level?.bitrate) return `${Math.round(level.bitrate / 1000)} kbps`;
  return `Level ${index + 1}`;
}

/**
 * Render a clean Auto / detected-resolution quality entry for direct MP4 or
 * native HLS streams so the Quality selector stays visible alongside Speed.
 */
function populateFallbackQualityMenu(videoEl, qualitySection, qualityOptionsEl, movie) {
  if (!qualityOptionsEl) return;
  if (qualitySection) qualitySection.hidden = false;

  const renderLabel = () => {
    const h = Number(videoEl?.videoHeight) || 0;
    const label = h > 0 ? `Auto (${h}p)` : movie?.quality ? `Auto (${movie.quality})` : "Auto";
    qualityOptionsEl.innerHTML = "";
    const autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.className = "settings-option active";
    autoBtn.dataset.quality = "auto";
    autoBtn.setAttribute("role", "menuitemradio");
    autoBtn.setAttribute("aria-checked", "true");
    autoBtn.textContent = label;
    qualityOptionsEl.appendChild(autoBtn);

    if (h > 0) {
      const sourceBtn = document.createElement("button");
      sourceBtn.type = "button";
      sourceBtn.className = "settings-option";
      sourceBtn.dataset.quality = "source";
      sourceBtn.setAttribute("role", "menuitemradio");
      sourceBtn.setAttribute("aria-checked", "false");
      sourceBtn.textContent = `${h}p (Source)`;
      qualityOptionsEl.appendChild(sourceBtn);
    }
  };

  renderLabel();
  qualityOptionsEl.onclick = (e) => {
    const btn = e.target.closest?.("[data-quality]");
    if (!btn) return;
    qualityOptionsEl.querySelectorAll("[data-quality]").forEach((opt) => {
      const isActive = opt === btn;
      opt.classList.toggle("active", isActive);
      opt.setAttribute("aria-checked", String(isActive));
    });
  };
  qualityOptionsEl._syncLevels = renderLabel;
}

/**
 * Populate and bind the Midnight Obsidian quality list inside the Settings
 * gear popover from hls.levels (sorted highest resolution first, deduplicated by height).
 */
function setupQualityMenu(hls, qualitySection, qualityOptionsEl, showToast, onFatalFallback = null) {
  if (!qualityOptionsEl || !hls) return;

  let selectedLevel = -1;
  let networkRetryCount = 0;

  if (qualitySection) qualitySection.hidden = false;

  const setActiveButton = (value) => {
    qualityOptionsEl.querySelectorAll("[data-quality]").forEach((btn) => {
      const isActive = Number(btn.dataset.quality) === value;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-checked", String(isActive));
    });
  };

  const updateAutoLabel = (switchedLevelIndex = -1) => {
    const autoBtn = qualityOptionsEl.querySelector('[data-quality="-1"]');
    if (!autoBtn) return;
    const idx =
      switchedLevelIndex >= 0
        ? switchedLevelIndex
        : hls.currentLevel >= 0
          ? hls.currentLevel
          : hls.loadLevel >= 0
            ? hls.loadLevel
            : hls.nextAutoLevel;
    const current = idx >= 0 ? hls.levels?.[idx] : null;
    if (selectedLevel < 0 && current?.height) {
      autoBtn.textContent = `Auto (${current.height}p)`;
    } else {
      autoBtn.textContent = "Auto";
    }
  };

  const populate = () => {
    const levels = Array.isArray(hls.levels) ? hls.levels : [];
    if (qualitySection) qualitySection.hidden = false;
    if (!levels.length) {
      qualityOptionsEl.innerHTML = `
        <button type="button" class="settings-option active" data-quality="-1" role="menuitemradio" aria-checked="true">Auto</button>
      `;
      return;
    }

    // Deduplicate by resolution height, keeping the highest bitrate variant for each
    const bestByHeight = new Map();
    levels.forEach((level, index) => {
      const key = level.height ? `h_${level.height}` : `i_${index}`;
      const existing = bestByHeight.get(key);
      if (!existing || (level.bitrate || 0) > (existing.level.bitrate || 0)) {
        bestByHeight.set(key, { level, index });
      }
    });

    const sorted = Array.from(bestByHeight.values()).sort(
      (a, b) =>
        (b.level.height || 0) - (a.level.height || 0) ||
        (b.level.bitrate || 0) - (a.level.bitrate || 0)
    );

    qualityOptionsEl.innerHTML = "";

    const autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.className = "settings-option active";
    autoBtn.dataset.quality = "-1";
    autoBtn.setAttribute("role", "menuitemradio");
    autoBtn.setAttribute("aria-checked", "true");
    autoBtn.textContent = "Auto";
    qualityOptionsEl.appendChild(autoBtn);

    sorted.forEach(({ level, index }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "settings-option";
      btn.dataset.quality = String(index);
      btn.setAttribute("role", "menuitemradio");
      btn.setAttribute("aria-checked", "false");
      btn.textContent = formatLevelLabel(level, index);
      qualityOptionsEl.appendChild(btn);
    });

    selectedLevel = -1;
    setActiveButton(-1);
  };

  const HlsCtor = window.Hls;
  if (HlsCtor?.Events) {
    hls.on(HlsCtor.Events.MANIFEST_PARSED, (_event, data) => {
      networkRetryCount = 0;
      populate();
      updateAutoLabel(typeof data?.firstLevel === "number" ? data.firstLevel : -1);
    });

    hls.on(HlsCtor.Events.LEVEL_LOADED, (_event, data) => {
      if (qualityOptionsEl.querySelectorAll("[data-quality]").length <= 1) {
        populate();
      }
      updateAutoLabel(typeof data?.level === "number" ? data.level : -1);
    });

    hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_event, data) => {
      updateAutoLabel(typeof data?.level === "number" ? data.level : -1);
    });

    hls.on(HlsCtor.Events.ERROR, (_event, data) => {
      if (!data?.fatal) return;
      if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && networkRetryCount < 1) {
        networkRetryCount += 1;
        hls.startLoad();
      } else if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
      } else if (typeof onFatalFallback === "function") {
        onFatalFallback();
      } else {
        destroyActiveHls();
        renderTokenAuthError(() => {
          showToast?.("Retrying playback…", "info");
        });
      }
    });
  }

  qualityOptionsEl.onclick = (e) => {
    const btn = e.target.closest?.("[data-quality]");
    if (!btn) return;
    const selected = Number(btn.dataset.quality);
    selectedLevel = Number.isNaN(selected) ? -1 : selected;
    hls.currentLevel = selectedLevel;
    setActiveButton(selectedLevel);
    updateAutoLabel();
    if (selectedLevel < 0) {
      showToast?.("Quality set to Auto", "info");
    } else {
      showToast?.(`Quality set to ${btn.textContent || "Manual"}`, "info");
    }
  };

  // Expose helper so opening the Settings menu always reflects live HLS levels
  qualityOptionsEl._syncLevels = () => {
    if (
      qualityOptionsEl.querySelectorAll("[data-quality]").length <= 1 &&
      Array.isArray(hls.levels) &&
      hls.levels.length
    ) {
      populate();
    }
    updateAutoLabel();
  };
}

/**
 * Attach MP4 or HLS (.m3u8) stream to the <video> element.
 * For .m3u8: prefers hls.js on MSE-capable browsers, falls back to native HLS
 * for Safari/iOS, and sends credentials ONLY for media.watchstream.app so
 * public CORS-enabled streams play cleanly without credential rejections.
 */
async function attachSource(
  videoEl,
  rawUrl,
  { qualitySection, qualityOptionsEl, showToast, fallbackUrl = "", movie = null, isFallbackAttempt = false } = {}
) {
  destroyActiveHls();
  clearTokenError();
  if (qualitySection) qualitySection.hidden = false;

  const url = resolveMediaUrl(rawUrl);
  const resolvedFallback = fallbackUrl ? resolveMediaUrl(fallbackUrl) : "";
  const canTryFallback = Boolean(resolvedFallback && resolvedFallback !== url && !isFallbackAttempt);
  const isHls = /\.m3u8(\?|$)/i.test(url);

  const tryFallbackOrError = (reason = "Stream playback error") => {
    if (canTryFallback) {
      console.info(`[player] Switching to fallback stream after: ${reason}`);
      return attachSource(videoEl, resolvedFallback, {
        qualitySection,
        qualityOptionsEl,
        showToast,
        fallbackUrl: "",
        movie,
        isFallbackAttempt: true,
      });
    }
    renderTokenAuthError(() => {
      attachSource(videoEl, rawUrl, {
        qualitySection,
        qualityOptionsEl,
        showToast,
        fallbackUrl: resolvedFallback,
        movie,
        isFallbackAttempt: false,
      });
    });
    showToast?.("Unable to start playback. Please try again.", "error");
    return null;
  };

  videoEl.onerror = () => {
    if (videoEl.getAttribute("src") && canTryFallback) {
      videoEl.onerror = null;
      tryFallbackOrError("video element error");
    }
  };

  if (!isHls) {
    videoEl.removeAttribute("crossorigin");
    populateFallbackQualityMenu(videoEl, qualitySection, qualityOptionsEl, movie);
    videoEl.addEventListener("loadedmetadata", () => qualityOptionsEl?._syncLevels?.(), { once: true });
    videoEl.src = url;
    videoEl.load();
    return null;
  }

  // Authorize Cloudflare R2 HLS stream cookie ONLY for media.watchstream.app
  const folder = extractMediaFolder(url);
  if (folder) {
    try {
      await requestSignedMediaCookie(folder);
      clearTokenError();
      startTokenRefresh(folder);
    } catch (err) {
      console.warn("[player] Stream token request failed:", err?.message || err);
      return tryFallbackOrError(err?.message || "token auth failed");
    }
  }

  // Prefer hls.js when MSE is supported so adaptive ABR & manual quality switching work consistently
  try {
    const HlsCtor = await ensureHlsLoaded();
    if (HlsCtor && HlsCtor.isSupported()) {
      const hls = new HlsCtor({
        enableWorker: true,
        lowLatencyMode: false,
        xhrSetup: (xhr, reqUrl) => {
          // Send cookies strictly to media.watchstream.app so public CDNs with ACAO:* aren't blocked
          const needsCreds = Boolean(extractMediaFolder(reqUrl || url));
          xhr.withCredentials = needsCreds;
        },
      });
      activeHls = hls;
      setupQualityMenu(hls, qualitySection, qualityOptionsEl, showToast, () => {
        tryFallbackOrError("fatal HLS error");
      });
      hls.loadSource(url);
      hls.attachMedia(videoEl);
      return hls;
    }
  } catch (err) {
    console.warn("[player] hls.js load failed, checking native HLS fallback:", err);
  }

  // Native HLS fallback for Safari / iOS
  if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
    if (folder) {
      videoEl.crossOrigin = "use-credentials";
    } else {
      videoEl.removeAttribute("crossorigin");
    }
    populateFallbackQualityMenu(videoEl, qualitySection, qualityOptionsEl, movie);
    videoEl.src = url;
    videoEl.load();
    return null;
  }

  videoEl.removeAttribute("crossorigin");
  populateFallbackQualityMenu(videoEl, qualitySection, qualityOptionsEl, movie);
  videoEl.src = url;
  showToast?.("Your browser does not support HLS playback.", "error");
  return null;
}

/**
 * Initialize the watch/ custom cinema player and telemetry loop.
 */
export async function initWatchPage({ showToast }) {
  const params = new URLSearchParams(window.location.search);
  const movieId = params.get("id") || "tears-of-steel";
  const isTrailerMode = params.get("mode") === "trailer";

  // Hard gate: never load catalog metadata or video stream for signed-out visitors
  const activeSession = await checkPlaybackGuard(null);
  if (!activeSession.session?.user) {
    window.location.replace(appPath(""));
    return;
  }

  const movie = await fetchMovieById(movieId);
  if (!movie) {
    document.getElementById("watch-title").textContent = "Film not found";
    document.getElementById("watch-synopsis").textContent =
      "We could not locate this title in the WatchStream Plus catalog.";
    return;
  }

  // Update page metadata & details
  document.title = `${movie.title} — WatchStream Plus`;
  populateFilmDetails(movie, isTrailerMode);

  // Render visible Watch-Time Telemetry panel only for admin; background tracking stays active for all users
  renderAdminTelemetryCard(activeSession.session.user);

  const shell = document.getElementById("player-shell");
  const video = document.getElementById("ws-video");
  const gate = document.getElementById("player-gate");
  const telemetryStatusEl = document.getElementById("telemetry-status");
  const telemetrySessionSecEl = document.getElementById("telemetry-session-sec");
  const telemetryTotalSecEl = document.getElementById("telemetry-total-sec");
  const telemetryVideoEl = document.getElementById("telemetry-video-id");
  const telemetryCreatorEl = document.getElementById("telemetry-creator-id");

  if (telemetryVideoEl) telemetryVideoEl.textContent = movie.id;
  if (telemetryCreatorEl) telemetryCreatorEl.textContent = movie.creator_id;

  video.poster = movie.image;

  // Retry any offline watch_logs batches quietly on page load
  flushTelemetryQueue();

  // Check playback permissions unless previewing trailer
  const guardResult = isTrailerMode
    ? { allowed: true, reason: "trailer", session: activeSession.session }
    : await checkPlaybackGuard(movie);

  if (!guardResult.allowed) {
    renderPlaybackGate({ gate, movie, guardResult, showToast });
    if (telemetryStatusEl) {
      telemetryStatusEl.textContent =
        guardResult.reason === "auth_required"
          ? "Sign in required to unlock Box Office stream."
          : "Awaiting 48-hour Box Office rental unlock.";
    }
    return;
  }

  gate.classList.add("hidden");

  const qualitySection = document.getElementById("settings-quality-section");
  const qualityOptionsEl = document.getElementById("settings-quality-options");
  const streamToPlay = isTrailerMode ? movie.trailerUrl : movie.streamUrl;
  const fallbackStream = isTrailerMode ? movie.fallbackUrl || "" : movie.fallbackUrl || "";

  // Auto-detect and show the real video duration once stream metadata loads
  const syncRealDuration = () => {
    const label = formatDurationBadge(video.duration);
    if (!label) return;
    const durationPill = document.getElementById("watch-meta-duration");
    if (durationPill) {
      durationPill.textContent = label;
      durationPill.hidden = false;
    }
  };
  video.addEventListener("loadedmetadata", syncRealDuration);
  video.addEventListener("durationchange", syncRealDuration);

  await attachSource(video, streamToPlay, {
    qualitySection,
    qualityOptionsEl,
    showToast,
    fallbackUrl: fallbackStream,
    movie,
  });

  // Restore saved playback position for full features
  if (!isTrailerMode) {
    const saved = getPlaybackProgress(movie.id);
    if (saved?.currentTime > 5 && saved.percent < 95) {
      video.addEventListener(
        "loadedmetadata",
        () => {
          if (saved.currentTime < video.duration - 10) {
            video.currentTime = saved.currentTime;
            showToast?.(`Resumed at ${formatTime(saved.currentTime)}`, "info");
          }
        },
        { once: true }
      );
    }
  }

  // ── Custom Controls Wiring ────────────────────────────────────────────────
  const playToggle = document.getElementById("ctrl-play");
  const centerBtn = document.getElementById("player-center-btn");
  const muteBtn = document.getElementById("ctrl-mute");
  const volumeSlider = document.getElementById("ctrl-volume");
  const settingsBtn = document.getElementById("ctrl-settings");
  const settingsMenu = document.getElementById("player-settings-menu");
  const speedOptionsEl = document.getElementById("settings-speed-options");
  const pipBtn = document.getElementById("ctrl-pip");
  const fsBtn = document.getElementById("ctrl-fullscreen");
  const scrubber = document.getElementById("scrubber-input");
  const scrubberFill = document.getElementById("scrubber-fill");
  const scrubberBuffer = document.getElementById("scrubber-buffer");
  const timeDisplay = document.getElementById("ctrl-time");

  function setPlayIcon(isPlaying) {
    shell.classList.toggle("playing", isPlaying);
    const iconName = isPlaying ? "pause" : "play";
    playToggle.innerHTML = `<i data-lucide="${iconName}"></i>`;
    window.lucide?.createIcons?.();
  }

  async function togglePlayback() {
    try {
      if (video.paused || video.ended) {
        await video.play();
      } else {
        video.pause();
      }
    } catch (err) {
      console.warn("[player] Playback toggle blocked:", err.message);
    }
  }

  playToggle?.addEventListener("click", () => {
    togglePlayback();
    bumpActivity();
  });
  centerBtn?.addEventListener("click", () => {
    if (!video.paused && shell.classList.contains("idle")) {
      bumpActivity();
      return;
    }
    togglePlayback();
    bumpActivity();
  });
  volumeSlider?.addEventListener("input", (e) => {
    video.volume = Number(e.target.value);
    video.muted = video.volume === 0;
  });

  muteBtn?.addEventListener("click", () => {
    video.muted = !video.muted;
    muteBtn.innerHTML = `<i data-lucide="${video.muted ? "volume-x" : "volume-2"}"></i>`;
    window.lucide?.createIcons?.();
  });

  // Settings (gear) popover toggle for Quality & Playback Speed
  let settingsOpen = false;
  function setSettingsOpen(open) {
    settingsOpen = Boolean(open);
    if (settingsMenu) settingsMenu.hidden = !settingsOpen;
    if (settingsBtn) {
      settingsBtn.setAttribute("aria-expanded", String(settingsOpen));
      settingsBtn.classList.toggle("is-active", settingsOpen);
    }
    if (settingsOpen) {
      qualityOptionsEl?._syncLevels?.();
      shell.classList.remove("idle");
      clearTimeout(idleTimer);
    } else {
      scheduleHide();
    }
  }

  settingsBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    setSettingsOpen(!settingsOpen);
  });

  settingsMenu?.addEventListener("click", (e) => {
    e.stopPropagation();
  });

  document.addEventListener("click", (e) => {
    if (settingsOpen && !e.target.closest?.(".player-settings-wrap")) {
      setSettingsOpen(false);
    }
  });

  speedOptionsEl?.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-speed]");
    if (!btn) return;
    const rate = Number(btn.dataset.speed) || 1;
    video.playbackRate = rate;
    speedOptionsEl.querySelectorAll("[data-speed]").forEach((opt) => {
      const isActive = opt === btn;
      opt.classList.toggle("active", isActive);
      opt.setAttribute("aria-checked", String(isActive));
    });
    showToast?.(`Speed set to ${rate}×`, "info");
    setSettingsOpen(false);
  });

  // Hide PiP button only if browser genuinely does not support PiP
  const pipSupported = Boolean(
    document.pictureInPictureEnabled && typeof video.requestPictureInPicture === "function"
  );
  if (pipBtn) {
    pipBtn.hidden = !pipSupported;
    if (pipSupported) {
      pipBtn.addEventListener("click", async () => {
        try {
          if (document.pictureInPictureElement) {
            await document.exitPictureInPicture();
          } else {
            await video.requestPictureInPicture();
          }
        } catch {
          // Ignore transient PiP errors
        }
      });
    }
  }

  const castBtn = document.getElementById("ctrl-cast");

  function setFullscreenIcon(isFullscreen) {
    if (!fsBtn) return;
    fsBtn.innerHTML = `<i data-lucide="${isFullscreen ? "minimize" : "maximize"}"></i>`;
    fsBtn.setAttribute("aria-label", isFullscreen ? "Exit fullscreen" : "Enter fullscreen");
    window.lucide?.createIcons?.();
  }

  function handleFullscreenChange() {
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    setFullscreenIcon(isFs);
    if (!isFs) {
      try {
        screen.orientation?.unlock?.();
      } catch {
        // Ignore browsers that do not support orientation unlock
      }
    }
  }

  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);

  fsBtn?.addEventListener("click", async () => {
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    try {
      if (!isFs) {
        if (typeof shell.requestFullscreen === "function") {
          await shell.requestFullscreen();
        } else if (typeof shell.webkitRequestFullscreen === "function") {
          shell.webkitRequestFullscreen();
        } else if (typeof video.webkitEnterFullscreen === "function") {
          video.webkitEnterFullscreen();
          return;
        }
        try {
          await screen.orientation?.lock?.("landscape");
        } catch {
          // Desktop and iOS browsers may reject orientation lock; fail gracefully
        }
      } else if (typeof document.exitFullscreen === "function") {
        await document.exitFullscreen();
      } else if (typeof document.webkitExitFullscreen === "function") {
        document.webkitExitFullscreen();
      }
    } catch {
      // Ignore fullscreen request errors
    }
  });

  if (castBtn) {
    const remote = video.remote;
    const usesSignedCookie = Boolean(extractMediaFolder(resolveMediaUrl(streamToPlay)));

    const openCastHelpModal = () => {
      let backdrop = document.getElementById("ws-cast-help-modal");
      if (!backdrop) {
        backdrop = document.createElement("div");
        backdrop.id = "ws-cast-help-modal";
        backdrop.className = "modal-backdrop";
        backdrop.addEventListener("click", (ev) => {
          if (ev.target === backdrop) backdrop.classList.remove("open");
        });
        document.body.appendChild(backdrop);
      }
      backdrop.innerHTML = `
        <div class="modal-card cast-help-card" role="dialog" aria-modal="true" aria-labelledby="cast-help-title">
          <div class="modal-body">
            <button type="button" class="modal-close" id="cast-help-close" aria-label="Close cast guide">
              <i data-lucide="x"></i>
            </button>
            <div class="cast-help-icon" aria-hidden="true">
              <i data-lucide="cast"></i>
            </div>
            <h2 id="cast-help-title">Watch on your TV</h2>
            <p>
              To watch on your TV, use your phone's <strong>Screen Mirroring / Cast Screen</strong>
              or open <strong>plus.watchstream.app</strong> on your TV.
            </p>
            <div class="modal-actions cast-help-actions">
              <button type="button" class="btn btn-gold btn-block" id="cast-help-ok">Got it</button>
            </div>
          </div>
        </div>
      `;
      backdrop.classList.add("open");
      window.lucide?.createIcons?.();
      document.getElementById("cast-help-close")?.addEventListener("click", () => {
        backdrop.classList.remove("open");
      });
      document.getElementById("cast-help-ok")?.addEventListener("click", () => {
        backdrop.classList.remove("open");
      });
    };

    castBtn.disabled = false;
    castBtn.classList.remove("is-unsupported");
    castBtn.title = "Watch on your TV";
    castBtn.setAttribute("aria-label", "Cast to TV");

    castBtn.addEventListener("click", async () => {
      if (usesSignedCookie || !remote || typeof remote.prompt !== "function") {
        openCastHelpModal();
        return;
      }
      try {
        await remote.prompt();
      } catch {
        openCastHelpModal();
      }
    });
  }

  scrubber?.addEventListener("input", (e) => {
    if (!video.duration) return;
    const ratio = Number(e.target.value) / 100;
    video.currentTime = ratio * video.duration;
  });

  video.addEventListener("timeupdate", () => {
    const dur = video.duration || 0;
    const cur = video.currentTime || 0;
    const pct = dur ? (cur / dur) * 100 : 0;
    if (scrubberFill) scrubberFill.style.width = `${pct}%`;
    if (scrubber) scrubber.value = String(pct);
    if (timeDisplay) timeDisplay.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    if (!isTrailerMode && dur > 0) {
      savePlaybackProgress(movie.id, cur, dur);
    }
  });

  video.addEventListener("progress", () => {
    if (!video.duration || !video.buffered.length) return;
    const end = video.buffered.end(video.buffered.length - 1);
    if (scrubberBuffer) {
      scrubberBuffer.style.width = `${(end / video.duration) * 100}%`;
    }
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
      return;
    }
    if (e.key === "Escape") {
      document.getElementById("ws-cast-help-modal")?.classList.remove("open");
      if (settingsOpen) setSettingsOpen(false);
    } else if (e.code === "Space" || e.key.toLowerCase() === "k") {
      e.preventDefault();
      togglePlayback();
    } else if (e.key === "ArrowLeft") {
      video.currentTime = Math.max(0, video.currentTime - 10);
    } else if (e.key === "ArrowRight") {
      video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
    } else if (e.key.toLowerCase() === "m") {
      muteBtn?.click();
    } else if (e.key.toLowerCase() === "f") {
      fsBtn?.click();
    }
  });

  // Auto-hide controls cleanly after inactivity while playing
  let idleTimer = null;
  function isInteractingWithControls() {
    return settingsOpen;
  }
  function scheduleHide() {
    clearTimeout(idleTimer);
    if (!video.paused && !video.ended && !isInteractingWithControls()) {
      idleTimer = setTimeout(() => {
        if (!video.paused && !video.ended && !isInteractingWithControls()) {
          shell.classList.add("idle");
        }
      }, 2800);
    }
  }
  function bumpActivity() {
    shell.classList.remove("idle");
    scheduleHide();
  }
  shell.addEventListener("mousemove", bumpActivity);
  shell.addEventListener("pointerdown", (e) => {
    if (e.target.closest("#player-controls")) {
      bumpActivity();
    }
  });

  // ── Watch-Time Telemetry Engine ───────────────────────────────────────────
  let unloggedSeconds = 0;
  let totalSessionSeconds = 0;
  let tickInterval = null;
  let flushInFlight = false;
  const userId = guardResult.session?.user?.id || "anonymous";

  async function flushWatchBatch(reason = "interval") {
    if (flushInFlight || unloggedSeconds < APP_CONFIG.telemetry.minLogSeconds) return;
    flushInFlight = true;
    const batch = Math.round(unloggedSeconds);
    unloggedSeconds = 0;

    if (telemetryStatusEl) {
      telemetryStatusEl.textContent = `Syncing ${batch}s to Supabase watch_logs (${reason})…`;
    }

    try {
      const result = await logWatchTime({
        userId,
        creatorId: movie.creator_id,
        videoId: movie.id,
        durationWatchedSeconds: batch,
      });

      if (telemetryStatusEl) {
        if (result.synced) {
          const action = result.mode === "update" ? "Updated row" : "Saved row";
          telemetryStatusEl.textContent = `${action} (+${batch}s) in watch_logs at ${new Date().toLocaleTimeString()}.`;
        } else if (result.queued) {
          telemetryStatusEl.textContent = `Queued +${batch}s locally (waiting for watch_logs table/RLS).`;
        }
      }
    } finally {
      flushInFlight = false;
    }
  }

  function startTelemetryTimer() {
    if (tickInterval) return;
    tickInterval = setInterval(() => {
      if (!video.paused && !video.ended && !document.hidden) {
        unloggedSeconds += 1;
        totalSessionSeconds += 1;
        if (telemetrySessionSecEl) {
          telemetrySessionSecEl.textContent = `${Math.round(unloggedSeconds)}s`;
        }
        if (telemetryTotalSecEl) {
          telemetryTotalSecEl.textContent = `${totalSessionSeconds}s`;
        }
        if (unloggedSeconds >= APP_CONFIG.telemetry.syncIntervalSeconds) {
          flushWatchBatch("auto-interval");
        }
      }
    }, 1000);
  }

  video.addEventListener("play", () => {
    setPlayIcon(true);
    bumpActivity();
    startTelemetryTimer();
  });

  video.addEventListener("pause", () => {
    clearTimeout(idleTimer);
    setPlayIcon(false);
    shell.classList.remove("idle");
    flushWatchBatch("pause");
  });

  video.addEventListener("ended", () => {
    clearTimeout(idleTimer);
    setPlayIcon(false);
    shell.classList.remove("idle");
    flushWatchBatch("ended");
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      flushWatchBatch("tab-hidden");
    }
  });

  window.addEventListener("beforeunload", () => {
    flushWatchBatch("unload");
    destroyActiveHls();
  });

  if (telemetryStatusEl) {
    telemetryStatusEl.textContent = isTrailerMode
      ? "Previewing trailer · telemetry ready for feature playback."
      : `Ready · syncs every ${APP_CONFIG.telemetry.syncIntervalSeconds}s (single row per film).`;
  }
}

function populateFilmDetails(movie, isTrailerMode) {
  const titleEl = document.getElementById("watch-title");
  const synopsisEl = document.getElementById("watch-synopsis");
  const metaEl = document.getElementById("watch-meta");
  const creditsEl = document.getElementById("watch-credits");
  const badgeEl = document.getElementById("watch-badge");

  if (titleEl) {
    titleEl.textContent = isTrailerMode ? `${movie.title} — Trailer` : movie.title;
  }
  if (synopsisEl) synopsisEl.textContent = movie.synopsis;

  if (badgeEl) {
    badgeEl.textContent = isTrailerMode
      ? "Official Trailer"
      : movie.isBoxOffice
        ? "Box Office Premiere"
        : "Included";
  }

  if (metaEl) {
    const durationMarkup = movie.duration
      ? `<span class="meta-pill" id="watch-meta-duration">${movie.duration}</span>`
      : `<span class="meta-pill" id="watch-meta-duration" hidden></span>`;
    metaEl.innerHTML = `
      <span class="meta-pill">${movie.genre}</span>
      <span class="meta-pill">${movie.year}</span>
      ${durationMarkup}
      <span class="meta-pill">${movie.quality}</span>
      <span class="meta-pill">${movie.rating}</span>
    `;
  }

  if (creditsEl) {
    creditsEl.innerHTML = `
      <div>
        <div class="credit-label">Director</div>
        <div class="credit-value">${movie.director}</div>
      </div>
      <div>
        <div class="credit-label">Cinematography</div>
        <div class="credit-value">${movie.cinematographer}</div>
      </div>
      <div>
        <div class="credit-label">Origin</div>
        <div class="credit-value">${movie.country}</div>
      </div>
    `;
  }
}

function renderPlaybackGate({ gate, movie, guardResult, showToast }) {
  gate.classList.remove("hidden");
  const isAuthNeeded = guardResult.reason === "auth_required";

  gate.innerHTML = `
    <div class="gate-icon">
      <i data-lucide="${isAuthNeeded ? "lock" : "ticket"}"></i>
    </div>
    <h2>${isAuthNeeded ? "Sign in to stream this premiere" : `Unlock ${movie.title}`}</h2>
    <p>
      ${
        isAuthNeeded
          ? `This Box Office release is $${movie.price.toFixed(2)} for a 48-hour 4K rental. Sign in or create a free WatchStream Plus pass to continue.`
          : `Rent this indie premiere for $${movie.price.toFixed(2)} to stream in ${movie.quality} for 48 hours and directly support ${movie.director}.`
      }
    </p>
    <div class="modal-actions">
      ${
        isAuthNeeded
          ? `<a href="${buildAuthRedirectUrl()}" class="btn btn-gold">
               <i data-lucide="log-in"></i>
               <span>Sign In / Unlock</span>
             </a>`
          : `<button type="button" class="btn btn-gold" id="gate-rent-btn">
               <i data-lucide="sparkles"></i>
               <span>Rent for $${movie.price.toFixed(2)}</span>
             </button>`
      }
      <a href="${appPath("watch/")}?id=${encodeURIComponent(movie.id)}&mode=trailer" class="btn btn-glass">
        <i data-lucide="play"></i>
        <span>Watch Trailer</span>
      </a>
    </div>
  `;

  window.lucide?.createIcons?.();

  document.getElementById("gate-rent-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = `<span>Unlocking…</span>`;
    await createRentalRecord({
      userId: guardResult.session.user.id,
      movieId: movie.id,
      amountPaid: movie.price,
    });
    showToast?.(`${movie.title} unlocked for 48 hours!`, "gold");
    setTimeout(() => window.location.reload(), 650);
  });
}
