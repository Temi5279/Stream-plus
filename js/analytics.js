/**
 * WatchStream Plus — js/analytics.js
 * ----------------------------------------------------------------------------
 * Consent-gated Google Tag Manager (GTM-K2HC9MWD) & Consent Mode v2 loader.
 *  - Sets all Google Consent Mode v2 signals to 'denied' by default
 *  - Keeps ad_storage, ad_user_data, and ad_personalization permanently 'denied'
 *  - Loads GTM asynchronously once per page
 *  - Grants analytics_storage and emits 'analytics_consent_granted' ONLY after
 *    the visitor explicitly clicks "Accept Analytics" (or from saved choice)
 */

export const GTM_ID = "GTM-K2HC9MWD";
export const CONSENT_STORAGE_KEY = "ws_plus_analytics_consent";

let initialized = false;

function readSavedConsent() {
  try {
    const val = localStorage.getItem(CONSENT_STORAGE_KEY);
    return val === "granted" || val === "denied" ? val : null;
  } catch {
    return null;
  }
}

function saveConsent(state) {
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, state);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function ensureDataLayerAndGtag() {
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== "function") {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
  }
}

function loadGtmScriptOnce() {
  if (document.querySelector('script[data-ws-gtm="true"]')) return;

  ensureDataLayerAndGtag();
  window.dataLayer.push({
    "gtm.start": new Date().getTime(),
    event: "gtm.js",
  });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`;
  script.dataset.wsGtm = "true";
  document.head.appendChild(script);
}

function clearOptionalAnalyticsCookies() {
  try {
    const cookies = document.cookie ? document.cookie.split(";") : [];
    const host = window.location.hostname;
    const domainCandidates = ["", host, `.${host}`];
    const parts = host.split(".");
    if (parts.length > 2) {
      domainCandidates.push(`.${parts.slice(-2).join(".")}`);
    }

    for (const raw of cookies) {
      const name = raw.split("=")[0].trim();
      if (!/^(_ga|_gid|_gat)/.test(name)) continue;
      for (const domain of domainCandidates) {
        const domainAttr = domain ? `; domain=${domain}` : "";
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}; SameSite=Lax`;
      }
    }
  } catch {
    // Ignore cookie clearing restrictions
  }
}

/**
 * Current saved analytics consent state: "granted", "denied", or null (undecided).
 */
export function getAnalyticsConsent() {
  return readSavedConsent();
}

/**
 * Initialize Google Consent Mode v2 defaults (all 'denied') and load GTM once.
 * If the user previously granted analytics consent, immediately update consent.
 */
export function initAnalytics() {
  if (initialized) return getAnalyticsConsent();
  initialized = true;

  ensureDataLayerAndGtag();

  // Always default Consent Mode v2 to 'denied' BEFORE loading GTM.
  window.gtag("consent", "default", {
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    wait_for_update: 500,
  });

  const saved = readSavedConsent();
  if (saved === "granted") {
    window.gtag("consent", "update", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
  }

  loadGtmScriptOnce();
  return saved;
}

/**
 * Persist opt-in consent, grant analytics_storage, and notify GTM.
 * Ad-related signals remain permanently denied (WatchStream Plus is ad-free).
 */
export function grantAnalyticsConsent() {
  initAnalytics();
  saveConsent("granted");
  ensureDataLayerAndGtag();

  window.gtag("consent", "update", {
    analytics_storage: "granted",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });

  window.dataLayer.push({ event: "analytics_consent_granted" });
}

/**
 * Persist opt-out consent, keep all signals denied, and expire any _ga cookies.
 */
export function denyAnalyticsConsent() {
  initAnalytics();
  saveConsent("denied");
  ensureDataLayerAndGtag();

  window.gtag("consent", "update", {
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });

  clearOptionalAnalyticsCookies();
  window.dataLayer.push({ event: "analytics_consent_denied" });
}
