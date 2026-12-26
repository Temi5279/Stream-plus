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
  overrideKey: "ws_plus_pricing_tier_override",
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
      global: { amount: "$4.99", period: "/ film" },
      emerging: { amount: "$2.99", period: "/ film" },
      checkoutUrls: {
        global: "box-office/",
        emerging: "box-office/",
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

function getTierForCountry(countryCode) {
  if (isValidCountryCode(countryCode) && TIER1_SET.has(countryCode)) {
    return "global";
  }
  return PRICING_CONFIG.defaultTier;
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

function renderPricingTier(tier, countryCode, isManualOverride = false) {
  const section = document.getElementById("pricing");
  if (!section) return;

  const activeTier = tier === "global" ? "global" : "emerging";
  section.dataset.tier = activeTier;

  // Update each plan card's price and checkout CTA
  Object.values(PRICING_CONFIG.plans).forEach((plan) => {
    const card = section.querySelector(`.pricing-card[data-plan="${plan.id}"]`);
    if (!card) return;

    const price = plan[activeTier];
    const amountEl = card.querySelector("[data-price-amount]");
    const periodEl = card.querySelector("[data-price-period]");
    const ctaEl = card.querySelector("[data-pricing-cta]");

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

  // Update region badge copy & toggle label
  const regionLabel = document.getElementById("pricing-region-label");
  const toggleBtn = document.getElementById("pricing-tier-toggle");

  if (regionLabel) {
    if (isManualOverride) {
      regionLabel.textContent =
        activeTier === "global"
          ? "Previewing global pricing (USD)"
          : "Previewing emerging market pricing (USD)";
    } else if (activeTier === "global") {
      regionLabel.textContent = "Global pricing (USD)";
    } else if (isValidCountryCode(countryCode)) {
      const countryName = getCountryName(countryCode);
      regionLabel.textContent = `Regional pricing for ${countryName}`;
    } else {
      regionLabel.textContent = "Regional emerging market pricing (USD)";
    }
  }

  if (toggleBtn) {
    toggleBtn.textContent =
      activeTier === "global"
        ? "Switch to emerging pricing"
        : "Switch to global pricing";
    toggleBtn.setAttribute(
      "aria-label",
      activeTier === "global"
        ? "Preview emerging market pricing"
        : "Preview global pricing"
    );
  }
}

export async function initPricing() {
  const section = document.getElementById("pricing");
  if (!section) return;

  let detectedCountry = null;
  const savedOverride = readSession(PRICING_CONFIG.overrideKey);
  let activeTier =
    savedOverride === "global" || savedOverride === "emerging"
      ? savedOverride
      : PRICING_CONFIG.defaultTier;
  let isManualOverride = Boolean(savedOverride);

  // Render immediately so cards are always legible while geo-detection runs
  renderPricingTier(activeTier, detectedCountry, isManualOverride);

  // Bind manual preview toggle once
  const toggleBtn = document.getElementById("pricing-tier-toggle");
  if (toggleBtn && !toggleBtn.dataset.bound) {
    toggleBtn.dataset.bound = "true";
    toggleBtn.addEventListener("click", () => {
      activeTier = activeTier === "global" ? "emerging" : "global";
      isManualOverride = true;
      writeSession(PRICING_CONFIG.overrideKey, activeTier);
      renderPricingTier(activeTier, detectedCountry, isManualOverride);
    });
  }

  // Silently detect country and apply regional pricing if user hasn't manually toggled
  detectedCountry = await detectCountryCode();
  if (!isManualOverride) {
    activeTier = getTierForCountry(detectedCountry);
    renderPricingTier(activeTier, detectedCountry, false);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initPricing);
} else {
  initPricing();
}
