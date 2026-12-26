/**
 * WatchStream Plus — js/ui.js
 * ----------------------------------------------------------------------------
 * Reusable interface components and page view bootstrapper.
 * Controls:
 *  - Floating Liquid Glass navbar (active link states, scroll frost, mobile drawer)
 *  - Global Obsidian cinema footer
 *  - Widescreen movie cards with frosted badges ("BOX OFFICE", "4K", "$3.99")
 *  - Modals (Trailer preview & Box Office rental checkout) and toast notifications
 *  - Page bootstrapping via `document.body.dataset.page` (zero inline scripts!)
 */

import { appPath, supabase } from "./config.js";
import {
  fetchMovies,
  fetchUserRentals,
  createRentalRecord,
  fetchWatchHistory,
  getPlaybackProgressMap,
} from "./db.js";
import {
  bindNavbarSessionSync,
  initAuthPage,
  signOutUser,
  getUserDisplayName,
  getUserInitials,
} from "./auth.js?v=3";
import {
  getActiveSession,
  requireAuth,
  redirectToLanding,
  buildAuthRedirectUrl,
} from "./guard.js";
import { initWatchPage } from "./player.js?v=14";
import {
  initAnalytics,
  getAnalyticsConsent,
  grantAnalyticsConsent,
  denyAnalyticsConsent,
} from "./analytics.js";

/* ── PWA Metadata, Service Worker & Install Prompt ────────────────────────── */

let deferredInstallPrompt = null;
let pwaIsInstalled = false;
let pwaIsIOS = false;

function ensureHeadTag(selector, tagName, attrs) {
  let el = document.head.querySelector(selector);
  if (!el) {
    el = document.createElement(tagName);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    document.head.appendChild(el);
  }
}

export function initPWASetup() {
  ensureHeadTag('link[rel="manifest"]', "link", {
    rel: "manifest",
    href: appPath("manifest.json"),
  });
  ensureHeadTag('meta[name="theme-color"]', "meta", {
    name: "theme-color",
    content: "#07080C",
  });
  ensureHeadTag('link[rel="apple-touch-icon"]', "link", {
    rel: "apple-touch-icon",
    href: appPath("assets/icons/apple-touch-icon.png"),
  });
  ensureHeadTag('meta[name="mobile-web-app-capable"]', "meta", {
    name: "mobile-web-app-capable",
    content: "yes",
  });
  ensureHeadTag('meta[name="apple-mobile-web-app-capable"]', "meta", {
    name: "apple-mobile-web-app-capable",
    content: "yes",
  });
  ensureHeadTag('meta[name="apple-mobile-web-app-status-bar-style"]', "meta", {
    name: "apple-mobile-web-app-status-bar-style",
    content: "black-translucent",
  });
  ensureHeadTag('meta[name="apple-mobile-web-app-title"]', "meta", {
    name: "apple-mobile-web-app-title",
    content: "WS Plus",
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register(appPath("sw.js"), { scope: appPath("") })
        .catch((err) => {
          console.info("[pwa] Service worker registration skipped:", err.message);
        });
    });
  }

  pwaIsInstalled =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  pwaIsIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent || "");

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    updateInstallButtons();
  });

  window.addEventListener("appinstalled", () => {
    pwaIsInstalled = true;
    deferredInstallPrompt = null;
    updateInstallButtons();
    showToast("WatchStream Plus installed on your device.", "gold");
  });

  initOfflineIndicator();
  updateInstallButtons();
}

function openIOSInstallGuide() {
  const backdrop = ensureModalHost();
  backdrop.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="Install WatchStream Plus on iOS">
      <div class="modal-body">
        <button type="button" class="modal-close" id="modal-close-btn" aria-label="Close guide">
          <i data-lucide="x"></i>
        </button>
        <span class="page-kicker">Install App</span>
        <h2>Add WatchStream Plus to your Home Screen</h2>
        <p>Launch straight into the screening room in standalone mode on iPhone or iPad.</p>
        <ol class="ios-guide-steps">
          <li>Tap the <strong>Share</strong> button in Safari's toolbar.</li>
          <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong> in the top-right corner.</li>
        </ol>
        <button type="button" class="btn btn-gold btn-block" id="modal-ios-done">Got it</button>
      </div>
    </div>
  `;
  backdrop.classList.add("open");
  window.lucide?.createIcons?.();
  document.getElementById("modal-close-btn")?.addEventListener("click", closeModal);
  document.getElementById("modal-ios-done")?.addEventListener("click", closeModal);
}

async function handleInstallClick() {
  if (deferredInstallPrompt) {
    await deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === "accepted") {
      pwaIsInstalled = true;
      deferredInstallPrompt = null;
    }
    updateInstallButtons();
    return;
  }
  if (pwaIsIOS) {
    openIOSInstallGuide();
  }
}

function updateInstallButtons() {
  const canPrompt = !pwaIsInstalled && (Boolean(deferredInstallPrompt) || pwaIsIOS);
  const navBtn = document.getElementById("nav-install-btn");
  const footerBtn = document.getElementById("footer-install-btn");

  if (navBtn) {
    navBtn.hidden = !canPrompt;
    navBtn.onclick = handleInstallClick;
  }
  if (footerBtn) {
    footerBtn.hidden = !canPrompt;
    footerBtn.onclick = handleInstallClick;
  }
}

function initOfflineIndicator() {
  const updateBanner = () => {
    let banner = document.getElementById("offline-banner");
    if (navigator.onLine) {
      banner?.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "offline-banner";
      banner.className = "offline-banner";
      banner.setAttribute("role", "status");
      banner.innerHTML = `
        <i data-lucide="wifi-off"></i>
        <span>Offline Mode — Showing cached content</span>
      `;
      document.body.appendChild(banner);
      window.lucide?.createIcons?.();
    }
  };

  window.addEventListener("online", updateBanner);
  window.addEventListener("offline", updateBanner);
  updateBanner();
}

/* ── Shared Chrome: Navbar, Mobile Bottom Bar & Footer ────────────────────── */

const PROTECTED_PAGES = new Set(["boxoffice", "library", "search", "account", "watch"]);

function ensureAuthLoader() {
  let loader = document.getElementById("auth-gate-loader");
  if (!loader) {
    loader = document.createElement("div");
    loader.id = "auth-gate-loader";
    loader.className = "auth-gate-loader";
    loader.setAttribute("role", "status");
    loader.setAttribute("aria-live", "polite");
    loader.setAttribute("aria-label", "Loading WatchStream Plus");
    loader.innerHTML = `<span class="auth-gate-spinner" aria-hidden="true"></span>`;
    document.body.appendChild(loader);
  }
  return loader;
}

function setAuthLoading(isLoading) {
  document.body.classList.toggle("auth-loading", isLoading);
  if (isLoading) {
    ensureAuthLoader();
  } else {
    document.getElementById("auth-gate-loader")?.remove();
  }
}

function applyAuthChromeState(session) {
  const signedIn = Boolean(session?.user);
  document.body.classList.toggle("is-authenticated", signedIn);
  document.body.classList.toggle("is-unauthenticated", !signedIn);
}

export function renderNavbar(activePage = "home") {
  const host = document.getElementById("navbar-host");
  if (!host) return;

  const linkClass = (page) => `nav-link${activePage === page ? " active" : ""}`;

  host.innerHTML = `
    <div class="navbar-wrap" id="navbar-wrap">
      <nav class="navbar" id="main-navbar" aria-label="Primary Navigation">
        <a href="${appPath("")}" class="brand" id="nav-brand">
          <span class="brand-mark" aria-hidden="true">
            <i data-lucide="play"></i>
          </span>
          <span class="brand-text">WatchStream</span>
          <span class="brand-plus">Plus</span>
        </a>

        <div class="nav-links">
          <a href="${appPath("")}" class="${linkClass("home")}" id="nav-link-home">
            <i data-lucide="sparkles"></i>
            <span>Home</span>
          </a>
          <a href="${appPath("search/")}" class="${linkClass("search")}" id="nav-link-search">
            <i data-lucide="search"></i>
            <span>Search</span>
          </a>
          <a href="${appPath("box-office/")}" class="${linkClass("boxoffice")}" id="nav-link-boxoffice">
            <i data-lucide="ticket"></i>
            <span>Box Office</span>
          </a>
          <a href="${appPath("library/")}" class="${linkClass("library")}" id="nav-link-library">
            <i data-lucide="bookmark"></i>
            <span>Library</span>
          </a>
        </div>

        <div class="nav-actions">
          <a href="${appPath("#pricing")}" class="nav-pricing-link" id="nav-pricing-link">
            Pricing
          </a>
          <button
            type="button"
            class="nav-install-btn"
            id="nav-install-btn"
            hidden
          >
            <i data-lucide="download"></i>
            <span>Install</span>
          </button>
          <div id="nav-auth-slot">
            <a href="${appPath("auth/")}" class="nav-auth-btn nav-auth-desktop" id="nav-signin-btn">
              <i data-lucide="user"></i>
              <span>Sign In</span>
            </a>
          </div>
        </div>
      </nav>
    </div>
  `;

  window.lucide?.createIcons?.();

  // Frosted scroll state (also drives mobile top backdrop fade)
  const nav = document.getElementById("main-navbar");
  const navWrap = document.getElementById("navbar-wrap");
  const onScroll = () => {
    const isScrolled = window.scrollY > 18;
    nav?.classList.toggle("scrolled", isScrolled);
    navWrap?.classList.toggle("scrolled", isScrolled);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if (
    !document.body.classList.contains("auth-loading") &&
    !document.body.classList.contains("is-authenticated") &&
    !document.body.classList.contains("is-unauthenticated")
  ) {
    document.body.classList.add("is-unauthenticated");
  }
  updateInstallButtons();
}

export function renderMobileBottomNav(activePage = "home", session = null) {
  const existing = document.getElementById("mobile-bottom-nav");
  if (!session?.user) {
    existing?.remove();
    return;
  }

  let nav = existing;
  if (!nav) {
    nav = document.createElement("nav");
    nav.id = "mobile-bottom-nav";
    nav.className = "mobile-bottom-nav";
    nav.setAttribute("aria-label", "Mobile Navigation");
    document.body.appendChild(nav);
  }

  const tabClass = (page) => `mobile-tab${activePage === page ? " active" : ""}`;
  const accountActive = activePage === "account" || activePage === "auth";

  nav.innerHTML = `
    <a href="${appPath("")}" class="${tabClass("home")}" id="mobile-tab-home">
      <i data-lucide="home"></i>
      <span>Home</span>
    </a>
    <a href="${appPath("search/")}" class="${tabClass("search")}" id="mobile-tab-search">
      <i data-lucide="search"></i>
      <span>Search</span>
    </a>
    <a href="${appPath("library/")}" class="${tabClass("library")}" id="mobile-tab-library">
      <i data-lucide="bookmark"></i>
      <span>Library</span>
    </a>
    <a href="${appPath("account/")}" class="${accountActive ? "mobile-tab active" : "mobile-tab"}" id="mobile-tab-account">
      <i data-lucide="user-check"></i>
      <span>Account</span>
    </a>
  `;

  window.lucide?.createIcons?.();
}

export function renderFooter() {
  const host = document.getElementById("footer-host");
  if (!host) return;

  host.innerHTML = `
    <footer class="site-footer">
      <div class="footer-shell">
        <div class="footer-inner">
          <a href="${appPath("")}" class="brand">
            <span class="brand-mark" aria-hidden="true"><i data-lucide="play"></i></span>
            <span class="brand-text">WatchStream</span>
            <span class="brand-plus">Plus</span>
          </a>
          <div class="footer-links">
            <div class="footer-app-links">
              <a href="${appPath("")}">Home</a>
              <a href="${appPath("search/")}">Search</a>
              <a href="${appPath("box-office/")}">Box Office</a>
              <a href="${appPath("library/")}">My Library</a>
              <a href="${appPath("account/")}">Account</a>
            </div>
            <button type="button" class="footer-install-btn" id="footer-install-btn" hidden>
              <i data-lucide="download"></i>
              <span>Install App</span>
            </button>
          </div>
        </div>
        <div class="footer-bottom">
          <nav class="footer-legal-links" aria-label="Company and legal">
            <a href="${appPath("about/")}">About Us</a>
            <a href="${appPath("contact/")}">Contact</a>
            <a href="${appPath("privacy/")}">Privacy Policy</a>
            <a href="${appPath("terms/")}">Terms of Service</a>
            <a href="${appPath("cookies/")}">Cookie Policy</a>
            <a href="${appPath("refunds/")}">Refund Policy</a>
            <a href="${appPath("legal/")}">Legal &amp; DMCA</a>
            <button type="button" class="footer-cookie-btn" id="footer-cookie-prefs">
              Manage Cookie Preferences
            </button>
          </nav>
          <div class="footer-copy">© 2026 WatchStream Plus · plus.watchstream.app</div>
        </div>
      </div>
    </footer>
  `;
  document.getElementById("footer-cookie-prefs")?.addEventListener("click", () => {
    showConsentBanner({ force: true });
  });
  window.lucide?.createIcons?.();
  updateInstallButtons();
}

/* ── Analytics Consent Banner (Opt-In Google Analytics / Zero Ads) ────────── */

export function hideConsentBanner() {
  document.getElementById("ws-consent-banner")?.remove();
}

export function showConsentBanner({ force = false } = {}) {
  const saved = getAnalyticsConsent();
  if (!force && saved !== null) return;

  let banner = document.getElementById("ws-consent-banner");
  if (!banner) {
    banner = document.createElement("aside");
    banner.id = "ws-consent-banner";
    banner.className = "consent-banner";
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-modal", "false");
    banner.setAttribute("aria-label", "Cookie and analytics preferences");
    document.body.appendChild(banner);
  }

  const statusNote =
    saved === "granted"
      ? `<span class="consent-status granted">Currently accepted</span>`
      : saved === "denied"
        ? `<span class="consent-status denied">Currently declined</span>`
        : "";

  banner.innerHTML = `
    <div class="consent-banner-copy">
      <div class="consent-banner-head">
        <i data-lucide="shield-check"></i>
        <strong>Analytics &amp; Privacy Preferences</strong>
        ${statusNote}
      </div>
      <p>
        WatchStream Plus is strictly ad-free. With your permission, we use optional Google
        Analytics to understand site performance and improve our screening room.
        <a href="${appPath("cookies/")}" class="consent-link">Cookie Policy</a>
      </p>
    </div>
    <div class="consent-banner-actions">
      <button type="button" class="btn btn-glass btn-sm" id="consent-decline-btn">
        Decline
      </button>
      <button type="button" class="btn btn-gold btn-sm" id="consent-accept-btn">
        Accept Analytics
      </button>
    </div>
  `;

  window.lucide?.createIcons?.();

  document.getElementById("consent-accept-btn")?.addEventListener("click", () => {
    grantAnalyticsConsent();
    hideConsentBanner();
    showToast("Analytics preferences saved.", "gold");
  });

  document.getElementById("consent-decline-btn")?.addEventListener("click", () => {
    denyAnalyticsConsent();
    hideConsentBanner();
    showToast("Optional analytics declined.", "info");
  });
}

/* ── Toast Notifications ──────────────────────────────────────────────────── */

export function showToast(message, variant = "gold") {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    document.body.appendChild(container);
  }

  const iconMap = {
    gold: "sparkles",
    info: "info",
    error: "alert-circle",
  };

  const toast = document.createElement("div");
  toast.className = `toast ${variant}`;
  toast.setAttribute("role", "status");
  toast.innerHTML = `
    <i data-lucide="${iconMap[variant] || "info"}"></i>
    <span>${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);
  window.lucide?.createIcons?.();

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(8px)";
    toast.style.transition = "all 260ms ease";
    setTimeout(() => toast.remove(), 280);
  }, 3400);
}

/* ── Reusable Modals (Trailer & Rental Unlock) ────────────────────────────── */

function ensureModalHost() {
  let backdrop = document.getElementById("ws-modal-backdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "ws-modal-backdrop";
    backdrop.className = "modal-backdrop";
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal();
    });
    document.body.appendChild(backdrop);
  }
  return backdrop;
}

export function closeModal() {
  const backdrop = document.getElementById("ws-modal-backdrop");
  if (!backdrop) return;
  const video = backdrop.querySelector("video");
  if (video) {
    video.pause();
    video.removeAttribute("src");
  }
  backdrop.classList.remove("open");
}

export function openTrailerModal(movie) {
  const backdrop = ensureModalHost();
  backdrop.innerHTML = `
    <div class="modal-card wide" role="dialog" aria-modal="true" aria-label="${escapeHtml(movie.title)} trailer">
      <div class="modal-media">
        <button type="button" class="modal-close" id="modal-close-btn" aria-label="Close trailer">
          <i data-lucide="x"></i>
        </button>
        <video src="${escapeHtml(movie.trailerUrl)}" poster="${escapeHtml(movie.image)}" controls autoplay playsinline></video>
      </div>
      <div class="modal-body">
        <h2>${escapeHtml(movie.title)}</h2>
        <p>${escapeHtml(movie.synopsis)}</p>
        <div class="modal-actions" style="margin-top: 20px;">
          <a href="${appPath("watch/")}?id=${encodeURIComponent(movie.id)}" class="btn btn-gold btn-sm">
            <i data-lucide="${movie.isBoxOffice ? "ticket" : "play"}"></i>
            <span>${movie.isBoxOffice ? `Rent for $${movie.price.toFixed(2)}` : "Watch Film"}</span>
          </a>
          <button type="button" class="btn btn-glass btn-sm" id="modal-cancel-btn">Close</button>
        </div>
      </div>
    </div>
  `;
  backdrop.classList.add("open");
  window.lucide?.createIcons?.();
  document.getElementById("modal-close-btn")?.addEventListener("click", closeModal);
  document.getElementById("modal-cancel-btn")?.addEventListener("click", closeModal);
}

export function openRentalModal(movie, session, onUnlocked) {
  const backdrop = ensureModalHost();
  const isSignedIn = Boolean(session?.user);

  backdrop.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="Rent ${escapeHtml(movie.title)}">
      <div class="modal-media">
        <button type="button" class="modal-close" id="modal-close-btn" aria-label="Close dialog">
          <i data-lucide="x"></i>
        </button>
        <img src="${escapeHtml(movie.image)}" alt="${escapeHtml(movie.title)}" />
      </div>
      <div class="modal-body">
        <span class="page-kicker">Box Office Premiere</span>
        <h2>${escapeHtml(movie.title)}</h2>
        <p>${escapeHtml(movie.tagline || movie.synopsis)}</p>
        <div class="modal-perks">
          <div class="modal-perk">
            <i data-lucide="check-circle-2"></i>
            <span>48-hour unlimited streaming in ${escapeHtml(movie.quality)}</span>
          </div>
          <div class="modal-perk">
            <i data-lucide="check-circle-2"></i>
            <span>Directly supports filmmaker ${escapeHtml(movie.director)}</span>
          </div>
          <div class="modal-perk">
            <i data-lucide="check-circle-2"></i>
            <span>Saved to your WatchStream Plus Library across sessions</span>
          </div>
        </div>
        <div class="modal-actions">
          ${
            isSignedIn
              ? `<button type="button" class="btn btn-gold btn-block" id="modal-confirm-rent">
                   <i data-lucide="sparkles"></i>
                   <span>Confirm Rental · $${movie.price.toFixed(2)}</span>
                 </button>`
              : `<a href="${buildAuthRedirectUrl(`watch/?id=${encodeURIComponent(movie.id)}`)}" class="btn btn-gold btn-block">
                   <i data-lucide="log-in"></i>
                   <span>Sign In to Rent · $${movie.price.toFixed(2)}</span>
                 </a>`
          }
          <button type="button" class="btn btn-glass btn-block" id="modal-trailer-switch">
            <i data-lucide="play"></i>
            <span>Watch Free Trailer</span>
          </button>
        </div>
      </div>
    </div>
  `;

  backdrop.classList.add("open");
  window.lucide?.createIcons?.();

  document.getElementById("modal-close-btn")?.addEventListener("click", closeModal);
  document.getElementById("modal-trailer-switch")?.addEventListener("click", () => {
    openTrailerModal(movie);
  });

  document.getElementById("modal-confirm-rent")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = `<span>Unlocking stream…</span>`;

    await createRentalRecord({
      userId: session.user.id,
      movieId: movie.id,
      amountPaid: movie.price,
    });

    closeModal();
    showToast(`${movie.title} unlocked for 48 hours!`, "gold");
    if (typeof onUnlocked === "function") {
      onUnlocked(movie);
    } else {
      window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(movie.id)}`;
    }
  });
}

/* ── Reusable Widescreen Movie Card ───────────────────────────────────────── */

export function createMovieCard(movie, { isRented = false, progressPercent = 0, session = null, onRentUnlocked = null } = {}) {
  const card = document.createElement("article");
  card.className = "movie-card";
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", `${movie.title}, ${movie.genre}, ${movie.year}`);

  const leftBadge = movie.isBoxOffice
    ? `<span class="badge box-office">BOX OFFICE</span>`
    : `<span class="badge">${escapeHtml(movie.quality.split(" ")[0])}</span>`;

  const rightBadge = movie.isBoxOffice
    ? isRented
      ? `<span class="badge unlocked">RENTED</span>`
      : `<span class="badge price">$${movie.price.toFixed(2)}</span>`
    : `<span class="badge">INCLUDED</span>`;

  const progressBar =
    progressPercent > 2
      ? `<div class="card-progress"><div class="card-progress-fill" style="width:${progressPercent}%"></div></div>`
      : "";

  card.innerHTML = `
    <div class="card-media">
      <img src="${escapeHtml(movie.image)}" alt="${escapeHtml(movie.title)}" loading="lazy" referrerpolicy="no-referrer" />
      <div class="card-badges">
        <div class="badge-group">${leftBadge}</div>
        <div class="badge-group">${rightBadge}</div>
      </div>
      <div class="card-hover-play" aria-hidden="true">
        <span class="play-orb"><i data-lucide="play"></i></span>
      </div>
      ${progressBar}
    </div>
    <div class="card-info">
      <div>
        <h3 class="card-title">${escapeHtml(movie.title)}</h3>
        <div class="card-meta">
          <span>${escapeHtml(movie.genre)}</span>
          <span class="card-dot"></span>
          <span>${movie.year}</span>
          ${
            movie.duration
              ? `<span class="card-dot"></span><span>${escapeHtml(movie.duration)}</span>`
              : `<span class="card-dot"></span><span>${escapeHtml(movie.quality)}</span>`
          }
        </div>
        ${
          movie.attribution
            ? `<p class="card-credit">${escapeHtml(movie.attribution)}</p>`
            : ""
        }
      </div>
    </div>
  `;

  const handleOpen = () => {
    if (movie.isBoxOffice && !isRented) {
      openRentalModal(movie, session, (unlocked) => {
        onRentUnlocked?.(unlocked);
        window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(unlocked.id)}`;
      });
    } else {
      window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(movie.id)}`;
    }
  };

  card.addEventListener("click", handleOpen);
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleOpen();
    }
  });

  return card;
}

/* ── Row Arrow Controls ───────────────────────────────────────────────────── */

function wireRowControls() {
  document.querySelectorAll("[data-row-scroll]").forEach((btn) => {
    if (btn.dataset.scrollBound === "true") return;
    btn.dataset.scrollBound = "true";
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.rowTarget;
      const row = document.getElementById(targetId);
      if (!row) return;
      const delta = btn.dataset.rowScroll === "next" ? row.clientWidth * 0.78 : -row.clientWidth * 0.78;
      row.scrollBy({ left: delta, behavior: "smooth" });
    });
  });
}

/* ── Page Controllers ─────────────────────────────────────────────────────── */

async function initHomePage(session) {
  const landingEl = document.getElementById("home-landing");
  const dashboardEl = document.getElementById("home-dashboard");

  if (!session?.user) {
    // Strictly hide dashboard and never fetch catalog or render movie cards when signed out
    if (dashboardEl) dashboardEl.hidden = true;
    ["row-included", "row-box-office"].forEach((id) => {
      const row = document.getElementById(id);
      if (row) row.innerHTML = "";
    });
    if (landingEl) landingEl.hidden = false;

    const emailForm = document.getElementById("landing-email-form");
    const emailInput = document.getElementById("landing-email-input");
    if (emailForm && emailForm.dataset.bound !== "true") {
      emailForm.dataset.bound = "true";
      emailForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const email = (emailInput?.value || "").trim();
        const target = new URLSearchParams({ mode: "signup" });
        if (email) target.set("email", email);
        window.location.href = `${appPath("auth/")}?${target.toString()}`;
      });
    }

    window.lucide?.createIcons?.();
    return;
  }

  const movies = await fetchMovies();
  const includedMovies = movies.filter((m) => !m.isBoxOffice);
  const boxOfficeMovies = movies.filter((m) => m.isBoxOffice);

  // Authenticated: reveal full Home Dashboard
  if (landingEl) landingEl.hidden = true;
  if (dashboardEl) dashboardEl.hidden = false;

  const rentedIds = await fetchUserRentals(session.user.id);
  const progressMap = getPlaybackProgressMap();

  const featured =
    includedMovies.find((m) => m.isFeatured) ||
    includedMovies[0] ||
    movies.find((m) => m.isFeatured) ||
    movies[0];

  if (featured) {
    const isFeaturedRented = rentedIds.includes(featured.id);

    // Populate Early Access Hero Banner
    const heroBg = document.getElementById("hero-bg-img");
    const heroEyebrow = document.getElementById("hero-eyebrow");
    const heroTitle = document.getElementById("hero-title");
    const heroMeta = document.getElementById("hero-meta");
    const heroSynopsis = document.getElementById("hero-synopsis");
    const heroDirector = document.getElementById("hero-director");
    const heroWatchBtn = document.getElementById("hero-watch-btn");
    const heroExploreBtn = document.getElementById("hero-explore-btn");

    if (heroBg) {
      heroBg.referrerPolicy = "no-referrer";
      heroBg.src = featured.image;
      heroBg.alt = featured.title;
    }
    if (heroEyebrow) {
      heroEyebrow.innerHTML = `
        <span>WatchStream Plus</span>
        <span class="hero-eyebrow-sep">·</span>
        <span>Early Access</span>
      `;
    }
    if (heroTitle) heroTitle.textContent = featured.title;
    if (heroSynopsis) heroSynopsis.textContent = featured.synopsis;
    if (heroDirector) {
      const creditSuffix = featured.attribution
        ? ` · ${escapeHtml(featured.attribution)}`
        : featured.country
          ? ` · ${escapeHtml(featured.country)}`
          : "";
      heroDirector.innerHTML = `Directed by <strong>${escapeHtml(featured.director)}</strong>${creditSuffix}`;
    }
    if (heroMeta) {
      heroMeta.innerHTML = `
        <span class="meta-pill">${escapeHtml(featured.genre)}</span>
        <span class="meta-pill">${featured.year}</span>
        ${featured.duration ? `<span class="meta-pill">${escapeHtml(featured.duration)}</span>` : ""}
        <span class="meta-pill">${escapeHtml(featured.quality)}</span>
        <span class="meta-pill gold">${
          featured.isBoxOffice
            ? `Box Office · $${featured.price.toFixed(2)}`
            : "Included · Free Early Access"
        }</span>
      `;
    }
    if (heroWatchBtn) {
      heroWatchBtn.innerHTML = isFeaturedRented || !featured.isBoxOffice
        ? `<i data-lucide="play"></i><span>Watch Now</span>`
        : `<i data-lucide="ticket"></i><span>Rent for $${featured.price.toFixed(2)}</span>`;

      heroWatchBtn.onclick = () => {
        if (isFeaturedRented || !featured.isBoxOffice) {
          window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(featured.id)}`;
        } else {
          openRentalModal(featured, session, () => {
            window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(featured.id)}`;
          });
        }
      };
    }
    if (heroExploreBtn) {
      heroExploreBtn.onclick = (e) => {
        const target = document.getElementById("section-included");
        if (target) {
          e.preventDefault();
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      };
    }
  }

  // Row 1: Included with Plus (single deduplicated row, all playable CC BY films, zero price tags)
  const includedRow = document.getElementById("row-included");
  if (includedRow) {
    includedRow.innerHTML = "";
    includedMovies.forEach((movie) => {
      includedRow.appendChild(
        createMovieCard(movie, {
          isRented: false,
          progressPercent: progressMap[movie.id]?.percent || 0,
          session,
        })
      );
    });
  }

  // Row 2: Box Office Premieres (honest empty state when no active paid rentals exist)
  const boxOfficeRow = document.getElementById("row-box-office");
  const boxOfficeEmpty = document.getElementById("box-office-empty");
  const boxOfficeArrows = document.getElementById("box-office-row-arrows");

  if (boxOfficeRow) {
    boxOfficeRow.innerHTML = "";
    if (!boxOfficeMovies.length) {
      boxOfficeRow.hidden = true;
      if (boxOfficeArrows) boxOfficeArrows.hidden = true;
      if (boxOfficeEmpty) boxOfficeEmpty.hidden = false;
    } else {
      boxOfficeRow.hidden = false;
      if (boxOfficeArrows) boxOfficeArrows.hidden = false;
      if (boxOfficeEmpty) boxOfficeEmpty.hidden = true;
      boxOfficeMovies.forEach((movie) => {
        boxOfficeRow.appendChild(
          createMovieCard(movie, {
            isRented: rentedIds.includes(movie.id),
            progressPercent: progressMap[movie.id]?.percent || 0,
            session,
          })
        );
      });
    }
  }

  wireRowControls();
  window.lucide?.createIcons?.();
}

async function initBoxOfficePage(session) {
  const movies = await fetchMovies();
  const rentedIds = session ? await fetchUserRentals(session.user.id) : [];
  const boxOfficeMovies = movies.filter((m) => m.isBoxOffice);
  const progressMap = getPlaybackProgressMap();

  const spotlightEl = document.getElementById("boxoffice-spotlight");
  const filtersEl = document.getElementById("boxoffice-filters");
  const emptyEl = document.getElementById("boxoffice-empty");
  const grid = document.getElementById("boxoffice-grid");

  // Honest Early Access empty state when there are no active Box Office releases
  if (!boxOfficeMovies.length) {
    if (spotlightEl) spotlightEl.hidden = true;
    if (filtersEl) filtersEl.hidden = true;
    if (grid) {
      grid.innerHTML = "";
      grid.hidden = true;
    }
    if (emptyEl) emptyEl.hidden = false;
    window.lucide?.createIcons?.();
    return;
  }

  if (spotlightEl) spotlightEl.hidden = false;
  if (filtersEl) filtersEl.hidden = false;
  if (emptyEl) emptyEl.hidden = true;
  if (grid) grid.hidden = false;

  // Spotlight Banner
  const spotlight = boxOfficeMovies[0];
  if (spotlight) {
    const spotImg = document.getElementById("spotlight-img");
    const spotTitle = document.getElementById("spotlight-title");
    const spotCopy = document.getElementById("spotlight-copy");
    const spotPrice = document.getElementById("spotlight-price");
    const spotRentBtn = document.getElementById("spotlight-rent-btn");
    const spotTrailerBtn = document.getElementById("spotlight-trailer-btn");

    if (spotImg) {
      spotImg.src = spotlight.image;
      spotImg.alt = spotlight.title;
    }
    if (spotTitle) spotTitle.textContent = spotlight.title;
    if (spotCopy) spotCopy.textContent = spotlight.synopsis;
    if (spotPrice) spotPrice.textContent = `$${spotlight.price.toFixed(2)}`;
    const spotUnlocked = rentedIds.includes(spotlight.id);
    if (spotRentBtn) {
      spotRentBtn.innerHTML = spotUnlocked
        ? `<i data-lucide="play"></i><span>Watch Premiere</span>`
        : `<i data-lucide="ticket"></i><span>Rent for $${spotlight.price.toFixed(2)}</span>`;
      spotRentBtn.addEventListener("click", () => {
        if (spotUnlocked) {
          window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(spotlight.id)}`;
        } else {
          openRentalModal(spotlight, session);
        }
      });
    }
    spotTrailerBtn?.addEventListener("click", () => openTrailerModal(spotlight));
  }

  const searchInput = document.getElementById("boxoffice-search");
  const filterButtons = document.querySelectorAll("[data-genre-filter]");
  let activeGenre = "all";

  function renderGrid() {
    if (!grid) return;
    const q = (searchInput?.value || "").trim().toLowerCase();
    const filtered = boxOfficeMovies.filter((m) => {
      const matchesGenre = activeGenre === "all" || m.genre.toLowerCase() === activeGenre;
      const matchesQuery =
        !q ||
        m.title.toLowerCase().includes(q) ||
        m.director.toLowerCase().includes(q) ||
        m.genre.toLowerCase().includes(q);
      return matchesGenre && matchesQuery;
    });

    grid.innerHTML = "";
    if (!filtered.length) {
      grid.innerHTML = `
        <div class="empty-state grid-span-all">
          <div class="empty-icon"><i data-lucide="film"></i></div>
          <h3>No premieres match your filter</h3>
          <p>Try clearing your search term or switching back to all genres.</p>
        </div>
      `;
    } else {
      filtered.forEach((movie) => {
        grid.appendChild(
          createMovieCard(movie, {
            isRented: rentedIds.includes(movie.id),
            progressPercent: progressMap[movie.id]?.percent || 0,
            session,
          })
        );
      });
    }
    window.lucide?.createIcons?.();
  }

  filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeGenre = btn.dataset.genreFilter;
      filterButtons.forEach((b) => b.classList.toggle("active", b === btn));
      renderGrid();
    });
  });

  searchInput?.addEventListener("input", renderGrid);
  renderGrid();
}

async function initLibraryPage() {
  const session = await requireAuth();
  if (!session) return;

  const [movies, rentedIds, history] = await Promise.all([
    fetchMovies(),
    fetchUserRentals(session.user.id),
    fetchWatchHistory(session.user.id),
  ]);
  const progressMap = getPlaybackProgressMap();

  const rentedMovies = movies.filter((m) => rentedIds.includes(m.id));
  const historyMovies = history
    .map((entry) => {
      const film = movies.find((m) => m.id === entry.movie_id);
      return film ? { film, entry } : null;
    })
    .filter(Boolean);

  const totalWatchSeconds = history.reduce(
    (sum, item) => sum + (Number(item.total_seconds) || 0),
    0
  );

  const statRentals = document.getElementById("stat-rentals");
  const statWatched = document.getElementById("stat-watched");
  const statMinutes = document.getElementById("stat-minutes");
  if (statRentals) statRentals.textContent = String(rentedMovies.length);
  if (statWatched) statWatched.textContent = String(historyMovies.length);
  if (statMinutes) {
    const mins = Math.max(0, Math.round(totalWatchSeconds / 60));
    statMinutes.textContent = mins < 1 && totalWatchSeconds > 0 ? `${totalWatchSeconds}s` : `${mins}m`;
  }

  const rentedGrid = document.getElementById("library-rentals-grid");
  if (rentedGrid) {
    rentedGrid.innerHTML = "";
    if (!rentedMovies.length) {
      rentedGrid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon"><i data-lucide="ticket"></i></div>
          <h3>No active rentals yet</h3>
          <p>Explore Box Office premieres to unlock 4K indie releases straight to your library.</p>
          <a href="${appPath("box-office/")}" class="btn btn-gold btn-sm">
            <i data-lucide="sparkles"></i>
            <span>Browse Box Office</span>
          </a>
        </div>
      `;
    } else {
      rentedMovies.forEach((movie) => {
        rentedGrid.appendChild(
          createMovieCard(movie, {
            isRented: true,
            progressPercent: progressMap[movie.id]?.percent || 0,
            session,
          })
        );
      });
    }
  }

  const historyGrid = document.getElementById("library-history-grid");
  if (historyGrid) {
    historyGrid.innerHTML = "";
    if (!historyMovies.length) {
      historyGrid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon"><i data-lucide="clock"></i></div>
          <h3>Your watch history is empty</h3>
          <p>Films you start streaming will automatically appear here with resume progress.</p>
          <a href="${appPath("")}" class="btn btn-glass btn-sm">
            <i data-lucide="play"></i>
            <span>Start Watching</span>
          </a>
        </div>
      `;
    } else {
      historyMovies.forEach(({ film }) => {
        historyGrid.appendChild(
          createMovieCard(film, {
            isRented: rentedIds.includes(film.id),
            progressPercent: progressMap[film.id]?.percent || 0,
            session,
          })
        );
      });
    }
  }

  document.getElementById("library-signout-btn")?.addEventListener("click", signOutUser);
  window.lucide?.createIcons?.();
}

async function initSearchPage(session) {
  const grid = document.getElementById("search-grid");
  const searchInput = document.getElementById("catalog-search");
  const clearBtn = document.getElementById("search-clear-btn");
  const resetBtn = document.getElementById("search-reset-btn");
  const countEl = document.getElementById("search-result-count");
  const genreContainer = document.getElementById("search-genre-pills");
  const accessButtons = Array.from(document.querySelectorAll("[data-access-filter]"));

  const [movies, rentedIds] = await Promise.all([
    fetchMovies(),
    session?.user ? fetchUserRentals(session.user.id) : Promise.resolve([]),
  ]);
  const progressMap = getPlaybackProgressMap();

  const genres = Array.from(
    new Set(
      movies
        .map((m) => String(m.genre || "").trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  let activeAccess = "all";
  let activeGenre = "all";

  if (genreContainer) {
    genreContainer.innerHTML = [
      `<button type="button" class="filter-pill genre-pill active" data-search-genre="all">All Genres</button>`,
      ...genres.map(
        (genre) =>
          `<button type="button" class="filter-pill genre-pill" data-search-genre="${escapeHtml(genre.toLowerCase())}">${escapeHtml(genre)}</button>`
      ),
    ].join("");
  }

  const getGenreButtons = () =>
    Array.from(genreContainer?.querySelectorAll("[data-search-genre]") || []);

  function syncResetState(query) {
    const hasFilter = Boolean(query) || activeAccess !== "all" || activeGenre !== "all";
    if (clearBtn) clearBtn.hidden = !query;
    if (resetBtn) resetBtn.hidden = !hasFilter;
  }

  function renderResults() {
    if (!grid) return;
    const rawQuery = (searchInput?.value || "").trim();
    const q = rawQuery.toLowerCase();
    syncResetState(rawQuery);

    const filtered = movies.filter((m) => {
      const matchesAccess =
        activeAccess === "all" ||
        (activeAccess === "included" && !m.isBoxOffice) ||
        (activeAccess === "box-office" && Boolean(m.isBoxOffice));
      const matchesGenre =
        activeGenre === "all" || String(m.genre || "").toLowerCase() === activeGenre;
      const castText = Array.isArray(m.cast) ? m.cast.join(" ") : String(m.cast || "");
      const matchesQuery =
        !q ||
        String(m.title || "").toLowerCase().includes(q) ||
        String(m.director || "").toLowerCase().includes(q) ||
        String(m.genre || "").toLowerCase().includes(q) ||
        String(m.synopsis || "").toLowerCase().includes(q) ||
        castText.toLowerCase().includes(q);
      return matchesAccess && matchesGenre && matchesQuery;
    });

    if (countEl) {
      countEl.textContent = `${filtered.length} ${filtered.length === 1 ? "title" : "titles"} found`;
    }

    grid.innerHTML = "";
    if (!filtered.length) {
      grid.innerHTML = `
        <div class="empty-state grid-span-all">
          <div class="empty-icon"><i data-lucide="search-x"></i></div>
          <h3>No titles match your search</h3>
          <p>Try a different title, switch between Included with Plus and Box Office, or clear your filters.</p>
          <button type="button" class="btn btn-glass btn-sm" id="search-empty-reset">
            <i data-lucide="rotate-ccw"></i>
            <span>Clear Filters</span>
          </button>
        </div>
      `;
      document.getElementById("search-empty-reset")?.addEventListener("click", resetFilters);
    } else {
      filtered.forEach((movie) => {
        grid.appendChild(
          createMovieCard(movie, {
            isRented: rentedIds.includes(movie.id),
            progressPercent: progressMap[movie.id]?.percent || 0,
            session,
          })
        );
      });
    }
    window.lucide?.createIcons?.();
  }

  function resetFilters() {
    if (searchInput) searchInput.value = "";
    activeAccess = "all";
    activeGenre = "all";
    accessButtons.forEach((btn) =>
      btn.classList.toggle("active", btn.dataset.accessFilter === "all")
    );
    getGenreButtons().forEach((btn) =>
      btn.classList.toggle("active", btn.dataset.searchGenre === "all")
    );
    renderResults();
  }

  accessButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeAccess = btn.dataset.accessFilter || "all";
      accessButtons.forEach((b) => b.classList.toggle("active", b === btn));
      renderResults();
    });
  });

  genreContainer?.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-search-genre]");
    if (!btn) return;
    activeGenre = btn.dataset.searchGenre || "all";
    getGenreButtons().forEach((b) => b.classList.toggle("active", b === btn));
    renderResults();
  });

  searchInput?.addEventListener("input", renderResults);
  clearBtn?.addEventListener("click", () => {
    if (searchInput) {
      searchInput.value = "";
      searchInput.focus();
    }
    renderResults();
  });
  resetBtn?.addEventListener("click", resetFilters);

  const initialQuery = new URLSearchParams(window.location.search).get("q");
  if (initialQuery && searchInput) searchInput.value = initialQuery;

  renderResults();
}

function clearLocalAccountStorage() {
  [
    "ws_plus_demo_rentals",
    "ws_plus_watch_progress",
    "ws_plus_watch_history",
    "ws_plus_telemetry_queue",
    "ws_plus_selected_plan",
  ].forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage access restrictions
    }
  });
}

function openDeleteAccountModal(session) {
  const backdrop = ensureModalHost();
  const email = escapeHtml(session?.user?.email || "your account");

  backdrop.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="delete-modal-title">
      <div class="modal-body">
        <button type="button" class="modal-close" id="modal-close-btn" aria-label="Close confirmation dialog">
          <i data-lucide="x"></i>
        </button>
        <span class="danger-kicker">Permanent Action</span>
        <h2 id="delete-modal-title">Delete your account?</h2>
        <p>
          This will permanently remove profile data, rentals, and watch history associated with
          <strong>${email}</strong>. Type <strong>DELETE</strong> below to confirm.
        </p>

        <div class="delete-confirm-group">
          <label for="delete-confirm-input" class="form-label">Confirmation</label>
          <input
            type="text"
            id="delete-confirm-input"
            class="form-input delete-confirm-input"
            placeholder="Type DELETE to confirm"
            autocomplete="off"
            spellcheck="false"
          />
        </div>

        <p class="modal-inline-error" id="delete-account-error" role="alert" hidden></p>

        <div class="modal-actions delete-modal-actions">
          <button
            type="button"
            class="btn danger-btn btn-block"
            id="confirm-delete-account-btn"
            disabled
          >
            <i data-lucide="trash-2"></i>
            <span>Permanently Delete Account</span>
          </button>
          <button type="button" class="btn btn-glass btn-block" id="modal-cancel-btn">
            Cancel
          </button>
        </div>
      </div>
    </div>
  `;

  backdrop.classList.add("open");
  window.lucide?.createIcons?.();

  const inputEl = document.getElementById("delete-confirm-input");
  const confirmBtn = document.getElementById("confirm-delete-account-btn");
  const errorEl = document.getElementById("delete-account-error");

  document.getElementById("modal-close-btn")?.addEventListener("click", closeModal);
  document.getElementById("modal-cancel-btn")?.addEventListener("click", closeModal);

  inputEl?.focus();
  inputEl?.addEventListener("input", () => {
    const confirmed = inputEl.value.trim() === "DELETE";
    if (confirmBtn) confirmBtn.disabled = !confirmed;
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }
  });

  confirmBtn?.addEventListener("click", async () => {
    if (!inputEl || inputEl.value.trim() !== "DELETE") return;

    confirmBtn.disabled = true;
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }
    confirmBtn.innerHTML = `<span>Deleting account…</span>`;

    try {
      const { error } = await supabase.rpc('delete_my_account');
      if (error) {
        throw new Error(
          error.message || "Could not delete your account right now. Please try again."
        );
      }

      clearLocalAccountStorage();
      await supabase.auth.signOut().catch(() => {});
      closeModal();
      window.location.href = appPath("");
    } catch (err) {
      confirmBtn.disabled = false;
      confirmBtn.innerHTML = `<i data-lucide="trash-2"></i><span>Permanently Delete Account</span>`;
      window.lucide?.createIcons?.();
      if (errorEl) {
        errorEl.textContent =
          err?.message || "Could not delete your account. Please try again.";
        errorEl.hidden = false;
      }
    }
  });
}

async function initAccountPage() {
  const session = await requireAuth();
  if (!session) return;

  const user = session.user;
  const avatarEl = document.getElementById("account-avatar");
  const nameEl = document.getElementById("account-name");
  const emailEl = document.getElementById("account-email");
  const metaEl = document.getElementById("account-meta");
  const rentalsEl = document.getElementById("account-rentals-count");

  if (avatarEl) avatarEl.textContent = getUserInitials(user);
  if (nameEl) nameEl.textContent = getUserDisplayName(user);
  if (emailEl) emailEl.textContent = user.email || "";

  if (metaEl) {
    const provider = user.app_metadata?.provider;
    const created = user.created_at ? new Date(user.created_at) : null;
    const parts = [];
    if (provider && provider !== "email") {
      parts.push(`Signed in via ${provider.charAt(0).toUpperCase()}${provider.slice(1)}`);
    } else {
      parts.push("Email account");
    }
    if (created && !Number.isNaN(created.getTime())) {
      parts.push(
        `Member since ${created.toLocaleDateString(undefined, { month: "short", year: "numeric" })}`
      );
    }
    metaEl.textContent = parts.join(" · ");
  }

  try {
    const rentedIds = await fetchUserRentals(user.id);
    if (rentalsEl) rentalsEl.textContent = String(rentedIds.length);
  } catch {
    if (rentalsEl) rentalsEl.textContent = "0";
  }

  document.getElementById("account-signout-btn")?.addEventListener("click", signOutUser);
  document.getElementById("account-delete-btn")?.addEventListener("click", () => {
    openDeleteAccountModal(session);
  });

  window.lucide?.createIcons?.();
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[ch];
  });
}

/* ── Legal Pages TOC Scroll-Spy & Mobile Collapsible Drawer ───────────────── */

function initLegalPage() {
  const tocLinks = Array.from(
    document.querySelectorAll('.legal-toc-list a[href^="#"], .legal-toc-mobile a[href^="#"]')
  );
  const mobileDetails = document.querySelector(".legal-toc-mobile");

  tocLinks.forEach((link) => {
    link.addEventListener("click", () => {
      if (mobileDetails && link.closest(".legal-toc-mobile")) {
        mobileDetails.open = false;
      }
    });
  });

  const sections = Array.from(document.querySelectorAll(".legal-section[id]"));
  if (!sections.length || typeof IntersectionObserver === "undefined") return;

  const setActive = (id) => {
    document.querySelectorAll(".legal-toc-list a[href^='#']").forEach((a) => {
      const isMatch = a.getAttribute("href") === `#${id}`;
      a.classList.toggle("active", isMatch);
      if (isMatch) {
        a.setAttribute("aria-current", "true");
      } else {
        a.removeAttribute("aria-current");
      }
    });
  };

  setActive(sections[0].id);

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]?.target?.id) {
        setActive(visible[0].target.id);
      }
    },
    {
      rootMargin: "-18% 0px -64% 0px",
      threshold: 0,
    }
  );

  sections.forEach((section) => observer.observe(section));
}

/* ── Global Bootstrap ─────────────────────────────────────────────────────── */

async function bootstrap() {
  const page = document.body.dataset.page || "home";
  const isProtectedPage = PROTECTED_PAGES.has(page);

  initAnalytics();
  initPWASetup();

  if (isProtectedPage || page === "home") {
    setAuthLoading(true);
  }

  // Wait for Supabase Auth initialization before deciding whether to render or redirect
  const session = await getActiveSession();

  // Strictly block signed-out visitors from every protected app route (zero flash/cards/player/bottom nav)
  if (isProtectedPage && !session?.user) {
    document.getElementById("mobile-bottom-nav")?.remove();
    const mainEl = document.querySelector("main");
    if (mainEl) mainEl.innerHTML = "";
    redirectToLanding();
    return;
  }

  applyAuthChromeState(session);
  renderNavbar(page);
  renderFooter();
  await bindNavbarSessionSync();
  renderMobileBottomNav(page, session);
  showConsentBanner();
  setAuthLoading(false);

  supabase.auth.onAuthStateChange((event, nextSession) => {
    if (isProtectedPage && !nextSession?.user) {
      setAuthLoading(true);
      document.getElementById("mobile-bottom-nav")?.remove();
      const mainEl = document.querySelector("main");
      if (mainEl) mainEl.innerHTML = "";
      redirectToLanding();
      return;
    }

    applyAuthChromeState(nextSession);
    renderMobileBottomNav(page, nextSession);
    if (page === "home" && event !== "INITIAL_SESSION") {
      initHomePage(nextSession);
    }
  });

  if (page === "home") {
    await initHomePage(session);
  } else if (page === "search") {
    await initSearchPage(session);
  } else if (page === "boxoffice") {
    await initBoxOfficePage(session);
  } else if (page === "library") {
    await initLibraryPage();
  } else if (page === "account") {
    await initAccountPage();
  } else if (page === "watch") {
    await initWatchPage({ showToast });
  } else if (page === "auth") {
    await initAuthPage();
  } else if (page === "legal") {
    initLegalPage();
  }

  window.lucide?.createIcons?.();

  // Global ESC closes modals
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
