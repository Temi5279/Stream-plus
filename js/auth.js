/**
 * WatchStream Plus — js/auth.js
 * ----------------------------------------------------------------------------
 * Authentication workflows and session-driven navbar updates.
 * Controls:
 *  - Email / password sign-in and sign-up via Supabase Auth
 *  - Sign-out and graceful session cleanup
 *  - Dynamic navbar auth slot (Sign In button vs. user avatar dropdown)
 *  - Wiring auth/ tabs, validation, feedback banners, and redirect flow
 */

import { supabase, appPath } from "./config.js";
import {
  getActiveSession,
  redirectIfAuthenticated,
  sanitizeRedirectTarget,
} from "./guard.js";
import {
  PRICING_CONFIG,
  detectCountryCode,
  getTierForCountry,
  getSelectedPlan,
  saveSelectedPlan,
  isValidPlanId,
} from "./pricing.js";

/**
 * Extract readable initials from a Supabase user object.
 */
export function getUserInitials(user) {
  if (!user) return "WS";
  const display = user.user_metadata?.full_name || user.email || "U";
  const parts = display.trim().split(/[\s.@_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return display.slice(0, 2).toUpperCase();
}

/**
 * Friendly display name for the active user.
 */
export function getUserDisplayName(user) {
  if (!user) return "Guest";
  return (
    user.user_metadata?.full_name ||
    user.email?.split("@")[0] ||
    "Member"
  );
}

/**
 * Sign in an existing user with email and password.
 */
export async function signInWithEmail(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  return data;
}

/**
 * Register a new WatchStream Plus member account.
 */
export async function signUpWithEmail(fullName, email, password) {
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: {
        full_name: fullName.trim(),
      },
    },
  });
  if (error) throw error;
  return data;
}

/**
 * Sign in or sign up with Google via Supabase OAuth.
 * Redirects to window.location.origin while preserving any selected plan in sessionStorage.
 */
export async function signInWithGoogle() {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: window.location.origin,
    },
  });
  if (error) throw error;
  return data;
}

function showAuthCardMessage(text, type = "error") {
  const messageEl = document.getElementById("auth-message");
  if (!messageEl) return;
  messageEl.textContent = text;
  messageEl.className = `auth-message show ${type}`;
}

function clearAuthCardMessage() {
  const messageEl = document.getElementById("auth-message");
  if (!messageEl) return;
  messageEl.className = "auth-message";
  messageEl.textContent = "";
}

function persistPlanBeforeOAuth() {
  const params = new URLSearchParams(window.location.search);
  const urlPlan = params.get("plan");
  const urlTier = params.get("tier");
  if (isValidPlanId(urlPlan)) {
    saveSelectedPlan(urlPlan, urlTier);
    return;
  }
  const existing = getSelectedPlan();
  if (existing && isValidPlanId(existing.plan)) {
    saveSelectedPlan(existing.plan, existing.tier);
  }
}

let googleDelegationBound = false;

/**
 * Attach a delegated click listener for Google OAuth immediately so the button
 * responds instantly even before async session checks complete.
 */
function bindGoogleOAuthDelegation() {
  if (googleDelegationBound) return;
  googleDelegationBound = true;

  document.addEventListener("click", async (event) => {
    const btn = event.target.closest?.(
      '[data-oauth-provider="google"], #google-oauth-btn, .btn-google'
    );
    if (!btn || btn.disabled) return;

    event.preventDefault();
    clearAuthCardMessage();
    persistPlanBeforeOAuth();

    const originalMarkup = btn.innerHTML;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.textContent = "Redirecting to Google...";

    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin,
        },
      });

      if (error) {
        throw error;
      }

      // If Supabase returned an auth URL without navigating yet, trigger navigation explicitly.
      if (data?.url && window.location.href !== data.url) {
        window.location.assign(data.url);
      } else if (!data?.url) {
        throw new Error(
          "Google sign-in did not return a redirect URL. Please ensure Google OAuth is enabled."
        );
      }
    } catch (err) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.innerHTML = originalMarkup;
      console.error("[auth] Google OAuth error:", err);
      showAuthCardMessage(
        err?.message || "Could not start Google sign-in. Please try again.",
        "error"
      );
    }
  });
}

// Bind immediately on module load (also safe after DOMContentLoaded)
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bindGoogleOAuthDelegation);
} else {
  bindGoogleOAuthDelegation();
}

/**
 * Send a password reset email via Supabase Auth.
 */
export async function requestPasswordReset(email) {
  const { data, error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}${appPath("auth/")}`,
  });
  if (error) throw error;
  return data;
}

/**
 * Sign out and return the visitor to the home page.
 */
export async function signOutUser() {
  try {
    await supabase.auth.signOut();
  } finally {
    window.location.href = appPath("");
  }
}

/**
 * Update the floating navbar auth slot with either "Sign In" or the
 * authenticated member pill + dropdown menu.
 */
export function renderNavbarAuthSlot(session) {
  const slot = document.getElementById("nav-auth-slot");
  if (!slot) return;

  if (!session?.user) {
    slot.innerHTML = `
      <a href="${appPath("auth/")}" class="nav-auth-btn nav-auth-desktop" id="nav-signin-btn">
        <i data-lucide="user"></i>
        <span>Sign In</span>
      </a>
    `;
    window.lucide?.createIcons?.();
    return;
  }

  const initials = getUserInitials(session.user);
  const name = escapeHtml(getUserDisplayName(session.user));
  const email = escapeHtml(session.user.email || "");

  slot.innerHTML = `
    <div class="profile-menu nav-auth-desktop">
      <button type="button" class="profile-pill" id="profile-menu-btn" aria-expanded="false" aria-haspopup="menu">
        <span class="profile-avatar">${escapeHtml(initials)}</span>
        <span>${name}</span>
      </button>
      <div class="profile-dropdown" id="profile-dropdown" role="menu">
        <div class="dropdown-header">
          <div class="dropdown-name">${name}</div>
          <div class="dropdown-email">${email}</div>
        </div>
        <a href="${appPath("account/")}" class="dropdown-item" role="menuitem">
          <i data-lucide="user"></i>
          <span>Account</span>
        </a>
        <a href="${appPath("library/")}" class="dropdown-item" role="menuitem">
          <i data-lucide="bookmark"></i>
          <span>My Library</span>
        </a>
        <a href="${appPath("box-office/")}" class="dropdown-item" role="menuitem">
          <i data-lucide="ticket"></i>
          <span>Box Office</span>
        </a>
        <button type="button" class="dropdown-item danger" id="nav-signout-btn" role="menuitem">
          <i data-lucide="log-out"></i>
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  `;

  window.lucide?.createIcons?.();

  const btn = document.getElementById("profile-menu-btn");
  const menu = document.getElementById("profile-dropdown");
  const outBtn = document.getElementById("nav-signout-btn");

  btn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = menu.classList.toggle("open");
    btn.setAttribute("aria-expanded", String(isOpen));
  });

  document.addEventListener("click", () => {
    menu?.classList.remove("open");
    btn?.setAttribute("aria-expanded", "false");
  });

  outBtn?.addEventListener("click", signOutUser);
}

/**
 * Subscribe navbar UI to live Supabase auth state changes.
 */
export async function bindNavbarSessionSync() {
  const session = await getActiveSession();
  renderNavbarAuthSlot(session);

  supabase.auth.onAuthStateChange((_event, nextSession) => {
    renderNavbarAuthSlot(nextSession);
  });

  return session;
}

/**
 * Initialize interactive tabs and forms on auth/.
 */
export async function initAuthPage() {
  bindGoogleOAuthDelegation();

  const tabs = document.querySelectorAll("[data-auth-tab]");
  const signinForm = document.getElementById("signin-form");
  const signupForm = document.getElementById("signup-form");
  const headingEl = document.getElementById("auth-heading");
  const subEl = document.getElementById("auth-subheading");

  const params = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const redirectTarget = appPath(sanitizeRedirectTarget(params.get("redirect")) || "");

  function showMessage(text, type = "error") {
    showAuthCardMessage(text, type);
  }

  function clearMessage() {
    clearAuthCardMessage();
  }

  // Redirect already-signed-in visitors without blocking instant button binding
  redirectIfAuthenticated("");

  function setMode(mode) {
    clearMessage();
    tabs.forEach((t) => {
      const isActive = t.dataset.authTab === mode;
      t.classList.toggle("active", isActive);
      t.setAttribute("aria-selected", String(isActive));
    });
    const isSignup = mode === "signup";
    if (signinForm) signinForm.hidden = isSignup;
    if (signupForm) signupForm.hidden = !isSignup;
    if (headingEl) headingEl.textContent = isSignup ? "Create your pass" : "Welcome back";
    if (subEl) {
      subEl.textContent = isSignup
        ? "Join WatchStream Plus to rent premieres and track your cinema library."
        : "Sign in to access your rentals, library, and synced watch history.";
    }
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => setMode(tab.dataset.authTab));
  });

  if (params.get("mode") === "signup") {
    setMode("signup");
  }

  // Surface any OAuth error returned via URL query or hash (after initial setMode)
  const oauthError =
    params.get("error_description") ||
    hashParams.get("error_description") ||
    params.get("error") ||
    hashParams.get("error");
  if (oauthError) {
    showMessage(oauthError.replace(/\+/g, " "), "error");
  }

  // Selected plan banner (from URL ?plan= or persisted sessionStorage)
  const planBanner = document.getElementById("auth-plan-banner");
  const planText = document.getElementById("auth-plan-text");
  const planChangeLink = document.getElementById("auth-plan-change");

  if (planChangeLink) {
    planChangeLink.setAttribute("href", appPath("#pricing"));
  }

  const urlPlan = params.get("plan");
  const urlTier = params.get("tier");
  if (isValidPlanId(urlPlan)) {
    saveSelectedPlan(urlPlan, urlTier);
    if (params.get("mode") !== "signin") {
      setMode("signup");
    }
  }

  const activeSelection = isValidPlanId(urlPlan)
    ? { plan: urlPlan, tier: urlTier === "global" || urlTier === "emerging" ? urlTier : null }
    : getSelectedPlan();

  if (activeSelection && planBanner && planText) {
    const planConfig = PRICING_CONFIG.plans[activeSelection.plan];
    const renderBanner = (tier) => {
      const price = planConfig[tier === "global" ? "global" : "emerging"];
      const compactPrice = `${price.amount}${price.period.replace(/\s+/g, "")}`;
      planText.innerHTML = `Selected Plan: <strong>${escapeHtml(planConfig.label)} (${escapeHtml(compactPrice)})</strong>`;
      planBanner.hidden = false;
      window.lucide?.createIcons?.();
    };

    renderBanner(activeSelection.tier || PRICING_CONFIG.defaultTier);

    detectCountryCode().then((country) => {
      renderBanner(getTierForCountry(country));
    });
  }

  const prefillEmail = params.get("email");
  if (prefillEmail) {
    const signupEmailInput = document.getElementById("signup-email");
    const signinEmailInput = document.getElementById("signin-email");
    if (signupEmailInput) signupEmailInput.value = prefillEmail;
    if (signinEmailInput) signinEmailInput.value = prefillEmail;
  }

  // Google OAuth click is handled via bindGoogleOAuthDelegation() above.

  // Show / Hide password eye toggles
  document.querySelectorAll("[data-toggle-password]").forEach((toggleBtn) => {
    toggleBtn.addEventListener("click", () => {
      const targetId = toggleBtn.dataset.togglePassword;
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;

      const reveal = input.type === "password";
      input.type = reveal ? "text" : "password";
      toggleBtn.setAttribute("aria-pressed", String(reveal));
      toggleBtn.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
      toggleBtn.innerHTML = `<i data-lucide="${reveal ? "eye-off" : "eye"}"></i>`;
      window.lucide?.createIcons?.();
    });
  });

  // Forgot password reset email
  const forgotBtn = document.getElementById("forgot-password-btn");
  forgotBtn?.addEventListener("click", async () => {
    clearMessage();
    const emailInput = document.getElementById("signin-email");
    const email = emailInput?.value.trim() || "";

    if (!email) {
      showMessage("Enter your email address above, then click Forgot password?.", "error");
      emailInput?.focus();
      return;
    }

    forgotBtn.disabled = true;
    forgotBtn.textContent = "Sending…";

    try {
      await requestPasswordReset(email);
      showMessage(
        "If an account exists for that email, we've sent a password reset link.",
        "success"
      );
    } catch (err) {
      showMessage(
        err.message || "Could not send a password reset email right now.",
        "error"
      );
    } finally {
      forgotBtn.disabled = false;
      forgotBtn.textContent = "Forgot password?";
    }
  });

  // Inline password match validation for Sign Up
  const signupPasswordInput = document.getElementById("signup-password");
  const signupConfirmInput = document.getElementById("signup-password-confirm");
  const matchHint = document.getElementById("signup-match-hint");

  function updatePasswordMatchHint() {
    if (!matchHint || !signupPasswordInput || !signupConfirmInput) return true;
    const pw = signupPasswordInput.value;
    const confirm = signupConfirmInput.value;

    if (!confirm) {
      matchHint.hidden = true;
      matchHint.textContent = "";
      matchHint.className = "form-hint";
      signupConfirmInput.setAttribute("aria-invalid", "false");
      return false;
    }

    if (pw === confirm) {
      matchHint.hidden = false;
      matchHint.textContent = "Passwords match.";
      matchHint.className = "form-hint match";
      signupConfirmInput.setAttribute("aria-invalid", "false");
      return true;
    }

    matchHint.hidden = false;
    matchHint.textContent = "Passwords do not match.";
    matchHint.className = "form-hint mismatch";
    signupConfirmInput.setAttribute("aria-invalid", "true");
    return false;
  }

  signupPasswordInput?.addEventListener("input", () => {
    if (signupConfirmInput?.value) updatePasswordMatchHint();
  });
  signupConfirmInput?.addEventListener("input", updatePasswordMatchHint);

  signinForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();
    const email = document.getElementById("signin-email").value;
    const password = document.getElementById("signin-password").value;
    const submitBtn = signinForm.querySelector('button[type="submit"]');

    submitBtn.disabled = true;
    submitBtn.textContent = "Signing in…";

    try {
      await signInWithEmail(email, password);
      showMessage("Signed in. Taking you back to the screening room…", "success");
      setTimeout(() => {
        window.location.href = redirectTarget;
      }, 500);
    } catch (err) {
      showMessage(err.message || "Could not sign in. Please check your credentials.", "error");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign In";
    }
  });

  signupForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();
    const fullName = document.getElementById("signup-name").value;
    const email = document.getElementById("signup-email").value;
    const password = document.getElementById("signup-password").value;
    const confirmPassword = document.getElementById("signup-password-confirm")?.value ?? "";
    const submitBtn = signupForm.querySelector('button[type="submit"]');

    if (password.length < 6) {
      showMessage("Password must be at least 6 characters long.", "error");
      signupPasswordInput?.focus();
      return;
    }

    if (password !== confirmPassword) {
      updatePasswordMatchHint();
      showMessage("Passwords do not match. Please re-enter them.", "error");
      signupConfirmInput?.focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Creating account…";

    try {
      const data = await signUpWithEmail(fullName, email, password);
      if (data.session) {
        showMessage("Welcome to WatchStream Plus! Redirecting…", "success");
        setTimeout(() => {
          window.location.href = redirectTarget;
        }, 650);
      } else {
        showMessage(
          "Account created! Check your email inbox to confirm your address before signing in.",
          "success"
        );
      }
    } catch (err) {
      showMessage(err.message || "Could not create your account.", "error");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Create Account";
    }
  });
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
