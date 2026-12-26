/**
 * WatchStream Plus — js/config.js
 * ----------------------------------------------------------------------------
 * Central configuration module for all external services and app constants.
 * Controls:
 *  - Supabase project URL, publishable key, and shared v2 client instance
 *  - Cloudflare R2 media base URL (for MP4/HLS movie streams & trailers)
 *  - Database table names and telemetry sync intervals
 *  - Global catalog metadata defaults
 *
 * Loaded via ES6 module import by db.js, auth.js, guard.js, and player.js.
 */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

export const APP_CONFIG = {
  name: "WatchStream Plus",
  domain: "plus.watchstream.app",

  // Supabase connection (official v2 client via CDN ESM)
  supabaseUrl: "https://enpqbtfhtffenibxqvqk.supabase.co",
  supabasePublishableKey: "sb_publishable_XLz7FCPSq7OHfNRgw71nsw_rsE7rZyt",

  // Cloudflare R2 bucket base URL for streaming assets (swap in your live R2 domain)
  r2BaseUrl: "https://media.watchstream.app",

  // Supabase table names (kept central for easy schema updates)
  tables: {
    movies: "movies",
    rentals: "rentals",
    watchLogs: "watch_logs",
    profiles: "profiles",
  },

  // Toggle true once you create & seed public.movies in Supabase (see README.md)
  features: {
    enableRemoteMovies: false,
  },

  // Watch-time telemetry settings
  telemetry: {
    syncIntervalSeconds: 30, // Send watch_logs batch every 30 active watch seconds
    minLogSeconds: 3,        // Ignore accidental sub-3-second bounces
    queueStorageKey: "ws_plus_telemetry_queue",
  },

  // Local fallback keys (used gracefully when Supabase tables aren't yet created or offline)
  storage: {
    demoRentalsKey: "ws_plus_demo_rentals",
    watchProgressKey: "ws_plus_watch_progress",
    watchHistoryKey: "ws_plus_watch_history",
  },
};

/**
 * Shared Supabase v2 client singleton.
 * Configured with persistent browser sessions and automatic token refresh.
 */
export const supabase = createClient(
  APP_CONFIG.supabaseUrl,
  APP_CONFIG.supabasePublishableKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);

/**
 * Resolve the app root URL dynamically from js/config.js so clean-URL subfolders
 * (box-office/, watch/, library/, auth/) work identically on both custom root
 * domains (plus.watchstream.app) and GitHub Pages project subpaths.
 */
export const APP_BASE_URL = new URL("../", import.meta.url);

/**
 * Convert an app-relative route or asset path (e.g. "box-office/", "assets/images/foo.jpg")
 * into a root-resolved pathname that works from any nested folder.
 */
export function appPath(relativePath = "") {
  const clean = String(relativePath || "").replace(/^\/+/, "");
  return new URL(clean, APP_BASE_URL).pathname;
}

/**
 * Convert the current browser URL into a clean app-relative path + query string
 * for safe `?redirect=` round-trips (e.g. "library/" or "watch/?id=nocturne-for-two").
 */
export function getCurrentAppRoute() {
  const basePath = APP_BASE_URL.pathname;
  const pathname = window.location.pathname;
  const rel = pathname.startsWith(basePath)
    ? pathname.slice(basePath.length)
    : pathname.replace(/^\/+/, "");
  return `${rel}${window.location.search}`;
}

/**
 * Build a full media URL from either a relative Cloudflare R2 object key,
 * a local asset path ("assets/..."), or an already absolute URL.
 */
export function resolveMediaUrl(pathOrUrl) {
  if (!pathOrUrl) return "";
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  if (pathOrUrl.startsWith("assets/") || pathOrUrl.startsWith("/assets/")) {
    return appPath(pathOrUrl);
  }
  const base = APP_CONFIG.r2BaseUrl.replace(/\/+$/, "");
  const cleanPath = pathOrUrl.replace(/^\/+/, "");
  return `${base}/${cleanPath}`;
}
