/**
 * WatchStream Plus — js/guard.js
 * ----------------------------------------------------------------------------
 * Route and content authentication guard.
 * Controls:
 *  - Reading the active Supabase authentication session safely
 *  - Protecting private routes (library/) with redirect to auth/
 *  - Guarding paid Box Office playback inside watch/ (session + rental check)
 *  - Building safe return URLs so users land right back where they started
 */

import { supabase, appPath, getCurrentAppRoute } from "./config.js";
import { hasRentalAccess } from "./db.js";

/**
 * Safely retrieve the current Supabase session without throwing on network hiccups.
 * @returns {Promise<import('@supabase/supabase-js').Session | null>}
 */
export async function getActiveSession() {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      console.warn("[guard] Session lookup warning:", error.message);
      return null;
    }
    return data?.session ?? null;
  } catch (err) {
    console.warn("[guard] Session lookup failed:", err);
    return null;
  }
}

/**
 * Build the clean /auth/ URL carrying a safe relative redirect target.
 * @param {string} [target]
 */
export function buildAuthRedirectUrl(target) {
  const next = target !== undefined ? target : getCurrentAppRoute();
  return `${appPath("auth/")}?redirect=${encodeURIComponent(next)}`;
}

/**
 * Immediately redirect a signed-out visitor to the public Landing Page (/).
 */
export function redirectToLanding() {
  window.location.replace(appPath(""));
}

/**
 * Enforce authentication on protected pages (e.g. /library/, /box-office/, /watch/).
 * Redirects unauthenticated visitors to the Landing Page (/).
 * @returns {Promise<import('@supabase/supabase-js').Session | null>}
 */
export async function requireAuth() {
  const session = await getActiveSession();
  if (!session?.user) {
    redirectToLanding();
    return null;
  }
  return session;
}

/**
 * Redirect already-authenticated visitors away from /auth/ back to their target.
 */
export async function redirectIfAuthenticated(defaultTarget = "") {
  const session = await getActiveSession();
  if (session) {
    const params = new URLSearchParams(window.location.search);
    const safeTarget = sanitizeRedirectTarget(params.get("redirect")) || defaultTarget;
    window.location.replace(appPath(safeTarget));
    return true;
  }
  return false;
}

/**
 * Allow only relative same-origin clean paths as redirect destinations.
 * Prevents open-redirect abuse.
 */
export function sanitizeRedirectTarget(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (/^(https?:)?\/\//i.test(trimmed) || /^javascript:/i.test(trimmed)) {
    return "";
  }
  return trimmed.replace(/^\/+/, "");
}

/**
 * Check whether the current visitor may stream a specific film.
 * Free / Included films play immediately; Box Office films require an active
 * session and a verified rental record.
 *
 * @param {object} movie
 * @returns {Promise<{allowed: boolean, reason: string, session: object|null}>}
 */
export async function checkPlaybackGuard(movie) {
  const session = await getActiveSession();

  if (!session?.user) {
    return { allowed: false, reason: "auth_required", session: null };
  }

  if (!movie) {
    return { allowed: false, reason: "not_found", session };
  }

  if (!movie.isBoxOffice) {
    return { allowed: true, reason: "included", session };
  }

  const rented = await hasRentalAccess(session.user.id, movie.id);
  if (!rented) {
    return { allowed: false, reason: "rental_required", session };
  }

  return { allowed: true, reason: "rented", session };
}
