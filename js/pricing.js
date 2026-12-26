/**
 * WatchStream Plus — js/pricing.js
 * ----------------------------------------------------------------------------
 * Automatic IP-based geo-pricing & tier preview switcher for #pricing.
 *  - Checks sessionStorage first to avoid refetching on every reload
 *  - Probes Cloudflare /cdn-cgi/trace (loc=XX) first, with fallback to ipapi.co
 *  - Defaults gracefully to Emerging Market pricing if detection fails
 *  - Keeps all plan prices & placeholder Creem checkout URLs in PRICING_CONFIG
 */

export const PRICING_CONFIG = {
  storageKey: "ws_plus_geo_country",
  selectedPlanKey: "ws_plus_selected_plan",
  defaultTier: "emerging",
  tier1Countries: [
    "US", "CA", "GB", "DE", "FR", "IT", "ES", "NL", "SE", "NO",
    "DK", "FI", "CH", "AT", "BE", "IE", "PT", "AU", "NZ", "JP",
    "KR", "SG", "AE", "QA", "IL",
  ],
  plans: {
    standard: {
      id: "standard",
      label: "Plus Standard",
      global: { amount: "$4.99", period: "/ mo" },
      emerging: { amount: "$2.99", period: "/ mo" },
      checkoutUrls: {
        // Replace with your live/test Creem checkout URLs
        global: "https://creem.io/checkout/REPLACE_PLUS_STANDARD_GLOBAL",
        emerging: "https://creem.io/checkout/REPLACE_PLUS_STANDARD_EMERGING",
      },
    },
    cinema: {
      id: "cinema",
      label: "Plus Cinema",
      global: { amount: "$7.99", period: "/ mo" },
      emerging: { amount: "$4.99", period: "/ mo" },
      checkoutUrls: {
        // Replace with your live/test Creem checkout URLs
        global: "https://creem.io/checkout/REPLACE_PLUS_CINEMA_GLOBAL",
        emerging: "https://creem.io/checkout/REPLACE_PLUS_CINEMA_EMERGING",
      },
    },
    box_office: {
      id: "box_office",
      label: "Box Office",
      global: { prefix: "From", amount: "$4.99", period: "/ film" },
      emerging: { prefix: "From", amount: "$2.99", period: "/ film" },
      checkoutUrls: {
        global: "auth/?mode=signup&redirect=box-office%2F",
        emerging: "auth/?mode=signup&redirect=box-office%2F",
      },
    },
  },
};

const TIER1_SET = new Set(PRICING_CONFIG.tier1Countries);

const FALLBACK_COUNTRY_NAMES = {
  NG: "Nigeria",
  GH: "Ghana",
  KE: "Kenya",
  ZA: "South Africa",
  EG: "Egypt",
  IN: "India",
  BR: "Brazil",
  MX: "Mexico",
  PH: "Philippines",
  ID: "Indonesia",
  PK: "Pakistan",
  US: "United States",
  CA: "Canada",
  GB: "United Kingdom",
  DE: "Germany",
  FR: "France",
  AU: "Australia",
  JP: "Japan",
};

function getCountryName(code) {
  if (!code || !/^[A-Z]{2}$/.test(code)) return "";
  try {
    if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
      const display = new Intl.DisplayNames(["en"], { type: "region" });
      return display.of(code) || FALLBACK_COUNTRY_NAMES[code] || code;
    }
  } catch {
    // Fallback below
  }
  return FALLBACK_COUNTRY_NAMES[code] || code;
}

function readSession(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key, value) {
  try {
    if (value === null) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage restrictions
  }
}

function isValidCountryCode(code) {
  return typeof code === "string" && /^[A-Z]{2}$/.test(code);
}

export function getTierForCountry(countryCode) {
  if (isValidCountryCode(countryCode) && TIER1_SET.has(countryCode)) {
    return "global";
  }
  return PRICING_CONFIG.defaultTier;
}

export function isValidPlanId(planId) {
  return planId === "standard" || planId === "cinema";
}

export function saveSelectedPlan(planId, tier = null) {
  if (!isValidPlanId(planId)) return;
  const payload = {
    plan: planId,
    tier: tier === "global" || tier === "emerging" ? tier : null,
  };
  writeSession(PRICING_CONFIG.selectedPlanKey, JSON.stringify(payload));
}

export function getSelectedPlan() {
  const raw = readSession(PRICING_CONFIG.selectedPlanKey);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (isValidPlanId(parsed?.plan)) {
      return {
        plan: parsed.plan,
        tier:
          parsed.tier === "global" || parsed.tier === "emerging"
            ? parsed.tier
            : null,
      };
    }
  } catch {
    if (isValidPlanId(raw)) {
      return { plan: raw, tier: null };
    }
  }
  return null;
}

export function clearSelectedPlan() {
  writeSession(PRICING_CONFIG.selectedPlanKey, null);
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

async function detectViaCloudflareTrace() {
  try {
    const res = await fetchWithTimeout("/cdn-cgi/trace", 3000);
    if (!res.ok) return null;
    const text = await res.text();
    const match = text.match(/^loc=([A-Z]{2})$/m);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

async function detectViaIpApi() {
  try {
    const res = await fetchWithTimeout("https://ipapi.co/json/", 4500);
    if (!res.ok) return null;
    const data = await res.json();
    const code = String(data?.country_code || "").toUpperCase();
    return isValidCountryCode(code) ? code : null;
  } catch {
    return null;
  }
}

export async function detectCountryCode() {
  const cached = readSession(PRICING_CONFIG.storageKey);
  if (cached === "UNKNOWN") return null;
  if (isValidCountryCode(cached)) return cached;

  const cfCountry = await detectViaCloudflareTrace();
  if (cfCountry) {
    writeSession(PRICING_CONFIG.storageKey, cfCountry);
    return cfCountry;
  }

  const apiCountry = await detectViaIpApi();
  if (apiCountry) {
    writeSession(PRICING_CONFIG.storageKey, apiCountry);
    return apiCountry;
  }

  writeSession(PRICING_CONFIG.storageKey, "UNKNOWN");
  return null;
}

function isPlaceholderCheckoutUrl(url) {
  return !url || url.includes("REPLACE_");
}

function renderPricingTier(tier, countryCode) {
  const section = document.getElementById("pricing");
  if (!section) return;

  const activeTier = tier === "global" ? "global" : "emerging";
  section.dataset.tier = activeTier;

  // Update each plan card's price and checkout CTA
  Object.values(PRICING_CONFIG.plans).forEach((plan) => {
    const card = section.querySelector(`.pricing-card[data-plan="${plan.id}"]`);
    if (!card) return;

    const price = plan[activeTier];
    const prefixEl = card.querySelector("[data-price-prefix]");
    const amountEl = card.querySelector("[data-price-amount]");
    const periodEl = card.querySelector("[data-price-period]");
    const ctaEl = card.querySelector("[data-pricing-cta]");

    if (prefixEl) {
      if (price.prefix) {
        prefixEl.textContent = price.prefix;
        prefixEl.hidden = false;
      } else {
        prefixEl.textContent = "";
        prefixEl.hidden = true;
      }
    }
    if (amountEl) amountEl.textContent = price.amount;
    if (periodEl) periodEl.textContent = price.period;

    if (ctaEl) {
      const checkoutUrl = plan.checkoutUrls[activeTier];
      ctaEl.dataset.tier = activeTier;
      ctaEl.dataset.checkoutUrl = checkoutUrl;

      if (plan.id === "box_office") {
        ctaEl.setAttribute("href", checkoutUrl);
      } else if (isPlaceholderCheckoutUrl(checkoutUrl)) {
        ctaEl.setAttribute(
          "href",
          `auth/?mode=signup&plan=${encodeURIComponent(plan.id)}&tier=${encodeURIComponent(activeTier)}`
        );
      } else {
        ctaEl.setAttribute("href", checkoutUrl);
      }
    }
  });

  // Update non-clickable regional pricing status label
  const regionLabel = document.getElementById("pricing-region-label");
  if (regionLabel) {
    if (activeTier === "global") {
      regionLabel.textContent = "Global pricing (USD)";
    } else if (isValidCountryCode(countryCode)) {
      const countryName = getCountryName(countryCode);
      regionLabel.textContent = `Regional pricing for ${countryName} (USD)`;
    } else {
      regionLabel.textContent = "Regional pricing (USD)";
    }
  }
}

export async function initPricing() {
  const section = document.getElementById("pricing");
  if (!section) return;

  // Persist chosen plan in sessionStorage when a visitor clicks Choose Standard / Choose Cinema
  section.querySelectorAll("[data-pricing-cta]").forEach((cta) => {
    if (cta.dataset.planBound) return;
    cta.dataset.planBound = "true";
    cta.addEventListener("click", () => {
      const planId = cta.dataset.plan;
      if (isValidPlanId(planId)) {
        saveSelectedPlan(planId, cta.dataset.tier || section.dataset.tier || null);
      }
    });
  });

  // Render default emerging tier immediately while country detection runs
  renderPricingTier(PRICING_CONFIG.defaultTier, null);

  // Detect country automatically and lock pricing to the visitor's region
  const detectedCountry = await detectCountryCode();
  const activeTier = getTierForCountry(detectedCountry);
  renderPricingTier(activeTier, detectedCountry);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initPricing);
} else {
  initPricing();
}
