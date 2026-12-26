/**
 * WatchStream Plus — js/db.js
 * ----------------------------------------------------------------------------
 * Data access layer for Supabase queries and local resilience fallbacks.
 * Controls:
 *  - Fetching the film catalog (Supabase `movies` table with curated indie seed)
 *  - Checking & recording Box Office rental access (`rentals` table)
 *  - Logging watch-time telemetry to `watch_logs` with exact schema:
 *      log_id, timestamp, user_id, creator_id, video_id, duration_watched_seconds
 *  - Saving & reading per-film playback resume progress and watch history
 */

import { APP_CONFIG, supabase, resolveMediaUrl } from "./config.js";

/**
 * Early Access open-cinema catalog used as instant preview data and fallback
 * whenever the remote Supabase `movies` table is not yet seeded or unreachable.
 * All titles are playable Blender Open Movies (Blender Foundation · CC BY) with
 * official artwork/stills, zero ads, and no price tags.
 */
export const CURATED_CATALOG = [
  {
    id: "tears-of-steel",
    creator_id: "creator_blender_foundation",
    title: "Tears of Steel",
    tagline: "A rogue band of warriors and scientists gather at Oude Kerk in Amsterdam.",
    synopsis:
      "Set in a futuristic Amsterdam, a group of scientists and soldiers confront a past romance tied to a robotic uprising. A landmark open sci-fi short produced by the Blender Foundation and released under Creative Commons Attribution.",
    genre: "Sci-Fi",
    year: 2012,
    duration: "12m 14s",
    durationSeconds: 734,
    rating: "PG-13",
    quality: "HLS Adaptive",
    director: "Ian Hubert",
    cinematographer: "Joris Kerbosch",
    cast: "Derek de Lint, Sergio Hasselbaink, Rogier Schippers",
    country: "Netherlands",
    language: "English",
    attribution: "Blender Foundation · CC BY",
    image: "https://upload.wikimedia.org/wikipedia/commons/3/3b/Tears_of_Steel_frame_00_1c.jpg",
    streamUrl: "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8",
    fallbackUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4",
    trailerUrl: "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8",
    isFeatured: true,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "sintel",
    creator_id: "creator_blender_foundation",
    title: "Sintel",
    tagline: "A young traveler crosses frozen peaks in search of a lost dragon companion.",
    synopsis:
      "An epic fantasy short following Sintel, a fiercely determined young woman who braves deserts, blizzards, and ancient fortresses to find Scales, the baby dragon she once rescued. Produced by the Blender Foundation under Creative Commons Attribution.",
    genre: "Fantasy",
    year: 2010,
    duration: "14m 48s",
    durationSeconds: 888,
    rating: "PG",
    quality: "HLS Adaptive",
    director: "Colin Levy",
    cinematographer: "Blender Institute",
    cast: "Halina Reijn, Thom Hoffman",
    country: "Netherlands",
    language: "English",
    attribution: "Blender Foundation · CC BY",
    image: "https://upload.wikimedia.org/wikipedia/commons/e/ec/Durian_-_Sintel-wallpaper-sintel.jpg",
    streamUrl: "https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8",
    fallbackUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
    trailerUrl: "https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "watchstream-hls-showcase",
    creator_id: "creator_blender_foundation",
    title: "Big Buck Bunny",
    tagline: "Adaptive multi-bitrate HLS stream of the beloved Blender Open Movie.",
    synopsis:
      "A gentle forest giant decides enough is enough when a trio of mischievous rodents disrupts a peaceful meadow morning. Streaming in adaptive HLS with zero ads. Produced by the Blender Foundation under Creative Commons Attribution.",
    genre: "Animation",
    year: 2008,
    duration: "9m 56s",
    durationSeconds: 596,
    rating: "G",
    quality: "HLS Adaptive",
    director: "Sacha Goedegebure",
    cinematographer: "Blender Institute",
    cast: "Animated Short Film",
    country: "Netherlands",
    language: "Non-dialogue",
    attribution: "Blender Foundation · CC BY",
    image: "https://upload.wikimedia.org/wikipedia/commons/e/e6/Big.Buck.Bunny.-.Landscape.png",
    streamUrl: "https://media.watchstream.app/hls-test/master.m3u8",
    fallbackUrl: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
    trailerUrl: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "cosmos-laundromat",
    creator_id: "creator_blender_foundation",
    title: "Cosmos Laundromat",
    tagline: "On a desolate island, a suicidal sheep meets a quirky salesman who offers him the gift of a lifetime.",
    synopsis:
      "Produced by the Blender Institute as Project Gooseberry, Cosmos Laundromat follows Franck the sheep across surreal worlds after a mysterious stranger offers him a chance at any life he chooses. Released under Creative Commons Attribution.",
    genre: "Fantasy",
    year: 2015,
    duration: "12m 10s",
    durationSeconds: 730,
    rating: "PG-13",
    quality: "HLS Adaptive",
    director: "Mathieu Auvray",
    cinematographer: "Blender Institute",
    cast: "Pierre Bokma, Reinout Scholten van Aschat",
    country: "Netherlands",
    language: "English",
    attribution: "Blender Foundation · CC BY",
    image: "https://upload.wikimedia.org/wikipedia/commons/c/c5/CosmosLaundromatPoster.jpg",
    streamUrl: "https://d1v0fxmwkpxbrg.cloudfront.net/videos/hls/cosmos-laundromat/master.m3u8",
    fallbackUrl: "https://d1v0fxmwkpxbrg.cloudfront.net/videos/mp4/cosmos-laundromat/720p/cosmos-laundromat.mp4",
    trailerUrl: "https://d1v0fxmwkpxbrg.cloudfront.net/videos/mp4/cosmos-laundromat/720p/cosmos-laundromat.mp4",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "elephants-dream",
    creator_id: "creator_blender_foundation",
    title: "Elephants Dream",
    tagline: "The world's first open movie — two men wander a vast, shifting mechanical labyrinth.",
    synopsis:
      "The pioneering 2006 open-source animated short produced by the Blender Foundation (Project Orange). Proog tries to guide the skeptical Emo through a surreal, endlessly shifting machine world. Released under Creative Commons Attribution.",
    genre: "Sci-Fi",
    year: 2006,
    duration: "10m 54s",
    durationSeconds: 654,
    rating: "PG",
    quality: "HD",
    director: "Bassam Kurdali",
    cinematographer: "Orange Open Movie Team",
    cast: "Tygo Gernandt, Cas Jansen",
    country: "Netherlands",
    language: "English",
    attribution: "Blender Foundation · CC BY",
    image: "https://upload.wikimedia.org/wikipedia/commons/e/e8/Elephants_Dream_s5_both.jpg",
    streamUrl: "https://archive.org/download/ElephantsDream/ed_hd.mp4",
    fallbackUrl: "https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4",
    trailerUrl: "https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
];

/* ── Local JSON Storage Helpers ───────────────────────────────────────────── */
function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn("[db] localStorage write failed:", err);
  }
}

/* ── Catalog Queries ──────────────────────────────────────────────────────── */

/**
 * Normalize a row coming from Supabase `movies` table into our UI movie shape.
 */
function normalizeMovie(row) {
  return {
    id: row.id,
    creator_id: row.creator_id || "creator_watchstream",
    title: row.title,
    tagline: row.tagline || "",
    synopsis: row.synopsis || "",
    genre: row.genre || "Indie",
    year: row.year || 2026,
    duration: row.duration || "1h 45m",
    durationSeconds: Number(row.duration_seconds) || 6300,
    rating: row.rating || "PG-13",
    quality: row.quality || "4K",
    director: row.director || "Independent Filmmaker",
    cinematographer: row.cinematographer || "—",
    cast: row.cast || "—",
    country: row.country || "International",
    language: row.language || "English",
    attribution: row.attribution || "",
    image: resolveMediaUrl(row.poster_url || row.image),
    streamUrl: resolveMediaUrl(row.stream_url || row.video_url),
    fallbackUrl: resolveMediaUrl(row.fallback_url || ""),
    trailerUrl: resolveMediaUrl(row.trailer_url || row.stream_url),
    isFeatured: Boolean(row.is_featured),
    isBoxOffice: Boolean(row.is_box_office),
    price: Number(row.price) || 0,
    collection: row.is_box_office ? "box-office" : "indie",
  };
}

/**
 * Exclude internal test streams from all user-facing catalog surfaces.
 */
function filterPublicCatalog(movies) {
  return movies.filter((m) => {
    const id = String(m.id || "").toLowerCase();
    const title = String(m.title || "").toLowerCase();
    const genre = String(m.genre || "").toLowerCase();
    return (
      !id.startsWith("test-watchstream") &&
      !title.includes("test stream") &&
      genre !== "test"
    );
  });
}

/**
 * Fetch all films from Supabase `movies`, seamlessly falling back to the
 * Early Access open-cinema catalog if the table is empty or not provisioned yet.
 */
function resolveCatalogImages(catalog) {
  return catalog.map((movie) => ({
    ...movie,
    image: resolveMediaUrl(movie.image),
    streamUrl: resolveMediaUrl(movie.streamUrl),
    fallbackUrl: resolveMediaUrl(movie.fallbackUrl || ""),
    trailerUrl: resolveMediaUrl(movie.trailerUrl),
  }));
}

export async function fetchMovies() {
  if (!APP_CONFIG.features?.enableRemoteMovies) {
    return filterPublicCatalog(resolveCatalogImages(CURATED_CATALOG));
  }

  try {
    const { data, error } = await supabase
      .from(APP_CONFIG.tables.movies)
      .select("*")
      .order("year", { ascending: false });

    if (!error && Array.isArray(data) && data.length > 0) {
      return filterPublicCatalog(data.map(normalizeMovie));
    }
  } catch (err) {
    console.info("[db] Using Early Access catalog fallback:", err.message);
  }
  return filterPublicCatalog(resolveCatalogImages(CURATED_CATALOG));
}

/**
 * Fetch a single movie by ID.
 */
export async function fetchMovieById(movieId) {
  const movies = await fetchMovies();
  return movies.find((m) => m.id === movieId) || null;
}

/* ── Box Office Rental Access ─────────────────────────────────────────────── */

/**
 * Read locally recorded demo rentals (keyed by userId).
 */
function getDemoRentals(userId) {
  const all = readJson(APP_CONFIG.storage.demoRentalsKey, {});
  return Array.isArray(all[userId]) ? all[userId] : [];
}

function saveDemoRental(userId, rental) {
  const all = readJson(APP_CONFIG.storage.demoRentalsKey, {});
  const list = Array.isArray(all[userId]) ? all[userId] : [];
  if (!list.some((r) => r.movie_id === rental.movie_id)) {
    list.unshift(rental);
  }
  all[userId] = list;
  writeJson(APP_CONFIG.storage.demoRentalsKey, all);
}

/**
 * Check whether `userId` currently has active Box Office rental access to `movieId`.
 * Queries Supabase `rentals` table first; falls back to demo localStorage records
 * so the rental UX can be verified immediately before connecting Stripe/payments.
 *
 * Expected Supabase `rentals` columns:
 *  - id, user_id, movie_id, amount_paid, rented_at, expires_at, status
 */
export async function hasRentalAccess(userId, movieId) {
  if (!userId || !movieId) return false;

  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from(APP_CONFIG.tables.rentals)
      .select("movie_id, expires_at, status")
      .eq("user_id", userId)
      .eq("movie_id", movieId)
      .eq("status", "active")
      .gt("expires_at", nowIso)
      .maybeSingle();

    if (!error && data) {
      return true;
    }
  } catch (err) {
    console.info("[db] Remote rental check skipped:", err.message);
  }

  // Fallback check against active local rental preview records
  const now = Date.now();
  return getDemoRentals(userId).some(
    (r) => r.movie_id === movieId && new Date(r.expires_at).getTime() > now
  );
}

/**
 * Fetch all active rented movie IDs for a user (for Library & card badges).
 * @returns {Promise<string[]>}
 */
export async function fetchUserRentals(userId) {
  if (!userId) return [];
  const ids = new Set();

  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from(APP_CONFIG.tables.rentals)
      .select("movie_id, expires_at, status")
      .eq("user_id", userId)
      .eq("status", "active")
      .gt("expires_at", nowIso);

    if (!error && Array.isArray(data)) {
      data.forEach((row) => ids.add(row.movie_id));
    }
  } catch (err) {
    console.info("[db] Remote rentals fetch skipped:", err.message);
  }

  const now = Date.now();
  getDemoRentals(userId).forEach((r) => {
    if (new Date(r.expires_at).getTime() > now) {
      ids.add(r.movie_id);
    }
  });

  return Array.from(ids);
}

/**
 * Unlock a 48-hour Box Office rental for a signed-in user.
 * In production, trigger this from your verified Stripe/Paystack webhook.
 */
export async function createRentalRecord({ userId, movieId, amountPaid }) {
  const rentedAt = new Date();
  const expiresAt = new Date(rentedAt.getTime() + 48 * 60 * 60 * 1000);
  const record = {
    user_id: userId,
    movie_id: movieId,
    amount_paid: Number(amountPaid) || 3.99,
    rented_at: rentedAt.toISOString(),
    expires_at: expiresAt.toISOString(),
    status: "active",
  };

  let persistedRemote = false;
  try {
    const { error } = await supabase
      .from(APP_CONFIG.tables.rentals)
      .insert([record]);
    if (!error) {
      persistedRemote = true;
    } else {
      console.info("[db] Saved rental locally (Supabase note):", error.message);
    }
  } catch (err) {
    console.info("[db] Saved rental locally (offline fallback):", err.message);
  }

  saveDemoRental(userId, record);
  return { record, persistedRemote };
}

/* ── Watch-Time Telemetry (`watch_logs`) ──────────────────────────────────── */

function generateLogId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `log_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function upsertWatchLogRow({ userId, creatorId, videoId, seconds, timestamp }) {
  const safeUserId = userId || "anonymous";
  const nowIso = timestamp || new Date().toISOString();

  const { data: existing, error: lookupError } = await supabase
    .from(APP_CONFIG.tables.watchLogs)
    .select("log_id, duration_watched_seconds")
    .eq("user_id", safeUserId)
    .eq("video_id", videoId)
    .order("timestamp", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (lookupError) {
    return { error: lookupError, mode: "lookup" };
  }

  if (existing?.log_id) {
    const nextSeconds = (Number(existing.duration_watched_seconds) || 0) + seconds;
    const { error: updateError } = await supabase
      .from(APP_CONFIG.tables.watchLogs)
      .update({
        duration_watched_seconds: nextSeconds,
        timestamp: nowIso,
      })
      .eq("log_id", existing.log_id);

    return { error: updateError || null, mode: "update", totalSeconds: nextSeconds };
  }

  const { error: insertError } = await supabase
    .from(APP_CONFIG.tables.watchLogs)
    .insert([
      {
        log_id: generateLogId(),
        timestamp: nowIso,
        user_id: safeUserId,
        creator_id: creatorId || "creator_unknown",
        video_id: videoId,
        duration_watched_seconds: seconds,
      },
    ]);

  return { error: insertError || null, mode: "insert", totalSeconds: seconds };
}

/**
 * Sync active watch-time seconds into Supabase `watch_logs`.
 * Maintains a single row per (user_id, video_id) by incrementing
 * `duration_watched_seconds` rather than inserting a new row on every tick.
 *
 * Returns { synced: boolean, payload, mode?, error? }.
 */
export async function logWatchTime({
  userId,
  creatorId,
  videoId,
  durationWatchedSeconds,
}) {
  const seconds = Math.round(Number(durationWatchedSeconds) || 0);
  if (!videoId || seconds < APP_CONFIG.telemetry.minLogSeconds) {
    return { synced: false, skipped: true, payload: null };
  }

  const payload = {
    log_id: generateLogId(),
    timestamp: new Date().toISOString(),
    user_id: userId || "anonymous",
    creator_id: creatorId || "creator_unknown",
    video_id: videoId,
    duration_watched_seconds: seconds,
  };

  // Persist watch history locally so Library feels immediately responsive
  recordLocalWatchHistory(videoId, seconds);

  try {
    const { error, mode, totalSeconds } = await upsertWatchLogRow({
      userId: payload.user_id,
      creatorId: payload.creator_id,
      videoId: payload.video_id,
      seconds,
      timestamp: payload.timestamp,
    });

    if (error) {
      queuePendingTelemetry(payload);
      console.info("[db] watch_logs queued locally:", error.message);
      return { synced: false, queued: true, payload, error: error.message };
    }

    return { synced: true, mode, totalSeconds, payload };
  } catch (err) {
    queuePendingTelemetry(payload);
    console.info("[db] watch_logs queued offline:", err.message);
    return { synced: false, queued: true, payload, error: err.message };
  }
}

function queuePendingTelemetry(payload) {
  const queue = readJson(APP_CONFIG.telemetry.queueStorageKey, []);
  const key = `${payload.user_id}::${payload.video_id}`;
  const existing = queue.find(
    (item) => `${item.user_id}::${item.video_id}` === key
  );
  if (existing) {
    existing.duration_watched_seconds =
      (Number(existing.duration_watched_seconds) || 0) +
      (Number(payload.duration_watched_seconds) || 0);
    existing.timestamp = payload.timestamp;
  } else {
    queue.push(payload);
  }
  // Cap local retry queue to the 50 most recent aggregated user/video entries
  writeJson(APP_CONFIG.telemetry.queueStorageKey, queue.slice(-50));
}

/**
 * Retry any previously queued watch_logs entries when connectivity returns.
 * Aggregates per (user_id, video_id) so each film updates a single row.
 */
export async function flushTelemetryQueue() {
  const queue = readJson(APP_CONFIG.telemetry.queueStorageKey, []);
  if (!queue.length) return 0;

  const remaining = [];
  let flushedCount = 0;

  for (const item of queue) {
    try {
      const { error } = await upsertWatchLogRow({
        userId: item.user_id,
        creatorId: item.creator_id,
        videoId: item.video_id,
        seconds: Math.round(Number(item.duration_watched_seconds) || 0),
        timestamp: item.timestamp,
      });
      if (!error) {
        flushedCount += 1;
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  writeJson(APP_CONFIG.telemetry.queueStorageKey, remaining);
  return flushedCount;
}

/* ── Resume Progress & Local Watch History ────────────────────────────────── */

export function savePlaybackProgress(movieId, currentTime, duration) {
  if (!movieId || !duration || duration <= 0) return;
  const map = readJson(APP_CONFIG.storage.watchProgressKey, {});
  map[movieId] = {
    currentTime: Math.round(currentTime),
    duration: Math.round(duration),
    percent: Math.min(100, Math.round((currentTime / duration) * 100)),
    updatedAt: new Date().toISOString(),
  };
  writeJson(APP_CONFIG.storage.watchProgressKey, map);
}

export function getPlaybackProgressMap() {
  return readJson(APP_CONFIG.storage.watchProgressKey, {});
}

export function getPlaybackProgress(movieId) {
  const map = getPlaybackProgressMap();
  return map[movieId] || null;
}

function recordLocalWatchHistory(movieId, additionalSeconds) {
  const history = readJson(APP_CONFIG.storage.watchHistoryKey, []);
  const existing = history.find((item) => item.movie_id === movieId);
  if (existing) {
    existing.total_seconds = (existing.total_seconds || 0) + additionalSeconds;
    existing.last_watched_at = new Date().toISOString();
  } else {
    history.unshift({
      movie_id: movieId,
      total_seconds: additionalSeconds,
      last_watched_at: new Date().toISOString(),
    });
  }
  writeJson(APP_CONFIG.storage.watchHistoryKey, history);
}

export function getLocalWatchHistory() {
  return readJson(APP_CONFIG.storage.watchHistoryKey, []);
}

/**
 * Fetch combined watch history (Supabase watch_logs aggregated with local fallback).
 */
export async function fetchWatchHistory(userId) {
  const map = new Map();

  if (userId) {
    try {
      const { data, error } = await supabase
        .from(APP_CONFIG.tables.watchLogs)
        .select("video_id, duration_watched_seconds, timestamp")
        .eq("user_id", userId)
        .order("timestamp", { ascending: false })
        .limit(100);

      if (!error && Array.isArray(data)) {
        data.forEach((row) => {
          const prev = map.get(row.video_id) || {
            movie_id: row.video_id,
            total_seconds: 0,
            last_watched_at: row.timestamp,
          };
          prev.total_seconds += Number(row.duration_watched_seconds) || 0;
          if (new Date(row.timestamp) > new Date(prev.last_watched_at)) {
            prev.last_watched_at = row.timestamp;
          }
          map.set(row.video_id, prev);
        });
      }
    } catch (err) {
      console.info("[db] Remote watch history skipped:", err.message);
    }
  }

  getLocalWatchHistory().forEach((item) => {
    const prev = map.get(item.movie_id);
    if (!prev) {
      map.set(item.movie_id, { ...item });
    } else if (item.total_seconds > prev.total_seconds) {
      prev.total_seconds = item.total_seconds;
    }
  });

  return Array.from(map.values()).sort(
    (a, b) => new Date(b.last_watched_at) - new Date(a.last_watched_at)
  );
}
