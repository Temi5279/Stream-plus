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
 * Curated prestige indie catalog used as instant preview data and fallback
 * whenever the remote Supabase `movies` table is not yet seeded or unreachable.
 * Image paths point to local 35mm widescreen stills under assets/images/.
 * Video URLs use open MP4 demo streams until your Cloudflare R2 URLs are plugged in.
 */
export const CURATED_CATALOG = [
  {
    id: "nocturne-for-two",
    creator_id: "creator_ade_okanlawon",
    title: "Nocturne for Two",
    tagline: "A single night across the tide line changes two unspoken lives.",
    synopsis:
      "When a celebrated pianist returns to her coastal hometown for one final conservatory recital, an unexpected rainstorm traps her beside the architect who once reshaped the city skyline. Shot on 35mm anamorphic lenses across twilight shorelines.",
    genre: "Drama",
    year: 2026,
    duration: "1h 58m",
    durationSeconds: 7080,
    rating: "PG-13",
    quality: "4K HDR",
    director: "Ade Okanlawon",
    cinematographer: "Maya Takahashi",
    cast: "Nadia Bello, Daniel Osei, Claire Moreau",
    country: "Nigeria / France",
    language: "English & French",
    image: "assets/images/nocturne-for-two.jpg",
    streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    trailerUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
    isFeatured: true,
    isBoxOffice: true,
    price: 3.99,
    collection: "box-office",
  },
  {
    id: "salt-and-glass",
    creator_id: "creator_tomas_lind",
    title: "Salt & Glass",
    tagline: "The lantern never went out. Someone kept answering.",
    synopsis:
      "An archival sound recordist arrives at a brutalist Atlantic watchtower to catalog disappearing maritime foghorns, only to discover rhythmic radio transmissions echoing from beneath the cliffside cove.",
    genre: "Mystery",
    year: 2025,
    duration: "1h 44m",
    durationSeconds: 6240,
    rating: "R",
    quality: "4K",
    director: "Tomas Lind",
    cinematographer: "Ewan Reid",
    cast: "Soren Hale, Maeve Gallagher, Jon Park",
    country: "Ireland / Norway",
    language: "English",
    image: "assets/images/salt-and-glass.jpg",
    streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
    trailerUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
    isFeatured: false,
    isBoxOffice: true,
    price: 4.99,
    collection: "box-office",
  },
  {
    id: "the-quiet-architect",
    creator_id: "creator_kenji_sato",
    title: "The Quiet Architect",
    tagline: "Every room remembers the light it was built to hold.",
    synopsis:
      "Over the course of a single autumn in Kyoto, an aging timber architect prepares one last lakeside pavilion while confronting the daughter who chose to preserve cities digitally rather than by hand.",
    genre: "Drama",
    year: 2026,
    duration: "2h 06m",
    durationSeconds: 7560,
    rating: "PG",
    quality: "4K Dolby",
    director: "Kenji Sato",
    cinematographer: "Haruto Abe",
    cast: "Takeshi Mori, Hana Fujimoto, Ren Kato",
    country: "Japan",
    language: "Japanese",
    image: "assets/images/the-quiet-architect.jpg",
    streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4",
    trailerUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    isFeatured: false,
    isBoxOffice: true,
    price: 3.99,
    collection: "box-office",
  },
  {
    id: "harbor-echoes",
    creator_id: "creator_lucas_vermeer",
    title: "Harbor Echoes",
    tagline: "Some cargo is never logged at customs.",
    synopsis:
      "In a rain-drenched port city after midnight, a tired dock dispatcher intercepts a mislabeled manifest and has until first tide to decide whether to vanish with the truth or hand it over to the coast guard.",
    genre: "Thriller",
    year: 2026,
    duration: "1h 39m",
    durationSeconds: 5940,
    rating: "R",
    quality: "4K",
    director: "Lucas Vermeer",
    cinematographer: "Noor Al-Mansoor",
    cast: "Theo Novak, Amira Haddad, Peter Vance",
    country: "Netherlands",
    language: "English & Dutch",
    image: "assets/images/harbor-echoes.jpg",
    streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
    trailerUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
    isFeatured: false,
    isBoxOffice: true,
    price: 3.99,
    collection: "box-office",
  },
  {
    id: "meridian-zero",
    creator_id: "creator_sola_mensah",
    title: "Meridian Zero",
    tagline: "We mapped the silence first. Then it answered back.",
    synopsis:
      "Two years after a dormant titanium monolith surfaces inside a volcanic desert basin, a lone geologist is dispatched to measure its acoustic drift before global winter descends across the meridian.",
    genre: "Sci-Fi",
    year: 2025,
    duration: "1h 52m",
    durationSeconds: 6720,
    rating: "PG-13",
    quality: "4K HDR",
    director: "Sola Mensah",
    cinematographer: "Diego Herrera",
    cast: "Tariq Idris, Elena Costa, Samira Chen",
    country: "Ghana / UK",
    language: "English",
    image: "assets/images/meridian-zero.jpg",
    streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4",
    trailerUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "the-velvet-rehearsal",
    creator_id: "creator_clara_bergman",
    title: "The Velvet Rehearsal",
    tagline: "One empty hall. One final movement before dawn.",
    synopsis:
      "An intimate documentary-style portrait following a master cellist rehearsing a forgotten 19th-century suite inside a candlelit European opera house hours before its century-long restoration begins.",
    genre: "Documentary",
    year: 2025,
    duration: "1h 28m",
    durationSeconds: 5280,
    rating: "G",
    quality: "4K",
    director: "Clara Bergman",
    cinematographer: "Lukas Weber",
    cast: "Antonin Kolar, Sofia Lindqvist",
    country: "Austria / Sweden",
    language: "English & German",
    image: "assets/images/the-velvet-rehearsal.jpg",
    streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    trailerUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "watchstream-hls-showcase",
    creator_id: "creator_watchstream",
    title: "Big Buck Bunny",
    tagline: "Adaptive multi-bitrate HLS cinema stream delivered directly via Cloudflare R2.",
    synopsis:
      "Experience smooth, zero-ad adaptive HLS streaming powered by Cloudflare R2 and WatchStream Plus. Switch seamlessly between Auto, 720p, and 480p using the quality selector in the player controls.",
    genre: "Animation",
    year: 2026,
    duration: "10m 34s",
    durationSeconds: 634,
    rating: "G",
    quality: "HLS Adaptive",
    director: "WatchStream Studios",
    cinematographer: "Adaptive Bitrate",
    cast: "WatchStream Original Showcase",
    country: "Global",
    language: "English",
    image: "assets/images/the-velvet-rehearsal.jpg",
    streamUrl: "https://media.watchstream.app/hls-test/master.m3u8",
    trailerUrl: "https://media.watchstream.app/hls-test/master.m3u8",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "test-watchstream-1",
    creator_id: "creator_watchstream",
    title: "Test Stream One",
    tagline: "Adaptive multi-bitrate HLS cinema stream delivered directly via Cloudflare R2.",
    synopsis:
      "Experience smooth, zero-ad adaptive HLS streaming powered by Cloudflare R2 and WatchStream Plus. Switch automatically between 720p and 480p with signed playback protection.",
    genre: "Test",
    year: 2026,
    duration: "",
    durationSeconds: 0,
    rating: "G",
    quality: "HLS Adaptive",
    director: "WatchStream Studios",
    cinematographer: "Adaptive Bitrate",
    cast: "WatchStream Original Showcase",
    country: "Global",
    language: "English",
    image: "assets/images/the-velvet-rehearsal.jpg",
    streamUrl: "https://media.watchstream.app/test-watchstream-1/master.m3u8",
    trailerUrl: "https://media.watchstream.app/test-watchstream-1/master.m3u8",
    isFeatured: false,
    isBoxOffice: false,
    price: 0,
    collection: "indie",
  },
  {
    id: "test-watchstream-2",
    creator_id: "creator_watchstream",
    title: "Test Stream Two",
    tagline: "Adaptive multi-bitrate HLS cinema stream delivered directly via Cloudflare R2.",
    synopsis:
      "Experience smooth, zero-ad adaptive HLS streaming powered by Cloudflare R2 and WatchStream Plus. Switch automatically between 720p and 480p with signed playback protection.",
    genre: "Test",
    year: 2026,
    duration: "",
    durationSeconds: 0,
    rating: "G",
    quality: "HLS Adaptive",
    director: "WatchStream Studios",
    cinematographer: "Adaptive Bitrate",
    cast: "WatchStream Original Showcase",
    country: "Global",
    language: "English",
    image: "assets/images/the-velvet-rehearsal.jpg",
    streamUrl: "https://media.watchstream.app/test-watchstream-2/master.m3u8",
    trailerUrl: "https://media.watchstream.app/test-watchstream-2/master.m3u8",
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
    image: resolveMediaUrl(row.poster_url || row.image),
    streamUrl: resolveMediaUrl(row.stream_url || row.video_url),
    trailerUrl: resolveMediaUrl(row.trailer_url || row.stream_url),
    isFeatured: Boolean(row.is_featured),
    isBoxOffice: Boolean(row.is_box_office),
    price: Number(row.price) || 0,
    collection: row.is_box_office ? "box-office" : "indie",
  };
}

/**
 * Fetch all films from Supabase `movies`, seamlessly falling back to the
 * curated indie catalog if the table is empty or not provisioned yet.
 */
function resolveCatalogImages(catalog) {
  return catalog.map((movie) => ({
    ...movie,
    image: resolveMediaUrl(movie.image),
    streamUrl: resolveMediaUrl(movie.streamUrl),
    trailerUrl: resolveMediaUrl(movie.trailerUrl),
  }));
}

export async function fetchMovies() {
  if (!APP_CONFIG.features?.enableRemoteMovies) {
    return resolveCatalogImages(CURATED_CATALOG);
  }

  try {
    const { data, error } = await supabase
      .from(APP_CONFIG.tables.movies)
      .select("*")
      .order("year", { ascending: false });

    if (!error && Array.isArray(data) && data.length > 0) {
      return data.map(normalizeMovie);
    }
  } catch (err) {
    console.info("[db] Using curated indie catalog fallback:", err.message);
  }
  return resolveCatalogImages(CURATED_CATALOG);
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
