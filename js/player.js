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

import { APP_CONFIG, resolveMediaUrl, appPath } from "./config.js";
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
 * Dynamically load hls.js only when an `.m3u8` stream is requested on a browser
 * without native HLS support (Chrome, Firefox, Edge).
 */
async function attachSource(videoEl, rawUrl) {
  const url = resolveMediaUrl(rawUrl);
  const isHls = /\.m3u8(\?|$)/i.test(url);

  if (!isHls) {
    videoEl.src = url;
    return null;
  }

  if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
    videoEl.src = url;
    return null;
  }

  if (!window.Hls) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js";
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  if (window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({ enableWorker: true });
    hls.loadSource(url);
    hls.attachMedia(videoEl);
    return hls;
  }

  videoEl.src = url;
  return null;
}

/**
 * Initialize the watch/ custom cinema player and telemetry loop.
 */
export async function initWatchPage({ showToast }) {
  const params = new URLSearchParams(window.location.search);
  const movieId = params.get("id") || "nocturne-for-two";
  const isTrailerMode = params.get("mode") === "trailer";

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
    ? { allowed: true, reason: "trailer", session: null }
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

  const streamToPlay = isTrailerMode ? movie.trailerUrl : movie.streamUrl;
  await attachSource(video, streamToPlay);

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
  const backBtn = document.getElementById("ctrl-back");
  const fwdBtn = document.getElementById("ctrl-fwd");
  const muteBtn = document.getElementById("ctrl-mute");
  const volumeSlider = document.getElementById("ctrl-volume");
  const speedSelect = document.getElementById("ctrl-speed");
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

  playToggle?.addEventListener("click", togglePlayback);
  centerBtn?.addEventListener("click", togglePlayback);
  backBtn?.addEventListener("click", () => {
    video.currentTime = Math.max(0, video.currentTime - 10);
  });
  fwdBtn?.addEventListener("click", () => {
    video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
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

  speedSelect?.addEventListener("change", (e) => {
    video.playbackRate = Number(e.target.value) || 1;
  });

  pipBtn?.addEventListener("click", async () => {
    if (!document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore unsupported PiP errors
    }
  });

  fsBtn?.addEventListener("click", () => {
    if (!document.fullscreenElement) {
      shell.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  });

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
    if (e.code === "Space" || e.key.toLowerCase() === "k") {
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

  // Auto-hide controls after 3s of pointer inactivity while playing
  let idleTimer = null;
  function bumpActivity() {
    shell.classList.remove("idle");
    clearTimeout(idleTimer);
    if (!video.paused) {
      idleTimer = setTimeout(() => shell.classList.add("idle"), 3000);
    }
  }
  shell.addEventListener("mousemove", bumpActivity);
  shell.addEventListener("touchstart", bumpActivity, { passive: true });

  // ── Watch-Time Telemetry Engine ───────────────────────────────────────────
  let unloggedSeconds = 0;
  let totalSessionSeconds = 0;
  let tickInterval = null;
  const userId = guardResult.session?.user?.id || "anonymous";

  async function flushWatchBatch(reason = "interval") {
    if (unloggedSeconds < APP_CONFIG.telemetry.minLogSeconds) return;
    const batch = Math.round(unloggedSeconds);
    unloggedSeconds = 0;

    if (telemetryStatusEl) {
      telemetryStatusEl.textContent = `Syncing ${batch}s to Supabase watch_logs (${reason})…`;
    }

    const result = await logWatchTime({
      userId,
      creatorId: movie.creator_id,
      videoId: movie.id,
      durationWatchedSeconds: batch,
    });

    if (telemetryStatusEl) {
      if (result.synced) {
        telemetryStatusEl.textContent = `Synced +${batch}s to watch_logs at ${new Date().toLocaleTimeString()}.`;
      } else if (result.queued) {
        telemetryStatusEl.textContent = `Queued +${batch}s locally (waiting for watch_logs table/RLS).`;
      }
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
    setPlayIcon(false);
    shell.classList.remove("idle");
    flushWatchBatch("pause");
  });

  video.addEventListener("ended", () => {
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
  });

  if (telemetryStatusEl) {
    telemetryStatusEl.textContent = isTrailerMode
      ? "Previewing trailer · telemetry ready for feature playback."
      : `Ready · syncs every ${APP_CONFIG.telemetry.syncIntervalSeconds}s to watch_logs.`;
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
    metaEl.innerHTML = `
      <span class="meta-pill">${movie.genre}</span>
      <span class="meta-pill">${movie.year}</span>
      <span class="meta-pill">${movie.duration}</span>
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
