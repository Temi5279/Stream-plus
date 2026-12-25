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

import { appPath } from "./config.js";
import {
  fetchMovies,
  fetchUserRentals,
  createRentalRecord,
  fetchWatchHistory,
  getPlaybackProgressMap,
} from "./db.js";
import { bindNavbarSessionSync, initAuthPage, signOutUser } from "./auth.js";
import { getActiveSession, requireAuth, buildAuthRedirectUrl } from "./guard.js";
import { initWatchPage } from "./player.js";

/* ── Shared Chrome: Navbar & Footer ───────────────────────────────────────── */

export function renderNavbar(activePage = "home") {
  const host = document.getElementById("navbar-host");
  if (!host) return;

  const linkClass = (page) => `nav-link${activePage === page ? " active" : ""}`;

  host.innerHTML = `
    <div class="navbar-wrap">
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
          <div id="nav-auth-slot">
            <a href="${appPath("auth/")}" class="nav-auth-btn nav-auth-desktop" id="nav-signin-btn">
              <i data-lucide="user"></i>
              <span>Sign In</span>
            </a>
          </div>
          <button
            type="button"
            class="icon-glass-btn nav-mobile-toggle"
            id="mobile-menu-toggle"
            aria-label="Open menu"
            aria-expanded="false"
          >
            <i data-lucide="menu"></i>
          </button>
        </div>
      </nav>
    </div>

    <div class="mobile-drawer" id="mobile-drawer" aria-hidden="true">
      <a href="${appPath("")}" class="${linkClass("home")}">
        <i data-lucide="sparkles"></i>
        <span>Home</span>
      </a>
      <a href="${appPath("box-office/")}" class="${linkClass("boxoffice")}">
        <i data-lucide="ticket"></i>
        <span>Box Office</span>
      </a>
      <a href="${appPath("library/")}" class="${linkClass("library")}">
        <i data-lucide="bookmark"></i>
        <span>Library</span>
      </a>
      <a href="${appPath("auth/")}" class="nav-link" id="mobile-auth-link">
        <i data-lucide="user"></i>
        <span>Sign In / Account</span>
      </a>
    </div>
  `;

  window.lucide?.createIcons?.();

  // Frosted scroll state
  const nav = document.getElementById("main-navbar");
  const onScroll = () => nav?.classList.toggle("scrolled", window.scrollY > 24);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // Mobile drawer toggle
  const toggleBtn = document.getElementById("mobile-menu-toggle");
  const drawer = document.getElementById("mobile-drawer");
  toggleBtn?.addEventListener("click", () => {
    const open = drawer.classList.toggle("open");
    toggleBtn.setAttribute("aria-expanded", String(open));
    drawer.setAttribute("aria-hidden", String(!open));
    toggleBtn.innerHTML = `<i data-lucide="${open ? "x" : "menu"}"></i>`;
    window.lucide?.createIcons?.();
  });
}

export function renderFooter() {
  const host = document.getElementById("footer-host");
  if (!host) return;

  host.innerHTML = `
    <footer class="site-footer">
      <div class="footer-inner">
        <a href="${appPath("")}" class="brand">
          <span class="brand-mark" aria-hidden="true"><i data-lucide="play"></i></span>
          <span class="brand-text">WatchStream</span>
          <span class="brand-plus">Plus</span>
        </a>
        <div class="footer-links">
          <a href="${appPath("")}">Home</a>
          <a href="${appPath("box-office/")}">Box Office</a>
          <a href="${appPath("library/")}">My Library</a>
          <a href="${appPath("auth/")}">Account</a>
        </div>
        <div class="footer-copy">© 2026 WatchStream Plus · plus.watchstream.app</div>
      </div>
    </footer>
  `;
  window.lucide?.createIcons?.();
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
      <img src="${escapeHtml(movie.image)}" alt="${escapeHtml(movie.title)}" loading="lazy" />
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
          <span class="card-dot"></span>
          <span>${escapeHtml(movie.duration)}</span>
        </div>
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
  const movies = await fetchMovies();
  const rentedIds = session ? await fetchUserRentals(session.user.id) : [];
  const progressMap = getPlaybackProgressMap();

  const featured = movies.find((m) => m.isFeatured) || movies[0];
  const isFeaturedRented = rentedIds.includes(featured.id);

  // Populate Hero Banner
  const heroBg = document.getElementById("hero-bg-img");
  const heroTitle = document.getElementById("hero-title");
  const heroMeta = document.getElementById("hero-meta");
  const heroSynopsis = document.getElementById("hero-synopsis");
  const heroDirector = document.getElementById("hero-director");
  const heroRentBtn = document.getElementById("hero-rent-btn");
  const heroTrailerBtn = document.getElementById("hero-trailer-btn");

  if (heroBg) {
    heroBg.src = featured.image;
    heroBg.alt = featured.title;
  }
  if (heroTitle) heroTitle.textContent = featured.title;
  if (heroSynopsis) heroSynopsis.textContent = featured.synopsis;
  if (heroDirector) {
    heroDirector.innerHTML = `Directed by <strong>${escapeHtml(featured.director)}</strong> · ${escapeHtml(featured.country)}`;
  }
  if (heroMeta) {
    heroMeta.innerHTML = `
      <span class="meta-pill">${escapeHtml(featured.genre)}</span>
      <span class="meta-pill">${featured.year}</span>
      <span class="meta-pill">${escapeHtml(featured.duration)}</span>
      <span class="meta-pill">${escapeHtml(featured.quality)}</span>
      <span class="meta-pill gold">${featured.isBoxOffice ? `Box Office · $${featured.price.toFixed(2)}` : "Included"}</span>
    `;
  }
  if (heroRentBtn) {
    heroRentBtn.innerHTML = isFeaturedRented
      ? `<i data-lucide="play"></i><span>Watch Now</span>`
      : `<i data-lucide="ticket"></i><span>Rent for $${featured.price.toFixed(2)}</span>`;

    heroRentBtn.addEventListener("click", () => {
      if (isFeaturedRented || !featured.isBoxOffice) {
        window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(featured.id)}`;
      } else {
        openRentalModal(featured, session, () => {
          window.location.href = `${appPath("watch/")}?id=${encodeURIComponent(featured.id)}`;
        });
      }
    });
  }
  heroTrailerBtn?.addEventListener("click", () => openTrailerModal(featured));

  // Populate Box Office Row
  const boxOfficeRow = document.getElementById("row-box-office");
  if (boxOfficeRow) {
    boxOfficeRow.innerHTML = "";
    movies
      .filter((m) => m.isBoxOffice)
      .forEach((movie) => {
        boxOfficeRow.appendChild(
          createMovieCard(movie, {
            isRented: rentedIds.includes(movie.id),
            progressPercent: progressMap[movie.id]?.percent || 0,
            session,
          })
        );
      });
  }

  // Populate Curated Indie Selection Row
  const indieRow = document.getElementById("row-indie");
  if (indieRow) {
    indieRow.innerHTML = "";
    const indieList = [
      ...movies.filter((m) => !m.isBoxOffice),
      ...movies.filter((m) => m.isBoxOffice && !m.isFeatured).slice(0, 2),
    ];
    indieList.forEach((movie) => {
      indieRow.appendChild(
        createMovieCard(movie, {
          isRented: rentedIds.includes(movie.id),
          progressPercent: progressMap[movie.id]?.percent || 0,
          session,
        })
      );
    });
  }

  wireRowControls();
  window.lucide?.createIcons?.();
}

async function initBoxOfficePage(session) {
  const movies = await fetchMovies();
  const rentedIds = session ? await fetchUserRentals(session.user.id) : [];
  const boxOfficeMovies = movies.filter((m) => m.isBoxOffice);
  const progressMap = getPlaybackProgressMap();

  // Spotlight Banner
  const spotlight = boxOfficeMovies[0];
  if (spotlight) {
    const spotImg = document.getElementById("spotlight-img");
    const spotTitle = document.getElementById("spotlight-title");
    const spotCopy = document.getElementById("spotlight-copy");
    const spotPrice = document.getElementById("spotlight-price");
    const spotRentBtn = document.getElementById("spotlight-rent-btn");
    const spotTrailerBtn = document.getElementById("spotlight-trailer-btn");

    if (spotImg) spotImg.src = spotlight.image;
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

  const grid = document.getElementById("boxoffice-grid");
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
        <div class="empty-state" style="grid-column: 1 / -1;">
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

/* ── Global Bootstrap ─────────────────────────────────────────────────────── */

async function bootstrap() {
  const page = document.body.dataset.page || "home";
  renderNavbar(page);
  renderFooter();

  const session = await bindNavbarSessionSync();

  if (page === "home") {
    await initHomePage(session);
  } else if (page === "boxoffice") {
    await initBoxOfficePage(session);
  } else if (page === "library") {
    await initLibraryPage();
  } else if (page === "watch") {
    await initWatchPage({ showToast });
  } else if (page === "auth") {
    await initAuthPage();
  }

  // Update mobile auth link label if signed in
  const mobileAuthLink = document.getElementById("mobile-auth-link");
  if (mobileAuthLink && session?.user) {
    mobileAuthLink.href = appPath("library/");
    mobileAuthLink.innerHTML = `<i data-lucide="user-check"></i><span>My Account</span>`;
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
